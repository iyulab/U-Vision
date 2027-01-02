/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import basicSsl from '@vitejs/plugin-basic-ssl'
import { VitePWA } from 'vite-plugin-pwa'
import { navigationShell } from './src/lib/navigationShell'

// getUserMedia / Wake Lock 은 secure context 필수.
// localhost 는 http 라도 secure 로 취급되지만, 실디바이스(태블릿) IP 접근 테스트를 위해
// basic-ssl 로 dev/preview 에 self-signed HTTPS 를 제공한다.
const basePath = process.env.VITE_BASE ?? '/'

export default defineConfig({
  base: basePath,
  plugins: [
    react(),
    tailwindcss(),
    basicSsl(),
    VitePWA({
      registerType: 'autoUpdate',
      scope: basePath,
      manifest: {
        id: basePath,
        start_url: basePath,
        scope: basePath,
        name: 'U-Vision',
        short_name: 'U-Vision',
        description: '제조 현장용 AI 비전 검사',
        theme_color: '#0f172a',
        background_color: '#0f172a',
        display: 'standalone',
        orientation: 'landscape',
        icons: [
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
          { src: 'icon-maskable.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'maskable' },
        ],
      },
      // `assets/*` 는 기본값대로 파일명에 내용 해시를 둔다 — 선캐시는 `assets/` 를 «이름이 곧 판» 으로 보고 다시 받지
      // 않으므로, 고정 이름을 주면 이미 화면을 받은 브라우저가 새 판의 JS · CSS 를 영영 받지 못한다.
      includeAssets: ['icon.svg', 'icon-maskable.svg', 'favicon.svg', 'apple-touch-icon.png'],
      // 매니페스트를 세션 쿠키와 함께 받는다(`<link rel="manifest" crossorigin="use-credentials">`) — 기본 요청은 쿠키 없이 가서
      // 로그인 관문 뒤에서는 로그인 화면을 받고 «홈 화면에 추가» 의 이름 · 아이콘을 잃는다. 같은 출처라 관문이 없을 때는 차이가 없다.
      useCredentials: true,
      workbox: {
        // 이동 요청은 네트워크가 먼저다(`navigationShell`) — 미리 받아 둔 셸이 앞단의 로그인 리다이렉트를 가리지 않게
        // 기본 폴백과 디렉터리 색인(`…/` → index.html)을 끈다.
        navigateFallback: null,
        directoryIndex: null,
        // 선캐시 목록의 순서를 파일 시스템이 아니라 이름의 코드 값으로 정한다 — 폴더를 읽는 순서는 운영체제마다 달라(대소문자)
        // 같은 소스가 다른 sw.js 를 내고, 커밋한 임베드 클라와 CI 의 재빌드가 어긋난다.
        manifestTransforms: [(entries) => ({ manifest: entries.toSorted((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0)), warnings: [] })],
        runtimeCaching: [{ urlPattern: ({ request }) => request.mode === 'navigate', handler: navigationShell }],
      },
      // dev 에서 SW 비활성 — 카메라/디버깅 방해 방지. 프로덕션 빌드에서만 SW.
      devOptions: { enabled: false },
    }),
  ],
  server: {
    host: true,
  },
  // 단위 테스트는 localStorage/crypto 등 브라우저 API 를 쓰는 순수 로직(deviceIdentity·captureMode)을
  // 포함하므로 DOM 환경이 필요하다. happy-dom 은 jsdom 보다 가벼운 표준 선택.
  test: {
    setupFiles: ['src/testSetup.ts'],
    testTimeout: 15_000,
    environment: 'happy-dom',
  },
})
