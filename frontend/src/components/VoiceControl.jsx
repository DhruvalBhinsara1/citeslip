import { Check, Mic, Square, Volume2 } from 'lucide-react'

export default function VoiceControl({ state, active, blocked, start, stop, finish, enableAudio, audioBlocked, hideIdleStatus = false }) {
  const speaking = state === 'Speaking'
  const showState = !hideIdleStatus || active || state !== 'Disconnected'
  return (
    <div className="voice-controls">
      {active && finish && state === 'Listening' ? (
        <button type="button" className="voice-button" onClick={finish}>
          <Check size={15} /> Done
        </button>
      ) : active ? (
        <button type="button" className="voice-button voice-end" onClick={stop}>
          <Square size={13} /> {finish ? 'Stop' : 'End voice'}
        </button>
      ) : (
        <button type="button" className="voice-button" onClick={start} disabled={blocked} aria-label="Start voice" title="Start voice">
          <Mic size={15} /> <span className="voice-word">Start voice</span>
        </button>
      )}
      {showState && (
        <span className={`voice-state ${active ? 'active' : ''}`} role="status">
          {speaking ? (
            <span className="voice-activity" aria-hidden="true"><i /><i /><i /></span>
          ) : (
            <span className="voice-dot" aria-hidden="true" />
          )}
          {state}
        </span>
      )}
      {active && audioBlocked && (
        <button type="button" className="icon-button" onClick={enableAudio} title="Enable audio" aria-label="Enable audio">
          <Volume2 size={18} />
        </button>
      )}
    </div>
  )
}
