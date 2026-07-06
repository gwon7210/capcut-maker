import { describe, expect, test } from 'vitest'
import { cutsToKeeps, keepsToCuts, normalizeCuts } from './spans'

describe('keepsToCuts', () => {
  test('gaps between keeps become cuts', () => {
    expect(
      keepsToCuts(
        [
          { start: 0, end: 10 },
          { start: 20, end: 30 },
        ],
        30,
      ),
    ).toEqual([{ start: 10, end: 20 }])
  })

  test('keeps not touching file edges produce edge cuts', () => {
    expect(keepsToCuts([{ start: 5, end: 25 }], 30)).toEqual([
      { start: 0, end: 5 },
      { start: 25, end: 30 },
    ])
  })

  test('no keeps means everything is cut', () => {
    expect(keepsToCuts([], 30)).toEqual([{ start: 0, end: 30 }])
  })
})

describe('cutsToKeeps', () => {
  test('inverts cuts back to keeps', () => {
    expect(cutsToKeeps([{ start: 10, end: 20 }], 30)).toEqual([
      { start: 0, end: 10 },
      { start: 20, end: 30 },
    ])
  })

  test('round-trips with keepsToCuts', () => {
    const keeps = [
      { start: 2, end: 10 },
      { start: 12.5, end: 29 },
    ]
    expect(cutsToKeeps(keepsToCuts(keeps, 30), 30)).toEqual(keeps)
  })

  test('no cuts keeps the whole file', () => {
    expect(cutsToKeeps([], 30)).toEqual([{ start: 0, end: 30 }])
  })
})

describe('cutsToKeeps with mixed cut kinds', () => {
  test('overlapping silence and stumble cuts merge into one gap', () => {
    const silence = [{ start: 5, end: 8 }]
    const stumble = [{ start: 7, end: 10, type: 'repeat', text: '그 그' }]
    const manual = [{ id: 'r1', start: 20, end: 22 }]
    expect(cutsToKeeps([...silence, ...stumble, ...manual], 30)).toEqual([
      { start: 0, end: 5 },
      { start: 10, end: 20 },
      { start: 22, end: 30 },
    ])
  })
})

describe('normalizeCuts', () => {
  test('sorts, clamps and merges overlapping cuts', () => {
    expect(
      normalizeCuts(
        [
          { start: 18, end: 35 },
          { start: -2, end: 5 },
          { start: 4, end: 10 },
        ],
        30,
      ),
    ).toEqual([
      { start: 0, end: 10 },
      { start: 18, end: 30 },
    ])
  })

  test('drops empty or inverted cuts', () => {
    expect(normalizeCuts([{ start: 10, end: 10 }], 30)).toEqual([])
  })
})
