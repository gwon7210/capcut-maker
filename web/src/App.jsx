import { useMemo, useRef, useState } from 'react'
import { audioUrl, detect, exportDraft, fetchPeaks, uploadVideo } from './api'
import ExportBar from './components/ExportBar'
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
  const [cuts, setCuts] = useState([])
  const [cutsVersion, setCutsVersion] = useState(0)
  const editedRef = useRef(false)
  const [detecting, setDetecting] = useState(false)

  const [exporting, setExporting] = useState(false)
  const [exportResult, setExportResult] = useState(null)
  const [exportError, setExportError] = useState(null)

  const runDetect = async (videoInfo, p) => {
    setDetecting(true)
    try {
      const res = await detect(videoInfo.video_id, p)
      setCuts(keepsToCuts(res.keeps, videoInfo.duration))
      setCutsVersion((v) => v + 1)
      editedRef.current = false
      setExportResult(null)
    } catch (e) {
      setUploadError(e.message)
    } finally {
      setDetecting(false)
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

  const stats = useMemo(() => {
    if (!video) return { kept: 0, removed: 0, segments: 0 }
    const keeps = cutsToKeeps(cuts, video.duration)
    const kept = keeps.reduce((sum, k) => sum + (k.end - k.start), 0)
    return {
      kept,
      removed: video.duration - kept,
      segments: keeps.length,
    }
  }, [cuts, video])

  const handleExport = async (name) => {
    setExporting(true)
    setExportError(null)
    try {
      const keeps = cutsToKeeps(cuts, video.duration)
      setExportResult(await exportDraft(video.video_id, name, keeps))
    } catch (e) {
      setExportError(e.message)
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="app">
      <header>
        <h1>capcup maker</h1>
        <p>무음 구간 자동 컷 → CapCut 드래프트</p>
        {video && (
          <button
            className="ghost"
            onClick={() => {
              setVideo(null)
              setPeaks(null)
              setCuts([])
              setExportResult(null)
              setExportError(null)
            }}
          >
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
          <WaveformEditor
            audioUrl={audioUrl(video.video_id)}
            peaks={peaks}
            duration={video.duration}
            cuts={cuts}
            cutsVersion={cutsVersion}
            onCutsChange={(next) => {
              editedRef.current = true
              setCuts(next)
              setExportResult(null)
            }}
          />
          <ParamsPanel
            params={params}
            onChange={setParams}
            onRedetect={() => runDetect(video, params)}
            busy={detecting}
            edited={editedRef.current}
          />
          <ExportBar
            key={exportResult ? 'done' : video.video_id}
            defaultName={`${video.filename.replace(/\.[^.]+$/, '')}-무음컷`}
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
