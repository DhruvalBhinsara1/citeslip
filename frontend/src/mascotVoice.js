// The mascot's voice: clear speech, squeezed the way a 16-bit console stored its sounds.
export const MASCOT = { pitch: 1.14, hz: 15000, bits: 5, echo: 0.1 }

/* Takes and returns mono samples (-1 to 1) at the same rate. Higher pitch also means slightly faster. */
export function mascotVoice(input, rate, { pitch, hz, bits, echo } = MASCOT) {
  // 1. Fewer samples a second, and a higher pitch. Averaging first keeps harsh whistles out.
  const ratio = (rate * pitch) / hz
  const low = new Float32Array(Math.floor(input.length / ratio))
  for (let i = 0; i < low.length; i += 1) {
    const from = Math.floor(i * ratio)
    const to = Math.max(from + 1, Math.floor((i + 1) * ratio))
    let sum = 0
    for (let j = from; j < to; j += 1) sum += input[j] || 0
    low[i] = sum / (to - from)
  }
  // 2. Every 16 samples share one volume, and each sample keeps only a few steps of it.
  const steps = 2 ** (bits - 1) - 1
  for (let start = 0; start < low.length; start += 16) {
    const block = low.subarray(start, start + 16)
    const peak = block.reduce((most, v) => Math.max(most, Math.abs(v)), 0)
    if (peak) block.forEach((v, i) => { block[i] = (Math.round((v / peak) * steps) / steps) * peak })
  }
  // 3. Back to the normal rate, joined with straight lines, plus a small room echo.
  const delay = Math.round(rate * 0.065)
  const out = new Float32Array(Math.floor((low.length * rate) / hz) + delay * 2)
  let loudest = 0
  for (let i = 0; i < out.length; i += 1) {
    const at = (i * hz) / rate
    const n = Math.floor(at)
    const a = low[n] || 0
    out[i] = a + ((low[n + 1] || 0) - a) * (at - n) + (i >= delay ? out[i - delay] * echo : 0)
    loudest = Math.max(loudest, Math.abs(out[i]))
  }
  return loudest ? out.map((v) => (v / loudest) * 0.85) : out
}
