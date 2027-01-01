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


def _child_local(elem, name):
    for child in elem:
        if _local_tag(child.tag) == name:
            return child
    return None


def _children_local(elem, name):
    return [child for child in elem if _local_tag(child.tag) == name]


def _attr_local(elem, name):
    if elem is None:
        return ""
    for k, v in elem.attrib.items():
        if _local_tag(k) == name:
            return v
    return ""


def _ooxml_flag_on(rpr, name):
    if rpr is None:
        return False
    node = _child_local(rpr, name)
    if node is None:
        return False
    return _attr_local(node, "val").lower() not in {"0", "false", "off"}


def _wrap_md_run(raw, bold, italic):
    if not raw or not raw.strip():
        return raw
    m = re.match(r"^(\s*)([\s\S]*?)(\s*)$", raw)
    if not m:
        return raw
    lead, core, trail = m.groups()
    if bold and italic:
        return f"{lead}***{core}***{trail}"
    if bold:
        return f"{lead}**{core}**{trail}"
    if italic:
        return f"{lead}*{core}*{trail}"
    return raw


def _format_md_table(rows):
    clean = [r for r in rows if any(cell.strip() for cell in r)]
    if not clean:
        return ""
    cols = max(len(r) for r in clean)

    def _pad(row):
        return [
            re.sub(r"\n+", " ", row[i] if i < len(row) else "").replace("|", "\\|").strip()
            for i in range(cols)
        ]

    header = _pad(clean[0])
    sep = ["---"] * cols
    body = [f"| {' | '.join(_pad(r))} |" for r in clean[1:]]
    return "\n".join([f"| {' | '.join(header)} |", f"| {' | '.join(sep)} |", *body])


def _format_docx_paragraph(p):
    ppr = _child_local(p, "pPr")
    heading_level = 0
    is_list = False
    if ppr is not None:
        pstyle = _child_local(ppr, "pStyle")
        style_val = _attr_local(pstyle, "val").lower()
        if style_val == "title":
            heading_level = 1
        elif style_val == "subtitle":
            heading_level = 2
        else:
            hm = re.match(r"^(?:heading|head)\s*([1-6])$", style_val)
            if hm:
                heading_level = min(4, int(hm.group(1)))
        if _child_local(ppr, "numPr") is not None:
            is_list = True

    buf = []
    page_break = False

    def _walk(node, bold=False, italic=False):
        nonlocal page_break
        for child in node:
            tag = _local_tag(child.tag)
            if tag == "r":
                rpr = _child_local(child, "rPr")
                rb = bold or _ooxml_flag_on(rpr, "b")
                ri = italic or _ooxml_flag_on(rpr, "i")
                parts = []
                for inner in child:
                    itag = _local_tag(inner.tag)
                    if itag == "t" and inner.text:
                        parts.append(inner.text)
                    elif itag == "tab":
                        parts.append("\t")
                    elif itag == "br":
                        if _attr_local(inner, "type") == "page":
                            page_break = True
                        else:
                            parts.append("\n")
                buf.append(_wrap_md_run("".join(parts), rb and not heading_level, ri and not heading_level))
            elif tag in {"hyperlink", "ins", "smartTag", "sdt", "sdtContent"}:
                _walk(child, bold, italic)

    _walk(p)
    line = "".join(buf).strip()
    if not line:
        return "", page_break, False
    collapsed = re.sub(r"\s+", " ", line)
    if heading_level > 0:
        return f"{'#' * heading_level} {collapsed}", page_break, False
    if is_list:
        return f"- {collapsed}", page_break, True
    return line, page_break, False


def _format_pptx_paragraph(p, is_title=False, allow_bullet=False):
    ppr = _child_local(p, "pPr")
    lvl = int(_attr_local(ppr, "lvl") or 0) if ppr is not None else 0
    has_bu_none = ppr is not None and _child_local(ppr, "buNone") is not None
    has_explicit_bu = ppr is not None and (
        _child_local(ppr, "buChar") is not None or _child_local(ppr, "buAutoNum") is not None
    )
    buf = []
    for child in p:
        tag = _local_tag(child.tag)
        if tag == "r":
            rpr = _child_local(child, "rPr")
            b = _attr_local(rpr, "b").lower() in {"1", "true"}
            it = _attr_local(rpr, "i").lower() in {"1", "true"}
            tnode = _child_local(child, "t")
            if tnode is not None and tnode.text:
                buf.append(_wrap_md_run(tnode.text, b and not is_title, it and not is_title))
        elif tag == "br":
            buf.append("\n")
        elif tag == "fld":
            tnode = _child_local(child, "t")
            if tnode is not None and tnode.text:
                buf.append(tnode.text)
    text = "".join(buf).strip()
    if not text:
        return ""
    collapsed = re.sub(r"\s+", " ", text)
    if is_title:
        return f"## {collapsed}"
    if not has_bu_none and (has_explicit_bu or allow_bullet or lvl > 0):
        return f"- {collapsed}"
    return text


def _extract_drawing_table(tbl):
    rows = []
    for tr in _children_local(tbl, "tr"):
        row = []
        for tc in _children_local(tr, "tc"):
            paras = []
            for elem in tc.iter():
                if _local_tag(elem.tag) == "p":
                    txt = "".join(elem.itertext()).strip()
                    if txt:
                        paras.append(txt)
            row.append(" ".join(paras))
        rows.append(row)
    return _format_md_table(rows)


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
                root = ET.fromstring(slide_bytes)
                blocks = []
                saw_title = False
                for elem in root.iter():
                    tag = _local_tag(elem.tag)
                    if tag == "tbl":
                        md_table = _extract_drawing_table(elem)
                        if md_table:
                            blocks.append(md_table)
                    elif tag == "sp":
                        nvsp = _child_local(elem, "nvSpPr")
                        nvpr = _child_local(nvsp, "nvPr") if nvsp is not None else None
                        ph = _child_local(nvpr, "ph") if nvpr is not None else None
                        ph_type = _attr_local(ph, "type").lower()
                        is_title_box = ph_type in {"title", "ctrtitle"}
                        is_subtitle = ph_type == "subtitle"
                        txbody = _child_local(elem, "txBody")
                        if txbody is None:
                            continue
                        ps = _children_local(txbody, "p")
                        shape_lines = []
                        for p in ps:
                            formatted = _format_pptx_paragraph(
                                p,
                                is_title=is_title_box and not saw_title and not shape_lines,
                                allow_bullet=not is_title_box and not is_subtitle and len(ps) > 1,
                            )
                            if formatted:
                                shape_lines.append(formatted)
                        if shape_lines:
                            if is_title_box:
                                saw_title = True
                            if all(line.startswith("- ") for line in shape_lines):
                                blocks.append("\n".join(shape_lines))
                            else:
                                blocks.append("\n\n".join(shape_lines))
                if number in notes:
                    note_bytes = _safe_read_zip_member(zf, notes[number], budget)
                    note_lines = [line for line in _xml_paragraphs(note_bytes, {"p"}, {"t"}, {"br"}) if not line.isdigit()]
                    if note_lines:
                        blocks.append("---\n\n> **Speaker notes**\n> " + "\n> ".join(note_lines))
                content = sanitize_text("\n\n".join(blocks)).strip()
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
    body = _child_local(root, "body")
    if body is None:
        return [], 0
    sections = []
    blocks = []
    list_buf = []

    def _flush_list():
        if list_buf:
            blocks.append("\n".join(list_buf))
            list_buf.clear()

    def _flush_section():
        _flush_list()
        if blocks:
            sections.append("\n\n".join(blocks))
            blocks.clear()

    for child in body:
        tag = _local_tag(child.tag)
        if tag == "p":
            text, page_break, is_list = _format_docx_paragraph(child)
            if text:
                if is_list:
                    list_buf.append(text)
                else:
                    _flush_list()
                    blocks.append(text)
            if page_break:
                _flush_section()
        elif tag == "tbl":
            _flush_list()
            rows = []
            for tr in _children_local(child, "tr"):
                row = []
                for tc in _children_local(tr, "tc"):
                    cell_lines = []
                    for cp in _children_local(tc, "p"):
                        text, _, _ = _format_docx_paragraph(cp)
                        if text:
                            cell_lines.append(re.sub(r"^(?:#{1,4}\s+|- )", "", text))
                    row.append(" ".join(cell_lines))
                rows.append(row)
            md_table = _format_md_table(rows)
            if md_table:
                blocks.append(md_table)
    _flush_section()
    return _chunk_text_to_pages("\f".join(sections), display_name, document_id), 0


def _collect_odf_blocks(container, slide_mode=False):
    blocks = []
    list_buf = []
    saw_heading = False

    def _flush_list():
        if list_buf:
            blocks.append("\n".join(list_buf))
            list_buf.clear()

    def _walk(el):
        nonlocal saw_heading
        parent_tag = _local_tag(el.tag)
        for child in el:
            ln = _local_tag(child.tag)
            if ln == "h":
                _flush_list()
                try:
                    lvl = min(4, max(1, int(_attr_local(child, "outline-level") or 2)))
                except ValueError:
                    lvl = 2
                txt = re.sub(r"\s+", " ", "".join(child.itertext())).strip()
                if txt:
                    blocks.append(f"{'#' * lvl} {txt}")
                    saw_heading = True
            elif ln == "p":
                txt = "".join(child.itertext()).strip()
                if not txt:
                    continue
                if parent_tag == "list-item":
                    list_buf.append(f"- {txt}")
                else:
                    _flush_list()
                    if slide_mode and not saw_heading and not blocks and len(txt) <= 120:
                        blocks.append(f"## {txt}")
                        saw_heading = True
                    else:
                        blocks.append(txt)
            elif ln == "list":
                _walk(child)
                _flush_list()
            elif ln == "table":
                _flush_list()
                rows = []
                for tr in _children_local(child, "table-row"):
                    row = [re.sub(r"\s+", " ", "".join(tc.itertext())).strip() for tc in _children_local(tr, "table-cell")]
                    rows.append(row)
                md_table = _format_md_table(rows)
                if md_table:
                    blocks.append(md_table)
            elif ln == "notes":
                _flush_list()
                note_lines = ["".join(n.itertext()).strip() for n in child.iter() if _local_tag(n.tag) == "p"]
                note_lines = [n for n in note_lines if n]
                if note_lines:
                    blocks.append("---\n\n> **Speaker notes**\n> " + "\n> ".join(note_lines))
            elif ln in {"list-item", "frame", "text-box", "text"}:
                _walk(child)

    _walk(container)
    _flush_list()
    return "\n\n".join(blocks)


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
                content = sanitize_text(_collect_odf_blocks(elem, slide_mode=True)).strip()
                if content:
                    pages.append(Document(page_content=content, metadata={
                        "filename": display_name, "page": number, "document_id": document_id,
                    }))
                    number += 1
        return pages, 0
    container = root
    for elem in root.iter():
        if _local_tag(elem.tag) in {"text", "spreadsheet"}:
            container = elem
            break
    return _chunk_text_to_pages(_collect_odf_blocks(container), display_name, document_id), 0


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
