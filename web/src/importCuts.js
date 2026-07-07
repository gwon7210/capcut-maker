// Parse a user-provided cut list (spans to DELETE) from a chat AI's output.
// Accepts JSON ({cuts|stumbles: [...]} or a bare array) and SRT subtitles.
// Returns sorted, clamped [{start, end, text}] in seconds.

const SRT_TIME =
  /(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})/

function toSeconds(h, m, s, ms) {
  return (
    Number(h) * 3600 +
    Number(m) * 60 +
    Number(s) +
    Number(ms.padEnd(3, '0')) / 1000
  )
}

function cleanSpans(raw, duration) {
  const spans = []
  for (const item of raw) {
    const start = Math.max(0, Number(item.start))
    const end = Math.min(duration, Number(item.end))
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue
    if (end <= start || start >= duration) continue
    spans.push({ start, end, text: String(item.text ?? '') })
  }
  spans.sort((a, b) => a.start - b.start)
  return spans
}

function tryJson(text, duration) {
  // Chat AIs often wrap JSON in markdown fences
  const stripped = text
    .replace(/^\s*```[a-z]*\s*/i, '')
    .replace(/\s*```\s*$/, '')
    .trim()
  if (!stripped.startsWith('{') && !stripped.startsWith('[')) return null
  let data
  try {
    data = JSON.parse(stripped)
  } catch {
    return null
  }
  const raw = Array.isArray(data) ? data : (data.cuts ?? data.stumbles)
  if (!Array.isArray(raw)) {
    throw new Error(
      'JSON에서 컷 배열을 찾지 못했습니다. {"cuts": [{"start", "end"}]} 형식이어야 합니다.',
    )
  }
  return cleanSpans(raw, duration)
}

function trySrt(text, duration) {
  const raw = []
  const blocks = text.split(/\n\s*\n/)
  for (const block of blocks) {
    const lines = block.split('\n')
    const timeIdx = lines.findIndex((l) => SRT_TIME.test(l))
    if (timeIdx === -1) continue
    const m = lines[timeIdx].match(SRT_TIME)
    raw.push({
      start: toSeconds(m[1], m[2], m[3], m[4]),
      end: toSeconds(m[5], m[6], m[7], m[8]),
      text: lines
        .slice(timeIdx + 1)
        .join(' ')
        .trim(),
    })
  }
  if (raw.length === 0) return null
  return cleanSpans(raw, duration)
}

export function parseCutFile(text, duration) {
  const json = tryJson(text, duration)
  if (json !== null) return json
  const srt = trySrt(text, duration)
  if (srt !== null) return srt
  throw new Error(
    '형식을 인식하지 못했습니다. JSON({"cuts": [...]}) 또는 SRT 형식으로 넣어주세요.',
  )
}
