import { useEffect, useRef, useState } from 'react'
import WaveSurfer from 'wavesurfer.js'
import RegionsPlugin from 'wavesurfer.js/dist/plugins/regions.esm.js'
import { formatTick, rulerTicks } from '../ruler'
import { normalizeCuts, skipTarget } from '../spans'

export const KIND_COLORS = {
  silence: 'rgba(255, 80, 80, 0.35)',
  stumble: 'rgba(168, 85, 247, 0.4)',
  import: 'rgba(45, 212, 191, 0.35)',
  manual: 'rgba(245, 158, 11, 0.4)',
}

const KIND_SELECTED_COLORS = {
  silence: 'rgba(255, 80, 80, 0.6)',
  stumble: 'rgba(168, 85, 247, 0.65)',
  import: 'rgba(45, 212, 191, 0.6)',
  manual: 'rgba(245, 158, 11, 0.65)',
}

export function kindOfRegionId(id) {
  if (id.startsWith('silence-')) return 'silence'
  if (id.startsWith('stumble-')) return 'stumble'
  if (id.startsWith('import-')) return 'import'
  return 'manual'
}

export function formatTime(t) {
  const m = Math.floor(t / 60)
  const s = (t % 60).toFixed(1).padStart(4, '0')
  return `${m}:${s}`
}

// regions/regionsVersion: cut regions to display; when regionsVersion changes
// the wavesurfer regions are rebuilt from props. In between, wavesurfer is the
// source of truth and edits flow up through onRegionsChange as
// [{id, start, end}] (id prefix encodes the cut kind).
export default function WaveformEditor({
  audioUrl,
  peaks,
  duration,
  regions,
  regionsVersion,
  onRegionsChange,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
}) {
  const containerRef = useRef(null)
  const wsRef = useRef(null)
  const regionsRef = useRef(null)
  const selectedRef = useRef(null)
  const syncingRef = useRef(false)
  // The wavesurfer event handlers are bound once at mount; keep the latest
  // callback in a ref so they never call a stale closure.
  const onRegionsChangeRef = useRef(onRegionsChange)
  onRegionsChangeRef.current = onRegionsChange
  const [ready, setReady] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [zoom, setZoom] = useState(0)
  const [selectedId, setSelectedId] = useState(null)
  const [skipCuts, setSkipCuts] = useState(true)
  const skipRef = useRef(true)
  skipRef.current = skipCuts
  // Double-click previews the cut itself — suspend skipping inside it
  const suspendRef = useRef(null)

  const reportRegions = () => {
    if (syncingRef.current) return
    const rs = regionsRef.current.getRegions()
    onRegionsChangeRef.current(
      rs.map((r) => ({ id: r.id, start: r.start, end: r.end })),
    )
  }

  const selectRegion = (region) => {
    const prev = selectedRef.current
    if (prev && prev !== region) {
      try {
        prev.setOptions({ color: KIND_COLORS[kindOfRegionId(prev.id)] })
      } catch {
        /* region may have been removed */
      }
    }
    selectedRef.current = region
    setSelectedId(region ? region.id : null)
    if (region) {
      region.setOptions({
        color: KIND_SELECTED_COLORS[kindOfRegionId(region.id)],
      })
    }
  }

  useEffect(() => {
    const regionsPlugin = RegionsPlugin.create()
    const ws = WaveSurfer.create({
      container: containerRef.current,
      height: 140,
      waveColor: '#4a9eff',
      progressColor: '#2563eb',
      cursorColor: '#f59e0b',
      url: audioUrl,
      peaks: [peaks],
      duration,
      plugins: [regionsPlugin],
    })
    wsRef.current = ws
    regionsRef.current = regionsPlugin

    regionsPlugin.enableDragSelection({ color: KIND_COLORS.manual })
    ws.on('ready', () => setReady(true))
    ws.on('play', () => setPlaying(true))
    ws.on('pause', () => setPlaying(false))
    ws.on('timeupdate', (t) => {
      setTime(t)
      if (!skipRef.current || !ws.isPlaying()) return
      const sus = suspendRef.current
      if (sus) {
        // Inside the suspended span: never skip
        if (t >= sus.start - 0.05 && t < sus.end + 0.05) return
        // Only lift the suspension once playback has moved past its end —
        // a stale pre-seek timeupdate (t≈0) must not clear it
        if (t >= sus.end + 0.05) suspendRef.current = null
      }
      const spans = regionsPlugin
        .getRegions()
        .map((r) => ({ start: r.start, end: r.end }))
      const target = skipTarget(t, spans, duration)
      if (target === null) return
      if (target >= duration - 0.05) ws.pause()
      else ws.setTime(target + 0.02)
    })
    regionsPlugin.on('region-created', (r) => {
      selectRegion(r)
      reportRegions()
    })
    regionsPlugin.on('region-updated', reportRegions)
    regionsPlugin.on('region-removed', reportRegions)
    regionsPlugin.on('region-clicked', (r, e) => {
      e.stopPropagation()
      selectRegion(r)
    })
    regionsPlugin.on('region-double-clicked', (r, e) => {
      e.stopPropagation()
      suspendRef.current = { start: r.start, end: r.end }
      r.play()
    })
    ws.on('interaction', () => selectRegion(null))

    return () => ws.destroy()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioUrl])

  // Rebuild regions whenever the parent pushes a new set
  useEffect(() => {
    const plugin = regionsRef.current
    if (!plugin) return
    syncingRef.current = true
    selectedRef.current = null
    setSelectedId(null)
    plugin.clearRegions()
    for (const r of regions) {
      plugin.addRegion({
        id: r.id,
        start: r.start,
        end: r.end,
        color: KIND_COLORS[kindOfRegionId(r.id)],
        content: r.label || undefined,
      })
    }
    syncingRef.current = false
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [regionsVersion])

  useEffect(() => {
    const onKey = (e) => {
      if (e.target.tagName === 'INPUT' && e.target.type === 'text') return
      if (e.code === 'Space') {
        e.preventDefault()
        wsRef.current?.playPause()
      } else if (
        (e.code === 'Delete' || e.code === 'Backspace') &&
        selectedRef.current
      ) {
        e.preventDefault()
        selectedRef.current.remove()
        selectRegion(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const removeSelected = () => {
    if (selectedRef.current) {
      selectedRef.current.remove()
      selectRegion(null)
    }
  }

  // Ruler view state, kept in sync with the waveform's zoom and scroll so
  // the ruler stretches/shrinks and pans together with it.
  const [view, setView] = useState({ innerW: 0, scrollLeft: 0, outerW: 0 })
  const viewRef = useRef(view)
  viewRef.current = view

  useEffect(() => {
    const ws = wsRef.current
    if (!ws) return
    const updateView = () => {
      const wrapper = ws.getWrapper()
      if (!wrapper) return
      setView({
        innerW: wrapper.scrollWidth,
        scrollLeft: ws.getScroll(),
        outerW: wrapper.clientWidth,
      })
    }
    ws.on('ready', updateView)
    ws.on('zoom', updateView)
    ws.on('scroll', updateView)
    ws.on('redraw', updateView)
    window.addEventListener('resize', updateView)
    return () => window.removeEventListener('resize', updateView)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioUrl])

  // Seek from the ruler: works inside cut regions too — suspend skipping
  // for the containing (merged) cut span so playback isn't yanked out.
  const timebarRef = useRef(null)
  const scrubbingRef = useRef(false)

  const seekTo = (t, { play } = {}) => {
    const ws = wsRef.current
    if (!ws) return
    const spans = regionsRef.current
      .getRegions()
      .map((r) => ({ start: r.start, end: r.end }))
    const hit = normalizeCuts(spans, duration).find(
      (c) => t >= c.start && t < c.end,
    )
    suspendRef.current = hit ? { start: hit.start, end: hit.end } : null
    ws.setTime(t)
    if (play && !ws.isPlaying()) ws.play()
  }

  const timeAtPointer = (e) => {
    const rect = timebarRef.current.getBoundingClientRect()
    const { innerW, scrollLeft } = viewRef.current
    const total = innerW || rect.width
    const x = Math.min(Math.max(e.clientX - rect.left, 0), rect.width)
    return Math.min(duration, ((x + scrollLeft) / total) * duration)
  }

  const onTimebarPointerDown = (e) => {
    e.preventDefault()
    scrubbingRef.current = true
    timebarRef.current.setPointerCapture(e.pointerId)
    seekTo(timeAtPointer(e))
  }

  const onTimebarPointerMove = (e) => {
    if (scrubbingRef.current) seekTo(timeAtPointer(e))
  }

  const onTimebarPointerUp = (e) => {
    if (!scrubbingRef.current) return
    scrubbingRef.current = false
    seekTo(timeAtPointer(e), { play: true })
  }

  // Ruler geometry: the inner strip is as wide as the (zoomed) waveform and
  // pans with it; only ticks near the visible window are rendered.
  const innerW = view.innerW || 1
  const xOf = (t) => (t / duration) * innerW
  const visStart = (view.scrollLeft / innerW) * duration
  const visEnd = ((view.scrollLeft + (view.outerW || innerW)) / innerW) * duration
  const pad = (visEnd - visStart) * 0.2
  const ticks = rulerTicks(duration, innerW).filter(
    (tk) => tk.t >= visStart - pad && tk.t <= visEnd + pad,
  )
  const headX = xOf(time) - view.scrollLeft
  const headVisible = headX >= 0 && headX <= (view.outerW || innerW)

  return (
    <div className="waveform-editor">
      <div className="timeline-wrap">
        <div
          className="ruler"
          ref={timebarRef}
          title="클릭한 지점부터 재생 (컷 구간 안이라도 재생됩니다)"
          onPointerDown={onTimebarPointerDown}
          onPointerMove={onTimebarPointerMove}
          onPointerUp={onTimebarPointerUp}
        >
          <div
            className="ruler-inner"
            style={{
              width: `${innerW}px`,
              transform: `translateX(${-view.scrollLeft}px)`,
            }}
          >
            {regions.map((r) => (
              <div
                key={r.id}
                className="ruler-cut"
                style={{
                  left: `${xOf(r.start)}px`,
                  width: `${xOf(r.end) - xOf(r.start)}px`,
                  background: KIND_COLORS[kindOfRegionId(r.id)],
                }}
              />
            ))}
            {ticks.map((tk) => (
              <div
                key={tk.t}
                className={tk.major ? 'ruler-tick major' : 'ruler-tick'}
                style={{ left: `${xOf(tk.t)}px` }}
              >
                {tk.major && (
                  <span className="ruler-label">{formatTick(tk.t)}</span>
                )}
              </div>
            ))}
          </div>
        </div>
        {headVisible && (
          <div className="playhead" style={{ left: `${headX}px` }}>
            <div className="playhead-grip" />
          </div>
        )}
        <div className="waveform-container" ref={containerRef} />
      </div>
      <div className="transport">
        <button onClick={() => wsRef.current?.playPause()} disabled={!ready}>
          {playing ? '⏸ 일시정지' : '▶ 재생'}
        </button>
        <span className="time">
          {formatTime(time)} / {formatTime(duration)}
        </span>
        <label
          className="skip-toggle"
          title="재생 시 컷 구간을 건너뜁니다 (더블클릭 미리듣기는 예외)"
        >
          <input
            type="checkbox"
            checked={skipCuts}
            onChange={(e) => setSkipCuts(e.target.checked)}
          />
          컷 적용 재생
        </label>
        <label className="zoom">
          확대
          <input
            type="range"
            min="0"
            max="120"
            value={zoom}
            onChange={(e) => {
              const z = Number(e.target.value)
              setZoom(z)
              wsRef.current?.zoom(z)
            }}
          />
        </label>
        <button onClick={removeSelected} disabled={!selectedId}>
          선택 구간 살리기 (Del)
        </button>
        <button onClick={onUndo} disabled={!canUndo} title="되돌리기 (⌘Z)">
          ↩
        </button>
        <button onClick={onRedo} disabled={!canRedo} title="다시하기 (⌘⇧Z)">
          ↪
        </button>
        <span className="hint">
          <span className="legend silence">■</span> 무음
          <span className="legend stumble">■</span> 버벅임
          <span className="legend import">■</span> 가져옴
          <span className="legend manual">■</span> 수동 · 드래그로 추가 ·
          가장자리로 조절 · 더블클릭 미리듣기
        </span>
      </div>
    </div>
  )
}
