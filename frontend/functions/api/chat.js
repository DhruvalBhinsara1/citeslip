// Stateless Cloudflare Pages Function for CiteSlip.
// ZERO files, documents, or transcripts are ever stored on the server.
// Only the matched excerpts + current question are forwarded to Groq over HTTPS.
import { buildMessages, cannedReply, cleanExcerpts, cleanLength, decodeAnswer, FALLBACK, LENGTHS, sanitizeText } from '../../shared/answer.js'

const MAX_BODY_BYTES = 65536

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    },
  })
}

// onGroq hears about each call: status, limits and token counts only.
export async function onRequestPost({ request, env, onGroq }) {
  const contentLength = Number(request.headers.get('Content-Length') || 0)
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return jsonResponse({ detail: 'Request payload is too large (max 64 KB).' }, 413)
  }

  let body
  try {
    const raw = await request.text()
    if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) {
      return jsonResponse({ detail: 'Request payload is too large (max 64 KB).' }, 413)
    }
    body = JSON.parse(raw)
  } catch {
    return jsonResponse({ detail: 'Invalid JSON request body.' }, 400)
  }

  const question = sanitizeText(body?.question).trim()
  if (!question || question.length > 2000) {
    return jsonResponse({ detail: 'Enter a question of 1–2000 characters.' }, 422)
  }

  const canned = cannedReply(question)
  if (canned) return jsonResponse(canned)

  const length = cleanLength(new URL(request.url).searchParams.get('length'))
  const excerpts = cleanExcerpts(body?.excerpts, length)
  if (!excerpts.length) {
    return jsonResponse({ answer: FALLBACK, sources: [] })
  }

  const apiKey = env.GROQ_API_KEY
  if (!apiKey) {
    return jsonResponse({ detail: 'GROQ_API_KEY is not configured on this deployment.' }, 503)
  }

  const model = env.GROQ_MODEL || 'openai/gpt-oss-20b'
  const groqBody = {
    model,
    temperature: 0.1,
    max_tokens: LENGTHS[length].maxTokens,
    response_format: { type: 'json_object' },
    messages: buildMessages(question, excerpts, body?.recent_conversation, length),
  }
  if (model.startsWith('openai/gpt-oss-')) {
    groqBody.reasoning_effort = 'low'
  }

  const report = (status, headers, usage) => onGroq?.({ status, headers, usage, model })

  let groqRes
  try {
    groqRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(groqBody),
    })
  } catch {
    report(0)
    return jsonResponse({ detail: 'Could not reach Groq right now. Try again in a moment.' }, 502)
  }

  if (!groqRes.ok) report(groqRes.status, groqRes.headers)
  if (groqRes.status === 429) {
    const rawRetry = Number(groqRes.headers.get('Retry-After'))
    const retryAfter = Number.isFinite(rawRetry) && rawRetry > 0 ? Math.min(300, Math.ceil(rawRetry)) : 0
    const detail = retryAfter
      ? `Groq's chat rate limit was reached. Try again in ${retryAfter} second${retryAfter === 1 ? '' : 's'}.`
      : "Groq's chat rate limit was reached. Try again in a moment."
    return jsonResponse({ detail }, 429, retryAfter ? { 'Retry-After': String(retryAfter) } : {})
  }
  if (groqRes.status === 401 || groqRes.status === 403) {
    return jsonResponse({ detail: 'Groq rejected the API key. Check your key and try again.' }, 503)
  }
  if (!groqRes.ok) {
    return jsonResponse({ detail: 'Groq could not answer. Check the model setting and try again.' }, 502)
  }

  const data = await groqRes.json()
  report(groqRes.status, groqRes.headers, data?.usage)
  const content = data?.choices?.[0]?.message?.content || ''
  return jsonResponse(decodeAnswer(content, excerpts))
}
