import type { ReactNode } from 'react'

import type { InspectResult } from '../lib/types'
import { vlmOpinionText } from '../lib/judgeSources'
import { agoText } from '../lib/itemOrder'
import { shortVerdictLabel } from '../lib/verification'
import { Thumb } from './PendingLedger'
import { blockReasonText } from './verdictBadgeText'

/**
 * 확인 전까지 촬영을 멈춘 창 — «직접 확인하세요» 라고 하려면 무엇을 찍었고 왜 멈췄는지가 이 창 안에 있어야 한다(뒤의 판정 카드는 가려지고,
 * 판정이 늦으면 품목은 이미 카메라 앞에 없다). 멈춘 동안 지나간 품목은 판정도 기록도 없으므로 그 수를 함께 보인다.
 */
export function StopGate({
  result,
  nameOf,
  photo,
  capturedAt,
  auto,
  missed,
  passed = false,
  ago = 0,
  more = 0,
  children,
  onRetake,
  onConfirm,
}: {
  result: InspectResult
  /** 클래스 값 → 표시 이름. */
  nameOf?: (value: string) => string
  photo: { bytes: ArrayBuffer; type: string }
  capturedAt: string
  /** 자동 촬영 — 품목이 계속 흘러온다. 수동은 작업자가 셔터를 눌러야 찍히므로 라인을 세우라고 하지 않는다. */
  auto: boolean
  missed: number
  /** 판정이 늦어 제품이 이미 지나갔다 — 카메라 앞에 있는 것은 다른 제품이다. */
  passed?: boolean
  /** 지나간 제품이 몇 개 앞인가 — 모르면 0. */
  ago?: number
  /** 이 창 뒤에 확인을 기다리는 멈춤이 더 있다. */
  more?: number
  /** 이 자리에서 정하기(확인을 기다리는 판정) — 없으면 그리지 않는다. */
  children?: ReactNode
  /** 판단하지 못한 사진을 버리지 않고 한 장 더 찍는다 — 없으면 그리지 않는다. */
  onRetake?: () => void
  onConfirm: () => void
}) {
  const alarm = result.alert === 'stop' && result.posture !== 'review_block'
  const text = alarm
    ? {
        title: `⛔ 경보 — ${result.class_name ?? result.class_label ?? result.verdict}`,
        detail: '이 클래스는 확인 전까지 다음 촬영을 멈춥니다. 품목을 분리 · 조치한 뒤 확인하세요.',
      }
    : blockReasonText(result)
  return (
    <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div
        role="alertdialog"
        aria-label={text.title}
        data-testid="stop-gate"
        className={`flex max-h-full w-full max-w-xl flex-col gap-3 overflow-y-auto rounded-2xl border-4 bg-slate-900 p-5 text-white ${
          alarm ? 'border-red-600' : 'border-amber-500'
        }`}
      >
        <p className="text-xl font-bold">{text.title}</p>
        {auto && <p className={`rounded-lg px-3 py-2 text-lg font-bold ${alarm ? 'bg-red-700' : 'bg-amber-700'}`}>라인을 세우세요 — 확인할 때까지 찍지 않습니다</p>}
        {passed && (
          <p data-testid="gate-passed" className="rounded-lg bg-slate-700 px-3 py-2 text-base font-bold">
            이 제품은 이미 지나갔습니다{ago > 0 && `(${agoText(ago)})`} — 지금 카메라 앞의 제품이 아닙니다. 사진을 보고 라인에서 찾으세요
          </p>
        )}
        <div className="flex flex-wrap items-start gap-4">
          <Thumb thumb={photo} size="h-44 w-60" />
          <div className="min-w-48 flex-1">
            <p className="text-sm text-slate-300">{new Date(capturedAt).toLocaleTimeString('ko-KR')} 촬영</p>
            {!result.abstained && !alarm && <p className="text-lg font-bold">자동 판정: {shortVerdictLabel(result)}</p>}
            <p className="mt-1 text-base leading-snug" data-testid="stop-reason">
              {result.findings || (result.vlm ? vlmOpinionText(result.vlm, nameOf) : '판정 이유가 적혀 있지 않습니다.')}
            </p>
          </div>
        </div>
        <p className="text-sm text-slate-200">{text.detail}</p>
        {missed > 0 && (
          <p role="status" data-testid="gate-missed" className="rounded-lg bg-red-800 px-3 py-2 text-base font-bold">
            멈춘 동안 제품 {missed}개가 지나갔습니다 — 판정도 기록도 없으니 직접 확인하세요
          </p>
        )}
        {children}
        {onRetake && (
          <button onClick={(e) => e.detail <= 1 && onRetake()} className="min-h-14 rounded-full bg-amber-300 px-8 text-lg font-semibold text-slate-900 shadow">
            다시 찍기 — 가린 것을 치우고 누르세요
          </button>
        )}
        {more > 0 && (
          <p data-testid="gate-more" className="text-base font-bold text-amber-300">
            확인할 멈춤이 {more}건 더 있습니다
          </p>
        )}
        <button
          // 두 번 두드리면 뒤에 선 다음 멈춤까지 보지 않고 넘어간다 — 이어진 두 번째 두드림은 받지 않는다.
          onClick={(e) => {
            if (e.detail <= 1) onConfirm()
          }}
          className="min-h-14 rounded-full bg-white px-8 text-lg font-semibold text-slate-900 shadow"
        >
          {more > 0 ? '확인 — 다음 멈춤 보기' : '확인 — 다음 품목'}
        </button>
      </div>
    </div>
  )
}
