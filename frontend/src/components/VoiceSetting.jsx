import { useEffect, useRef, useState } from 'react'
import { Play, Square } from 'lucide-react'
import { deviceVoices, readAloud, unlockSpeech } from '../voice'

// A recording, so trying the voices doesn't use up the day's free amount.
const getSample = async (_text, signal) => (await fetch('/voice-sample.mp3', { signal })).arrayBuffer()
const SAMPLE = 'Hi, I read your answers aloud. This one came from page 2.'

export default function VoiceSetting({ voice, deviceVoice, onChange }) {
  const [voices, setVoices] = useState(deviceVoices)
  const [playing, setPlaying] = useState(false)
  const run = useRef(null)

  useEffect(() => {
    const synth = window.speechSynthesis
    const refresh = () => setVoices(deviceVoices())
    synth?.addEventListener?.('voiceschanged', refresh) // Chrome loads them late
    return () => {
      synth?.removeEventListener?.('voiceschanged', refresh)
      run.current?.abort()
    }
  }, [])

  async function listen() {
    run.current?.abort()
    if (playing) return
    const controller = new AbortController()
    run.current = controller
    unlockSpeech()
    setPlaying(true)
    await readAloud(SAMPLE, { voice, deviceVoice }, getSample, controller.signal).catch(() => {})
    setPlaying(false)
  }
  const choose = (patch) => {
    run.current?.abort()
    onChange(patch)
  }

  return (
    <div className="settings-row">
      <div className="settings-label">
        <strong>Reading voice</strong>
        <span>Reads the answer when you ask by voice. Long answers use your device’s voice, and so does everything once the day’s free amount is used up.</span>
      </div>
      <div className="voice-setting">
        <select className="settings-input" aria-label="Reading voice" value={voice} onChange={(e) => choose({ voice: e.target.value })}>
          <option value="mascot">Mascot</option>
          <option value="clear">Clear</option>
          <option value="device">This device’s voice</option>
          <option value="off">Don’t read aloud</option>
        </select>
        {voice === 'device' && voices.length > 0 && (
          <select className="settings-input" aria-label="Device voice" value={deviceVoice} onChange={(e) => choose({ deviceVoice: e.target.value })}>
            <option value="">Automatic</option>
            {voices.map((v) => <option key={v.voiceURI} value={v.voiceURI}>{v.name} ({v.lang})</option>)}
          </select>
        )}
        {voice !== 'off' && (
          <button type="button" className="settings-btn" onClick={listen}>
            {playing ? <Square size={13} aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
            <span>{playing ? 'Stop' : 'Listen'}</span>
          </button>
        )}
      </div>
    </div>
  )
}
