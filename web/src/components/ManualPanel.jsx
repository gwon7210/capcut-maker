import { useRef, useState } from 'react'

// API 비용 없이 처리하는 수동 워크플로우: 프롬프트를 복사해 구독 중인
// 챗 AI(claude.ai, Gemini 웹)에 붙여넣고, 응답(JSON/SRT)을 가져온다.
export default function ManualPanel({ state, onCopyPrompt, onImport }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [error, setError] = useState(null)
  const [copied, setCopied] = useState(false)
  const fileRef = useRef(null)

  const applyText = (raw) => {
    setError(null)
    try {
      onImport(raw)
      setOpen(false)
      setText('')
    } catch (e) {
      setError(e.message)
    }
  }

  const handleFile = (file) => {
    const reader = new FileReader()
    reader.onload = () => applyText(reader.result)
    reader.readAsText(file)
  }

  const busy = state.phase === 'transcribing'

  return (
    <div className="manual-panel">
      <div className="manual-row">
        <span className="manual-title">API 비용 없이 (구독 챗 이용)</span>
        <button
          disabled={busy}
          onClick={async () => {
            setCopied(false)
            const ok = await onCopyPrompt()
            if (ok) {
              setCopied(true)
              setTimeout(() => setCopied(false), 4000)
            }
          }}
        >
          {busy
            ? `전사 중… ${Math.round(state.progress * 100)}%`
            : '1. 판정 프롬프트 복사'}
        </button>
        {copied && (
          <span className="hint">
            복사됨 — claude.ai나 Gemini 웹챗에 붙여넣고, 응답을 아래로
            가져오세요.
          </span>
        )}
        <button onClick={() => setOpen(!open)}>2. 컷 목록 가져오기</button>
        {state.phase === 'error' && (
          <span className="error">{state.message}</span>
        )}
      </div>
      {open && (
        <div className="manual-import">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={'챗 AI의 응답(JSON 또는 SRT)을 붙여넣기…\n예: {"cuts": [{"start": 12.5, "end": 14.2, "text": "필러"}]}'}
            rows={6}
          />
          <div className="manual-import-actions">
            <button
              className="primary"
              disabled={!text.trim()}
              onClick={() => applyText(text)}
            >
              적용
            </button>
            <button onClick={() => fileRef.current?.click()}>
              파일 선택 (.json/.srt)
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".json,.srt,.txt"
              hidden
              onChange={(e) => {
                if (e.target.files?.[0]) handleFile(e.target.files[0])
                e.target.value = ''
              }}
            />
            <button className="ghost" onClick={() => setOpen(false)}>
              닫기
            </button>
            {error && <span className="error">{error}</span>}
          </div>
        </div>
      )}
    </div>
  )
}
