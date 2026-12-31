import hashlib
import io
import json
import re
import zipfile
from functools import lru_cache
from html.parser import HTMLParser
from pathlib import Path
from threading import Lock
from xml.etree import ElementTree as ET

from langchain_chroma import Chroma
from langchain_core.documents import Document
from langchain_huggingface import HuggingFaceEmbeddings
from langchain_text_splitters import RecursiveCharacterTextSplitter
from pypdf import PdfReader

from config import BASE_DIR, DATA_DIR, DB_DIR

INDEX_VERSION = "minilm-v1-800-120"
MANIFEST = DB_DIR / "documents.json"
APP_GUIDE_PATH = BASE_DIR / "app_guide.json"
APP_GUIDE_NAME = "CiteSlip app guide"

TEXT_EXTENSIONS = {
    ".txt", ".md", ".markdown", ".mdx", ".rst", ".csv", ".tsv",
    ".json", ".jsonl", ".yaml", ".yml", ".xml", ".html", ".htm",
    ".log", ".ini", ".toml", ".cfg", ".conf", ".tex", ".bib",
    ".py", ".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs",
    ".css", ".scss", ".sql", ".sh", ".bash", ".zsh",
    ".java", ".c", ".cpp", ".cc", ".h", ".hpp",
    ".go", ".rs", ".rb", ".php", ".swift", ".kt", ".r", ".rtf",
}
OFFICE_EXTENSIONS = {".pptx", ".docx", ".pages", ".odt", ".odp", ".ods"}
SUPPORTED_EXTENSIONS = {".pdf", *OFFICE_EXTENSIONS, *TEXT_EXTENSIONS}

MAX_ZIP_MEMBER_BYTES = 25 * 1024 * 1024
MAX_ZIP_TOTAL_BYTES = 100 * 1024 * 1024
MAX_ZIP_ENTRIES = 1000
LOGICAL_PAGE_CHARS = 3500

# Strip invisible zero-width, bidi-override, and non-printable control characters
# that can hide indirect prompt injections inside uploaded files.
_HIDDEN_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]")


def sanitize_text(text):
    return _HIDDEN_CHARS_RE.sub("", text or "")

_store_lock = Lock()
_ingest_lock = Lock()


class _HTMLTextExtractor(HTMLParser):
    def __init__(self):
        super().__init__()
        self._skip = 0
        self._parts = []

    def handle_starttag(self, tag, attrs):
        if tag in {"script", "style", "noscript"}:
            self._skip += 1
        elif tag in {"p", "br", "div", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6"}:
            self._parts.append("\n")

    def handle_endtag(self, tag):
        if tag in {"script", "style", "noscript"} and self._skip > 0:
            self._skip -= 1
        elif tag in {"p", "div", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6"}:
            self._parts.append("\n")

    def handle_data(self, data):
        if not self._skip:
            self._parts.append(data)

    def get_text(self):
        text = "".join(self._parts)
        return re.sub(r"\n{3,}", "\n\n", text).strip()


def _safe_read_zip_member(zf, info, budget):
    if info.file_size > MAX_ZIP_MEMBER_BYTES:
        raise ValueError(f"Archive entry {info.filename} is too large to read safely.")
    if budget[0] + info.file_size > MAX_ZIP_TOTAL_BYTES:
        raise ValueError("Archive uncompressed size exceeds safety limit.")
    data = zf.read(info)
    budget[0] += len(data)
    return data


def _local_tag(tag):
    return tag.rsplit("}", 1)[-1] if "}" in tag else tag


def _xml_paragraphs(xml_bytes, para_tags, text_tags, break_tags=()):
    root = ET.fromstring(xml_bytes)
    lines = []
    for elem in root.iter():
        tag = _local_tag(elem.tag)
        if tag in para_tags:
            buf = []
            for child in elem.iter():
                ctag = _local_tag(child.tag)
                if ctag in text_tags and child.text:
                    buf.append(child.text)
                elif ctag in break_tags:
                    buf.append("\n")
                elif ctag == "tab":
                    buf.append("\t")
            line = "".join(buf).strip()
            if line:
                lines.append(line)
    return lines


def _chunk_text_to_pages(text, display_name, document_id):
    normalized = sanitize_text(text).replace("\r\n", "\n").replace("\r", "\n").strip()
    if not normalized:
        return []
    raw_sections = normalized.split("\f") if "\f" in normalized else [normalized]
    pages = []
    page_num = 1
    for section in raw_sections:
        section = section.strip()
        if not section:
            continue
        if len(section) <= LOGICAL_PAGE_CHARS:
            pages.append(Document(page_content=section, metadata={
                "filename": display_name, "page": page_num, "document_id": document_id,
            }))
            page_num += 1
            continue
        current = []
        current_len = 0
        for line in section.splitlines(keepends=True):
            if current and current_len + len(line) > LOGICAL_PAGE_CHARS:
                chunk = "".join(current).strip()
                if chunk:
                    pages.append(Document(page_content=chunk, metadata={
                        "filename": display_name, "page": page_num, "document_id": document_id,
                    }))
                    page_num += 1
                current = []
                current_len = 0
            current.append(line)
            current_len += len(line)
        tail = "".join(current).strip()
        if tail:
            pages.append(Document(page_content=tail, metadata={
                "filename": display_name, "page": page_num, "document_id": document_id,
            }))
            page_num += 1
    return pages


def _decode_text_bytes(raw):
    if raw.startswith((b"\xff\xfe", b"\xfe\xff")):
        return raw.decode("utf-16", errors="replace")
    if b"\x00" in raw[:4096]:
        raise ValueError("This file appears to be binary rather than plain text.")
    if raw.startswith(b"\xef\xbb\xbf"):
        return raw[3:].decode("utf-8", errors="replace")
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        return raw.decode("latin-1", errors="replace")


def _strip_rtf(text):
    # Remove common RTF header/font/color groups and control words safely.
    text = re.sub(r"\\'[0-9a-fA-F]{2}", " ", text)
    text = re.sub(r"\\(par|line|tab)\b ?", lambda m: "\t" if m.group(1) == "tab" else "\n", text)
    text = re.sub(r"\{\\[^{}]*\}", "", text)
    text = re.sub(r"\\[a-zA-Z]+-?\d* ?", "", text)
    text = text.replace("{", "").replace("}", "")
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def _extract_pdf_reader(reader, display_name, document_id):
    if reader.is_encrypted:
        raise ValueError("Password-protected PDFs are not supported.")
    pages = []
    failures = 0
    for number, page in enumerate(reader.pages, start=1):
        try:
            content = sanitize_text(page.extract_text() or "").strip()
        except Exception as exc:
            failures += 1
            print(f"  Page {number} unreadable: {exc}", flush=True)
            continue
        if content:
            pages.append(Document(page_content=content, metadata={
                "filename": display_name, "page": number, "document_id": document_id,
            }))
    return pages, failures


def _extract_pptx(path, display_name, document_id):
    pages = []
    failures = 0
    budget = [0]
    with zipfile.ZipFile(path, "r") as zf:
        infos = zf.infolist()[:MAX_ZIP_ENTRIES]
        slide_re = re.compile(r"^ppt/slides/slide(\d+)\.xml$")
        note_re = re.compile(r"^ppt/notesSlides/notesSlide(\d+)\.xml$")
        slides = {}
        notes = {}
        for info in infos:
            m = slide_re.match(info.filename)
            if m:
                slides[int(m.group(1))] = info
                continue
            m = note_re.match(info.filename)
            if m:
                notes[int(m.group(1))] = info
        for number in sorted(slides):
            try:
                slide_bytes = _safe_read_zip_member(zf, slides[number], budget)
                lines = _xml_paragraphs(slide_bytes, {"p"}, {"t"}, {"br"})
                note_lines = []
                if number in notes:
                    note_bytes = _safe_read_zip_member(zf, notes[number], budget)
                    note_lines = _xml_paragraphs(note_bytes, {"p"}, {"t"}, {"br"})
                content_parts = list(lines)
                if note_lines:
                    content_parts.append("\nSpeaker notes:\n" + "\n".join(note_lines))
                content = sanitize_text("\n".join(content_parts)).strip()
            except Exception as exc:
                failures += 1
                print(f"  Slide {number} unreadable: {exc}", flush=True)
                continue
            if content:
                pages.append(Document(page_content=content, metadata={
                    "filename": display_name, "page": number, "document_id": document_id,
                }))
    return pages, failures


def _extract_docx(path, display_name, document_id):
    budget = [0]
    with zipfile.ZipFile(path, "r") as zf:
        info = zf.getinfo("word/document.xml")
        xml_bytes = _safe_read_zip_member(zf, info, budget)
    root = ET.fromstring(xml_bytes)
    chunks = []
    current = []
    for elem in root.iter():
        tag = _local_tag(elem.tag)
        if tag == "p":
            buf = []
            page_break = False
            for child in elem.iter():
                ctag = _local_tag(child.tag)
                if ctag == "t" and child.text:
                    buf.append(child.text)
                elif ctag == "tab":
                    buf.append("\t")
                elif ctag == "br":
                    br_type = next((v for k, v in child.attrib.items() if _local_tag(k) == "type"), "")
                    if br_type == "page":
                        page_break = True
                    else:
                        buf.append("\n")
            line = "".join(buf).strip()
            if line:
                current.append(line)
            if page_break and current:
                chunks.append("\n".join(current))
                current = []
    if current:
        chunks.append("\n".join(current))
    combined = "\f".join(chunks)
    return _chunk_text_to_pages(combined, display_name, document_id), 0


def _extract_odf(path, display_name, document_id, suffix):
    budget = [0]
    with zipfile.ZipFile(path, "r") as zf:
        info = zf.getinfo("content.xml")
        xml_bytes = _safe_read_zip_member(zf, info, budget)
    root = ET.fromstring(xml_bytes)
    if suffix == ".odp":
        pages = []
        number = 1
        for elem in root.iter():
            if _local_tag(elem.tag) == "page":
                lines = []
                for child in elem.iter():
                    if _local_tag(child.tag) == "p":
                        txt = "".join(t for t in child.itertext()).strip()
                        if txt:
                            lines.append(txt)
                content = sanitize_text("\n".join(lines)).strip()
                if content:
                    pages.append(Document(page_content=content, metadata={
                        "filename": display_name, "page": number, "document_id": document_id,
                    }))
                    number += 1
        return pages, 0
    lines = []
    for elem in root.iter():
        if _local_tag(elem.tag) in {"p", "h"}:
            txt = "".join(elem.itertext()).strip()
            if txt:
                lines.append(txt)
    return _chunk_text_to_pages("\n".join(lines), display_name, document_id), 0


def _extract_pages_apple(path, display_name, document_id):
    budget = [0]
    if not zipfile.is_zipfile(path):
        raise ValueError(
            "This Apple Pages file cannot be read directly. "
            "Export it from Pages as PDF or DOCX and upload that."
        )
    with zipfile.ZipFile(path, "r") as zf:
        names = {info.filename: info for info in zf.infolist()[:MAX_ZIP_ENTRIES]}
        # Modern Pages documents commonly embed QuickLook/Preview.pdf.
        preview_key = next((n for n in names if n.lower() == "quicklook/preview.pdf"), None)
        if preview_key:
            pdf_bytes = _safe_read_zip_member(zf, names[preview_key], budget)
            reader = PdfReader(io.BytesIO(pdf_bytes))
            return _extract_pdf_reader(reader, display_name, document_id)
        # Older Pages '09 XML format.
        xml_key = next((n for n in names if n.lower() == "index.xml"), None)
        if xml_key:
            xml_bytes = _safe_read_zip_member(zf, names[xml_key], budget)
            root = ET.fromstring(xml_bytes)
            lines = [t.strip() for t in root.itertext() if t and len(t.strip()) > 1]
            text = "\n".join(lines)
            return _chunk_text_to_pages(text, display_name, document_id), 0
    raise ValueError(
        "This Apple Pages file has no embedded preview PDF or XML text. "
        "Export it from Pages as PDF or DOCX and upload that."
    )


@lru_cache(maxsize=1)
def embeddings():
    import torch

    torch.set_num_threads(4)
    return HuggingFaceEmbeddings(
        model_name="sentence-transformers/all-MiniLM-L6-v2",
        model_kwargs={"device": "cpu"},
        encode_kwargs={"normalize_embeddings": True},
    )


def vector_store():
    with _store_lock:
        return _open_store()


@lru_cache(maxsize=1)
def _open_store():
    return Chroma(
        collection_name="pdf_documents",
        persist_directory=str(DB_DIR),
        embedding_function=embeddings(),
        collection_metadata={"hnsw:space": "cosine"},
    )


def read_index():
    if not MANIFEST.exists():
        return {}
    return json.loads(MANIFEST.read_text(encoding="utf-8"))


def extract_pages(path, document_id, filename=None):
    display_name = filename or path.name
    suffix = Path(display_name).suffix.lower()
    if suffix == ".pdf":
        return _extract_pdf_reader(PdfReader(path), display_name, document_id)
    if suffix == ".pptx":
        return _extract_pptx(path, display_name, document_id)
    if suffix == ".docx":
        return _extract_docx(path, display_name, document_id)
    if suffix in {".odt", ".odp", ".ods"}:
        return _extract_odf(path, display_name, document_id, suffix)
    if suffix == ".pages":
        return _extract_pages_apple(path, display_name, document_id)
    if suffix in TEXT_EXTENSIONS:
        raw = path.read_bytes()
        text = _decode_text_bytes(raw)
        if suffix in {".html", ".htm"}:
            parser = _HTMLTextExtractor()
            parser.feed(text)
            text = parser.get_text()
        elif suffix == ".rtf":
            text = _strip_rtf(text)
        return _chunk_text_to_pages(text, display_name, document_id), 0
    raise ValueError(f"Unsupported file type: {suffix or 'unknown'}.")


def read_app_guide():
    return json.loads(APP_GUIDE_PATH.read_text(encoding="utf-8"))


def extract_guide(document_id):
    return [
        Document(
            page_content=f"{APP_GUIDE_NAME} - {section['title']}\n{section['body']}",
            metadata={
                "filename": APP_GUIDE_NAME, "section": section["title"],
                "document_id": document_id,
            },
        )
        for section in read_app_guide()
    ], 0


def _write_index(index):
    MANIFEST.parent.mkdir(parents=True, exist_ok=True)
    temp = MANIFEST.with_suffix(".tmp")
    temp.write_text(json.dumps(index, indent=2), encoding="utf-8")
    temp.replace(MANIFEST)


def _prune_stale(store, index):
    active = {entry["document_id"] for entry in index.values()}
    stale_ids = []
    offset = 0
    while True:
        records = store.get(limit=1000, offset=offset, include=["metadatas"])
        if not records["ids"]:
            break
        stale_ids.extend(
            key for key, meta in zip(records["ids"], records["metadatas"])
            if meta["document_id"] not in active
        )
        offset += len(records["ids"])
    for offset in range(0, len(stale_ids), 1000):
        store.delete(ids=stale_ids[offset:offset + 1000])
    return len(stale_ids)


def _index_single(store, splitter, previous, by_digest, path, guide=False, filename=None):
    name = APP_GUIDE_NAME if guide else (filename or path.name)
    with path.open("rb") as file:
        digest = hashlib.file_digest(file, "sha256").hexdigest()
    document_id = hashlib.sha256(
        f"{INDEX_VERSION}:{name}:{digest}".encode()
    ).hexdigest()
    entry = previous.get(name, {})
    if entry.get("document_id") == document_id:
        entry = {**entry, "digest": digest}
        by_digest[digest] = entry
        print(f"Unchanged: {name} ({entry['status']})", flush=True)
        return name, entry
    cached = by_digest.get(digest)
    if cached:
        entry = {**cached, "filename": name}
        print(f"Reused: {name} (same contents as {cached['filename']})", flush=True)
        return name, entry
    print(f"Reading {name}", flush=True)
    try:
        pages, failures = extract_guide(document_id) if guide else extract_pages(path, document_id, filename=name)
    except ValueError:
        raise
    except Exception as exc:
        print(f"  Unreadable: {exc}", flush=True)
        pages, failures = [], 1
    chunks = splitter.split_documents(pages)
    existing_ids = set(store.get(
        where={"document_id": document_id}, include=[]
    )["ids"])
    for offset in range(0, len(chunks), 128):
        batch = [
            (f"{document_id}:{i}", chunks[i])
            for i in range(offset, min(offset + 128, len(chunks)))
            if f"{document_id}:{i}" not in existing_ids
        ]
        if batch:
            ids, documents = zip(*batch)
            store.add_documents(list(documents), ids=list(ids))
    status = "indexed" if chunks else ("unreadable" if failures else "no extractable text")
    entry = {
        "filename": name, "document_id": document_id, "digest": digest, "status": status,
        "pages": len(pages), "chunks": len(chunks), "unreadable_pages": failures,
    }
    by_digest[digest] = entry
    unit = "sections" if guide else "text pages"
    print(f"  {status}: {len(pages)} {unit}, {len(chunks)} chunks", flush=True)
    return name, entry


def ingest_document(path, filename=None):
    """Validate and index a single supported document into ChromaDB."""
    display_name = filename or path.name
    suffix = Path(display_name).suffix.lower()
    if suffix not in SUPPORTED_EXTENSIONS:
        raise ValueError(f"Unsupported file type: {suffix or 'unknown'}.")
    if suffix == ".pdf":
        reader = PdfReader(path)
        if reader.is_encrypted:
            raise ValueError("Password-protected PDFs are not supported.")
    with _ingest_lock:
        previous = read_index()
        by_digest = {entry["digest"]: entry for entry in previous.values() if "digest" in entry}
        store = vector_store()
        splitter = RecursiveCharacterTextSplitter(chunk_size=800, chunk_overlap=120)
        name, entry = _index_single(
            store, splitter, previous, by_digest, path, guide=False, filename=filename
        )
        if entry["status"] == "unreadable":
            raise ValueError(f"Could not read text from {display_name}.")
        index = {**previous, name: entry}
        _write_index(index)
        _prune_stale(store, index)
        return {key: value for key, value in entry.items() if key not in {"document_id", "digest"}}


# Backwards-compatible alias
ingest_pdf = ingest_document


def delete_document(filename):
    """Remove a document file, its manifest entry, and its ChromaDB chunks."""
    if filename == APP_GUIDE_NAME:
        raise ValueError("The CiteSlip app guide cannot be deleted.")
    with _ingest_lock:
        index = read_index()
        existed_in_index = filename in index
        target = (DATA_DIR / filename).resolve()
        existed_on_disk = target.parent == DATA_DIR.resolve() and target.is_file()
        if not existed_in_index and not existed_on_disk:
            return False
        if existed_in_index:
            index.pop(filename, None)
            _write_index(index)
        if existed_on_disk:
            target.unlink(missing_ok=True)
        store = vector_store()
        _prune_stale(store, index)
        return True


def ingest():
    if not DATA_DIR.is_dir():
        raise SystemExit(f"Document directory not found: {DATA_DIR}")
    with _ingest_lock:
        previous = read_index()
        by_digest = {entry["digest"]: entry for entry in previous.values() if "digest" in entry}
        index = {}
        store = vector_store()
        splitter = RecursiveCharacterTextSplitter(chunk_size=800, chunk_overlap=120)
        docs = sorted(
            path for path in DATA_DIR.iterdir()
            if path.is_file() and path.suffix.lower() in SUPPORTED_EXTENSIONS
        )
        for path in [*docs, APP_GUIDE_PATH]:
            name, entry = _index_single(store, splitter, previous, by_digest, path, guide=(path == APP_GUIDE_PATH))
            index[name] = entry
        _write_index(index)
        removed = _prune_stale(store, index)
        print(f"Removed {removed} stale chunks.", flush=True)


if __name__ == "__main__":
    ingest()
