import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUpRight,
  Compass,
  FileText,
  Info,
  MessageSquare,
  Moon,
  KeyRound,
  Plug,
  Plus,
  Search,
  Settings,
  Sun,
  TextQuote,
  Upload,
} from 'lucide-react'
import { questionGroups } from '../questions'
import { useFadeOut } from '../motion'

export default function CommandPalette({
  open,
  onClose,
  documents,
  chats,
  theme,
  resetting,
  busy,
  onNewChat,
  onUploadPdf,
  onToggleTheme,
  onOpenAbout,
  onOpenSettings,
  onStartTour,
  onPreviewDoc,
  onSelectChat,
  onAskPrompt,
}) {
  const { mounted, closing } = useFadeOut(open)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef(null)
  const listRef = useRef(null)
  const pointerDownBackdrop = useRef(false)

  useEffect(() => {
    if (!open) return
    setQuery('')
    setActiveIndex(0)
    const raf = requestAnimationFrame(() => inputRef.current?.focus())
    function handleWindowKey(event) {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', handleWindowKey)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('keydown', handleWindowKey)
    }
  }, [open, onClose])

  const items = useMemo(() => {
    const q = query.trim().toLowerCase()
    const match = (text) => !q || text.toLowerCase().includes(q)
    const results = []

    // Actions
    const actions = [
      { id: 'act-new', group: 'Actions', label: 'New chat', hint: 'Start fresh', icon: Plus, run: onNewChat, disabled: resetting },
      { id: 'act-upload', group: 'Actions', label: 'Add a file', hint: 'From your device', icon: Upload, run: onUploadPdf, disabled: resetting },
      { id: 'act-theme', group: 'Actions', label: `Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`, icon: theme === 'dark' ? Sun : Moon, run: onToggleTheme },
      { id: 'act-settings', group: 'Actions', label: 'Settings', hint: 'Layout, AI key and chats · ⌘,', icon: Settings, run: () => onOpenSettings?.('workspace') },
      { id: 'act-mcp', group: 'Actions', label: 'Connect MCP servers', hint: 'Tools for your answers', icon: Plug, run: () => onOpenSettings?.('mcp') },
      { id: 'act-key', group: 'Actions', label: 'Use your own AI key', hint: 'Groq, OpenAI, Gemini and more', icon: KeyRound, run: () => onOpenSettings?.('ai') },
      { id: 'act-tour', group: 'Actions', label: 'Take the tour', hint: 'Six steps', icon: Compass, run: () => onStartTour?.() },
      { id: 'act-about', group: 'Actions', label: 'About CiteSlip', hint: 'App guide', icon: Info, run: onOpenAbout },
    ].filter((item) => match(item.label) || match(item.hint || ''))
    results.push(...actions)

    // PDFs
    for (const doc of documents) {
      if (match(doc.filename)) {
        results.push({
          id: `doc-${doc.filename}`,
          group: 'Files',
          label: doc.filename,
          hint: doc.status === 'indexed' ? `${doc.pages}p` : doc.status,
          icon: FileText,
          run: () => onPreviewDoc(doc.filename),
        })
      }
    }

    // Recent chats
    const chatEntries = Object.entries(chats).sort(([, a], [, b]) => b.updatedAt - a.updatedAt)
    for (const [id, chat] of chatEntries.slice(0, q ? 20 : 6)) {
      const title = (chat.messages.find((m) => m.role === 'user')?.text || 'Conversation')
        .replace(/\s+/g, ' ').trim()
      if (match(title)) {
        results.push({
          id: `chat-${id}`,
          group: 'Recent chats',
          label: title,
          icon: MessageSquare,
          run: () => onSelectChat(id),
          disabled: resetting,
        })
      }
    }

    // Prompts (show top matches or compact sample when empty)
    let promptCount = 0
    const promptLimit = q ? 20 : 6
    for (const group of questionGroups) {
      for (const question of group.questions) {
        if (match(question) || match(group.title)) {
          results.push({
            id: `prompt-${question}`,
            group: 'Prompts',
            label: question,
            hint: group.title,
            icon: TextQuote,
            run: () => onAskPrompt(question),
            disabled: resetting || busy,
          })
          promptCount += 1
          if (promptCount >= promptLimit) break
        }
      }
      if (promptCount >= promptLimit) break
    }

    return results
  }, [query, documents, chats, theme, resetting, busy, onNewChat, onUploadPdf, onToggleTheme, onOpenAbout, onOpenSettings, onStartTour, onPreviewDoc, onSelectChat, onAskPrompt])

  useEffect(() => {
    setActiveIndex(0)
  }, [query])

  useEffect(() => {
    const activeEl = listRef.current?.querySelector(`[data-cmd-index="${activeIndex}"]`)
    activeEl?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex])

  if (!mounted) return null

  function runItem(item, event) {
    if (!item || item.disabled) return
    const rect = event?.currentTarget?.getBoundingClientRect?.()
    const originEvent = rect
      ? { currentTarget: { getBoundingClientRect: () => rect } }
      : undefined
    onClose()
    item.run(originEvent)
  }

  function handleKeyDown(event) {
    if (event.key === 'Escape') {
      event.preventDefault()
      onClose()
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((i) => (items.length ? (i + 1) % items.length : 0))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((i) => (items.length ? (i - 1 + items.length) % items.length : 0))
    } else if (event.key === 'Enter' && items[activeIndex]) {
      event.preventDefault()
      runItem(items[activeIndex], event)
    }
  }

  const grouped = []
  let flatIdx = 0
  for (const item of items) {
    const last = grouped[grouped.length - 1]
    const indexed = { ...item, flatIdx: flatIdx++ }
    if (last && last.name === item.group) last.items.push(indexed)
    else grouped.push({ name: item.group, items: [indexed] })
  }

  return (
    <div
      className={`cmd-backdrop${closing ? ' fade-away' : ''}`}
      inert={closing}
      role="dialog"
      aria-modal="true"
      aria-label="Search chats, sources, and prompts"
      onPointerDown={(event) => {
        pointerDownBackdrop.current = event.target === event.currentTarget
      }}
      onClick={(event) => {
        if (pointerDownBackdrop.current && event.target === event.currentTarget) onClose()
        pointerDownBackdrop.current = false
      }}
    >
      <div className="cmd-card" onKeyDown={handleKeyDown}>
        <div className="cmd-search">
          <Search size={16} aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search chats, files and questions"
            aria-label="Search commands"
          />
          <kbd>Esc</kbd>
        </div>
        <div ref={listRef} className="cmd-list" role="listbox">
          {!grouped.length && <p className="cmd-empty">No matches for “{query}”.</p>}
          {grouped.map((section) => (
            <div key={section.name} className="cmd-group">
              <div className="cmd-group-label">{section.name}</div>
              {section.items.map((item) => {
                const Icon = item.icon
                const active = item.flatIdx === activeIndex
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={active}
                    data-cmd-index={item.flatIdx}
                    className={`cmd-item${active ? ' is-active' : ''}`}
                    disabled={item.disabled}
                    onMouseEnter={() => setActiveIndex(item.flatIdx)}
                    onClick={(event) => runItem(item, event)}
                  >
                    <Icon size={15} aria-hidden="true" />
                    <span className="cmd-label">{item.label}</span>
                    {item.hint && <small className="cmd-hint">{item.hint}</small>}
                    {item.group === 'Prompts' && <ArrowUpRight size={13} className="cmd-arrow" aria-hidden="true" />}
                  </button>
                )
              })}
            </div>
          ))}
        </div>
        <footer className="cmd-foot" aria-hidden="true">
          <span><kbd>↑↓</kbd> move</span>
          <span><kbd>↵</kbd> select</span>
          <span><kbd>Esc</kbd> close</span>
        </footer>
      </div>
    </div>
  )
}
