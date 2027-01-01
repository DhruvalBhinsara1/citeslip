import { useEffect, useRef, useState } from 'react'
import { Coffee, Megaphone, X } from 'lucide-react'
import { foldAway } from '../motion'

const IS_BROWSER_HOSTED = import.meta.env.VITE_STORAGE_MODE === 'browser'
const ADS_EXPLICIT = import.meta.env.VITE_ADS_ENABLED
const AD_PREVIEW = import.meta.env.VITE_AD_PREVIEW === 'true'

// Separate-origin Cloudflare Worker hosting ONLY the non-adult Adsterra 728x90 tag
// (website 6333190, unit 33232388). Adult/erotic campaigns are OFF & locked.
// Different origin guarantees Adsterra cannot touch CiteSlip's IndexedDB PDFs,
// localStorage, or DOM — while still getting its own real origin so creatives fill.
const AD_FRAME_ORIGIN = (import.meta.env.VITE_AD_FRAME_URL || 'https://citeslip-ads.ai-mcp-server.workers.dev').replace(/\/$/, '')
export const SUPPORT_URL = 'https://buymeacoffee.com/dhruvalbhinsara'

const BANNER_WIDTH = 728
const BANNER_HEIGHT = 90

// Keep the separate-origin Adsterra iframe code intact, turned OFF by default
// until a clean brand-safe network / custom domain is ready. Set
// VITE_ADS_ENABLED=true to re-enable the live ad frame at any time.
const AD_FRAME_ENABLED = ADS_EXPLICIT === 'true'

function shouldRenderSlot(placement) {
  if (AD_PREVIEW) return true
  if (ADS_EXPLICIT === 'false') return false
  if (placement === 'banner') return AD_FRAME_ENABLED || IS_BROWSER_HOSTED
  return false
}

/**
 * Zero-CLS, cross-origin-isolated sponsor banner with a clean first-party
 * Buy Me a Coffee card (Adsterra iframe kept intact, disabled by default).
 */
export default function AdSlot({ placement = 'banner', className = '', dismissible = true, theme = 'light' }) {
  const [dismissed, setDismissed] = useState(false)
  const [containerWidth, setContainerWidth] = useState(0)
  const stageRef = useRef(null)

  const liveBanner = !AD_PREVIEW && placement === 'banner' && shouldRenderSlot(placement)
  const showAdFrame = liveBanner && AD_FRAME_ENABLED
  const visible = !dismissed && shouldRenderSlot(placement)
  const isDark = theme === 'dark'

  useEffect(() => {
    if (!visible || !showAdFrame) return undefined
    const el = stageRef.current
    if (!el) return undefined
    const update = () => {
      if (el.clientWidth > 0) setContainerWidth(el.clientWidth)
    }
    update()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update)
      return () => window.removeEventListener('resize', update)
    }
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [visible, liveBanner])

  if (!visible) return null

  const close = (event) => foldAway(event.currentTarget.closest('[data-slot]'), () => setDismissed(true), 380)
  if (liveBanner && !showAdFrame) {
    return (
      <aside className="support-line" data-slot={placement} aria-label="Support CiteSlip">
        <span>CiteSlip is free. <a href={SUPPORT_URL} target="_blank" rel="noopener noreferrer">Buy me a coffee</a><i> to help cover the AI costs</i></span>
        {dismissible && (
          <button type="button" className="ad-slot-close" aria-label="Hide this" title="Hide this" onClick={close}>
            <X size={13} aria-hidden="true" />
          </button>
        )}
      </aside>
    )
  }

  const isSidebar = placement === 'sidebar'
  const sizeLabel = isSidebar ? '240 × 100' : '728 × 90 · non-adult'
  const fitsDesktopBanner = showAdFrame && containerWidth >= 520
  const scale = Math.min(1, containerWidth / BANNER_WIDTH)
  const scaledHeight = fitsDesktopBanner ? Math.round(BANNER_HEIGHT * scale) : 64
  const frameSrc = `${AD_FRAME_ORIGIN}/?theme=${isDark ? 'dark' : 'light'}`

  return (
    <aside
      className={`sponsor-wrap sponsor-wrap--${placement}${className ? ` ${className}` : ''}`}
      data-slot={placement}
      aria-label="Support CiteSlip"
    >
      <div className="ad-slot-head">
        <span className="ad-slot-label">
          <Megaphone size={11} aria-hidden="true" />
          <span>{showAdFrame ? 'Sponsored · Keeps CiteSlip free' : 'Support CiteSlip'}</span>
        </span>
        <div className="ad-slot-head-actions">
          {showAdFrame && (
            <a
              href={SUPPORT_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="sponsor-coffee-mini"
            >
              <Coffee size={11} aria-hidden="true" />
              <span>Buy me a coffee</span>
            </a>
          )}
          {dismissible && (
            <button
              type="button"
              className="ad-slot-close"
              aria-label="Hide banner"
              title="Hide banner"
              onClick={close}
            >
              <X size={11} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {liveBanner ? (
        <div
          ref={stageRef}
          className="ad-slot-stage"
          style={{ height: `${scaledHeight}px` }}
        >
          <div className="sponsor-fallback">
            <div className="sponsor-fallback-copy">
              <strong>Keep CiteSlip free &amp; private</strong>
              <span>CiteSlip doesn’t store your PDFs. Tips help cover API costs.</span>
            </div>
            <a
              href={SUPPORT_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="sponsor-coffee-btn"
            >
              <Coffee size={14} aria-hidden="true" />
              <span>Buy me a coffee</span>
            </a>
          </div>
          {fitsDesktopBanner && (
            <iframe
              key={isDark ? 'dark' : 'light'}
              title="Sponsor banner"
              className="ad-slot-frame is-overlay"
              width={BANNER_WIDTH}
              height={BANNER_HEIGHT}
              src={frameSrc}
              sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
              referrerPolicy="strict-origin-when-cross-origin"
              loading="lazy"
              style={{
                width: `${BANNER_WIDTH}px`,
                height: `${BANNER_HEIGHT}px`,
                transform: `translate(-50%, -50%) scale(${scale})`,
                colorScheme: isDark ? 'dark' : 'light',
              }}
            />
          )}
        </div>
      ) : (
        <div className="ad-slot-placeholder">
          <strong>{isSidebar ? 'Sponsor card ready' : 'Banner ad slot ready'}</strong>
          <span>{sizeLabel}</span>
        </div>
      )}
    </aside>
  )
}
