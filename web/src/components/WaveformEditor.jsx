import { useEffect, useRef, useState } from 'react'
import WaveSurfer from 'wavesurfer.js'
import RegionsPlugin from 'wavesurfer.js/dist/plugins/regions.esm.js'
import { normalizeCuts } from '../spans'

const CUT_COLOR = 'rgba(255, 80, 80, 0.35)'
const CUT_SELECTED_COLOR = 'rgba(255, 80, 80, 0.6)'

export function formatTime(t) {
  const m = Math.floor(t / 60)
  const s = (t % 60).toFixed(1).padStart(4, '0')
  return `${m}:${s}`
}

// cuts/cutsVersion: server-detected cuts; when cutsVersion changes the
// regions are reset from props. In between, wavesurfer regions are the
// source of truth and edits flow up through onCutsChange.
export default function WaveformEditor({
  audioUrl,
  peaks,
  duration,
  cuts,
  cutsVersion,
  onCutsChange,
}) {
  const containerRef = useRef(null)
  const wsRef = useRef(null)
  const regionsRef = useRef(null)
  const selectedRef = useRef(null)
  const syncingRef = useRef(false)
  const [ready, setReady] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [zoom, setZoom] = useState(0)
  const [selectedId, setSelectedId] = useState(null)

  const reportCuts = () => {
    if (syncingRef.current) return
    const rs = regionsRef.current.getRegions()
    onCutsChange(
      normalizeCuts(
        rs.map((r) => ({ start: r.start, end: r.end })),
        duration,
      ),
    )
  }

  const selectRegion = (region) => {
    if (selectedRef.current && selectedRef.current !== region) {
      try {
        selectedRef.current.setOptions({ color: CUT_COLOR })
      } catch {
        /* region may have been removed */
      }
    }
    selectedRef.current = region
    setSelectedId(region ? region.id : null)
    if (region) region.setOptions({ color: CUT_SELECTED_COLOR })
  }

  useEffect(() => {
    const regions = RegionsPlugin.create()
    const ws = WaveSurfer.create({
      container: containerRef.current,
      height: 140,
      waveColor: '#4a9eff',
      progressColor: '#2563eb',
      cursorColor: '#f59e0b',
      url: audioUrl,
      peaks: [peaks],
      duration,
      plugins: [regions],
    })
    wsRef.current = ws
    regionsRef.current = regions

    regions.enableDragSelection({ color: CUT_COLOR })
    ws.on('ready', () => setReady(true))
    ws.on('play', () => setPlaying(true))
    ws.on('pause', () => setPlaying(false))
    ws.on('timeupdate', (t) => setTime(t))
    regions.on('region-created', (r) => {
      selectRegion(r)
      reportCuts()
    })
    regions.on('region-updated', reportCuts)
    regions.on('region-removed', reportCuts)
    regions.on('region-clicked', (r, e) => {
      e.stopPropagation()
      selectRegion(r)
    })
    regions.on('region-double-clicked', (r, e) => {
      e.stopPropagation()
      r.play()
    })
    ws.on('interaction', () => selectRegion(null))

    return () => ws.destroy()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioUrl])

  // Reset regions whenever a fresh detection arrives
  useEffect(() => {
    const regions = regionsRef.current
    if (!regions) return
    syncingRef.current = true
    selectedRef.current = null
    setSelectedId(null)
    regions.clearRegions()
    for (const c of cuts) {
      regions.addRegion({ start: c.start, end: c.end, color: CUT_COLOR })
    }
    syncingRef.current = false
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cutsVersion])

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
        <span className="hint">
          빨간 구간 = 잘려나갈 부분 · 드래그로 추가 · 가장자리 드래그로 조절 ·
          더블클릭으로 들어보기
        </span>
      </div>
    </div>
  )
}
