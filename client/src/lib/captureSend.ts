import { inspectImageV2 } from './api'
import { openCaptureQueue, type QueuedCapture } from './captureQueue'
import { createQueueSender } from './queueSender'
import type { InspectResult } from './types'
import { toInspectResult } from './verification'

/**
 * 큐 항목 하나를 서버로 보낸다 — 모든 판정을 결과 v2 로 부른다. v1 은 기권(판정원이 «모름» 으로 답함)을 503 으로만
 * 알려 운영 화면이 그 기록을 사람 확인으로 이을 수 없고, 다중 분류는 v1 으로 받지 않는다(400). 항목 id 가 멱등 키다(다시 보내도
 * 한 번만 판정).
 */
export async function sendCapture(item: QueuedCapture): Promise<InspectResult> {
  const blob = new Blob([item.bytes], { type: item.type })
  if (item.classification)
    return toInspectResult(
      await inspectImageV2(blob, item.scenarioId, item.deviceId, item.deviceLabel, {}, item.capturedAt, item.id),
      item.classification.classes,
    )
  if (item.reactions)
    return toInspectResult(
      await inspectImageV2(blob, item.scenarioId, item.deviceId, item.deviceLabel, {}, item.capturedAt, item.id),
      undefined,
      item.reactions.classes,
    )
  if (item.expectedPart !== undefined)
    return toInspectResult(
      await inspectImageV2(
        blob,
        item.scenarioId,
        item.deviceId,
        item.deviceLabel,
        { expectedPart: item.expectedPart, observedCode: item.observedCode },
        item.capturedAt,
        item.id,
      ),
    )
  return toInspectResult(
    await inspectImageV2(blob, item.scenarioId, item.deviceId, item.deviceLabel, {}, item.capturedAt, item.id),
  )
}

export type CaptureSender = ReturnType<typeof createQueueSender<InspectResult>> & {
  count: () => Promise<number>
  add: (item: QueuedCapture) => Promise<void>
  peek: (limit: number) => Promise<QueuedCapture[]>
  /**
   * 기기가 큐 저장소를 지켜 주기로 했는가(`navigator.storage.persist()`) — false 면 브라우저가 저장 공간이 모자라거나
   * (Safari) 사이트를 한동안 쓰지 않을 때 큐를 지울 수 있다. 판단할 수 없는 브라우저는 null.
   */
  durable: boolean | null
}

let sender: Promise<CaptureSender | null> | undefined

/**
 * 앱 전체에 하나뿐인 보내기 통로(같은 항목이 두 통로로 나가지 않게). IndexedDB 를 열 수 없으면 null —
 * 호출부는 큐 없이 바로 보낸다(오늘의 동작).
 */
export function getCaptureSender(): Promise<CaptureSender | null> {
  sender ??= openCaptureQueue()
    .then(async (queue) => {
      // Safari 등은 오래 안 쓴 사이트 저장소를 비운다 — 지속 저장을 한 번 요청한다(거절돼도 큐는 동작).
      const durable = await requestDurableStorage()
      return { ...createQueueSender(queue, sendCapture), count: queue.count, add: queue.add, peek: queue.peek, durable }
    })
    .catch(() => null)
  return sender
}

/** 기기에서 판정을 기다리는 캡처 — 먼저 찍은 것부터 `limit` 건. 큐를 쓸 수 없는 기기는 빈 목록. */
export async function waitingCaptures(limit: number): Promise<QueuedCapture[]> {
  return (await (await getCaptureSender())?.peek(limit)) ?? []
}

async function requestDurableStorage(): Promise<boolean | null> {
  const storage = typeof navigator === 'undefined' ? undefined : navigator.storage
  if (!storage?.persist) return null
  try {
    return (await storage.persisted?.()) || (await storage.persist())
  } catch {
    return null
  }
}
