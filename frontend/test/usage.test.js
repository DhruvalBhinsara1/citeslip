import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import worker from '../worker/index.js'
import { renderUsage, usageMood } from '../worker/admin.js'
import { readLeft, readUsage, recordUsage, seconds } from '../worker/usage.js'

// The part of Cloudflare D1 the Worker uses, on a real SQLite database.
function openDb() {
  const sql = new DatabaseSync(':memory:')
  for (const file of readdirSync(new URL('../migrations/', import.meta.url)).sort()) sql.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8'))
  const prepare = (text, args = []) => ({
    bind: (...next) => prepare(text, next),
    run: () => ({ results: sql.prepare(text).all(...args) }),
  })
  return { sql, prepare, batch: async (list) => list.map((s) => s.run()) }
}

const limits = (left = 990, reset = '2m0s') => new Headers({
  'x-ratelimit-limit-requests': '1000', 'x-ratelimit-remaining-requests': String(left), 'x-ratelimit-reset-requests': reset,
  'x-ratelimit-limit-tokens': '8000', 'x-ratelimit-remaining-tokens': '6000',
})
const usage = { prompt_tokens: 1800, completion_tokens: 200, total_tokens: 2000, prompt_tokens_details: { cached_tokens: 500 } }
const answered = (extra = {}) => ({ status: 200, headers: limits(), usage, model: 'openai/gpt-oss-20b', ...extra })
const NOON = Date.UTC(2027, 0, 1, 6, 30) // 12:00 in India

async function ask({ env, headers = {}, groq, question = 'What is a PRIVATE-QUESTION?' }) {
  const real = globalThis.fetch
  const waiting = []
  let calls = 0
  globalThis.fetch = async () => { calls += 1; return groq() }
  try {
    const res = await worker.fetch(new Request('https://x.test/api/chat', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': `203.0.113.${Math.ceil(Math.random() * 250)}`, ...headers },
      body: JSON.stringify({ question, excerpts: [{ filename: 'PRIVATE-FILE.pdf', page: 1, text: 'PRIVATE-TEXT' }] }),
    }), env, { waitUntil: (p) => waiting.push(p) })
    await Promise.all(waiting)
    return { res, calls }
  } finally { globalThis.fetch = real }
}
const groqAnswer = () => new Response(JSON.stringify({
  choices: [{ message: { content: '{"answer":"Yes","evidence":[1]}' } }], usage,
}), { status: 200, headers: limits() })

const admin = (over = {}) => ({ ADMIN_USERNAME: 'dhruval', ADMIN_PASSWORD: 'pä:ss & more', USAGE_DB: openDb(), ...over })
const visit = (env, path = '/admin', { ip = `198.51.100.${Math.ceil(Math.random() * 250)}`, headers = {}, ...init } = {}) =>
  worker.fetch(new Request(`https://x.test${path}`, { redirect: 'manual', headers: { 'CF-Connecting-IP': ip, ...headers }, ...init }), env, { waitUntil() {} })
const signIn = (env, username, password, extra = {}) =>
  visit(env, '/admin/login', { method: 'POST', body: new URLSearchParams({ username, password }), ...extra })
const session = (res) => res.headers.get('Set-Cookie').split(';')[0]

test('reads the durations Groq sends', () => {
  assert.equal(seconds('2m59.56s'), 179.56)
  assert.equal(seconds('7.66s'), 7.66)
  assert.equal(seconds('120ms'), 0.12)
  assert.equal(seconds('1h2m3s'), 3723)
  assert.equal(seconds(null), 0)
})

test('adds up questions, and leaves out the cached tokens Groq does not count', async () => {
  const db = openDb()
  await recordUsage(db, answered(), NOON)
  await recordUsage(db, answered(), NOON + 1000)
  const u = await readUsage(db, 200000, NOON + 2000)
  assert.deepEqual([u.day.questions, u.day.tokens, u.day.tokensIn, u.day.tokensOut], [2, 3000, 3600, 400])
  assert.equal(u.tokensLeft, 197000)
  assert.equal(u.perQuestion, 1500)
  assert.equal(u.questionsLeft, 131) // tokens run out before the 990 requests
})

test('tells refused calls from errors, and neither counts as a question', async () => {
  const db = openDb()
  await recordUsage(db, { status: 429, headers: limits(0), model: 'm' }, NOON)
  await recordUsage(db, { status: 500, headers: new Headers(), model: 'm' }, NOON)
  await recordUsage(db, { status: 0, model: 'm' }, NOON)
  const u = await readUsage(db, 200000, NOON)
  assert.deepEqual([u.day.questions, u.day.refused, u.day.failed], [0, 1, 2])
  assert.equal(u.requestsLeft, 0)
})

test('requests come back one at a time, the way Groq returns them', async () => {
  const db = openDb()
  await recordUsage(db, answered({ headers: limits(0, '24h') }), NOON) // 1,000 a day is one every 86.4 s
  const after = async (s) => readUsage(db, 200000, NOON + s * 1000)
  assert.deepEqual([(await after(0)).requestsLeft, (await after(0)).nextIn], [0, 87])
  assert.equal((await after(86)).requestsLeft, 0)
  assert.equal((await after(87)).requestsLeft, 1)
  assert.equal((await after(864)).requestsLeft, 10)
  const full = await after(90000)
  assert.deepEqual([full.requestsLeft, full.nextIn], [1000, null])
})

test('the page changes its mood when questions run low or out', async () => {
  const mood = async (left) => {
    const db = openDb()
    await recordUsage(db, answered({ headers: limits(left), usage: { total_tokens: 10 } }), NOON)
    return usageMood(await readUsage(db, 200000, NOON))
  }
  assert.deepEqual([await mood(900), await mood(200), await mood(0)], ['ok', 'low', 'out'])
  assert.equal(usageMood(await readUsage(openDb(), 200000, NOON)), 'calm')
})

test('the last 24 hours are split by hour', async () => {
  const db = openDb()
  await recordUsage(db, answered(), NOON)
  await recordUsage(db, answered(), NOON - 3 * 3600 * 1000)
  const { hours } = await readUsage(db, 200000, NOON + 1000)
  assert.equal(hours.length, 24)
  assert.deepEqual(hours.slice(-4).map((h) => h.questions), [1, 0, 0, 1])
})

test('tokens drop out after 24 hours, and days follow Indian time', async () => {
  const db = openDb()
  await recordUsage(db, answered(), Date.UTC(2026, 11, 31, 18, 15)) // 31 Dec, 11:45 pm in India
  await recordUsage(db, answered(), Date.UTC(2026, 11, 31, 18, 45)) // 1 Jan, 12:15 am in India
  const noon = await readUsage(db, 200000, NOON)
  assert.equal(noon.day.questions, 2)
  assert.deepEqual(noon.days.slice(-2).map((d) => d.questions), [1, 1])
  assert.equal(noon.days.length, 14)
  assert.equal((await readUsage(db, 200000, NOON + 86400000)).day.questions, 0)
})

test('never shows less than nothing left', async () => {
  const db = openDb()
  await recordUsage(db, answered({ usage: { total_tokens: 250000 } }), NOON)
  const u = await readUsage(db, 200000, NOON)
  assert.equal(u.tokensLeft, 0)
  assert.equal(u.questionsLeft, 0)
  assert.match(renderUsage(u), /Used up\..*tokens are gone/s)
})

test('a question is counted, and nothing about the visitor is stored', async () => {
  const db = openDb()
  const { res } = await ask({ env: { GROQ_API_KEY: 'k', USAGE_DB: db }, groq: groqAnswer })
  assert.equal((await res.json()).answer, 'Yes')
  const stored = JSON.stringify([db.sql.prepare('SELECT * FROM usage_slots').all(), db.sql.prepare('SELECT * FROM groq_limits').all()])
  assert.match(stored, /"questions":1/)
  assert.doesNotMatch(stored, /PRIVATE|203\.0\.113/)
})

test('a greeting is not counted, and a key sent to the server is never used', async () => {
  const db = openDb()
  const env = { GROQ_API_KEY: 'k', USAGE_DB: db }
  assert.equal((await ask({ env, groq: groqAnswer, question: 'hello' })).calls, 0)
  const { res } = await ask({ env: { USAGE_DB: db }, groq: groqAnswer, headers: { 'X-Groq-Key': 'theirs' } })
  assert.equal(res.status, 503)
  assert.equal(db.sql.prepare('SELECT COUNT(*) AS n FROM usage_slots').get().n, 0)
})

test('chat still answers when counting fails or the database is missing', async (t) => {
  t.mock.method(console, 'error', () => {})
  const broken = { prepare() { throw new Error('down') } }
  for (const USAGE_DB of [broken, undefined]) {
    const { res } = await ask({ env: { GROQ_API_KEY: 'k', USAGE_DB }, groq: groqAnswer })
    assert.equal(res.status, 200)
  }
})

test('without signing in you only get the sign-in form', async () => {
  const res = await visit(admin())
  const page = await res.text()
  assert.match(page, /name="username"[^>]*autocomplete="username"/)
  assert.match(page, /name="password"[^>]*autocomplete="current-password"/)
  assert.doesNotMatch(page, /id="live"|tokens/i)
  assert.equal(res.headers.get('WWW-Authenticate'), null) // no browser popup
  assert.match(page, /href="\/"[^>]*>Back to CiteSlip/)
})

test('the right username and password open the page, until you sign out', async () => {
  const env = admin()
  const res = await signIn(env, ' Dhruval ', 'pä:ss & more')
  assert.deepEqual([res.status, res.headers.get('Location')], [303, '/admin'])
  for (const flag of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/admin']) assert.ok(res.headers.get('Set-Cookie').includes(flag), flag)
  const page = await visit(env, '/admin', { headers: { Cookie: `other=1; ${session(res)}` } })
  assert.equal(page.headers.get('Cache-Control'), 'no-store')
  assert.match(await page.text(), /id="live"[^]*href="\/">Home</)
  const out = await visit(env, '/admin/logout', { method: 'POST', headers: { Cookie: session(res) } })
  assert.match(out.headers.get('Set-Cookie'), /^citeslip_admin=;.*Max-Age=0/)
})

test('wrong details are refused without saying which one was wrong', async () => {
  const env = admin()
  const replies = []
  for (const [u, p] of [['dhruval', 'nope'], ['someone', 'pä:ss & more'], ['dhruval', ''], ['', '']]) {
    const res = await signIn(env, u, p)
    assert.equal(res.status, 401)
    assert.equal(res.headers.get('Set-Cookie'), null)
    replies.push((await res.text()).match(/role="alert">([^<]+)/)[1])
  }
  assert.equal(new Set(replies).size, 1)
  assert.doesNotMatch(await (await signIn(env, '"><script>x()</script>', 'x')).text(), /<script>x/)
})

test('forged, expired and old-password sessions do not work', async () => {
  const env = admin()
  const real = session(await signIn(env, 'dhruval', 'pä:ss & more'))
  const [expires, mac] = real.split('=')[1].split('.')
  const opens = async (cookie, e = env) => /id="live"/.test(await (await visit(e, '/admin', { headers: { Cookie: cookie } })).text())
  assert.equal(await opens(real), true)
  assert.equal(await opens(`citeslip_admin=${Number(expires) + 9}.${mac}`), false)
  assert.equal(await opens(`citeslip_admin=${expires}.${'0'.repeat(64)}`), false)
  assert.equal(await opens(`citeslip_admin=${expires}.`), false)
  assert.equal(await opens(real, admin({ ADMIN_PASSWORD: 'changed' })), false)
  const clock = Date.now
  Date.now = () => clock() + 8 * 86400 * 1000
  try { assert.equal(await opens(real), false) } finally { Date.now = clock }
})

test('sign-in from another site is refused', async () => {
  const res = await signIn(admin(), 'dhruval', 'pä:ss & more', { headers: { Origin: 'https://evil.test' } })
  assert.deepEqual([res.status, res.headers.get('Set-Cookie')], [403, null])
})

test('five tries a minute, and then even the right password has to wait', async () => {
  const env = admin()
  const ip = '192.0.2.9'
  for (let i = 0; i < 5; i++) assert.equal((await signIn(env, 'dhruval', 'no', { ip })).status, 401)
  assert.equal((await signIn(env, 'dhruval', 'pä:ss & more', { ip })).status, 429)
})

test('the page is off without a password, and explains a missing database', async (t) => {
  t.mock.method(console, 'error', () => {})
  assert.equal((await visit(admin({ ADMIN_PASSWORD: undefined }))).status, 503)
  assert.equal((await signIn(admin({ ADMIN_PASSWORD: '' }), 'dhruval', '')).status, 503)
  const env = admin()
  const Cookie = session(await signIn(env, 'dhruval', 'pä:ss & more'))
  assert.equal((await visit({ ...env, USAGE_DB: undefined }, '/admin', { headers: { Cookie } })).status, 500)
})

test('questions a minute follow the tighter of Groq’s two limits', async () => {
  for (const [total, shown] of [[2000, 4], [600, 10]]) {
    const db = openDb()
    await recordUsage(db, answered({ usage: { total_tokens: total } }), NOON)
    assert.match(renderUsage(await readUsage(db, 200000, NOON)), new RegExp(`a minute</dt><dd><b>${shown}</b>`))
  }
})

test('visitors can see what is left, and nothing else', async (t) => {
  t.mock.method(console, 'error', () => {})
  const env = { USAGE_DB: openDb() }
  assert.deepEqual(await (await visit(env, '/api/limits')).json(), { limit: null, left: null, nextIn: null, refill: null, byLength: null })
  await recordUsage(env.USAGE_DB, answered({ headers: limits(40) }))
  const seen = await (await visit(env, '/api/limits')).json()
  assert.deepEqual([Object.keys(seen).sort(), seen.limit, seen.left], [['byLength', 'left', 'limit', 'nextIn', 'refill'], 1000, 40])
  assert.equal((await visit({ USAGE_DB: { prepare() { throw new Error('down') } } }, '/api/limits')).status, 503)
})

test('the model name is escaped', async () => {
  const db = openDb()
  await recordUsage(db, answered({ model: '<script>x</script>' }), NOON)
  assert.doesNotMatch(renderUsage(await readUsage(db, 200000, NOON)), /<script>/)
})

test('longer answers leave fewer for the day, and never more than Groq has left', async () => {
  const env = { USAGE_DB: openDb() }
  const hundred = (left) => new Headers({ 'x-ratelimit-limit-requests': '100', 'x-ratelimit-remaining-requests': String(left), 'x-ratelimit-reset-requests': '1m' })
  await recordUsage(env.USAGE_DB, answered({ headers: hundred(90), usage: { total_tokens: 50000 } }))
  const { byLength } = await readLeft(env)
  assert.deepEqual(byLength, { short: { left: 90, limit: 100 }, medium: { left: 75, limit: 100 }, long: { left: 50, limit: 66 } })
  await recordUsage(env.USAGE_DB, answered({ headers: hundred(3), usage: { total_tokens: 1 } }))
  assert.deepEqual(Object.values((await readLeft(env)).byLength).map((l) => l.left), [3, 3, 3])
  await recordUsage(env.USAGE_DB, answered({ headers: hundred(3), usage: { total_tokens: 500000 } }))
  assert.deepEqual(Object.values((await readLeft(env)).byLength).map((l) => l.left), [0, 0, 0])
})

test('a longer answer costs more of the minute, and what is charged is what is answered', async () => {
  const excerpts = Array.from({ length: 20 }, (_, i) => ({ filename: 'a.pdf', page: i + 1, text: `passage ${i}` }))
  const run = async (query, body = {}, room = 15) => {
    let used = 0
    let sent = null
    const real = globalThis.fetch
    globalThis.fetch = async (_url, init) => { sent = JSON.parse(init.body); return groqAnswer() }
    try {
      const res = await worker.fetch(new Request(`https://x.test/api/chat${query}`, {
        method: 'POST', headers: { 'CF-Connecting-IP': `192.0.2.${Math.ceil(Math.random() * 250)}` }, body: JSON.stringify({ question: 'Why?', excerpts, ...body }),
      }), { GROQ_API_KEY: 'k', CHAT_MINUTE_LIMITER: { limit: async () => ({ success: (used += 1) <= room }) } }, { waitUntil() {} })
      return { status: res.status, used, max: sent?.max_tokens, passages: sent?.messages[1].content.match(/<excerpt id=/g).length, detail: (await res.json()).detail }
    } finally { globalThis.fetch = real }
  }
  const of = ({ used, max, passages }) => [used, max, passages]
  assert.deepEqual(of(await run('?length=short')), [1, 750, 4])
  assert.deepEqual(of(await run('?length=medium')), [2, 1300, 6])
  assert.deepEqual(of(await run('?length=long')), [3, 2400, 10])
  for (const odd of ['', '?length=', '?length=endless', '?length=constructor', '?length=short&length=long']) {
    assert.ok([1, 2].includes((await run(odd)).used), odd)
  }
  assert.deepEqual(of(await run('?length=short', { length: 'long', max_tokens: 9999 })), [1, 750, 4])
  const refused = await run('?length=long', {}, 2)
  assert.deepEqual([refused.status, refused.max], [429, undefined])
  assert.match(refused.detail, /Shorter answers use less/)
})
