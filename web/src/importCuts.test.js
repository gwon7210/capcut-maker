import { describe, expect, test } from 'vitest'
import { parseCutFile } from './importCuts'

describe('parseCutFile — JSON', () => {
  test('parses {cuts: [...]} shape', () => {
    const text = JSON.stringify({
      cuts: [
        { start: 12.5, end: 14.2, text: '필러' },
        { start: 3.0, end: 4.0 },
      ],
    })
    expect(parseCutFile(text, 30)).toEqual([
      { start: 3.0, end: 4.0, text: '' },
      { start: 12.5, end: 14.2, text: '필러' },
    ])
  })

  test('parses {stumbles: [...]} and bare array shapes', () => {
    const span = { start: 1, end: 2, text: 'x' }
    expect(parseCutFile(JSON.stringify({ stumbles: [span] }), 30)).toEqual([
      { start: 1, end: 2, text: 'x' },
    ])
    expect(parseCutFile(JSON.stringify([span]), 30)).toEqual([
      { start: 1, end: 2, text: 'x' },
    ])
  })

  test('clamps to duration and drops invalid spans', () => {
    const text = JSON.stringify({
      cuts: [
        { start: -1, end: 2 },
        { start: 25, end: 99 },
        { start: 5, end: 5 },
        { start: 8, end: 7 },
        { start: 40, end: 50 },
      ],
    })
    expect(parseCutFile(text, 30)).toEqual([
      { start: 0, end: 2, text: '' },
      { start: 25, end: 30, text: '' },
    ])
  })

  test('accepts markdown-fenced JSON (chat AI output)', () => {
    const text =
      '```json\n' + JSON.stringify({ cuts: [{ start: 1, end: 2 }] }) + '\n```'
    expect(parseCutFile(text, 30)).toEqual([{ start: 1, end: 2, text: '' }])
  })

  test('rejects JSON without any span array', () => {
    expect(() => parseCutFile('{"hello": 1}', 30)).toThrow()
  })
})

describe('parseCutFile — SRT', () => {
  const SRT = `1
00:00:05,500 --> 00:00:07,250
음... 어...

2
00:01:10,000 --> 00:01:12,900
같은 문장 반복
`

  test('parses srt blocks with comma millis', () => {
    expect(parseCutFile(SRT, 120)).toEqual([
      { start: 5.5, end: 7.25, text: '음... 어...' },
      { start: 70.0, end: 72.9, text: '같은 문장 반복' },
    ])
  })

  test('accepts dot millisecond separator', () => {
    const srt = '1\n00:00:01.000 --> 00:00:02.500\nx\n'
    expect(parseCutFile(srt, 30)).toEqual([{ start: 1, end: 2.5, text: 'x' }])
  })

  test('throws on unrecognized text', () => {
    expect(() => parseCutFile('그냥 아무 텍스트', 30)).toThrow()
  })
})
