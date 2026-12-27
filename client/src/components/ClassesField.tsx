import {
  blankClass,
  classDraftsError,
  inspectionDraftsError,
  MAX_CLASS_DESCRIPTION,
  type ClassDraft,
} from '../lib/classification'
import { suggestedClassId } from '../lib/scenarioId'
import { autoColorAt, CLASS_COLOR_TOKENS, CLASS_COLORS, type ClassAlert } from '../lib/labelColors'

/** 색을 비운 검사 줄의 표지 — 운영 화면 배지의 상태 색(정상 초록 · 불량 빨강)과 같다. */
const STATUS_COLOR = { ok: '#047857', ng: '#dc2626' } as const

const ALERTS: [ClassAlert, string, string][] = [
  ['none', '없음', 'bg-slate-600 text-white'],
  ['notice', '주의', 'bg-amber-700 text-white'],
  ['stop', '경보', 'bg-red-600 text-white'],
]

/**
 * 클래스 편집기 — 줄마다 id · 표시 이름 · 설명 · 색 · 반응. 이미 저장된 줄의 id 는 기준 이미지 폴더 · 기억의 이름이라 고치지 않는다.
 * 서버가 거부할 입력은 저장 전에 사유와 함께 보인다.
 * - `classification`(선별): 클래스는 값 중립이다 — OK 도 불량 유형도 요구하지 않고, 선악은 줄마다 «확정 허용» · «꼭 잡을 값» 이 정한다.
 * - `inspection`(검사): 맨 위 정상(`OK`) 줄 하나는 고정이고(지울 수 없고 언제나 확정 허용) 나머지는 불량 유형이다(언제나 꼭 잡을 값).
 *   확정 권한을 화면이 바꿀 수 없게 잠가, 색 · 이름 · 설명 · 반응만 고친 저장이 판정 경로를 바꾸지 않는다. 색을 비운 줄은 상태 색
 *   (정상 초록 · 불량 빨강)으로 보인다 — 운영 화면의 배지와 같다.
 */
export function ClassesField({
  classes,
  onChange,
  kind = 'classification',
}: {
  classes: ClassDraft[]
  onChange: (classes: ClassDraft[]) => void
  kind?: 'classification' | 'inspection'
}) {
  const inspection = kind === 'inspection'
  const error = inspection ? inspectionDraftsError(classes) : classDraftsError(classes)
  const set = (index: number, patch: Partial<ClassDraft>) =>
    onChange(classes.map((c, i) => (i === index ? { ...c, ...patch } : c)))
  /** 이름을 넣으면 id 를 제안한다 — 사람이 직접 적은 id 는 건드리지 않는다. 저장하면 못 바꾸므로 제안은 칸에 보이고 고칠 수 있다. */
  const rename = (index: number, label: string) => {
    const c = classes[index]
    const taken = classes.filter((_, i) => i !== index).map((x) => x.id)
    const auto = !c.saved && !(inspection && index === 0) && (c.id === '' || c.id === suggestedClassId(c.label, index + 1, taken))
    set(index, auto ? { label, id: suggestedClassId(label, index + 1, taken) } : { label })
  }
  const input =
    'w-full rounded-lg border border-slate-600 bg-slate-900 px-2.5 py-1.5 text-sm text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none'
  return (
    <div className="space-y-2 rounded-lg border border-slate-700 p-4" data-testid="classes-field">
      {inspection ? (
        <>
          <h3 className="text-sm font-semibold text-slate-200">정상 · 불량 유형 ({classes.length})</h3>
          <p className="text-xs text-slate-400">
            정상 줄은 하나로 고정이고, 불량 유형은 하나 이상입니다 — 하나뿐이면(NG) 지금처럼 OK / NG 로, 여럿이면 판정이 유형으로
            남습니다. 설명은 모델에게 «이 줄이 무엇인가» 를 알려 주는 말입니다. 색은 화면에서 줄을 구분하는 표지(비우면 상태 색),
            반응은 이 줄로 판정되면 운영 화면이 하는 일입니다(주의 = 알리고 계속, 경보 = 확인할 때까지 다음 촬영을 멈춤). 판정이 늦어 제품이 지나간 뒤에 나온 경보도 멈춥니다.
            연결이 끊겼다 나중에 보낸 사진의 경보는 멈추지 않고 경보음과 «확인할 캡처» 로 알립니다.
          </p>
        </>
      ) : (
        <>
          <h3 className="text-sm font-semibold text-slate-200">클래스 ({classes.length})</h3>
          <p className="text-xs text-slate-400">
            모델이 사진마다 이 중 하나를 고릅니다(둘 이상). 설명은 모델에게 «이 클래스가 무엇인가» 를 알려 주는 말입니다.
            «꼭 잡을 값» 으로 정한 클래스가 나오면 결과가 NG 로 보이고 NG 재현율이 그 값을 따릅니다 — 정하지 않으면 늘 OK 로 보입니다.
            색은 화면에서 클래스를 구분하는 표지이고, 반응은 이 클래스로 판정되면 운영 화면이 하는 일입니다(주의 = 알리고 계속,
            경보 = 확인할 때까지 다음 촬영을 멈춤). 판정이 늦어 제품이 지나간 뒤에 나온 경보도 멈춥니다.
            연결이 끊겼다 나중에 보낸 사진의 경보는 멈추지 않고 경보음과 «확인할 캡처» 로 알립니다.
          </p>
        </>
      )}
      {!inspection && !classes.some((c) => c.mustCatch) && (
        <p className="rounded-lg bg-amber-700/30 px-3 py-2 text-sm text-amber-200" data-testid="no-must-catch">
          «꼭 잡을 값» 이 하나도 없습니다 — 폐기할 등급도 불량(NG)으로 보이지 않습니다. 놓치면 안 되는 클래스에 켜세요.
        </p>
      )}
      <ul className="space-y-2">
        {classes.map((c, i) => {
          const okRow = inspection && i === 0
          const idLocked = c.saved || okRow
          const dot =
            c.color !== null ? CLASS_COLORS[c.color] : inspection ? STATUS_COLOR[okRow ? 'ok' : 'ng'] : CLASS_COLORS[autoColorAt(i)]
          return (
          <li key={i} className="space-y-1.5 rounded-lg bg-slate-900/60 p-2.5" data-testid="class-row">
            <div className="flex items-center gap-2">
              <span aria-hidden data-testid="class-dot" className="h-4 w-4 shrink-0 rounded-full" style={{ background: dot }} />
              <input
                value={c.id}
                onChange={(e) => set(i, { id: e.target.value })}
                readOnly={idLocked}
                aria-label={`클래스 ${i + 1} id`}
                placeholder={inspection ? 'id (영문) 예: SCRATCH' : 'id (영문) 예: A100'}
                title={
                  okRow
                    ? '정상 줄의 id 는 OK 로 고정입니다'
                    : c.saved
                      ? '저장된 클래스의 id 는 기준 이미지 · 기억의 이름이라 바꿀 수 없습니다'
                      : undefined
                }
                className={`${input} font-mono ${idLocked ? 'opacity-60' : ''}`}
              />
              <input
                value={c.label}
                onChange={(e) => rename(i, e.target.value)}
                aria-label={`클래스 ${i + 1} 표시 이름`}
                placeholder="표시 이름 — 넣으면 id 를 제안합니다"
                className={input}
              />
              {okRow ? (
                <span
                  className="shrink-0 rounded-md border border-slate-600 px-1.5 py-0.5 text-[11px] whitespace-nowrap text-slate-400"
                  data-testid="ok-row-lock"
                >
                  🔒 정상 줄
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => onChange(classes.filter((_, j) => j !== i))}
                  aria-label={`클래스 ${i + 1} 지우기`}
                  className="min-h-9 min-w-9 shrink-0 rounded-lg bg-slate-700 px-2.5 text-sm text-slate-300 hover:bg-red-600/80"
                >
                  ✕
                </button>
              )}
            </div>
            <textarea
              value={c.description}
              onChange={(e) => set(i, { description: e.target.value })}
              aria-label={`클래스 ${i + 1} 설명`}
              placeholder={`설명(선택, ${MAX_CLASS_DESCRIPTION}자까지) 예: ${
                inspection ? (okRow ? '0.5 mm 미만 자국은 정상으로 본다' : '0.5 mm 이상의 선 모양 자국') : '금색 커넥터가 달린 모델'
              }`}
              rows={2}
              className={input}
            />
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-300">
              <span className="flex flex-wrap items-center gap-1" role="radiogroup" aria-label={`클래스 ${i + 1} 색`}>
                <span className="mr-1 text-slate-400">색</span>
                {CLASS_COLOR_TOKENS.map((token) => (
                  <button
                    key={token}
                    type="button"
                    role="radio"
                    aria-checked={c.color === token}
                    aria-label={token}
                    onClick={() => set(i, { color: c.color === token ? null : token })}
                    className={`h-7 w-7 rounded-full border-2 ${c.color === token ? 'border-white' : 'border-transparent'}`}
                    style={{ background: CLASS_COLORS[token] }}
                  />
                ))}
                {c.color === null && <span className="ml-1 text-slate-400">{inspection ? '상태 색' : '자동'}</span>}
              </span>
              <span className="flex items-center gap-1" role="radiogroup" aria-label={`클래스 ${i + 1} 반응`}>
                <span className="mr-1 text-slate-400">반응</span>
                {ALERTS.map(([value, text, on]) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={c.alert === value}
                    onClick={() => set(i, { alert: value })}
                    className={`min-h-7 rounded-full px-3 ${c.alert === value ? on : 'bg-slate-800 text-slate-400 hover:bg-slate-700'}`}
                  >
                    {text}
                  </button>
                ))}
              </span>
            </div>
            {!inspection && c.alert === 'stop' && !c.mustCatch && (
              <p className="text-xs text-amber-300" data-testid="alert-must-catch-hint">
                경보 클래스입니다 — «꼭 잡을 값» 도 켜면 결과가 NG 로 보이고 놓침 통계가 이 클래스를 셉니다(권장, 강제 아님).
              </p>
            )}
            {inspection ? (
              <p className="text-xs text-slate-400" data-testid="authority-lock">
                {okRow ? '🔒 아래 단(전용 모델 · 기억)이 확정해도 됨' : '🔒 꼭 잡을 값(놓치면 안 됨) — 불량 유형은 언제나'}
              </p>
            ) : (
            <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-300">
              <label className="flex min-h-7 items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={c.settleable}
                  disabled={c.mustCatch}
                  onChange={(e) => set(i, { settleable: e.target.checked })}
                  className="accent-emerald-400"
                />
                아래 단(전용 모델 · 기억)이 확정해도 됨
              </label>
              <label className="flex min-h-7 items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={c.mustCatch}
                  disabled={c.settleable}
                  onChange={(e) => set(i, { mustCatch: e.target.checked })}
                  className="accent-amber-400"
                />
                꼭 잡을 값(놓치면 안 됨)
              </label>
            </div>
            )}
          </li>
          )
        })}
      </ul>
      <button
        type="button"
        onClick={() => onChange([...classes, inspection ? { ...blankClass(), mustCatch: true } : blankClass()])}
        className="rounded-lg bg-slate-700 px-3 py-1.5 text-sm text-slate-200 hover:bg-slate-600"
      >
        {inspection ? '+ 불량 유형 추가' : '+ 클래스 추가'}
      </button>
      {classes.length > CLASS_COLOR_TOKENS.length && (
        <p className="text-xs text-slate-400" data-testid="palette-repeat-hint">
          색은 {CLASS_COLOR_TOKENS.length}가지라 {CLASS_COLOR_TOKENS.length + 1}번째 클래스부터 색이 되풀이됩니다 — 화면은 이름과 함께 보이므로
          구분은 됩니다.
        </p>
      )}
      {classes.some((c) => c.saved) && (
        <p className="text-xs text-slate-400">
          이미 있던 클래스를 지우면 새 판정에서 그 클래스가 나오지 않습니다. 판정 기록 · 사람 라벨 · 기준 이미지는 지워지지 않지만, 그 클래스의 라벨은 메트릭 · 학습 · 기억에서 빠집니다 — 클래스를 다시 추가하면 돌아옵니다.
        </p>
      )}
      {error && (
        <p className="text-xs text-red-300" data-testid="classes-error">
          {error}
        </p>
      )}
    </div>
  )
}
