import { useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Compass,
  Copy,
  Database,
  Download,
  Keyboard,
  KeyRound,
  Loader2,
  Moon,
  Plug,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { API_URL, getHealth, IS_BROWSER_MODE } from '../api'
import AiKeySettings from './AiKeySettings'
import VoiceSetting from './VoiceSetting'
import { Skeleton } from './Skeleton'
import { foldAway, useFadeOut } from '../motion'
import {
  countSensitiveKeys,
  DEFAULT_SETTINGS,
  exportChatsMarkdown,
  exportMcpConfig,
  isSensitiveKey,
  parseMcpConfig,
} from '../settings'

const TABS = [
  { id: 'workspace', label: 'Workspace', icon: SlidersHorizontal },
  ...(IS_BROWSER_MODE ? [{ id: 'ai', label: 'Your AI key', icon: KeyRound }] : []),
  { id: 'mcp', label: 'MCP Servers', icon: Plug },
  { id: 'study', label: 'Study & Keys', icon: Keyboard },
  { id: 'data', label: 'Data & Status', icon: Database },
]

const SAMPLE_MCP = `{
  "mcpServers": {
    "filesystem": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "/path/to/notes"]
    },
    "docs-api": {
      "url": "https://example.com/mcp"
    }
  }
}`

function downloadText(filename, content, mime) {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function McpStatus({ server, status, onAskFirst }) {
  if (server.transport !== 'http') return <p className="mcp-state">Runs on your computer, so a website can’t use it. It’s only kept here for export.</p>
  if (status?.state === 'error') return <p className="mcp-state is-error" role="alert">{status.error}</p>
  if (status?.state !== 'ready') return <p className="mcp-state">{server.connected ? 'Connects again with your next question.' : 'Not connected.'}</p>
  const { tools, direct } = status
  return (
    <p className="mcp-state is-ready">
      {tools.length ? `Connected: ${tools.slice(0, 4).join(', ')}${tools.length > 4 ? ` and ${tools.length - 4} more` : ''}.` : 'Connected, but it has no tools.'}
      {!direct && ' It doesn’t accept web pages, so requests pass through CiteSlip’s server, which doesn’t store them.'}
      {server.autoRun && <> Runs without asking. <button type="button" onClick={onAskFirst}>Ask me first</button></>}
    </p>
  )
}

export default function SettingsModal({
  open,
  initialTab = 'workspace',
  onTabChange,
  onClose,
  onStartTour,
  settings,
  onChangeSettings,
  onResetSettings,
  ownKey,
  onChangeOwnKey,
  freeLeft,
  mcpStatus,
  onConnectMcp,
  mcpServers,
  onChangeMcpServers,
  theme,
  onToggleTheme,
  chats,
  documentsCount,
}) {
  const { mounted, closing } = useFadeOut(open)
  const [tab, setTab] = useState(initialTab)
  const [importOpen, setImportOpen] = useState(false)
  const [importText, setImportText] = useState('')
  const [importFeedback, setImportFeedback] = useState(null)
  const [addOpen, setAddOpen] = useState(false)
  const [draftName, setDraftName] = useState('')
  const [draftTransport, setDraftTransport] = useState('http')
  const [draftUrl, setDraftUrl] = useState('')
  const [draftToken, setDraftToken] = useState('')
  const [draftCommand, setDraftCommand] = useState('')
  const [draftArgs, setDraftArgs] = useState('')
  const [draftError, setDraftError] = useState('')
  const [copiedExport, setCopiedExport] = useState(false)
  const [health, setHealth] = useState({ loading: false, data: null, error: '' })
  const pointerDownBackdrop = useRef(false)
  const mcpFileRef = useRef(null)
  const copyTimer = useRef(null)

  useEffect(() => {
    if (open) setTab(initialTab)
  }, [open, initialTab])

  useEffect(() => () => clearTimeout(copyTimer.current), [])

  useEffect(() => {
    if (!open) return
    function handleKey(event) {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [open, onClose])

  useEffect(() => {
    if (!open || tab !== 'data') return
    const controller = new AbortController()
    setHealth({ loading: true, data: null, error: '' })
    getHealth(controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setHealth({ loading: false, data, error: '' })
      })
      .catch((err) => {
        if (!controller.signal.aborted) setHealth({ loading: false, data: null, error: err.message })
      })
    return () => controller.abort()
  }, [open, tab])

  if (!mounted) return null

  const update = (patch) => onChangeSettings({ ...settings, ...patch })
  const chatEntriesCount = Object.values(chats || {}).filter((c) => c?.messages?.length > 0).length
  const totalSensitive = mcpServers.reduce((sum, s) => sum + countSensitiveKeys(s), 0)

  function handleImportJson(rawText = importText) {
    const result = parseMcpConfig(rawText)
    if (!result.servers.length) {
      setImportFeedback({ tone: 'error', text: result.errors.join(' ') })
      return
    }
    const existingByName = new Map(mcpServers.map((s) => [s.name.toLowerCase(), s]))
    for (const server of result.servers) {
      existingByName.set(server.name.toLowerCase(), server)
    }
    onChangeMcpServers(Array.from(existingByName.values()))
    const notes = [`Imported ${result.servers.length} MCP server${result.servers.length === 1 ? '' : 's'}.`]
    if (result.errors.length) notes.push(`Skipped ${result.errors.length}: ${result.errors[0]}`)
    if (result.sensitiveKeys > 0) notes.push('Secret keys are hidden on screen.')
    setImportFeedback({ tone: result.errors.length || result.sensitiveKeys ? 'warn' : 'ok', text: notes.join(' ') })
    setImportText('')
    if (!result.errors.length) setImportOpen(false)
  }

  function handleMcpFile(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    file.text().then((text) => {
      setImportOpen(true)
      handleImportJson(text)
    }).catch(() => {
      setImportFeedback({ tone: 'error', text: 'Could not read that JSON file.' })
    })
  }

  function handleAddManual(event) {
    event.preventDefault()
    const name = draftName.trim()
    if (!name) {
      setDraftError('Enter a server name.')
      return
    }
    if (draftTransport === 'http') {
      let parsed
      try {
        parsed = new URL(draftUrl.trim())
      } catch {
        setDraftError('Enter a valid http:// or https:// URL.')
        return
      }
      if (!['http:', 'https:'].includes(parsed.protocol)) {
        setDraftError('URL must start with http:// or https://.')
        return
      }
      onChangeMcpServers([
        ...mcpServers.filter((s) => s.name.toLowerCase() !== name.toLowerCase()),
        { id: crypto.randomUUID(), name, transport: 'http', url: parsed.toString(), ...(draftToken.trim() ? { headers: { Authorization: /\s/.test(draftToken.trim()) ? draftToken.trim() : `Bearer ${draftToken.trim()}` } } : {}), enabled: true },
      ])
    } else {
      const command = draftCommand.trim()
      if (!command) {
        setDraftError('Enter a command (e.g. npx or uvx).')
        return
      }
      const args = draftArgs.trim() ? draftArgs.trim().split(/\s+/) : []
      onChangeMcpServers([
        ...mcpServers.filter((s) => s.name.toLowerCase() !== name.toLowerCase()),
        { id: crypto.randomUUID(), name, transport: 'stdio', command, args, enabled: true },
      ])
    }
    setDraftName('')
    setDraftUrl('')
    setDraftToken('')
    setDraftCommand('')
    setDraftArgs('')
    setDraftError('')
    setAddOpen(false)
    setImportFeedback({ tone: 'ok', text: `Added "${name}".${draftTransport === 'http' ? ' Press Connect to use it.' : ''}` })
  }

  async function handleCopyMcp() {
    try {
      await navigator.clipboard.writeText(exportMcpConfig(mcpServers, true))
      setCopiedExport(true)
      clearTimeout(copyTimer.current)
      copyTimer.current = setTimeout(() => setCopiedExport(false), 1800)
    } catch {
      // ignore clipboard errors
    }
  }

  return (
    <div
      className={`settings-backdrop${closing ? ' fade-away' : ''}`}
      inert={closing}
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-title"
      onPointerDown={(event) => {
        pointerDownBackdrop.current = event.target === event.currentTarget
      }}
      onClick={(event) => {
        if (pointerDownBackdrop.current && event.target === event.currentTarget) onClose()
        pointerDownBackdrop.current = false
      }}
    >
      <div className="settings-dialog">
        <header className="settings-head">
          <div>
            <h2 id="settings-title">Settings</h2>
            <p>Change how CiteSlip looks, who answers, and back up your chats.</p>
          </div>
          <button type="button" className="settings-close" aria-label="Close settings" onClick={onClose}>
            <X size={17} aria-hidden="true" />
          </button>
        </header>

        <div className="settings-shell">
          <nav className="settings-nav" aria-label="Settings sections">
            {TABS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                className={`settings-nav-btn${tab === id ? ' is-active' : ''}`}
                aria-current={tab === id ? 'page' : undefined}
                onClick={() => {
                  setTab(id)
                  onTabChange?.(id)
                }}
              >
                <Icon size={15} aria-hidden="true" />
                <span>{label}</span>
              </button>
            ))}
          </nav>

          <div className="settings-pane">
            {tab === 'workspace' && (
              <div className="settings-section">
                <div className="settings-row">
                  <div className="settings-label">
                    <strong>Appearance</strong>
                    <span>Switch between light and dark mode.</span>
                  </div>
                  <button type="button" className="settings-btn is-theme-toggle" onClick={onToggleTheme}>
                    {theme === 'dark' ? <Sun size={14} aria-hidden="true" /> : <Moon size={14} aria-hidden="true" />}
                    <span>{theme === 'dark' ? 'Light mode' : 'Dark mode'}</span>
                  </button>
                </div>

                <div className="settings-row">
                  <div className="settings-label">
                    <strong>Reading font size</strong>
                    <span>Text size for questions and answers.</span>
                  </div>
                  <div className="settings-slider">
                    <input
                      type="range"
                      min="13"
                      max="20"
                      step="1"
                      aria-label="Reading font size"
                      value={settings.fontSize}
                      onChange={(e) => update({ fontSize: Number(e.target.value) })}
                    />
                    <span className="settings-val">{settings.fontSize}px</span>
                  </div>
                </div>

                <div className="settings-row">
                  <div className="settings-label">
                    <strong>Reading font style</strong>
                    <span>The font used for answers.</span>
                  </div>
                  <div className="settings-segmented" role="group" aria-label="Reading font style">
                    {[
                      { id: 'sans', label: 'Sans' },
                      { id: 'serif', label: 'Serif' },
                      { id: 'mono', label: 'Mono' },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className={settings.fontFamily === opt.id ? 'is-active' : ''}
                        onClick={() => update({ fontFamily: opt.id })}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="settings-row">
                  <div className="settings-label">
                    <strong>Line spacing</strong>
                    <span>Space between lines in answers.</span>
                  </div>
                  <div className="settings-segmented" role="group" aria-label="Line spacing">
                    {[
                      { value: 1.5, label: 'Compact' },
                      { value: 1.7, label: 'Normal' },
                      { value: 1.9, label: 'Airy' },
                    ].map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        className={settings.lineHeight === opt.value ? 'is-active' : ''}
                        onClick={() => update({ lineHeight: opt.value })}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="settings-row">
                  <div className="settings-label">
                    <strong>Chat column width</strong>
                    <span>How wide the chat gets on a large screen.</span>
                  </div>
                  <div className="settings-segmented" role="group" aria-label="Chat column width">
                    {[
                      { value: 640, label: 'Narrow' },
                      { value: 760, label: 'Standard' },
                      { value: 940, label: 'Wide' },
                      { value: 1160, label: 'Full' },
                    ].map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        className={settings.chatWidth === opt.value ? 'is-active' : ''}
                        onClick={() => update({ chatWidth: opt.value })}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="settings-row">
                  <div className="settings-label">
                    <strong>Sidebar width</strong>
                    <span>Width of the list of files and chats.</span>
                  </div>
                  <div className="settings-slider">
                    <input
                      type="range"
                      min="220"
                      max="340"
                      step="4"
                      aria-label="Sidebar width"
                      value={settings.sidebarWidth}
                      onChange={(e) => update({ sidebarWidth: Number(e.target.value) })}
                    />
                    <span className="settings-val">{settings.sidebarWidth}px</span>
                  </div>
                </div>

                <div className="settings-row">
                  <div className="settings-label">
                    <strong>Message spacing</strong>
                    <span>Space between questions and answers.</span>
                  </div>
                  <div className="settings-segmented" role="group" aria-label="Message spacing">
                    {[
                      { value: 14, label: 'Compact' },
                      { value: 24, label: 'Standard' },
                      { value: 36, label: 'Relaxed' },
                    ].map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        className={settings.messageGap === opt.value ? 'is-active' : ''}
                        onClick={() => update({ messageGap: opt.value })}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="settings-row">
                  <div className="settings-label">
                    <strong>Background grid</strong>
                    <span>The faint grid on the home page.</span>
                  </div>
                  <div className="settings-segmented" role="group" aria-label="Background grid">
                    {[
                      { value: 1, label: 'On' },
                      { value: 0.5, label: 'Subtle' },
                      { value: 0, label: 'Off' },
                    ].map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        className={settings.gridIntensity === opt.value ? 'is-active' : ''}
                        onClick={() => update({ gridIntensity: opt.value })}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {IS_BROWSER_MODE && <VoiceSetting voice={settings.voice} deviceVoice={settings.deviceVoice} onChange={update} />}

                <div className="settings-row">
                  <div className="settings-label">
                    <strong>Mascot on screen</strong>
                    <span>The pixel robot on the message box and beside answers.</span>
                  </div>
                  <label className="settings-switch">
                    <input
                      type="checkbox"
                      checked={settings.showMascot}
                      onChange={(e) => update({ showMascot: e.target.checked })}
                    />
                    <span />
                  </label>
                </div>

                <div className="settings-foot-inline">
                  <button
                    type="button"
                    className="settings-btn is-subtle"
                    onClick={onResetSettings}
                    disabled={JSON.stringify(settings) === JSON.stringify(DEFAULT_SETTINGS)}
                  >
                    <RotateCcw size={13} aria-hidden="true" />
                    <span>Reset to defaults</span>
                  </button>
                </div>
              </div>
            )}

            {tab === 'ai' && <AiKeySettings ownKey={ownKey} onChange={onChangeOwnKey} freeLeft={freeLeft} />}

            {tab === 'mcp' && (
              <div className="settings-section">
                <div className="settings-callout">
                  <Plug size={16} aria-hidden="true" />
                  <div>
                    <strong>Let answers use your MCP servers</strong>
                    <p>
Add a remote MCP server and press Connect. CiteSlip asks you before it uses a tool, and shows what it will send. {ownKey?.active ? '' : ownKey ? 'Tools work when your own AI key is switched on.' : <>Tools need <button type="button" className="link-btn" onClick={() => { setTab('ai'); onTabChange?.('ai') }}>your own AI key</button>, because one question can take several requests.</>}
                    </p>
                  </div>
                </div>

                <div className="settings-toolbar">
                  <button type="button" className="settings-btn is-primary" onClick={() => { setImportOpen((v) => !v); setAddOpen(false) }}>
                    <Upload size={14} aria-hidden="true" />
                    <span>Import JSON</span>
                  </button>
                  <button type="button" className="settings-btn" onClick={() => mcpFileRef.current?.click()}>
                    <span>Choose .json file</span>
                  </button>
                  <button type="button" className="settings-btn" onClick={() => { setAddOpen((v) => !v); setImportOpen(false) }}>
                    <Plus size={14} aria-hidden="true" />
                    <span>Add server</span>
                  </button>
                  <input ref={mcpFileRef} type="file" accept="application/json,.json" hidden onChange={handleMcpFile} />
                </div>

                {importFeedback && (() => {
                  const FeedbackIcon = importFeedback.tone === 'ok'
                    ? CheckCircle2
                    : importFeedback.tone === 'error'
                      ? AlertCircle
                      : AlertTriangle
                  return (
                    <div className={`library-notice tone-${importFeedback.tone}`} role={importFeedback.tone === 'error' ? 'alert' : 'status'}>
                      <FeedbackIcon size={14} className="library-notice-icon" aria-hidden="true" />
                      <span className="library-notice-text">{importFeedback.text}</span>
                      <button
                        type="button"
                        className="library-notice-close"
                        aria-label="Dismiss message"
                        onClick={(event) => foldAway(event.currentTarget.closest('.library-notice'), () => setImportFeedback(null))}
                      >
                        <X size={12} aria-hidden="true" />
                      </button>
                    </div>
                  )
                })()}

                {importOpen && (
                  <div className="settings-card">
                    <label className="settings-field-label" htmlFor="mcp-import-json">
                      Paste <code>mcpServers</code> JSON
                    </label>
                    <textarea
                      id="mcp-import-json"
                      className="settings-textarea"
                      rows={6}
                      placeholder={SAMPLE_MCP}
                      value={importText}
                      onChange={(e) => setImportText(e.target.value)}
                    />
                    <div className="settings-card-actions">
                      <button type="button" className="settings-btn is-subtle" onClick={() => setImportText(SAMPLE_MCP)}>
                        Fill example
                      </button>
                      <div className="settings-card-right">
                        <button type="button" className="settings-btn is-subtle" onClick={() => setImportOpen(false)}>
                          Cancel
                        </button>
                        <button type="button" className="settings-btn is-primary" onClick={() => handleImportJson()}>
                          Import
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {addOpen && (
                  <form className="settings-card" onSubmit={handleAddManual}>
                    <div className="settings-grid-2">
                      <div>
                        <label className="settings-field-label" htmlFor="mcp-name">Server name</label>
                        <input
                          id="mcp-name"
                          className="settings-input"
                          placeholder="e.g. arxiv-search"
                          value={draftName}
                          onChange={(e) => setDraftName(e.target.value)}
                        />
                      </div>
                      <div>
                        <label className="settings-field-label" htmlFor="mcp-transport">Transport</label>
                        <select
                          id="mcp-transport"
                          className="settings-input"
                          value={draftTransport}
                          onChange={(e) => setDraftTransport(e.target.value)}
                        >
                          <option value="http">Remote HTTP / SSE</option>
                          <option value="stdio">Local stdio command</option>
                        </select>
                      </div>
                    </div>
                    {draftTransport === 'http' ? (
                      <div>
                        <label className="settings-field-label" htmlFor="mcp-url">Server URL</label>
                        <input
                          id="mcp-url"
                          className="settings-input"
                          placeholder="https://example.com/mcp"
                          value={draftUrl}
                          onChange={(e) => setDraftUrl(e.target.value)}
                        />
                        <label className="settings-field-label mcp-token-label" htmlFor="mcp-token">Access token, if it needs one</label>
                        <input id="mcp-token" className="settings-input" type="password" autoComplete="off" value={draftToken} onChange={(e) => setDraftToken(e.target.value)} />
                      </div>
                    ) : (
                      <div className="settings-grid-2">
                        <div>
                          <label className="settings-field-label" htmlFor="mcp-cmd">Command</label>
                          <input
                            id="mcp-cmd"
                            className="settings-input"
                            placeholder="npx"
                            value={draftCommand}
                            onChange={(e) => setDraftCommand(e.target.value)}
                          />
                        </div>
                        <div>
                          <label className="settings-field-label" htmlFor="mcp-args">Arguments</label>
                          <input
                            id="mcp-args"
                            className="settings-input"
                            placeholder="-y @modelcontextprotocol/server-memory"
                            value={draftArgs}
                            onChange={(e) => setDraftArgs(e.target.value)}
                          />
                        </div>
                      </div>
                    )}
                    {draftError && <p className="settings-error">{draftError}</p>}
                    <div className="settings-card-actions">
                      <span />
                      <div className="settings-card-right">
                        <button type="button" className="settings-btn is-subtle" onClick={() => setAddOpen(false)}>Cancel</button>
                        <button type="submit" className="settings-btn is-primary">Save server</button>
                      </div>
                    </div>
                  </form>
                )}

                {totalSensitive > 0 && (
                  <p className="settings-warn-inline">
                    <AlertTriangle size={14} aria-hidden="true" />
                    <span>{totalSensitive} secret key{totalSensitive === 1 ? ' is' : 's are'} saved in this browser. Exports hide {totalSensitive === 1 ? 'it' : 'them'}.</span>
                  </p>
                )}

                {!mcpServers.length ? (
                  <p className="settings-empty">No MCP servers yet. Import a config or add one above.</p>
                ) : (
                  <>
                    <ul className="mcp-list">
                      {mcpServers.map((server) => {
                        const secretEntries = [
                          ...Object.keys(server.env || {}),
                          ...Object.keys(server.headers || {}),
                        ]
                        const summary = server.transport === 'http'
                          ? server.url
                          : [server.command, ...(server.args || [])].join(' ')
                        return (
                          <li key={server.id} className={`mcp-item${server.enabled ? '' : ' is-disabled'}`}>
                            <div className="mcp-info">
                              <div className="mcp-title-row">
                                <strong>{server.name}</strong>
                                <span className="mcp-badge">{server.transport}</span>
                                {countSensitiveKeys(server) > 0 && (
                                  <span className="mcp-badge is-warn">keys masked</span>
                                )}
                              </div>
                              <code className="mcp-endpoint">{summary}</code>
                              {secretEntries.length > 0 && (
                                <div className="mcp-keys">
                                  {secretEntries.map((k) => (
                                    <span key={k}>{k}: {isSensitiveKey(k) ? '••••••' : 'set'}</span>
                                  ))}
                                </div>
                              )}
                              <McpStatus server={server} status={mcpStatus[server.id]} onAskFirst={() => onChangeMcpServers(mcpServers.map((s) => (s.id === server.id ? { ...s, autoRun: false } : s)))} />
                            </div>
                            <div className="mcp-actions">
                              {server.transport === 'http' && IS_BROWSER_MODE && mcpStatus[server.id]?.state !== 'ready' && (
                                <button
                                  type="button"
                                  className="settings-btn"
                                  disabled={mcpStatus[server.id]?.state === 'connecting'}
                                  onClick={() => {
                                    onConnectMcp(server).then(
                                      () => onChangeMcpServers((prev) => prev.map((s) => (s.id === server.id ? { ...s, connected: true, enabled: true } : s))),
                                      () => {},
                                    )
                                  }}
                                >
                                  {mcpStatus[server.id]?.state === 'connecting' ? 'Connecting' : 'Connect'}
                                </button>
                              )}
                              <label className="settings-switch" title={server.enabled ? 'Disable server' : 'Enable server'}>
                                <input
                                  type="checkbox"
                                  aria-label={`Enable ${server.name}`}
                                  checked={server.enabled}
                                  onChange={(e) => {
                                    onChangeMcpServers(mcpServers.map((s) => (
                                      s.id === server.id ? { ...s, enabled: e.target.checked } : s
                                    )))
                                  }}
                                />
                                <span />
                              </label>
                              <button
                                type="button"
                                className="settings-icon-del"
                                aria-label={`Remove ${server.name}`}
                                onClick={() => onChangeMcpServers(mcpServers.filter((s) => s.id !== server.id))}
                              >
                                <Trash2 size={14} aria-hidden="true" />
                              </button>
                            </div>
                          </li>
                        )
                      })}
                    </ul>
                    <div className="settings-foot-inline">
                      <button type="button" className="settings-btn" onClick={handleCopyMcp}>
                        {copiedExport ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                        <span>{copiedExport ? 'Copied JSON' : 'Copy JSON without keys'}</span>
                      </button>
                      <button
                        type="button"
                        className="settings-btn"
                        onClick={() => downloadText('mcp.json', exportMcpConfig(mcpServers, true), 'application/json')}
                      >
                        <Download size={14} aria-hidden="true" />
                        <span>Download mcp.json</span>
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}

            {tab === 'study' && (
              <div className="settings-section">
                <div className="settings-row">
                  <div className="settings-label">
                    <strong>Enter to send</strong>
                    <span>When off, Enter adds a newline and ⌘↵ / Ctrl↵ sends.</span>
                  </div>
                  <label className="settings-switch">
                    <input
                      type="checkbox"
                      checked={settings.enterToSend}
                      onChange={(e) => update({ enterToSend: e.target.checked })}
                    />
                    <span />
                  </label>
                </div>

                <div className="settings-row">
                  <div className="settings-label">
                    <strong>Start at top of long replies</strong>
                    <span>Long answers open at their first line, so you don’t have to scroll up.</span>
                  </div>
                  <label className="settings-switch">
                    <input
                      type="checkbox"
                      checked={settings.autoScrollLong}
                      onChange={(e) => update({ autoScrollLong: e.target.checked })}
                    />
                    <span />
                  </label>
                </div>

                <div className="settings-row">
                  <div className="settings-label">
                    <strong>Show keyboard shortcut hints</strong>
                    <span>Show keys like ⌘K and ↵ in the sidebar and message box.</span>
                  </div>
                  <label className="settings-switch">
                    <input
                      type="checkbox"
                      checked={settings.showShortcuts}
                      onChange={(e) => update({ showShortcuts: e.target.checked })}
                    />
                    <span />
                  </label>
                </div>

                <div className="settings-shortcuts-card">
                  <strong>Keyboard shortcuts</strong>
                  <ul>
                    <li><span>Command palette</span><kbd>⌘K / Ctrl+K</kbd></li>
                    <li><span>Open settings</span><kbd>⌘, / Ctrl+,</kbd></li>
                    <li><span>Send message</span><kbd>{settings.enterToSend ? 'Enter' : '⌘↵ / Ctrl+↵'}</kbd></li>
                    <li><span>New line</span><kbd>{settings.enterToSend ? 'Shift+Enter' : 'Enter'}</kbd></li>
                    <li><span>Close dialog or drawer</span><kbd>Esc</kbd></li>
                  </ul>
                </div>

                {onStartTour && (
                  <div className="settings-row">
                    <div className="settings-label">
                      <strong>Tour</strong>
                      <span>See the six steps again.</span>
                    </div>
                    <button type="button" className="settings-btn" onClick={onStartTour}>
                      <Compass size={14} aria-hidden="true" />
                      <span>Replay tour</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {tab === 'data' && (
              <div className="settings-section">
                <div className="settings-status-card">
                  <div className="settings-status-head">
                    <strong>{IS_BROWSER_MODE ? 'Files are stored in this browser' : 'Local backend'}</strong>
                    <span className={`status-pill${health.data ? ' is-ok' : health.error ? ' is-err' : ''}`}>
                      {health.loading ? (
                        <><Loader2 size={11} className="spin" aria-hidden="true" /> Checking</>
                      ) : health.data ? (
                        <><CheckCircle2 size={11} aria-hidden="true" /> Connected</>
                      ) : 'Unreachable'}
                    </span>
                  </div>
                  <code className="mcp-endpoint">{API_URL}</code>
                  {health.loading && (
                    <div className="settings-status-grid" aria-hidden="true">
                      <Skeleton className="skel-line" style={{ width: '78%' }} />
                      <Skeleton className="skel-line" style={{ width: '72%' }} />
                      <Skeleton className="skel-line" style={{ width: '64%' }} />
                      <Skeleton className="skel-line" style={{ width: '68%' }} />
                    </div>
                  )}
                  {health.data && (
                    <div className="settings-status-grid">
                      <span>Groq API: <strong>{health.data.groq_configured ? 'Configured' : 'Missing key'}</strong></span>
                      <span>Voice model: <strong>{health.data.voice_model_available ? 'Ready' : 'Missing'}</strong></span>
                      <span>Indexed PDFs: <strong>{documentsCount}</strong></span>
                      <span>Saved chats: <strong>{chatEntriesCount}</strong></span>
                    </div>
                  )}
                  {health.error && <p className="settings-error">{health.error}</p>}
                </div>

                <div className="settings-row">
                  <div className="settings-label">
                    <strong>Export chats (Markdown)</strong>
                    <span>Download all {chatEntriesCount} saved conversation{chatEntriesCount === 1 ? '' : 's'} with citations.</span>
                  </div>
                  <button
                    type="button"
                    className="settings-btn"
                    disabled={!chatEntriesCount}
                    onClick={() => downloadText('citeslip-study-chats.md', exportChatsMarkdown(chats), 'text/markdown;charset=utf-8')}
                  >
                    <Download size={14} aria-hidden="true" />
                    <span>Markdown</span>
                  </button>
                </div>

                <div className="settings-row">
                  <div className="settings-label">
                    <strong>Back up chats (JSON)</strong>
                    <span>Every chat saved in this browser, in one file.</span>
                  </div>
                  <button
                    type="button"
                    className="settings-btn"
                    disabled={!chatEntriesCount}
                    onClick={() => downloadText('citeslip-chats.json', JSON.stringify(chats, null, 2), 'application/json')}
                  >
                    <Download size={14} aria-hidden="true" />
                    <span>JSON</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
