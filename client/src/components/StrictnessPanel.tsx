import type { Resource } from '../hooks/useResource'
import { lineRow, strictnessNote } from '../lib/strictness'
import type { StrictnessReport } from '../lib/types'

const STATE = {
  held: { text: '약속 안', style: 'text-emerald-300' },
  broken: { text: '약속 밖', style: 'text-red-300' },
  unknown: { text: '아직 모름', style: 'text-slate-400' },
} as const

/**
 * 전용 모델에게 «이만큼 확실할 때만» 정상이라 답하게 했다면 — 쌓인 점수와 사람 라벨을 서버가 선마다 다시 센 것. 읽기만 한다.
 * 모델이 점수를 남긴 라벨이 하나도 없으면 보이지 않는다.
 */
export function StrictnessPanel({ strictness }: { strictness: Resource<StrictnessReport> }) {
  const data = strictness.data ?? strictness.stale?.data
  if (!data) return strictness.error ? <p className="rounded-lg bg-red-500/15 px-4 py-2 text-sm text-red-300">얼마나 확실할 때 맡길 수 있나 · {strictness.error}</p> : null
  if (data.defects + data.normals === 0) return null

  return (
    <section aria-label="얼마나 확실할 때 맡길 수 있나" className="space-y-3 rounded-2xl border border-slate-700 bg-slate-800/50 p-4 text-sm text-slate-300">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold text-white">얼마나 확실할 때 맡길 수 있나</h2>
        <span className="text-xs text-slate-400">
          최근 {data.window_days / 7}주 · 사람이 답한 불량 {data.defects.toLocaleString()}개 · 정상 {data.normals.toLocaleString()}개
        </span>
      </header>
      <p>전용 모델이 아주 확실할 때만 혼자 «정상» 이라 답하게 했다면 어땠을지, 이미 쌓인 판정으로 센 것입니다. 판정은 바뀌지 않습니다.</p>
      <div className="overflow-x-auto">
        <table className="w-full text-left">
          <thead className="text-xs text-slate-400">
            <tr>
              <th className="py-1 pr-4 font-normal">모델이 본 불량일 확률</th>
              <th className="py-1 pr-4 font-normal">덜 물었을 정상</th>
              <th className="py-1 pr-4 font-normal">놓쳤을 불량</th>
              <th className="py-1 font-normal">놓침 {(data.miss_limit * 100).toLocaleString(undefined, { maximumFractionDigits: 1 })}% 이하</th>
            </tr>
          </thead>
          <tbody>
            {data.lines.map((line) => {
              const row = lineRow(line, data)
              return (
                <tr key={line.threshold} data-testid={`strictness-${line.threshold}`} className="border-t border-slate-700">
                  <td className="whitespace-nowrap py-1.5 pr-4">{row.threshold}</td>
                  <td className="whitespace-nowrap py-1.5 pr-4 font-mono text-slate-200">{row.passed}</td>
                  <td className="whitespace-nowrap py-1.5 pr-4 font-mono text-slate-200">{row.missed}</td>
                  <td className={`whitespace-nowrap py-1.5 font-semibold ${STATE[row.state].style}`}>{STATE[row.state].text}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p data-testid="strictness-note" className="text-xs text-slate-400">
        {strictnessNote(data)}
      </p>
    </section>
  )
}
