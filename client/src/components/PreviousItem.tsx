import type { JudgedItem } from '../hooks/useInspection'
import { verdictLabel } from '../lib/verification'
import { agoText } from '../lib/itemOrder'
import { Thumb } from './PendingLedger'

/**
 * 이미 떠난 품목의 판정 — 사진 · 촬영 시각과 함께 작게. 큰 카드로 남기면 지금 카메라 앞 품목의 결과로 읽힌다(불량이 «OK» 로 보인다).
 */
export function PreviousItem({ item, corrected, ago = 0, where = agoText(ago) }: { /** 어느 제품인지 — 셔터로 찍으면 지나간 순서를 모른다. */ where?: string; /** 사람이 고친 이름. */ corrected?: string; item: JudgedItem; /** 카메라 앞을 지나간 순서로 몇 개 앞인가 — 모르면 0. */ ago?: number }) {
  const { result } = item
  const color = result.abstained ? 'text-amber-300' : result.verdict === 'NG' ? 'text-red-300' : 'text-slate-100'
  return (
    <div data-testid="previous-item" className="flex max-w-md items-center gap-3 rounded-2xl bg-slate-900/90 p-2 pr-4 text-left text-white">
      <Thumb thumb={item.photo} />
      <div className="min-w-0">
        <p className="text-sm text-slate-300">{where} · {new Date(item.capturedAt).toLocaleTimeString('ko-KR')} 촬영</p>
        <p className={`text-base font-bold ${color}`}>
          {verdictLabel(result)}
          {corrected && <span className="ml-2 text-white">→ {corrected} (사람)</span>}
          {result.alert && <span className="ml-2 text-amber-300">{result.alert === 'stop' ? '⛔ 경보' : '⚠ 주의'}</span>}
        </p>
        {result.unlisted_anomaly && (
          <p className="line-clamp-2 text-sm font-semibold text-amber-300">🔍 기준에 없는 이상 · {result.unlisted_anomaly}</p>
        )}
        {result.findings && <p className="line-clamp-2 text-sm text-slate-200">{result.findings}</p>}
      </div>
    </div>
  )
}
