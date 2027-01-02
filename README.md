<div align="center">

# CiteSlip

**Ask questions across your PDFs, slides, Word docs, Apple Pages, and notes. Every answer shows the page or slide it came from.**

[![Live Demo](https://img.shields.io/badge/Live_Demo-citeslip.ai--mcp--server.workers.dev-FE5E2A?style=flat-square)](https://citeslip.ai-mcp-server.workers.dev)
[![Buy Me a Coffee](https://img.shields.io/badge/Buy_Me_a_Coffee-dhruvalbhinsara-FE5E2A?style=flat-square&logo=buymeacoffee&logoColor=white)](https://buymeacoffee.com/dhruvalbhinsara)
[![React 19](https://img.shields.io/badge/React-19-111111?style=flat-square)](https://react.dev)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-FE5E2A?style=flat-square)](https://workers.cloudflare.com)
[![FastAPI](https://img.shields.io/badge/Backend-FastAPI_%2B_ChromaDB-111111?style=flat-square)](https://fastapi.tiangolo.com)

<br />

<img src="docs/assets/demo-rag.gif" alt="CiteSlip demo: add the sample PDF, drag the answer length slider to Long, ask a question, and open the cited page beside the answer" width="100%" />

<p><sub>Recorded on the live site, <a href="https://citeslip.ai-mcp-server.workers.dev">citeslip.ai-mcp-server.workers.dev</a>, with its built-in sample PDF. The slider sets how long the answer is. Questions can be spoken too, and the mascot reads the answer back.</sub></p>

</div>

---

## Why CiteSlip

Reading across long PDFs, slide decks, and study notes is slow, and answers without references are hard to trust. CiteSlip answers from the files you add, and each citation opens the page or slide it came from.

In the hosted app, **uploaded files stay inside your own browser's `IndexedDB`**. The Cloudflare Worker stores zero files and zero transcripts. It keeps only usage totals for the site's own Groq key (questions and tokens per half hour), with no questions, IP addresses, or visitor IDs. The owner sees them at `/admin`, which stays off until the `ADMIN_PASSWORD` secret is set.

**Short, medium, or long answers.** A slider in the question box sets the length. Longer answers read more passages from your files and use more of the limit: 1, 2, or 3 of a visitor's 15 a minute. The daily number left changes with the length you pick.

**Your own AI key and MCP servers (optional).** The hosted app is free and shares a daily number of questions. In Settings, anyone can add a key for Groq, OpenAI, Gemini, OpenRouter, Mistral, DeepSeek, Cerebras, Together, or another OpenAI-compatible service. Calls go straight from the browser to that service, so the key never reaches CiteSlip. With a key, answers can also use remote MCP servers, and CiteSlip shows what a tool would receive and asks before running it. Servers that refuse web pages are reached through a small relay (`/api/mcp`) that only passes MCP messages and stores nothing.

## Features

| Feature | Details |
| --- | --- |
| **Multi-format uploads** | `.pdf`, `.pptx` (with speaker notes), `.docx`, `.pages` (preview PDF or legacy XML), `.odt`, `.odp`, `.ods`, `.rtf`, `.html`, `.md`, `.txt`, `.csv`, `.json`, and code files |
| **Browser-private cloud mode** | Files are parsed locally (`pdf.js`, `JSZip`, XML/HTML parsers), stored in `IndexedDB`, and ranked with BM25 |
| **Voice on the website** | One tap, one question: the browser records it, Groq Whisper (`/api/transcribe`) writes it down, and the answer is read aloud in the mascot's 16-bit voice (`/api/speak`, Deepgram Aura on Workers AI, shaped in `src/mascotVoice.js`), a clear voice, or the device's own. A daily cap keeps it inside Cloudflare's free amount. Nothing is stored |
| **Local voice & vector mode** | FastAPI, LangChain, `all-MiniLM-L6-v2` embeddings, ChromaDB, LiveKit Agents, Silero VAD, Groq Whisper, and Piper TTS |
| **Inline document preview** | Click a citation to open that PDF page, or the extracted slide or page, beside the chat |
| **Command Palette & Settings** | `⌘K` / `Ctrl+K` quick jump, `⌘,` / `Ctrl+,` settings for typography, layout widths, your own AI key, MCP servers, and Markdown/JSON chat backup |
| **6-step interactive tour** | Skippable spotlight walkthrough on first visit; replay anytime from `⌘K` or `Settings → Study & Keys` |
| **Persistent preferences** | Theme, font size, font style, spacing, widths, sidebar and `Files` list state, and saved chats survive hard reloads without flashing |

## Interactive Demo &amp; Tour

<div align="center">
  <img src="docs/assets/demo-features.gif" alt="CiteSlip tour, search, settings with the reading voice, and MCP servers" width="100%" />
  <p><sub>The tour, ⌘K search, settings (including the reading voice), and MCP servers.</sub></p>
</div>

## Screenshots

<table>
  <tr>
    <td width="34%">
      <img src="docs/assets/hero-light.png" alt="CiteSlip light mode" />
      <p align="center"><sub>Light mode</sub></p>
    </td>
    <td width="34%">
      <img src="docs/assets/hero-dark.png" alt="CiteSlip dark mode" />
      <p align="center"><sub>Dark mode</sub></p>
    </td>
    <td width="32%" align="center">
      <img src="docs/assets/mobile.png" alt="CiteSlip mobile responsive layout" width="150" />
      <p align="center"><sub>Mobile</sub></p>
    </td>
  </tr>
</table>

## Architecture

```mermaid
flowchart LR
  subgraph Cloud["Cloud Mode (citeslip.ai-mcp-server.workers.dev)"]
    direction LR
    C1["User uploads PDF / PPTX / DOCX / Pages / text"] --> C2["pdf.js / JSZip / XML parser (in browser)"]
    C2 --> C3["IndexedDB (stays on device)"]
    C3 --> C4["BM25 top-4 excerpts"]
    C4 --> C5["Stateless /api/chat Worker"]
    C5 --> C6["Groq LLM (JSON + citations)"]
  end

  subgraph Local["Local Mode (FastAPI + LiveKit Voice)"]
    direction LR
    L1["Uploaded docs"] --> L2["PyPDF / XML parser"]
    L2 --> L3["ChromaDB + MiniLM embeddings"]
    L3 --> L4["FastAPI /chat"]
    L4 --> L5["Groq LLM + Piper TTS"]
  end
```

## Security

- **Zero server-side file storage** in the deployed app (`IndexedDB` per browser).
- **Hidden-character stripping** on upload and query (zero-width, bidi-override, and non-printable control characters).
- **XML-delimited context locking** (`<retrieved_excerpts>`, `<recent_conversation>`, `<untrusted_user_question>`) with `<`, `>`, and `&` escaping and lost-in-the-middle excerpt ordering (`[1, 3, 4, 2]`).
- **Pre-LLM guardrails** block direct prompt-injection, system-prompt probing, and verbatim context-extraction requests.
- **Output guardrails** validate JSON schema and excerpt IDs, detect echoed prompt markers, and redact API keys, bearer tokens, private keys, and SSN patterns with `[REDACTED]`.
- **Rate limiting & request caps** enforce Cloudflare Workers `ratelimits` bindings on `/api/chat` (`5/10s` burst, `15/60s` per IP, `60/60s` global on the shared key) and `/api/*` (`30/60s`), `64 KB` body caps, same-origin checks, `Retry-After` pass-through on Groq `429`s, and thread-safe sliding-window limits in the local FastAPI backend.
- **Safe static delivery** with `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: strict-origin-when-cross-origin`, and `text/plain` serving for uploaded HTML/text files.

## Quick start

### Deploy to Cloudflare Workers (browser-private mode)

```bash
npm --prefix frontend ci
VITE_STORAGE_MODE=browser npm --prefix frontend run build
npx wrangler secret put GROQ_API_KEY --cwd frontend
npx wrangler d1 migrations apply citeslip-usage --remote --cwd frontend
npx wrangler deploy --cwd frontend
```

### Run locally (FastAPI + ChromaDB + optional voice)

See [docs/PROJECT.md](docs/PROJECT.md) for the full Windows/macOS setup, LiveKit voice worker configuration, and API reference.

```bash
# Backend
uv venv --python 3.11 .venv
uv pip install --python .venv/bin/python -r backend/requirements.txt
cp backend/.env.example backend/.env   # add your GROQ_API_KEY
.venv/bin/python backend/ingest.py
.venv/bin/python -m uvicorn main:app --app-dir backend --host 127.0.0.1 --port 8000

# Frontend
npm --prefix frontend ci
npm --prefix frontend run dev
```

## Shortcuts

| Action | Shortcut |
| --- | --- |
| Command Palette (search chats, docs, prompts, actions) | `⌘K` / `Ctrl+K` |
| Settings (layout, MCP JSON, exports, tour replay) | `⌘,` / `Ctrl+,` |
| Send message (configurable) | `Enter` or `⌘↵` / `Ctrl+↵` |
| Close modal, preview, or drawer | `Esc` |

## Built by

**Dhruval Bhinsara** · Founder & Lead Engineer at **[SARIV](https://sariv-web.vercel.app/)**

[Portfolio](https://dhruvalbhinsara.vercel.app/) · [GitHub](https://github.com/DhruvalBhinsara1) · [LinkedIn](https://linkedin.com/in/dhruvalbhinsara/) · [Email](mailto:dhruvalbhinsara460@gmail.com)
