import type { HealthStatus, JudgeStatus } from './types'

/**
 * 판정원 연결 상태 한 칸의 보기(시안 `flywheel-console.html` ②) — 꺼짐 · 모의 · 오류를 세 표지로 가른다.
 * 화면은 켜지 않는다: 켜고 끄는 것은 설치자의 설정이라 칸마다 그 설정 이름만 알린다.
 */
export type JudgeChip = 'off' | 'mock' | 'error' | 'idle' | 'slow' | 'ok'

/** 마지막 응답이 이보다 오래 걸렸으면 «느림» — 사진을 여러 장 함께 보는 모델은 탈이 없어도 10초를 조금 넘기므로 그 위에 둔다. */
export const SLOW_MS = 20_000

export interface JudgeView {
  role: string
  title: string
  chip: JudgeChip
  chipText: string
  rows: [string, string][]
  /** 칸 아래 한 줄 — 꺼짐의 뜻 · 모의의 경고 · 오류가 판정에 미치는 영향. */
  note: string | null
  /** 지금 볼 설치자 설정 — 평소에는 켜고 끄는 이름, 오류면 연결을 정하는 이름. */
  setting: string
}

const TITLES: Record<string, string> = {
  vlm: 'VLM(1차 선별)',
  ml: 'ML(전용 분류기)',
  memory: '확정 사례 기억',
  training: '학습기',
}

const SETTINGS: Record<string, string> = {
  vlm: 'VLM_PROVIDER',
  ml: 'UVision:Ml:Provider',
  memory: 'UVision:Memory:Provider',
  training: 'UVision:Training:Provider',
}

/** 답하지 않을 때 볼 설정 — 켜고 끄는 이름이 아니라 주소 · 모델 · 키다. */
const CONNECTION_SETTINGS: Record<string, string> = { vlm: 'VLM_ENDPOINT · VLM_MODEL · VLM_API_KEY' }

const OFF_MEANING: Record<string, string> = {
  ml: '전용 모델 없이 VLM 이 판정합니다 — 오류가 아닙니다.',
  memory: '확정 사례 기억 단이 없습니다 — 판정은 그대로입니다.',
  training: '이 설치는 화면에서 학습을 시작하지 않습니다 — 따로 학습한 모델은 모델 판에 후보로 등록해 들입니다.',
}

const ERROR_EFFECT: Record<string, string> = {
  vlm: '이 동안의 판정은 «판정 불가»(503)로 끝납니다.',
  ml: '이 동안은 VLM 단독으로 판정합니다. «ML 주판정» 시나리오는 판정 불가로 끝납니다.',
  memory: '이 동안은 기억 단이 기권합니다(판정에 영향 없음).',
  training: '학습을 시작하거나 진행을 읽지 못합니다.',
}

const CHIP_TEXT: Record<JudgeChip, string> = {
  off: '꺼짐',
  mock: '모의',
  error: '오류',
  idle: '아직 호출 없음',
  slow: '느림',
  ok: '연결됨',
}

/** 서버 시각(ISO)을 이 기기의 «MM-DD HH:mm» 으로. 읽을 수 없으면 원문. */
export function shortTime(iso: string): string {
  const t = new Date(iso)
  if (Number.isNaN(t.getTime())) return iso
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(t.getMonth() + 1)}-${p(t.getDate())} ${p(t.getHours())}:${p(t.getMinutes())}`
}

/** 마지막 호출이 실패였는가 — 연속 실패가 있거나, 마지막 오류가 마지막 성공보다 늦다. */
export function failingNow(j: Pick<JudgeStatus, 'consecutive_failures' | 'last_error_at' | 'last_success_at'>): boolean {
  if (j.consecutive_failures > 0) return true
  if (!j.last_error_at) return false
  if (!j.last_success_at) return true
  return Date.parse(j.last_error_at) > Date.parse(j.last_success_at)
}

export function judgeChip(j: JudgeStatus): JudgeChip {
  if (!j.enabled) return 'off'
  if (j.simulated) return 'mock'
  if (failingNow(j)) return 'error'
  if (!j.last_success_at && !j.last_error_at) return 'idle'
  if ((j.last_duration_ms ?? 0) >= SLOW_MS) return 'slow'
  return 'ok'
}

/** 판정이 멈췄거나 늦는 까닭을 한 줄씩 — PIN 없이 읽히는 상태(`GET /health`)에서. 괜찮으면 비어 있다. */
export function judgeTroubles(calls: HealthStatus['judge_calls']): string[] {
  return (calls ?? []).flatMap((j) => {
    const who = j.role === 'ml' ? '전용 모델 서버' : 'AI 판정 서버'
    if (failingNow(j)) {
      if (j.reachable_at)
        return [`${who}에 다시 닿습니다(${shortTime(j.reachable_at)}) — 판정이 되는지는 한 건을 판정해 봐야 압니다. 판정하지 못한 캡처가 있으면 지금 다시 판정하세요.`]
      const last = j.last_success_at ? `마지막으로 답한 때 ${shortTime(j.last_success_at)}` : '엔진이 시작된 뒤 아직 답한 적이 없습니다'
      return [`${who}가 답하지 않습니다 — ${last}. ${ERROR_EFFECT[j.role] ?? ''}`.trim()]
    }
    const took = j.last_duration_ms ?? 0
    if (took < SLOW_MS || !j.last_success_at) return []
    return [`${who}가 느립니다 — 마지막 답(${shortTime(j.last_success_at)})에 ${Math.round(took / 1000)}초 걸렸습니다. 태블릿에 판정 대기가 쌓일 수 있습니다.`]
  })
}

/** 찍지 않고 불러 볼 수 있는 판정원인가 — 모의는 사진을 보지 않아 시험이 아무것도 말하지 않는다. */
export function canTest(j: Pick<JudgeStatus, 'role' | 'enabled' | 'simulated'>): boolean {
  return j.role === 'vlm' && j.enabled && !j.simulated
}

export function describeJudge(j: JudgeStatus): JudgeView {
  const chip = judgeChip(j)
  const rows: [string, string][] = [['방식', j.provider]]
  if (chip !== 'off') {
    rows.push(['끝점', j.endpoint ?? '—'])
    rows.push(['마지막 성공', j.last_success_at ? shortTime(j.last_success_at) : '없음'])
    if (j.last_duration_ms != null) rows.push(['마지막 응답에 걸린 시간', `${(j.last_duration_ms / 1000).toFixed(1)}초`])
    rows.push([
      '마지막 오류',
      j.last_error_at
        ? `${shortTime(j.last_error_at)}${j.last_error ? ` — ${j.last_error}` : ''}${j.consecutive_failures > 0 ? ` · 이후 ${j.consecutive_failures}건 연속 실패` : ''}`
        : '없음',
    ])
  }
  let note: string | null = null
  if (chip === 'off') note = OFF_MEANING[j.role] ?? '꺼져 있습니다 — 오류가 아닙니다.'
  else if (chip === 'mock') note = '모의 판정원은 사진을 보지 않습니다 — 그 답과 메트릭을 격상 근거로 쓰지 마세요.'
  else if (chip === 'error') note = [ERROR_EFFECT[j.role], `마지막 호출의 결과입니다 — 고친 뒤에는 ${canTest(j) ? '«연결 시험» 을 누르거나 ' : ''}한 번 판정해야 바뀝니다.`].filter(Boolean).join(' ')
  else if (chip === 'slow') note = '답은 오지만 오래 걸립니다 — 찍은 제품의 판정이 그만큼 늦게 나옵니다. 판정 서버의 부하와 네트워크를 점검하세요.'
  else if (chip === 'idle')
    note = `엔진이 시작된 뒤 아직 부르지 않았습니다(마지막 성공 · 오류는 엔진이 기억하는 동안만 남습니다).${canTest(j) ? ' «연결 시험» 으로 찍지 않고도 확인할 수 있습니다.' : ''}`
  return {
    role: j.role,
    title: TITLES[j.role] ?? j.role,
    chip,
    chipText: CHIP_TEXT[chip],
    rows,
    note,
    setting: (chip === 'error' ? CONNECTION_SETTINGS[j.role] : undefined) ?? SETTINGS[j.role] ?? '',
  }
}
