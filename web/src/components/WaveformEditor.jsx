import { useEffect, useRef, useState } from 'react'
import WaveSurfer from 'wavesurfer.js'
import RegionsPlugin from 'wavesurfer.js/dist/plugins/regions.esm.js'
import { skipTarget } from '../spans'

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
      if (sus && t >= sus.start - 0.05 && t < sus.end + 0.05) return
      suspendRef.current = null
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

  return (
    <div className="waveform-editor">
      <div className="waveform-container" ref={containerRef} />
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
