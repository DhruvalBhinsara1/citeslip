import { useEffect, useRef, useState } from 'react'
import { ArrowUp, Paperclip } from 'lucide-react'
import PixelMascot from './PixelMascot'
import LengthSlider from './LengthSlider'
import QuotaMeter from './QuotaMeter'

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
  shared = null,
  onQuotaOpen,
  ownKey = null,
  onUseFree,
  onOpenKeySettings,
  answerLength,
  onAnswerLength,
}) {
  const [text, setText] = useState('')
  const [focused, setFocused] = useState(false)
  const [typing, setTyping] = useState(false)
  const [caretRatio, setCaretRatio] = useState(0)
  const field = useRef(null)
  const typingTimer = useRef(null)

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
          placeholder="Ask a question about your files…"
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
                aria-label={uploading ? 'Adding your file' : 'Add a file'}
                title={uploading ? 'Adding your file…' : 'Add a file'}
              >
                <Paperclip size={16} aria-hidden="true" />
              </button>
            )}
            {onAnswerLength && <LengthSlider length={answerLength} onChange={onAnswerLength} shared={shared} perMinute={quota?.limit} ownKey={ownKey} />}
            {voice}
          </div>
          <div className="composer-send-group">
            {nearLimit && (
              <span className={`char-count${text.length >= MAX_LENGTH ? ' at-limit' : ''}`} role="status">
                {text.length} / {MAX_LENGTH}
              </span>
            )}
            {quota && <QuotaMeter quota={quota} shared={shared} cooldownSeconds={cooldownSeconds} onOpen={onQuotaOpen} ownKey={ownKey} onUseFree={onUseFree} onOpenKeySettings={onOpenKeySettings} length={answerLength} />}
            {showShortcuts && (
              <kbd className="keycap-hint" aria-hidden="true">
                {enterToSend ? '↵' : '⌘↵'}
              </kbd>
            )}
            <button
              className={`send-button${cooldownSeconds > 0 ? ' is-cooldown' : ''}`}
              type="submit"
              aria-label={cooldownSeconds > 0 ? `Rate limited, ready in ${cooldownSeconds} seconds` : 'Send question'}
              title={cooldownSeconds > 0 ? `Ready in ${cooldownSeconds}s` : `Send (${enterToSend ? 'Enter' : '⌘/Ctrl+Enter'})`}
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
