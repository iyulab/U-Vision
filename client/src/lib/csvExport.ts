import { classNameOf, operativeLabel } from './labels'
import { localDayOf } from './localDay'
import { takenAt } from './resultFilter'
import type { JudgeSources, Scenario, StoredLabel, StoredResult } from './types'
import { termOf } from './verification'

/**
 * 검사 결과 CSV — 결과 조회 화면이 불러온 레코드와 사람 라벨을 그대로 옮긴다(서버 왕복 없음).
 * 열 이름은 API 필드 이름을 따르고, 값은 저장값 그대로다. `local_time` 만 더한 열이다 — 찍은 시각을 이 기기의 시각으로. 오투입 확인이면 판정을 일치/불일치로 읽은 열을, 불량 유형을
 * 나눈 레코드가 있으면 `class`(id) 와 `class_label`(표시 이름, 없으면 id) 열을 더한다.
 * 스프레드시트에서 바로 열리도록 UTF-8 BOM · CRLF 를 쓰고, 셀이 수식으로 실행되지 않게 수식 시작 문자를 막는다.
 */
export function resultsToCsv(
  results: StoredResult[],
  labels: Map<string, StoredLabel>,
  scenario?: Pick<Scenario, 'type' | 'classes'>,
  /** 판정마다 실제로 답을 쓴 판정원(결정 장부) — 있으면 `judged_by` 열. 장부가 없는 기록은 빈 칸이다(지어내지 않는다). */
  sources?: Map<string, JudgeSources>,
): string {
  const scenarioType = scenario?.type
  const verification = scenarioType === 'verification'
  const nameOf = classNameOf(scenario)
  const typed = results.some((r) => r.class !== undefined)
  // 반응(판정 시점 값)이 있는 레코드가 하나라도 있을 때만 — 반응을 쓰지 않는 시나리오의 CSV 는 그대로.
  const alerted = results.some((r) => r.alert !== undefined)
  // 기권(판정원이 «모름») 레코드가 하나라도 있을 때만 — 그 행의 verdict(NG)는 판정이 아니라 fail-closed 보기다.
  const abstentions = results.some((r) => r.abstained === true)
  // 판정하지 못한 레코드도 같다 — verdict(NG)가 판정으로 읽히지 않게 사유 열을 더한다. 나중에 판정한 것은 그 시각을 싣는다.
  const unjudged = results.some((r) => r.unjudged !== undefined)
  const judgedLater = results.some((r) => r.judged_at !== undefined)
  // 전용 모델이 판정한 레코드가 있으면 VLM 은 무엇이라 했는지, 교차 확인이 빠진 것이 있으면 누가 답하지 못했는지.
  const opinions = results.some((r) => r.vlm !== undefined)
  const unanswered = results.some((r) => r.unanswered !== undefined)
  const versioned = results.some((r) => r.ml?.model_version !== undefined)
  const judged = results.some((r) => sources?.get(r.image_id)?.operative !== undefined)
  const header = [
    'image_id',
    'timestamp',
    'captured_at',
    'local_time',
    'verdict',
    ...(typed ? ['class', 'class_label'] : []),
    ...(verification ? ['verdict_term', 'expected_part', 'observed_code'] : []),
    'confidence',
    'findings',
    'device_label',
    'device_id',
    'ml_label',
    'ml_confidence',
    'agreement',
    'requires_review',
    'human_label',
    ...(alerted ? ['alert'] : []),
    ...(abstentions ? ['abstained'] : []),
    ...(unjudged ? ['unjudged'] : []),
    ...(judgedLater ? ['judged_at'] : []),
    ...(opinions ? ['vlm_label', 'vlm_confidence', 'vlm_findings'] : []),
    ...(unanswered ? ['unanswered'] : []),
    ...(judged ? ['judged_by'] : []),
    ...(versioned ? ['ml_model_version'] : []),
  ]
  const rows = results.map((r) => [
    r.image_id,
    r.timestamp,
    r.captured_at,
    localTime(takenAt(r)),
    r.verdict,
    ...(typed ? [r.class, r.class === undefined ? undefined : nameOf(r.class)] : []),
    ...(verification ? [termOf(r.verdict, scenarioType), r.expected_part, r.observed_code] : []),
    r.confidence,
    r.findings,
    r.device_label,
    r.device_id,
    r.ml?.label,
    r.ml?.confidence,
    r.agreement,
    r.requires_review,
    operativeLabel(labels.get(r.image_id)),
    ...(alerted ? [r.alert] : []),
    ...(abstentions ? [r.abstained === true] : []),
    ...(unjudged ? [r.unjudged] : []),
    ...(judgedLater ? [r.judged_at] : []),
    ...(opinions ? [r.vlm?.class, r.vlm?.confidence, r.vlm?.findings] : []),
    ...(unanswered ? [r.unanswered] : []),
    ...(judged ? [sources?.get(r.image_id)?.operative] : []),
    ...(versioned ? [r.ml?.model_version] : []),
  ])
  return csvOf([header, ...rows])
}

type Cell = string | number | boolean | undefined | null

/** 줄들을 CSV 한 덩이로 — UTF-8 BOM · CRLF · 수식 막기를 모든 내보내기가 같이 쓴다. */
export const csvOf = (rows: Cell[][]): string => '﻿' + rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n'

/** 스프레드시트가 날짜로 읽는 현지 시각 — `2026-12-27 14:03:05`. */
function localTime(d: Date): string {
  const two = (n: number) => String(n).padStart(2, '0')
  return Number.isNaN(d.getTime()) ? '' : `${localDayOf(d)} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`
}

/** 한 셀 — 빈 값은 빈 칸, 쉼표 · 따옴표 · 줄바꿈은 따옴표로 감싼다. */
function cell(value: Cell): string {
  if (value === undefined || value === null) return ''
  let s = String(value)
  // 수식 주입 — 스프레드시트가 =, +, -, @, 탭, CR 로 시작하는 셀을 수식으로 해석한다. 숫자는 그대로 둔다.
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** 파일 이름 — 시나리오 · 날짜(기간이면 `첫날_끝날`). 둘 다 서버가 화이트리스트로 거른 id 라 그대로 쓴다. */
export function csvFileName(scenarioId: string, date: string): string {
  return `u-vision-${scenarioId}-${date}.csv`
}

/** 브라우저 다운로드 — Blob 링크를 눌러 저장하고 바로 놓는다. */
export function downloadCsv(fileName: string, csv: string): void {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.click()
  // 클릭이 내려받기를 시작한 뒤에 놓는다 — 같은 틱에 놓으면 브라우저에 따라 내려받기가 취소된다.
  setTimeout(() => URL.revokeObjectURL(url), 0)
}
