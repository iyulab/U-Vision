import { useState } from 'react'

import type { RunWithPin } from '../hooks/usePin'
import { readableError } from '../hooks/useResource'
import { getJudges, testVlm } from '../lib/api'
import { canTest, describeJudge, shortTime, type JudgeChip } from '../lib/judges'
import type { JudgeStatus, JudgeTestResult } from '../lib/types'

const CHIP_STYLE: Record<JudgeChip, string> = {
  off: 'bg-slate-700 text-slate-300',
  mock: 'bg-violet-600/80 text-white',
  error: 'bg-red-600/80 text-white',
  idle: 'bg-slate-700 text-slate-300',
  slow: 'bg-amber-700 text-white',
  ok: 'bg-emerald-700 text-white',
}

/** 이 시나리오에 매인 덧붙임 — 판정원 상태는 설치 전체의 것이고, 판 · 기억은 시나리오마다 다르다. */
export interface JudgeScenarioDetail {
  /** 이 시나리오에서 ML 판정원이 쓰는 모델 판(없으면 생략). */
  mlVersion?: string | null
  /** 확정 사례 기억 — 인코더 · 사례 수 · 지은 때(아직 안 지어졌으면 비어 있다). */
  memory?: { encoder?: string; cases?: number; built_at?: string } | null
}

/**
 * 판정원 연결 상태(시안 ②) — 판정원마다 «지금 무엇이 켜져 있고 왜 안 되는가». 켜는 단추는 없다(설치자의 설정).
 * 관리자 읽기라 첫 조회에서 PIN 을 받는다 — 탭을 연다고 PIN 을 묻지 않고 «확인» 을 누를 때 묻는다.
 */
export function JudgesPanel({ runWithPin, detail }: { runWithPin: RunWithPin; detail?: JudgeScenarioDetail }) {
  const [judges, setJudges] = useState<JudgeStatus[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [testing, setTesting] = useState(false)
  const [tested, setTested] = useState<JudgeTestResult | null>(null)

  async function load() {
    setBusy(true)
    setError(null)
    try {
      const result = await runWithPin(async (pin) => {
        setJudges((await getJudges(pin)).judges)
      })
      if (result === 'unauthorized') setError('PIN 이 올바르지 않습니다.')
    } catch (e) {
      // 서버에 닿지 못했으면 앞서 읽은 «연결됨» 은 지금의 상태가 아니다.
      setJudges(null)
      setError(readableError(e, '판정원 상태를 읽지 못했습니다'))
    } finally {
      setBusy(false)
    }
  }

  async function test() {
    setBusy(true)
    setTesting(true)
    setTested(null)
    setError(null)
    try {
      const result = await runWithPin(async (pin) => {
        setTested(await testVlm(pin))
        // 시험도 한 번의 호출이라 마지막 성공 · 오류가 바뀐다.
        setJudges((await getJudges(pin)).judges)
      })
      if (result === 'unauthorized') setError('PIN 이 올바르지 않습니다.')
    } catch (e) {
      setError(readableError(e, '연결을 시험하지 못했습니다'))
    } finally {
      setTesting(false)
      setBusy(false)
    }
  }

  return (
    <section aria-label="판정원 연결 상태" className="space-y-3 rounded-2xl border border-slate-700 bg-slate-800/50 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold">판정원 연결 상태</h2>
          <p className="text-xs text-slate-400">서버가 설정에서 읽은 값과 마지막 호출 결과입니다. 켜고 끄는 것은 설치자의 설정 파일입니다.</p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void load()}
          className="rounded-lg bg-slate-700 px-3 py-1.5 text-sm font-semibold text-slate-200 disabled:opacity-50"
        >
          {judges ? '다시 확인' : '확인'}
        </button>
      </div>
      {error && <p className="text-sm text-red-300">{error}</p>}
      {judges === null ? (
        <p className="text-sm text-slate-400">관리자 PIN 으로 읽습니다 — «확인» 을 누르세요.</p>
      ) : judges.length === 0 ? (
        <p className="text-sm text-slate-400">서버가 알린 판정원이 없습니다.</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {judges.map((j) => {
            const view = describeJudge(j)
            const rows = [...view.rows]
            if (view.chip !== 'off' && j.role === 'ml' && detail?.mlVersion) rows.push(['이 시나리오의 판', detail.mlVersion])
            if (view.chip !== 'off' && j.role === 'memory' && detail?.memory) {
              const m = detail.memory
              rows.push([
                '이 시나리오의 기억',
                m.cases === undefined
                  ? '아직 지어지지 않음'
                  : `${m.cases}건${m.encoder ? ` · ${m.encoder}` : ''}${m.built_at ? ` · ${shortTime(m.built_at)}` : ''}`,
              ])
            }
            return (
              <div key={j.role} data-testid={`judge-${j.role}`} className="space-y-2 rounded-xl border border-slate-700 bg-slate-900/40 p-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">{view.title}</span>
                  <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${CHIP_STYLE[view.chip]}`}>{view.chipText}</span>
                </div>
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                  {rows.map(([k, v]) => (
                    <div key={k} className="contents">
                      <dt className="text-slate-400">{k}</dt>
                      <dd className="break-all text-slate-200">{v}</dd>
                    </div>
                  ))}
                </dl>
                {view.note && <p className={`text-xs ${view.chip === 'mock' ? 'text-violet-300' : view.chip === 'error' ? 'text-red-300' : view.chip === 'slow' ? 'text-amber-300' : 'text-slate-400'}`}>{view.note}</p>}
                {canTest(j) && (
                  <div className="space-y-1">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void test()}
                      className="min-h-11 rounded-lg bg-slate-700 px-4 py-2 text-sm font-semibold text-slate-100 hover:bg-slate-600 disabled:opacity-50"
                    >
                      {testing ? '시험하는 중…' : '연결 시험'}
                    </button>
                    <p className="text-xs text-slate-400">시험 그림 한 장으로 모델을 한 번 부릅니다. 판정 기록은 남지 않습니다.</p>
                    {tested && (
                      <p role="status" className={`break-words text-sm ${tested.ok ? 'text-emerald-300' : 'text-red-300'}`}>
                        {tested.ok
                          ? `답했습니다 — ${(tested.duration_ms / 1000).toFixed(1)}초 걸렸습니다.`
                          : `답을 받지 못했습니다(${(tested.duration_ms / 1000).toFixed(1)}초) — ${tested.error ?? '까닭을 알 수 없습니다'}`}
                      </p>
                    )}
                  </div>
                )}
                {view.setting && <p className="text-xs text-slate-400">설정: <code>{view.setting}</code> (바꾼 뒤 엔진을 새로 띄워야 합니다 — 컨테이너 설치는 <code>docker compose up -d</code>, <code>restart</code> 는 새 값을 읽지 않습니다)</p>}
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
