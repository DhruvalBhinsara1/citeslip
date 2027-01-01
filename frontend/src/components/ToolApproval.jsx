import { useEffect, useRef } from 'react'

/* Asks before an MCP tool runs, and shows exactly what would be sent. Closing it means no. */
export default function ToolApproval({ request, onAnswer }) {
  const dialog = useRef(null)
  const no = useRef(null)
  useEffect(() => {
    const el = dialog.current
    if (request && !el.open) el.showModal()
    if (request) no.current?.focus()
    if (!request && el.open) el.close()
  }, [request])

  // Keeps the last request on screen while the dialog fades out.
  const last = useRef(null)
  if (request) last.current = request
  const shown = request || last.current
  const args = shown ? Object.entries(shown.args) : []
  return (
    <dialog ref={dialog} className="tool-approval" aria-labelledby="tool-approval-title" onCancel={(event) => { event.preventDefault(); onAnswer('no') }}>
      {shown && (
        <>
          <h2 id="tool-approval-title">Let {shown.server.name} help with this?</h2>
          <p>CiteSlip wants to use <strong>{shown.tool.title || shown.tool.name}</strong>. {shown.tool.annotations?.readOnlyHint === true ? 'The server says it only reads information.' : 'It may change something, so check it first.'}</p>
          <h3>What it will send</h3>
          {args.length ? (
            <dl>{args.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{typeof value === 'string' ? value : JSON.stringify(value)}</dd></div>)}</dl>
          ) : <p>Nothing besides the request itself.</p>}
          <div className="tool-approval-actions">
            <button type="button" className="settings-btn is-subtle" onClick={() => onAnswer('always')}>Always allow {shown.server.name}</button>
            <button ref={no} type="button" className="settings-btn" onClick={() => onAnswer('no')}>Don’t allow</button>
            <button type="button" className="settings-btn is-primary" onClick={() => onAnswer('once')}>Allow once</button>
          </div>
        </>
      )}
    </dialog>
  )
}
