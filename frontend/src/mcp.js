// A small MCP client for remote (HTTP) servers. It talks to the server directly when the server
// allows web pages, and through CiteSlip's relay when it doesn't.
import { MCP_VERSION, readReply } from '../shared/rpc.js'

const MAX_TOOLS = 40
const MAX_RESULT = 6000

const explain = (status) => status === 401 || status === 403
  ? 'This server needs you to sign in. Add its access token as an Authorization header.'
  : status === 404 || status === 405 ? 'There’s no MCP server at that address. Check the link; it often ends in /mcp.'
    : `The server answered with an error (${status}).`

export function createMcpClient(server, { fetcher = (...a) => fetch(...a), relay = '/api/mcp' } = {}) {
  let direct = null // worked out on the first message, so a tool is never run twice
  let session = null
  let version = null
  let nextId = 1

  async function sendDirect(message, signal) {
    const response = await fetcher(server.url, {
      method: 'POST',
      headers: {
        ...server.headers,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...(session ? { 'Mcp-Session-Id': session } : {}),
        ...(version ? { 'MCP-Protocol-Version': version } : {}),
      },
      body: JSON.stringify(message),
      credentials: 'omit',
      redirect: 'error',
      signal,
    })
    session = response.headers.get('Mcp-Session-Id') || session
    if (!response.ok) throw Object.assign(new Error(explain(response.status)), { status: response.status })
    return message.id === undefined ? null : readReply(response, message.id)
  }

  async function sendRelayed(message, signal) {
    const response = await fetcher(relay, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: server.url, headers: server.headers, session, version, message }),
      signal,
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(data.detail || 'Could not reach that MCP server.')
    session = data.session || session
    if (data.status >= 300 || data.status < 200) throw Object.assign(new Error(explain(data.status)), { status: data.status })
    return data.message ?? null
  }

  async function call(method, params, signal, notify = false) {
    const message = { jsonrpc: '2.0', ...(notify ? {} : { id: nextId++ }), method, ...(params ? { params } : {}) }
    const reply = await (direct ? sendDirect : sendRelayed)(message, signal)
    if (reply?.error) throw new Error(String(reply.error.message || 'The server reported an error.').slice(0, 300))
    return reply?.result
  }

  async function connect(signal) {
    const params = { protocolVersion: MCP_VERSION, capabilities: {}, clientInfo: { name: 'CiteSlip', version: '1.0.0' } }
    let result
    try {
      direct = true
      result = await call('initialize', params, signal)
    } catch (error) {
      // A browser reports a refused cross-site call as a TypeError, with no more detail.
      if (!(error instanceof TypeError) || !server.url.startsWith('https:')) {
        throw error instanceof TypeError ? new Error('Could not reach that server. Check that it’s running and allows web pages.') : error
      }
      direct = false
      result = await call('initialize', params, signal)
    }
    version = result?.protocolVersion || MCP_VERSION
    await call('notifications/initialized', undefined, signal, true)
    return { direct }
  }

  async function listTools(signal) {
    const tools = []
    let cursor
    for (let page = 0; page < 5 && tools.length < MAX_TOOLS; page += 1) {
      const result = await call('tools/list', cursor ? { cursor } : {}, signal)
      for (const tool of Array.isArray(result?.tools) ? result.tools : []) {
        if (typeof tool?.name === 'string' && tools.length < MAX_TOOLS) tools.push(tool)
      }
      cursor = result?.nextCursor
      if (!cursor) break
    }
    return tools
  }

  async function callTool(name, args, signal) {
    const result = await call('tools/call', { name, arguments: args }, signal)
    const text = (Array.isArray(result?.content) ? result.content : [])
      .map((c) => (c?.type === 'text' ? c.text : c?.type === 'resource' ? c.resource?.text : '')).filter(Boolean).join('\n')
      || (result?.structuredContent ? JSON.stringify(result.structuredContent) : '')
    return { text: (text || 'The tool returned nothing.').slice(0, MAX_RESULT), failed: result?.isError === true }
  }

  return { connect, listTools, callTool, isDirect: () => direct }
}
