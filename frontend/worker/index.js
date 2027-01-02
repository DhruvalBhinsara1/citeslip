import { onRequestPost as chatPost } from '../functions/api/chat.js'
import { cleanLength, LENGTHS } from '../shared/answer.js'
import { onRequestGet as healthGet } from '../functions/api/health.js'
import { adminRoute } from './admin.js'
import { relayMcp } from './mcpRelay.js'
import { speak } from './speak.js'
import { transcribe } from './transcribe.js'
import { readLeft, recordUsage, recordVoice } from './usage.js'

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  'Permissions-Policy': 'microphone=(self)',
}

const API_JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
}

const MAX_CHAT_BODY_BYTES = 65536
const FALLBACK_MAX_KEYS = 512
const fallbackBuckets = new Map()

function getClientIp(request) {
  const cfIp = request.headers.get('CF-Connecting-IP')
  if (cfIp) return cfIp.trim().slice(0, 64)
  const xff = request.headers.get('X-Forwarded-For')
  if (xff) return xff.split(',')[0].trim().slice(0, 64) || 'unknown'
  return 'unknown'
}

function checkFallbackWindow(key, limit, periodSeconds) {
  const now = Date.now()
  const cutoff = now - periodSeconds * 1000
  let hits = fallbackBuckets.get(key)
  if (!hits) {
    if (fallbackBuckets.size >= FALLBACK_MAX_KEYS) {
      for (const [k, list] of fallbackBuckets) {
        if (!list.length || list[list.length - 1] <= cutoff) fallbackBuckets.delete(k)
      }
      if (fallbackBuckets.size >= FALLBACK_MAX_KEYS) {
        fallbackBuckets.delete(fallbackBuckets.keys().next().value)
      }
    }
    hits = []
    fallbackBuckets.set(key, hits)
  }
  while (hits.length && hits[0] <= cutoff) hits.shift()
  if (hits.length >= limit) {
    return { success: false, retryAfter: Math.max(1, Math.ceil((hits[0] + periodSeconds * 1000 - now) / 1000)) }
  }
  hits.push(now)
  return { success: true, retryAfter: 0 }
}

async function enforceLimit(limiter, key, fallbackLimit, periodSeconds) {
  if (limiter && typeof limiter.limit === 'function') {
    const { success } = await limiter.limit({ key })
    return { success, retryAfter: periodSeconds, remaining: null, resetIn: periodSeconds }
  }
  const now = Date.now()
  const res = checkFallbackWindow(key, fallbackLimit, periodSeconds)
  const hits = fallbackBuckets.get(key) || []
  const remaining = Math.max(0, fallbackLimit - hits.length)
  const resetIn = hits.length
    ? Math.max(1, Math.ceil((hits[0] + periodSeconds * 1000 - now) / 1000))
    : periodSeconds
  return { ...res, remaining, resetIn }
}

const CHAT_POLICY_HEADERS = {
  'X-RateLimit-Limit': '15',
  'X-RateLimit-Window': '60',
  'X-RateLimit-Burst-Limit': '5',
  'X-RateLimit-Burst-Window': '10',
}

function withHeaders(response, extraHeaders) {
  const headers = new Headers(response.headers)
  for (const [k, v] of Object.entries(extraHeaders)) {
    if (v !== null && v !== undefined && v !== '') headers.set(k, String(v))
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

function rateLimited(detail, retryAfter, scope, extra = {}) {
  return new Response(JSON.stringify({ detail }), {
    status: 429,
    headers: {
      ...API_JSON_HEADERS,
      'Retry-After': String(Math.max(1, Math.ceil(retryAfter))),
      'X-RateLimit-Scope': scope,
      ...extra,
    },
  })
}

function isForeignOrigin(request, url) {
  const origin = request.headers.get('Origin')
  if (!origin) return false
  try {
    return new URL(origin).origin !== url.origin
  } catch {
    return true
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url)

    if (url.pathname.startsWith('/api/')) {
      const ip = getClientIp(request)

      if (url.pathname === '/api/health' && request.method === 'GET') {
        const readCheck = await enforceLimit(env.API_READ_LIMITER, `read:${ip}`, 30, 60)
        if (!readCheck.success) {
          return rateLimited(
            `Too many requests. Try again in ${readCheck.retryAfter} seconds.`,
            readCheck.retryAfter,
            'read',
          )
        }
        return healthGet({ request, env })
      }

      if (url.pathname === '/api/chat' && request.method === 'POST') {
        if (isForeignOrigin(request, url)) {
          return new Response(JSON.stringify({ detail: 'Cross-origin requests are not allowed.' }), {
            status: 403,
            headers: API_JSON_HEADERS,
          })
        }

        const contentLength = Number(request.headers.get('Content-Length') || 0)
        if (Number.isFinite(contentLength) && contentLength > MAX_CHAT_BODY_BYTES) {
          return new Response(JSON.stringify({ detail: 'Request payload is too large (max 64 KB).' }), {
            status: 413,
            headers: API_JSON_HEADERS,
          })
        }

        const burst = await enforceLimit(env.CHAT_BURST_LIMITER, `chat-burst:${ip}`, 5, 10)
        if (!burst.success) {
          return rateLimited(
            `You're sending questions a bit fast. Try again in ${burst.retryAfter} seconds.`,
            burst.retryAfter,
            'burst',
            CHAT_POLICY_HEADERS,
          )
        }

        // A longer answer takes more of the visitor's minute. The address is the only place the length
        // is given, so what is charged is always what is answered.
        const { cost } = LENGTHS[cleanLength(url.searchParams.get('length'))]
        let minute
        for (let used = 0; used < cost; used += 1) {
          minute = await enforceLimit(env.CHAT_MINUTE_LIMITER, `chat-min:${ip}`, 15, 60)
          if (!minute.success) break
        }
        if (!minute.success) {
          return rateLimited(
            `You've used this minute's limit${cost > 1 ? '. Shorter answers use less of it' : ''}. Try again in ${minute.retryAfter} seconds.`,
            minute.retryAfter,
            'minute',
            { ...CHAT_POLICY_HEADERS, 'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset': String(minute.retryAfter) },
          )
        }

        const global = await enforceLimit(env.CHAT_GLOBAL_LIMITER, 'chat-global', 60, 60)
        if (!global.success) {
          return rateLimited(
            `CiteSlip is busy right now. Try again in ${global.retryAfter} seconds.`,
            global.retryAfter,
            'global',
            CHAT_POLICY_HEADERS,
          )
        }

        const onGroq = (call) => ctx.waitUntil(
          recordUsage(env.USAGE_DB, call).catch((error) => console.error('usage not recorded', error)),
        )
        const chatRes = await chatPost({ request, env, onGroq })
        return withHeaders(chatRes, {
          ...CHAT_POLICY_HEADERS,
          ...(minute.remaining !== null ? {
            'X-RateLimit-Remaining': String(minute.remaining),
            'X-RateLimit-Reset': String(minute.resetIn),
          } : {}),
        })
      }

      if ((url.pathname === '/api/transcribe' || url.pathname === '/api/speak') && request.method === 'POST') {
        const speaking = url.pathname === '/api/speak'
        if (!request.headers.get('Origin') || isForeignOrigin(request, url)) {
          return new Response(JSON.stringify({ detail: 'Cross-origin requests are not allowed.' }), { status: 403, headers: API_JSON_HEADERS })
        }
        const check = await enforceLimit(env.VOICE_LIMITER, `${speaking ? 'speak' : 'voice'}:${ip}`, 6, 60)
        if (!check.success) {
          return rateLimited('That’s a lot of voice questions. Wait a minute, or type this one.', check.retryAfter, 'voice')
        }
        if (speaking) return speak(request, env)
        return transcribe(request, env, (headers) => ctx.waitUntil(
          recordVoice(env.USAGE_DB, headers).catch((error) => console.error('voice limit not recorded', error)),
        ))
      }

      if (url.pathname === '/api/mcp' && request.method === 'POST') {
        const check = await enforceLimit(env.MCP_LIMITER, `mcp:${ip}`, 40, 60)
        if (!check.success) {
          return rateLimited('Too many tool requests. Try again in a minute.', check.retryAfter, 'mcp')
        }
        // Only CiteSlip's own pages may use the relay.
        if (!request.headers.get('Origin') || isForeignOrigin(request, url)) {
          return new Response(JSON.stringify({ detail: 'Cross-origin requests are not allowed.' }), { status: 403, headers: API_JSON_HEADERS })
        }
        return relayMcp(request, url)
      }

      const apiCheck = await enforceLimit(env.API_READ_LIMITER, `api:${ip}`, 30, 60)
      if (!apiCheck.success) {
        return rateLimited(
          `Too many requests. Try again in ${apiCheck.retryAfter} seconds.`,
          apiCheck.retryAfter,
          'api',
        )
      }

      if (url.pathname === '/api/limits' && request.method === 'GET' && env.USAGE_DB) {
        try {
          return new Response(JSON.stringify(await readLeft(env)), { headers: API_JSON_HEADERS })
        } catch (error) {
          console.error('limits not read', error)
          return new Response(JSON.stringify({ detail: 'Limits are not available.' }), { status: 503, headers: API_JSON_HEADERS })
        }
      }

      return new Response(JSON.stringify({ detail: 'Not found.' }), {
        status: 404,
        headers: API_JSON_HEADERS,
      })
    }

    if (/^\/admin(?:\/|$)/.test(url.pathname)) {
      const ip = getClientIp(request)
      const signingIn = request.method === 'POST' && url.pathname === '/admin/login'
      const check = signingIn
        ? await enforceLimit(env.LOGIN_LIMITER, `login:${ip}`, 5, 60)
        : await enforceLimit(env.API_READ_LIMITER, `admin:${ip}`, 30, 60)
      return adminRoute(request, env, url, { limited: !check.success, foreign: isForeignOrigin(request, url) })
    }

    const res = await env.ASSETS.fetch(request)
    const headers = new Headers(res.headers)
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
      if (!headers.has(k)) headers.set(k, v)
    }
    return new Response(res.body, {
      status: res.status,
      statusText: res.statusText,
      headers,
    })
  },
}
