import { stageLabel, nextStageUp, givesMlAuthority } from './authority'
import { accuracyText } from './models'
import { duelWaitText } from './modelDuel'
import { whyNotText } from './modelSwap'
import type { AuthorityState, DatasetSummaryList, ModelDuelStatus, ModelList, ModelSwapStatus, TrainingList, TrainingReadiness } from './types'

/**
 * 학습 · 모델 탭 맨 위의 개요(시안 `flywheel-console.html` ①) — 플라이휠 다섯 칸(라벨 · 데이터셋 · 학습 · 모델 판 · 권한)의 상태 칩과,
 * 지금 사람이 할 «다음 걸음» 하나. 모든 값은 이미 읽은 서버 응답에서 나온다 — 여기서 판정을 새로 하지 않는다.
 * 칸이 가리키는 곳(`target`)은 같은 탭의 칸이거나(`authority` 만 다른 탭) 없다(라벨은 결과 조회 · 문제 풀이에서 쌓인다).
 */
export type OverviewTarget = 'judges' | 'datasets' | 'training' | 'models' | 'swap' | 'authority'

export type OverviewTone = 'ok' | 'wait' | 'warn' | 'off'

export interface OverviewCell {
  key: 'labels' | 'datasets' | 'training' | 'models' | 'authority'
  title: string
  detail: string
  chip: string
  tone: OverviewTone
  target: OverviewTarget | null
}

export interface OverviewNext {
  text: string
  /** 다음 걸음을 하는 곳과 그 단추 문구 — 갈 곳이 없으면(라벨을 더 모은다 · 할 일 없음) null. */
  action: { target: OverviewTarget; label: string } | null
}

export interface OverviewInput {
  readiness: TrainingReadiness | undefined
  datasets: DatasetSummaryList | undefined
  training: TrainingList | undefined
  models: ModelList | undefined
  authority: AuthorityState | undefined
  /** 겨루기의 지금 — 결과는 지금 후보와 서빙 판의 것일 때만 근거로 쓴다. */
  duel?: ModelDuelStatus
  /** 이긴 판으로 엔진이 스스로 바꾸는지 · 멈춰 있는지. */
  swap?: ModelSwapStatus
  /** 격상 신호(권한 탭의 근거와 같은 창 집계) — 읽지 못했으면 undefined. */
  signal?: 'eligible' | 'unmet' | 'insufficient'
  /** 클래스 id → 이름(없으면 id 그대로). */
  nameOf?: (id: string) => string
  /** 읽기가 실패했고 보일 마지막 값도 없는 칸 — «읽는 중» 대신 «읽지 못함». */
  failed?: ReadonlySet<OverviewCell['key']>
}

const TRAINER_OFF = '학습기 꺼짐 — 설치자 설정(UVision:Training:Provider) · 따로 학습한 모델은 «후보 등록» 으로 들입니다.'

export function overview(i: OverviewInput): { cells: OverviewCell[]; next: OverviewNext | null } {
  const cells: OverviewCell[] = [labelsCell(i.readiness), datasetsCell(i.datasets), trainingCell(i.training), modelsCell(i.models), authorityCell(i.authority, i.signal)]
  // 못 읽은 칸은 «읽는 중» 으로 남기지 않는다 — 끝나지 않는 로딩처럼 보인다.
  return { cells: cells.map((c) => (i.failed?.has(c.key) ? { ...c, detail: '읽지 못했습니다', chip: '오류', tone: 'warn' as const } : c)), next: nextStep(i) }
}

function labelsCell(r: TrainingReadiness | undefined): OverviewCell {
  const base = { key: 'labels' as const, title: '라벨', target: null }
  if (!r) return { ...base, detail: '읽는 중', chip: '—', tone: 'wait' }
  const total = r.classes.reduce((sum, c) => sum + c.count, 0)
  const fewest = r.classes.length === 0 ? 0 : Math.min(...r.classes.map((c) => c.count))
  return {
    ...base,
    detail: `학습에 쓸 확정 라벨 ${total}장 · 클래스 ${r.classes.length}개 · 가장 적은 클래스 ${fewest}/${r.min_per_class}`,
    chip: r.build_ready ? '충분' : '부족',
    tone: r.build_ready ? 'ok' : 'wait',
  }
}

function datasetsCell(d: DatasetSummaryList | undefined): OverviewCell {
  const base = { key: 'datasets' as const, title: '데이터셋', target: 'datasets' as const }
  if (!d) return { ...base, detail: '읽는 중', chip: '—', tone: 'wait' }
  if (d.datasets.length === 0) return { ...base, detail: '아직 없음', chip: '없음', tone: 'wait' }
  return { ...base, detail: `${d.datasets.length}개 · 최근 ${d.datasets[0].export_id}(${d.datasets[0].total}장)`, chip: '있음', tone: 'ok' }
}

function trainingCell(t: TrainingList | undefined): OverviewCell {
  const base = { key: 'training' as const, title: '학습', target: 'training' as const }
  if (!t) return { ...base, detail: '읽는 중', chip: '—', tone: 'wait' }
  // 꺼짐은 오류가 아니다 — 회색 칩과 켜는 설정의 이름(켜는 단추는 없다, 설치자의 설정 파일이다).
  if (!t.enabled) return { ...base, target: 'judges', detail: TRAINER_OFF, chip: '꺼짐', tone: 'off' }
  const latest = t.runs[0]
  if (!latest) return { ...base, detail: '아직 학습한 적이 없습니다', chip: '없음', tone: 'wait' }
  if (latest.state === 'failed') return { ...base, detail: `최근 학습 실패${latest.message ? ` — ${latest.message}` : ''}`, chip: '실패', tone: 'warn' }
  if (latest.state === 'cancelled') return { ...base, detail: '최근 학습을 취소했습니다', chip: '취소됨', tone: 'wait' }
  if (latest.state !== 'completed') return { ...base, detail: '학습 중', chip: '학습 중', tone: 'wait' }
  return { ...base, detail: `마지막 완료${latest.registered_version ? ` · 후보 ${latest.registered_version}` : ''}`, chip: '완료', tone: 'ok' }
}

function candidatesOf(m: ModelList): string[] {
  return Object.entries(m.roles ?? {})
    .filter(([, role]) => role === 'candidate')
    .map(([v]) => v)
}

function modelsCell(m: ModelList | undefined): OverviewCell {
  const base = { key: 'models' as const, title: '모델 판', target: 'models' as const }
  if (!m) return { ...base, detail: '읽는 중', chip: '—', tone: 'wait' }
  const candidates = candidatesOf(m)
  const serving = m.active_version ? `서빙 ${m.active_version}` : '서빙 판 없음'
  const detail = candidates.length > 0 ? `${serving} · 후보 ${candidates.join(' · ')}` : serving
  if (candidates.length > 0) return { ...base, detail, chip: `승격 대기 ${candidates.length}`, tone: 'warn' }
  return { ...base, detail, chip: m.active_version ? '서빙 중' : '없음', tone: m.active_version ? 'ok' : 'wait' }
}

const SIGNAL_CHIP: Record<NonNullable<OverviewInput['signal']>, { chip: string; tone: OverviewTone }> = {
  eligible: { chip: '격상 신호 충족', tone: 'ok' },
  unmet: { chip: '신호 미충족', tone: 'wait' },
  insufficient: { chip: '표본 부족', tone: 'wait' },
}

function authorityCell(a: AuthorityState | undefined, signal: OverviewInput['signal']): OverviewCell {
  const base = { key: 'authority' as const, title: '권한', target: 'authority' as const }
  if (!a) return { ...base, detail: '읽는 중', chip: '—', tone: 'wait' }
  const next = nextStageUp(a.stage)
  const detail = next ? `${stageLabel(a.stage)} → ${stageLabel(next)}` : stageLabel(a.stage)
  // 다음 단계가 ML 에 권한을 주는데 서버가 막으면(ML 판정원 없음) 그 이유가 칸의 내용이다.
  if (next && givesMlAuthority(next) && a.ml_authority_blocked) return { ...base, detail: `${detail} — ${a.ml_authority_blocked}`, chip: '막힘', tone: 'off' }
  // 칩은 다음 단계로 가는 신호의 상태(권한 탭의 격상 근거와 같은 값) — 맨 위 단계이거나 신호를 못 읽었으면 단계 이름.
  if (next && signal) return { ...base, detail, ...SIGNAL_CHIP[signal] }
  return { ...base, detail, chip: stageLabel(a.stage), tone: 'ok' }
}

/**
 * 다음 걸음 하나 — 위에서부터 처음 맞는 것. 학습 준비 · 학습 기록 · 모델 판 셋을 다 읽기 전에는 말하지 않는다: 하나라도 비면 «학습기가
 * 꺼졌다» · «할 일 없음» 같은 말을 읽지 않은 값으로 지어내게 된다(그 사이 후보가 기다리고 있을 수 있다).
 */
function nextStep({ readiness: r, training: t, models: m, duel: status, swap, nameOf = (id) => id }: OverviewInput): OverviewNext | null {
  if (!r || !t || !m) return null
  const latest = t.enabled ? t.runs[0] : undefined
  if (latest && latest.state !== 'completed' && latest.state !== 'failed' && latest.state !== 'cancelled')
    return { text: '학습 중입니다 — 끝나면 후보 판이 «모델 판» 목록에 올라오고, 서빙에는 아직 쓰이지 않습니다.', action: { target: 'training', label: '학습 보기' } }

  if (swap?.mode === 'held' && swap.hold?.auto)
    return { text: '바꾼 판을 잇달아 되돌려 모델 교체를 멈췄습니다 — 이유를 보고 다시 여세요.', action: { target: 'swap', label: '모델 교체 보기' } }

  const winner = swap?.winner
  // 쓰다가 물러난 판은 기다리는 후보가 아니다 — 관리자가 할 일로 올리지 않는다.
  if (winner?.why_not !== 'served_before') {
    const candidate = candidatesOf(m).sort((a, b) => versionNumber(b) - versionNumber(a))[0]
    if (candidate) {
      // 스스로 바꾸는 설치에서 아직 겨루지 않은 후보는 사람의 승격이 아니라 겨루기를 기다린다.
      const undecided = status?.candidate === candidate && status.state !== 'decided' ? duelWaitText(status, nameOf) : null
      if (swap?.mode === 'auto' && undecided) return { text: undecided, action: { target: 'swap', label: '모델 교체 보기' } }
      const d = status?.duel
      // 겨룬 뒤에는 그 결과가 근거다 — 학습기가 보고한 정확도는 판마다 다른 사진으로 잰 값이라 두 판을 견주지 못한다.
      if (d && d.candidate === candidate && d.champion === m.active_version) {
        const score = `같은 시험지 ${d.photos}장에서 ${d.candidate_wrong}장 틀림, 서빙 중 ${d.champion} 는 ${d.champion_wrong}장`
        const own = d.passed && winner?.version === candidate ? winner : null
        if (own && !own.why_not)
          return { text: `후보 ${candidate} 가 겨루기를 통과했습니다(${score}). 다음 점검에서 스스로 바꿉니다.`, action: { target: 'swap', label: '모델 교체 보기' } }
        const why = own && own.why_not !== 'off' ? ` ${whyNotText(own.why_not, candidate)}` : ' 서빙에는 아직 쓰이지 않습니다.'
        return {
          text: d.passed
            ? `후보 ${candidate} 가 겨루기를 통과해 승격을 기다립니다(${score}).${why}`
            : `후보 ${candidate} 는 겨루기에서 탈락했습니다(${score}). 서빙은 ${d.champion} 그대로 두는 것을 권합니다.`,
          action: { target: 'models', label: '모델 판 보기' },
        }
      }
      const c = m.versions.find((v) => v.version === candidate)
      const s = m.versions.find((v) => v.version === m.active_version)
      const evidence = [
        c?.metrics ? `학습기 보고 정확도 ${accuracyText(c.metrics)}` : null,
        s ? `서빙 중 ${s.version} 는 ${accuracyText(s.metrics)}` : null,
        c?.export_id ? `근거 데이터셋 ${c.export_id}` : null,
      ].filter((x): x is string => x !== null)
      return {
        text: `후보 ${candidate} 가 승격을 기다립니다${evidence.length ? `(${evidence.join(' · ')})` : ''}. 서빙에는 아직 쓰이지 않습니다.`,
        action: { target: 'models', label: '모델 판 보기' },
      }
    }
  }

  if (latest?.state === 'failed')
    return { text: `최근 학습이 실패했습니다${latest.message ? ` — ${latest.message}` : ''}. 학습기 연결 상태를 확인하세요.`, action: { target: 'judges', label: '연결 상태 보기' } }

  const perClass = r.classes.map((c) => `${nameOf(c.id)} ${c.count}`).join(' · ')
  // 자동 재학습이 켜져 있으면 «학습할 때» 는 서버의 판정이 정한다 — 서빙 판 기준의 재빌드 신호와 다를 수 있다(마지막 학습의 데이터 기준 · 최소 간격).
  const a = t.enabled && t.auto?.enabled ? t.auto : undefined
  if (a) {
    const soon = `다음 점검(${a.check_minutes}분 안)에`
    switch (a.why) {
      case 'first_build':
        return { text: `클래스마다 확정 라벨이 기준(${a.threshold}장)을 넘었습니다(${perClass}) — ${soon} 첫 모델을 스스로 학습합니다.`, action: { target: 'training', label: '학습 보기' } }
      case 'new_labels':
        return { text: `마지막 학습 이후 새 라벨 ${a.new_labels}장이 재학습 기준(${a.threshold}장)을 넘었습니다 — ${soon} 스스로 재학습합니다.`, action: { target: 'training', label: '학습 보기' } }
      case 'first_build_not_ready':
        return {
          text: `라벨이 더 필요합니다 — 클래스마다 ${a.threshold}장(지금 ${perClass || '없음'}). 채워지면 첫 모델을 스스로 학습합니다. 라벨은 작업자의 확인 질문 답과 결과 조회의 확정으로 쌓입니다.`,
          action: null,
        }
      case 'not_enough_labels':
        return {
          text: `할 일 없음 — ${r.active_version ? `서빙 ${r.active_version}. ` : ''}마지막 학습 이후 새 라벨 ${a.new_labels ?? 0}장, ${a.threshold}장이 쌓이면 스스로 재학습합니다.`,
          action: null,
        }
      case 'interval':
        if (a.last_attempt?.outcome === 'failed')
          return { text: `마지막 자동 학습 시작이 실패했습니다${a.last_attempt.detail ? ` — ${a.last_attempt.detail}` : ''}. 최소 간격(${a.min_interval_hours}시간) 뒤 다시 해 봅니다.`, action: { target: 'judges', label: '연결 상태 보기' } }
        break // 최소 간격만 남았다 — 아래의 보통 문장(라벨 상태)으로
    }
  }
  const wantsModel = r.active_version === undefined ? r.build_ready === true : r.rebuild_suggested === true
  if (wantsModel) {
    const why =
      r.active_version === undefined
        ? `클래스마다 확정 라벨이 기준(${r.min_per_class}장)을 넘었습니다(${perClass})`
        : `${r.active_version} 이후 새 라벨 ${r.new_labels_since_model ?? 0}장이 재학습 기준(${r.rebuild_min_new_labels}장)을 넘었습니다`
    if (t.enabled) return { text: `${why} — 학습을 시작할 수 있습니다.`, action: { target: 'training', label: '학습 시작으로' } }
    return { text: `${why} — 학습기가 꺼진 설치입니다: 데이터셋을 만들어 받은 뒤 따로 학습한 모델을 «후보 등록» 으로 들입니다.`, action: { target: 'datasets', label: '데이터셋 보기' } }
  }
  if (r.active_version === undefined)
    return {
      text: `라벨이 더 필요합니다 — 클래스마다 ${r.min_per_class}장(지금 ${perClass || '없음'}). 라벨은 작업자의 확인 질문 답과 결과 조회의 확정으로 쌓입니다.`,
      action: null,
    }
  return {
    text: `할 일 없음 — 서빙 ${r.active_version}. 새 라벨이 ${r.rebuild_min_new_labels}장 쌓이면 재학습을 권합니다(지금 ${r.new_labels_since_model ?? '—'}장).`,
    action: null,
  }
}

function versionNumber(v: string): number {
  return Number.parseInt(v.replace(/^v/, ''), 10) || 0
}
