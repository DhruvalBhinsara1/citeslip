import { useRef, useState } from 'react'
import { AlignLeft } from 'lucide-react'
import { LENGTHS } from '../../shared/answer.js'
import { useDismiss, useFadeOut } from '../motion'

const NAMES = Object.keys(LENGTHS)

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
          <div className="length-track" style={{ '--at': at / (NAMES.length - 1) }}>
            <i /><i /><i />
            <input
              type="range"
              min="0"
              max={NAMES.length - 1}
              step="1"
              value={at}
              autoFocus
              aria-label="Answer length"
              aria-valuetext={`${label}. ${about}`}
              onChange={(e) => onChange(NAMES[Number(e.target.value)])}
            />
          </div>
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
