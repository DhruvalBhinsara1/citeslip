import { useRef, useState } from 'react'
import { KeyRound, Loader2 } from 'lucide-react'
import { cleanBaseUrl, listModels, providerOf, PROVIDERS, testKey } from '../ownKey'

// A sensible first choice from whatever the service offers; the visitor can pick another.
const pickModel = (models) => [/gpt-oss-20b/, /flash-lite/, /flash/, /mini/, /small/, /chat/]
  .map((re) => models.find((m) => re.test(m))).find(Boolean) || models[0] || ''

export default function AiKeySettings({ ownKey, onChange, freeLeft }) {
  const [editing, setEditing] = useState(!ownKey)
  const [provider, setProvider] = useState(ownKey?.provider || 'groq')
  const [url, setUrl] = useState(ownKey?.provider === 'other' ? ownKey.url : '')
  const [key, setKey] = useState('')
  const [shown, setShown] = useState(false)
  const [models, setModels] = useState(null)
  const [model, setModel] = useState('')
  const [remember, setRemember] = useState(false)
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState('')
  const check = useRef(0)
  const service = PROVIDERS.find((p) => p.id === provider)
  const other = provider === 'other'

  function startOver() {
    check.current += 1
    setChecking(false)
    setModels(null)
    setModel('')
    setError('')
  }

  async function checkKey(event) {
    event.preventDefault()
    const base = other ? cleanBaseUrl(url) : service.url
    if (!base) return setError('Enter an https:// address, or http://localhost for a model on your own computer.')
    if (!other && !key.trim()) return setError(`Paste your ${service.name} key first.`)
    const run = ++check.current
    setChecking(true)
    setError('')
    try {
      const list = await listModels({ provider, url: base, key: key.trim() })
      if (run !== check.current) return undefined
      setModels(list)
      setModel(pickModel(list))
    } catch (failure) {
      if (run !== check.current) return undefined
      // Some services have no model list. Let the visitor type the name.
      if (other && ![401, 403].includes(failure.status)) setModels([])
      else setError(failure.message)
    }
    setChecking(false)
    return undefined
  }

  async function save(event) {
    event.preventDefault()
    if (!model.trim()) return setError('Choose a model.')
    const next = { provider, url: other ? cleanBaseUrl(url) : service.url, key: key.trim(), model: model.trim(), remember, active: true }
    const run = ++check.current
    setChecking(true)
    setError('')
    try {
      await testKey(next)
    } catch (failure) {
      if (run !== check.current) return undefined
      setChecking(false)
      return setError(failure.message)
    }
    if (run !== check.current) return undefined
    const saved = onChange(next)
    setChecking(false)
    if (!saved) return setError('That couldn’t be saved. Check the details.')
    setKey('')
    setShown(false)
    startOver()
    setEditing(false)
    return undefined
  }

  if (ownKey && !editing) {
    const name = ownKey.provider === 'other' ? new URL(ownKey.url).host : providerOf(ownKey).name
    return (
      <div className="settings-section">
        <fieldset className="ai-choice">
          <legend>Who answers your questions?</legend>
          <label>
            <input type="radio" name="ai-choice" checked={!ownKey.active} onChange={() => onChange({ ...ownKey, active: false })} />
            <span><strong>CiteSlip, free</strong><small>{freeLeft != null ? `${freeLeft} questions left today, shared by everyone.` : 'A daily number of questions, shared by everyone.'}</small></span>
          </label>
          <label>
            <input type="radio" name="ai-choice" checked={ownKey.active} onChange={() => onChange({ ...ownKey, active: true })} />
            <span><strong>Your {name} key</strong><small>{ownKey.model}. Your own limits and costs apply.</small></span>
          </label>
        </fieldset>
        <p className="settings-help">{ownKey.remember ? 'The key is saved in this browser.' : 'The key is forgotten when you close this tab.'} It goes straight to {name}, never to CiteSlip.</p>
        <div className="settings-toolbar">
          <button type="button" className="settings-btn" onClick={() => { setProvider(ownKey.provider); setEditing(true) }}>Change</button>
          <button type="button" className="settings-btn" onClick={() => { onChange(null); setEditing(true) }}>Remove key</button>
        </div>
      </div>
    )
  }

  return (
    <div className="settings-section">
      <div className="settings-callout">
        <KeyRound size={16} aria-hidden="true" />
        <div>
          <strong>Optional: answer with your own AI key</strong>
          <p>CiteSlip is free without one. With your own key you don’t share the daily limit, and you can use MCP servers. The key goes straight from this browser to the service you choose, never to CiteSlip.</p>
        </div>
      </div>
      <form className="settings-card ai-form" onSubmit={models ? save : checkKey}>
        <div>
          <label className="settings-field-label" htmlFor="ai-provider">Service</label>
          <select id="ai-provider" className="settings-input" value={provider} onChange={(e) => { setProvider(e.target.value); setKey(''); startOver() }}>
            {PROVIDERS.map((p) => <option key={p.id} value={p.id}>{p.name}{p.id === 'other' ? ' (OpenAI-compatible)' : ''}</option>)}
          </select>
        </div>
        {other && (
          <div>
            <label className="settings-field-label" htmlFor="ai-url">Address</label>
            <input id="ai-url" className="settings-input" type="url" placeholder="https://example.com/v1" value={url} onChange={(e) => { setUrl(e.target.value); startOver() }} />
          </div>
        )}
        <div>
          <label className="settings-field-label" htmlFor="ai-key">
            {other ? 'API key, if it needs one' : 'API key'}
            {service.keys && <a href={service.keys} target="_blank" rel="noopener noreferrer">Get a key from {service.name}</a>}
          </label>
          <div className="ai-key-field">
            <input id="ai-key" className="settings-input" type={shown ? 'text' : 'password'} autoComplete="off" spellCheck={false} value={key} onChange={(e) => { setKey(e.target.value); startOver() }} />
            <button type="button" aria-pressed={shown} aria-label={shown ? 'Hide key' : 'Show key'} onClick={() => setShown(!shown)}>{shown ? 'Hide' : 'Show'}</button>
          </div>
        </div>
        {models && (
          <>
            <div>
              <label className="settings-field-label" htmlFor="ai-model">Model</label>
              {models.length ? (
                <select id="ai-model" className="settings-input" value={model} onChange={(e) => setModel(e.target.value)}>
                  {models.map((m) => <option key={m}>{m}</option>)}
                </select>
              ) : (
                <input id="ai-model" className="settings-input" placeholder="Model name" value={model} onChange={(e) => setModel(e.target.value)} />
              )}
            </div>
            <label className="ai-remember">
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
              <span>Remember the key on this device. Leave this off on a shared computer.</span>
            </label>
          </>
        )}
        {error && <p className="settings-error" role="alert">{error}</p>}
        <div className="settings-card-actions">
          <span />
          <div className="settings-card-right">
            {ownKey && <button type="button" className="settings-btn is-subtle" onClick={() => { startOver(); setKey(''); setEditing(false) }}>Cancel</button>}
            <button type="submit" className="settings-btn is-primary" disabled={checking}>
              {checking ? <><Loader2 size={14} className="spin" aria-hidden="true" /> Checking</> : models ? 'Use this key' : 'Next'}
            </button>
          </div>
        </div>
      </form>
    </div>
  )
}
