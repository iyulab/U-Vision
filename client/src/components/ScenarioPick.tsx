import type { Scenario } from '../lib/types'

/**
 * 무엇으로 검사할지 기기가 스스로 정하지 않고 고르게 한다 — 말없이 정하면 다른 기준의 판정이 기록에 남는다.
 * 고른 적이 없거나(시나리오가 둘 이상), 쓰던 것이 지워졌을 때(`gone`).
 */
export function ScenarioPick({ scenarios, gone, onPick }: { scenarios: Scenario[]; gone: boolean; onPick: (id: string) => void }) {
  return (
    <div className="flex h-full w-full items-center justify-center p-6 text-center">
      <div className="space-y-4">
        <p className={`text-lg font-semibold ${gone ? 'text-amber-300' : 'text-white'}`}>
          {gone ? '이 태블릿이 쓰던 시나리오가 지워졌습니다.' : '이 기기에서 검사할 시나리오를 고르세요.'}
        </p>
        <p className="text-sm text-slate-300">
          {gone ? '검사를 멈췄습니다. 이어서 쓸 시나리오를 고르세요.' : '고르기 전에는 촬영하지 않습니다. 한 번 고르면 다음부터 바로 시작합니다.'}
        </p>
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
