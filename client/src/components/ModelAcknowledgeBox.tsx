/**
 * 판 교체 확인 상자 — ML 이 판정 권한을 가진 단계에서 서빙 판을 바꾸면 이 단계의 근거로 확인하지 않은 판이 다음 판정부터 판정한다. 서버가 확인을 요구했을
 * 때(409)만 열리고, 확인하면 «알고 바꿨다» 는 표시를 붙여 다시 보낸다(포인터에 남는다). 학습 칸의 후보 승격과 모델 판 목록이 함께 쓴다.
 */
export function ModelAcknowledgeBox({
  version,
  serving,
  targetJudgments,
  busy,
  onConfirm,
  onCancel,
}: {
  version: string
  /** 지금 서빙 중인 판과 그 판이 낸 판정 수(시안 ⑧ — 바꾸면 무엇을 버리는지) — 모르면 생략. */
  serving?: { version: string; judgments: number }
  /** 바꿀 판이 앞서 서빙하며 낸 판정 수(되돌리기 대상이면 0 이 아닐 수 있다) — 모르면 생략. */
  targetJudgments?: number
  busy: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  return (
    <div data-testid="model-acknowledge-box" className="space-y-2 rounded-lg border border-amber-500/60 bg-amber-950/40 p-3 text-sm">
      <p className="text-amber-200">
        이 시나리오는 지금 전용 모델이 판정 권한을 갖고 있습니다. 판 {version} 으로 바꾸면 이 단계의 근거(지금 서빙 판의 기록)로 확인하지
        않은 판이 다음 판정부터 판정하고, 알고 바꿨다는 사실이 기록에 남습니다. 바꾸시겠습니까?
      </p>
      {targetJudgments !== undefined && targetJudgments > 0 && (
        <p data-testid="model-acknowledge-target" className="text-amber-100">
          판 {version} 은 앞서 서빙하며 판정 {targetJudgments.toLocaleString('ko-KR')}건을 냈습니다 — 그 기록은 이 단계의 근거가 아닙니다.
        </p>
      )}
      {serving && serving.version !== version && (
        <p data-testid="model-acknowledge-serving" className="text-amber-100">
          이 판은 서빙 중 {serving.version} 의 판정 {serving.judgments.toLocaleString('ko-KR')}건 기준과 다릅니다 — 알고 바꿉니다.
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={onConfirm}
          className="rounded-lg bg-amber-500 px-3 py-1.5 font-semibold text-slate-950 disabled:opacity-50"
        >
          알고 승격
        </button>
        <button type="button" onClick={onCancel} className="rounded-lg bg-slate-700 px-3 py-1.5 font-semibold text-slate-200">
          취소
        </button>
      </div>
    </div>
  )
}
