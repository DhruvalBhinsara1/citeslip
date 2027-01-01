import { useCallback, useEffect, useRef, useState } from 'react'
import { Briefcase, Code2, Coffee, Globe, Mail, X } from 'lucide-react'
import { getAbout } from '../api'
import { GuideSkeleton } from './Skeleton'

const CREATOR_LINKS = [
  { label: 'Buy me a coffee', href: 'https://buymeacoffee.com/dhruvalbhinsara', icon: Coffee },
  { label: 'Portfolio', href: 'https://dhruvalbhinsara.vercel.app/', icon: Globe },
  { label: 'GitHub', href: 'https://github.com/DhruvalBhinsara1', icon: Code2 },
  { label: 'LinkedIn', href: 'https://linkedin.com/in/dhruvalbhinsara/', icon: Briefcase },
  { label: 'Email', href: 'mailto:dhruvalbhinsara460@gmail.com', icon: Mail },
]

export default function About({ dialogRef, openCount = 0 }) {
  const [guide, setGuide] = useState({ loading: true })
  const requestRef = useRef(null)
  const pointerDownOnBackdrop = useRef(false)
  const lastOpenCount = useRef(openCount)
  const hasLoaded = Boolean(guide.sections)

  const loadGuide = useCallback(() => {
    requestRef.current?.abort()
    const controller = new AbortController()
    requestRef.current = controller
    setGuide({ loading: true })
    getAbout(controller.signal)
      .then(({ sections }) => {
        if (!controller.signal.aborted) setGuide({ sections })
      })
      .catch((error) => {
        if (!controller.signal.aborted) setGuide({ error: error.message })
      })
  }, [])

  useEffect(() => {
    loadGuide()
    return () => requestRef.current?.abort()
  }, [loadGuide])

  useEffect(() => {
    if (openCount !== lastOpenCount.current) {
      lastOpenCount.current = openCount
      if (!hasLoaded && !guide.loading) {
        loadGuide()
      }
    }
  }, [openCount, hasLoaded, guide.loading, loadGuide])

  return (
    <dialog
      ref={dialogRef}
      className="question-library"
      aria-labelledby="about-title"
      onPointerDown={(event) => {
        pointerDownOnBackdrop.current = event.target === dialogRef.current
      }}
      onClick={(event) => {
        if (pointerDownOnBackdrop.current && event.target === dialogRef.current) {
          dialogRef.current.close()
        }
        pointerDownOnBackdrop.current = false
      }}
    >
      <div className="question-library-shell">
        <header className="question-library-header">
          <h2 id="about-title">About CiteSlip</h2>
          <button type="button" className="workspace-button question-close" aria-label="Close about"
            onClick={() => dialogRef.current.close()}><X size={18} /></button>
        </header>
        <div className="question-results about-content">
          <div className="creator-card">
            <div className="creator-meta">
              <span className="creator-kicker">Built by</span>
              <strong>Dhruval Bhinsara</strong>
              <span className="creator-role">
                Founder &amp; Lead Engineer ·{' '}
                <a
                  href="https://sariv-web.vercel.app/"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  SARIV
                </a>
              </span>
            </div>
            <nav className="creator-links" aria-label="Creator links">
              {CREATOR_LINKS.map(({ label, href, icon: Icon }) => (
                <a
                  key={label}
                  href={href}
                  target={href.startsWith('http') ? '_blank' : undefined}
                  rel={href.startsWith('http') ? 'noopener noreferrer' : undefined}
                  className="creator-link"
                >
                  <Icon size={13} aria-hidden="true" />
                  <span>{label}</span>
                </a>
              ))}
            </nav>
          </div>
          {guide.loading && <GuideSkeleton count={4} />}
          {guide.error && (
            <div className="dialog-error-row">
              <p role="alert">{guide.error}</p>
              <button type="button" className="workspace-button" onClick={loadGuide}>Retry</button>
            </div>
          )}
          {guide.sections?.map(({ title, body }) => (
            <section key={title}>
              <h3>{title}</h3>
              <p>{body}</p>
            </section>
          ))}
        </div>
      </div>
    </dialog>
  )
}
