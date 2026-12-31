import { useEffect, useRef, useState } from 'react'
import { Download, ExternalLink, FileText, X } from 'lucide-react'
import { getDocumentText, IS_BROWSER_MODE, resolveDocumentPreviewUrl } from '../api'
import { DocPreviewSkeleton } from './Skeleton'

export default function DocPreview({ doc, onClose }) {
  const [textPreview, setTextPreview] = useState({ loading: false, pages: [], error: '' })
  const [fileUrl, setFileUrl] = useState({ url: '', error: '' })
  const [pdfLoaded, setPdfLoaded] = useState(false)
  const bodyRef = useRef(null)
  const isPdf = Boolean(doc?.filename?.toLowerCase().endsWith('.pdf'))
  const isPptx = Boolean(doc?.filename?.toLowerCase().endsWith('.pptx') || doc?.filename?.toLowerCase().endsWith('.odp'))
  const iframeKey = `${doc?.filename ?? ''}:${doc?.page ?? ''}:${doc?.nonce ?? 0}`

  useEffect(() => {
    setPdfLoaded(false)
  }, [iframeKey])

  useEffect(() => {
    if (!doc) return
    function onKeyDown(event) {
      if (event.key === 'Escape') {
        if (document.querySelector('.settings-backdrop, .cmd-backdrop, dialog[open]')) return
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [doc, onClose])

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
  const unitLabel = isPptx ? 'Slide' : 'Page'

  return (
    <>
      <div className="preview-backdrop" aria-hidden="true" onClick={onClose} />
      <aside className="doc-preview" aria-label={`Previewing ${doc.filename}`}>
        <header className="doc-preview-head">
          <div className="doc-preview-title">
            <FileText size={16} aria-hidden="true" />
            <span title={doc.filename}>{doc.filename}</span>
            {doc.page != null && <em className="doc-preview-page">{isPptx ? `s. ${doc.page}` : `p. ${doc.page}`}</em>}
          </div>
          <div className="doc-preview-actions">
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
              onClick={onClose}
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
                  className={`doc-text-page${doc.page === page ? ' is-target' : ''}`}
                >
                  <div className="doc-text-page-label">{unitLabel} {page}</div>
                  <pre>{text}</pre>
                </section>
              ))}
            </div>
          )}
        </div>
      </aside>
    </>
  )
}
