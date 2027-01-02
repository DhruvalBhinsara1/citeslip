import { useEffect, useRef, useState } from 'react'

/* Keeps something on screen while it fades out. While `closing`, give it the `fade-away` class and `inert`. */
export function useFadeOut(open, ms = 170) {
  const [shown, setShown] = useState(open)
  useEffect(() => {
    if (open) {
      setShown(true)
      return undefined
    }
    const timer = setTimeout(() => setShown(false), ms)
    return () => clearTimeout(timer)
  }, [open, ms])
  return { mounted: open || shown, closing: shown && !open }
}

/* Closes an open panel on Escape, or on a click outside `wrap`. */
export function useDismiss(open, wrap, close) {
  const latest = useRef(close)
  latest.current = close
  useEffect(() => {
    if (!open) return undefined
    const outside = (event) => {
      if (wrap.current && !wrap.current.contains(event.target)) latest.current()
    }
    const esc = (event) => {
      if (event.key === 'Escape') latest.current()
    }
    document.addEventListener('pointerdown', outside)
    window.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', outside)
      window.removeEventListener('keydown', esc)
    }
  }, [open, wrap])
}

/* Fades a card while its neighbours glide into its space, then calls done, which should remove it. */
export function foldAway(el, done, ms = 260) {
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const style = getComputedStyle(el)
  const gap = parseFloat(getComputedStyle(el.parentElement).rowGap) || 0
  const space = el.offsetHeight + parseFloat(style.marginTop) + gap
  el.style.pointerEvents = 'none'
  el.animate(
    calm ? { opacity: 0 } : { opacity: [1, 0, 0], marginBottom: [style.marginBottom, `${-space}px`] },
    { duration: calm ? 140 : ms, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', fill: 'forwards' },
  ).onfinish = done
}
