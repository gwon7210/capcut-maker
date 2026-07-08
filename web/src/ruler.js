// Time-ruler tick generation for the timeline bar.

const STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800]
const MIN_TICK_PX = 8

// Ticks for a ruler rendering `duration` seconds across `width` pixels.
// Minor ticks are spaced >= MIN_TICK_PX apart; every 5th tick is major
// (gets a time label).
export function rulerTicks(duration, width) {
  if (duration <= 0 || width <= 0) return []
  const pxPerSec = width / duration
  const step =
    STEPS.find((s) => s * pxPerSec >= MIN_TICK_PX) ?? STEPS[STEPS.length - 1]
  const ticks = []
  for (let i = 0; i * step <= duration; i++) {
    ticks.push({ t: i * step, major: i % 5 === 0 })
  }
  return ticks
}

export function formatTick(t) {
  const h = Math.floor(t / 3600)
  const m = Math.floor((t % 3600) / 60)
  const s = t % 60
  const frac = Math.round((s % 1) * 10)
  const ss =
    frac > 0
      ? `${String(Math.floor(s)).padStart(2, '0')}.${frac}`
      : String(Math.floor(s)).padStart(2, '0')
  const mm = String(m).padStart(2, '0')
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}
