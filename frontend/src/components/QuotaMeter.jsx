import { useRef, useState } from 'react'
import { KeyRound } from 'lucide-react'
import { IS_BROWSER_MODE } from '../api'
import { providerOf } from '../ownKey'
import { useDismiss, useFadeOut } from '../motion'
import { LENGTHS } from '../../shared/answer.js'

const wait = (s) => (s < 90 ? `${s} seconds` : s < 5400 ? `${Math.round(s / 60)} minutes` : `${Math.round(s / 3600)} hours`)

function Squares({ total, on, label, className }) {
  return (
    <div className={`quota-squares ${className}`} role="img" aria-label={label}>
      {Array.from({ length: total }, (_, i) => <i key={i} className={i < on ? 'is-on' : ''} />)}
    </div>
  )
}

/* What's left: the whole site's questions for the day, and this visitor's for the minute. */
export default function QuotaMeter({ quota, shared, cooldownSeconds = 0, onOpen, ownKey, onUseFree, onOpenKeySettings, length }) {
  const [open, setOpen] = useState(false)
  const { mounted, closing } = useFadeOut(open)
  const wrap = useRef(null)

  useDismiss(open, wrap, () => setOpen(false))

  const goToKey = () => {
    setOpen(false)
    onOpenKeySettings?.()
  }

  if (ownKey?.active) {
    const name = ownKey.provider === 'other' ? 'Your AI' : `Your ${providerOf(ownKey).name} key`
    return (
      <div className="quota-wrap" ref={wrap}>
        <button type="button" className="quota-pill" aria-expanded={open} aria-label={`${name} is answering. Show options`} onClick={() => setOpen(!open)}>
          <KeyRound size={13} aria-hidden="true" />
          <span>{name}</span>
        </button>
        {mounted && (
          <div className={`quota-popover${closing ? ' fade-away' : ''}`} inert={closing} role="dialog" aria-label="Your AI key">
            <p>{name} is answering</p>
            <small>Model: {ownKey.model}. CiteSlip’s free questions aren’t used.</small>
            <div className="quota-actions">
              <button type="button" onClick={() => { setOpen(false); onUseFree?.() }}>Use CiteSlip’s free questions</button>
              <button type="button" onClick={goToKey}>Key settings</button>
            </div>
          </div>
        )}
      </div>
    )
  }

  const { cost, label } = LENGTHS[length]
  const mine = shared?.byLength?.[length]
  const day = Number.isFinite(shared?.left) && shared.limit > 0 ? { ...shared, ...mine } : null
  const waitSeconds = cooldownSeconds || (quota.remaining < cost ? quota.resetIn : 0) || (quota.burstRemaining === 0 ? quota.burstResetIn : 0)
  const minuteLow = quota.remaining <= 3 * cost
  const share = day ? day.left / day.limit : quota.remaining / Math.max(1, quota.limit)
  const empty = waitSeconds > 0 || share <= 0
  const low = !empty && (minuteLow || share <= 0.2)

  let text = day ? `${day.left} left today` : `${quota.remaining}/${quota.limit} left`
  if (waitSeconds > 0) text = `Ready in ${waitSeconds}s`
  else if (day?.left === 0) text = 'Used up today'
  else if (minuteLow) text = `${Math.floor(quota.remaining / cost)} left this minute`

  return (
    <div className="quota-wrap" ref={wrap}>
      <button
        type="button"
        className={`quota-pill${empty ? ' is-empty' : low ? ' is-low' : ''}`}
        aria-expanded={open}
        aria-label={`${text}. Show question limits`}
        onClick={() => {
          if (!open) onOpen?.()
          setOpen(!open)
        }}
      >
        <span className="quota-mini" aria-hidden="true">
          {Array.from({ length: 5 }, (_, i) => <i key={i} className={i < Math.ceil(share * 5) ? 'is-on' : ''} />)}
        </span>
        <span>{day && text.endsWith(' left today') ? <>{day.left} left<span className="quota-long"> today</span></> : text}</span>
      </button>
      {mounted && (
        <div className={`quota-popover${closing ? ' fade-away' : ''}`} inert={closing} role="dialog" aria-label="Question limits">
          {day && (
            <div className="quota-day">
              <p><b>{day.left}</b> of {day.limit} {mine ? `${label.toLowerCase()} answers` : 'questions'} left today</p>
              <Squares
                className="is-day"
                total={100}
                on={day.left > 0 ? Math.max(1, Math.round(share * 100)) : 0}
                label={`${day.left} of ${day.limit} left today`}
              />
              <small>
                Everyone on CiteSlip shares these.{' '}
                {mine && mine.left < (shared.byLength.short?.left ?? 0) ? 'Shorter answers use less, so more of them are left.' : day.nextIn
                  ? `${day.left === 0 ? 'The next one' : 'One more'} comes back in ${wait(day.nextIn)}.`
                  : 'None used yet.'}
              </small>
            </div>
          )}
          <div className="quota-minute">
            <p><span>You, this minute</span><b>{quota.remaining} of {quota.limit}</b></p>
            <Squares className="is-minute" total={quota.limit} on={quota.remaining} label={`${quota.remaining} of ${quota.limit} left this minute`} />
            <small>A short answer uses 1, a medium one 2, and a long one 3.</small>
            {waitSeconds > 0 && <small>You can ask again in {waitSeconds} seconds.</small>}
          </div>
          {IS_BROWSER_MODE && (
            <div className="quota-actions">
              <button type="button" onClick={goToKey}>{day?.left === 0 ? 'Keep going with your own AI key' : 'Use your own AI key instead'}</button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
