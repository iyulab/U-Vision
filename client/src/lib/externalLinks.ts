import type { MouseEvent } from 'react'

/**
 * 밖으로 나가는 링크를 새 창으로 연다(부모의 `onClickCapture` 에 건다) — 같은 창이면 카메라와 판정을 기다리는 화면이 사라진다.
 * 링크가 웹 컴포넌트 안에 있어도 찾도록 이벤트가 지나온 길에서 고른다.
 */
export function openExternalInNewWindow(e: MouseEvent) {
  const link = e.nativeEvent.composedPath().find((n): n is HTMLAnchorElement => n instanceof HTMLAnchorElement)
  if (!link || link.origin === window.location.origin) return
  link.target = '_blank'
  link.rel = 'noopener noreferrer'
}
