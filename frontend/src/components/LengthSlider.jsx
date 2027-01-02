import { useEffect, useRef, useState } from 'react'
import { AlignLeft } from 'lucide-react'
import { LENGTHS } from '../../shared/answer.js'
import { useDismiss, useFadeOut } from '../motion'

const NAMES = Object.keys(LENGTHS)
const LAST = NAMES.length - 1
const KEYS = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 1, PageDown: -1, Home: -LAST, End: LAST }

/* Follows the finger anywhere along the track, then settles on the nearest length. */
function Track({ at, onPick, ...input }) {
  const [position, setPosition] = useState(at)
  const [dragging, setDragging] = useState(false)
  const nearest = Math.round(position)

  // Settles when let go, and follows a change from the keyboard or another tab.
  useEffect(() => {
    if (!dragging) setPosition(at)
  }, [at, dragging])

  function hold(event) {
    if (event.button) return
    const moved = () => setDragging(true)
    const release = () => {
      window.removeEventListener('pointermove', moved)
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', release)
      setDragging(false)
      setPosition((p) => Math.round(p))
    }
    window.addEventListener('pointermove', moved)
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', release)
  }

  return (
    <div className={`length-track${dragging ? ' is-dragging' : ''}`} style={{ '--at': position / LAST }}>
      {NAMES.map((name) => <i key={name} />)}
      <b aria-hidden="true" />
      <input
        {...input}
        type="range"
        min="0"
        max={LAST}
        step="0.01"
        value={position}
        aria-valuenow={nearest}
        onPointerDown={hold}
        onKeyDown={(event) => {
          if (!(event.key in KEYS)) return
          event.preventDefault()
          onPick(Math.min(LAST, Math.max(0, at + KEYS[event.key])))
        }}
        onChange={(event) => {
          const next = Number(event.target.value)
          setPosition(next)
          if (Math.round(next) !== at) onPick(Math.round(next))
        }}
      />
    </div>
  )
}

/* How long answers should be, and what each length uses up. */
export default function LengthSlider({ length, onChange, shared, perMinute, ownKey }) {
  const [open, setOpen] = useState(false)
  const { mounted, closing } = useFadeOut(open)
  const wrap = useRef(null)
  useDismiss(open, wrap, () => setOpen(false))

  const at = NAMES.indexOf(length)
  const { label, about, cost } = LENGTHS[length]
  const left = shared?.byLength?.[length]?.left

  return (
    <div className="length-wrap" ref={wrap}>
      <button type="button" className="quota-pill" aria-expanded={open} aria-label={`Answer length: ${label}. Change it`} title="Answer length" onClick={() => setOpen(!open)}>
        <AlignLeft size={15} aria-hidden="true" />
        <span>{label}</span>
      </button>
      {mounted && (
        <div className={`quota-popover length-popover${closing ? ' fade-away' : ''}`} inert={closing} role="dialog" aria-label="Answer length">
          <p className="length-name"><b>{label}</b><span>{about}</span></p>
          <Track at={at} onPick={(next) => onChange(NAMES[next])} autoFocus aria-label="Answer length" aria-valuetext={`${label}. ${about}`} />
          <div className="length-ends" aria-hidden="true">{NAMES.map((name) => <span key={name}>{LENGTHS[name].label}</span>)}</div>
          <small>
            {ownKey?.active
              ? 'Your own AI key is answering. Longer answers cost more on your account.'
              : <>Uses {cost} of your {perMinute} a minute.{Number.isFinite(left) ? ` ${left} left today for everyone.` : ''}</>}
          </small>
          <small>Spoken questions always get a short answer.</small>
        </div>
      )}
    </div>
  )
}
