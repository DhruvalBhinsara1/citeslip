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
      const parts = []
      let lastY = null
      for (const item of content.items) {
        if (!('str' in item)) continue
        const str = item.str
        const y = Array.isArray(item.transform) ? item.transform[5] : null
        if (lastY != null && y != null && Math.abs(y - lastY) > 14 && parts.length) {
          if (!parts[parts.length - 1].endsWith('\n')) parts.push('\n\n')
        } else if (item.hasEOL) {
          parts.push(str + '\n')
          lastY = y
          continue
        } else if (parts.length && str && !parts[parts.length - 1].endsWith(' ') && !parts[parts.length - 1].endsWith('\n') && !str.startsWith(' ')) {
          parts.push(' ')
        }
        parts.push(str)
        if (y != null) lastY = y
      }
      const text = sanitizeText(parts.join(''))
        .replace(/[ \t]+\n/g, '\n')
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
      if (text) pages.push({ page: num, text })
    }
  } finally {
    // pdf.js 6 closes documents through the loading task; the document itself has no destroy().
    await loadingTask.destroy().catch(() => {})
  }
  return pages
}

function childByLocal(el, name) {
  for (let i = 0; i < el.children.length; i += 1) {
    if (el.children[i].localName === name) return el.children[i]
  }
  return null
}

function childrenByLocal(el, name) {
  const out = []
  for (let i = 0; i < el.children.length; i += 1) {
    if (el.children[i].localName === name) out.push(el.children[i])
  }
  return out
}

function attrLocal(el, name) {
  if (!el?.attributes) return ''
  for (let i = 0; i < el.attributes.length; i += 1) {
    const attr = el.attributes[i]
    if (attr.localName === name || attr.name === name) return attr.value
  }
  return ''
}

function ooxmlFlagOn(rPr, name) {
  if (!rPr) return false
  const node = childByLocal(rPr, name)
  if (!node) return false
  const val = attrLocal(node, 'val').toLowerCase()
  return val !== '0' && val !== 'false' && val !== 'off'
}

function wrapMarkdownRun(raw, bold, italic) {
  if (!raw || !raw.trim()) return raw
  const match = raw.match(/^(\s*)([\s\S]*?)(\s*)$/)
  if (!match) return raw
  const [, lead, core, trail] = match
  if (bold && italic) return `${lead}***${core}***${trail}`
  if (bold) return `${lead}**${core}**${trail}`
  if (italic) return `${lead}*${core}*${trail}`
  return raw
}

function formatMarkdownTable(rows) {
  const clean = rows.filter((r) => r.some((cell) => cell.trim()))
  if (!clean.length) return ''
  const cols = Math.max(...clean.map((r) => r.length))
  const pad = (r) => Array.from({ length: cols }, (_, i) => (r[i] || '').replace(/\|/g, '\\|').replace(/\n+/g, ' ').trim())
  const header = pad(clean[0])
  const sep = header.map(() => '---')
  const body = clean.slice(1).map((r) => `| ${pad(r).join(' | ')} |`)
  return [`| ${header.join(' | ')} |`, `| ${sep.join(' | ')} |`, ...body].join('\n')
}

function formatDocxParagraph(p) {
  const pPr = childByLocal(p, 'pPr')
  let headingLevel = 0
  let isList = false
  if (pPr) {
    const pStyle = childByLocal(pPr, 'pStyle')
    const styleVal = attrLocal(pStyle, 'val').toLowerCase()
    if (styleVal === 'title') headingLevel = 1
    else if (styleVal === 'subtitle') headingLevel = 2
    else {
      const hm = styleVal.match(/^(?:heading|head)\s*([1-6])$/)
      if (hm) headingLevel = Math.min(4, Number(hm[1]))
    }
    if (childByLocal(pPr, 'numPr')) isList = true
  }

  let buf = ''
  let pageBreak = false
  const walkRunChildren = (node, bold, italic) => {
    for (let i = 0; i < node.children.length; i += 1) {
      const child = node.children[i]
      const ln = child.localName
      if (ln === 'r') {
        const rPr = childByLocal(child, 'rPr')
        const rb = bold || ooxmlFlagOn(rPr, 'b')
        const ri = italic || ooxmlFlagOn(rPr, 'i')
        let rText = ''
        for (let j = 0; j < child.children.length; j += 1) {
          const inner = child.children[j]
          if (inner.localName === 't' && inner.textContent) rText += inner.textContent
          else if (inner.localName === 'tab') rText += '\t'
          else if (inner.localName === 'br') {
            if (attrLocal(inner, 'type') === 'page') pageBreak = true
            else rText += '\n'
          }
        }
        buf += wrapMarkdownRun(rText, rb && !headingLevel, ri && !headingLevel)
      } else if (ln === 'hyperlink' || ln === 'ins' || ln === 'smartTag' || ln === 'sdt' || ln === 'sdtContent') {
        walkRunChildren(child, bold, italic)
      }
    }
  }
  walkRunChildren(p, false, false)

  const line = buf.trim()
  if (!line) return { text: '', pageBreak }
  if (headingLevel > 0) {
    const cleanHeading = line.replace(/\n+/g, ' ')
    return { text: `${'#'.repeat(headingLevel)} ${cleanHeading}`, pageBreak, isBlock: true }
  }
  if (isList) {
    return { text: `- ${line.replace(/\n+/g, ' ')}`, pageBreak, isList: true }
  }
  return { text: line, pageBreak }
}

function formatPptxParagraph(p, { isTitle = false, allowBullet = false } = {}) {
  const pPr = childByLocal(p, 'pPr')
  const lvl = Number(attrLocal(pPr, 'lvl') || 0)
  const hasBuNone = Boolean(pPr && childByLocal(pPr, 'buNone'))
  const hasExplicitBu = Boolean(pPr && (childByLocal(pPr, 'buChar') || childByLocal(pPr, 'buAutoNum')))
  let buf = ''
  for (let i = 0; i < p.children.length; i += 1) {
    const child = p.children[i]
    if (child.localName === 'r') {
      const rPr = childByLocal(child, 'rPr')
      const b = rPr ? attrLocal(rPr, 'b') === '1' || attrLocal(rPr, 'b') === 'true' : false
      const it = rPr ? attrLocal(rPr, 'i') === '1' || attrLocal(rPr, 'i') === 'true' : false
      const tNode = childByLocal(child, 't')
      if (tNode?.textContent) buf += wrapMarkdownRun(tNode.textContent, b && !isTitle, it && !isTitle)
    } else if (child.localName === 'br') {
      buf += '\n'
    } else if (child.localName === 'fld') {
      const tNode = childByLocal(child, 't')
      if (tNode?.textContent) buf += tNode.textContent
    }
  }
  const text = buf.trim()
  if (!text) return ''
  if (isTitle) return `## ${text.replace(/\n+/g, ' ')}`
  const shouldBullet = !hasBuNone && (hasExplicitBu || allowBullet || lvl > 0)
  if (shouldBullet) return `- ${text.replace(/\n+/g, ' ')}`
  return text
}

function extractDrawingTable(tbl) {
  const rows = []
  const trs = childrenByLocal(tbl, 'tr')
  for (const tr of trs) {
    const row = []
    for (const tc of childrenByLocal(tr, 'tc')) {
      const paras = []
      const all = tc.getElementsByTagName('*')
      for (let i = 0; i < all.length; i += 1) {
        if (all[i].localName === 'p') {
          const line = (all[i].textContent || '').trim()
          if (line) paras.push(line)
        }
      }
      row.push(paras.join(' '))
    }
    rows.push(row)
  }
  return formatMarkdownTable(rows)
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
  const parser = new DOMParser()
  for (const num of sorted) {
    const xml = await slides.get(num).async('string')
    const doc = parser.parseFromString(xml, 'application/xml')
    const blocks = []
    let sawTitle = false

    const all = doc.getElementsByTagName('*')
    for (let i = 0; i < all.length; i += 1) {
      const el = all[i]
      if (el.localName === 'tbl') {
        const mdTable = extractDrawingTable(el)
        if (mdTable) blocks.push(mdTable)
      } else if (el.localName === 'sp') {
        const nvSpPr = childByLocal(el, 'nvSpPr')
        const nvPr = nvSpPr ? childByLocal(nvSpPr, 'nvPr') : null
        const ph = nvPr ? childByLocal(nvPr, 'ph') : null
        const phType = attrLocal(ph, 'type').toLowerCase()
        const isTitleBox = phType === 'title' || phType === 'ctrtitle'
        const isSubTitle = phType === 'subtitle'
        const txBody = childByLocal(el, 'txBody')
        if (!txBody) continue
        const ps = childrenByLocal(txBody, 'p')
        const shapeLines = []
        for (const p of ps) {
          const formatted = formatPptxParagraph(p, {
            isTitle: isTitleBox && !sawTitle && shapeLines.length === 0,
            allowBullet: !isTitleBox && !isSubTitle && ps.length > 1,
          })
          if (formatted) shapeLines.push(formatted)
        }
        if (shapeLines.length) {
          if (isTitleBox) sawTitle = true
          const joined = shapeLines.every((l) => l.startsWith('- '))
            ? shapeLines.join('\n')
            : shapeLines.join('\n\n')
          blocks.push(joined)
        }
      }
    }

    if (notes.has(num)) {
      const noteXml = await notes.get(num).async('string')
      const noteLines = xmlParagraphs(noteXml, ['p'], ['t'], ['br'])
        .filter((l) => !/^\d+$/.test(l))
      if (noteLines.length) {
        blocks.push('---\n\n> **Speaker notes**\n> ' + noteLines.join('\n> '))
      }
    }

    const text = sanitizeText(blocks.join('\n\n')).trim()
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
  const body = doc.getElementsByTagName('*')
  let bodyEl = null
  for (let i = 0; i < body.length; i += 1) {
    if (body[i].localName === 'body') {
      bodyEl = body[i]
      break
    }
  }
  if (!bodyEl) return []

  const sections = []
  let blocks = []
  let listBuf = []
  const flushList = () => {
    if (listBuf.length) {
      blocks.push(listBuf.join('\n'))
      listBuf = []
    }
  }
  const flushSection = () => {
    flushList()
    if (blocks.length) {
      sections.push(blocks.join('\n\n'))
      blocks = []
    }
  }

  for (let i = 0; i < bodyEl.children.length; i += 1) {
    const child = bodyEl.children[i]
    if (child.localName === 'p') {
      const { text, pageBreak, isList } = formatDocxParagraph(child)
      if (text) {
        if (isList) listBuf.push(text)
        else {
          flushList()
          blocks.push(text)
        }
      }
      if (pageBreak) flushSection()
    } else if (child.localName === 'tbl') {
      flushList()
      const rows = []
      for (const tr of childrenByLocal(child, 'tr')) {
        const row = []
        for (const tc of childrenByLocal(tr, 'tc')) {
          const cellLines = []
          for (const cp of childrenByLocal(tc, 'p')) {
            const { text } = formatDocxParagraph(cp)
            if (text) cellLines.push(text.replace(/^#{1,4}\s+/, '').replace(/^- /, ''))
          }
          row.push(cellLines.join(' '))
        }
        rows.push(row)
      }
      const mdTable = formatMarkdownTable(rows)
      if (mdTable) blocks.push(mdTable)
    }
  }
  flushSection()
  return splitTextToLogicalPages(sections.join('\f'))
}

function collectOdfBlocks(container, { slideMode = false } = {}) {
  const blocks = []
  let listBuf = []
  let sawHeading = false
  const flushList = () => {
    if (listBuf.length) {
      blocks.push(listBuf.join('\n'))
      listBuf = []
    }
  }
  const walk = (el) => {
    for (let i = 0; i < el.children.length; i += 1) {
      const child = el.children[i]
      const ln = child.localName
      if (ln === 'h') {
        flushList()
        const lvl = Math.min(4, Math.max(1, Number(attrLocal(child, 'outline-level') || 2)))
        const txt = (child.textContent || '').trim().replace(/\s+/g, ' ')
        if (txt) {
          blocks.push(`${'#'.repeat(lvl)} ${txt}`)
          sawHeading = true
        }
      } else if (ln === 'p') {
        const txt = (child.textContent || '').trim()
        if (!txt) continue
        if (el.localName === 'list-item') {
          listBuf.push(`- ${txt}`)
        } else {
          flushList()
          if (slideMode && !sawHeading && blocks.length === 0 && txt.length <= 120) {
            blocks.push(`## ${txt}`)
            sawHeading = true
          } else {
            blocks.push(txt)
          }
        }
      } else if (ln === 'list') {
        walk(child)
        flushList()
      } else if (ln === 'table') {
        flushList()
        const rows = []
        for (const tr of childrenByLocal(child, 'table-row')) {
          const row = []
          for (const tc of childrenByLocal(tr, 'table-cell')) {
            row.push((tc.textContent || '').trim().replace(/\s+/g, ' '))
          }
          rows.push(row)
        }
        const mdTable = formatMarkdownTable(rows)
        if (mdTable) blocks.push(mdTable)
      } else if (ln === 'notes') {
        flushList()
        const noteLines = []
        const inner = child.getElementsByTagName('*')
        for (let j = 0; j < inner.length; j += 1) {
          if (inner[j].localName === 'p') {
            const t = (inner[j].textContent || '').trim()
            if (t) noteLines.push(t)
          }
        }
        if (noteLines.length) blocks.push('---\n\n> **Speaker notes**\n> ' + noteLines.join('\n> '))
      } else if (ln === 'list-item' || ln === 'frame' || ln === 'text-box' || ln === 'text') {
        walk(child)
      }
    }
  }
  walk(container)
  flushList()
  return blocks.join('\n\n')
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
      const text = sanitizeText(collectOdfBlocks(all[i], { slideMode: true })).trim()
      if (text) pages.push({ page: num++, text })
    }
    return pages
  }
  const all = doc.getElementsByTagName('*')
  let rootContainer = doc.documentElement
  for (let i = 0; i < all.length; i += 1) {
    if (all[i].localName === 'text' || all[i].localName === 'spreadsheet') {
      rootContainer = all[i]
      break
    }
  }
  return splitTextToLogicalPages(collectOdfBlocks(rootContainer))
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

function rankChunksBm25(query, candidates, count) {
  if (!candidates.length) return []
  const qTokens = tokenize(query)
  const qPhrase = sanitizeText(query).toLowerCase().trim()
  if (!qTokens.length) return candidates.slice(0, count)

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
  return (positive.length ? positive : scored).slice(0, count)
}

export async function retrieveLocalExcerpts(question, recentConversation = [], count = 4) {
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

  return rankChunksBm25(query, candidates, count).map(({ filename, page, section, text }) => ({
    filename,
    ...(section ? { section } : { page }),
    text,
  }))
}
