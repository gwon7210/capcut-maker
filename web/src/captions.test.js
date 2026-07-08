import { describe, expect, test } from 'vitest'
import { buildCaptions, captionAt } from './captions'

const w = (word, start, end) => ({ word, start, end })

describe('buildCaptions', () => {
  test('groups consecutive words into one line', () => {
    const caps = buildCaptions([
      w('안녕하세요', 0.5, 1.2),
      w('오늘은', 1.3, 1.8),
      w('테스트입니다', 1.9, 2.6),
    ])
    expect(caps).toEqual([
      { start: 0.5, end: 2.6, text: '안녕하세요 오늘은 테스트입니다' },
    ])
  })

  test('splits on silence gaps', () => {
    const caps = buildCaptions([
      w('안녕하세요', 0.5, 1.2),
      w('반갑습니다', 3.0, 3.8), // 1.8s gap
    ])
    expect(caps).toHaveLength(2)
    expect(caps[0].text).toBe('안녕하세요')
    expect(caps[1]).toEqual({ start: 3.0, end: 3.8, text: '반갑습니다' })
  })

  test('splits when a line grows too long', () => {
    const words = []
    for (let i = 0; i < 20; i++) {
      words.push(w('열두글자쯤되는단어입니다', i * 0.5, i * 0.5 + 0.4))
    }
    const caps = buildCaptions(words)
    expect(caps.length).toBeGreaterThan(1)
    for (const c of caps) expect(c.text.length).toBeLessThanOrEqual(60)
  })

  test('empty input', () => {
    expect(buildCaptions([])).toEqual([])
  })
})

describe('captionAt', () => {
  const caps = [
    { start: 0.5, end: 2.6, text: 'A' },
    { start: 5.0, end: 7.0, text: 'B' },
  ]

  test('returns the caption covering t (with slack)', () => {
    expect(captionAt(caps, 1.0).text).toBe('A')
    expect(captionAt(caps, 6.9).text).toBe('B')
    expect(captionAt(caps, 2.7).text).toBe('A') // 0.3s lingering slack
  })

  test('returns null in silence', () => {
    expect(captionAt(caps, 4.0)).toBeNull()
    expect(captionAt(caps, 10)).toBeNull()
  })
})
