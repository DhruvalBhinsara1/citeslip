import { memo, useEffect, useRef, useState } from 'react'

// Original outlined square-pixel Book mascot for CiteSlip.
// Uses CiteSlip's soft Groq Orange (#FE5E2A) cover, crisp white page edge,
// bookmark ribbon, and deep espresso-rust outline (#7C2306).
const INK = '#7C2306'
const SUN = '#FE5E2A'
const SUN_SHADE = '#E04714'
const PAPER = '#FFFFFF'
const PAGE_SHADE = '#ECEAE4'
const BLUSH = '#F5B8A8'
const HEART = '#C21807'
const LIVE = '#0F9D58'

const bodyPixelCache = new Map()

function buildBodyPixels({ eyes = 'n', arms = 'down', legs = 'stand', antennaGlow = false, blush = false }) {
  const cacheKey = `${eyes}|${arms}|${legs}|${antennaGlow ? 1 : 0}|${blush ? 1 : 0}`
  const cached = bodyPixelCache.get(cacheKey)
  if (cached) return cached
  const pixels = new Map()
  const put = (c, r, color) => pixels.set(`${c},${r}`, color)

  // Bookmark ribbon peeking out the top of the book (cols 10..11)
  put(10, 0, antennaGlow ? HEART : INK)
  put(11, 0, antennaGlow ? HEART : INK)
  put(10, 1, antennaGlow ? PAPER : PAPER)
  put(11, 1, antennaGlow ? PAPER : SUN_SHADE)

  // Outlined hardcover book body (cols 3..13, rows 1..11)
  for (let r = 1; r <= 11; r++) {
    for (let c = 3; c <= 13; c++) {
      // Slightly rounded top-left & bottom-left corners
      if ((r === 1 || r === 11) && (c === 3 || c === 13)) continue
      const isBorder = r === 1 || r === 11 || c === 3 || c === 13
      if (isBorder) {
        // Keep bookmark ribbon peeking cleanly through top border
        if (r === 1 && (c === 10 || c === 11)) continue
        put(c, r, INK)
      } else if (r === 9) {
        // Thin ink crease separating cover from stacked pages
        put(c, r, c === 4 ? SUN_SHADE : INK)
      } else if (r === 10) {
        // Crisp stacked white pages at the bottom of the book
        put(c, r, c === 4 ? SUN_SHADE : (c % 2 === 0 ? PAGE_SHADE : PAPER))
      } else if (c === 4) {
        // Shaded book spine
        put(c, r, SUN_SHADE)
      } else if (c === 5) {
        // Crisp vertical spine groove
        put(c, r, r % 3 === 0 ? INK : SUN_SHADE)
      } else if (r === 2 && (c === 6 || c === 7)) {
        // Subtle glossy cover highlight
        put(c, r, PAPER)
      } else if (r === 8) {
        // Subtle lower cover bevel shade
        put(c, r, SUN_SHADE)
      } else {
        put(c, r, SUN)
      }
    }
  }

  // Arms (outlined stubs attached to sides)
  if (arms === 'up') {
    for (const r of [3, 4, 5, 6]) {
      put(1, r, INK); put(2, r, r === 3 ? INK : SUN)
      put(14, r, r === 3 ? INK : SUN); put(15, r, INK)
    }
    put(1, 7, INK); put(2, 7, INK); put(14, 7, INK); put(15, 7, INK)
  } else if (arms === 'wave') {
    put(1, 6, INK); put(2, 6, SUN); put(1, 7, INK); put(2, 7, INK)
    put(14, 3, INK); put(15, 3, INK); put(14, 4, SUN); put(15, 4, INK)
    put(14, 5, SUN); put(15, 5, INK); put(14, 6, INK); put(15, 6, INK)
  } else if (arms === 'hold') {
    put(1, 6, INK); put(2, 6, SUN); put(1, 7, INK); put(2, 7, INK)
    put(14, 5, INK); put(15, 5, INK); put(14, 6, SUN); put(15, 6, INK)
  } else {
    put(1, 6, INK); put(2, 6, SUN); put(1, 7, INK); put(2, 7, INK)
    put(14, 6, SUN); put(15, 6, INK); put(14, 7, INK); put(15, 7, INK)
  }

  // Two sturdy ink feet below the book
  const feet = {
    stand: [[5, 2], [6, 2], [10, 2], [11, 2]],
    walkA: [[5, 2], [6, 2], [10, 1], [11, 1]],
    walkB: [[5, 1], [6, 1], [10, 2], [11, 2]],
    tuck: [[5, 1], [6, 1], [10, 1], [11, 1]],
  }[legs] ?? [[5, 2], [6, 2], [10, 2], [11, 2]]
  for (const [c, h] of feet) {
    for (let r = 12; r < 12 + h; r++) put(c, r, INK)
  }

  // Expressive eyes centered on the front cover (cols 6..12, rows 4..7)
  const eyeMap = {
    n: [[7, 5], [7, 6], [11, 5], [11, 6]],
    l: [[6, 5], [6, 6], [10, 5], [10, 6]],
    r: [[8, 5], [8, 6], [12, 5], [12, 6]],
    u: [[7, 4], [7, 5], [11, 4], [11, 5]],
    d: [[7, 6], [7, 7], [11, 6], [11, 7]],
    blink: [[7, 6], [11, 6]],
    shut: [[6, 6], [7, 6], [10, 6], [11, 6]],
    happy: [[6, 6], [7, 5], [8, 6], [10, 6], [11, 5], [12, 6]],
    wide: [[7, 4], [7, 5], [7, 6], [11, 4], [11, 5], [11, 6]],
  }[eyes] ?? [[7, 5], [7, 6], [11, 5], [11, 6]]
  for (const [c, r] of eyeMap) put(c, r, INK)

  if (blush) {
    put(6, 7, BLUSH)
    put(12, 7, BLUSH)
  }

  const result = [...pixels.entries()].map(([key, color]) => {
    const [c, r] = key.split(',').map(Number)
    return { c, r, color }
  })
  bodyPixelCache.set(cacheKey, result)
  return result
}

function PixelProp({ rows, palette, size, className = '' }) {
  const width = rows[0].length
  const height = rows.length
  return (
    <svg
      className={`mascot-prop ${className}`}
      viewBox={`0 0 ${width} ${height}`}
      width={width * size}
      height={height * size}
      shapeRendering="crispEdges"
      aria-hidden="true"
    >
      {rows.map((row, r) =>
        [...row].map((ch, c) =>
          palette[ch] ? (
            <rect key={`${c}-${r}`} x={c} y={r} width="1.03" height="1.03" fill={palette[ch]} />
          ) : null,
        ),
      )}
    </svg>
  )
}

const HEART_ROWS = ['.rr.rr.', 'rrrrrrr', 'rrrrrrr', '.rrrrr.', '..rrr..', '...r...']
const SPARK_ROWS = ['..y..', '..y..', 'yy.yy', '..y..', '..y..']
const BANG_ROWS = ['.kkk.', 'kwwwk', 'kwkwk', 'kwkwk', 'kwwwk', 'kwkwk', 'kwwwk', '.kkk.', '..k..']
const PAGE_ROWS = ['kkkkk.', 'kwwwkk', 'kwllwk', 'kwwwwk', 'kwllwk', 'kwwwwk', 'kkkkkk']
const WAVE_ROWS = ['...g.', '.g.g.', '.g.g.', 'g..g.']

function buildDotsRows(count) {
  const pattern = ['kk', 'kk..kk', 'kk..kk..kk'][Math.max(0, Math.min(2, count - 1))]
  return [pattern, pattern]
}

export const MascotAvatar = memo(function MascotAvatar({ mood = 'idle', size = 28 }) {
  const eyes = mood === 'thinking' ? 'wide' : mood === 'happy' ? 'happy' : mood === 'error' ? 'shut' : 'n'
  const arms = mood === 'speaking' ? 'wave' : mood === 'thinking' ? 'hold' : 'down'
  const pixels = buildBodyPixels({
    eyes,
    arms,
    legs: 'stand',
    antennaGlow: mood === 'thinking' || mood === 'speaking',
    blush: mood === 'happy' || mood === 'speaking',
  })
  return (
    <svg
      className="pixel-sprite"
      viewBox="0 0 17 14"
      width={size}
      height={Math.round((size * 14) / 17)}
      shapeRendering="crispEdges"
      aria-hidden="true"
    >
      {pixels.map(({ c, r, color }) => (
        <rect key={`${c}-${r}`} x={c} y={r} width="1.04" height="1.04" fill={color} />
      ))}
    </svg>
  )
})

export default function PixelMascot({ mood = 'idle', typingOffset = 0, isTyping = false }) {
  const [blinking, setBlinking] = useState(false)
  const [petted, setPetted] = useState(false)
  const [hovered, setHovered] = useState(false)
  const [step, setStep] = useState(0)
  const [dustKey, setDustKey] = useState(0)
  const [facingLeft, setFacingLeft] = useState(false)
  const prevOffset = useRef(typingOffset)
  const petTimer = useRef(null)

  useEffect(() => () => clearTimeout(petTimer.current), [])

  useEffect(() => {
    if (typingOffset < prevOffset.current - 0.01) setFacingLeft(true)
    else if (typingOffset > prevOffset.current + 0.01) setFacingLeft(false)
    prevOffset.current = typingOffset
  }, [typingOffset])

  useEffect(() => {
    let blinkTimer
    let openTimer
    const schedule = () => {
      const delay = 2200 + Math.random() * 2800
      blinkTimer = setTimeout(() => {
        setBlinking(true)
        openTimer = setTimeout(() => {
          setBlinking(false)
          schedule()
        }, 140)
      }, delay)
    }
    schedule()
    return () => {
      clearTimeout(blinkTimer)
      clearTimeout(openTimer)
    }
  }, [])

  const activeTick = isTyping || mood === 'thinking' || mood === 'listening' || mood === 'speaking' || mood === 'connecting'
  useEffect(() => {
    if (!activeTick) return
    const interval = setInterval(() => setStep((s) => (s + 1) % 6), mood === 'thinking' ? 240 : 280)
    return () => clearInterval(interval)
  }, [activeTick, mood])

  function handlePet() {
    clearTimeout(petTimer.current)
    setPetted(true)
    setDustKey((k) => k + 1)
    petTimer.current = setTimeout(() => setPetted(false), 950)
  }

  let eyes = 'n'
  let arms = 'down'
  let legs = 'stand'
  let blush = false
  let antennaGlow = false
  let prop = null

  if (petted) {
    eyes = 'happy'
    arms = 'up'
    legs = 'tuck'
    blush = true
    antennaGlow = true
    prop = (
      <PixelProp
        key={`heart-${dustKey}`}
        rows={HEART_ROWS}
        palette={{ r: HEART }}
        size={3}
        className="mascot-prop-heart"
      />
    )
  } else if (mood === 'error') {
    eyes = 'wide'
    arms = 'up'
    prop = <PixelProp rows={BANG_ROWS} palette={{ k: INK, w: PAPER }} size={2.5} className="mascot-prop-bang" />
  } else if (mood === 'thinking') {
    eyes = step % 2 === 0 ? 'r' : 'u'
    arms = 'hold'
    legs = step % 2 === 0 ? 'walkA' : 'walkB'
    antennaGlow = true
    prop = (
      <span className="mascot-prop-cluster">
        <PixelProp rows={PAGE_ROWS} palette={{ k: INK, w: PAPER, l: '#D6D6D2' }} size={2.6} className="mascot-prop-page" />
        <PixelProp rows={buildDotsRows((step % 3) + 1)} palette={{ k: INK }} size={3} className="mascot-prop-dots" />
      </span>
    )
  } else if (mood === 'connecting') {
    eyes = 'u'
    arms = 'wave'
    legs = step % 2 === 0 ? 'walkA' : 'walkB'
    antennaGlow = step % 2 === 0
    prop = <PixelProp rows={buildDotsRows((step % 3) + 1)} palette={{ k: INK }} size={3} className="mascot-prop-dots" />
  } else if (mood === 'speaking') {
    eyes = step % 3 === 0 ? 'happy' : 'n'
    arms = 'wave'
    legs = step % 2 === 0 ? 'walkA' : 'walkB'
    blush = true
    antennaGlow = true
    prop = <PixelProp rows={WAVE_ROWS} palette={{ g: INK }} size={3} className="mascot-prop-spark" />
  } else if (mood === 'listening') {
    eyes = blinking ? 'blink' : 'wide'
    arms = 'down'
    antennaGlow = true
    prop = <PixelProp rows={SPARK_ROWS} palette={{ y: LIVE }} size={3} className="mascot-prop-spark" />
  } else if (isTyping) {
    eyes = 'd'
    arms = 'down'
    legs = step % 2 === 0 ? 'walkA' : 'walkB'
  } else if (hovered) {
    eyes = 'happy'
    arms = 'wave'
    blush = true
    antennaGlow = true
    prop = <PixelProp rows={SPARK_ROWS} palette={{ y: INK }} size={2.6} className="mascot-prop-spark" />
  } else if (blinking) {
    eyes = 'blink'
  }

  const pixels = buildBodyPixels({ eyes, arms, legs, antennaGlow, blush })
  const stateLabel = petted
    ? 'Happy!'
    : mood === 'thinking'
      ? 'Reading documents'
      : mood === 'listening'
        ? 'Listening'
        : mood === 'speaking'
          ? 'Speaking'
          : mood === 'connecting'
            ? 'Connecting'
            : mood === 'error'
              ? 'Error'
              : 'Pet book mascot'

  const walkPct = 4 + Math.max(0, Math.min(1, typingOffset)) * 72
  const flipSide = walkPct > 52

  return (
    <div
      className={`mascot-perch mood-${petted ? 'petted' : mood}${isTyping ? ' is-typing' : ''}${flipSide ? ' is-right' : ''}`}
      style={{ '--mascot-x': `${walkPct}%` }}
    >
      <button
        type="button"
        className="mascot-button"
        onClick={handlePet}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        aria-label={`CiteSlip book mascot (${stateLabel})`}
        title={stateLabel}
      >
        <span className="mascot-stage">
          {prop}
          <span className={`mascot-flip${facingLeft && isTyping ? ' is-flipped' : ''}`}>
            <svg
              className="pixel-sprite mascot-body"
              viewBox="0 0 17 14"
              width="51"
              height="42"
              shapeRendering="crispEdges"
              aria-hidden="true"
            >
              {pixels.map(({ c, r, color }) => (
                <rect key={`${c}-${r}`} x={c} y={r} width="1.04" height="1.04" fill={color} />
              ))}
            </svg>
          </span>
          {dustKey > 0 && (
            <span key={dustKey} className="mascot-dust" aria-hidden="true">
              <i /><i /><i /><i />
            </span>
          )}
        </span>
      </button>
      {(mood === 'thinking' || mood === 'listening' || mood === 'speaking' || mood === 'connecting') && (
        <span className="mascot-tag" aria-hidden="true">
          {mood === 'thinking' ? 'READING' : mood === 'speaking' ? 'SPEAKING' : mood === 'listening' ? 'LISTENING' : 'CONNECTING'}
        </span>
      )}
    </div>
  )
}
