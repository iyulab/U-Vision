/**
 * 반응 클래스(주의 · 경보)의 알림음 — Web Audio 로 짧은 음을 낸다(파일 · 의존성 없음). 주의는 한 번, 경보는 세 번.
 * 브라우저가 소리를 막으면(사용자 동작 전 자동 재생 정책 — iOS Safari 등) 조용히 넘어간다: 화면 표지가 정본이고 소리는 덧붙임이다.
 * 실기기(태블릿)에서 들리는지는 확인하지 않았다(UNVERIFIED).
 */
export function playAlertSound(kind: 'notice' | 'stop'): void {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctx) return
    const ctx = new Ctx()
    const beeps = kind === 'stop' ? 3 : 1
    const frequency = kind === 'stop' ? 880 : 660
    for (let i = 0; i < beeps; i++) {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.frequency.value = frequency
      gain.gain.value = 0.2
      osc.connect(gain).connect(ctx.destination)
      const start = ctx.currentTime + i * 0.3
      osc.start(start)
      osc.stop(start + 0.18)
    }
    setTimeout(() => void ctx.close().catch(() => {}), beeps * 300 + 200)
  } catch {
    // 소리는 덧붙임 — 실패해도 판정 표시는 그대로다.
  }
  if (kind === 'stop') navigator.vibrate?.([200, 100, 200])
}
