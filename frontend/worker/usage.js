// Counts what CiteSlip's own Groq key uses. Stores totals, never user data.

import { LENGTHS } from '../shared/answer.js'

const SLOT = 1800
export const HOUR = 3600
export const DAY = 86400
export const IST = 19800
const DAYS_SHOWN = 14
const HOURS_SHOWN = 24

// Groq writes durations like "2m59.56s", "1h2m3s" or "120ms".
export function seconds(text) {
  const unit = { d: 86400, h: 3600, m: 60, s: 1, ms: 0.001 }
  let total = 0
  for (const [, n, u] of String(text || '').matchAll(/([\d.]+)(ms|[dhms])/g)) total += Number(n) * unit[u]
  return total
}

export const count = (value) => (Number.isFinite(Number(value)) && value !== null && value !== '' ? Math.max(0, Math.round(Number(value))) : null)

export async function recordUsage(db, { status, headers, usage, model }, now = Date.now()) {
  if (!db) return
  const at = Math.floor(now / 1000)
  const ok = status >= 200 && status < 300
  const total = count(usage?.total_tokens) ?? 0
  const cached = count(usage?.prompt_tokens_details?.cached_tokens) ?? 0
  const statements = [
    db.prepare(
      `INSERT INTO usage_slots (slot, questions, tokens_in, tokens_out, tokens_counted, refused, failed)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (slot) DO UPDATE SET
         questions = questions + excluded.questions,
         tokens_in = tokens_in + excluded.tokens_in,
         tokens_out = tokens_out + excluded.tokens_out,
         tokens_counted = tokens_counted + excluded.tokens_counted,
         refused = refused + excluded.refused,
         failed = failed + excluded.failed`,
    ).bind(
      at - (at % SLOT),
      ok ? 1 : 0,
      count(usage?.prompt_tokens) ?? 0,
      count(usage?.completion_tokens) ?? 0,
      Math.max(0, total - cached),
      status === 429 ? 1 : 0,
      !ok && status !== 429 ? 1 : 0,
    ),
  ]
  const limit = count(headers?.get('x-ratelimit-limit-requests'))
  const left = count(headers?.get('x-ratelimit-remaining-requests'))
  if (limit !== null && left !== null) {
    statements.push(
      db.prepare(
        `INSERT INTO groq_limits (id, at, model, requests_limit, requests_left, requests_reset, tokens_limit, tokens_left)
         VALUES (1, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET
           at = excluded.at, model = excluded.model,
           requests_limit = excluded.requests_limit, requests_left = excluded.requests_left,
           requests_reset = excluded.requests_reset,
           tokens_limit = excluded.tokens_limit, tokens_left = excluded.tokens_left
         WHERE excluded.at >= groq_limits.at`,
      ).bind(
        at, String(model || ''), limit, left, seconds(headers.get('x-ratelimit-reset-requests')),
        count(headers.get('x-ratelimit-limit-tokens')), count(headers.get('x-ratelimit-remaining-tokens')),
      ),
    )
  }
  await db.batch(statements)
}

// Whisper has its own daily limit. Only what Groq says is left is kept.
export async function recordVoice(db, headers, now = Date.now()) {
  const limit = count(headers?.get('x-ratelimit-limit-requests'))
  const left = count(headers?.get('x-ratelimit-remaining-requests'))
  if (!db || !limit || left === null) return
  await db.batch([db.prepare(
    `INSERT INTO voice_limits (id, at, requests_limit, requests_left) VALUES (1, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET at = excluded.at, requests_limit = excluded.requests_limit, requests_left = excluded.requests_left
     WHERE excluded.at >= voice_limits.at`,
  ).bind(Math.floor(now / 1000), limit, left)])
}

const SUMS = `COALESCE(SUM(questions), 0) AS questions, COALESCE(SUM(tokens_in), 0) AS tokensIn,
    COALESCE(SUM(tokens_out), 0) AS tokensOut, COALESCE(SUM(tokens_counted), 0) AS tokens,
    COALESCE(SUM(refused), 0) AS refused, COALESCE(SUM(failed), 0) AS failed`

const leftQueries = (db, at) => [
  db.prepare(`SELECT ${SUMS} FROM usage_slots WHERE slot > ?`).bind(at - DAY),
  db.prepare('SELECT * FROM groq_limits WHERE id = 1'),
]

function workOutLeft(day, limits, tokensPerDay, at) {
  // Groq gives requests back one at a time, evenly over the day: its reset time is always
  // (requests used) x (a day / the limit).
  const refill = limits && limits.requests_limit ? DAY / limits.requests_limit : null
  const requestsLeft = limits && Math.min(limits.requests_limit, limits.requests_left + Math.floor((at - limits.at) / refill))
  const nextIn = refill && requestsLeft < limits.requests_limit ? Math.ceil(refill - ((at - limits.at) % refill)) : null
  const tokensLeft = Math.max(0, tokensPerDay - day.tokens)
  const perQuestion = day.questions ? Math.round(day.tokens / day.questions) : null
  const questionsLeft = perQuestion ? Math.min(Math.floor(tokensLeft / perQuestion), requestsLeft ?? Infinity) : null
  return { refill, requestsLeft, nextIn, tokensLeft, perQuestion, questionsLeft }
}

export const tokensPerDay = (env) => count(env.GROQ_TOKENS_PER_DAY) || 200000

// What visitors may see: how many questions the whole site has left.
export async function readLeft(env, now = Date.now()) {
  const at = Math.floor(now / 1000)
  const [day, limits] = (await env.USAGE_DB.batch(leftQueries(env.USAGE_DB, at))).map((r) => r.results[0])
  if (!limits) return { limit: null, left: null, nextIn: null, refill: null, byLength: null }
  const perDay = tokensPerDay(env)
  const u = workOutLeft(day, limits, perDay, at)
  // Every answer is one request, but a longer one uses more tokens, so fewer of them fit in a day.
  const byLength = Object.fromEntries(Object.entries(LENGTHS).map(([name, { tokens }]) => [name, {
    left: Math.min(u.requestsLeft, Math.floor(u.tokensLeft / tokens)),
    limit: Math.min(limits.requests_limit, Math.floor(perDay / tokens)),
  }]))
  return { limit: limits.requests_limit, left: u.questionsLeft ?? u.requestsLeft, nextIn: u.nextIn, refill: Math.round(u.refill), byLength }
}

export async function readUsage(db, tokensPerDay, now = Date.now()) {
  const at = Math.floor(now / 1000)
  const today = Math.floor((at + IST) / DAY)
  const thisHour = Math.floor((at + IST) / HOUR)
  const [last24, limitRow, perDay, perHour, first, voiceRow, speechRow] = (await db.batch([
    ...leftQueries(db, at),
    db.prepare(`SELECT (slot + ${IST}) / ${DAY} AS day, ${SUMS} FROM usage_slots WHERE slot >= ? GROUP BY day`)
      .bind((today - DAYS_SHOWN + 1) * DAY - IST),
    db.prepare(`SELECT (slot + ${IST}) / ${HOUR} AS hour, SUM(questions) AS questions FROM usage_slots WHERE slot >= ? GROUP BY hour`)
      .bind((thisHour - HOURS_SHOWN + 1) * HOUR - IST),
    db.prepare('SELECT MIN(slot) AS slot FROM usage_slots'),
    db.prepare('SELECT * FROM voice_limits WHERE id = 1'),
    db.prepare('SELECT chars FROM speech_days WHERE day = ?').bind(Math.floor(at / DAY)),
  ])).map((r) => r.results)

  const day = last24[0]
  const limits = limitRow[0] || null
  const voice = voiceRow[0]
  const byDay = new Map(perDay.map((d) => [d.day, d]))
  const byHour = new Map(perHour.map((h) => [h.hour, h.questions]))
  return {
    at,
    day,
    limits,
    tokensPerDay,
    ...workOutLeft(day, limits, tokensPerDay, at),
    since: first[0]?.slot ?? null,
    speechChars: speechRow[0]?.chars ?? 0,
    voice: voice ? { limit: voice.requests_limit, left: Math.min(voice.requests_limit, voice.requests_left + Math.floor((at - voice.at) / (DAY / voice.requests_limit))) } : null,
    hours: Array.from({ length: HOURS_SHOWN }, (_, i) => {
      const hour = thisHour - HOURS_SHOWN + 1 + i
      return { hour, questions: byHour.get(hour) || 0 }
    }),
    days: Array.from({ length: DAYS_SHOWN }, (_, i) => {
      const n = today - DAYS_SHOWN + 1 + i
      return { day: n, ...(byDay.get(n) || { questions: 0, tokensIn: 0, tokensOut: 0, tokens: 0, refused: 0, failed: 0 }) }
    }),
  }
}
