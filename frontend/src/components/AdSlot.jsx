import { useEffect, useRef, useState } from 'react'
import { Megaphone, X } from 'lucide-react'

const IS_BROWSER_HOSTED = import.meta.env.VITE_STORAGE_MODE === 'browser'
const ADS_EXPLICIT = import.meta.env.VITE_ADS_ENABLED
const AD_PREVIEW = import.meta.env.VITE_AD_PREVIEW === 'true'

// Public non-adult Adsterra display banner tag (website 6333190, unit 33232388).
// Adult/erotic campaigns are disabled and locked in the Adsterra dashboard.
// Runs inside a sandboxed iframe WITHOUT allow-same-origin so the third-party
// script cannot access CiteSlip's IndexedDB documents, localStorage, or DOM.
const RAW_BANNER_KEY = (import.meta.env.VITE_ADSTERRA_BANNER_KEY || '53487cfec193842551a844294e642979').trim()
const BANNER_728X90_KEY = /^[A-Za-z0-9]{16,64}$/.test(RAW_BANNER_KEY) ? RAW_BANNER_KEY : '53487cfec193842551a844294e642979'
const BANNER_728X90_SRC = `https://bauval.org/22/${encodeURIComponent(BANNER_728X90_KEY)}`

const BANNER_WIDTH = 728
const BANNER_HEIGHT = 90

function buildBannerSrcDoc(isDark) {
  const bg = isDark ? '#151514' : '#FFF4EE'
  const fg = isDark ? '#A19F97' : '#684E44'
  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="color-scheme" content="${isDark ? 'dark' : 'light'}" />
    <style>
      html, body {
        margin: 0;
        padding: 0;
        width: ${BANNER_WIDTH}px;
        height: ${BANNER_HEIGHT}px;
        overflow: hidden;
        background: ${bg};
        color: ${fg};
        display: flex;
        align-items: center;
        justify-content: center;
      }
      iframe {
        background: transparent !important;
        border: 0 !important;
      }
    </style>
  </head>
  <body>
    <script>
      atOptions = {
        'key': '${BANNER_728X90_KEY}',
        'format': 'iframe',
        'height': ${BANNER_HEIGHT},
        'width': ${BANNER_WIDTH},
        'params': {}
      };
    </script>
    <script data-cfasync="false" src="${BANNER_728X90_SRC}"></script>
  </body>
</html>`
}

const BANNER_SRCDOC_LIGHT = buildBannerSrcDoc(false)
const BANNER_SRCDOC_DARK = buildBannerSrcDoc(true)

function shouldRenderSlot(placement) {
  if (AD_PREVIEW) return true
  if (ADS_EXPLICIT === 'false') return false
  if (placement === 'banner') return ADS_EXPLICIT === 'true' || IS_BROWSER_HOSTED
  return false
}

/**
 * Reusable, zero-CLS, origin-isolated ad / sponsor slot for CiteSlip.
 */
export default function AdSlot({ placement = 'banner', className = '', dismissible = true, theme = 'light' }) {
  const [dismissed, setDismissed] = useState(false)
  const [scale, setScale] = useState(1)
  const stageRef = useRef(null)

  const liveBanner = !AD_PREVIEW && placement === 'banner' && (ADS_EXPLICIT === 'true' || (ADS_EXPLICIT !== 'false' && IS_BROWSER_HOSTED))
  const visible = !dismissed && shouldRenderSlot(placement)
  const isDark = theme === 'dark'

  useEffect(() => {
    if (!visible || !liveBanner) return undefined
    const el = stageRef.current
    if (!el) return undefined
    const update = () => {
      const available = el.clientWidth
      if (available > 0) {
        setScale(Math.min(1, available / BANNER_WIDTH))
      }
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

  const isSidebar = placement === 'sidebar'
  const sizeLabel = isSidebar ? '240 × 100' : '728 × 90 · non-adult'
  const scaledHeight = Math.round(BANNER_HEIGHT * scale)

  return (
    <aside
      className={`ad-slot ad-slot--${placement}${className ? ` ${className}` : ''}`}
      data-ad-placement={placement}
      data-ad-mode={liveBanner ? 'live' : 'preview'}
      aria-label="Sponsored"
    >
      <div className="ad-slot-head">
        <span className="ad-slot-label">
          <Megaphone size={11} aria-hidden="true" />
          <span>Sponsored</span>
        </span>
        {dismissible && (
          <button
            type="button"
            className="ad-slot-close"
            aria-label="Hide ad"
            title="Hide ad"
            onClick={() => setDismissed(true)}
          >
            <X size={11} aria-hidden="true" />
          </button>
        )}
      </div>

      {liveBanner ? (
        <div
          ref={stageRef}
          className="ad-slot-stage"
          style={{ height: `${scaledHeight}px` }}
        >
          <iframe
            key={isDark ? 'dark' : 'light'}
            title="Sponsored banner"
            className="ad-slot-frame"
            width={BANNER_WIDTH}
            height={BANNER_HEIGHT}
            srcDoc={isDark ? BANNER_SRCDOC_DARK : BANNER_SRCDOC_LIGHT}
            sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
            referrerPolicy="strict-origin-when-cross-origin"
            loading="lazy"
            style={{
              width: `${BANNER_WIDTH}px`,
              height: `${BANNER_HEIGHT}px`,
              transform: `scale(${scale})`,
              colorScheme: isDark ? 'dark' : 'light',
            }}
          />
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
