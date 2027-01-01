import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import worker from '../worker/index.js'
import { renderUsage } from '../worker/admin.js'
import { spokenText } from '../worker/transcribe.js'
import { readUsage } from '../worker/usage.js'
import { mascotVoice } from '../src/mascotVoice.js'
import { CHARS_PER_DAY, MAX_CHARS } from '../worker/speak.js'
import { questionListener, speakable } from '../src/voice.js'

function openDb() {
  const sql = new DatabaseSync(':memory:')
  for (const file of readdirSync(new URL('../migrations/', import.meta.url)).sort()) sql.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8'))
  const prepare = (text, args = []) => ({ bind: (...next) => prepare(text, next), run: () => ({ results: sql.prepare(text).all(...args) }) })
  return { sql, prepare, batch: async (list) => list.map((s) => s.run()) }
}
const heard = (text, extra = {}) => ({ text, segments: [{ text, no_speech_prob: 0, avg_logprob: -0.1, ...extra }] })
const groqSays = (body, status = 200, headers = {}) => () => new Response(JSON.stringify(body), {
  status, headers: { 'x-ratelimit-limit-requests': '100', 'x-ratelimit-remaining-requests': '98', ...headers },
})
let visitor = 0
async function post({ env = {}, words, origin = 'https://x.test', type = 'audio/webm;codecs=opus', size = 4000, groq = groqSays(heard(' PRIVATE words')), ip = `192.0.2.${++visitor}` } = {}) {
  const real = globalThis.fetch
  const sent = []
  const waiting = []
  globalThis.fetch = async (url, init) => { sent.push({ url, init }); return groq() }
  try {
    const headers = { 'CF-Connecting-IP': ip, 'Content-Type': type, 'Content-Length': String(size), ...(origin && { Origin: origin }), ...(words !== undefined && { 'X-Expected-Words': words }) }
    const res = await worker.fetch(new Request('https://x.test/api/transcribe', { method: 'POST', headers, body: new Uint8Array(size) }), { GROQ_API_KEY: 'gsk_secret', ...env }, { waitUntil: (p) => waiting.push(p) })
    await Promise.all(waiting)
    return { status: res.status, body: await res.json(), headers: res.headers, sent }
  } finally { globalThis.fetch = real }
}

test('a recording becomes text, and only Groq receives it', async () => {
  const { status, body, sent } = await post()
  assert.equal(status, 200)
  assert.deepEqual(body, { text: 'PRIVATE words' })
  assert.equal(sent.length, 1)
  assert.equal(sent[0].url, 'https://api.groq.com/openai/v1/audio/transcriptions')
  assert.equal(sent[0].init.body.get('file').name, 'question.webm')
  assert.equal(sent[0].init.body.get('model'), 'whisper-large-v3-turbo')
})

test('other sites, other file types and long recordings never reach Groq', async () => {
  for (const [input, status] of [[{ origin: 'https://evil.test' }, 403], [{ origin: '' }, 403], [{ type: 'text/html' }, 415], [{ type: 'constructor' }, 415], [{ size: 700001 }, 413]]) {
    const r = await post(input)
    assert.equal(r.status, status)
    assert.equal(r.sent.length, 0)
  }
})

test('one visitor gets six voice questions a minute', async () => {
  const seen = []
  for (let i = 0; i < 7; i += 1) seen.push((await post({ ip: '192.0.2.250' })).status)
  assert.deepEqual(seen, [200, 200, 200, 200, 200, 200, 429])
})

test('speech is written in English, with the spelling of the file names', async () => {
  const form = (r) => r.sent[0].init.body
  const named = form(await post({ words: encodeURIComponent('Mastering_FastAPI_with_Python.pdf, बारिश-guide.docx') }))
  assert.equal(named.get('language'), 'en')
  assert.equal(named.get('prompt'), 'Mastering FastAPI with Python, बारिश guide')
  assert.equal(form(await post()).get('prompt'), null)
  assert.equal(form(await post({ words: '%E0%A4%A' })).get('prompt'), null)
  assert.ok(form(await post({ words: 'a'.repeat(5000) })).get('prompt').length <= 200)
})

test('noise that only repeats a file name is not a question', () => {
  const words = 'Mastering FastAPI with Python'
  assert.equal(spokenText(heard(' Mastering FastAPI.'), words), '')
  assert.equal(spokenText(heard(' FastAPI'), words), 'FastAPI')
  assert.equal(spokenText(heard(' What is FastAPI?'), words), 'What is FastAPI?')
})

test('silence and unsure guesses are not questions', () => {
  assert.equal(spokenText(heard(' .')), '')
  assert.equal(spokenText(heard(' Thank you.', { no_speech_prob: 0.9, avg_logprob: -1.1 })), '')
  assert.equal(spokenText(heard(' छत से कितना पानी?')), 'छत से कितना पानी?')
  assert.equal(spokenText({}), '')
})

test('Groq’s limit and errors give a plain message without the key', async () => {
  const limited = await post({ groq: groqSays({ error: 'gsk_secret' }, 429, { 'Retry-After': '90' }) })
  assert.equal(limited.status, 429)
  assert.match(limited.body.detail, /used up for now/)
  assert.match((await post({ groq: groqSays({}, 429, { 'Retry-After': '20' }) })).body.detail, /in a minute/)
  const broken = await post({ groq: groqSays({ error: 'gsk_secret' }, 401) })
  assert.equal(broken.status, 502)
  assert.doesNotMatch(JSON.stringify([limited.body, broken.body]), /gsk_/)
})

test('the usage page shows what is left for voice, and keeps no words', async () => {
  const db = openDb()
  await post({ env: { USAGE_DB: db } })
  const u = await readUsage(db, 200000)
  assert.deepEqual(u.voice, { limit: 100, left: 98 })
  assert.match(renderUsage(u), /98 left/)
  assert.doesNotMatch(JSON.stringify(db.sql.prepare('SELECT * FROM voice_limits').all()), /PRIVATE|192\.0/)
  assert.equal(u.day.questions, 0)
})

test('listening stops after the question, not during pauses or for noise', () => {
  const run = (parts) => {
    const listen = questionListener()
    let t = 0
    for (const [level, ms] of parts) for (let i = 0; i < ms; i += 50) { t += 50; const r = listen(level, 50); if (r) return [r, t] }
    return ['', t]
  }
  assert.deepEqual(run([[0.002, 1000], [0.1, 2000], [0.002, 9000]]), ['done', 5000])
  // A bump or click, then time to think, then the question with a pause in it.
  assert.deepEqual(run([[0.002, 500], [0.3, 350], [0.002, 4000], [0.1, 800], [0.002, 1900], [0.1, 2000], [0.002, 9000]]), ['done', 11550])
  assert.deepEqual(run([[0.3, 400], [0.002, 20000]]), ['nothing', 12000])
  assert.deepEqual(run([[0.002, 20000]]), ['nothing', 12000])
  assert.deepEqual(run([[0.1, 60000]]), ['done', 30000])
})

test('answers are read without Markdown, in short pieces', () => {
  assert.deepEqual(speakable('## Steps\n\n- Use **0.8** as the [factor](https://a.b)\n- Done'), ['Steps', 'Use 0.8 as the factor', 'Done'])
  assert.deepEqual(speakable('FastAPI builds APIs'), ["Fast API builds A P I's"])
  const long = speakable('This sentence is here to take up some room in the answer. '.repeat(10))
  assert.ok(long.length > 2 && long.every((p) => p.length <= 180))
  assert.deepEqual(speakable('```js\nx\n```'), [])
})

async function say(text, { db = openDb(), origin = 'https://x.test', ai, body } = {}) {
  const calls = []
  const AI = { run: async (model, input) => { calls.push({ model, input }); return ai ? ai() : new Response('MP3') } }
  const res = await worker.fetch(new Request('https://x.test/api/speak', {
    method: 'POST', headers: { 'CF-Connecting-IP': `198.18.${++visitor % 250}.1`, Origin: origin }, body: body ?? JSON.stringify({ text }),
  }), { AI, USAGE_DB: db }, { waitUntil() {} })
  return { status: res.status, type: res.headers.get('Content-Type'), body: await res.text(), calls, db }
}

test('an answer comes back as sound, and its text is not kept', async () => {
  const r = await say('PRIVATE  answer')
  assert.equal(r.status, 200)
  assert.equal(r.type, 'audio/mpeg')
  assert.equal(r.calls[0].input.text, 'PRIVATE answer')
  assert.deepEqual(r.db.sql.prepare('SELECT chars FROM speech_days').all().map((d) => d.chars), [14])
})

test('bad, long and foreign requests never reach the voice', async () => {
  for (const [args, status] of [[['x', { origin: 'https://evil.test' }], 403], [['a'.repeat(MAX_CHARS + 1)], 413], [['  '], 422], [[null], 422], [['', { body: '{' }], 400]]) {
    const r = await say(...args)
    assert.equal(r.status, status)
    assert.equal(r.calls.length, 0)
  }
})

test('the voice stops at the free amount for the day, so it never costs money', async () => {
  const db = openDb()
  const seen = []
  for (let i = 0; i < 9; i += 1) seen.push((await say('a'.repeat(900), { db })).status)
  assert.deepEqual(seen, [200, 200, 200, 200, 200, 200, 200, 429, 429])
  assert.ok((await readUsage(db, 200000)).speechChars <= CHARS_PER_DAY)
  assert.ok((CHARS_PER_DAY / 1000) * 1363.64 < 10000)
  assert.equal((await say('short', { db })).status, 200)
})

test('a broken voice gives an error the app can fall back from', async () => {
  assert.equal((await say('hi', { ai: () => { throw new Error('gsk_secret') } })).status, 502)
  assert.equal((await say('hi', { ai: () => new Response('no', { status: 500 }) })).status, 502)
})

test('the mascot voice is higher, a little quicker, and never clips', () => {
  const rate = 24000
  const tone = Float32Array.from({ length: rate * 3 }, (_, i) => Math.sin((2 * Math.PI * 200 * i) / rate) * 0.5)
  const out = mascotVoice(tone, rate)
  const voiced = out.slice(0, Math.floor((rate * 3) / 1.14))
  let crossings = 0
  for (let i = 1; i < voiced.length; i += 1) if (voiced[i - 1] < 0 && voiced[i] >= 0) crossings += 1
  const hertz = crossings / (voiced.length / rate)
  assert.ok(Math.abs(hertz - 228) < 8, `${hertz} Hz`)
  assert.ok(out.length < tone.length)
  assert.ok(out.every((v) => Math.abs(v) <= 0.86))
  assert.ok(mascotVoice(new Float32Array(100), rate).every((v) => v === 0))
})
