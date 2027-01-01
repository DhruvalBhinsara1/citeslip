// Reading one JSON-RPC reply from an MCP server, which may answer as JSON or as an event stream.
export const MCP_VERSION = '2025-06-18'
export const MCP_METHODS = new Set(['initialize', 'notifications/initialized', 'tools/list', 'tools/call'])

const isReply = (message, id) => message && typeof message === 'object' && message.jsonrpc === '2.0' && message.id === id

export async function readReply(response, id, maxBytes = 262144) {
  const stream = (response.headers.get('Content-Type') || '').includes('text/event-stream')
  const reader = response.body?.getReader()
  if (!reader) throw new Error('The server sent an empty reply.')
  const decoder = new TextDecoder()
  let text = ''
  let size = 0
  const find = (final) => {
    if (!stream) return final ? parse(text, id) : null
    const events = text.split(/\r?\n\r?\n/)
    text = final ? '' : events.pop()
    for (const event of events) {
      const data = event.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n')
      const found = data && parse(data, id)
      if (found) return found
    }
    return null
  }
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (value) {
        size += value.byteLength
        if (size > maxBytes) throw new Error('The server’s reply was too large.')
        text += decoder.decode(value, { stream: true })
      }
      const found = find(done)
      if (found) return found
      if (done) throw new Error('The server didn’t send a valid MCP reply.')
    }
  } finally {
    reader.cancel().catch(() => {})
  }
}

function parse(text, id) {
  try {
    const value = JSON.parse(text)
    return (Array.isArray(value) ? value : [value]).find((m) => isReply(m, id)) || null
  } catch {
    return null
  }
}
