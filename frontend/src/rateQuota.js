const STORAGE_KEY = 'citeslip:chat-quota-v1'

const DEFAULT_MINUTE_LIMIT = import.meta.env.VITE_STORAGE_MODE === 'browser' ? 15 : 20
const DEFAULT_MINUTE_WINDOW = 60
const DEFAULT_BURST_LIMIT = import.meta.env.VITE_STORAGE_MODE === 'browser' ? 5 : 6
const DEFAULT_BURST_WINDOW = 10

function readState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return emptyState()
    const parsed = JSON.parse(raw)
    return {
      hits: Array.isArray(parsed.hits) ? parsed.hits.filter((hit) => Number.isFinite(hit?.at) && Number.isFinite(hit?.cost)) : [],
      limit: Number.isFinite(parsed.limit) && parsed.limit > 0 ? parsed.limit : DEFAULT_MINUTE_LIMIT,
      windowSec: Number.isFinite(parsed.windowSec) && parsed.windowSec > 0 ? parsed.windowSec : DEFAULT_MINUTE_WINDOW,
      burstLimit: Number.isFinite(parsed.burstLimit) && parsed.burstLimit > 0 ? parsed.burstLimit : DEFAULT_BURST_LIMIT,
      burstWindowSec: Number.isFinite(parsed.burstWindowSec) && parsed.burstWindowSec > 0
        ? parsed.burstWindowSec
        : DEFAULT_BURST_WINDOW,
      serverRemaining: Number.isFinite(parsed.serverRemaining) ? parsed.serverRemaining : null,
      serverResetAt: Number.isFinite(parsed.serverResetAt) ? parsed.serverResetAt : 0,
      blockedUntil: Number.isFinite(parsed.blockedUntil) ? parsed.blockedUntil : 0,
    }
  } catch {
    return emptyState()
  }
}

function emptyState() {
  return {
    hits: [],
    limit: DEFAULT_MINUTE_LIMIT,
    windowSec: DEFAULT_MINUTE_WINDOW,
    burstLimit: DEFAULT_BURST_LIMIT,
    burstWindowSec: DEFAULT_BURST_WINDOW,
    serverRemaining: null,
    serverResetAt: 0,
    blockedUntil: 0,
  }
}

function writeState(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {
    // ignore storage errors
  }
}

function prune(state, now = Date.now()) {
  const maxWindowMs = Math.max(state.windowSec, state.burstWindowSec) * 1000
  const cutoff = now - maxWindowMs
  state.hits = state.hits.filter((hit) => hit.at > cutoff)
  if (state.serverResetAt && state.serverResetAt <= now) {
    state.serverRemaining = null
    state.serverResetAt = 0
  }
  if (state.blockedUntil && state.blockedUntil <= now) {
    state.blockedUntil = 0
  }
  return state
}

export function getQuotaSnapshot(now = Date.now()) {
  const state = prune(readState(), now)
  const minuteCutoff = now - state.windowSec * 1000
  const burstCutoff = now - state.burstWindowSec * 1000

  const minuteHits = state.hits.filter((hit) => hit.at > minuteCutoff)
  const burstHits = state.hits.filter((hit) => hit.at > burstCutoff)

  let remaining = Math.max(0, state.limit - minuteHits.reduce((sum, hit) => sum + hit.cost, 0))
  let resetIn = minuteHits.length
    ? Math.max(1, Math.ceil((minuteHits[0].at + state.windowSec * 1000 - now) / 1000))
    : 0

  if (state.serverRemaining !== null && state.serverResetAt > now) {
    remaining = Math.min(remaining, Math.max(0, state.serverRemaining))
    resetIn = Math.max(resetIn, Math.ceil((state.serverResetAt - now) / 1000))
  }

  const burstRemaining = Math.max(0, state.burstLimit - burstHits.length)
  const burstResetIn = burstHits.length
    ? Math.max(1, Math.ceil((burstHits[0].at + state.burstWindowSec * 1000 - now) / 1000))
    : 0

  const blockedIn = state.blockedUntil > now ? Math.ceil((state.blockedUntil - now) / 1000) : 0
  const used = Math.max(0, state.limit - remaining)

  return {
    limit: state.limit,
    remaining,
    used,
    windowSec: state.windowSec,
    resetIn,
    burstLimit: state.burstLimit,
    burstRemaining,
    burstWindowSec: state.burstWindowSec,
    burstResetIn,
    blockedIn,
    isActive: minuteHits.length > 0 || burstHits.length > 0 || state.serverRemaining !== null || blockedIn > 0,
  }
}

// A longer answer costs more of the minute, just as the server counts it.
export function recordChatAttempt(cost = 1) {
  const now = Date.now()
  const state = prune(readState(), now)
  state.hits.push({ at: now, cost })
  if (state.serverRemaining !== null) {
    state.serverRemaining = Math.max(0, state.serverRemaining - cost)
  }
  writeState(state)
  return getQuotaSnapshot(now)
}

export function syncQuotaFromHeaders(headers, status = 200) {
  const now = Date.now()
  const state = prune(readState(), now)

  const limitHeader = Number(headers?.get?.('X-RateLimit-Limit'))
  const winHeader = Number(headers?.get?.('X-RateLimit-Window'))
  const burstHeader = Number(headers?.get?.('X-RateLimit-Burst-Limit'))
  const burstWinHeader = Number(headers?.get?.('X-RateLimit-Burst-Window'))
  const remainingHeader = headers?.get?.('X-RateLimit-Remaining')
  const resetHeader = Number(headers?.get?.('X-RateLimit-Reset'))
  const retryAfter = Number(headers?.get?.('Retry-After'))
  const scope = headers?.get?.('X-RateLimit-Scope') || ''

  if (Number.isFinite(limitHeader) && limitHeader > 0) state.limit = Math.round(limitHeader)
  if (Number.isFinite(winHeader) && winHeader > 0) state.windowSec = Math.round(winHeader)
  if (Number.isFinite(burstHeader) && burstHeader > 0) state.burstLimit = Math.round(burstHeader)
  if (Number.isFinite(burstWinHeader) && burstWinHeader > 0) state.burstWindowSec = Math.round(burstWinHeader)

  if (remainingHeader !== null && remainingHeader !== undefined && remainingHeader !== '') {
    const parsedRem = Number(remainingHeader)
    if (Number.isFinite(parsedRem) && parsedRem >= 0) {
      state.serverRemaining = Math.round(parsedRem)
      if (Number.isFinite(resetHeader) && resetHeader > 0) {
        state.serverResetAt = resetHeader > 1e9 ? resetHeader * 1000 : now + resetHeader * 1000
      } else {
        state.serverResetAt = now + state.windowSec * 1000
      }
    }
  }

  if (status === 429) {
    const waitSec = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(300, Math.ceil(retryAfter)) : 10
    state.blockedUntil = Math.max(state.blockedUntil, now + waitSec * 1000)
    if (scope === 'minute') {
      state.serverRemaining = 0
      state.serverResetAt = now + waitSec * 1000
    }
  }

  writeState(state)
  return getQuotaSnapshot(now)
}
