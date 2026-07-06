import { useRef, useState } from 'react'

export default function UploadView({ onUpload, progress, error }) {
  const inputRef = useRef(null)
  const [dragOver, setDragOver] = useState(false)
  const uploading = progress !== null

  const handleFiles = (files) => {
    if (files && files.length > 0 && !uploading) onUpload(files[0])
  }

  return (
    <div
      className={`upload-view ${dragOver ? 'drag-over' : ''}`}
      onDragOver={(e) => {
        e.preventDefault()
        setDragOver(true)
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDragOver(false)
        handleFiles(e.dataTransfer.files)
      }}
      onClick={() => !uploading && inputRef.current?.click()}
    >
      <input
        ref={inputRef}
        type="file"
        accept="video/*,.mkv,.mov,.mp4,.webm"
        hidden
        onChange={(e) => handleFiles(e.target.files)}
      />
      {uploading ? (
        <>
          <div className="progress-track">
            <div
              className="progress-fill"
              style={{ width: `${Math.round(progress * 100)}%` }}
            />
          </div>
          <p>
            {progress < 1
              ? `업로드 중… ${Math.round(progress * 100)}%`
              : '오디오 분석 중… (영상 길이에 따라 수십 초 걸릴 수 있어요)'}
          </p>
        </>
      ) : (
        <>
          <div className="upload-icon">🎬</div>
          <h2>영상을 끌어다 놓거나 클릭해서 선택</h2>
          <p>무음 구간을 자동으로 찾아 CapCut 드래프트로 만들어 드립니다.</p>
        </>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  )
}
