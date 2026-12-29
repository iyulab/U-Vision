import type { MouseEvent } from 'react'
import { describe, expect, it } from 'vitest'

import { openExternalInNewWindow } from './externalLinks'

/** 이벤트가 지나온 길을 직접 준다 — happy-dom 은 그림자 DOM 안에서 난 이벤트를 React 까지 올리지 못한다. */
function click(href: string): HTMLAnchorElement {
  const link = document.createElement('a')
  link.href = href
  const path = [document.createElement('span'), link, document.createElement('footer')]
  openExternalInNewWindow({ nativeEvent: { composedPath: () => path } } as unknown as MouseEvent)
  return link
}

describe('openExternalInNewWindow', () => {
  it('바깥 링크는 새 창으로 연다 — 검사 화면을 밀어내지 않는다', () => {
    const link = click('https://example.com/')
    expect(link.target).toBe('_blank')
    expect(link.rel).toContain('noopener')
  })

  it('같은 출처의 링크는 건드리지 않는다', () => {
    expect(click(`${window.location.origin}/notices.txt`).target).toBe('')
  })
})
