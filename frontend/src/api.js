import { cleanLength, LENGTHS } from '../shared/answer.js'
import {
  deleteLocalDocument,
  getLocalAbout,
  getLocalDocumentBlobUrl,
  getLocalDocumentText,
  listLocalDocuments,
  retrieveLocalExcerpts,
  uploadLocalDocument,
} from './localLibrary'
import { askWithOwnKey } from './ownKey'
import { syncQuotaFromHeaders } from './rateQuota'

export const IS_BROWSER_MODE = import.meta.env.VITE_STORAGE_MODE === 'browser'
export const API_URL = IS_BROWSER_MODE
  ? (typeof window !== 'undefined' ? window.location.origin : '')
  : (import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000').replace(/\/$/, '')

const browserHistory = new Map()

function pushBrowserTurn(sessionId, question, answer) {
  const list = browserHistory.get(sessionId) || []
  list.push([question, answer])
  if (list.length > 5) list.splice(0, list.length - 5)
  browserHistory.set(sessionId, list)
}

export class ApiError extends Error {
  constructor(message, { status = 0, retryAfter = 0, scope = '' } = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.retryAfter = retryAfter
    this.scope = scope
  }
}

async function parseResponse(response, { trackQuota = false } = {}) {
  if (trackQuota) syncQuotaFromHeaders(response.headers, response.status)
  let data = null
  try {
    data = await response.json()
  } catch {
    if (!response.ok) {
      throw new ApiError('The request could not be completed.', { status: response.status })
    }
    throw new ApiError('Received an unexpected response from the backend.', { status: response.status })
  }
  if (!response.ok) {
    let message = typeof data?.detail === 'string' ? data.detail : 'The request could not be completed.'
    const rawRetry = Number(response.headers.get('Retry-After'))
    const retryAfter = Number.isFinite(rawRetry) && rawRetry > 0 ? Math.min(300, Math.ceil(rawRetry)) : 0
    const scope = response.headers.get('X-RateLimit-Scope') || ''
    if (response.status === 429 && retryAfter > 0 && !/\bsecond|\bminute/i.test(message)) {
      message = `${message} Try again in ${retryAfter} second${retryAfter === 1 ? '' : 's'}.`
    }
    throw new ApiError(message, { status: response.status, retryAfter, scope })
  }
  if (!data || typeof data !== 'object') {
    throw new ApiError('Received an unexpected response from the backend.', { status: response.status })
  }
  return data
}

async function request(path, body, signal, options) {
  let response
  try {
    response = await fetch(API_URL + path, {
      ...(body && {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
      signal,
    })
  } catch (error) {
    if (error.name === 'AbortError') throw error
    throw new Error(
      IS_BROWSER_MODE
        ? 'Could not reach the CiteSlip API. Check your connection and try again.'
        : 'Could not reach the local backend. Check that it is running.',
    )
  }
  return parseResponse(response, options)
}

// The answer as an MP3, in the clear voice.
export async function fetchSpeech(text, signal) {
  const response = await fetch(API_URL + '/api/speak', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }), signal })
  if (!response.ok) throw new ApiError('That voice is not available.', { status: response.status })
  return response.arrayBuffer()
}

export async function transcribe(audio, filenames, signal) {
  let response
  try {
    response = await fetch(API_URL + '/api/transcribe', { method: 'POST', headers: { 'Content-Type': audio.type, 'X-Expected-Words': encodeURIComponent(filenames.join(', ').slice(0, 300)) }, body: audio, signal })
  } catch (error) {
    if (error.name === 'AbortError') throw error
    throw new Error('Could not reach CiteSlip. Check your connection and try again.')
  }
  return (await parseResponse(response)).text || ''
}

export async function uploadDocument(file, signal) {
  if (IS_BROWSER_MODE) {
    return uploadLocalDocument(file)
  }
  let response
  try {
    response = await fetch(API_URL + '/documents/upload', {
      method: 'POST',
      headers: {
        'Content-Type': file.type || 'application/octet-stream',
        'X-Filename': encodeURIComponent(file.name),
      },
      body: file,
      signal,
    })
  } catch (error) {
    if (error.name === 'AbortError') throw error
    throw new Error('Could not reach the local backend. Check that it is running.')
  }
  return parseResponse(response)
}

export async function deleteDocument(filename, signal) {
  if (IS_BROWSER_MODE) {
    return deleteLocalDocument(filename)
  }
  let response
  try {
    response = await fetch(`${API_URL}/documents/${encodeURIComponent(filename)}`, {
      method: 'DELETE',
      signal,
    })
  } catch (error) {
    if (error.name === 'AbortError') throw error
    throw new Error('Could not reach the local backend. Check that it is running.')
  }
  return parseResponse(response)
}

export async function getHealth(signal) {
  if (IS_BROWSER_MODE) {
    return request('/api/health', null, signal)
  }
  return request('/health', null, signal)
}

export async function listDocuments(signal) {
  if (IS_BROWSER_MODE) {
    const documents = await listLocalDocuments()
    return { documents }
  }
  return request('/documents', null, signal)
}

// Opens a PDF at the cited page, fitted to the panel, without the browser's thumbnail strip.
const pdfView = (filename, page) => (/\.pdf$/i.test(filename) ? `#page=${encodeURIComponent(page ?? 1)}&view=FitH&navpanes=0` : '')

export function getDocumentUrl(filename, page) {
  const base = `${API_URL}/documents/${encodeURIComponent(filename)}/file`
  return `${base}${pdfView(filename, page)}`
}

export async function resolveDocumentPreviewUrl(filename, page) {
  if (IS_BROWSER_MODE) {
    const blobUrl = await getLocalDocumentBlobUrl(filename)
    return { url: `${blobUrl}${pdfView(filename, page)}`, revoke: () => URL.revokeObjectURL(blobUrl) }
  }
  return { url: getDocumentUrl(filename, page), revoke: null }
}

export async function getDocumentText(filename, signal) {
  if (IS_BROWSER_MODE) {
    return getLocalDocumentText(filename)
  }
  return request(`/documents/${encodeURIComponent(filename)}/text`, null, signal)
}

export async function getAbout(signal) {
  if (IS_BROWSER_MODE) {
    return getLocalAbout()
  }
  return request('/about', null, signal)
}

export async function ask(question, sessionId, signal, { own, length: wanted, ...tools } = {}) {
  if (IS_BROWSER_MODE) {
    const length = cleanLength(wanted)
    const recent = browserHistory.get(sessionId) || []
    const excerpts = await retrieveLocalExcerpts(question, recent, LENGTHS[length].excerpts)
    const result = own
      ? await askWithOwnKey(own, { question, excerpts, recent, length }, { ...tools, signal })
      : await request(`/api/chat?length=${length}`, {
        question,
        excerpts,
        recent_conversation: recent,
      }, signal, { trackQuota: true })
    pushBrowserTurn(sessionId, question, result.answer)
    return result
  }
  return request('/chat', { question, session_id: sessionId }, signal, { trackQuota: true })
}

export async function resetSession(sessionId, signal) {
  if (IS_BROWSER_MODE) {
    browserHistory.delete(sessionId)
    return { status: 'ok' }
  }
  return request('/session/reset', { session_id: sessionId }, signal)
}

export const getVoiceToken = (sessionId, signal) => {
  return request('/livekit/token', { session_id: sessionId }, signal)
}

// Questions the whole site has left today. Only the hosted app shares a limit.
export async function getSharedLimits() {
  if (!IS_BROWSER_MODE) return null
  try {
    const response = await fetch('/api/limits')
    return response.ok ? await response.json() : null
  } catch {
    return null
  }
}

export const SAMPLE_NAME = 'Rainwater guide.pdf'

export async function getSampleFile() {
  const response = await fetch('/sample.pdf')
  if (!response.ok) throw new ApiError('The sample could not be loaded. Try again.', { status: response.status })
  return new File([await response.blob()], SAMPLE_NAME, { type: 'application/pdf' })
}
