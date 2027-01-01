// Voice on the website: record one question, then read the answer aloud.
import { mascotVoice } from './mascotVoice.js'

const TICK = 50

/* Decides when a question has ended, from how loud each moment is. */
export function questionListener({ warmUp = 400, enough = 500, nothing = 12000, longest = 30000 } = {}) {
  let floor = 0.02
  let total = 0
  let loud = 0
  let silent = 0
  return (level, ms) => {
    total += ms
    if (total <= warmUp) return '' // the click itself, and the microphone waking up
    floor = Math.min(level, floor * 1.01 + 0.00001, 0.02) // follows the room's background noise
    if (level > Math.max(0.01, floor * 3)) {
      loud += ms
      silent = 0
    } else {
      silent += ms
      if (loud < enough && silent > 600) loud = 0 // a bump or a cough, not a question
    }
    if (loud < enough) return total >= nothing ? 'nothing' : ''
    // Someone who has only said a few words is probably still thinking.
    return silent >= (loud < 1500 ? 3000 : 2000) || total >= longest ? 'done' : ''
  }
}

/* Resolves to the recording, or null when nobody spoke. Set controls.finish to end it early. */
export async function recordQuestion({ signal, controls, onListening }) {
  const sound = new (window.AudioContext || window.webkitAudioContext)() // must start inside the tap, for iPhones
  let stream
  let timer
  try {
    void sound.resume()
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
    signal.throwIfAborted()
    const meter = sound.createAnalyser()
    sound.createMediaStreamSource(stream).connect(meter)
    const samples = new Float32Array(meter.fftSize)
    const mimeType = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find((t) => MediaRecorder.isTypeSupported(t))
    const recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 32000 })
    const parts = []
    recorder.ondataavailable = (event) => { if (event.data.size) parts.push(event.data) }
    const ended = new Promise((resolve, reject) => {
      recorder.onstop = resolve
      recorder.onerror = (event) => reject(event.error || new Error('The recording stopped. Try again.'))
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    })
    let nobody = false
    const stop = () => { if (recorder.state !== 'inactive') recorder.stop() }
    const listen = questionListener()
    let last = performance.now()
    recorder.start()
    controls.finish = stop
    onListening()
    timer = setInterval(() => {
      const now = performance.now()
      meter.getFloatTimeDomainData(samples)
      const result = listen(Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length), now - last)
      last = now
      if (!result) return
      nobody = result === 'nothing'
      stop()
    }, TICK)
    await ended
    return nobody || !parts.length ? null : new Blob(parts, { type: recorder.mimeType || mimeType })
  } finally {
    clearInterval(timer)
    controls.finish = null
    stream?.getTracks().forEach((track) => track.stop())
    void sound.close().catch(() => {})
  }
}

/* The answer as it should sound: no Markdown signs, code or link addresses. */
export function speakable(markdown) {
  return String(markdown || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/^\s*\|?[\s:|-]+\|?\s*$/gm, '')
    .replace(/^\s*(?:#{1,6}|[-*+>])\s+/gm, '')
    .replace(/(\*\*|__|[*`|~])/g, ' ')
    .replace(/([a-z])([A-Z]{2,})/g, '$1 $2') // "FastAPI" is said "Fast API"
    .replace(/\b([A-Z]{2,5})s\b/g, (_, letters) => `${[...letters].join(' ')}'s`) // and "APIs" letter by letter
    .split(/\n+/).map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean)
    .flatMap((line) => line.match(/[^.!?।]+(?:[.!?।]+(?=\s|$)|[.!?।]+|$)/g)?.reduce((list, piece) => {
      // Chrome cuts long speech off, so it is spoken a sentence or two at a time.
      if (list.length && (list.at(-1) + piece).length < 160) list[list.length - 1] += piece
      else list.push(piece)
      return list
    }, []) ?? [])
    .map((piece) => piece.trim()).filter(Boolean)
}

// ponytail: English unless the answer is in Hindi or Gujarati script; add scripts when someone needs them.
const languageOf = (text) => (/[\u0900-\u097f]/.test(text) ? 'hi-IN' : /[\u0a80-\u0aff]/.test(text) ? 'gu-IN' : 'en')

const MAX_CHARS = 1000 // the same as the Worker's
let player

/* Call this inside a tap: iPhones only play sound that a tap has started once. */
export function unlockSpeech() {
  player ??= new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 24000 }) // so the mascot sounds the same on every device
  void player.resume()
  if (!window.speechSynthesis) return
  window.speechSynthesis.cancel()
  window.speechSynthesis.speak(new SpeechSynthesisUtterance(' '))
}

async function play(mp3, mascot, signal) {
  const clear = await player.decodeAudioData(mp3)
  signal.throwIfAborted()
  await player.resume()
  let sound = clear
  if (mascot) {
    const samples = mascotVoice(clear.getChannelData(0), clear.sampleRate)
    sound = player.createBuffer(1, samples.length, clear.sampleRate)
    sound.copyToChannel(samples, 0)
  }
  const source = player.createBufferSource()
  source.buffer = sound
  source.connect(player.destination)
  const stop = () => source.stop()
  signal.addEventListener('abort', stop, { once: true })
  await new Promise((resolve) => {
    source.onended = resolve
    source.start()
  })
  signal.removeEventListener('abort', stop)
}

/* The voices this device has for the languages CiteSlip reads, English first. */
export const deviceVoices = () => (window.speechSynthesis?.getVoices() ?? [])
  .filter((v) => /^(en|hi|gu)\b/i.test(v.lang))
  .toSorted((a, b) => b.lang.startsWith('en') - a.lang.startsWith('en') || a.name.localeCompare(b.name))

/* Reads an answer in the chosen voice. getSpeech fetches the clear voice's MP3 for a text. */
export async function readAloud(markdown, { voice, deviceVoice }, getSpeech, signal) {
  const pieces = speakable(markdown)
  const text = pieces.join(' ')
  if (voice === 'off' || !text) return
  // The mascot speaks English, and short enough answers. The device's voice covers everything else.
  if (voice !== 'device' && text.length <= MAX_CHARS && languageOf(text) === 'en') {
    try {
      await play(await getSpeech(text, signal), voice === 'mascot', signal)
      return
    } catch {
      if (signal.aborted) return // otherwise: used up for today, or offline
    }
  }
  await speakOnDevice(pieces, deviceVoice, signal)
}

async function speakOnDevice(pieces, deviceVoice, signal) {
  const synth = window.speechSynthesis
  if (!synth) return
  const chosen = synth.getVoices().find((v) => v.voiceURI === deviceVoice)
  const stop = () => synth.cancel()
  signal.addEventListener('abort', stop, { once: true })
  for (const text of pieces) {
    if (signal.aborted) return
    await new Promise((resolve) => {
      const line = new SpeechSynthesisUtterance(text)
      line.lang = languageOf(text)
      if (chosen?.lang.startsWith(line.lang.slice(0, 2))) line.voice = chosen
      const giveUp = setTimeout(() => { synth.cancel(); resolve() }, 5000) // no voice installed: don't hang
      line.onstart = () => clearTimeout(giveUp)
      line.onend = line.onerror = () => { clearTimeout(giveUp); resolve() }
      signal.addEventListener('abort', resolve, { once: true })
      synth.speak(line)
    })
  }
  signal.removeEventListener('abort', stop)
}
