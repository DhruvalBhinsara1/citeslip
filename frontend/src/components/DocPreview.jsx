import { useEffect, useMemo, useRef, useState } from 'react'
import { Code2, Download, ExternalLink, Eye, FileText, X } from 'lucide-react'
import { getDocumentText, IS_BROWSER_MODE, resolveDocumentPreviewUrl } from '../api'
import MarkdownText from './MarkdownText'
import { DocPreviewSkeleton } from './Skeleton'

const CODE_EXTENSIONS = new Set([
  '.py', '.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs',
  '.css', '.scss', '.sql', '.sh', '.bash', '.zsh',
  '.java', '.c', '.cpp', '.cc', '.h', '.hpp',
  '.go', '.rs', '.rb', '.php', '.swift', '.kt', '.r',
  '.json', '.jsonl', '.yaml', '.yml', '.xml', '.ini', '.toml', '.cfg', '.conf',
  '.tex', '.bib', '.log',
])
const TABLE_EXTENSIONS = new Set(['.csv', '.tsv'])
const SLIDE_EXTENSIONS = new Set(['.pptx', '.odp'])
const MARKDOWN_EXTENSIONS = new Set([
  '.md', '.markdown', '.mdx', '.rst', '.txt', '.docx', '.pptx',
  '.pages', '.odt', '.odp', '.ods', '.rtf', '.html', '.htm',
])

const MAX_TABLE_ROWS = 200

function fileExt(name) {
  const s = String(name || '')
  const idx = s.lastIndexOf('.')
  return idx >= 0 ? s.slice(idx).toLowerCase() : ''
}

function parseDelimited(text, delimiter) {
  const rows = []
  let row = []
  let cell = ''
  let inQuotes = false
  const src = String(text || '').replace(/\r\n?/g, '\n')
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i]
    if (inQuotes) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"'
        i += 1
      } else if (ch === '"') {
        inQuotes = false
      } else {
        cell += ch
      }
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === delimiter) {
      row.push(cell.trim())
      cell = ''
    } else if (ch === '\n') {
      row.push(cell.trim())
      if (row.some(Boolean)) rows.push(row)
      row = []
      cell = ''
    } else {
      cell += ch
    }
  }
  row.push(cell.trim())
  if (row.some(Boolean)) rows.push(row)
  return rows
}

function formatCode(text, ext) {
  if (ext === '.json') {
    try {
      return JSON.stringify(JSON.parse(text), null, 2)
    } catch {
      return text
    }
  }
  return text
}

function DelimitedPreview({ text, ext }) {
  const { header, body, truncated } = useMemo(() => {
    const delimiter = ext === '.tsv' ? '\t' : ','
    const rows = parseDelimited(text, delimiter)
    if (!rows.length) return { header: [], body: [], truncated: 0 }
    const colCount = Math.max(...rows.slice(0, MAX_TABLE_ROWS + 1).map((r) => r.length))
    const pad = (r) => Array.from({ length: colCount }, (_, i) => r[i] ?? '')
    const limited = rows.slice(1, MAX_TABLE_ROWS + 1).map(pad)
    return {
      header: pad(rows[0]),
      body: limited,
      truncated: Math.max(0, rows.length - 1 - MAX_TABLE_ROWS),
    }
  }, [text, ext])

  if (!header.length) return <p className="doc-text-status">Empty table.</p>

  return (
    <div className="doc-table-preview">
      <div className="md-table-wrap">
        <table className="md-table">
          <thead>
            <tr>
              {header.map((col, idx) => (
                <th key={`th-${idx}`}>{col || `Col ${idx + 1}`}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {body.map((row, rIdx) => (
              <tr key={`tr-${rIdx}`}>
                {row.map((cell, cIdx) => (
                  <td key={`td-${rIdx}-${cIdx}`}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {truncated > 0 && (
        <p className="doc-table-note">Showing first {MAX_TABLE_ROWS} rows ({truncated} more hidden in preview).</p>
      )}
    </div>
  )
}

export default function DocPreview({ doc, onClose }) {
  const [textPreview, setTextPreview] = useState({ loading: false, pages: [], error: '' })
  const [fileUrl, setFileUrl] = useState({ url: '', error: '' })
  const [pdfLoaded, setPdfLoaded] = useState(false)
  const [rawMode, setRawMode] = useState(false)
  const [closing, setClosing] = useState(false)
  const startClose = () => setClosing(true) // onClose runs when the slide-out ends
  const bodyRef = useRef(null)

  const ext = fileExt(doc?.filename)
  const isPdf = ext === '.pdf'
  const isSlide = SLIDE_EXTENSIONS.has(ext)
  const isTable = TABLE_EXTENSIONS.has(ext)
  const isCode = CODE_EXTENSIONS.has(ext)
  const canRenderFormatted = !isPdf && (MARKDOWN_EXTENSIONS.has(ext) || isTable || !isCode)
  const iframeKey = `${doc?.filename ?? ''}:${doc?.page ?? ''}:${doc?.nonce ?? 0}`

  useEffect(() => {
    setPdfLoaded(false)
    setRawMode(false)
    setClosing(false)
  }, [iframeKey])

  useEffect(() => {
    if (!doc) return
    function onKeyDown(event) {
      if (event.key === 'Escape') {
        if (document.querySelector('.settings-backdrop, .cmd-backdrop, dialog[open]')) return
        setClosing(true)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [doc])

  useEffect(() => {
    if (!doc) return undefined
    let active = true
    let revoke = null
    setFileUrl({ url: '', error: '' })
    resolveDocumentPreviewUrl(doc.filename, isPdf ? doc.page : null)
      .then((res) => {
        if (!active) {
          res.revoke?.()
          return
        }
        revoke = res.revoke
        setFileUrl({ url: res.url, error: '' })
      })
      .catch((err) => {
        if (active) setFileUrl({ url: '', error: err.message })
      })
    return () => {
      active = false
      revoke?.()
    }
  }, [doc, isPdf])

  useEffect(() => {
    if (!doc || isPdf) return
    const controller = new AbortController()
    setTextPreview({ loading: true, pages: [], error: '' })
    getDocumentText(doc.filename, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setTextPreview({ loading: false, pages: Array.isArray(data.pages) ? data.pages : [], error: '' })
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setTextPreview({ loading: false, pages: [], error: err.message })
        }
      })
    return () => controller.abort()
  }, [doc, isPdf])

  useEffect(() => {
    if (!doc || isPdf || doc.page == null || !textPreview.pages.length) return
    const target = bodyRef.current?.querySelector(`[data-preview-page="${doc.page}"]`)
    target?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }, [doc, isPdf, textPreview.pages])

  if (!doc) return null
  const unitLabel = isSlide ? 'Slide' : 'Page'
  const showFormatted = canRenderFormatted && !rawMode

  return (
    <>
      <div className={`preview-backdrop${closing ? ' is-closing' : ''}`} aria-hidden="true" onClick={startClose} />
      <aside
        className={`doc-preview${closing ? ' is-closing' : ''}`}
        aria-label={`Previewing ${doc.filename}`}
        inert={closing}
        onAnimationEnd={(event) => {
          if (closing && event.target === event.currentTarget) onClose()
        }}
      >
        <header className="doc-preview-head">
          <div className="doc-preview-title">
            <FileText size={16} aria-hidden="true" />
            <span title={doc.filename}>{doc.filename}</span>
            {doc.page != null && <em className="doc-preview-page">{isSlide ? `s. ${doc.page}` : `p. ${doc.page}`}</em>}
          </div>
          <div className="doc-preview-actions">
            {canRenderFormatted && (
              <button
                type="button"
                className={`doc-mode-toggle${rawMode ? ' is-raw' : ''}`}
                aria-label={rawMode ? 'Switch to rendered document view' : 'Switch to raw text view'}
                title={rawMode ? 'Rendered view' : 'Raw source'}
                onClick={() => setRawMode((prev) => !prev)}
              >
                {rawMode ? <Eye size={13} aria-hidden="true" /> : <Code2 size={13} aria-hidden="true" />}
                <span>{rawMode ? 'Rendered' : 'Raw'}</span>
              </button>
            )}
            {fileUrl.url && (
              <a
                href={fileUrl.url}
                download={IS_BROWSER_MODE && !isPdf ? doc.filename : undefined}
                target="_blank"
                rel="noopener noreferrer"
                className="doc-preview-btn"
                aria-label={isPdf ? `Open ${doc.filename} in a new tab` : `Download ${doc.filename}`}
                title={isPdf ? 'Open in new tab' : 'Open / Download'}
              >
                {isPdf ? <ExternalLink size={15} /> : <Download size={15} />}
              </a>
            )}
            <button
              type="button"
              className="doc-preview-btn"
              aria-label="Close document preview"
              title="Close preview"
              onClick={startClose}
            >
              <X size={16} />
            </button>
          </div>
        </header>
        <div className="doc-preview-body" ref={bodyRef}>
          {isPdf ? (
            <div className="doc-pdf-stage">
              {fileUrl.error && <p className="doc-text-status is-err">{fileUrl.error}</p>}
              {!fileUrl.error && !pdfLoaded && (
                <div className="doc-pdf-skel">
                  <DocPreviewSkeleton />
                </div>
              )}
              {fileUrl.url && (
                <iframe
                  key={iframeKey}
                  className={pdfLoaded ? 'is-ready' : ''}
                  src={fileUrl.url}
                  title={`PDF preview: ${doc.filename}`}
                  onLoad={() => setPdfLoaded(true)}
                />
              )}
            </div>
          ) : (
            <div className="doc-text-preview">
              {textPreview.loading && <DocPreviewSkeleton />}
              {textPreview.error && <p className="doc-text-status is-err">{textPreview.error}</p>}
              {!textPreview.loading && !textPreview.error && !textPreview.pages.length && (
                <p className="doc-text-status">No extractable text found in this file.</p>
              )}
              {textPreview.pages.map(({ page, text }) => (
                <section
                  key={page}
                  data-preview-page={page}
                  className={`doc-text-page${isSlide ? ' is-slide' : ''}${doc.page === page ? ' is-target' : ''}`}
                >
                  <div className="doc-text-page-label">
                    <span>{unitLabel} {page}</span>
                    {ext && <span className="doc-text-page-ext">{ext.slice(1).toUpperCase()}</span>}
                  </div>
                  {showFormatted ? (
                    isTable ? (
                      <DelimitedPreview text={text} ext={ext} />
                    ) : (
                      <div className="doc-rendered">
                        <MarkdownText text={text} />
                      </div>
                    )
                  ) : isCode && !rawMode ? (
                    <pre className="doc-code-view"><code>{formatCode(text, ext)}</code></pre>
                  ) : (
                    <pre className="doc-raw-view">{text}</pre>
                  )}
                </section>
              ))}
            </div>
          )}
        </div>
      </aside>
    </>
  )
}
