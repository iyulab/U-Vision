import type { Scenario } from '../lib/types'

/**
 * 이 태블릿이 쓰던 시나리오가 목록에 없다(지워졌다) — 다른 시나리오로 말없이 넘어가면 다른 기준으로 판정하므로, 멈추고 고르게 한다.
 */
export function ScenarioGone({ scenarios, onPick }: { scenarios: Scenario[]; onPick: (id: string) => void }) {
  return (
    <div className="flex h-full w-full items-center justify-center p-6 text-center">
      <div className="space-y-4">
        <p className="text-lg font-semibold text-amber-300">이 태블릿이 쓰던 시나리오가 지워졌습니다.</p>
        <p className="text-sm text-slate-300">검사를 멈췄습니다. 이어서 쓸 시나리오를 고르세요.</p>
        <div className="flex flex-wrap justify-center gap-3">
          {scenarios.map((s) => (
            <button
              key={s.scenario_id}
              onClick={() => onPick(s.scenario_id)}
              className="min-h-11 rounded-lg bg-slate-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-600"
            >
              {s.name}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
