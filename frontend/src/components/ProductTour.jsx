import { useCallback, useEffect, useLayoutEffect, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  FileText,
  MessageSquareText,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Upload,
  X,
} from 'lucide-react'
import { MascotAvatar } from './PixelMascot'
import { useFadeOut } from '../motion'

export const TOUR_STORAGE_KEY = 'citeslip:tour-done'

const STEPS = [
  {
    id: 'welcome',
    target: null,
    openSidebar: false,
    icon: BookOpen,
    kicker: 'Welcome',
    title: 'How CiteSlip works',
    body: 'Ask questions across PDFs, slides, Word docs, Apple Pages, and notes. Every answer cites the file and page or slide. In the hosted app, files stay in your browser.',
    visual: 'flow',
  },
  {
    id: 'sources',
    target: '.rail-sources',
    openSidebar: true,
    placement: 'right',
    icon: Upload,
    kicker: 'Step 2 · Files',
    title: 'Add your files',
    body: 'Click Add a file, or drag files anywhere onto the page. CiteSlip reads PDFs, slides and their speaker notes, Word docs, Pages, Markdown, CSV and code. Hover over a file to preview or delete it.',
    chips: ['PDF', 'PPTX', 'DOCX', 'Pages', 'MD', 'CSV', 'Code'],
  },
  {
    id: 'composer',
    target: '.composer',
    openSidebar: false,
    placement: 'top',
    icon: MessageSquareText,
    kicker: 'Step 3 · Ask',
    title: 'Ask a question',
    body: 'Type a question and press Enter. Click a source below the answer to open that page or slide. Or select Start voice, ask out loud, and hear the answer.',
  },
  {
    id: 'palette',
    target: '.rail-palette-btn',
    openSidebar: true,
    placement: 'right',
    icon: Search,
    kicker: 'Step 4 · Search',
    title: 'Search with ⌘K or Ctrl+K',
    body: 'Switch chats, preview a file, change to dark mode, or pick one of 50 example questions.',
  },
  {
    id: 'settings',
    target: '.rail-foot',
    openSidebar: true,
    placement: 'right',
    icon: SlidersHorizontal,
    kicker: 'Step 5 · Settings',
    title: 'Change how it looks',
    body: 'Settings (⌘, or Ctrl+,) has the font, spacing, chat width and mascot. You can also add MCP servers there and export your chats.',
  },
  {
    id: 'security',
    target: null,
    openSidebar: false,
    icon: ShieldCheck,
    kicker: 'Step 6 · Safety',
    title: 'You’re ready to ask',
    body: 'CiteSlip removes hidden characters from your files, blocks prompts that try to break its rules, and hides common API keys in answers. Your chats and settings are saved in this browser.',
  },
]

function computePopoverStyle(rect, placement, vw, vh) {
  const isMobile = vw <= 700
  const cardW = isMobile ? Math.min(vw - 24, 380) : 368
  const cardH = 260
  const gap = 16

  if (!rect || isMobile) {
    if (!rect) {
      return {
        width: `${cardW}px`,
        left: '50%',
        top: '50%',
        transform: 'translate(-50%, -50%)',
      }
    }
    const placeTop = rect.top > vh / 2
    const top = placeTop
      ? Math.max(12, rect.top - cardH - gap)
      : Math.min(vh - cardH - 12, rect.bottom + gap)
    return {
      width: `${cardW}px`,
      left: `${Math.max(12, (vw - cardW) / 2)}px`,
      top: `${top}px`,
    }
  }

  let left = vw / 2 - cardW / 2
  let top = vh / 2 - cardH / 2
  if (placement === 'right') {
    left = rect.right + gap
    top = rect.top + rect.height / 2 - cardH / 2
    if (left + cardW > vw - 16) left = Math.max(16, rect.left - cardW - gap)
  } else if (placement === 'top') {
    left = rect.left + rect.width / 2 - cardW / 2
    top = rect.top - cardH - gap
    if (top < 16) top = rect.bottom + gap
  } else {
    left = rect.left + rect.width / 2 - cardW / 2
    top = rect.bottom + gap
  }

  left = Math.min(vw - cardW - 16, Math.max(16, left))
  top = Math.min(vh - cardH - 16, Math.max(16, top))
  return {
    width: `${cardW}px`,
    left: `${left}px`,
    top: `${top}px`,
  }
}

export default function ProductTour({ open, onClose, onEnsureSidebar }) {
  const { mounted, closing } = useFadeOut(open)
  const [stepIndex, setStepIndex] = useState(0)
  const [rect, setRect] = useState(null)
  const [viewport, setViewport] = useState(() => ({
    vw: typeof window !== 'undefined' ? window.innerWidth : 1280,
    vh: typeof window !== 'undefined' ? window.innerHeight : 800,
  }))

  const step = STEPS[stepIndex]
  const isFirst = stepIndex === 0
  const isLast = stepIndex === STEPS.length - 1

  const finish = useCallback(() => {
    try {
      localStorage.setItem(TOUR_STORAGE_KEY, 'true')
    } catch {
      // ignore storage errors
    }
    onClose()
  }, [onClose])

  useEffect(() => {
    if (open) setStepIndex(0)
  }, [open])

  useEffect(() => {
    if (!open || !step.openSidebar) return
    onEnsureSidebar?.(true)
  }, [open, step.openSidebar, onEnsureSidebar])

  const measure = useCallback(() => {
    if (!open) return
    setViewport({ vw: window.innerWidth, vh: window.innerHeight })
    if (!step.target) {
      setRect(null)
      return
    }
    const el = document.querySelector(step.target)
    if (!el) {
      setRect(null)
      return
    }
    const r = el.getBoundingClientRect()
    if (r.width === 0 || r.height === 0) {
      setRect(null)
      return
    }
    setRect({
      top: r.top,
      left: r.left,
      right: r.right,
      bottom: r.bottom,
      width: r.width,
      height: r.height,
    })
  }, [open, step.target])

  useLayoutEffect(() => {
    if (!open) return
    measure()
    // Re-measure after sidebar open transition settles
    const t1 = setTimeout(measure, 180)
    const t2 = setTimeout(measure, 340)
    window.addEventListener('resize', measure)
    window.addEventListener('scroll', measure, true)
    return () => {
      clearTimeout(t1)
      clearTimeout(t2)
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', measure, true)
    }
  }, [open, stepIndex, measure])

  useEffect(() => {
    if (!open) return
    function handleKey(event) {
      if (event.key === 'Escape') {
        event.preventDefault()
        finish()
      } else if (event.key === 'ArrowRight' || event.key === 'Enter') {
        event.preventDefault()
        if (isLast) finish()
        else setStepIndex((i) => Math.min(STEPS.length - 1, i + 1))
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault()
        setStepIndex((i) => Math.max(0, i - 1))
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [open, isLast, finish])

  if (!mounted) return null
  const Icon = step.icon
  const pad = 6
  const isCentered = !rect
  const popoverStyle = isCentered
    ? { width: `${viewport.vw <= 700 ? Math.min(viewport.vw - 24, 380) : 400}px` }
    : computePopoverStyle(rect, step.placement, viewport.vw, viewport.vh)

  const card = (
    <div className={`tour-card${isCentered ? ' is-centered' : ''}`} style={popoverStyle}>
      <div className="tour-head">
        <span className="tour-kicker">
          <Icon size={13} aria-hidden="true" />
          <span>{step.kicker}</span>
        </span>
        <button
          type="button"
          className="tour-close"
          onClick={finish}
          aria-label="Skip tutorial"
          title="Skip tour (Esc)"
        >
          <X size={15} aria-hidden="true" />
        </button>
      </div>

      <h3 id="tour-title" className="tour-title">{step.title}</h3>
      <p className="tour-body">{step.body}</p>

      {step.visual === 'flow' && (
        <div className="tour-flow" aria-hidden="true">
          <div className="tour-flow-node">
            <span className="tour-flow-badge is-mascot"><MascotAvatar mood="happy" size={18} /></span>
            <span>Upload</span>
          </div>
          <ArrowRight size={13} className="tour-flow-arrow" />
          <div className="tour-flow-node">
            <span className="tour-flow-badge"><FileText size={14} /></span>
            <span>Read</span>
          </div>
          <ArrowRight size={13} className="tour-flow-arrow" />
          <div className="tour-flow-node">
            <span className="tour-flow-badge is-accent"><ShieldCheck size={14} /></span>
            <span>Cited answer</span>
          </div>
        </div>
      )}

      {step.chips && (
        <div className="tour-chips" aria-hidden="true">
          {step.chips.map((label) => (
            <span key={label} className="tour-chip">{label}</span>
          ))}
        </div>
      )}

      <div className="tour-dots" aria-label={`Step ${stepIndex + 1} of ${STEPS.length}`}>
        {STEPS.map((s, i) => (
          <button
            key={s.id}
            type="button"
            className={`tour-dot${i === stepIndex ? ' is-active' : i < stepIndex ? ' is-done' : ''}`}
            aria-label={`Go to step ${i + 1}: ${s.title}`}
            onClick={() => setStepIndex(i)}
          />
        ))}
      </div>

      <div className="tour-foot">
        <button type="button" className="tour-skip" onClick={finish}>
          {isLast ? 'Close' : 'Skip tour'}
        </button>
        <div className="tour-nav">
          {!isFirst && (
            <button
              type="button"
              className="tour-btn"
              onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
            >
              <ArrowLeft size={13} aria-hidden="true" />
              <span>Back</span>
            </button>
          )}
          <button
            type="button"
            className="tour-btn is-primary"
            onClick={() => (isLast ? finish() : setStepIndex((i) => i + 1))}
          >
            <span>{isLast ? 'Start asking' : isFirst ? 'Start tour' : 'Next'}</span>
            {!isLast && <ArrowRight size={13} aria-hidden="true" />}
          </button>
        </div>
      </div>
    </div>
  )

  return (
    <div className={`tour-layer${closing ? ' fade-away' : ''}`} inert={closing} role="dialog" aria-modal="true" aria-labelledby="tour-title">
      {rect ? (
        <>
          <div
            className="tour-spotlight"
            style={{
              top: `${Math.max(2, rect.top - pad)}px`,
              left: `${Math.max(2, rect.left - pad)}px`,
              width: `${rect.width + pad * 2}px`,
              height: `${rect.height + pad * 2}px`,
            }}
            aria-hidden="true"
          />
          {card}
        </>
      ) : (
        <div className="tour-center-wrap">
          {card}
        </div>
      )}
    </div>
  )
}
