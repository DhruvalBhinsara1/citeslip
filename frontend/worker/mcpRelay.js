// Most MCP servers refuse calls from web pages. This passes one MCP message to the server a visitor
// added, and returns only its MCP reply. Nothing is stored or logged.
import { MCP_METHODS, readReply } from '../shared/rpc.js'

const MAX_BODY = 65536
const BLOCKED_HEADERS = /^(host|cookie|origin|referer|content-|accept|connection|upgrade|te$|trailer|transfer-|proxy-|x-forwarded|x-real-ip|forwarded|cf-|mcp-)/i

const reply = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
})

export function allowedTarget(text, ownHost) {
  let url
  try {
    url = new URL(text)
  } catch {
    return null
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  const isAddress = /^[\d.]+$/.test(host) || host.startsWith('[')
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return null
  if (isAddress || !host.includes('.') || /\.(local|localhost|internal|lan|home|arpa)$/.test(host) || host === ownHost) return null
  return url
}

export async function relayMcp(request, ownUrl, timeout = 25000) {
  let body
  try {
    const raw = await request.text()
    if (new TextEncoder().encode(raw).byteLength > MAX_BODY) return reply({ detail: 'That tool request is too large.' }, 413)
    body = JSON.parse(raw)
  } catch {
    return reply({ detail: 'Invalid JSON request body.' }, 400)
  }
  const target = allowedTarget(body?.url, ownUrl.hostname)
  if (!target) return reply({ detail: 'Use a public https:// address for the MCP server.' }, 422)
  const message = body.message
  if (!message || message.jsonrpc !== '2.0' || !MCP_METHODS.has(message.method)) {
    return reply({ detail: 'That MCP message is not supported.' }, 422)
  }

  const headers = new Headers({ 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' })
  try {
    for (const [name, value] of Object.entries(body.headers || {}).slice(0, 20)) {
      if (!BLOCKED_HEADERS.test(name)) headers.set(name, String(value).slice(0, 4096))
    }
    if (body.session) headers.set('Mcp-Session-Id', String(body.session).slice(0, 512))
    if (body.version) headers.set('MCP-Protocol-Version', String(body.version).slice(0, 20))
  } catch {
    return reply({ detail: 'One of the server’s headers isn’t valid.' }, 422)
  }

  try {
    const response = await fetch(target, {
      method: 'POST', headers, body: JSON.stringify(message), redirect: 'manual', signal: AbortSignal.timeout(timeout),
    })
    const session = response.headers.get('Mcp-Session-Id')
    if (!response.ok) {
      response.body?.cancel().catch(() => {})
      return reply({ status: response.status, session })
    }
    if (message.id === undefined) {
      response.body?.cancel().catch(() => {})
      return reply({ status: response.status, session })
    }
    return reply({ status: response.status, session, message: await readReply(response, message.id) })
  } catch (error) {
    return reply({ detail: error?.name === 'TimeoutError' ? 'The MCP server took too long to answer.' : 'Could not reach that MCP server.' }, 502)
  }
}
