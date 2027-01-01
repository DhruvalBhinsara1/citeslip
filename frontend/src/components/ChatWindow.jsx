import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  BookOpen,
  BookOpenText,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  CornerLeftUp,
  FileSearch,
  FileText,
  Mic,
  PenLine,
  Plug,
  Quote,
  Upload,
} from 'lucide-react'
import { IS_BROWSER_MODE } from '../api'
import HeroDemo from './HeroDemo'
import { MascotAvatar } from './PixelMascot'
import MarkdownText from './MarkdownText'
import { AnswerSkeleton } from './Skeleton'

const WAIT_STAGES = [
  { label: 'Searching your library', icon: FileSearch },
  { label: 'Reading top passages', icon: BookOpenText },
  { label: 'Writing cited answer', icon: PenLine },
]

const prompts = [
  { title: 'Sum up the main points', question: 'What are the main points in these documents?', icon: BookOpen },
  { title: 'Explain the key terms', question: 'What are the key terms in these documents, and what do they mean?', icon: Quote },
]
const samplePrompts = [
  { title: 'How much can a 100 m² roof collect?', question: 'How much water can a roof of 100 square metres collect?', icon: Quote },
  { title: 'How do I keep the tank clean?', question: 'How do I keep a rainwater tank clean?', icon: BookOpen },
]

const ChatMessage = memo(function ChatMessage({
  index,
  role,
  text,
  sources,
  voice,
  isLatest,
  isLatestUser,
  onOpenSource,
  measureRef,
  showMascot = true,
}) {
  const [copied, setCopied] = useState(false)
  const copyTimer = useRef(null)

  useEffect(() => () => clearTimeout(copyTimer.current), [])

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      clearTimeout(copyTimer.current)
      copyTimer.current = setTimeout(() => setCopied(false), 1800)
    } catch {
      // ignore clipboard errors
    }
  }, [text])

  if (role === 'user') {
    return (
      <article
        ref={measureRef}
        data-msg-index={index}
        data-role="user"
        className={`message user${isLatestUser ? ' fresh-user' : ''}`}
        aria-label="You"
      >
        <div className="message-content">
          {voice && (
            <div className="voice-label"><Mic size={12} aria-hidden="true" /> Asked by voice</div>
          )}
          <p className="answer-text">{text}</p>
        </div>
      </article>
    )
  }

  return (
    <article
      ref={measureRef}
      data-msg-index={index}
      data-role="assistant"
      className={`message assistant${isLatest ? ' fresh-answer' : ''}`}
      aria-label="CiteSlip"
    >
      {showMascot && (
        <div className="assistant-avatar" aria-hidden="true">
          <MascotAvatar mood={isLatest ? 'happy' : 'idle'} size={20} />
        </div>
      )}
      <div className="assistant-body">
        <div className="assistant-card">
          <MarkdownText text={text} />
        </div>
        <div className="assistant-meta">
          {!!sources?.length && (
            <ul className="sources" aria-label="Sources">
              {sources.map(({ filename, page, section, tool }, sourceIndex) => {
                const isGuide = Boolean(section) || filename === 'CiteSlip app guide'
                const label = section || (page != null ? `p. ${page}` : 'Source')
                if (!onOpenSource || tool) {
                  return (
                    <li key={`${filename}:${section ?? page}:${sourceIndex}`}>
                      {tool ? <Plug size={12} aria-hidden="true" /> : <FileText size={12} aria-hidden="true" />}
                      <span className="source-file">{filename}</span>
                      <span className="source-page">{label}</span>
                    </li>
                  )
                }
                return (
                  <li key={`${filename}:${section ?? page}:${sourceIndex}`} className="is-clickable">
                    <button
                      type="button"
                      className="source-chip-btn"
                      aria-label={isGuide ? `Open ${section || 'About CiteSlip'}` : `Preview ${filename}${page != null ? `, page ${page}` : ''}`}
                      onClick={() => onOpenSource({ filename, page, section, isGuide })}
                    >
                      <FileText size={12} aria-hidden="true" />
                      <span className="source-file">{filename}</span>
                      <span className="source-page">{label}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
          <button
            type="button"
            className={`msg-copy-btn${copied ? ' is-copied' : ''}`}
            aria-label={copied ? 'Copied answer' : 'Copy answer'}
            title={copied ? 'Copied' : 'Copy answer'}
            onClick={handleCopy}
          >
            {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
          </button>
        </div>
      </div>
    </article>
  )
})

export default function ChatWindow({
  activeId,
  messages,
  busy,
  voiceState,
  onPrompt,
  promptsEnabled,
  onOpenQuestions,
  onUploadPdf,
  uploading,
  onTrySample,
  hasSample = false,
  onOpenSource,
  stage = '',
  autoScrollLong = true,
  showMascot = true,
}) {
  const scrollRef = useRef(null)
  const end = useRef(null)
  const latestMessageRef = useRef(null)
  const stickToBottom = useRef(true) // following the newest answer, until the reader scrolls up
  const lastTop = useRef(0)
  const scrollRaf = useRef(null)
  const prevState = useRef({ activeId, count: messages.length, waiting: false })
  const [scrollNav, setScrollNav] = useState({
    scrollable: false,
    atTop: true,
    atBottom: true,
    unread: false,
    latestUnread: false,
    turnIndex: 0,
    totalTurns: 0,
    midReply: false,
  })
  const waiting = busy || voiceState === 'Thinking'
  const hasThread = messages.length > 0 || waiting
  const [waitStage, setWaitStage] = useState(0)

  useEffect(() => {
    if (!waiting) {
      setWaitStage(0)
      return
    }
    const t1 = setTimeout(() => setWaitStage(1), 1400)
    const t2 = setTimeout(() => setWaitStage(2), 3400)
    return () => {
      clearTimeout(t1)
      clearTimeout(t2)
    }
  }, [waiting])

  const turnIndices = useMemo(() => {
    const indices = []
    messages.forEach((m, i) => {
      if (m.role === 'user') indices.push(i)
    })
    return indices
  }, [messages])

  const getTurnNodes = useCallback(() => {
    const el = scrollRef.current
    if (!el) return []
    const nodes = Array.from(el.querySelectorAll('[data-role="user"]'))
    return nodes.length ? nodes : Array.from(el.querySelectorAll('[data-msg-index]'))
  }, [])

  const updateScrollState = useCallback((markUnread = false) => {
    const el = scrollRef.current
    if (!el) return
    const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight)
    const scrollable = maxScroll > 60
    const atTop = el.scrollTop <= 16
    const reached = maxScroll - el.scrollTop <= 48
    // A smooth scroll only moves down, so moving up means the reader did it.
    if (reached) stickToBottom.current = true
    else if (el.scrollTop < lastTop.current - 1) stickToBottom.current = false
    lastTop.current = el.scrollTop
    const atBottom = reached || stickToBottom.current

    const nodes = getTurnNodes()
    const totalTurns = nodes.length
    const containerTop = el.getBoundingClientRect().top
    let turnIndex = 0
    if (atBottom && totalTurns > 0) {
      turnIndex = totalTurns - 1
    } else {
      for (let i = 0; i < nodes.length; i += 1) {
        if (nodes[i].getBoundingClientRect().top <= containerTop + 96) {
          turnIndex = i
        }
      }
    }

    const answers = Array.from(el.querySelectorAll('[data-role="assistant"]'))
    const midReply = !atBottom && answers.some((node) => {
      const rect = node.getBoundingClientRect()
      return rect.top < containerTop - 40 && rect.bottom > containerTop + 60
    })

    setScrollNav((prev) => {
      const unread = atBottom ? false : (markUnread ? true : prev.unread)
      const latestUnread = atBottom ? prev.latestUnread : unread
      if (
        prev.scrollable === scrollable &&
        prev.atTop === atTop &&
        prev.atBottom === atBottom &&
        prev.unread === unread &&
        prev.latestUnread === latestUnread &&
        prev.turnIndex === turnIndex &&
        prev.totalTurns === totalTurns &&
        prev.midReply === midReply
      ) {
        return prev
      }
      return { scrollable, atTop, atBottom, unread, latestUnread, turnIndex, totalTurns, midReply }
    })
  }, [getTurnNodes])

  useEffect(() => {
    const el = scrollRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    let size = ''
    const observer = new ResizeObserver(() => {
      // The viewer, the voice controls and the banner all resize the chat. Keep the newest answer in view.
      const now = `${el.clientWidth}x${el.clientHeight}`
      if (stickToBottom.current) el.scrollTo({ top: el.scrollHeight, behavior: now === size ? 'smooth' : 'instant' })
      size = now
      updateScrollState(false)
    })
    observer.observe(el)
    if (el.firstElementChild) observer.observe(el.firstElementChild)
    return () => observer.disconnect()
  }, [hasThread, updateScrollState])

  useEffect(() => () => cancelAnimationFrame(scrollRaf.current), [])

  useEffect(() => {
    const prev = prevState.current
    const switchedChat = prev.activeId !== activeId
    const added = messages.length > prev.count
    const last = messages.at(-1)
    const startedWaiting = waiting && !prev.waiting
    prevState.current = { activeId, count: messages.length, waiting }

    const container = scrollRef.current
    if (!container) return

    const raf = requestAnimationFrame(() => {
      if (switchedChat) {
        stickToBottom.current = true
        end.current?.scrollIntoView({ block: 'end' })
        updateScrollState(false)
        return
      }
      if (added && last?.role === 'assistant' && latestMessageRef.current) {
        if (stickToBottom.current) {
          const msgHeight = latestMessageRef.current.getBoundingClientRect().height
          if (autoScrollLong && msgHeight > container.clientHeight * 0.85) {
            stickToBottom.current = false // a long answer opens at its first line
            latestMessageRef.current.scrollIntoView({ block: 'start', behavior: 'smooth' })
          } else {
            end.current?.scrollIntoView({ block: 'end', behavior: 'smooth' })
          }
          updateScrollState(false)
        } else {
          updateScrollState(true)
        }
        return
      }
      if ((added && last?.role === 'user') || startedWaiting) {
        stickToBottom.current = true
        end.current?.scrollIntoView({ block: 'end' })
        updateScrollState(false)
        return
      }
      if (added && stickToBottom.current) {
        end.current?.scrollIntoView({ block: 'end' })
        updateScrollState(false)
        return
      }
      updateScrollState(added && !stickToBottom.current)
    })
    return () => cancelAnimationFrame(raf)
  }, [activeId, messages, waiting, updateScrollState, autoScrollLong])

  const handleScroll = useCallback(() => {
    if (scrollRaf.current) return
    scrollRaf.current = requestAnimationFrame(() => {
      scrollRaf.current = null
      updateScrollState(false)
    })
  }, [updateScrollState])

  const scrollNodeToTop = useCallback((node) => {
    const el = scrollRef.current
    if (!el || !node) return
    const delta = node.getBoundingClientRect().top - el.getBoundingClientRect().top
    el.scrollTo({ top: Math.max(0, el.scrollTop + delta - 18), behavior: 'smooth' })
  }, [])

  const scrollToCurrentStart = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const containerTop = el.getBoundingClientRect().top
    const answers = Array.from(el.querySelectorAll('[data-role="assistant"]'))
    const active = [...answers].reverse().find((node) => {
      const rect = node.getBoundingClientRect()
      return rect.top < containerTop - 24 && rect.bottom > containerTop + 40
    })
    if (active) scrollNodeToTop(active)
  }, [scrollNodeToTop])

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    stickToBottom.current = true
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
    setScrollNav((prev) => ({ ...prev, unread: false }))
  }, [])

  const jumpTurn = useCallback((direction) => {
    const el = scrollRef.current
    const nodes = getTurnNodes()
    if (!el || !nodes.length) return
    const containerTop = el.getBoundingClientRect().top
    if (direction < 0) {
      const target = [...nodes].reverse().find(
        (node) => node.getBoundingClientRect().top - containerTop < -4,
      )
      if (target) scrollNodeToTop(target)
      else el.scrollTo({ top: 0, behavior: 'smooth' })
    } else {
      const target = nodes.find(
        (node) => node.getBoundingClientRect().top - containerTop > 40,
      )
      if (target) scrollNodeToTop(target)
      else scrollToBottom()
    }
  }, [getTurnNodes, scrollNodeToTop, scrollToBottom])

  if (!hasThread) {
    return (
      <section className="welcome" aria-labelledby="welcome-title">
        <div className="welcome-content">
          <div className="welcome-text">
            <h1 id="welcome-title">
              Ask your <em>PDFs.</em>
            </h1>
            <p className="welcome-copy">
              Add a PDF, slides, a Word doc or notes, then ask anything. Every answer shows the <mark>file and page</mark> it came from.
            </p>
            {promptsEnabled ? (
              <div className="prompt-list" aria-label="Suggested questions">
                {(hasSample ? samplePrompts : prompts).map(({ title, question, icon: Icon }, i) => (
                  <button type="button" className={`prompt tone-${i ? 'mist' : 'peach'}`} key={title} onClick={() => onPrompt(question)}>
                    <Icon size={16} aria-hidden="true" />
                    <span>{title}</span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="prompt-list">
                <button type="button" className="prompt tone-peach" onClick={onUploadPdf} disabled={uploading}>
                  <Upload size={16} aria-hidden="true" />
                  <span>{uploading ? 'Adding your file…' : 'Add a file'}</span>
                </button>
                <button type="button" className="prompt tone-mist" onClick={onTrySample} disabled={uploading}>
                  <FileText size={16} aria-hidden="true" />
                  <span>Try a sample PDF</span>
                </button>
              </div>
            )}
            {!promptsEnabled && (
              <p className="welcome-note">
                {IS_BROWSER_MODE && 'Free, no account. Your files stay in this browser. '}
                <button type="button" onClick={onOpenQuestions}>See example questions</button>
              </p>
            )}
          </div>
          <HeroDemo />
        </div>
      </section>
    )
  }

  return (
    <div className="chat-pane">
      <div ref={scrollRef} className="chat-scroll" role="log" aria-label="Conversation" aria-live="polite" onScroll={handleScroll}>
        <div className={"chat-column"}>
          {messages.map(({ id, role, text, sources, voice }, index) => {
            const isLast = index === messages.length - 1
            return (
              <ChatMessage
                key={id}
                index={index}
                role={role}
                text={text}
                sources={sources}
                voice={voice}
                isLatest={role === 'assistant' && isLast}
                isLatestUser={role === 'user' && isLast}
                onOpenSource={onOpenSource}
                measureRef={isLast ? latestMessageRef : undefined}
                showMascot={showMascot}
              />
            )
          })}
          {waiting && (
            <div className="message assistant waiting-row" role="status" aria-live="polite">
              {showMascot && (
                <div className="assistant-avatar is-pulsing" aria-hidden="true">
                  <MascotAvatar mood="thinking" size={20} />
                </div>
              )}
              <div className="assistant-body">
                <AnswerSkeleton
                  stageLabel={stage || WAIT_STAGES[waitStage].label}
                  StageIcon={stage ? Plug : WAIT_STAGES[waitStage].icon}
                />
              </div>
            </div>
          )}
          <div ref={end} className="chat-end-anchor" />
        </div>
      </div>
      {scrollNav.scrollable && (() => {
        const showStepper = turnIndices.length > 1
        const showStart = scrollNav.midReply
        const showLatest = !scrollNav.atBottom
        const showPill = showLatest // at the newest answer it would only cover the sources
        const latestIsUnread = showLatest ? scrollNav.unread : scrollNav.latestUnread
        return (
          <nav
            className={`scroll-nav${showPill ? ' is-visible' : ''}`}
            aria-label="Conversation navigation"
            aria-hidden={!showPill}
          >
            <div className="scroll-nav-pill">
              <div
                className={`scroll-nav-slot is-start${showStart ? ' is-open' : ''}`}
                aria-hidden={!showStart}
              >
                <div className="scroll-nav-slot-inner">
                  <button
                    type="button"
                    className="scroll-nav-chip"
                    onClick={scrollToCurrentStart}
                    tabIndex={showStart ? 0 : -1}
                    aria-label="Jump to start of current reply"
                  >
                    <CornerLeftUp size={13} aria-hidden="true" />
                    <span>Start of reply</span>
                  </button>
                </div>
              </div>
              {showStepper && (
                <div className="scroll-nav-stepper" role="group" aria-label="Jump between prompts">
                  <button
                    type="button"
                    className="scroll-nav-btn"
                    aria-label="Previous prompt"
                    title="Previous prompt"
                    tabIndex={showPill ? 0 : -1}
                    onClick={() => jumpTurn(-1)}
                    disabled={scrollNav.atTop}
                  >
                    <ChevronUp size={14} aria-hidden="true" />
                  </button>
                  <span className="scroll-nav-count" aria-live="polite">
                    {scrollNav.turnIndex + 1}/{scrollNav.totalTurns}
                  </span>
                  <button
                    type="button"
                    className="scroll-nav-btn"
                    aria-label="Next prompt"
                    title="Next prompt"
                    tabIndex={showPill ? 0 : -1}
                    onClick={() => jumpTurn(1)}
                    disabled={scrollNav.atBottom}
                  >
                    <ChevronDown size={14} aria-hidden="true" />
                  </button>
                </div>
              )}
              <div
                className={`scroll-nav-slot is-latest-slot${showLatest ? ' is-open' : ''}`}
                aria-hidden={!showLatest}
              >
                <div className="scroll-nav-slot-inner">
                  <button
                    type="button"
                    className={`scroll-nav-chip is-latest${latestIsUnread ? ' has-unread' : ''}`}
                    onClick={scrollToBottom}
                    tabIndex={showLatest ? 0 : -1}
                    aria-label={latestIsUnread ? 'Jump to new reply' : 'Jump to latest message'}
                  >
                    <ArrowDown size={13} aria-hidden="true" />
                    <span>{latestIsUnread ? 'New reply' : 'Latest'}</span>
                  </button>
                </div>
              </div>
            </div>
          </nav>
        )
      })()}
    </div>
  )
}
