// Conversions between "keep" spans (what stays in the final cut) and
// "cut" spans (silences shown as red regions on the waveform).
// All spans are { start, end } in seconds within [0, duration].

export function normalizeCuts(cuts, duration) {
  const clamped = cuts
    .map((c) => ({
      start: Math.max(0, c.start),
      end: Math.min(duration, c.end),
    }))
    .filter((c) => c.end > c.start)
    .sort((a, b) => a.start - b.start)

  const merged = []
  for (const c of clamped) {
    const last = merged[merged.length - 1]
    if (last && c.start <= last.end) {
      last.end = Math.max(last.end, c.end)
    } else {
      merged.push({ ...c })
    }
  }
  return merged
}

export function keepsToCuts(keeps, duration) {
  const cuts = []
  let cursor = 0
  for (const k of [...keeps].sort((a, b) => a.start - b.start)) {
    if (k.start > cursor) cuts.push({ start: cursor, end: k.start })
    cursor = Math.max(cursor, k.end)
  }
  if (cursor < duration) cuts.push({ start: cursor, end: duration })
  return cuts
}

export function cutsToKeeps(cuts, duration) {
  return keepsToCuts(normalizeCuts(cuts, duration), duration)
}

// If time t falls inside a cut, return the position where playback should
// resume (past all chained/overlapping cuts); null when t is playable.
export function skipTarget(t, cuts, duration) {
  for (const c of normalizeCuts(cuts, duration)) {
    if (t >= c.start && t < c.end) return c.end
  }
  return null
}
