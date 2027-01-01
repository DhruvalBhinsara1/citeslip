import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Coffee,
  FileText,
  Info,
  Loader2,
  MessageSquare,
  Moon,
  PanelLeftClose,
  Plus,
  Search,
  Settings,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import AdSlot from './AdSlot'
import { foldAway, useFadeOut } from '../motion'
import { MascotAvatar } from './PixelMascot'
import { SourceListSkeleton } from './Skeleton'
import { readBoolPref, SOURCES_STORAGE_KEY, writeBoolPref } from '../settings'

function bucketLabel(timestamp) {
  const now = new Date()
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const startYesterday = startToday - 86400000
  if (timestamp >= startToday) return 'Today'
  if (timestamp >= startYesterday) return 'Yesterday'
  return 'Earlier'
}

export default function WorkspaceSidebar({
  open,
  onClose,
  mascotMood,
  documents,
  documentStatus,
  uploadNotice,
  onDismissNotice,
  uploading,
  resetting,
  chats,
  activeId,
  theme,
  onNewChat,
  onSelectChat,
  onOpenPalette,
  onUploadClick,
  onDropFiles,
  onRetryDocs,
  onPreviewDoc,
  onDeleteDoc,
  deletingDoc,
  onOpenAbout,
  onOpenSettings,
  onToggleTheme,
}) {
  const [sourcesOpen, setSourcesOpen] = useState(() => readBoolPref(SOURCES_STORAGE_KEY, true))
  const [dragOver, setDragOver] = useState(false)
  const backdrop = useFadeOut(open)
  const [armedDelete, setArmedDelete] = useState('')
  const armedTimer = useRef(null)

  useEffect(() => () => clearTimeout(armedTimer.current), [])

  useEffect(() => {
    writeBoolPref(SOURCES_STORAGE_KEY, sourcesOpen)
  }, [sourcesOpen])

  useEffect(() => {
    if (!open || window.innerWidth > 960) return
    function handleKey(event) {
      if (event.key === 'Escape') {
        if (document.querySelector('.tour-layer, .settings-backdrop, .cmd-backdrop, dialog[open]')) return
        onClose()
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [open, onClose])

  const groupedChats = useMemo(() => {
    const entries = Object.entries(chats).sort(([, a], [, b]) => b.updatedAt - a.updatedAt)
    const groups = { Today: [], Yesterday: [], Earlier: [] }
    for (const entry of entries) {
      groups[bucketLabel(entry[1].updatedAt)].push(entry)
    }
    return ['Today', 'Yesterday', 'Earlier']
      .map((label) => ({ label, entries: groups[label] }))
      .filter((g) => g.entries.length > 0)
  }, [chats])

  function handleDragOver(event) {
    event.preventDefault()
    if (!dragOver) setDragOver(true)
  }

  function handleDragLeave(event) {
    if (!event.currentTarget.contains(event.relatedTarget)) setDragOver(false)
  }

  function handleDrop(event) {
    event.preventDefault()
    setDragOver(false)
    const files = Array.from(event.dataTransfer?.files ?? [])
    if (files.length) {
      setSourcesOpen(true)
      onDropFiles(files)
    }
  }

  return (
    <>
      {backdrop.mounted && <div className={`rail-backdrop${backdrop.closing ? ' fade-away' : ''}`} inert={backdrop.closing} aria-hidden="true" onClick={onClose} />}
      <aside className={`rail${open ? ' is-open' : ''}`} aria-label="CiteSlip workspace">
        <div className="rail-top">
          <span className="rail-brand">
            <span className="brand-mark"><MascotAvatar mood={mascotMood} size={20} /></span>
            <span>CiteSlip</span>
          </span>
          <button
            type="button"
            className="rail-icon-btn"
            aria-label="Collapse sidebar"
            title="Collapse sidebar"
            onClick={onClose}
          >
            <PanelLeftClose size={16} />
          </button>
        </div>

        <div className="rail-actions">
          <button
            type="button"
            className="rail-new-chat"
            onClick={() => {
              onNewChat()
              if (window.innerWidth <= 960) onClose()
            }}
            disabled={resetting}
          >
            <Plus size={15} aria-hidden="true" />
            <span>New chat</span>
          </button>
          <button
            type="button"
            className="rail-palette-btn"
            onClick={() => {
              if (window.innerWidth <= 960) onClose()
              onOpenPalette()
            }}
            aria-label="Search chats, sources, and prompts"
          >
            <Search size={14} aria-hidden="true" />
            <span>Search &amp; prompts</span>
            <kbd>⌘K</kbd>
          </button>
        </div>

        <div className="rail-body">
          <section
            className={`rail-group rail-sources${dragOver ? ' is-drag-over' : ''}`}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            aria-label="Files"
          >
            <div className="rail-group-head">
              <button
                type="button"
                className="rail-group-toggle"
                aria-expanded={sourcesOpen}
                onClick={() => setSourcesOpen((prev) => !prev)}
              >
                <span>Files</span>
                {documents.length > 0 && <em>{documents.length}</em>}
                <ChevronDown size={13} className={`rail-caret${sourcesOpen ? ' is-open' : ''}`} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="rail-mini-add"
                aria-label={uploading ? 'Adding your file' : 'Add a file'}
                title="Add a file"
                onClick={() => {
                  setSourcesOpen(true)
                  onUploadClick()
                }}
                disabled={uploading || resetting}
              >
                <Upload size={13} aria-hidden="true" />
              </button>
            </div>

            <div className={`rail-fold${sourcesOpen ? '' : ' is-shut'}`} inert={!sourcesOpen}>
              <div className="rail-sources-body">
                {uploading && <span className="progress-shimmer" role="progressbar" aria-label="Indexing PDF" />}
                {uploadNotice && (() => {
                  const NoticeIcon = uploadNotice.tone === 'ok'
                    ? CheckCircle2
                    : uploadNotice.tone === 'error'
                      ? AlertCircle
                      : uploadNotice.tone === 'warn'
                        ? AlertTriangle
                        : Loader2
                  return (
                    <div
                      className={`library-notice tone-${uploadNotice.tone}`}
                      role={uploadNotice.tone === 'error' ? 'alert' : 'status'}
                    >
                      <NoticeIcon
                        size={14}
                        className={`library-notice-icon${uploadNotice.tone === 'info' ? ' spin' : ''}`}
                        aria-hidden="true"
                      />
                      <span className="library-notice-text">{uploadNotice.text}</span>
                      {onDismissNotice && uploadNotice.tone !== 'info' && (
                        <button
                          type="button"
                          className="library-notice-close"
                          aria-label="Dismiss notice"
                          onClick={(event) => foldAway(event.currentTarget.closest('.library-notice'), onDismissNotice)}
                        >
                          <X size={12} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  )
                })()}
                {documentStatus.loading && <SourceListSkeleton count={3} />}
                {documentStatus.error && (
                  <div className="rail-error">
                    <p role="status">{documentStatus.error}</p>
                    <button type="button" className="workspace-button library-retry" onClick={onRetryDocs}>
                      Retry
                    </button>
                  </div>
                )}
                {!documentStatus.loading && !documentStatus.error && !documents.length && (
                  <button
                    type="button"
                    className="rail-empty-upload"
                    onClick={onUploadClick}
                    disabled={uploading || resetting}
                  >
                    <Upload size={14} aria-hidden="true" />
                    <span>Add or drop a file</span>
                  </button>
                )}
                {documents.length > 0 && (
                  <ul className="rail-doc-list">
                    {documents.map((doc) => {
                      const previewable = doc.status === 'indexed' || doc.status === 'no extractable text'
                      const isArmed = armedDelete === doc.filename
                      const isDeleting = deletingDoc === doc.filename
                      return (
                        <li key={doc.filename} className={`rail-doc-row${isArmed ? ' is-armed' : ''}`}>
                          <button
                            type="button"
                            className="rail-doc-item"
                            disabled={!previewable || isDeleting}
                            aria-label={`Preview ${doc.filename}`}
                            title={doc.filename}
                            onClick={() => {
                              onPreviewDoc(doc.filename)
                              if (window.innerWidth <= 960) onClose()
                            }}
                          >
                            <FileText size={14} aria-hidden="true" />
                            <span className="rail-doc-name">{doc.filename}</span>
                            {!isArmed && (
                              <small className="rail-doc-pages">
                                {doc.status === 'indexed' ? `${doc.pages}p` : 'no text'}
                              </small>
                            )}
                          </button>
                          {onDeleteDoc && (
                            <button
                              type="button"
                              className={`rail-doc-del${isArmed ? ' is-armed' : ''}`}
                              disabled={isDeleting || uploading || resetting}
                              aria-label={isArmed ? `Confirm delete ${doc.filename}` : `Delete ${doc.filename}`}
                              title={isArmed ? 'Click again to delete' : 'Delete file'}
                              onClick={() => {
                                if (!isArmed) {
                                  setArmedDelete(doc.filename)
                                  clearTimeout(armedTimer.current)
                                  armedTimer.current = setTimeout(() => setArmedDelete(''), 4000)
                                  return
                                }
                                clearTimeout(armedTimer.current)
                                setArmedDelete('')
                                onDeleteDoc(doc.filename)
                              }}
                            >
                              {isArmed ? <span>Delete?</span> : <Trash2 size={13} aria-hidden="true" />}
                            </button>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>
            </div>
          </section>

          <section className="rail-group rail-chats" aria-label="Recent chats">
            {!groupedChats.length && (
              <div className="rail-group-head">
                <span className="rail-group-label">Recent</span>
              </div>
            )}
            {!groupedChats.length && (
              <p className="rail-empty">Your conversations will appear here.</p>
            )}
            {groupedChats.map((group) => (
              <div key={group.label} className="rail-date-group">
                <div className="rail-group-label">{group.label}</div>
                <ul className="rail-history-list">
                  {group.entries.map(([id, chat]) => {
                    const title = (chat.messages.find((m) => m.role === 'user')?.text || 'Conversation')
                      .replace(/\s+/g, ' ').trim()
                    const current = id === activeId
                    return (
                      <li key={id}>
                        <button
                          type="button"
                          className={`rail-history-item${current ? ' is-current' : ''}`}
                          aria-current={current ? 'true' : undefined}
                          title={title}
                          disabled={resetting}
                          onClick={() => {
                            onSelectChat(id)
                            if (window.innerWidth <= 960) onClose()
                          }}
                        >
                          <MessageSquare size={14} aria-hidden="true" />
                          <span className="rail-history-title">{title}</span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </div>
            ))}
          </section>
        </div>

        <footer className="rail-foot-wrap">
          <AdSlot placement="sidebar" />
          <div className="rail-foot">
            <button
              type="button"
              className="rail-foot-btn is-grow"
              onClick={() => {
                if (window.innerWidth <= 960) onClose()
                onOpenSettings()
              }}
            >
              <Settings size={14} aria-hidden="true" />
              <span>Settings</span>
            </button>
            <button
              type="button"
              className="rail-foot-btn is-icon"
              aria-label="About CiteSlip"
              title="About CiteSlip"
              onClick={() => {
                if (window.innerWidth <= 960) onClose()
                onOpenAbout()
              }}
            >
              <Info size={14} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="rail-foot-btn is-icon"
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              onClick={onToggleTheme}
            >
              {theme === 'dark' ? <Sun size={14} aria-hidden="true" /> : <Moon size={14} aria-hidden="true" />}
            </button>
          </div>
          <div className="rail-foot">
            <a
              href="https://buymeacoffee.com/dhruvalbhinsara"
              target="_blank"
              rel="noopener noreferrer"
              className="rail-foot-btn is-grow"
            >
              <Coffee size={14} aria-hidden="true" />
              <span>Buy me a coffee</span>
            </a>
          </div>
          <div className="rail-credit">
            <span>by</span>
            <a
              href="https://dhruvalbhinsara.vercel.app/"
              target="_blank"
              rel="noopener noreferrer"
            >
              Dhruval Bhinsara
            </a>
            <span aria-hidden="true">·</span>
            <a
              href="https://sariv-web.vercel.app/"
              target="_blank"
              rel="noopener noreferrer"
            >
              SARIV
            </a>
          </div>
        </footer>
      </aside>
    </>
  )
}
