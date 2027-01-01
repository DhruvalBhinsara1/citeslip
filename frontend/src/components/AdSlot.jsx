import { useState } from 'react'
import { Megaphone, X } from 'lucide-react'

const ADS_ENABLED = import.meta.env.VITE_ADS_ENABLED === 'true'
const AD_PREVIEW = import.meta.env.VITE_AD_PREVIEW === 'true'

/**
 * Reusable, zero-CLS ad / sponsor slot for CiteSlip.
 *
 * Placement modes:
 * - "sidebar": Compact rail card (240x100) above the Settings footer — ideal for
 *   EthicalAds, Carbon Ads, or a non-adult native banner.
 * - "banner": Responsive horizontal banner (max 728x90 desktop, 320x50 mobile)
 *   beneath the composer — kept clear of answers and typing controls.
 *
 * Renders nothing unless VITE_ADS_ENABLED=true (live network) or VITE_AD_PREVIEW=true
 * (local layout preview). Replace the inner mount point with your approved network's
 * non-adult banner tag (preferably inside a sandboxed iframe for isolation).
 */
export default function AdSlot({ placement = 'banner', className = '', dismissible = true }) {
  const [dismissed, setDismissed] = useState(false)

  if (dismissed || (!ADS_ENABLED && !AD_PREVIEW)) return null

  const isSidebar = placement === 'sidebar'
  const sizeLabel = isSidebar ? '240 × 100' : '728 × 90 · 320 × 50 mobile'

  return (
    <aside
      className={`ad-slot ad-slot--${placement}${className ? ` ${className}` : ''}`}
      data-ad-placement={placement}
      data-ad-mode={ADS_ENABLED ? 'live' : 'preview'}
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
            aria-label="Hide ad slot"
            title="Hide ad"
            onClick={() => setDismissed(true)}
          >
            <X size={11} aria-hidden="true" />
          </button>
        )}
      </div>

      {ADS_ENABLED ? (
        <div
          className="ad-slot-mount"
          data-ad-slot={placement}
          data-ea-publisher={import.meta.env.VITE_AD_PUBLISHER_ID || undefined}
          data-ea-type={isSidebar ? 'image' : 'text'}
        />
      ) : (
        <div className="ad-slot-placeholder">
          <strong>{isSidebar ? 'Sponsor card ready' : 'Banner ad slot ready'}</strong>
          <span>{sizeLabel} · non-adult network</span>
        </div>
      )}
    </aside>
  )
}
