const STUMBLE_TYPE_LABELS = {
  filler: '필러',
  repeat: '반복',
  retake: 'NG',
  stutter: '더듬',
}

export function stumbleLabel(cut) {
  const kind = STUMBLE_TYPE_LABELS[cut.type] || '버벅임'
  const text = (cut.text || '').slice(0, 12)
  return text ? `${kind}: ${text}` : kind
}

export default function ModeBar({
  silenceOn,
  stumbleOn,
  onToggleSilence,
  onToggleStumble,
  stumbleState, // {phase: 'idle'|'transcribing'|'judging'|'done'|'error', progress, message}
  counts, // {silence, stumble}
  provider, // 'claude' | 'gemini'
  providers, // {claude: bool, gemini: bool} — key availability
  onProviderChange,
  hasImport, // imported cuts exist → show the toggle
  importOn,
  onToggleImport,
}) {
  let stumbleStatus = null
  if (stumbleOn) {
    if (stumbleState.phase === 'transcribing') {
      stumbleStatus = `전사 중… ${Math.round(stumbleState.progress * 100)}%`
    } else if (stumbleState.phase === 'judging') {
      stumbleStatus = 'Claude가 버벅임 판정 중…'
    } else if (stumbleState.phase === 'done') {
      stumbleStatus = `${counts.stumble}개 구간`
    }
  }

  return (
    <div className="mode-bar">
      <label className="mode-toggle">
        <input
          type="checkbox"
          checked={silenceOn}
          onChange={(e) => onToggleSilence(e.target.checked)}
        />
        <span className="mode-name silence-name">무음 컷</span>
        {silenceOn && <span className="mode-status">{counts.silence}개 구간</span>}
      </label>
      <label className="mode-toggle">
        <input
          type="checkbox"
          checked={stumbleOn}
          onChange={(e) => onToggleStumble(e.target.checked)}
        />
        <span className="mode-name stumble-name">버벅임 컷 (AI)</span>
        {stumbleStatus && <span className="mode-status">{stumbleStatus}</span>}
      </label>
      {hasImport && (
        <label className="mode-toggle">
          <input
            type="checkbox"
            checked={importOn}
            onChange={(e) => onToggleImport(e.target.checked)}
          />
          <span className="mode-name import-name">가져온 컷</span>
          {importOn && (
            <span className="mode-status">{counts.import}개 구간</span>
          )}
        </label>
      )}
      <label className="provider-select">
        판정 AI
        <select
          value={provider}
          onChange={(e) => onProviderChange(e.target.value)}
          disabled={stumbleState.phase === 'transcribing' || stumbleState.phase === 'judging'}
        >
          <option value="claude" disabled={!providers.claude}>
            Claude{providers.claude ? '' : ' (키 없음)'}
          </option>
          <option value="gemini" disabled={!providers.gemini}>
            Gemini{providers.gemini ? '' : ' (키 없음)'}
          </option>
        </select>
      </label>
      {stumbleState.phase === 'error' && (
        <span className="error">{stumbleState.message}</span>
      )}
    </div>
  )
}
