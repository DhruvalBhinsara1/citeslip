import JSZip from 'jszip'
import * as pdfjsLib from 'pdfjs-dist'
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import appGuideSections from './appGuide.json'

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl

export const APP_GUIDE_NAME = 'CiteSlip app guide'
const DB_NAME = 'citeslip-library-v1'
const DB_VERSION = 1
const STORE_DOCS = 'docs'
const MAX_FILE_BYTES = 50 * 1024 * 1024
const MAX_ZIP_UNCOMPRESSED = 100 * 1024 * 1024
const CHUNK_SIZE = 800
const CHUNK_OVERLAP = 120
const LOGICAL_PAGE_CHARS = 3500

const TEXT_EXTENSIONS = new Set([
  '.txt', '.md', '.markdown', '.mdx', '.rst', '.csv', '.tsv',
  '.json', '.jsonl', '.yaml', '.yml', '.xml', '.html', '.htm',
  '.log', '.ini', '.toml', '.cfg', '.conf', '.tex', '.bib',
  '.py', '.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs',
  '.css', '.scss', '.sql', '.sh', '.bash', '.zsh',
  '.java', '.c', '.cpp', '.cc', '.h', '.hpp',
  '.go', '.rs', '.rb', '.php', '.swift', '.kt', '.r', '.rtf',
])
const OFFICE_EXTENSIONS = new Set(['.pptx', '.docx', '.pages', '.odt', '.odp', '.ods'])
const SUPPORTED_EXTENSIONS = new Set(['.pdf', ...OFFICE_EXTENSIONS, ...TEXT_EXTENSIONS])

const HIDDEN_CHARS_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g
const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'can', 'did', 'do', 'does', 'for',
  'from', 'had', 'has', 'have', 'how', 'i', 'in', 'is', 'it', 'its', 'me', 'my', 'of',
  'on', 'or', 'our', 'say', 'she', 'so', 'some', 'tell', 'that', 'the', 'their', 'them',
  'there', 'these', 'they', 'this', 'those', 'to', 'us', 'was', 'we', 'were', 'what',
  'when', 'where', 'which', 'who', 'why', 'will', 'with', 'would', 'you', 'your',
])

const ABOUT_APP_RE = /cite\s?slip|\b(?:this|the) (?:app(?:lication)?|project|assistant)\b|\b(?:tech(?:nology)? stack|how (?:do|can|should) I use you|how to use you|(?:were|are) you (?:built|made)|(?:build|built|made|powers?) you|(?:what|who) are you|what can you do|(?:framework|technolog\w*) (?:do|did) you use)\b/i
const FOLLOW_UP_RE = /\b(?:it|its|they|their|them|this|these|that|those|former|latter|mentioned|above)\b|^(?:and\b|what about\b|how about\b|tell me more\b|give (?:me )?(?:an |some )?examples?\b)/i

export function sanitizeText(text) {
  return String(text || '').replace(HIDDEN_CHARS_RE, '')
}

function fileExtension(name) {
  const idx = name.lastIndexOf('.')
  return idx >= 0 ? name.slice(idx).toLowerCase() : ''
}

function safeDisplayName(raw) {
  const base = String(raw || '').replace(/\\/g, '/').split('/').pop().trim()
  const cleaned = base.replace(/[^\w.\- ()]+/g, '_').replace(/^[ .]+|[ .]+$/g, '')
  if (!cleaned) throw new Error('Provide a valid filename.')
  const ext = fileExtension(cleaned)
  if (!SUPPORTED_EXTENSIONS.has(ext)) {
    throw new Error('Supported files: PDF, PPTX, DOCX, Pages, ODT/ODP/ODS, and text/Markdown/code files.')
  }
  const stem = cleaned.slice(0, -ext.length).replace(/^[ .]+|[ .]+$/g, '').slice(0, 140)
  if (!stem) throw new Error('Provide a valid filename.')
  return `${stem}${ext}`
}

let dbPromise = null
function openDb() {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser.'))
      return
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE_DOCS)) {
        db.createObjectStore(STORE_DOCS, { keyPath: 'filename' })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error || new Error('Could not open browser document storage.'))
  })
  return dbPromise
}

async function idbGetAll() {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_DOCS, 'readonly')
    const req = tx.objectStore(STORE_DOCS).getAll()
    req.onsuccess = () => resolve(req.result || [])
    req.onerror = () => reject(req.error || new Error('Could not read local documents.'))
  })
}

async function idbGet(filename) {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_DOCS, 'readonly')
    const req = tx.objectStore(STORE_DOCS).get(filename)
    req.onsuccess = () => resolve(req.result || null)
    req.onerror = () => reject(req.error || new Error('Could not read local document.'))
  })
}

async function idbPut(record) {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_DOCS, 'readwrite')
    tx.objectStore(STORE_DOCS).put(record)
    tx.oncomplete = () => resolve(record)
    tx.onerror = () => reject(tx.error || new Error('Could not save document in browser storage.'))
  })
}

async function idbDelete(filename) {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_DOCS, 'readwrite')
    tx.objectStore(STORE_DOCS).delete(filename)
    tx.oncomplete = () => resolve(true)
    tx.onerror = () => reject(tx.error || new Error('Could not delete document from browser storage.'))
  })
}

function splitTextToLogicalPages(rawText) {
  const normalized = sanitizeText(rawText).replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim()
  if (!normalized) return []
  const sections = normalized.includes('\f') ? normalized.split('\f') : [normalized]
  const pages = []
  let pageNum = 1
  for (const section of sections) {
    const trimmed = section.trim()
    if (!trimmed) continue
    if (trimmed.length <= LOGICAL_PAGE_CHARS) {
      pages.push({ page: pageNum++, text: trimmed })
      continue
    }
    const lines = trimmed.split('\n')
    let buf = ''
    for (const line of lines) {
      if (buf && buf.length + line.length + 1 > LOGICAL_PAGE_CHARS) {
        pages.push({ page: pageNum++, text: buf.trim() })
        buf = ''
      }
      buf += (buf ? '\n' : '') + line
    }
    if (buf.trim()) pages.push({ page: pageNum++, text: buf.trim() })
  }
  return pages
}

function chunkPages(pages) {
  const chunks = []
  for (const { page, text } of pages) {
    const clean = sanitizeText(text).trim()
    if (!clean) continue
    if (clean.length <= CHUNK_SIZE) {
      chunks.push({ page, text: clean })
      continue
    }
    let start = 0
    while (start < clean.length) {
      let end = Math.min(clean.length, start + CHUNK_SIZE)
      if (end < clean.length) {
        const breakAt = Math.max(
          clean.lastIndexOf('\n\n', end),
          clean.lastIndexOf('. ', end),
          clean.lastIndexOf('\n', end),
          clean.lastIndexOf(' ', end),
        )
        if (breakAt > start + CHUNK_SIZE * 0.45) end = breakAt + 1
      }
      const slice = clean.slice(start, end).trim()
      if (slice) chunks.push({ page, text: slice })
      if (end >= clean.length) break
      start = Math.max(start + 1, end - CHUNK_OVERLAP)
    }
  }
  return chunks
}

async function extractPdfBytes(bytes) {
  const loadingTask = pdfjsLib.getDocument({ data: bytes })
  let doc
  try {
    doc = await loadingTask.promise
  } catch (err) {
    if (err?.name === 'PasswordException') {
      throw new Error('Password-protected PDFs are not supported.')
    }
    throw new Error('Could not read that PDF file.')
  }
  const pages = []
  try {
    for (let num = 1; num <= doc.numPages; num += 1) {
      const page = await doc.getPage(num)
      const content = await page.getTextContent()
      const text = sanitizeText(content.items.map((item) => ('str' in item ? item.str : '')).join(' '))
        .replace(/[ \t]{2,}/g, ' ')
        .trim()
      if (text) pages.push({ page: num, text })
    }
  } finally {
    await doc.destroy().catch(() => {})
  }
  return pages
}

function xmlParagraphs(xmlText, paraNames, textNames, breakNames = []) {
  const parser = new DOMParser()
  const doc = parser.parseFromString(xmlText, 'application/xml')
  const paras = new Set(paraNames)
  const texts = new Set(textNames)
  const breaks = new Set(breakNames)
  const lines = []
  const walker = doc.getElementsByTagName('*')
  for (let i = 0; i < walker.length; i += 1) {
    const el = walker[i]
    if (!paras.has(el.localName)) continue
    let buf = ''
    const inner = el.getElementsByTagName('*')
    for (let j = 0; j < inner.length; j += 1) {
      const node = inner[j]
      if (texts.has(node.localName) && node.textContent) buf += node.textContent
      else if (breaks.has(node.localName)) buf += '\n'
      else if (node.localName === 'tab') buf += '\t'
    }
    const line = buf.trim()
    if (line) lines.push(line)
  }
  return lines
}

async function safeLoadZip(bytes) {
  const zip = await JSZip.loadAsync(bytes)
  let total = 0
  zip.forEach((_path, file) => {
    total += file._data?.uncompressedSize || 0
  })
  if (total > MAX_ZIP_UNCOMPRESSED) {
    throw new Error('Archive uncompressed size exceeds the safety limit.')
  }
  return zip
}

async function extractPptx(bytes) {
  const zip = await safeLoadZip(bytes)
  const slides = new Map()
  const notes = new Map()
  zip.forEach((path, file) => {
    const sm = path.match(/^ppt\/slides\/slide(\d+)\.xml$/)
    if (sm) slides.set(Number(sm[1]), file)
    const nm = path.match(/^ppt\/notesSlides\/notesSlide(\d+)\.xml$/)
    if (nm) notes.set(Number(nm[1]), file)
  })
  const pages = []
  const sorted = Array.from(slides.keys()).sort((a, b) => a - b)
  for (const num of sorted) {
    const xml = await slides.get(num).async('string')
    const lines = xmlParagraphs(xml, ['p'], ['t'], ['br'])
    if (notes.has(num)) {
      const noteXml = await notes.get(num).async('string')
      const noteLines = xmlParagraphs(noteXml, ['p'], ['t'], ['br'])
      if (noteLines.length) lines.push('\nSpeaker notes:\n' + noteLines.join('\n'))
    }
    const text = sanitizeText(lines.join('\n')).trim()
    if (text) pages.push({ page: num, text })
  }
  return pages
}

async function extractDocx(bytes) {
  const zip = await safeLoadZip(bytes)
  const entry = zip.file('word/document.xml')
  if (!entry) throw new Error('That DOCX file is missing word/document.xml.')
  const xml = await entry.async('string')
  const parser = new DOMParser()
  const doc = parser.parseFromString(xml, 'application/xml')
  const sections = []
  let current = []
  const all = doc.getElementsByTagName('*')
  for (let i = 0; i < all.length; i += 1) {
    const el = all[i]
    if (el.localName !== 'p') continue
    let buf = ''
    let pageBreak = false
    const inner = el.getElementsByTagName('*')
    for (let j = 0; j < inner.length; j += 1) {
      const node = inner[j]
      if (node.localName === 't' && node.textContent) buf += node.textContent
      else if (node.localName === 'tab') buf += '\t'
      else if (node.localName === 'br') {
        const type = node.getAttribute('w:type') || node.getAttribute('type') || ''
        if (type === 'page') pageBreak = true
        else buf += '\n'
      }
    }
    const line = buf.trim()
    if (line) current.push(line)
    if (pageBreak && current.length) {
      sections.push(current.join('\n'))
      current = []
    }
  }
  if (current.length) sections.push(current.join('\n'))
  return splitTextToLogicalPages(sections.join('\f'))
}

async function extractOdf(bytes, ext) {
  const zip = await safeLoadZip(bytes)
  const entry = zip.file('content.xml')
  if (!entry) throw new Error('That OpenDocument file is missing content.xml.')
  const xml = await entry.async('string')
  const parser = new DOMParser()
  const doc = parser.parseFromString(xml, 'application/xml')
  if (ext === '.odp') {
    const pages = []
    let num = 1
    const all = doc.getElementsByTagName('*')
    for (let i = 0; i < all.length; i += 1) {
      if (all[i].localName !== 'page') continue
      const lines = []
      const inner = all[i].getElementsByTagName('*')
      for (let j = 0; j < inner.length; j += 1) {
        if (inner[j].localName === 'p') {
          const txt = (inner[j].textContent || '').trim()
          if (txt) lines.push(txt)
        }
      }
      const text = sanitizeText(lines.join('\n')).trim()
      if (text) pages.push({ page: num++, text })
    }
    return pages
  }
  const lines = []
  const all = doc.getElementsByTagName('*')
  for (let i = 0; i < all.length; i += 1) {
    if (all[i].localName === 'p' || all[i].localName === 'h') {
      const txt = (all[i].textContent || '').trim()
      if (txt) lines.push(txt)
    }
  }
  return splitTextToLogicalPages(lines.join('\n'))
}

async function extractPagesApple(bytes) {
  let zip
  try {
    zip = await safeLoadZip(bytes)
  } catch {
    throw new Error('This Apple Pages file cannot be read directly. Export it from Pages as PDF or DOCX and upload that.')
  }
  const preview = zip.file(/quicklook\/preview\.pdf$/i)[0]
  if (preview) {
    const pdfBytes = await preview.async('uint8array')
    return extractPdfBytes(pdfBytes)
  }
  const legacy = zip.file(/^index\.xml$/i)[0]
  if (legacy) {
    const xml = await legacy.async('string')
    const parser = new DOMParser()
    const doc = parser.parseFromString(xml, 'application/xml')
    const text = sanitizeText(doc.documentElement?.textContent || '')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 1)
      .join('\n')
    return splitTextToLogicalPages(text)
  }
  throw new Error('This Apple Pages file has no embedded preview PDF or XML text. Export it from Pages as PDF or DOCX and upload that.')
}

function decodeTextBytes(bytes) {
  const probe = bytes.subarray(0, 4096)
  const hasUtf16Bom = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)
  if (!hasUtf16Bom && probe.includes(0)) {
    throw new Error('This file appears to be binary rather than plain text.')
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes)
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes)
}

function stripRtf(text) {
  return text
    .replace(/\\'[0-9a-fA-F]{2}/g, ' ')
    .replace(/\\(par|line|tab)\b ?/g, (_m, cmd) => (cmd === 'tab' ? '\t' : '\n'))
    .replace(/\{\\[^{}]*\}/g, '')
    .replace(/\\[a-zA-Z]+-?\d* ?/g, '')
    .replace(/[{}]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function stripHtml(html) {
  const parser = new DOMParser()
  const doc = parser.parseFromString(html, 'text/html')
  doc.querySelectorAll('script, style, noscript').forEach((n) => n.remove())
  return sanitizeText(doc.body?.innerText || doc.body?.textContent || '').trim()
}

function publicDocMeta(record) {
  return {
    filename: record.filename,
    status: record.status,
    pages: record.pages,
    chunks: record.chunks,
    unreadable_pages: 0,
  }
}

export async function listLocalDocuments() {
  const records = await idbGetAll()
  return records
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .map(publicDocMeta)
}

export async function uploadLocalDocument(file) {
  const filename = safeDisplayName(file?.name)
  if (file.size === 0) throw new Error('The uploaded file is empty.')
  if (file.size > MAX_FILE_BYTES) throw new Error('File must be 50 MB or smaller.')
  const ext = fileExtension(filename)
  const buffer = await file.arrayBuffer()
  const bytes = new Uint8Array(buffer)

  if (ext === '.pdf') {
    const header = String.fromCharCode(...bytes.subarray(0, 5))
    if (header !== '%PDF-') throw new Error('That file does not look like a valid PDF.')
  } else if (OFFICE_EXTENSIONS.has(ext)) {
    const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05)
    if (!isZip) {
      throw new Error(
        `That ${ext} file does not look like a valid document archive.` +
        (ext === '.pages' ? ' Export Apple Pages as PDF or DOCX if needed.' : ''),
      )
    }
  }

  let extractedPages = []
  if (ext === '.pdf') extractedPages = await extractPdfBytes(bytes.slice())
  else if (ext === '.pptx') extractedPages = await extractPptx(bytes)
  else if (ext === '.docx') extractedPages = await extractDocx(bytes)
  else if (ext === '.odt' || ext === '.odp' || ext === '.ods') extractedPages = await extractOdf(bytes, ext)
  else if (ext === '.pages') extractedPages = await extractPagesApple(bytes)
  else {
    let text = decodeTextBytes(bytes)
    if (ext === '.html' || ext === '.htm') text = stripHtml(text)
    else if (ext === '.rtf') text = stripRtf(text)
    extractedPages = splitTextToLogicalPages(text)
  }

  const chunkItems = chunkPages(extractedPages)
  const status = chunkItems.length ? 'indexed' : 'no extractable text'
  const record = {
    filename,
    status,
    pages: extractedPages.length,
    chunks: chunkItems.length,
    type: file.type || (ext === '.pdf' ? 'application/pdf' : 'application/octet-stream'),
    size: file.size,
    updatedAt: Date.now(),
    blob: new Blob([buffer], { type: file.type || (ext === '.pdf' ? 'application/pdf' : 'application/octet-stream') }),
    extractedPages,
    chunkItems,
  }
  await idbPut(record)
  const documents = await listLocalDocuments()
  return { document: publicDocMeta(record), documents }
}

export async function deleteLocalDocument(filename) {
  await idbDelete(filename)
  const documents = await listLocalDocuments()
  return { deleted: filename, documents }
}

export async function getLocalDocumentText(filename) {
  const record = await idbGet(filename)
  if (!record) throw new Error('Document not found in this browser.')
  return { filename: record.filename, pages: record.extractedPages || [] }
}

export async function getLocalDocumentBlobUrl(filename) {
  const record = await idbGet(filename)
  if (!record?.blob) throw new Error('Document file not found in this browser.')
  return URL.createObjectURL(record.blob)
}

export function getLocalAbout() {
  return { sections: appGuideSections }
}

function tokenize(text) {
  return sanitizeText(text)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((tok) => tok.length >= 2 && !STOPWORDS.has(tok))
}

function rankChunksBm25(query, candidates) {
  if (!candidates.length) return []
  const qTokens = tokenize(query)
  const qPhrase = sanitizeText(query).toLowerCase().trim()
  if (!qTokens.length) return candidates.slice(0, 4)

  const docCount = candidates.length
  const docLens = candidates.map((c) => c.tokens.length || 1)
  const avgLen = docLens.reduce((a, b) => a + b, 0) / docCount
  const df = new Map()
  for (const cand of candidates) {
    const unique = new Set(cand.tokens)
    for (const tok of unique) {
      if (qTokens.includes(tok)) df.set(tok, (df.get(tok) || 0) + 1)
    }
  }

  const k1 = 1.5
  const b = 0.75
  const scored = candidates.map((cand, idx) => {
    const tf = new Map()
    for (const tok of cand.tokens) tf.set(tok, (tf.get(tok) || 0) + 1)
    let score = 0
    for (const tok of qTokens) {
      const freq = tf.get(tok) || 0
      if (!freq) continue
      const n = df.get(tok) || 0
      const idf = Math.log((docCount - n + 0.5) / (n + 0.5) + 1)
      score += idf * ((freq * (k1 + 1)) / (freq + k1 * (1 - b + (b * docLens[idx]) / avgLen)))
    }
    const lowerText = cand.text.toLowerCase()
    if (qPhrase.length >= 6 && lowerText.includes(qPhrase)) score += 4
    // Filename boost when user names the document
    const lowerName = (cand.filename || '').toLowerCase()
    if (qTokens.some((tok) => tok.length >= 4 && lowerName.includes(tok))) score += 1.2
    return { ...cand, score }
  })

  scored.sort((a, b) => b.score - a.score)
  const positive = scored.filter((item) => item.score > 0)
  return (positive.length ? positive : scored).slice(0, 4)
}

export async function retrieveLocalExcerpts(question, recentConversation = []) {
  const lastQ = recentConversation.length ? recentConversation[recentConversation.length - 1][0] : ''
  const isFollowUp = recentConversation.length > 0 && FOLLOW_UP_RE.test(question)
  const includeGuide = ABOUT_APP_RE.test(question) || (isFollowUp && ABOUT_APP_RE.test(lastQ))

  const query = isFollowUp
    ? `${question} ${recentConversation.slice(-2).map(([q]) => q.slice(0, 180)).join(' ')}`
    : question

  const candidates = []
  if (includeGuide) {
    for (const sec of appGuideSections) {
      const text = `${APP_GUIDE_NAME} - ${sec.title}\n${sec.body}`
      candidates.push({
        filename: APP_GUIDE_NAME,
        section: sec.title,
        text,
        tokens: tokenize(text),
      })
    }
  } else {
    const records = await idbGetAll()
    for (const rec of records) {
      if (rec.status !== 'indexed') continue
      for (const ch of rec.chunkItems || []) {
        candidates.push({
          filename: rec.filename,
          page: ch.page,
          text: ch.text,
          tokens: tokenize(ch.text),
        })
      }
    }
  }

  return rankChunksBm25(query, candidates).map(({ filename, page, section, text }) => ({
    filename,
    ...(section ? { section } : { page }),
    text,
  }))
}
