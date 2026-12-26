/**
 * 운영 화면에 띄울 시나리오가 없을 때의 자리 — 세 경우를 가른다: 아직 읽는 중 · 읽었는데 하나도 없다 · **읽지 못했다**.
 * 읽지 못한 것을 «등록된 시나리오가 없다» 로 보이지 않는다 — 서버가 잠깐 닿지 않은 것과 정말 비어 있는 것은 할 일이 다르다.
 */
export function NoScenario({
  loaded,
  error,
  onAdmin,
  onRetry,
}: {
  loaded: boolean
  /** 목록을 읽지 못한 사유 — 있으면 «없음» 이 아니라 실패로 보인다. */
  error: string | null
  onAdmin: () => void
  onRetry: () => void
}) {
  if (error !== null)
    return (
      <div className="flex h-full w-full items-center justify-center p-6 text-center">
        <div className="space-y-4">
          <p className="text-lg font-semibold text-red-300">검사 시나리오를 불러오지 못했습니다.</p>
          <p className="text-sm text-slate-400">서버에 닿지 못했거나 서버가 답하지 못했습니다 — {error}</p>
          <p className="text-sm text-slate-400">
            이 기기에 저장된 설정도 없습니다 — 한 번은 연결된 상태에서 열어 시나리오를 받아야 오프라인으로 촬영할 수 있습니다.
          </p>
          <button onClick={onRetry} className="rounded-lg bg-sky-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-sky-500">
            다시 시도
          </button>
        </div>
      </div>
    )
  return (
    <div className="flex h-full w-full items-center justify-center p-6 text-center">
      <div className="space-y-4">
        <p className="text-lg text-slate-300">{loaded ? '등록된 검사 시나리오가 없습니다.' : '불러오는 중…'}</p>
        {loaded && (
          <button onClick={onAdmin} className="min-h-11 rounded-lg bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-600">
            관리에서 시나리오 만들기
          </button>
        )}
      </div>
    </div>
  )
}
