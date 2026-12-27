import { sameClass } from './labels'
import type { CriteriaChange, CriteriaTrial, CriteriaTrialItem, CriteriaTrialSummary } from './types'

/** 두 글의 답이 어떻게 갈렸는가 — 새로 틀림 · 더 맞힘 · 틀린 채 답만 바뀜 · 그대로. */
export interface TrialSides {
  lost: CriteriaTrialItem[]
  gained: CriteriaTrialItem[]
  moved: CriteriaTrialItem[]
  same: CriteriaTrialItem[]
}

/** 판결이 센 사진 — 판결하지 않은 시험(`too_few`)은 물은 것 전부, 그 밖엔 무작위로 떼어 둔 시험지만. */
export function countedItems(trial: CriteriaTrial): CriteriaTrialItem[] {
  return trial.verdict === 'too_few' ? trial.items : trial.items.filter((i) => i.exam)
}

export function trialSides(items: readonly CriteriaTrialItem[]): TrialSides {
  const sides: TrialSides = { lost: [], gained: [], moved: [], same: [] }
  for (const item of items) {
    const was = isRight(item.current, item.truth)
    const now = isRight(item.proposed, item.truth)
    if (was && !now) sides.lost.push(item)
    else if (!was && now) sides.gained.push(item)
    else if ((item.current ?? '').toLowerCase() !== (item.proposed ?? '').toLowerCase()) sides.moved.push(item)
    else sides.same.push(item)
  }
  return sides
}

export function isRight(answer: string | undefined, truth: string): boolean {
  return answer !== undefined && sameClass(answer, truth)
}

export interface TrialHeadline {
  tone: 'good' | 'bad' | 'plain'
  text: string
  /** 첫 줄만으로는 오해할 자리에 붙는 말. */
  note?: string
}

/** 끝난 시험의 첫 줄 — 좋고 나쁨은 서버의 판결이 허락할 때만 말한다. */
export function trialHeadline(trial: CriteriaTrial, sum: CriteriaTrialSummary, sides: TrialSides, needed: number, nameOf: (id: string) => string): TrialHeadline {
  const gained = sides.gained.length
  const lost = sides.lost.length
  const counts =
    gained && lost ? `새 기준이 ${gained}장을 더 맞히고 ${lost}장을 새로 틀립니다`
    : gained ? `새 기준이 ${gained}장을 더 맞힙니다`
    : lost ? `새 기준이 ${lost}장을 새로 틀립니다`
    : '맞고 틀린 것이 지금 기준과 같습니다'
  const missedMore = sum.proposed_missed - sum.current_missed
  switch (trial.verdict) {
    case 'too_few': {
      const exam = trial.items.filter((i) => i.exam).length
      if (trial.missing_classes)
        return {
          tone: 'plain',
          text: `«${trial.missing_classes.map(nameOf).join('» · «')}» 사진이 없어 나아졌다고 말할 수 없습니다`,
          note: '놓치면 안 되는 것의 사진이 있어야 놓치는지 압니다. «사진 확인» 에서 답하면 쌓입니다.',
        }
      return {
        tone: 'plain',
        text: `견줄 사진이 ${exam}장뿐이라 나아졌다고 말할 수 없습니다`,
        note:
          `아래는 답만 나란히 놓은 것입니다. «사진 확인» 에서 답한 사진 일부가 무작위로 견줄 사진이 되고, ${needed}장이 되면 좋고 나쁨을 말합니다.` +
          (trial.items.length > exam ? ' 작업자가 고친 사진은 지금 기준이 틀린 것이 많아 새 기준에 유리하게 보입니다.' : ''),
      }
    }
    case 'repeated':
      return {
        tone: 'plain',
        text: `${counts} — 같은 사진으로 ${trial.number}번째입니다`,
        note: `여러 번 고쳐 같은 사진에 맞추면 우연히 이길 수 있습니다. 새로 답한 사진이 ${trial.photos_short ?? needed}장 더 있으면 다시 말할 수 있습니다.`,
      }
    case 'passed':
      return { tone: gained > lost ? 'good' : 'plain', text: counts }
    default:
      return missedMore > 0
        ? { tone: 'bad', text: `새 기준은 놓치면 안 되는 것을 ${missedMore}장 더 놓칩니다` }
        : { tone: lost > gained ? 'bad' : 'plain', text: counts, note: lost > gained ? undefined : '이 사진 수로는 새 기준이 더 틀리지 않는다고 말하기에 모자랍니다.' }
  }
}

/** «48장 중 틀린 답 9장 → 4장 · 놓친 불량 3장 → 0장» — 결과와 바꾼 기록이 같은 문장을 쓴다. */
export function summaryLine(sum: CriteriaTrialSummary): string {
  return `${sum.photos}장 중 틀린 답 ${sum.current_wrong}장 → ${sum.proposed_wrong}장 · 놓치면 안 되는 것을 놓침 ${sum.current_missed}장 → ${sum.proposed_missed}장`
}

export interface CriteriaVersion {
  text: string
  /** 이 글을 쓰기 시작한 시각 — 기록을 시작하기 전의 글이면 없다. */
  at?: string
  change?: CriteriaChange
}

/** 바꾼 기록(최신 먼저)을 글 하나에 한 칸으로 — 끝에 기록을 시작하기 전의 글이 붙는다. */
export function versionsOf(changes: readonly CriteriaChange[]): CriteriaVersion[] {
  const versions: CriteriaVersion[] = changes.map((change) => ({ text: change.to, at: change.at, change }))
  const first = changes[changes.length - 1]
  return first ? [...versions, { text: first.from }] : versions
}

export interface DiffPart {
  kind: 'same' | 'added' | 'removed'
  text: string
}

/** 이보다 긴 글은 낱말마다 견주지 않는다 — 칸 수가 두 글의 낱말 수의 곱이다. */
const MAX_WORDS = 600

/** 낱말 단위로 무엇이 바뀌었나(공백은 앞 낱말에 붙는다). */
export function diffWords(from: string, to: string): DiffPart[] {
  const a = from.match(/\s*\S+\s*/g) ?? []
  const b = to.match(/\s*\S+\s*/g) ?? []
  if (a.length > MAX_WORDS || b.length > MAX_WORDS) return [{ kind: 'removed', text: from }, { kind: 'added', text: to }]
  const same = (i: number, j: number) => a[i].trim() === b[j].trim()
  // longest[i][j] = a[i..] 와 b[j..] 의 가장 긴 공통 부분열.
  const longest = Array.from({ length: a.length + 1 }, () => Array.from({ length: b.length + 1 }, () => 0))
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--) longest[i][j] = same(i, j) ? longest[i + 1][j + 1] + 1 : Math.max(longest[i + 1][j], longest[i][j + 1])

  const parts: DiffPart[] = []
  const push = (kind: DiffPart['kind'], text: string) => {
    const last = parts[parts.length - 1]
    if (last?.kind === kind) last.text += text
    else parts.push({ kind, text })
  }
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && same(i, j)) {
      push('same', b[j++])
      i++
    } else if (i < a.length && (j === b.length || longest[i + 1][j] >= longest[i][j + 1])) push('removed', a[i++])
    else push('added', b[j++])
  }
  return parts
}
