const SLIDERS = [
  {
    key: 'noise_db',
    label: '무음 임계값',
    min: -60,
    max: -20,
    step: 1,
    format: (v) => `${v} dB`,
    help: '이 값보다 조용하면 무음으로 판단 (높일수록 더 많이 잘림)',
  },
  {
    key: 'min_silence',
    label: '최소 무음 길이',
    min: 0.2,
    max: 3,
    step: 0.1,
    format: (v) => `${v.toFixed(1)}초`,
    help: '이보다 짧은 침묵은 자르지 않음',
  },
  {
    key: 'padding',
    label: '컷 여유',
    min: 0,
    max: 0.5,
    step: 0.05,
    format: (v) => `${v.toFixed(2)}초`,
    help: '말 앞뒤로 남겨둘 여유 시간',
  },
]

export default function ParamsPanel({ params, onChange, onRedetect, busy, edited }) {
  return (
    <div className="params-panel">
      {SLIDERS.map((s) => (
        <label key={s.key} className="param" title={s.help}>
          <span className="param-label">{s.label}</span>
          <input
            type="range"
            min={s.min}
            max={s.max}
            step={s.step}
            value={params[s.key]}
            onChange={(e) =>
              onChange({ ...params, [s.key]: Number(e.target.value) })
            }
          />
          <span className="param-value">{s.format(params[s.key])}</span>
        </label>
      ))}
      <button
        className="redetect"
        disabled={busy}
        onClick={() => {
          if (
            !edited ||
            window.confirm('다시 감지하면 수동으로 수정한 구간이 사라집니다. 계속할까요?')
          ) {
            onRedetect()
          }
        }}
      >
        {busy ? '감지 중…' : '다시 감지'}
      </button>
    </div>
  )
}
