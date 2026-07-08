// Build subtitle lines from Whisper's word-level timestamps.

const MAX_GAP = 0.8 // silence that starts a new line (s)
const MAX_CHARS = 40 // soft cap per line
const LINGER = 0.3 // keep a line on screen briefly after it ends (s)

export function buildCaptions(words) {
  const captions = []
  let current = null
  for (const w of words) {
    const text = w.word.trim()
    if (!text) continue
    const tooFar = current && w.start - current.end > MAX_GAP
    const tooLong = current && current.text.length + text.length + 1 > MAX_CHARS
    if (!current || tooFar || tooLong) {
      current = { start: w.start, end: w.end, text }
      captions.push(current)
    } else {
      current.text += ` ${text}`
      current.end = w.end
    }
  }
  return captions
}

export function captionAt(captions, t) {
  return (
    captions.find((c) => t >= c.start && t <= c.end + LINGER) ?? null
  )
}
