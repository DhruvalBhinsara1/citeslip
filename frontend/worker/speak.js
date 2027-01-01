// Reads an answer aloud with Deepgram's Aura on Cloudflare Workers AI. The text is not stored.
import { DAY } from './usage.js'

export const MAX_CHARS = 1000
// Cloudflare gives 10,000 neurons a day; Aura uses 1,364 per 1,000 characters. Stopping here keeps it free.
export const CHARS_PER_DAY = 7000

const reply = (detail, status) => new Response(JSON.stringify({ detail }), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
})

// Adds to today's count, or returns false when the answer would not fit in it.
async function reserve(db, chars, now = Date.now()) {
  const day = Math.floor(now / 1000 / DAY)
  const [rows] = await db.batch([db.prepare(
    `INSERT INTO speech_days (day, chars) VALUES (?, ?)
     ON CONFLICT (day) DO UPDATE SET chars = chars + excluded.chars WHERE chars + excluded.chars <= ${CHARS_PER_DAY}
     RETURNING chars`,
  ).bind(day, chars)])
  return rows.results.length > 0
}

export async function speak(request, env) {
  if (!env.AI || !env.USAGE_DB) return reply('This voice is not set up on this site.', 503)
  let text
  try {
    const raw = await request.text()
    if (raw.length > MAX_CHARS * 4) return reply('That answer is too long for this voice.', 413)
    text = JSON.parse(raw)?.text
  } catch {
    return reply('Invalid JSON request body.', 400)
  }
  text = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : ''
  if (!text) return reply('There is nothing to read.', 422)
  if (text.length > MAX_CHARS) return reply('That answer is too long for this voice.', 413)
  try {
    if (!await reserve(env.USAGE_DB, text.length)) return reply('The free voice is used up for today.', 429)
    const audio = await env.AI.run('@cf/deepgram/aura-1', { text, speaker: 'stella', encoding: 'mp3' }, { returnRawResponse: true })
    if (!audio.ok) return reply('The voice could not read that.', 502)
    return new Response(audio.body, { headers: { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } })
  } catch (error) {
    console.error('speech failed', error)
    return reply('The voice could not read that.', 502)
  }
}
