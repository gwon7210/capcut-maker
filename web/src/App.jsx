import { useEffect, useMemo, useRef, useState } from 'react'
import {
  audioUrl,
  detect,
  detectStumbles,
  exportDraft,
  fetchPeaks,
  fetchProviders,
  fetchStumblePrompt,
  fetchWords,
  startTranscription,
  transcriptStatus,
  uploadVideo,
  videoStreamUrl,
} from './api'
import { buildCaptions } from './captions'
import ExportBar from './components/ExportBar'
import ManualPanel from './components/ManualPanel'
import ModeBar, { stumbleLabel } from './components/ModeBar'
import ParamsPanel from './components/ParamsPanel'
import UploadView from './components/UploadView'
import WaveformEditor from './components/WaveformEditor'
import { createHistory } from './history'
import { parseCutFile } from './importCuts'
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
  const [importCuts, setImportCuts] = useState([]) // [{start,end,text}]
  const [manualCuts, setManualCuts] = useState([]) // [{id,start,end}]
  const [silenceOn, setSilenceOn] = useState(true)
  const [stumbleOn, setStumbleOn] = useState(false)
  const [importOn, setImportOn] = useState(false)
  const [regionsVersion, setRegionsVersion] = useState(0)
  const historyRef = useRef(createHistory())
  const [historyFlags, setHistoryFlags] = useState({ undo: false, redo: false })
  const editedRef = useRef(false)
  const stumbleFetchedRef = useRef(false)
  const [detecting, setDetecting] = useState(false)
  const [stumbleState, setStumbleState] = useState({
    phase: 'idle',
    progress: 0,
    message: null,
  })
  const [manualState, setManualState] = useState({
    phase: 'idle',
    progress: 0,
    message: null,
  })
  const [captions, setCaptions] = useState(null) // null = not loaded yet
  const [captionsOn, setCaptionsOn] = useState(false)
  const [captionStatus, setCaptionStatus] = useState(null) // progress/error text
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
    if (importOn) {
      importCuts.forEach((c, i) =>
        regions.push({
          id: `import-${i}`,
          start: c.start,
          end: c.end,
          label: c.text ? c.text.slice(0, 16) : undefined,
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

  // --- undo/redo: snapshot the four cut arrays around every mutation ---
  const snapshotNow = () => ({
    silenceCuts,
    stumbleCuts,
    importCuts,
    manualCuts,
  })

  const syncHistoryFlags = () =>
    setHistoryFlags({
      undo: historyRef.current.canUndo(),
      redo: historyRef.current.canRedo(),
    })

  // Region edits coalesce pushes fired by one gesture (drag-create emits
  // created+updated back to back); programmatic changes always push.
  const lastPushAtRef = useRef(0)
  const pushHistory = (coalesce = false) => {
    const now = Date.now()
    if (coalesce && now - lastPushAtRef.current < 600) return
    lastPushAtRef.current = coalesce ? now : 0
    historyRef.current.push(snapshotNow())
    syncHistoryFlags()
  }

  const applySnapshot = (s) => {
    setSilenceCuts(s.silenceCuts)
    setStumbleCuts(s.stumbleCuts)
    setImportCuts(s.importCuts)
    setManualCuts(s.manualCuts)
    setExportResult(null)
    bumpRegions()
  }

  const doUndo = () => {
    const prev = historyRef.current.undo(snapshotNow())
    if (prev) applySnapshot(prev)
    syncHistoryFlags()
  }

  const doRedo = () => {
    const next = historyRef.current.redo(snapshotNow())
    if (next) applySnapshot(next)
    syncHistoryFlags()
  }

  const undoRef = useRef({})
  undoRef.current = { doUndo, doRedo }

  useEffect(() => {
    const onKey = (e) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'z') return
      const tag = e.target.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      e.preventDefault()
      if (e.shiftKey) undoRef.current.doRedo()
      else undoRef.current.doUndo()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Snapshots of cut metadata for the ids rendered at the last bump
  const renderedStumbleRef = useRef([])
  const renderedImportRef = useRef([])
  useEffect(() => {
    renderedStumbleRef.current = stumbleCuts
    renderedImportRef.current = importCuts
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [regionsVersion])

  const handleRegionsChange = (list) => {
    pushHistory(true)
    editedRef.current = true
    setExportResult(null)
    const silence = []
    const stumble = []
    const imported = []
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
      } else if (r.id.startsWith('import-')) {
        const meta = renderedImportRef.current[
          Number(r.id.slice('import-'.length))
        ]
        imported.push({ start: r.start, end: r.end, text: meta?.text ?? '' })
      } else {
        manual.push({ id: r.id, start: r.start, end: r.end })
      }
    }
    // Only overwrite the kinds that are actually visible in the editor
    if (silenceOn) setSilenceCuts(silence)
    if (stumbleOn) setStumbleCuts(stumble)
    if (importOn) setImportCuts(imported)
    setManualCuts(manual)
  }

  const runDetect = async (videoInfo, p) => {
    setDetecting(true)
    try {
      const res = await detect(videoInfo.video_id, p)
      pushHistory()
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

  // Run (or reuse) transcription, reporting progress; throws on failure.
  const ensureTranscript = async (videoInfo, onProgress) => {
    let status = await startTranscription(videoInfo.video_id)
    while (status.status === 'running') {
      onProgress(status.progress || 0)
      await new Promise((r) => setTimeout(r, 1500))
      status = await transcriptStatus(videoInfo.video_id)
    }
    if (status.status !== 'done') {
      throw new Error(status.message || '전사에 실패했습니다.')
    }
  }

  const runStumblePipeline = async (videoInfo, providerOverride = provider) => {
    setStumbleState({ phase: 'transcribing', progress: 0, message: null })
    try {
      await ensureTranscript(videoInfo, (p) =>
        setStumbleState({ phase: 'transcribing', progress: p, message: null }),
      )
      setStumbleState({ phase: 'judging', progress: 1, message: null })
      const res = await detectStumbles(videoInfo.video_id, providerOverride)
      pushHistory()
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

  const handleToggleCaptions = async (on) => {
    setCaptionsOn(on)
    if (!on || captions) return
    // First time: transcription may still be needed
    setCaptionStatus('전사 중…')
    try {
      await ensureTranscript(video, (p) =>
        setCaptionStatus(`전사 중 ${Math.round(p * 100)}%`),
      )
      setCaptions(buildCaptions(await fetchWords(video.video_id)))
      setCaptionStatus(null)
    } catch (e) {
      setCaptionStatus(e.message)
      setCaptionsOn(false)
    }
  }

  // Manual (subscription-chat) flow: copy the judgment prompt to clipboard
  const handleCopyPrompt = async () => {
    setManualState({ phase: 'transcribing', progress: 0, message: null })
    try {
      await ensureTranscript(video, (p) =>
        setManualState({ phase: 'transcribing', progress: p, message: null }),
      )
      const prompt = await fetchStumblePrompt(video.video_id)
      try {
        await navigator.clipboard.writeText(prompt)
      } catch {
        // Clipboard unavailable (permissions) — download as a file instead
        const url = URL.createObjectURL(
          new Blob([prompt], { type: 'text/plain' }),
        )
        const a = document.createElement('a')
        a.href = url
        a.download = 'stumble_prompt.txt'
        a.click()
        URL.revokeObjectURL(url)
      }
      setManualState({ phase: 'ready', progress: 1, message: null })
      return true
    } catch (e) {
      setManualState({ phase: 'error', progress: 0, message: e.message })
      return false
    }
  }

  const handleImportText = (raw) => {
    const cuts = parseCutFile(raw, video.duration) // throws on bad input
    if (cuts.length === 0) {
      throw new Error('파일에서 유효한 컷 구간을 찾지 못했습니다.')
    }
    pushHistory()
    setImportCuts(cuts)
    setImportOn(true)
    setExportResult(null)
    bumpRegions()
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
      // The initial auto-detection is the baseline, not an undoable edit
      historyRef.current.clear()
      syncHistoryFlags()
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
    if (importOn) cuts.push(...importCuts)
    return cuts
  }, [silenceOn, stumbleOn, importOn, silenceCuts, stumbleCuts, importCuts, manualCuts])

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
    setImportCuts([])
    setManualCuts([])
    setSilenceOn(true)
    setStumbleOn(false)
    setImportOn(false)
    setStumbleState({ phase: 'idle', progress: 0, message: null })
    setManualState({ phase: 'idle', progress: 0, message: null })
    setCaptions(null)
    setCaptionsOn(false)
    setCaptionStatus(null)
    stumbleFetchedRef.current = false
    historyRef.current.clear()
    syncHistoryFlags()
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
              import: importCuts.length,
            }}
            provider={provider}
            providers={providers}
            onProviderChange={handleProviderChange}
            hasImport={importCuts.length > 0}
            importOn={importOn}
            onToggleImport={(on) => {
              setImportOn(on)
              bumpRegions()
            }}
          />
          <ManualPanel
            state={manualState}
            onCopyPrompt={handleCopyPrompt}
            onImport={handleImportText}
          />
          <WaveformEditor
            audioUrl={audioUrl(video.video_id)}
            videoUrl={videoStreamUrl(video.video_id)}
            peaks={peaks}
            duration={video.duration}
            regions={editorRegions}
            regionsVersion={regionsVersion}
            onRegionsChange={handleRegionsChange}
            onUndo={doUndo}
            onRedo={doRedo}
            canUndo={historyFlags.undo}
            canRedo={historyFlags.redo}
            captions={captionsOn && captions ? captions : null}
            captionsOn={captionsOn}
            onToggleCaptions={handleToggleCaptions}
            captionStatus={captionStatus}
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
