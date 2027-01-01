import asyncio
import json
import logging
import re
from collections import deque
from contextlib import suppress
from datetime import timedelta
from math import ceil, isfinite
from pathlib import Path
from threading import Lock
from time import monotonic
from urllib.parse import unquote
from uuid import uuid4

import aiohttp
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from groq import APIConnectionError, APIStatusError, AuthenticationError, RateLimitError
from livekit import api
from pydantic import BaseModel, Field

from config import (
    DATA_DIR, GROQ_API_KEY, LIVEKIT_API_KEY, LIVEKIT_API_SECRET, LIVEKIT_URL,
    VOICE_AGENT_NAME, voice_model_available,
)
from ingest import (
    APP_GUIDE_NAME,
    OFFICE_EXTENSIONS,
    SUPPORTED_EXTENSIONS,
    TEXT_EXTENSIONS,
    delete_document,
    extract_pages,
    ingest_document,
    read_app_guide,
    read_index,
)
from memory import reset
from rag import ask_question

MAX_UPLOAD_BYTES = 50 * 1024 * 1024
UNSAFE_FILENAME_CHARS = re.compile(r'[^\w.\- ()]+')


class SlidingWindowLimiter:
    """Thread-safe in-memory sliding-window rate limiter with bounded key storage."""

    def __init__(self, limit: int, window_seconds: float, max_keys: int = 1024):
        self.limit = limit
        self.window = window_seconds
        self.max_keys = max_keys
        self._lock = Lock()
        self._buckets: dict[str, deque[float]] = {}

    def check(self, key: str) -> int:
        now = monotonic()
        cutoff = now - self.window
        with self._lock:
            bucket = self._buckets.get(key)
            if bucket is None:
                if len(self._buckets) >= self.max_keys:
                    stale = [k for k, q in self._buckets.items() if not q or q[-1] <= cutoff]
                    for k in stale:
                        del self._buckets[k]
                    if len(self._buckets) >= self.max_keys:
                        self._buckets.pop(next(iter(self._buckets)))
                bucket = deque()
                self._buckets[key] = bucket
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            if len(bucket) >= self.limit:
                return max(1, ceil(bucket[0] + self.window - now))
            bucket.append(now)
            return 0

    def status(self, key: str) -> tuple[int, int]:
        now = monotonic()
        cutoff = now - self.window
        with self._lock:
            bucket = self._buckets.get(key)
            if not bucket:
                return self.limit, int(self.window)
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            remaining = max(0, self.limit - len(bucket))
            reset_in = max(1, ceil(bucket[0] + self.window - now)) if bucket else int(self.window)
            return remaining, reset_in


_CHAT_BURST_LIMITER = SlidingWindowLimiter(limit=6, window_seconds=10)
_CHAT_MINUTE_LIMITER = SlidingWindowLimiter(limit=20, window_seconds=60)
_UPLOAD_LIMITER = SlidingWindowLimiter(limit=10, window_seconds=60)
_VOICE_LIMITER = SlidingWindowLimiter(limit=6, window_seconds=60)
_MUTATE_LIMITER = SlidingWindowLimiter(limit=20, window_seconds=60)
_READ_LIMITER = SlidingWindowLimiter(limit=60, window_seconds=60)


def _client_key(request: Request) -> str:
    return request.client.host if request.client and request.client.host else "unknown"


def _enforce_rate_limit(request: Request, *checks: tuple[SlidingWindowLimiter, str]):
    client = _client_key(request)
    for limiter, label in checks:
        retry_after = limiter.check(f"{label}:{client}")
        if retry_after > 0:
            delay = f"{retry_after} second{'s' if retry_after != 1 else ''}"
            raise HTTPException(
                429,
                f"Too many requests. Try again in {delay}.",
                headers={
                    "Retry-After": str(retry_after),
                    "X-RateLimit-Scope": label,
                    "X-RateLimit-Limit": str(limiter.limit),
                    "X-RateLimit-Remaining": "0",
                    "X-RateLimit-Reset": str(retry_after),
                    "X-RateLimit-Window": str(int(limiter.window)),
                },
            )


app = FastAPI(title="Voice RAG Assistant")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["GET", "POST", "DELETE"],
    allow_headers=["Content-Type", "X-Filename"],
    expose_headers=[
        "Retry-After",
        "X-RateLimit-Scope",
        "X-RateLimit-Limit",
        "X-RateLimit-Remaining",
        "X-RateLimit-Reset",
        "X-RateLimit-Window",
        "X-RateLimit-Burst-Limit",
        "X-RateLimit-Burst-Window",
    ],
)
logger = logging.getLogger(__name__)
groq_retry_at = 0.0


class SessionRequest(BaseModel):
    session_id: str = Field(min_length=1, max_length=80, pattern=r"^[A-Za-z0-9_-]+$")


class ChatRequest(SessionRequest):
    question: str = Field(min_length=1, max_length=2000)


def require_groq():
    if not GROQ_API_KEY:
        raise HTTPException(503, "Set GROQ_API_KEY in backend/.env and restart the backend.")


def rate_limit_response():
    seconds = ceil(groq_retry_at - monotonic())
    detail = "Groq's chat rate limit was reached."
    if seconds <= 0:
        return HTTPException(429, f"{detail} Try again in a moment.")
    if seconds < 60:
        delay = f"{seconds} second{'s' if seconds != 1 else ''}"
    else:
        minutes = ceil(seconds / 60)
        delay = f"{minutes} minute{'s' if minutes != 1 else ''}"
    return HTTPException(429, f"{detail} Try again in {delay}.",
                         headers={"Retry-After": str(seconds)})


@app.get("/health")
def health(request: Request):
    _enforce_rate_limit(request, (_READ_LIMITER, "read"))
    return {
        "status": "ok",
        "groq_configured": bool(GROQ_API_KEY),
        "voice_model_available": voice_model_available(),
    }


def _public_documents():
    return [
        {key: value for key, value in entry.items() if key not in {"document_id", "digest"}}
        for entry in read_index().values()
        if entry["filename"] != APP_GUIDE_NAME
    ]


def _safe_doc_name(raw_name):
    decoded = unquote(raw_name or "").replace("\\", "/")
    basename = Path(decoded).name.strip()
    cleaned = UNSAFE_FILENAME_CHARS.sub("_", basename).strip(" .")
    if not cleaned:
        raise HTTPException(400, "Provide a valid filename.")
    suffix = Path(cleaned).suffix.lower()
    if suffix not in SUPPORTED_EXTENSIONS:
        raise HTTPException(
            400,
            "Supported files: PDF, PPTX, DOCX, Pages, ODT/ODP/ODS, and text/Markdown/code files.",
        )
    stem = cleaned[: -len(suffix)].strip(" .")[:140]
    if not stem:
        raise HTTPException(400, "Provide a valid filename.")
    return f"{stem}{suffix}"


@app.get("/documents")
def documents(request: Request):
    _enforce_rate_limit(request, (_READ_LIMITER, "read"))
    return {"documents": _public_documents()}


@app.get("/documents/{filename}/file")
def document_file(filename: str, request: Request):
    _enforce_rate_limit(request, (_READ_LIMITER, "read"))
    safe_name = _safe_doc_name(filename)
    target = (DATA_DIR / safe_name).resolve()
    if target.parent != DATA_DIR.resolve() or not target.is_file():
        raise HTTPException(404, "Document file not found.")
    suffix = target.suffix.lower()
    headers = {"X-Content-Type-Options": "nosniff"}
    if suffix == ".pdf":
        media_type = "application/pdf"
        headers["Content-Disposition"] = "inline"
    elif suffix in TEXT_EXTENSIONS:
        media_type = "text/plain; charset=utf-8"
        headers["Content-Disposition"] = "inline"
    else:
        media_type = "application/octet-stream"
        headers["Content-Disposition"] = f'attachment; filename="{safe_name}"'
    return FileResponse(target, media_type=media_type, headers=headers)


@app.get("/documents/{filename}/text")
async def document_text(filename: str, request: Request):
    _enforce_rate_limit(request, (_READ_LIMITER, "read"))
    safe_name = _safe_doc_name(filename)
    target = (DATA_DIR / safe_name).resolve()
    if target.parent != DATA_DIR.resolve() or not target.is_file():
        raise HTTPException(404, "Document file not found.")
    try:
        docs, _ = await asyncio.to_thread(extract_pages, target, "preview", safe_name)
    except Exception as exc:
        detail = str(exc) if isinstance(exc, ValueError) else "Could not extract preview text."
        raise HTTPException(422, detail) from exc
    return {
        "filename": safe_name,
        "pages": [{"page": d.metadata.get("page", i + 1), "text": d.page_content} for i, d in enumerate(docs)],
    }


@app.post("/documents/upload")
async def upload_document(request: Request):
    _enforce_rate_limit(request, (_UPLOAD_LIMITER, "upload"))
    filename = _safe_doc_name(request.headers.get("x-filename", ""))
    suffix = Path(filename).suffix.lower()
    content_length = request.headers.get("content-length")
    if content_length:
        try:
            if int(content_length) > MAX_UPLOAD_BYTES:
                raise HTTPException(413, "File must be 50 MB or smaller.")
        except ValueError:
            pass
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    target = (DATA_DIR / filename).resolve()
    if target.parent != DATA_DIR.resolve():
        raise HTTPException(400, "Invalid filename.")
    temp = DATA_DIR / f".upload-{uuid4().hex}{suffix}.tmp"
    total = 0
    header = b""
    try:
        with temp.open("wb") as file:
            async for chunk in request.stream():
                if not chunk:
                    continue
                total += len(chunk)
                if total > MAX_UPLOAD_BYTES:
                    raise HTTPException(413, "File must be 50 MB or smaller.")
                if len(header) < 8:
                    header += chunk[: 8 - len(header)]
                file.write(chunk)
        if total == 0:
            raise HTTPException(400, "The uploaded file is empty.")
        if suffix == ".pdf" and not header.startswith(b"%PDF-"):
            raise HTTPException(400, "That file does not look like a valid PDF.")
        if suffix in OFFICE_EXTENSIONS and not header.startswith((b"PK\x03\x04", b"PK\x05\x06")):
            raise HTTPException(
                400,
                f"That {suffix} file does not look like a valid document archive. "
                + ("Export Apple Pages as PDF or DOCX if needed." if suffix == ".pages" else ""),
            )
        try:
            document = await asyncio.to_thread(ingest_document, temp, filename)
        except HTTPException:
            raise
        except Exception as exc:
            detail = str(exc) if isinstance(exc, ValueError) else f"Could not read text from {filename}."
            raise HTTPException(422, detail) from exc
        temp.replace(target)
    finally:
        temp.unlink(missing_ok=True)
    return {"document": document, "documents": _public_documents()}


@app.delete("/documents/{filename}")
async def remove_document(filename: str, request: Request):
    _enforce_rate_limit(request, (_MUTATE_LIMITER, "delete"))
    safe_name = _safe_doc_name(filename)
    try:
        removed = await asyncio.to_thread(delete_document, safe_name)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    if not removed:
        raise HTTPException(404, "Document not found.")
    return {"deleted": safe_name, "documents": _public_documents()}


@app.get("/about")
def about(request: Request):
    _enforce_rate_limit(request, (_READ_LIMITER, "read"))
    return {"sections": read_app_guide()}


@app.post("/chat")
async def chat(body: ChatRequest, request: Request, response: Response):
    global groq_retry_at
    _enforce_rate_limit(
        request,
        (_CHAT_BURST_LIMITER, "burst"),
        (_CHAT_MINUTE_LIMITER, "minute"),
    )
    remaining, reset_in = _CHAT_MINUTE_LIMITER.status(f"minute:{_client_key(request)}")
    response.headers["X-RateLimit-Limit"] = str(_CHAT_MINUTE_LIMITER.limit)
    response.headers["X-RateLimit-Remaining"] = str(remaining)
    response.headers["X-RateLimit-Reset"] = str(reset_in)
    response.headers["X-RateLimit-Window"] = str(int(_CHAT_MINUTE_LIMITER.window))
    response.headers["X-RateLimit-Burst-Limit"] = str(_CHAT_BURST_LIMITER.limit)
    response.headers["X-RateLimit-Burst-Window"] = str(int(_CHAT_BURST_LIMITER.window))
    if not body.question.strip():
        raise HTTPException(422, "Enter a question.")
    require_groq()
    if monotonic() < groq_retry_at:
        raise rate_limit_response()
    # A canceled voice turn closes its HTTP request. Cancel its RAG coroutine too.
    task = asyncio.create_task(ask_question(body.question, body.session_id))
    try:
        while not task.done():
            if await request.is_disconnected():
                raise HTTPException(499, "Request canceled.")
            await asyncio.wait({task}, timeout=0.15)
        return task.result()
    except RateLimitError as exc:
        try:
            delay = float(exc.response.headers.get("retry-after", "0"))
            if isfinite(delay) and delay > 0:
                groq_retry_at = max(groq_retry_at, monotonic() + delay)
        except ValueError:
            pass
        raise rate_limit_response() from exc
    except AuthenticationError as exc:
        raise HTTPException(503, "Groq rejected the API key. Check backend/.env.") from exc
    except (APIStatusError, APIConnectionError) as exc:
        logger.warning("Groq request failed: %s", type(exc).__name__)
        raise HTTPException(502, "Groq could not answer. Check the model setting and connection.") from exc
    except (OSError, RuntimeError) as exc:
        logger.exception("RAG request failed")
        raise HTTPException(503, "The local document index is unavailable. Check the backend logs.") from exc
    finally:
        if not task.done():
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task


@app.post("/session/reset")
async def reset_session(body: SessionRequest, request: Request):
    _enforce_rate_limit(request, (_MUTATE_LIMITER, "reset"))
    await reset(body.session_id)
    return {"status": "ok"}


@app.post("/livekit/token")
async def voice_token(body: SessionRequest, request: Request):
    _enforce_rate_limit(request, (_VOICE_LIMITER, "voice"))
    require_groq()
    if not voice_model_available():
        raise HTTPException(503, "The Piper voice files are missing. See the README for setup.")
    # A fresh room per connection keeps dispatch and audio isolated on reconnect.
    room_name = f"rag-{body.session_id}-{uuid4().hex}"
    try:
        async with api.LiveKitAPI(
            LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET,
            timeout=aiohttp.ClientTimeout(total=5),
        ) as livekit:
            await livekit.agent_dispatch.create_dispatch(api.CreateAgentDispatchRequest(
                agent_name=VOICE_AGENT_NAME, room=room_name,
                metadata=json.dumps({"session_id": body.session_id}),
            ))
    except (aiohttp.ClientError, api.TwirpError, TimeoutError) as exc:
        raise HTTPException(503, "Could not reach the local LiveKit server. Check that it is running.") from exc
    token = (
        api.AccessToken(LIVEKIT_API_KEY, LIVEKIT_API_SECRET)
        .with_identity(f"user-{body.session_id}")
        .with_ttl(timedelta(minutes=5))
        .with_grants(api.VideoGrants(
            room_join=True, room=room_name, can_publish=True,
            can_subscribe=True, can_publish_data=False, can_publish_sources=["microphone"],
        ))
        .to_jwt()
    )
    return {"url": LIVEKIT_URL, "token": token}
