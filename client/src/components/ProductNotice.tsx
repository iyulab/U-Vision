import { useResource } from '../hooks/useResource'
import { getHealth } from '../lib/api'
import { sourceUrl } from '../lib/productNotice'

const link = 'inline-flex min-h-6 items-center underline decoration-slate-600 underline-offset-2 hover:text-slate-200'

/**
 * 제품 이름 · 판 · 라이선스 · 그 판의 소스 · 제3자 고지. 라이선스와 고지는 엔진이 함께 싣고 있는 파일이라 인터넷이 없는
 * 현장에서도 열린다. 판을 읽지 못하면 판 없이 보인다 — 나머지는 서버 상태와 무관하다.
 */
export function ProductNotice() {
  const { data } = useResource('health', getHealth, '서버 상태 조회 실패')
  const version = data?.version
  const base = import.meta.env.BASE_URL
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400" data-testid="product-notice">
      <span>U-Vision{version ? ` ${version}` : ''} · © iyulab</span>
      <a className={link} href={`${base}license.txt`} target="_blank" rel="noreferrer">
        AGPL-3.0-or-later
      </a>
      <a className={link} href={sourceUrl(version)} target="_blank" rel="noreferrer">
        소스 코드
      </a>
      <a className={link} href={`${base}third-party-notices.txt`} target="_blank" rel="noreferrer">
        제3자 고지
      </a>
    </p>
  )
}
