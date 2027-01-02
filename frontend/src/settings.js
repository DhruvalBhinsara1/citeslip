import { cleanLength, DEFAULT_LENGTH } from '../shared/answer.js'

export const SETTINGS_STORAGE_KEY = 'citeslip:settings'
export const MCP_STORAGE_KEY = 'citeslip:mcp-servers'
export const SIDEBAR_STORAGE_KEY = 'citeslip:sidebar-open'
export const SOURCES_STORAGE_KEY = 'citeslip:sources-open'
export const SETTINGS_TAB_STORAGE_KEY = 'citeslip:settings-tab'

const VALID_SETTINGS_TABS = new Set(['workspace', 'ai', 'mcp', 'study', 'data'])

export function readBoolPref(key, fallback) {
  try {
    const raw = localStorage.getItem(key)
    if (raw === 'true') return true
    if (raw === 'false') return false
  } catch {
    // ignore storage errors
  }
  return fallback
}

export function writeBoolPref(key, value) {
  try {
    localStorage.setItem(key, value ? 'true' : 'false')
  } catch {
    // ignore storage errors
  }
}

export function readSettingsTab() {
  try {
    const raw = localStorage.getItem(SETTINGS_TAB_STORAGE_KEY)
    if (VALID_SETTINGS_TABS.has(raw)) return raw
  } catch {
    // ignore storage errors
  }
  return 'workspace'
}

export function writeSettingsTab(tab) {
  if (!VALID_SETTINGS_TABS.has(tab)) return
  try {
    localStorage.setItem(SETTINGS_TAB_STORAGE_KEY, tab)
  } catch {
    // ignore storage errors
  }
}

export const DEFAULT_SETTINGS = {
  fontSize: 15,
  lineHeight: 1.7,
  fontFamily: 'sans',
  chatWidth: 760,
  sidebarWidth: 264,
  messageGap: 24,
  gridIntensity: 1,
  showMascot: true,
  enterToSend: true,
  autoScrollLong: true,
  showShortcuts: true,
  answerLength: DEFAULT_LENGTH,
  voice: 'mascot',
  deviceVoice: '',
}

const VOICES = new Set(['mascot', 'clear', 'device', 'off'])
const FONT_FAMILIES = new Set(['sans', 'serif', 'mono'])
const CHAT_WIDTHS = new Set([640, 760, 940, 1160])
const LINE_HEIGHTS = new Set([1.5, 1.7, 1.9])
const MESSAGE_GAPS = new Set([14, 24, 36])
const GRID_LEVELS = new Set([0, 0.5, 1])
const SENSITIVE_KEY_RE = /key|token|secret|password|auth|credential|bearer|cookie/i

function clamp(value, min, max, fallback) {
  const num = Number(value)
  if (!Number.isFinite(num)) return fallback
  return Math.min(max, Math.max(min, num))
}

function sanitizeSettings(raw) {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_SETTINGS }
  return {
    fontSize: Math.round(clamp(raw.fontSize, 13, 20, DEFAULT_SETTINGS.fontSize)),
    lineHeight: LINE_HEIGHTS.has(Number(raw.lineHeight)) ? Number(raw.lineHeight) : DEFAULT_SETTINGS.lineHeight,
    fontFamily: FONT_FAMILIES.has(raw.fontFamily) ? raw.fontFamily : DEFAULT_SETTINGS.fontFamily,
    chatWidth: CHAT_WIDTHS.has(Number(raw.chatWidth)) ? Number(raw.chatWidth) : DEFAULT_SETTINGS.chatWidth,
    sidebarWidth: Math.round(clamp(raw.sidebarWidth, 220, 340, DEFAULT_SETTINGS.sidebarWidth)),
    messageGap: MESSAGE_GAPS.has(Number(raw.messageGap)) ? Number(raw.messageGap) : DEFAULT_SETTINGS.messageGap,
    gridIntensity: GRID_LEVELS.has(Number(raw.gridIntensity)) ? Number(raw.gridIntensity) : DEFAULT_SETTINGS.gridIntensity,
    showMascot: typeof raw.showMascot === 'boolean' ? raw.showMascot : DEFAULT_SETTINGS.showMascot,
    enterToSend: typeof raw.enterToSend === 'boolean' ? raw.enterToSend : DEFAULT_SETTINGS.enterToSend,
    autoScrollLong: typeof raw.autoScrollLong === 'boolean' ? raw.autoScrollLong : DEFAULT_SETTINGS.autoScrollLong,
    showShortcuts: typeof raw.showShortcuts === 'boolean' ? raw.showShortcuts : DEFAULT_SETTINGS.showShortcuts,
    answerLength: cleanLength(raw.answerLength),
    voice: VOICES.has(raw.voice) ? raw.voice : DEFAULT_SETTINGS.voice,
    deviceVoice: typeof raw.deviceVoice === 'string' ? raw.deviceVoice.slice(0, 200) : '',
  }
}

export function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_SETTINGS }
    return sanitizeSettings(JSON.parse(raw))
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

export function saveSettings(settings) {
  const clean = sanitizeSettings(settings)
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(clean))
  } catch {
    // ignore storage errors
  }
  return clean
}

export function applySettings(settings) {
  const s = sanitizeSettings(settings)
  const root = document.documentElement.style
  root.setProperty('--chat-font-size', `${s.fontSize}px`)
  root.setProperty('--user-font-size', `${Math.max(13, s.fontSize)}px`)
  root.setProperty('--chat-line-height', String(s.lineHeight))
  root.setProperty('--chat-max-width', `${s.chatWidth}px`)
  root.setProperty('--rail-width', `${s.sidebarWidth}px`)
  root.setProperty('--message-gap', `${s.messageGap}px`)
  root.setProperty('--grid-opacity', String(s.gridIntensity))

  const answerMax = s.chatWidth >= 1160 ? '100%' : s.chatWidth >= 940 ? '86ch' : s.chatWidth <= 640 ? '60ch' : '68ch'
  root.setProperty('--answer-max-width', answerMax)

  const familyVar = s.fontFamily === 'serif'
    ? 'var(--font-reading-serif)'
    : s.fontFamily === 'mono'
      ? 'var(--font-mono)'
      : 'var(--font-ui)'
  root.setProperty('--chat-font-family', familyVar)
  root.setProperty('--shortcut-display', s.showShortcuts ? 'inline-flex' : 'none')
}

export function isSensitiveKey(key) {
  return SENSITIVE_KEY_RE.test(String(key || ''))
}

function normalizeRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const out = {}
  for (const [k, v] of Object.entries(value)) {
    const key = String(k).trim()
    if (!key) continue
    out[key] = typeof v === 'string' ? v : String(v ?? '')
  }
  return Object.keys(out).length ? out : undefined
}

function normalizeServerEntry(name, spec) {
  const cleanName = String(name || '').trim().slice(0, 64)
  if (!cleanName) return { error: 'Skipped a server with an empty name.' }
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
    return { error: `"${cleanName}" must be a JSON object.` }
  }

  const rawUrl = typeof spec.url === 'string' ? spec.url.trim() : typeof spec.serverUrl === 'string' ? spec.serverUrl.trim() : ''
  const rawCommand = typeof spec.command === 'string' ? spec.command.trim() : ''

  if (rawUrl) {
    let parsed
    try {
      parsed = new URL(rawUrl)
    } catch {
      return { error: `"${cleanName}" has an invalid URL.` }
    }
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      return { error: `"${cleanName}" URL must use http:// or https://.` }
    }
    const headers = normalizeRecord(spec.headers)
    return {
      server: {
        id: crypto.randomUUID(),
        name: cleanName,
        transport: 'http',
        url: parsed.toString(),
        ...(headers ? { headers } : {}),
        enabled: spec.disabled === true ? false : spec.enabled !== false,
      },
    }
  }

  if (rawCommand) {
    const args = Array.isArray(spec.args) ? spec.args.map((a) => String(a)).slice(0, 40) : []
    const env = normalizeRecord(spec.env)
    return {
      server: {
        id: crypto.randomUUID(),
        name: cleanName,
        transport: 'stdio',
        command: rawCommand,
        args,
        ...(env ? { env } : {}),
        enabled: spec.disabled === true ? false : spec.enabled !== false,
      },
    }
  }

  return { error: `"${cleanName}" needs either a "url" (HTTP/SSE) or a "command" (stdio).` }
}

export function countSensitiveKeys(server) {
  let count = 0
  for (const map of [server?.env, server?.headers]) {
    if (!map) continue
    for (const k of Object.keys(map)) {
      if (isSensitiveKey(k)) count += 1
    }
  }
  return count
}

export function parseMcpConfig(text) {
  const trimmed = String(text || '').trim()
  if (!trimmed) return { servers: [], errors: ['Paste a JSON configuration or choose a .json file.'], sensitiveKeys: 0 }

  let parsed
  try {
    parsed = JSON.parse(trimmed)
  } catch (err) {
    return { servers: [], errors: [`Invalid JSON: ${err.message}`], sensitiveKeys: 0 }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { servers: [], errors: ['Expected a JSON object containing MCP server definitions.'], sensitiveKeys: 0 }
  }

  const source =
    parsed.mcpServers && typeof parsed.mcpServers === 'object' && !Array.isArray(parsed.mcpServers)
      ? parsed.mcpServers
      : parsed.servers && typeof parsed.servers === 'object' && !Array.isArray(parsed.servers)
        ? parsed.servers
        : parsed

  const entries = Object.entries(source)
  if (!entries.length) {
    return { servers: [], errors: ['No server entries found in that JSON.'], sensitiveKeys: 0 }
  }

  const servers = []
  const errors = []
  let sensitiveKeys = 0
  for (const [name, spec] of entries) {
    const result = normalizeServerEntry(name, spec)
    if (result.error) errors.push(result.error)
    else {
      servers.push(result.server)
      sensitiveKeys += countSensitiveKeys(result.server)
    }
  }
  return { servers, errors, sensitiveKeys }
}

export function loadMcpServers() {
  try {
    const raw = localStorage.getItem(MCP_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((s) => s && typeof s === 'object' && typeof s.name === 'string' && (s.url || s.command))
      .map((s) => ({
        id: typeof s.id === 'string' ? s.id : crypto.randomUUID(),
        name: s.name.slice(0, 64),
        transport: s.transport === 'http' || (!s.command && s.url) ? 'http' : 'stdio',
        enabled: s.enabled !== false,
        // Set only by pressing Connect or Always allow here, never by an imported file.
        connected: s.connected === true,
        autoRun: s.autoRun === true,
        ...(s.url ? { url: String(s.url) } : {}),
        ...(s.command ? { command: String(s.command) } : {}),
        ...(Array.isArray(s.args) ? { args: s.args.map(String) } : {}),
        ...(normalizeRecord(s.env) ? { env: normalizeRecord(s.env) } : {}),
        ...(normalizeRecord(s.headers) ? { headers: normalizeRecord(s.headers) } : {}),
      }))
  } catch {
    return []
  }
}

export function saveMcpServers(servers) {
  try {
    localStorage.setItem(MCP_STORAGE_KEY, JSON.stringify(servers))
  } catch {
    // ignore storage errors
  }
}

export function exportMcpConfig(servers, redactSecrets = true) {
  const mcpServers = {}
  const maskRecord = (rec) => {
    if (!rec) return undefined
    const out = {}
    for (const [k, v] of Object.entries(rec)) {
      out[k] = redactSecrets && isSensitiveKey(k) ? '<YOUR_SECRET_HERE>' : v
    }
    return out
  }
  for (const s of servers) {
    const entry = {}
    if (s.transport === 'http' && s.url) {
      entry.url = s.url
      const headers = maskRecord(s.headers)
      if (headers) entry.headers = headers
    } else if (s.command) {
      entry.command = s.command
      if (s.args?.length) entry.args = s.args
      const env = maskRecord(s.env)
      if (env) entry.env = env
    }
    if (!s.enabled) entry.disabled = true
    mcpServers[s.name] = entry
  }
  return JSON.stringify({ mcpServers }, null, 2)
}

export function exportChatsMarkdown(chats) {
  const entries = Object.entries(chats || {}).sort(([, a], [, b]) => b.updatedAt - a.updatedAt)
  const parts = ['# CiteSlip Study Chats', '']
  for (const [, chat] of entries) {
    if (!chat?.messages?.length) continue
    const title = (chat.messages.find((m) => m.role === 'user')?.text || 'Conversation')
      .replace(/\s+/g, ' ').trim()
    const date = new Date(chat.updatedAt || Date.now()).toLocaleString()
    parts.push(`## ${title}`, `*${date}*`, '')
    for (const msg of chat.messages) {
      parts.push(msg.role === 'user' ? `**You:** ${msg.text}` : `**CiteSlip:**\n\n${msg.text}`)
      if (msg.sources?.length) {
        const cites = msg.sources.map((s) => `${s.filename}${s.section ? ` (${s.section})` : s.page != null ? ` p. ${s.page}` : ''}`)
        parts.push('', `> Sources: ${cites.join(' · ')}`)
      }
      parts.push('')
    }
    parts.push('---', '')
  }
  return parts.join('\n')
}
