import { givesMlAuthority, nextStageUp, stageLabel } from './authority'
import { failingNow, shortTime } from './judges'
import { bySide } from './modelDuel'
import { whyNotText } from './modelSwap'
import { accuracyText } from './models'
import { trainingPulse } from './training'
import type { AuthorityState, HealthStatus, ModelDuel, ModelDuelStatus, ModelList, ModelSwapStatus, TrainingList, TrainingReadiness } from './types'

/**
 * 학습 · 모델 탭 맨 위(시안 `auto-flywheel.html` F1 · F2) — 지금 한 문장과 «내가 할 일» 하나, 그리고 한 바퀴의 네 칸(라벨 · 학습 · 겨루기 · 서빙).
 * 모든 값은 이미 읽은 서버 응답에서 나온다 — 여기서 판정을 새로 하지 않는다. 할 일이 없으면 «없음» 이 정상이다.
 */
export type NowTarget = 'judges' | 'datasets' | 'training' | 'duel' | 'swap' | 'models' | 'authority'

export type NowAction =
  | { do: 'go'; target: NowTarget; label: string }
  /** 지금 라벨로 학습을 시작한다(PIN). */
  | { do: 'train'; label: string }
  /** 이 시나리오의 문제 큐를 연다 — `exam` 이면 시험지로 뗀 사진만. */
  | { do: 'questions'; label: string; exam?: true }

export interface ModelsNow {
  tone: 'go' | 'wait' | 'bad' | 'hold' | 'off'
  now: string
  why: string
  you: { title: string; note: string; action?: NowAction }
}

export interface NowCell {
  key: 'labels' | 'training' | 'duel' | 'serving'
  title: string
  value: string
  detail: string
  /** `active` 는 지금 일이 일어나는 칸 — 많아야 하나. */
  state: 'idle' | 'active' | 'done' | 'error' | 'stopped'
  gauge?: { value: number; of: number }
  target: NowTarget | null
}

export interface NowInput {
  readiness: TrainingReadiness | undefined
  training: TrainingList | undefined
  models: ModelList | undefined
  duel: ModelDuelStatus | undefined
  swap: ModelSwapStatus | undefined
  authority: AuthorityState | undefined
  /** 권한을 올릴 신호(권한 탭과 같은 창의 집계) — 읽지 못했으면 undefined. */
  signal?: 'eligible' | 'unmet' | 'insufficient'
  /** 전용 모델 서버의 마지막 호출(`GET /health`) — 읽지 못했으면 undefined. */
  modelCalls?: NonNullable<HealthStatus['judge_calls']>[number]
  /** 클래스 id → 이름(없으면 id 그대로). */
  nameOf?: (id: string) => string
  /** 읽기가 실패했고 보일 마지막 값도 없는 것 — «읽는 중» 대신 «읽지 못함». */
  failed?: ReadonlySet<'readiness' | 'training' | 'models' | 'duel' | 'swap'>
}

export const NOTHING = '없음'

/** 판 이름 뒤의 조사 — 숫자를 읽은 소리에 맞춘다(v3 이 · v4 가). */
export function josa(version: string, withFinal: string, without: string): string {
  const last = version.at(-1) ?? ''
  // «로 / 으로» 는 ㄹ 받침(1 · 7 · 8)이면 «로» 다.
  const final = withFinal === '으로' ? '036' : '013678'
  return `${version} ${final.includes(last) ? withFinal : without}`
}
const subject = (v: string) => josa(v, '이', '가')
const topic = (v: string) => josa(v, '은', '는')
const object = (v: string) => josa(v, '을', '를')
const and = (v: string) => josa(v, '과', '와')
const to = (v: string) => josa(v, '으로', '로')

const none = (note: string, action?: NowAction): ModelsNow['you'] => ({ title: NOTHING, note, action })
const versionNumber = (v: string | null | undefined): number => Number.parseInt((v ?? '').replace(/^v/, ''), 10) || 0

const score = (d: ModelDuel) =>
  `같은 시험지 ${d.photos.toLocaleString()}장에서 ${topic(d.candidate)} ${d.candidate_wrong}장, ${topic(d.champion)} ${d.champion_wrong}장을 틀렸습니다.`

const QUESTIONS: NowAction = { do: 'questions', label: '문제 풀기' }
const EXAM: NowAction = { do: 'questions', label: '시험 문제 풀기', exam: true }
const judges = (label: string): NowAction => ({ do: 'go', target: 'judges', label })

export function modelsNow(i: NowInput): { now: ModelsNow | null; cells: NowCell[] } {
  return { now: nowOf(i), cells: cellsOf(i) }
}

/** 지금 한 문장 — 위에서부터 처음 맞는 것. 근거를 다 읽기 전에는 말하지 않는다(읽지 않은 값으로 문장을 지어내지 않게). */
function nowOf(i: NowInput): ModelsNow | null {
  const { readiness: r, training: t, models: m, duel, swap, nameOf = (id) => id } = i
  if (!r || !t || !m || (!duel && !i.failed?.has('duel')) || (!swap && !i.failed?.has('swap'))) return null

  const auto = t.enabled && t.auto?.enabled ? t.auto : undefined
  const serving = m.active_version ?? undefined
  const mlDecides = i.authority?.stage === 'ml_primary'
  const keep = serving ? `쓰는 모델은 ${serving} 그대로입니다.` : mlDecides ? '판정은 전용 모델 서버에 맡겨져 있습니다.' : '그동안은 VLM 이 판정합니다.'
  const latest = t.enabled ? t.runs[0] : undefined
  const duels = duel !== undefined && duel.state !== 'off' && duel.state !== 'simulated'
  const nextCheck = t.auto ? `다음 점검(${t.auto.check_minutes}분 안)` : '다음 점검'

  // 판정이 멈춰 있으면 학습 이야기보다 먼저다.
  if (i.modelCalls && failingNow(i.modelCalls) && (mlDecides || serving))
    return {
      tone: 'bad',
      now: mlDecides ? '전용 모델 서버가 답하지 않아 판정이 멈췄습니다.' : '전용 모델 서버가 답하지 않습니다.',
      why: mlDecides ? '이 시나리오는 전용 모델이 판정합니다. 답하지 않는 동안 찍은 것은 «판정 불가» 로 남습니다.' : '판정은 VLM 이 계속합니다. 모델과 견주는 일은 멈춰 있습니다.',
      you: {
        title: '전용 모델 서버가 켜져 있는지 보기',
        note: mlDecides ? '오래 걸리면 «권한 단계» 탭에서 한 단계 내리세요 — VLM 이 판정합니다.' : '오류의 까닭은 연결 상태에 있습니다.',
        action: judges('연결 상태 보기'),
      },
    }

  if (latest && (latest.state === 'queued' || latest.state === 'running')) {
    const pulse = t.checked_at ? trainingPulse(latest, Date.parse(t.checked_at)) : null
    const since = pulse ? (pulse.elapsedMin === 0 ? '방금' : `${pulse.elapsedMin}분 전에`) : ''
    if (pulse?.stalled)
      return {
        tone: 'bad',
        now: '학습기가 10분 넘게 답하지 않습니다.',
        why: `${since} 시작한 학습입니다. ${keep}`,
        you: { title: '학습기가 켜져 있는지 보기', note: '답하지 않으면 «학습» 칸에서 멈춘 것으로 처리합니다.', action: judges('연결 상태 보기') },
      }
    const began = latest.auto
      ? latest.auto.why === 'first_build'
        ? `두 클래스 이상이 라벨 ${latest.auto.threshold}장을 채워`
        : latest.auto.why === 'new_class'
          ? `새로 배울 ${(latest.auto.classes ?? []).map((id) => `«${nameOf(id)}»`).join(' · ')} 라벨이 ${latest.auto.threshold}장을 채워`
        : `새 라벨 ${latest.auto.new_labels}장이 기준(${latest.auto.threshold}장)에 닿아`
      : '관리자가'
    return {
      tone: 'wait',
      now: serving ? '새 모델을 배우고 있습니다.' : '첫 모델을 배우고 있습니다.',
      why: `${began} ${since} 시작했습니다. ${keep}`,
      you: none(serving && duels ? `끝나면 ${and(serving)} 겨룹니다.` : '끝나면 결과를 여기서 봅니다.'),
    }
  }

  if (swap?.mode === 'held' && swap.hold?.auto)
    return {
      tone: 'hold',
      now: '바꾼 모델을 잇달아 되돌려 모델 교체를 멈췄습니다.',
      why: `${keep} 배우고 겨루는 일은 계속하지만, 이긴 모델이 나와도 바꾸지 않습니다.`,
      you: {
        title: '이유를 보고 교체를 다시 열기',
        note: '조명 · 카메라 · 라벨 기준이 바뀌었는지 먼저 보세요.',
        action: { do: 'go', target: 'swap', label: '모델 교체 보기' },
      },
    }

  // 쓰는 판보다 새 후보 가운데 가장 새것 — 그보다 앞선 후보는 더 적은 라벨로 배운 판이라 기다리는 것이 아니다.
  const candidate = Object.entries(m.roles ?? {})
    .filter(([v, role]) => role === 'candidate' && versionNumber(v) > versionNumber(serving))
    .map(([v]) => v)
    .sort((a, b) => versionNumber(b) - versionNumber(a))[0]
  const pair = candidate !== undefined && duel?.candidate === candidate && duel.champion === serving
  const result = pair && duel.state === 'decided' && duel.duel?.candidate === candidate && duel.duel.champion === serving ? duel.duel : undefined
  const see: NowAction = { do: 'go', target: 'models', label: '모델 판 보기' }

  if (candidate && result?.passed) {
    const whyNot = swap?.winner?.version === candidate ? swap.winner.why_not : 'off'
    if (whyNot === undefined)
      return { tone: 'go', now: `${subject(candidate)} 겨루기를 이겼습니다.`, why: `${score(result)} ${nextCheck}에 스스로 바꿉니다.`, you: none('바꾼 뒤에도 앞 모델과 계속 견줍니다.') }
    // 쓰다가 물러났거나 그 뒤 사람이 다른 판을 고른 것은 기다리는 일이 아니다.
    if (whyNot !== 'served_before' && whyNot !== 'newer_choice')
      return {
        tone: 'hold',
        now: whyNot === 'authority' ? `${subject(candidate)} 이겼습니다. 이 시나리오는 사람이 바꿉니다.` : `${subject(candidate)} 이겼습니다. 바꿀지는 관리자가 정합니다.`,
        why: `${score(result)} ${whyNotText(whyNot, candidate) ?? ''}`,
        you: { title: `${to(candidate)} 바꿀지 정하기`, note: '아래 겨루기가 근거입니다.', action: see },
      }
  }
  if (candidate && !duels && t.provider !== 'mock') {
    const [c, s] = [candidate, serving].map((v) => m.versions.find((x) => x.version === v))
    const evidence = [c?.metrics && `학습기가 보고한 정확도 ${accuracyText(c.metrics)}`, s && `쓰는 ${topic(s.version)} ${accuracyText(s.metrics)}`].filter(Boolean)
    return {
      tone: 'hold',
      now: `새 모델 ${subject(candidate)} 승격을 기다립니다.`,
      why: `${evidence.length ? `${evidence.join(' · ')}. ` : ''}이 설치는 두 모델을 겨루지 않습니다. ${keep}`,
      you: { title: `${object(candidate)} 쓸지 정하기`, note: '승격하기 전에는 쓰이지 않습니다.', action: see },
    }
  }
  if (candidate && !serving && duel?.state === 'no_champion')
    return {
      tone: 'hold',
      now: `첫 모델 ${object(candidate)} 다 배웠습니다.`,
      why: `겨룰 상대가 없어 첫 모델은 스스로 쓰지 않습니다. ${keep}`,
      you: { title: `${object(candidate)} 쓸지 정하기`, note: '쓰기 시작하면 다음 모델부터는 스스로 겨룹니다.', action: see },
    }

  const retry = (label: string): NowAction => ({ do: 'train', label })
  const attempt = auto?.last_attempt
  if (attempt?.outcome === 'failed' && (!latest || attempt.at > latest.started_at))
    return {
      tone: 'bad',
      now: '배울 때가 됐지만 학습을 시작하지 못했습니다.',
      why: `${shortTime(attempt.at)}에 시도했습니다${attempt.detail ? `(${attempt.detail})` : ''}. ${auto?.next_eligible_at ? `${shortTime(auto.next_eligible_at)} 뒤에 다시 합니다.` : `${nextCheck}에 다시 합니다.`} ${keep}`,
      you: { title: '학습기가 켜져 있는지 보기', note: '고친 뒤 기다리지 않고 바로 시작할 수 있습니다.', action: retry('지금 다시 시도') },
    }
  if (latest?.state === 'failed')
    return {
      tone: 'bad',
      now: latest.abandoned_by !== undefined ? '마지막 학습을 멈춘 것으로 처리했습니다.' : '마지막 학습이 실패했습니다.',
      why: `${latest.message ? `${latest.message}. ` : ''}${keep}`,
      you: { title: '학습기가 켜져 있는지 보기', note: '고친 뒤 기다리지 않고 바로 시작할 수 있습니다.', action: retry('지금 다시 시도') },
    }
  if (t.enabled && t.provider === 'mock')
    return { tone: 'off', now: '모의 학습기라 실제로 배우지 않습니다.', why: '흐름을 보여 주는 설정입니다. 모의 모델은 겨루지 않고 스스로 쓰이지 않습니다.', you: none('실제로 쓰려면 설치자가 학습기를 연결합니다.') }

  if (candidate && serving && pair) {
    if (duel.state === 'waiting') {
      const short = Math.max(0, duel.photos_needed - (duel.photos ?? 0))
      const missing = duel.missing_classes?.map((id) => `«${nameOf(id)}»`).join(' · ')
      return {
        tone: 'wait',
        now: short > 0 ? `${object(candidate)} 다 배웠지만 겨룰 시험지가 ${short}장 모자랍니다.` : `${object(candidate)} 다 배웠지만 시험지에 ${missing} 사진이 없습니다.`,
        why: `${short > 0 ? '적은 사진으로 겨루면 운으로 갈립니다.' : '놓치면 안 되는 불량을 잡는지 볼 수 없습니다.'} ${topic(candidate)} 버리지 않고 기다립니다.`,
        you: { title: short > 0 ? `시험 문제 ${short}장 풀기` : '시험 문제 풀기', note: '시험지로 떼어 둔 사진만 나옵니다. 다른 사진의 답은 시험지가 되지 않습니다.', action: EXAM },
      }
    }
    if (duel.state === 'ready')
      return { tone: 'wait', now: `${and(candidate)} ${object(serving)} 곧 겨룹니다.`, why: `두 모델이 배운 적 없는 시험지 ${duel.photos ?? 0}장으로 ${nextCheck}에 시작합니다.`, you: none('끝나면 결과를 여기서 봅니다.') }
    if (duel.state === 'failed')
      return {
        tone: 'bad',
        now: '두 모델을 겨루지 못했습니다.',
        why: `${duel.last_attempt ? `${duel.last_attempt.detail}. ` : ''}${nextCheck}에 다시 합니다. ${keep}`,
        you: { title: '모델 서버가 켜져 있는지 보기', note: '돌아오면 스스로 다시 겨룹니다.', action: judges('연결 상태 보기') },
      }
  }

  const fresh = auto ? auto.new_labels : r.new_labels_since_model
  if (serving && t.enabled && (auto ? auto.why === 'basis_unknown' : fresh === undefined))
    return {
      tone: 'hold',
      now: `${subject(serving)} 무엇으로 배웠는지 몰라 새 라벨을 셀 수 없습니다.`,
      why: '학습 데이터 기록이 없는 모델입니다.',
      you: { title: '한 번 직접 학습 시작하기', note: '그 뒤부터는 셀 수 있습니다.', action: retry('학습 시작') },
    }

  if (!auto && (serving ? r.rebuild_suggested === true : r.build_ready === true)) {
    const gathered = serving ? `새 라벨 ${fresh}장이 모였습니다(기준 ${r.rebuild_min_new_labels}장).` : `두 클래스 이상이 라벨 ${r.min_per_class}장을 넘었습니다.`
    return t.enabled
      ? { tone: 'off', now: '배울 라벨이 모였지만 자동 학습이 꺼져 있습니다.', why: `${gathered} 켜는 것은 설치 설정입니다.`, you: { title: '학습 시작하기', note: '끝나면 결과를 여기서 봅니다.', action: retry('학습 시작') } }
      : {
          tone: 'off',
          now: '배울 라벨이 모였지만 학습기가 꺼진 설치입니다.',
          why: `${gathered} 켜는 것은 설치 설정(UVision:Training:Provider)입니다.`,
          you: { title: '데이터셋을 받아 따로 학습하기', note: '학습한 모델은 «후보 등록» 으로 들입니다.', action: { do: 'go', target: 'datasets', label: '데이터셋 보기' } },
        }
  }

  // 바꾼 뒤 · 겨룬 뒤의 결과는 다음 학습이 시작될 때까지 맨 위에 둔다.
  const watch = swap?.watch
  const undone = swap?.events[0]?.kind === 'rolled_back' ? swap.events[0] : undefined
  if (watch?.outcome === 'rolled_back' && serving === watch.previous && undone && (!latest || latest.started_at < undone.at)) {
    const split = swap?.live ? bySide(swap.live.items) : null
    const count = split ? split.candidate.length + split.champion.length : 0
    return {
      tone: 'bad',
      now: `${subject(watch.version)} 더 많이 틀려 ${to(watch.previous)} 되돌렸습니다.`,
      why: swap?.live ? `바꾼 뒤 ${score(swap.live)}` : '바꾼 뒤 앞 모델과 견주어 나빠진 것이 분명했습니다.',
      you: { title: count ? `갈린 사진 ${count}장 살펴보기` : '되돌린 까닭 보기', note: '라벨이 틀렸다면 고치세요. 다음 학습이 배웁니다.', action: { do: 'go', target: 'swap', label: '갈린 사진 보기' } },
    }
  }
  if (swap?.mode === 'held')
    return {
      tone: 'hold',
      now: '관리자가 모델 교체를 멈췄습니다.',
      why: `${swap.hold?.note ? `«${swap.hold.note}» ` : ''}이긴 모델이 나와도 바꾸지 않습니다. ${keep}`,
      you: { title: '끝났으면 교체를 다시 열기', note: '배우고 겨루는 일은 멈춘 동안에도 계속합니다.', action: { do: 'go', target: 'swap', label: '모델 교체 보기' } },
    }
  if (watch && !watch.outcome && serving === watch.version) {
    const won = duel?.duel?.candidate === watch.version && duel.duel.champion === watch.previous ? duel.duel : undefined
    return {
      tone: 'go',
      now: `${to(watch.version)} 바꿨습니다.${won ? (won.candidate_wrong < won.champion_wrong ? ' 같은 시험지에서 덜 틀렸습니다.' : ' 같은 시험지에서 나쁘지 않았습니다.') : ''}`,
      why: `${won ? `${score(won)} ` : ''}${and(watch.previous)} 견주며 지켜보는 중입니다(바꾼 뒤 답한 시험지 ${watch.photos} / ${watch.photos_target}장).`,
      you: none('나빠진 것이 분명하면 스스로 되돌립니다.'),
    }
  }

  const raise = i.authority && i.signal === 'eligible' ? nextStageUp(i.authority.stage) : null
  const mayRaise = raise !== null && !(givesMlAuthority(raise) && i.authority?.ml_authority_blocked)
  const you: ModelsNow['you'] = mayRaise
    ? { title: '권한 단계를 올릴지 정하기', note: `«${stageLabel(raise)}» 로 올릴 신호를 채웠습니다.`, action: { do: 'go', target: 'authority', label: '권한 보기' } }
    : none('문제를 풀면 라벨이 더 빨리 모입니다.', QUESTIONS)

  if (candidate && result && !result.passed)
    return { tone: 'wait', now: `새 모델 ${subject(candidate)} ${object(serving ?? '')} 이기지 못해 그대로 둡니다.`, why: `${score(result)} ${keep}`, you }

  if (auto && (auto.why === 'new_labels' || auto.why === 'new_class' || auto.why === 'first_build'))
    return { tone: 'go', now: '라벨이 모여 곧 스스로 배웁니다.', why: `${nextCheck}에 시작합니다. ${keep}`, you: none('끝나면 결과를 여기서 봅니다.') }

  if (!serving) {
    // 첫 모델에는 두 클래스가 있으면 된다 — 서버가 고른 «여는 클래스» 와 나머지 가운데 가장 많은 것.
    const opening = r.opening
    const lead = Math.max(0, ...r.classes.filter((c) => c.id !== opening?.id).map((c) => c.count))
    const short = opening ? Math.max(0, r.min_per_class - opening.count) + Math.max(0, r.min_per_class - lead) : 0
    const counts = r.classes.map((c) => `${nameOf(c.id)} ${c.count}`).join(' · ')
    return {
      tone: 'off',
      now: short > 0 ? `첫 모델까지 라벨 ${short}장이 남았습니다.` : '아직 쓰는 모델이 없습니다.',
      why: `두 클래스가 ${r.min_per_class}장씩 모이면 ${auto ? '스스로 첫 모델을 배웁니다' : '첫 모델을 배울 수 있습니다'}(지금 ${counts || '없음'}). 모자란 클래스는 나중에 배웁니다. ${keep}`,
      you: short > 0 ? { title: '문제 풀기', note: '답이 라벨이 됩니다. 결과 조회에서 확정해도 쌓입니다.', action: QUESTIONS } : none(''),
    }
  }
  if (auto?.why === 'interval' && auto.next_eligible_at && (fresh ?? 0) >= auto.threshold)
    return { tone: 'go', now: '라벨이 모여 다음 학습을 기다립니다.', why: `학습 사이 최소 간격이 있어 ${shortTime(auto.next_eligible_at)} 뒤에 시작합니다. ${keep}`, you }
  const left = Math.max(0, (auto?.threshold ?? r.rebuild_min_new_labels) - (fresh ?? 0))
  const last = t.runs.find((x) => x.state === 'completed')
  const unknown = untaughtClasses(m.versions.find((v) => v.version === serving), r.classes)
    .map((c) => `«${nameOf(c.id)}» ${c.count} / ${r.min_per_class}장`)
    .join(' · ')
  return {
    tone: 'go',
    now: auto ? `새 라벨이 ${left}장 더 모이면 스스로 다시 배웁니다.` : `새 라벨이 ${left}장 더 모이면 다시 배울 때입니다.`,
    why: `${keep}${last ? ` 마지막 학습은 ${shortTime(last.completed_at ?? last.started_at)}에 끝났습니다.` : ''}${unknown ? ` 아직 모르는 클래스가 있습니다(${unknown}). 그 사진은 VLM 이 맡습니다.` : ''}`,
    you,
  }
}

/** 판이 배우지 않은 클래스 — 무엇을 배웠는지 기록이 없는 판은 빈 목록(모른다는 것을 «모르는 클래스» 로 바꿔 말하지 않는다). */
export function untaughtClasses<T extends { id: string }>(version: { classes?: string[] | null } | undefined, declared: readonly T[]): T[] {
  const taught = version?.classes?.map((c) => c.toLowerCase())
  return taught ? declared.filter((c) => !taught.includes(c.id.toLowerCase())) : []
}

function cellsOf(i: NowInput): NowCell[] {
  const cells = [labelsCell(i), trainingCell(i), duelCell(i), servingCell(i)]
  // 지금 칸 하나만 강조한다 — 학습이나 겨루기에 일이 없으면 라벨이 모이는 중이다.
  if (cells[0].state === 'idle' && cells[0].value !== '—' && !cells.some((c) => c.state === 'active')) cells[0].state = 'active'
  return cells
}

const unread = (failed: boolean | undefined) => ({ value: '—', detail: failed ? '읽지 못했습니다' : '읽는 중', state: failed ? ('error' as const) : ('idle' as const) })

function labelsCell({ readiness: r, training: t, models: m, failed, nameOf = (id) => id }: NowInput): NowCell {
  const base = { key: 'labels' as const, title: '라벨', target: 'datasets' as const }
  if (!r || !t || !m) return { ...base, ...unread(failed?.has('readiness') || failed?.has('training') || failed?.has('models')) }
  const total = r.classes.reduce((sum, c) => sum + c.count, 0)
  const run = t.enabled ? t.runs[0] : undefined
  if (run && (run.state === 'queued' || run.state === 'running'))
    return run.auto?.why === 'new_labels'
      ? { ...base, value: `${run.auto.new_labels} / ${run.auto.threshold}장`, detail: '기준에 닿음', state: 'done', gauge: { value: run.auto.new_labels, of: run.auto.threshold } }
      : { ...base, value: `${total}장`, detail: '학습에 쓸 확정 라벨', state: 'done' }

  const auto = t.enabled ? t.auto : undefined
  const first = auto ? auto.why === 'first_build' || auto.why === 'first_build_not_ready' || m.versions.length === 0 : m.versions.length === 0
  const [value, of] = first ? [r.opening?.count ?? 0, r.min_per_class] : auto ? [auto.new_labels, auto.threshold] : [r.new_labels_since_model, r.rebuild_min_new_labels]
  if (value === undefined) return { ...base, value: '셀 수 없음', detail: `학습에 쓸 확정 라벨은 모두 ${total}장`, state: 'stopped' }
  return {
    ...base,
    value: `${value} / ${of}장`,
    detail: first ? (r.opening ? value >= of ? '첫 모델 — 두 클래스가 기준에 닿음' : `첫 모델까지 «${nameOf(r.opening.id)}»` : '아직 없음') : auto?.why === 'new_class' ? '새로 배울 클래스 — 기준에 닿음' : value >= of ? '새 라벨 — 기준에 닿음' : '마지막 학습 뒤 새 라벨',
    state: value >= of ? 'done' : 'idle',
    gauge: { value, of },
  }
}

function trainingCell({ training: t, failed }: NowInput): NowCell {
  const base = { key: 'training' as const, title: '학습', target: 'training' as const }
  if (!t) return { ...base, ...unread(failed?.has('training')) }
  // 꺼짐은 오류가 아니다 — 켜는 단추 대신 설정의 이름을 보인다(설치자의 설정 파일이다).
  if (!t.enabled) return { ...base, target: 'judges', value: '꺼짐', detail: '설치 설정 UVision:Training:Provider', state: 'idle' }
  const run = t.runs[0]
  const attempt = t.auto?.last_attempt
  if (attempt?.outcome === 'failed' && (!run || attempt.at > run.started_at))
    return { ...base, value: '시작 못 함', detail: t.auto?.next_eligible_at ? `다음 시도 ${shortTime(t.auto.next_eligible_at)}` : '다음 점검에 다시', state: 'error' }
  const byHand = t.auto && !t.auto.enabled ? '자동 꺼짐 — «학습 시작» 으로만' : null
  if (!run) return { ...base, value: '아직 없음', detail: byHand ?? '첫 모델을 기다림', state: 'idle' }
  if (run.state === 'queued' || run.state === 'running') {
    const pulse = t.checked_at ? trainingPulse(run, Date.parse(t.checked_at)) : null
    return {
      ...base,
      value: pulse && pulse.elapsedMin > 0 ? `${pulse.elapsedMin}분째` : '배우는 중',
      detail: pulse ? (pulse.seenAgoMin === null ? '학습기 응답 아직 없음' : `학습기 응답 ${pulse.seenAgoMin === 0 ? '방금' : `${pulse.seenAgoMin}분 전`}`) : '',
      state: pulse?.stalled ? 'error' : 'active',
    }
  }
  if (run.state === 'failed') return { ...base, value: '실패', detail: shortTime(run.updated_at), state: 'error' }
  if (run.state === 'cancelled') return { ...base, value: '취소함', detail: byHand ?? shortTime(run.updated_at), state: 'idle' }
  return { ...base, value: run.registered_version ? `${run.registered_version} 끝` : '끝', detail: byHand ?? shortTime(run.completed_at ?? run.updated_at), state: 'done' }
}

function duelCell({ duel, swap, failed }: NowInput): NowCell {
  const base = { key: 'duel' as const, title: '겨루기', target: 'duel' as const }
  if (!duel) return { ...base, ...unread(failed?.has('duel')) }
  const last = duel.duel
  const undone = last && swap?.watch?.outcome === 'rolled_back' && swap.watch.version === last.candidate && swap.watch.previous === last.champion
  const done = last && {
    ...base,
    value: `${last.candidate} ${undone ? '되돌림' : last.passed ? '통과' : '탈락'}`,
    detail: undone ? `바꾼 뒤 시험지 ${swap.live?.photos ?? swap.watch?.photos ?? 0}장` : `시험지 ${last.photos.toLocaleString()}장`,
    state: undone ? ('error' as const) : ('done' as const),
  }
  switch (duel.state) {
    case 'off':
      return { ...base, target: null, value: '하지 않음', detail: '학습기와 전용 모델 서버가 있어야 겨룸', state: 'idle' }
    case 'simulated':
      return { ...base, value: '하지 않음', detail: '모의 모델', state: 'idle' }
    case 'waiting': {
      const photos = duel.photos ?? 0
      return { ...base, value: `${photos} / ${duel.photos_needed}장`, detail: '시험지가 모이면 스스로', state: 'active', gauge: { value: photos, of: duel.photos_needed } }
    }
    case 'ready':
      return { ...base, value: '곧 시작', detail: `시험지 ${duel.photos ?? 0}장`, state: 'active' }
    case 'failed':
      return { ...base, value: '겨루지 못함', detail: '다음 점검에 다시', state: 'error' }
    default:
      return done ?? { ...base, target: null, value: '대기', detail: duel.state === 'no_champion' ? '첫 모델은 겨룰 상대가 없음' : '새 모델을 기다림', state: 'idle' }
  }
}

function servingCell({ models: m, swap, authority, failed }: NowInput): NowCell {
  const base = { key: 'serving' as const, title: '서빙', target: 'models' as const }
  if (!m) return { ...base, ...unread(failed?.has('models')) }
  if (!m.active_version) return { ...base, value: NOTHING, detail: authority?.stage === 'ml_primary' ? '전용 모델 서버에 맡김' : 'VLM 이 판정', state: 'idle' }
  const watch = swap?.watch && !swap.watch.outcome && swap.watch.version === m.active_version ? swap.watch : null
  const how = swap?.mode === 'held' ? '교체 멈춤' : watch ? `지켜보는 중 · ${watch.photos} / ${watch.photos_target}장` : swap?.mode === 'auto' ? '교체는 스스로' : '교체는 사람이'
  return {
    ...base,
    value: m.active_version,
    detail: [authority && stageLabel(authority.stage), how].filter(Boolean).join(' · '),
    state: swap?.mode === 'held' ? 'stopped' : 'done',
  }
}
