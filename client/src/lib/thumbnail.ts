/** 장부에 남기는 작은 사진의 긴 변(px) — 품목을 알아볼 만큼만, 항목당 15~25 KB 안팎. */
export const THUMB_MAX_EDGE = 320

/**
 * 캡처 바이트에서 작은 사진을 만든다 — 못 만들면(디코딩 실패 · 캔버스를 쓸 수 없는 환경) null. 호출부는 항목을 «사진 없음» 으로
 * 남긴다(시각 · 사유가 있어야 품목을 찾는다). 서버 호출 없음 — 보낼 때 이미 손에 있는 바이트를 줄인다.
 */
export async function makeThumbnail(bytes: ArrayBuffer, type: string): Promise<{ bytes: ArrayBuffer; type: string } | null> {
  try {
    if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas === 'undefined') return null
    const bitmap = await createImageBitmap(new Blob([bytes], { type }))
    try {
      const scale = Math.min(1, THUMB_MAX_EDGE / Math.max(bitmap.width, bitmap.height))
      const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)))
      const ctx = canvas.getContext('2d')
      if (!ctx) return null
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.7 })
      return { bytes: await blob.arrayBuffer(), type: 'image/jpeg' }
    } finally {
      bitmap.close()
    }
  } catch {
    return null
  }
}
