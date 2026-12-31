import { onRequestPost as chatPost } from '../functions/api/chat.js'
import { onRequestGet as healthGet } from '../functions/api/health.js'

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  'Permissions-Policy': 'microphone=(self)',
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)

    if (url.pathname === '/api/health' && request.method === 'GET') {
      return healthGet({ request, env })
    }
    if (url.pathname === '/api/chat' && request.method === 'POST') {
      return chatPost({ request, env })
    }
    if (url.pathname.startsWith('/api/')) {
      return new Response(JSON.stringify({ detail: 'Not found.' }), {
        status: 404,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'X-Content-Type-Options': 'nosniff',
        },
      })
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
