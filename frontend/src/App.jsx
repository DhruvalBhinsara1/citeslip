import { useCallback, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { BookOpen, Clock, PanelLeftOpen, Trash2, Upload, X } from 'lucide-react'
import { createLocalAudioTrack, Room, RoomEvent, Track } from 'livekit-client'
import { ask, deleteDocument, fetchSpeech, getSampleFile, getSharedLimits, getVoiceToken, IS_BROWSER_MODE, listDocuments, resetSession, SAMPLE_NAME, transcribe, uploadDocument } from './api'
import { readAloud, recordQuestion, unlockSpeech } from './voice'
import ToolApproval from './components/ToolApproval'
import { LENGTHS } from '../shared/answer.js'
import { createMcpClient } from './mcp'
import { loadOwnKey, OWN_KEY_STORAGE, saveOwnKey } from './ownKey'
import About from './components/About'
import AdSlot from './components/AdSlot'
import { foldAway } from './motion'
import ChatWindow from './components/ChatWindow'
import CommandPalette from './components/CommandPalette'
import DocPreview from './components/DocPreview'
import MessageInput from './components/MessageInput'
import { MascotAvatar } from './components/PixelMascot'
import ProductTour, { TOUR_STORAGE_KEY } from './components/ProductTour'
import QuestionLibrary from './components/QuestionLibrary'
import SettingsModal from './components/SettingsModal'
import VoiceControl from './components/VoiceControl'
import WorkspaceSidebar from './components/WorkspaceSidebar'
import { useChatHistory } from './chatHistory'
import { getQuotaSnapshot, recordChatAttempt } from './rateQuota'
import {
  applySettings,
  DEFAULT_SETTINGS,
  loadMcpServers,
  loadSettings,
  MCP_STORAGE_KEY,
  readBoolPref,
  readSettingsTab,
  saveMcpServers,
  saveSettings,
  SETTINGS_STORAGE_KEY,
  SIDEBAR_STORAGE_KEY,
  writeBoolPref,
  writeSettingsTab,
} from './settings'

const ACCEPTED_FILE_TYPES = [
  '.pdf', '.pptx', '.docx', '.pages', '.odt', '.odp', '.ods',
  '.txt', '.md', '.markdown', '.mdx', '.rst', '.csv', '.tsv',
  '.json', '.jsonl', '.yaml', '.yml', '.xml', '.html', '.htm',
  '.log', '.ini', '.toml', '.cfg', '.conf', '.tex', '.bib',
  '.py', '.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs',
  '.css', '.scss', '.sql', '.sh', '.bash', '.zsh',
  '.java', '.c', '.cpp', '.cc', '.h', '.hpp',
  '.go', '.rs', '.rb', '.php', '.swift', '.kt', '.r', '.rtf',
].join(',')

const THEME_STORAGE_KEY = 'citeslip-theme'

function readInitialTheme() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY)
    if (saved === 'dark' || saved === 'light') return saved
  } catch {
    // ignore storage errors
  }
  return 'light'
}

function releaseVoice(run) {
  if (!run) return
  run.controller.abort()
  clearTimeout(run.timer)
  run.microphone?.stop()
  for (const track of run.audioTracks) {
    track.detach().forEach((element) => element.remove())
  }
  void run.room?.disconnect().catch(() => {})
}

function voiceError(error) {
  if (['NotAllowedError', 'PermissionDeniedError', 'SecurityError'].includes(error?.name)) {
    return 'CiteSlip can’t use your microphone. Allow it for this site in your browser, then try again.'
  }
  if (['NotFoundError', 'NotReadableError', 'DevicesNotFoundError'].includes(error?.name)) {
    return 'No microphone was found. Connect one and try again.'
  }
  return error?.message || 'Could not connect to voice. Check that LiveKit is running.'
}

export default function App() {
  const { chats, activeId, session, storageError, select, addMessage, clear } = useChatHistory()
  const messages = chats[activeId]?.messages ?? []
  const [documents, setDocuments] = useState([])
  const [documentStatus, setDocumentStatus] = useState({ loading: true })
  const [pending, setPending] = useState([])
  const busy = pending.includes(activeId)
  const [resetting, setResetting] = useState(false)
  const [revision, setRevision] = useState(0)
  const [error, setError] = useState('')
  const [rateLimit, setRateLimit] = useState(null)
  const [cooldownSeconds, setCooldownSeconds] = useState(0)
  const [quota, setQuota] = useState(() => getQuotaSnapshot())
  const [shared, setShared] = useState(null)
  const [voiceIssue, setVoiceIssue] = useState('')
  const [voice, setVoice] = useState({ state: 'Disconnected', active: false })
  const [audioBlocked, setAudioBlocked] = useState(false)
  const [theme, setTheme] = useState(readInitialTheme)
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    if (typeof window === 'undefined') return true
    if (window.innerWidth <= 960) return false
    return readBoolPref(SIDEBAR_STORAGE_KEY, true)
  })
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [tourOpen, setTourOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsTab, setSettingsTab] = useState(readSettingsTab)
  const [settings, setSettings] = useState(loadSettings)
  const [mcpServers, setMcpServers] = useState(loadMcpServers)
  const [mcpStatus, setMcpStatus] = useState({})
  const mcpLinks = useRef(new Map())
  const [ownKey, setOwnKey] = useState(loadOwnKey)
  const [toolRequest, setToolRequest] = useState(null)
  const approvals = useRef(Promise.resolve())
  const [toolStage, setToolStage] = useState('')
  const [canvasDrag, setCanvasDrag] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const [aboutOpenCount, setAboutOpenCount] = useState(0)
  const [uploading, setUploading] = useState(false)
  const [deletingDoc, setDeletingDoc] = useState('')
  const [uploadNotice, setUploadNotice] = useState(null)
  const [previewDoc, setPreviewDoc] = useState(null)
  const previewNonce = useRef(0)
  const textRequests = useRef(new Map())
  const docsRequest = useRef(null)
  const uploadRequest = useRef(null)
  const resetRequest = useRef(null)
  const confirmClearTimer = useRef(null)
  const dragDepth = useRef(0)
  const live = useRef(null)
  const fileInputRef = useRef(null)
  const mainRef = useRef(null)
  const questionDialog = useRef(null)
  const aboutDialog = useRef(null)

  useEffect(() => {
    if (!rateLimit) {
      setCooldownSeconds(0)
      return undefined
    }
    const update = () => {
      const remaining = Math.max(0, Math.ceil((rateLimit.until - Date.now()) / 1000))
      setCooldownSeconds(remaining)
      if (remaining <= 0) setRateLimit(null)
    }
    update()
    const timer = setInterval(update, 250)
    return () => clearInterval(timer)
  }, [rateLimit])

  useEffect(() => {
    if (!quota.isActive) return undefined
    const timer = setInterval(() => {
      setQuota(getQuotaSnapshot())
    }, 1000)
    return () => clearInterval(timer)
  }, [quota.isActive])

  const refreshShared = useCallback(async () => {
    const next = await getSharedLimits()
    if (next) setShared(next)
  }, [])

  useEffect(() => {
    void refreshShared()
    const onVisible = () => {
      if (!document.hidden) void refreshShared()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [refreshShared])

  const triggerRateLimit = useCallback((failure) => {
    const wait = failure?.retryAfter > 0 ? failure.retryAfter : 10
    const scope = failure?.scope || ''
    const headline = scope === 'global'
      ? 'CiteSlip is busy right now'
      : scope === 'burst'
        ? "You're asking a bit fast"
        : scope === 'upload'
          ? 'Upload limit reached'
          : 'Rate limit reached'
    setError('')
    setRateLimit({
      headline,
      detail: failure?.message || `Please wait ${wait} seconds before trying again.`,
      duration: wait,
      until: Date.now() + wait * 1000,
    })
  }, [])

  const loadDocuments = useCallback((silent = false) => {
    docsRequest.current?.abort()
    const controller = new AbortController()
    docsRequest.current = controller
    if (!silent) setDocumentStatus({ loading: true })
    listDocuments(controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setDocuments(Array.isArray(data.documents) ? data.documents : [])
          setDocumentStatus({ loading: false })
        }
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setDocumentStatus({ loading: false, error: failure.message })
      })
  }, [])

  useEffect(() => {
    if (uploadNotice?.tone !== 'ok') return
    const timer = setTimeout(() => setUploadNotice(null), 5500)
    return () => clearTimeout(timer)
  }, [uploadNotice])

  useEffect(() => () => clearTimeout(confirmClearTimer.current), [])

  useEffect(() => {
    applySettings(settings)
    saveSettings(settings)
  }, [settings])

  useEffect(() => {
    saveMcpServers(mcpServers)
  }, [mcpServers])

  useEffect(() => {
    if (typeof window !== 'undefined' && window.innerWidth > 960) {
      writeBoolPref(SIDEBAR_STORAGE_KEY, sidebarOpen)
    }
  }, [sidebarOpen])

  const changeOwnKey = useCallback((next) => {
    const saved = saveOwnKey(next)
    setOwnKey(saved)
    return saved
  }, [])

  const connectMcp = useCallback((server) => {
    const spec = JSON.stringify([server.url, server.headers])
    const known = mcpLinks.current.get(server.id)
    if (known?.spec === spec) return known.link
    setMcpStatus((prev) => ({ ...prev, [server.id]: { state: 'connecting' } }))
    const client = createMcpClient(server)
    const signal = AbortSignal.timeout(30000)
    const link = client.connect(signal).then(async ({ direct }) => {
      const tools = await client.listTools(signal)
      setMcpStatus((prev) => ({ ...prev, [server.id]: { state: 'ready', tools: tools.map((t) => t.title || t.name), direct } }))
      return { client, tools }
    }).catch((failure) => {
      mcpLinks.current.delete(server.id)
      const error = failure.name === 'TimeoutError' ? 'The server took too long to answer.' : failure.message
      setMcpStatus((prev) => ({ ...prev, [server.id]: { state: 'error', error } }))
      throw new Error(error)
    })
    mcpLinks.current.set(server.id, { spec, link })
    return link
  }, [])

  // The visitor's connected servers that answer right now. One being down shouldn't stop the question.
  async function readyServers() {
    const wanted = mcpServers.filter((s) => s.connected && s.enabled && s.transport === 'http')
    const links = await Promise.allSettled(wanted.map((s) => connectMcp(s)))
    return wanted.flatMap((server, i) => (links[i].status === 'fulfilled'
      ? [{ id: server.id, name: server.name, autoRun: server.autoRun, ...links[i].value }]
      : []))
  }

  // One question at a time, even if two chats want a tool.
  const approveTool = useCallback(({ signal, ...request }) => (approvals.current = approvals.current.then(() => new Promise((resolve) => {
    const answer = (choice) => {
      signal?.removeEventListener('abort', stop)
      setToolRequest(null)
      if (choice === 'always') {
        request.server.autoRun = true
        setMcpServers((prev) => prev.map((s) => (s.id === request.server.id ? { ...s, autoRun: true } : s)))
      }
      resolve(choice === 'once' || choice === 'always')
    }
    const stop = () => answer('no')
    if (signal?.aborted || request.server.autoRun) return resolve(!signal?.aborted)
    signal?.addEventListener('abort', stop)
    setToolRequest({ ...request, answer })
    return undefined
  }))), [])

  useEffect(() => {
    writeSettingsTab(settingsTab)
  }, [settingsTab])

  useEffect(() => {
    function handleStorage(event) {
      if (event.key === null) {
        setTheme('light')
        setSettings({ ...DEFAULT_SETTINGS })
        setMcpServers([])
        setOwnKey(loadOwnKey())
        return
      }
      if (event.key === THEME_STORAGE_KEY && (event.newValue === 'light' || event.newValue === 'dark')) {
        setTheme(event.newValue)
      } else if (event.key === SETTINGS_STORAGE_KEY) {
        setSettings(loadSettings())
      } else if (event.key === OWN_KEY_STORAGE) {
        setOwnKey(loadOwnKey())
      } else if (event.key === MCP_STORAGE_KEY) {
        setMcpServers(loadMcpServers())
      } else if (event.key === SIDEBAR_STORAGE_KEY && window.innerWidth > 960) {
        setSidebarOpen(readBoolPref(SIDEBAR_STORAGE_KEY, true))
      }
    }
    window.addEventListener('storage', handleStorage)
    return () => window.removeEventListener('storage', handleStorage)
  }, [])

  const openSettings = useCallback((initialTab = null) => {
    if (initialTab) setSettingsTab(initialTab)
    setSettingsOpen(true)
  }, [])

  useEffect(() => {
    try {
      if (localStorage.getItem(TOUR_STORAGE_KEY) === 'true') return
    } catch {
      return
    }
    const timer = setTimeout(() => {
      if (!questionDialog.current?.open && !aboutDialog.current?.open) {
        try {
          localStorage.setItem(TOUR_STORAGE_KEY, 'true')
        } catch {
          // ignore storage errors
        }
        setTourOpen(true)
      }
    }, 450)
    return () => clearTimeout(timer)
  }, [])

  useEffect(() => {
    function handleGlobalKey(event) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        if (questionDialog.current?.open || aboutDialog.current?.open || settingsOpen) return
        setPaletteOpen((prev) => !prev)
      } else if ((event.metaKey || event.ctrlKey) && event.key === ',') {
        event.preventDefault()
        if (questionDialog.current?.open || aboutDialog.current?.open) return
        setPaletteOpen(false)
        setSettingsOpen((prev) => !prev)
      }
    }
    window.addEventListener('keydown', handleGlobalKey)
    return () => window.removeEventListener('keydown', handleGlobalKey)
  }, [settingsOpen])

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    const meta = document.querySelector('meta[name="theme-color"]')
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#0C0C0B' : '#FE5E2A')
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme)
    } catch {
      // ignore storage errors
    }
  }, [theme])

  function toggleTheme(event) {
    const next = theme === 'dark' ? 'light' : 'dark'
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (!document.startViewTransition || reduceMotion) {
      setTheme(next)
      return
    }
    const rect = event?.currentTarget?.getBoundingClientRect?.()
    const x = rect ? rect.left + rect.width / 2 : window.innerWidth / 2
    const y = rect ? rect.top + rect.height / 2 : window.innerHeight / 2
    const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y))
    const transition = document.startViewTransition(() => {
      document.documentElement.dataset.theme = next
      flushSync(() => setTheme(next))
    })
    transition.ready.then(() => {
      document.documentElement.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
        { duration: 480, easing: 'cubic-bezier(.22, 1, .36, 1)', pseudoElement: '::view-transition-new(root)' },
      )
    }).catch(() => {})
  }

  useEffect(() => {
    loadDocuments()
    return () => {
      docsRequest.current?.abort()
      uploadRequest.current?.abort()
      for (const request of textRequests.current.values()) request.abort()
      resetRequest.current?.abort()
      const run = live.current
      live.current = null
      releaseVoice(run)
    }
  }, [loadDocuments])

  const openPreview = useCallback((filename, page = null) => {
    previewNonce.current += 1
    setPreviewDoc({ filename, page: page ?? null, nonce: previewNonce.current })
  }, [])

  const handleOpenSource = useCallback(({ filename, page, isGuide }) => {
    if (isGuide) {
      setAboutOpenCount((c) => c + 1)
      aboutDialog.current.showModal()
      return
    }
    openPreview(filename, page)
  }, [openPreview])

  const handleDeleteDoc = useCallback(async (filename) => {
    if (!filename || deletingDoc) return
    setDeletingDoc(filename)
    setError('')
    try {
      const data = await deleteDocument(filename)
      if (Array.isArray(data.documents)) setDocuments(data.documents)
      setPreviewDoc((prev) => (prev?.filename === filename ? null : prev))
      setUploadNotice({ tone: 'ok', text: `Deleted ${filename}.` })
    } catch (failure) {
      setUploadNotice({ tone: 'error', text: failure.message })
      if (!sidebarOpen) setError(failure.message)
    } finally {
      setDeletingDoc('')
    }
  }, [deletingDoc, sidebarOpen])

  function openUploadPicker() {
    if (uploading || resetting) return
    fileInputRef.current?.click()
  }

  async function processUploadFiles(fileList) {
    const files = Array.from(fileList ?? [])
    if (!files.length || uploading) return

    const controller = new AbortController()
    uploadRequest.current = controller
    setUploading(true)
    setError('')
    let indexed = 0
    let warnings = []
    let failures = []

    try {
      for (const file of files) {
        if (controller.signal.aborted) break
        setUploadNotice({ tone: 'info', text: `Reading ${file.name}…` })
        try {
          const data = await uploadDocument(file, controller.signal)
          if (Array.isArray(data.documents)) setDocuments(data.documents)
          setDocumentStatus({ loading: false })
          if (data.document?.status === 'indexed') {
            indexed += 1
          } else {
            warnings.push(`${data.document?.filename || file.name} (${data.document?.status || 'no text'})`)
          }
        } catch (failure) {
          if (controller.signal.aborted) break
          if (failure?.status === 429) triggerRateLimit(failure)
          failures.push(`${file.name}: ${failure.message}`)
        }
      }
      if (!controller.signal.aborted) {
        if (failures.length) {
          const message = failures.join(' ')
          setUploadNotice({ tone: 'error', text: message })
          if (!sidebarOpen) setError(message)
        } else if (warnings.length) {
          setUploadNotice({
            tone: 'warn',
            text: `Added ${warnings.join(', ')}, but found no readable text. Scanned pages have none.`,
          })
        } else if (indexed === 1) {
          setUploadNotice({ tone: 'ok', text: `Added ${files[0].name}. Ready to ask.` })
        } else if (indexed > 1) {
          setUploadNotice({ tone: 'ok', text: `Added ${indexed} files. Ready to ask.` })
        }
      }
    } finally {
      if (uploadRequest.current === controller) uploadRequest.current = null
      setUploading(false)
    }
  }

  async function trySample() {
    if (uploading) return
    try {
      await processUploadFiles([await getSampleFile()])
    } catch (failure) {
      setError(failure.message)
    }
  }

  function handleFileChange(event) {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ''
    void processUploadFiles(files)
  }

  function handleCanvasDragEnter(event) {
    if (!event.dataTransfer?.types?.includes('Files')) return
    event.preventDefault()
    dragDepth.current += 1
    setCanvasDrag(true)
  }

  function handleCanvasDragOver(event) {
    if (!event.dataTransfer?.types?.includes('Files')) return
    event.preventDefault()
  }

  function handleCanvasDragLeave(event) {
    event.preventDefault()
    dragDepth.current = Math.max(0, dragDepth.current - 1)
    if (dragDepth.current === 0) setCanvasDrag(false)
  }

  function handleCanvasDrop(event) {
    event.preventDefault()
    dragDepth.current = 0
    setCanvasDrag(false)
    const files = Array.from(event.dataTransfer?.files ?? [])
    if (files.length) void processUploadFiles(files)
  }

  function finishText(id, controller) {
    if (textRequests.current.get(id) !== controller) return
    textRequests.current.delete(id)
    setPending((previous) => previous.filter((pendingId) => pendingId !== id))
  }

  function send(question, { voice: spoken = false, onDone } = {}) {
    if (!spoken && IS_BROWSER_MODE && live.current) stopVoice()
    const id = session.current
    if (textRequests.current.has(id) || resetRequest.current || cooldownSeconds > 0) return false
    const controller = new AbortController()
    textRequests.current.set(id, controller)
    setError('')
    setPending((previous) => [...previous, id])
    const own = ownKey?.active ? ownKey : null
    // A short answer is easier to listen to, and the day's free voice lasts longer. The local backend has one length.
    const length = spoken || !IS_BROWSER_MODE ? 'short' : settings.answerLength
    if (!own) setQuota(recordChatAttempt(LENGTHS[length].cost))
    addMessage(id, { id: crypto.randomUUID(), role: 'user', text: question, voice: spoken })

    const answering = own
      ? readyServers().then((servers) => ask(question, id, controller.signal, { own, length, servers, approve: approveTool, onStage: setToolStage }))
      : ask(question, id, controller.signal, { length })
    answering
      .then(({ answer, sources }) => {
        setQuota(getQuotaSnapshot())
        if (textRequests.current.get(id) === controller) {
          addMessage(id, { id: crypto.randomUUID(), role: 'assistant', text: answer, sources })
          onDone?.(answer)
        }
      })
      .catch((failure) => {
        setQuota(getQuotaSnapshot())
        if (controller.signal.aborted || session.current !== id) return
        if (failure?.status === 429 && !failure.own) triggerRateLimit(failure)
        else setError(failure.message)
      })
      .finally(() => {
        setToolStage('')
        finishText(id, controller)
        onDone?.('') // does nothing after an answer
        // The server counts a question just after answering it.
        if (!own) setTimeout(() => void refreshShared(), 1500)
      })
    return true
  }

  function stopVoice(issue = '') {
    const run = live.current
    live.current = null
    releaseVoice(run)
    setVoice({ state: issue ? 'Error' : 'Disconnected', active: false })
    setAudioBlocked(false)
    setVoiceIssue(issue)
  }

  function openChat(id) {
    if (resetRequest.current || session.current === id) return
    clearTimeout(confirmClearTimer.current)
    setConfirmClear(false)
    stopVoice()
    setError('')
    select(id)
    setRevision((previous) => previous + 1)
  }

  function handleClearClick() {
    if (!confirmClear) {
      setConfirmClear(true)
      clearTimeout(confirmClearTimer.current)
      confirmClearTimer.current = setTimeout(() => setConfirmClear(false), 4000)
      return
    }
    clearTimeout(confirmClearTimer.current)
    setConfirmClear(false)
    void clearChat()
  }

  async function clearChat() {
    if (resetRequest.current) return
    const id = session.current
    const controller = new AbortController()
    resetRequest.current = controller
    const request = textRequests.current.get(id)
    if (request) {
      request.abort()
      finishText(id, request)
    }
    stopVoice()
    setResetting(true)
    setError('')
    try {
      await resetSession(id, controller.signal)
      clear(id)
      setRevision((previous) => previous + 1)
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure.message)
    } finally {
      if (resetRequest.current === controller) resetRequest.current = null
      setResetting(false)
    }
  }

  // Stop and Done appear where Start voice was, so the second half of a double click must not press them.
  const voiceJustStarted = () => Date.now() - (live.current?.startedAt ?? 0) < 700

  // On the website: one tap, one question. Groq's Whisper writes it down and the device reads the answer.
  async function askByVoice() {
    const run = { controller: new AbortController(), audioTracks: new Set(), controls: {}, startedAt: Date.now() }
    const { signal } = run.controller
    const current = () => live.current === run
    live.current = run
    setVoiceIssue('')
    setError('')
    setVoice({ state: 'Connecting', active: true })
    try {
      unlockSpeech()
      const audio = await recordQuestion({
        signal, controls: run.controls, onListening: () => { if (current()) setVoice({ state: 'Listening', active: true }) },
      })
      if (!current()) return
      setVoice({ state: 'Writing it down', active: true })
      const question = audio && await transcribe(audio, documents.map((doc) => doc.filename), signal)
      if (!current()) return
      if (!question) return stopVoice('I didn’t hear a question. Check your microphone and try again.')
      setVoice({ state: 'Thinking', active: true })
      const answer = await new Promise((resolve) => { if (!send(question, { voice: true, onDone: resolve })) resolve('') })
      if (!current()) return
      if (answer) {
        setVoice({ state: 'Speaking', active: true })
        await readAloud(answer, settings, fetchSpeech, signal)
      }
      if (current()) stopVoice()
    } catch (failure) {
      if (current()) stopVoice(voiceError(failure))
    }
  }

  async function startVoice() {
    if (live.current || resetRequest.current) return
    if (!navigator.mediaDevices?.getUserMedia) {
      stopVoice('This browser can’t record your voice. Type your question, or try another browser.')
      return
    }
    if (IS_BROWSER_MODE) return askByVoice()
    const room = new Room()
    const run = { room, controller: new AbortController(), audioTracks: new Set(), chatId: session.current }
    live.current = run
    setVoiceIssue('')
    setVoice({ state: 'Connecting', active: true })
    const current = () => live.current === run

    room.on(RoomEvent.DataReceived, (bytes, participant, _kind, topic) => {
      if (!current() || topic !== 'voice-rag' || !participant?.isAgent) return
      let event
      try {
        event = JSON.parse(new TextDecoder().decode(bytes))
      } catch {
        return
      }
      if (event.type === 'error') {
        if (!run.ready) {
          stopVoice(event.message)
          return
        }
        setVoice({ state: 'Error', active: true })
        setVoiceIssue(event.message)
      }
      if (event.type === 'state') {
        run.ready = true
        clearTimeout(run.timer)
        setVoice({ state: event.state, active: true })
        if (event.state === 'Thinking') setVoiceIssue('')
      }
      if (event.type === 'transcript' || event.type === 'answer') {
        addMessage(run.chatId, {
          id: event.id, role: event.type === 'transcript' ? 'user' : 'assistant',
          text: event.text, sources: event.sources, voice: true,
        })
      }
    })
    room.on(RoomEvent.TrackSubscribed, (track) => {
      if (current() && track.kind === Track.Kind.Audio) {
        run.audioTracks.add(track)
        const audio = track.attach()
        audio.hidden = true
        document.body.append(audio)
      }
    })
    room.on(RoomEvent.TrackUnsubscribed, (track) => {
      track.detach().forEach((element) => element.remove())
      run.audioTracks.delete(track)
    })
    room.on(RoomEvent.AudioPlaybackStatusChanged, () => {
      if (current()) setAudioBlocked(!room.canPlaybackAudio)
    })
    room.on(RoomEvent.Disconnected, () => {
      if (current()) stopVoice('Voice disconnected. Check LiveKit and start voice again.')
    })
    room.on(RoomEvent.Reconnecting, () => {
      if (current()) setVoice({ state: 'Connecting', active: true })
    })
    room.on(RoomEvent.Reconnected, () => {
      if (current() && run.ready) setVoice({ state: 'Listening', active: true })
    })
    void room.startAudio().catch(() => {
      if (current()) setAudioBlocked(true)
    })

    try {
      const { url, token } = await getVoiceToken(run.chatId, run.controller.signal)
      if (!current()) return
      await room.connect(url, token, { maxRetries: 0, websocketTimeout: 8000, peerConnectionTimeout: 8000 })
      if (!current()) return
      if (!run.ready) {
        run.timer = setTimeout(() => {
          if (current() && !run.ready) stopVoice('The voice worker did not join. Check that it is running.')
        }, 35000)
      }
      const microphone = await createLocalAudioTrack({
        echoCancellation: true, noiseSuppression: true, autoGainControl: true,
      })
      if (!current()) {
        microphone.stop()
        return
      }
      run.microphone = microphone
      await room.localParticipant.publishTrack(microphone, { source: Track.Source.Microphone })
    } catch (failure) {
      if (current()) stopVoice(voiceError(failure))
    }
  }

  const mascotMood = error || voiceIssue || voice.state === 'Error'
    ? 'error'
    : busy || voice.state === 'Thinking'
      ? 'thinking'
      : voice.state === 'Speaking'
        ? 'speaking'
        : voice.state === 'Listening'
          ? 'listening'
          : voice.state === 'Connecting'
            ? 'connecting'
            : 'idle'

  const currentTitle = (messages.find((m) => m.role === 'user')?.text || '').replace(/\s+/g, ' ').trim()

  return (
    <div className={`workspace${sidebarOpen ? ' has-rail' : ''}`} data-theme={theme}>
      <WorkspaceSidebar
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        mascotMood={mascotMood}
        documents={documents}
        documentStatus={documentStatus}
        uploadNotice={uploadNotice}
        onDismissNotice={() => setUploadNotice(null)}
        uploading={uploading}
        resetting={resetting}
        busy={busy}
        chats={chats}
        activeId={activeId}
        theme={theme}
        onNewChat={() => openChat(crypto.randomUUID())}
        onSelectChat={openChat}
        onOpenPalette={() => setPaletteOpen(true)}
        onUploadClick={openUploadPicker}
        onDropFiles={(files) => void processUploadFiles(files)}
        onRetryDocs={() => loadDocuments(false)}
        onPreviewDoc={(filename) => openPreview(filename)}
        onDeleteDoc={(filename) => void handleDeleteDoc(filename)}
        deletingDoc={deletingDoc}
        onOpenAbout={() => {
          setAboutOpenCount((c) => c + 1)
          aboutDialog.current.showModal()
        }}
        onOpenSettings={() => openSettings()}
        onToggleTheme={toggleTheme}
      />
      <main
        ref={mainRef}
        className={`main-panel${!messages.length && !busy && voice.state !== 'Thinking' ? ' is-empty' : ''}`}
        onDragEnter={handleCanvasDragEnter}
        onDragOver={handleCanvasDragOver}
        onDragLeave={handleCanvasDragLeave}
        onDrop={handleCanvasDrop}
      >
        <div className="grid-backdrop" aria-hidden="true">
          <div className="grid-lines" />
        </div>
        {(busy || uploading || resetting || voice.state === 'Thinking') && (
          <div className="top-progress" aria-hidden="true" />
        )}
        {canvasDrag && (
          <div className="canvas-drop-overlay" aria-hidden="true">
            <div className="canvas-drop-card">
              <Upload size={26} />
              <strong>Drop files to add them</strong>
              <small>PDF, PPTX, DOCX, Pages, Markdown, CSV, code &amp; text files</small>
            </div>
          </div>
        )}
        <header className="slim-header">
          <div className="slim-left">
            {!sidebarOpen && (
              <button
                type="button"
                className="slim-btn"
                aria-label="Open sidebar"
                title="Open sidebar"
                onClick={() => setSidebarOpen(true)}
              >
                <PanelLeftOpen size={17} />
              </button>
            )}
            {!sidebarOpen && (
              <span className="slim-wordmark">
                <span className="brand-mark brand-mark-sm"><MascotAvatar mood={mascotMood} size={18} /></span>
                CiteSlip
              </span>
            )}
            {currentTitle && <span className="slim-title">{currentTitle}</span>}
            {!sidebarOpen && <button
              type="button"
              className="slim-source-chip"
              aria-expanded={sidebarOpen}
              onClick={() => setSidebarOpen((prev) => !prev)}
            >
              <BookOpen size={13} aria-hidden="true" />
              <span>{documents.length ? `${documents.length} file${documents.length === 1 ? '' : 's'}` : 'Files'}</span>
            </button>}
          </div>
          <div className="slim-right">
            {messages.length > 0 && (
              <button
                type="button"
                className={`slim-clear${confirmClear ? ' is-armed' : ''}`}
                aria-label={confirmClear ? 'Confirm clear conversation' : 'Clear conversation'}
                onClick={handleClearClick}
                disabled={resetting}
              >
                <Trash2 size={14} aria-hidden="true" />
                <span>{confirmClear ? 'Confirm?' : 'Clear'}</span>
              </button>
            )}
          </div>
        </header>
        <input
          ref={fileInputRef}
          type="file"
          accept={ACCEPTED_FILE_TYPES}
          multiple
          hidden
          onChange={handleFileChange}
        />
        <QuestionLibrary dialogRef={questionDialog} />
        <About dialogRef={aboutDialog} openCount={aboutOpenCount} />
        <ChatWindow activeId={activeId} messages={messages} busy={busy} voiceState={voice.state}
          onPrompt={send} promptsEnabled={!resetting && documents.some((doc) => doc.status === 'indexed')}
          onOpenQuestions={() => questionDialog.current.showModal()}
          onUploadPdf={openUploadPicker} uploading={uploading}
          onTrySample={trySample} hasSample={documents.some((doc) => doc.filename === SAMPLE_NAME)}
          onOpenSource={handleOpenSource}
          autoScrollLong={settings.autoScrollLong}
          stage={toolStage}
          showMascot={settings.showMascot} />
        <div className="input-area">
          {rateLimit && cooldownSeconds > 0 && (
            <div className="rate-limit-banner" role="status" aria-live="polite">
              <Clock size={16} className="rate-limit-icon" aria-hidden="true" />
              <div className="rate-limit-copy">
                <strong>{rateLimit.headline}</strong>
                <span>{rateLimit.detail}</span>
              </div>
              <span className="rate-limit-pill">{cooldownSeconds}s</span>
              <button
                type="button"
                className="rate-limit-dismiss"
                aria-label="Dismiss rate limit notice"
                onClick={(event) => foldAway(event.currentTarget.closest('.rate-limit-banner'), () => setRateLimit(null))}
              >
                <X size={13} aria-hidden="true" />
              </button>
              <span
                className="rate-limit-progress"
                style={{ width: `${Math.min(100, (cooldownSeconds / Math.max(1, rateLimit.duration)) * 100)}%` }}
                aria-hidden="true"
              />
            </div>
          )}
          {error && (
            <div className="error-message" role="alert">
              <span>{error}</span>
              <button type="button" className="error-dismiss" aria-label="Dismiss error" onClick={(event) => foldAway(event.currentTarget.closest('.error-message'), () => setError(''))}>
                <X size={14} aria-hidden="true" />
              </button>
            </div>
          )}
          {storageError && <p className="error-message" role="status">{storageError}</p>}
          {voiceIssue && (
            <div className="error-message" role="alert">
              <span>{voiceIssue}</span>
              <button
                type="button"
                className="error-dismiss"
                aria-label="Dismiss voice error"
                onClick={(event) => foldAway(event.currentTarget.closest('.error-message'), () => {
                  setVoiceIssue('')
                  setVoice((now) => (!now.active && now.state === 'Error' ? { state: 'Disconnected', active: false } : now))
                })}
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
          )}
          <MessageInput
            blocked={busy || resetting}
            cooldownSeconds={cooldownSeconds}
            quota={quota}
            shared={shared}
            onQuotaOpen={refreshShared}
            ownKey={ownKey}
            onUseFree={() => changeOwnKey({ ...ownKey, active: false })}
            onOpenKeySettings={() => openSettings('ai')}
            answerLength={IS_BROWSER_MODE ? settings.answerLength : 'short'}
            onAnswerLength={IS_BROWSER_MODE ? (answerLength) => setSettings((prev) => ({ ...prev, answerLength })) : undefined}
            onSend={send}
            revision={revision}
            mascotMood={mascotMood}
            onUploadPdf={openUploadPicker}
            uploading={uploading}
            enterToSend={settings.enterToSend}
            showMascot={settings.showMascot}
            showShortcuts={settings.showShortcuts}
            voice={(
              <VoiceControl state={voice.state} active={voice.active} start={startVoice}
                stop={() => { if (!voiceJustStarted()) stopVoice() }}
                finish={IS_BROWSER_MODE ? () => { if (!voiceJustStarted()) live.current?.controls.finish?.() } : undefined}
                blocked={resetting || (IS_BROWSER_MODE && (busy || cooldownSeconds > 0))} audioBlocked={audioBlocked}
                hideIdleStatus
                enableAudio={() => live.current?.room.startAudio().catch(() => setAudioBlocked(true))} />
            )}
          />
          <AdSlot placement="banner" theme={theme} />
        </div>
      </main>
      <ToolApproval request={toolRequest} onAnswer={(choice) => toolRequest?.answer(choice)} />
      <DocPreview doc={previewDoc} onClose={() => setPreviewDoc(null)} />
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        documents={documents}
        chats={chats}
        theme={theme}
        resetting={resetting}
        busy={busy}
        onNewChat={() => openChat(crypto.randomUUID())}
        onUploadPdf={openUploadPicker}
        onToggleTheme={(event) => toggleTheme(event)}
        onOpenAbout={() => {
          setAboutOpenCount((c) => c + 1)
          aboutDialog.current.showModal()
        }}
        onOpenSettings={(tab) => openSettings(tab)}
        onStartTour={() => setTourOpen(true)}
        onPreviewDoc={(filename) => openPreview(filename)}
        onSelectChat={openChat}
        onAskPrompt={send}
      />
      <SettingsModal
        open={settingsOpen}
        initialTab={settingsTab}
        onTabChange={setSettingsTab}
        onClose={() => setSettingsOpen(false)}
        onStartTour={() => {
          setSettingsOpen(false)
          setTourOpen(true)
        }}
        settings={settings}
        onChangeSettings={setSettings}
        onResetSettings={() => setSettings({ ...DEFAULT_SETTINGS })}
        ownKey={ownKey}
        onChangeOwnKey={changeOwnKey}
        freeLeft={shared?.left ?? null}
        mcpStatus={mcpStatus}
        onConnectMcp={connectMcp}
        mcpServers={mcpServers}
        onChangeMcpServers={setMcpServers}
        theme={theme}
        onToggleTheme={toggleTheme}
        chats={chats}
        documentsCount={documents.length}
      />
      <ProductTour
        open={tourOpen}
        onClose={() => setTourOpen(false)}
        onEnsureSidebar={(next) => setSidebarOpen(next)}
      />
    </div>
  )
}
