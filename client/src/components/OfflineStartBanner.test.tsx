import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { OfflineStartBanner } from './OfflineStartBanner'

afterEach(cleanup)

describe('OfflineStartBanner', () => {
  it('판정 없이 촬영만 한다는 것과 마지막 동기 시각을 말한다 — OK/NG 를 모른다고', () => {
    render(<OfflineStartBanner syncedAt={new Date(2026, 10, 28, 17, 40).toISOString()} />)
    const text = screen.getByTestId('offline-start-banner').textContent ?? ''
    expect(text).toContain('판정 없이 촬영만 합니다')
    expect(text).toContain('OK/NG 는 모릅니다')
    expect(text).toMatch(/\d{2}:\d{2}/)
  })
})
