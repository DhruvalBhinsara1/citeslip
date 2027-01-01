import { useEffect, useRef, useState } from 'react'
import { ArrowUp, Paperclip } from 'lucide-react'
import PixelMascot from './PixelMascot'

const MAX_LENGTH = 2000

export default function MessageInput({
  onSend,
  blocked,
  voice,
  revision,
  mascotMood = 'idle',
  onUploadPdf,
  uploading = false,
  enterToSend = true,
  showMascot = true,
  showShortcuts = true,
  cooldownSeconds = 0,
  quota = null,
}) {
  const [text, setText] = useState('')
  const [focused, setFocused] = useState(false)
  const [typing, setTyping] = useState(false)
  const [caretRatio, setCaretRatio] = useState(0)
  const [quotaOpen, setQuotaOpen] = useState(false)
  const field = useRef(null)
  const typingTimer = useRef(null)
  const quotaRef = useRef(null)

  useEffect(() => {
    if (!quotaOpen) return undefined
    const handleOutside = (event) => {
      if (quotaRef.current && !quotaRef.current.contains(event.target)) setQuotaOpen(false)
    }
    const handleEsc = (event) => {
      if (event.key === 'Escape') setQuotaOpen(false)
    }
    document.addEventListener('pointerdown', handleOutside)
    window.addEventListener('keydown', handleEsc)
    return () => {
      document.removeEventListener('pointerdown', handleOutside)
      window.removeEventListener('keydown', handleEsc)
    }
  }, [quotaOpen])

  useEffect(() => {
    setText('')
    setCaretRatio(0)
    setTyping(false)
  }, [revision])

  useEffect(() => {
    const el = field.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`
  }, [text])

  useEffect(() => () => clearTimeout(typingTimer.current), [])

  function updateCaret(el) {
    if (!el) return
    const pos = el.selectionStart ?? el.value.length
    const ratio = Math.min(1, pos / 48)
    setCaretRatio(ratio)
  }

  function handleChange(event) {
    const el = event.target
    setText(el.value)
    updateCaret(el)
    setTyping(true)
    clearTimeout(typingTimer.current)
    typingTimer.current = setTimeout(() => setTyping(false), 650)
  }

  function submit(event) {
    event.preventDefault()
    if (blocked || cooldownSeconds > 0) return
    if (text.trim() && onSend(text.trim())) {
      setText('')
      setCaretRatio(0)
      setTyping(false)
      field.current.focus()
    }
  }

  const nearLimit = text.length >= MAX_LENGTH - 200

  return (
    <div className={`composer-stage${showMascot ? '' : ' no-mascot'}`}>
      {showMascot && (
        <PixelMascot mood={mascotMood} typingOffset={mascotMood === 'thinking' ? 0.38 : caretRatio} isTyping={typing && !blocked} />
      )}
      <form className={`composer${focused ? ' is-focused' : ''}`} onSubmit={submit}>
        <textarea
          ref={field}
          aria-label="Question"
          placeholder="Ask a question about your PDFs…"
          rows={2}
          maxLength={MAX_LENGTH}
          value={text}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onClick={(event) => updateCaret(event.target)}
          onKeyUp={(event) => updateCaret(event.target)}
          onChange={handleChange}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            const shouldSend = enterToSend
              ? (event.key === 'Enter' && !event.shiftKey)
              : (event.key === 'Enter' && (event.metaKey || event.ctrlKey))
            if (shouldSend) {
              event.preventDefault()
              event.currentTarget.form.requestSubmit()
            }
          }}
        />
        <div className="composer-actions">
          <div className="composer-left-group">
            {onUploadPdf && (
              <button
                type="button"
                className="composer-attach"
                onClick={onUploadPdf}
                disabled={blocked || uploading}
                aria-label={uploading ? 'Indexing PDF' : 'Upload PDF'}
                title={uploading ? 'Indexing PDF…' : 'Upload PDF'}
              >
                <Paperclip size={16} aria-hidden="true" />
              </button>
            )}
            {voice}
          </div>
          <div className="composer-send-group">
            {nearLimit && (
              <span className={`char-count${text.length >= MAX_LENGTH ? ' at-limit' : ''}`} role="status">
                {text.length} / {MAX_LENGTH}
              </span>
            )}
            {quota && (() => {
              const isEmpty = quota.remaining === 0 || cooldownSeconds > 0
              const isLow = !isEmpty && quota.remaining <= Math.max(3, Math.floor(quota.limit * 0.25))
              const minutePct = Math.round((quota.remaining / Math.max(1, quota.limit)) * 100)
              const burstPct = Math.round((quota.burstRemaining / Math.max(1, quota.burstLimit)) * 100)
              const resetSec = cooldownSeconds > 0 ? cooldownSeconds : quota.resetIn
              return (
                <div className="quota-wrap" ref={quotaRef}>
                  <button
                    type="button"
                    className={`quota-pill${isEmpty ? ' is-empty' : isLow ? ' is-low' : ''}`}
                    aria-expanded={quotaOpen}
                    aria-label={`${quota.remaining} of ${quota.limit} messages left this minute`}
                    onClick={() => setQuotaOpen((prev) => !prev)}
                  >
                    <span className="quota-dot" aria-hidden="true" />
                    <span className="quota-full">{quota.remaining}/{quota.limit} left</span>
                    <span className="quota-short">{quota.remaining} left</span>
                    {isEmpty && resetSec > 0 && <span className="quota-reset">· {resetSec}s</span>}
                  </button>
                  {quotaOpen && (
                    <div className="quota-popover" role="dialog" aria-label="Message limits">
                      <div className="quota-pop-head">
                        <strong>Message limits</strong>
                        <span>{resetSec > 0 ? `Resets in ${resetSec}s` : 'Ready'}</span>
                      </div>
                      <div className="quota-row">
                        <div className="quota-row-label">
                          <span>Per minute</span>
                          <strong>{quota.remaining} / {quota.limit}</strong>
                        </div>
                        <div className="quota-bar"><i style={{ width: `${minutePct}%` }} /></div>
                      </div>
                      <div className="quota-row">
                        <div className="quota-row-label">
                          <span>Burst ({quota.burstWindowSec}s)</span>
                          <strong>{quota.burstRemaining} / {quota.burstLimit}</strong>
                        </div>
                        <div className="quota-bar"><i style={{ width: `${burstPct}%` }} /></div>
                      </div>
                      <p className="quota-note">
                        Protects shared API capacity. Reloading keeps this counter in sync.
                      </p>
                    </div>
                  )}
                </div>
              )
            })()}
            {showShortcuts && (
              <span className="keycap-hud" aria-hidden="true">
                <kbd>{enterToSend ? '↵' : '⌘↵'}</kbd>
                <span>send</span>
              </span>
            )}
            <button
              className={`send-button${cooldownSeconds > 0 ? ' is-cooldown' : ''}`}
              type="submit"
              aria-label={cooldownSeconds > 0 ? `Rate limited, ready in ${cooldownSeconds} seconds` : 'Send question'}
              title={cooldownSeconds > 0 ? `Ready in ${cooldownSeconds}s` : 'Send question'}
              disabled={blocked || cooldownSeconds > 0 || !text.trim()}
            >
              {cooldownSeconds > 0 ? <span className="send-cooldown">{cooldownSeconds}s</span> : <ArrowUp size={18} />}
            </button>
          </div>
        </div>
      </form>
    </div>
  )
}
