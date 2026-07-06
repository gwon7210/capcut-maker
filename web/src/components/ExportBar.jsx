import { useState } from 'react'
import { formatTime } from './WaveformEditor'

export default function ExportBar({
  defaultName,
  stats,
  onExport,
  busy,
  result,
  error,
}) {
  const [name, setName] = useState(defaultName)

  if (result) {
    return (
      <div className="export-bar done">
        <div>
          <strong>✅ CapCut 드래프트 생성 완료: {result.draft_name}</strong>
          <p>
            세그먼트 {result.segment_count}개 ·{' '}
            {formatTime(result.removed_duration)} 제거됨
          </p>
          <p className="hint">
            CapCut이 실행 중이었다면 재시작해야 목록에 나타납니다. 원본 영상
            파일은 이 앱이 보관 중이니 업로드 폴더를 지우지 마세요.
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="export-bar">
      <div className="stats">
        <span>
          남는 분량 <strong>{formatTime(stats.kept)}</strong>
        </span>
        <span>
          잘리는 분량 <strong className="cut">{formatTime(stats.removed)}</strong>
        </span>
        <span>
          세그먼트 <strong>{stats.segments}개</strong>
        </span>
      </div>
      <div className="export-controls">
        <input
          type="text"
          value={name}
          maxLength={80}
          onChange={(e) => setName(e.target.value)}
          placeholder="프로젝트 이름"
        />
        <button
          className="primary"
          disabled={busy || !name.trim() || stats.segments === 0}
          onClick={() => onExport(name.trim())}
        >
          {busy ? '생성 중…' : 'CapCut 드래프트 만들기'}
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </div>
  )
}
