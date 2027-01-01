// Turns one spoken question into text with Groq's Whisper. Nothing is stored: the recording
// goes straight to Groq and only the text comes back.
const MAX_BYTES = 700_000 // the app stops at 30 seconds, about 120 KB to 500 KB
const TYPES = { 'audio/webm': 'webm', 'audio/mp4': 'mp4', 'audio/ogg': 'ogg' }

const reply = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
})

// Whisper answers silence with a stray "." or a phrase it is unsure about.
export function spokenText(data, words = '') {
  const segments = Array.isArray(data?.segments) ? data.segments : []
  const sure = segments.filter((s) => !(s.no_speech_prob > 0.6 && s.avg_logprob < -0.7))
  const text = (segments.length ? sure.map((s) => s.text).join('') : data?.text || '').replace(/\s+/g, ' ').trim()
  if (!/[\p{L}\p{N}]/u.test(text)) return ''
  // Given only noise, Whisper repeats the words it was told to expect.
  const plain = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  if (plain(text).includes(' ') && plain(words).includes(plain(text))) return ''
  return text.slice(0, 2000)
}

// The visitor's file names, so Whisper writes "FastAPI" and not "fast API".
function expectedWords(header) {
  try {
    return decodeURIComponent(header || '').replace(/\.[a-z0-9]{1,5}(?=,|$)/gi, '').replace(/[_-]+/g, ' ').replace(/[^\p{L}\p{N}\p{M} ,.+#]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 200)
  } catch {
    return ''
  }
}

// onGroq hears the response headers only, for the usage page.
export async function transcribe(request, env, onGroq) {
  const type = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase()
  const size = Number(request.headers.get('Content-Length'))
  if (!Object.hasOwn(TYPES, type)) return reply({ detail: 'That recording format is not supported.' }, 415)
  if (!(size > 0) || size > MAX_BYTES) return reply({ detail: 'That recording is too long. Keep it under 30 seconds.' }, 413)
  if (!env.GROQ_API_KEY) return reply({ detail: 'Voice is not set up on this site.' }, 503)
  const audio = await request.arrayBuffer()
  if (audio.byteLength > MAX_BYTES) return reply({ detail: 'That recording is too long. Keep it under 30 seconds.' }, 413)

  const form = new FormData()
  form.append('file', new Blob([audio], { type }), `question.${TYPES[type]}`)
  form.append('model', 'whisper-large-v3-turbo')
  form.append('response_format', 'verbose_json')
  form.append('temperature', '0')
  // ponytail: without this, a short phrase in an Indian accent can come back in Urdu script. Hindi still
  // works, mixed with English. Add a language choice if people need others.
  form.append('language', 'en')
  const words = expectedWords(request.headers.get('X-Expected-Words'))
  if (words) form.append('prompt', words)
  let res
  try {
    res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST', headers: { Authorization: `Bearer ${env.GROQ_API_KEY}` }, body: form, signal: AbortSignal.timeout(20000),
    })
  } catch {
    return reply({ detail: 'Could not turn your voice into text. Try again, or type your question.' }, 502)
  }
  onGroq?.(res.headers)
  if (res.status === 429) {
    // Groq allows 10 a minute and 100 a day. A short wait means the first one.
    const soon = Number(res.headers.get('Retry-After')) <= 60
    return reply({ detail: soon ? 'Voice is busy right now. Try again in a minute, or type your question.' : 'CiteSlip’s free voice questions are used up for now. You can still type your question.' }, 429)
  }
  if (res.status === 400) return reply({ text: '' }) // too short or unreadable
  if (!res.ok) return reply({ detail: 'Could not turn your voice into text. Try again, or type your question.' }, 502)
  return reply({ text: spokenText(await res.json(), words) })
}
