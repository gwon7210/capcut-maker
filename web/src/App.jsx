import { useEffect, useMemo, useRef, useState } from 'react'
import {
  audioUrl,
  detect,
  detectStumbles,
  exportDraft,
  fetchPeaks,
  fetchProviders,
  startTranscription,
  transcriptStatus,
  uploadVideo,
} from './api'
import ExportBar from './components/ExportBar'
import ModeBar, { stumbleLabel } from './components/ModeBar'
import ParamsPanel from './components/ParamsPanel'
import UploadView from './components/UploadView'
import WaveformEditor from './components/WaveformEditor'
import { cutsToKeeps, keepsToCuts } from './spans'
import './App.css'

const DEFAULT_PARAMS = { noise_db: -35, min_silence: 0.7, padding: 0.15 }

export default function App() {
  const [video, setVideo] = useState(null) // {video_id, filename, duration}
  const [peaks, setPeaks] = useState(null)
  const [uploadProgress, setUploadProgress] = useState(null)
  const [uploadError, setUploadError] = useState(null)

  const [params, setParams] = useState(DEFAULT_PARAMS)
  const [silenceCuts, setSilenceCuts] = useState([]) // [{start,end}]
  const [stumbleCuts, setStumbleCuts] = useState([]) // [{start,end,type,text}]
  const [manualCuts, setManualCuts] = useState([]) // [{id,start,end}]
  const [silenceOn, setSilenceOn] = useState(true)
  const [stumbleOn, setStumbleOn] = useState(false)
  const [regionsVersion, setRegionsVersion] = useState(0)
  const editedRef = useRef(false)
  const stumbleFetchedRef = useRef(false)
  const [detecting, setDetecting] = useState(false)
  const [stumbleState, setStumbleState] = useState({
    phase: 'idle',
    progress: 0,
    message: null,
  })
  const [providers, setProviders] = useState({ claude: true, gemini: true })
  const [provider, setProvider] = useState('claude')

  useEffect(() => {
    fetchProviders()
      .then((p) => {
        setProviders(p)
        if (!p.claude && p.gemini) setProvider('gemini')
      })
      .catch(() => {})
  }, [])

  const [exporting, setExporting] = useState(false)
  const [exportResult, setExportResult] = useState(null)
  const [exportError, setExportError] = useState(null)

  // Regions currently shown in the editor, ids encode the cut kind.
  const editorRegions = useMemo(() => {
    const regions = []
    if (silenceOn) {
      silenceCuts.forEach((c, i) =>
        regions.push({ id: `silence-${i}`, start: c.start, end: c.end }),
      )
    }
    if (stumbleOn) {
      stumbleCuts.forEach((c, i) =>
        regions.push({
          id: `stumble-${i}`,
          start: c.start,
          end: c.end,
          label: stumbleLabel(c),
        }),
      )
    }
    for (const c of manualCuts) {
      regions.push({ id: c.id, start: c.start, end: c.end })
    }
    return regions
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [regionsVersion])

  const bumpRegions = () => setRegionsVersion((v) => v + 1)

  // Snapshot of stumble metadata for the ids rendered at the last bump
  const renderedStumbleRef = useRef([])
  useEffect(() => {
    renderedStumbleRef.current = stumbleCuts
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [regionsVersion])

  const handleRegionsChange = (list) => {
    editedRef.current = true
    setExportResult(null)
    const silence = []
    const stumble = []
    const manual = []
    for (const r of list) {
      if (r.id.startsWith('silence-')) {
        silence.push({ start: r.start, end: r.end })
      } else if (r.id.startsWith('stumble-')) {
        const meta = renderedStumbleRef.current[
          Number(r.id.slice('stumble-'.length))
        ]
        stumble.push({
          start: r.start,
          end: r.end,
          type: meta?.type,
          text: meta?.text,
        })
      } else {
        manual.push({ id: r.id, start: r.start, end: r.end })
      }
    }
    // Only overwrite the kinds that are actually visible in the editor
    if (silenceOn) setSilenceCuts(silence)
    if (stumbleOn) setStumbleCuts(stumble)
    setManualCuts(manual)
  }

  const runDetect = async (videoInfo, p) => {
    setDetecting(true)
    try {
      const res = await detect(videoInfo.video_id, p)
      setSilenceCuts(keepsToCuts(res.keeps, videoInfo.duration))
      editedRef.current = false
      setExportResult(null)
      bumpRegions()
    } catch (e) {
      setUploadError(e.message)
    } finally {
      setDetecting(false)
    }
  }

  const runStumblePipeline = async (videoInfo, providerOverride = provider) => {
    setStumbleState({ phase: 'transcribing', progress: 0, message: null })
    try {
      let status = await startTranscription(videoInfo.video_id)
      while (status.status === 'running') {
        setStumbleState({
          phase: 'transcribing',
          progress: status.progress || 0,
          message: null,
        })
        await new Promise((r) => setTimeout(r, 1500))
        status = await transcriptStatus(videoInfo.video_id)
      }
      if (status.status !== 'done') {
        throw new Error(status.message || '전사에 실패했습니다.')
      }
      setStumbleState({ phase: 'judging', progress: 1, message: null })
      const res = await detectStumbles(videoInfo.video_id, providerOverride)
      stumbleFetchedRef.current = true
      setStumbleCuts(res.stumbles)
      setStumbleState({ phase: 'done', progress: 1, message: null })
      setExportResult(null)
      bumpRegions()
    } catch (e) {
      setStumbleState({ phase: 'error', progress: 0, message: e.message })
      setStumbleOn(false)
    }
  }

  const handleToggleStumble = (on) => {
    setStumbleOn(on)
    if (on && !stumbleFetchedRef.current) {
      runStumblePipeline(video)
    } else {
      bumpRegions()
    }
  }

  const handleProviderChange = (next) => {
    setProvider(next)
    // A different judge means different results — rerun if already judged
    if (stumbleOn && stumbleFetchedRef.current) {
      stumbleFetchedRef.current = false
      runStumblePipeline(video, next)
    }
  }

  const handleUpload = async (file) => {
    setUploadError(null)
    setUploadProgress(0)
    try {
      const info = await uploadVideo(file, setUploadProgress)
      const peaksData = await fetchPeaks(info.video_id)
      setVideo(info)
      setPeaks(peaksData.peaks)
      await runDetect(info, params)
    } catch (e) {
      setUploadError(e.message)
    } finally {
      setUploadProgress(null)
    }
  }

  const visibleCuts = useMemo(() => {
    const cuts = [...manualCuts]
    if (silenceOn) cuts.push(...silenceCuts)
    if (stumbleOn) cuts.push(...stumbleCuts)
    return cuts
  }, [silenceOn, stumbleOn, silenceCuts, stumbleCuts, manualCuts])

  const stats = useMemo(() => {
    if (!video) return { kept: 0, removed: 0, segments: 0 }
    const keeps = cutsToKeeps(visibleCuts, video.duration)
    const kept = keeps.reduce((sum, k) => sum + (k.end - k.start), 0)
    return { kept, removed: video.duration - kept, segments: keeps.length }
  }, [visibleCuts, video])

  const handleExport = async (name) => {
    setExporting(true)
    setExportError(null)
    try {
      const keeps = cutsToKeeps(visibleCuts, video.duration)
      setExportResult(await exportDraft(video.video_id, name, keeps))
    } catch (e) {
      setExportError(e.message)
    } finally {
      setExporting(false)
    }
  }

  const reset = () => {
    setVideo(null)
    setPeaks(null)
    setSilenceCuts([])
    setStumbleCuts([])
    setManualCuts([])
    setSilenceOn(true)
    setStumbleOn(false)
    setStumbleState({ phase: 'idle', progress: 0, message: null })
    stumbleFetchedRef.current = false
    setExportResult(null)
    setExportError(null)
  }

  return (
    <div className="app">
      <header>
        <h1>capcup maker</h1>
        <p>무음·버벅임 자동 컷 → CapCut 드래프트</p>
        {video && (
          <button className="ghost" onClick={reset}>
            다른 영상 열기
          </button>
        )}
      </header>

      {!video ? (
        <UploadView
          onUpload={handleUpload}
          progress={uploadProgress}
          error={uploadError}
        />
      ) : (
        <>
          <div className="file-info">🎬 {video.filename}</div>
          <ModeBar
            silenceOn={silenceOn}
            stumbleOn={stumbleOn}
            onToggleSilence={(on) => {
              setSilenceOn(on)
              bumpRegions()
            }}
            onToggleStumble={handleToggleStumble}
            stumbleState={stumbleState}
            counts={{
              silence: silenceCuts.length,
              stumble: stumbleCuts.length,
            }}
            provider={provider}
            providers={providers}
            onProviderChange={handleProviderChange}
          />
          <WaveformEditor
            audioUrl={audioUrl(video.video_id)}
            peaks={peaks}
            duration={video.duration}
            regions={editorRegions}
            regionsVersion={regionsVersion}
            onRegionsChange={handleRegionsChange}
          />
          {silenceOn && (
            <ParamsPanel
              params={params}
              onChange={setParams}
              onRedetect={() => runDetect(video, params)}
              busy={detecting}
              edited={editedRef.current}
            />
          )}
          <ExportBar
            key={exportResult ? 'done' : video.video_id}
            defaultName={`${video.filename.replace(/\.[^.]+$/, '')}-자동컷`}
            stats={stats}
            onExport={handleExport}
            busy={exporting}
            result={exportResult}
            error={exportError}
          />
        </>
      )}
    </div>
  )
}
