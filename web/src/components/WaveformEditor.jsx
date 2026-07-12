import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import WaveSurfer from 'wavesurfer.js'
import RegionsPlugin from 'wavesurfer.js/dist/plugins/regions.esm.js'
import { captionAt } from '../captions'
import { formatTick, rulerTicks } from '../ruler'
import { normalizeCuts, skipTarget } from '../spans'

const RATES = [0.5, 0.75, 1, 1.25, 1.5, 2]
const MAX_ZOOM = 300 // px per second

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
  videoUrl,
  peaks,
  duration,
  regions,
  regionsVersion,
  onRegionsChange,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  captions, // caption lines to display, or null when off/unavailable
  captionsOn,
  onToggleCaptions,
  captionStatus,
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
  const [rate, setRate] = useState(1)
  const zoomRef = useRef(0)
  const timelineWrapRef = useRef(null)
  const [showVideo, setShowVideo] = useState(true)
  // The muted video preview follows the audio (master clock)
  const videoElRef = useRef(null)
  const rateRef = useRef(1)
  rateRef.current = rate

  // Stable ref callback — an inline one would re-run on every render and
  // reset currentTime each time (a seek storm that stutters the video).
  const videoMountRef = useCallback((el) => {
    videoElRef.current = el
    if (el) {
      el.playbackRate = rateRef.current
      el.currentTime = wsRef.current?.getCurrentTime() ?? 0
      if (wsRef.current?.isPlaying()) el.play().catch(() => {})
    }
  }, [])

  // Keep the video locked to the audio clock. Hard seeks stall the decoder
  // (visible stutter), so they're reserved for real jumps (user seek, cut
  // skip); small clock drift is corrected by nudging the playback rate.
  const syncVideo = (t) => {
    const v = videoElRef.current
    if (!v) return
    const base = rateRef.current
    const drift = v.currentTime - t
    if (Math.abs(drift) > 0.8 || (v.paused && Math.abs(drift) > 0.15)) {
      v.currentTime = t
      v.playbackRate = base
      return
    }
    if (v.paused) return
    if (Math.abs(drift) < 0.03) {
      if (v.playbackRate !== base) v.playbackRate = base
    } else {
      const nudge = Math.min(0.08, Math.max(-0.08, drift * 0.8))
      v.playbackRate = base * (1 - nudge)
    }
  }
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
    ws.on('play', () => {
      setPlaying(true)
      videoElRef.current?.play().catch(() => {})
    })
    ws.on('pause', () => {
      setPlaying(false)
      videoElRef.current?.pause()
    })
    ws.on('timeupdate', (t) => {
      setTime(t)
      syncVideo(t)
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
      // wrapper is the (zoomed) content; its parent is the scroll viewport
      setView({
        innerW: wrapper.scrollWidth,
        scrollLeft: ws.getScroll(),
        outerW: wrapper.parentElement?.clientWidth ?? wrapper.clientWidth,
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

  // Trackpad pinch zoom over the timeline: browsers deliver pinch as
  // ctrl+wheel (Chrome/Firefox) or gesture events (Safari). Zoom anchors
  // the time under the cursor so it stays put on screen.
  const applyZoom = (next, clientX) => {
    const ws = wsRef.current
    const el = timelineWrapRef.current
    if (!ws || !el) return
    const wrapper = ws.getWrapper()
    const viewportW = wrapper.parentElement?.clientWidth ?? wrapper.clientWidth
    const fitPx = viewportW / duration
    const clamped = Math.min(Math.max(next, 0), MAX_ZOOM)
    const rect = el.getBoundingClientRect()
    const cursorX = Math.min(Math.max(clientX - rect.left, 0), rect.width)
    const oldPx = wrapper.scrollWidth / duration
    const tCursor = (ws.getScroll() + cursorX) / oldPx
    ws.zoom(clamped)
    const newPx = Math.max(clamped, fitPx)
    ws.setScroll(tCursor * newPx - cursorX)
    zoomRef.current = clamped
    setZoom(clamped)
  }

  useEffect(() => {
    const el = timelineWrapRef.current
    const ws = wsRef.current
    if (!el || !ws) return
    let raf = 0
    let pending = null
    const currentPx = () => {
      const base = zoomRef.current
      if (base > 0) return base
      const wrapper = ws.getWrapper()
      return wrapper ? wrapper.clientWidth / duration : 60
    }
    const schedule = (next, x) => {
      pending = { next, x }
      if (!raf) {
        raf = requestAnimationFrame(() => {
          applyZoom(pending.next, pending.x)
          raf = 0
        })
      }
    }
    const onWheel = (e) => {
      if (!e.ctrlKey) return // plain scroll passes through
      e.preventDefault()
      schedule(currentPx() * Math.exp(-e.deltaY * 0.01), e.clientX)
    }
    // Safari sends proprietary gesture events instead of ctrl+wheel
    let gestureBase = 0
    const onGestureStart = (e) => {
      e.preventDefault()
      gestureBase = currentPx()
    }
    const onGestureChange = (e) => {
      e.preventDefault()
      schedule(gestureBase * e.scale, e.clientX)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    el.addEventListener('gesturestart', onGestureStart)
    el.addEventListener('gesturechange', onGestureChange)
    return () => {
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('gesturestart', onGestureStart)
      el.removeEventListener('gesturechange', onGestureChange)
      if (raf) cancelAnimationFrame(raf)
    }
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
  const ticks = useMemo(() => {
    const visStart = (view.scrollLeft / innerW) * duration
    const visEnd =
      ((view.scrollLeft + (view.outerW || innerW)) / innerW) * duration
    const pad = (visEnd - visStart) * 0.2
    return rulerTicks(duration, innerW).filter(
      (tk) => tk.t >= visStart - pad && tk.t <= visEnd + pad,
    )
  }, [duration, innerW, view.scrollLeft, view.outerW])
  const headX = xOf(time) - view.scrollLeft
  const headVisible = headX >= 0 && headX <= (view.outerW || innerW)
  const captionLine = captions ? captionAt(captions, time) : null

  return (
    <div className="waveform-editor">
      {showVideo && (
        <div className="video-panel">
          <video
            ref={videoMountRef}
            src={videoUrl}
            muted
            playsInline
            preload="auto"
          />
          {captionLine && (
            <div className="caption-overlay">{captionLine.text}</div>
          )}
        </div>
      )}
      <div className="timeline-wrap" ref={timelineWrapRef}>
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
        {!showVideo && captionLine && (
          <div className="caption-overlay">{captionLine.text}</div>
        )}
      </div>
      <div className="transport">
        <button onClick={() => wsRef.current?.playPause()} disabled={!ready}>
          {playing ? '⏸ 일시정지' : '▶ 재생'}
        </button>
        <span className="time">
          {formatTime(time)} / {formatTime(duration)}
        </span>
        <select
          className="rate-select"
          value={rate}
          title="재생 배속"
          onChange={(e) => {
            const r = Number(e.target.value)
            setRate(r)
            wsRef.current?.setPlaybackRate(r, true)
            if (videoElRef.current) videoElRef.current.playbackRate = r
          }}
        >
          {RATES.map((r) => (
            <option key={r} value={r}>
              {r}×
            </option>
          ))}
        </select>
        <label className="skip-toggle" title="편집 중 영상 미리보기 표시">
          <input
            type="checkbox"
            checked={showVideo}
            onChange={(e) => setShowVideo(e.target.checked)}
          />
          영상
        </label>
        <label
          className="skip-toggle"
          title="전사 기반 자막을 표시합니다 (최초 1회 전사 필요)"
        >
          <input
            type="checkbox"
            checked={captionsOn}
            onChange={(e) => onToggleCaptions(e.target.checked)}
          />
          자막
        </label>
        {captionStatus && <span className="mode-status">{captionStatus}</span>}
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
            max={MAX_ZOOM}
            value={zoom}
            onChange={(e) => {
              const z = Number(e.target.value)
              setZoom(z)
              zoomRef.current = z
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
