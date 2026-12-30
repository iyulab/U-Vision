import type { StrictnessLine, StrictnessReport } from './types'

const count = (n: number, of: number) => (of === 0 ? '—' : `${n.toLocaleString()} / ${of.toLocaleString()} (${((n / of) * 100).toFixed(1)}%)`)

/** 선 한 줄 — 서버가 센 것을 그대로 옮긴다. 모르는 상태는 «아직 모름» 으로. */
export function lineRow(line: StrictnessLine, report: Pick<StrictnessReport, 'defects' | 'normals'>) {
  const state = line.state === 'held' ? ('held' as const) : line.state === 'broken' ? ('broken' as const) : ('unknown' as const)
  return {
    threshold: `${line.threshold * 100}% 미만`,
    passed: count(line.passed, report.normals),
    missed: count(line.missed, report.defects),
    state,
  }
}

/** 표 아래 한 줄 — 표본이 모자라면 얼마나 더 필요한지부터, 그 다음 이 표가 말하지 못하는 것. */
export function strictnessNote(r: StrictnessReport): string {
  const short =
    r.defects < r.defects_needed
      ? `불량이 아직 ${r.defects.toLocaleString()}개라 모릅니다 — 하나도 놓치지 않아도 ${r.defects_needed.toLocaleString()}개는 있어야 말할 수 있습니다. `
      : ''
  return `${short}같은 물건의 사진은 하나로 셉니다. ${r.model ? '지금 모델이 답한 것만, 그리고 ' : ''}사람이 답한 사진만 셉니다 — 아무도 보지 않은 사진의 놓침은 여기에 없습니다.`
}
