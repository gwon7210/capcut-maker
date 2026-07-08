import { describe, expect, test } from 'vitest'
import { formatTick, rulerTicks } from './ruler'

describe('rulerTicks', () => {
  test('short file in a wide view uses a fine step', () => {
    const ticks = rulerTicks(18, 1000) // ~55 px/s
    const minors = ticks.filter((t) => !t.major)
    expect(ticks.length).toBeGreaterThan(10)
    // step chosen so minor spacing >= 8px: 0.2s * 55px = 11px OK
    const step = ticks[1].t - ticks[0].t
    expect(step * (1000 / 18)).toBeGreaterThanOrEqual(8)
    expect(minors.length).toBeGreaterThan(0)
  })

  test('long file in a narrow view uses a coarse step', () => {
    const ticks = rulerTicks(1200, 600) // 20-min video, 0.5 px/s
    const step = ticks[1].t - ticks[0].t
    expect(step).toBeGreaterThanOrEqual(15)
    expect(step * (600 / 1200)).toBeGreaterThanOrEqual(8)
  })

  test('major ticks are every 5th minor and start at 0', () => {
    const ticks = rulerTicks(60, 600)
    expect(ticks[0]).toEqual({ t: 0, major: true })
    const step = ticks[1].t - ticks[0].t
    for (const tick of ticks) {
      const idx = Math.round(tick.t / step)
      expect(tick.major).toBe(idx % 5 === 0)
    }
  })

  test('zooming in (wider px) makes the step finer', () => {
    const coarse = rulerTicks(60, 600)
    const fine = rulerTicks(60, 6000)
    const stepCoarse = coarse[1].t - coarse[0].t
    const stepFine = fine[1].t - fine[0].t
    expect(stepFine).toBeLessThan(stepCoarse)
  })

  test('ticks never exceed duration', () => {
    const ticks = rulerTicks(17.8, 900)
    expect(ticks[ticks.length - 1].t).toBeLessThanOrEqual(17.8)
  })
})

describe('formatTick', () => {
  test('formats minutes and seconds', () => {
    expect(formatTick(0)).toBe('00:00')
    expect(formatTick(65)).toBe('01:05')
    expect(formatTick(600)).toBe('10:00')
  })

  test('shows fractional seconds for sub-second steps', () => {
    expect(formatTick(2.5)).toBe('00:02.5')
  })

  test('includes hours past 60 minutes', () => {
    expect(formatTick(3725)).toBe('1:02:05')
  })
})
