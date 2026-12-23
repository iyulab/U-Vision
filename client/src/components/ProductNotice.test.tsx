import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { HealthStatus } from '../lib/types'

const getHealth = vi.fn<() => Promise<HealthStatus>>()

vi.mock('../lib/api', () => ({ getHealth: () => getHealth() }))

import { ProductNotice } from './ProductNotice'

const href = (name: string) => screen.getByRole('link', { name }).getAttribute('href')

beforeEach(() => getHealth.mockReset())
afterEach(cleanup)

describe('ProductNotice', () => {
  it('도는 판과 그 판의 소스를 가리킨다', async () => {
    getHealth.mockResolvedValue({ status: 'ok', provider: 'mock', version: '1.2.3' })
    render(<ProductNotice />)
    await waitFor(() => expect(screen.getByTestId('product-notice').textContent).toContain('U-Vision 1.2.3'))
    expect(href('소스 코드')).toBe('https://github.com/iyulab/U-Vision/tree/v1.2.3')
  })

  it('게시되지 않은 판은 있지도 않은 태그를 가리키지 않는다', async () => {
    getHealth.mockResolvedValue({ status: 'ok', provider: 'mock', version: '1.2.3-dev' })
    render(<ProductNotice />)
    await waitFor(() => expect(screen.getByTestId('product-notice').textContent).toContain('1.2.3-dev'))
    expect(href('소스 코드')).toBe('https://github.com/iyulab/U-Vision')
  })

  it('서버 상태를 읽지 못해도 라이선스 · 소스 · 고지 링크는 보인다', async () => {
    getHealth.mockRejectedValueOnce(new Error('Failed to fetch'))
    render(<ProductNotice />)
    await waitFor(() => expect(getHealth).toHaveBeenCalled())
    expect(href('AGPL-3.0-or-later')).toBe('/license.txt')
    expect(href('제3자 고지')).toBe('/third-party-notices.txt')
    expect(href('소스 코드')).toBe('https://github.com/iyulab/U-Vision')
  })
})
