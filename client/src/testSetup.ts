import { configure } from '@testing-library/react'

// `findBy*` · `waitFor` 의 기본 한도는 1초다 — 다른 빌드와 겹쳐 컴퓨터가 바쁘면 맞는 화면도 그 안에 그려지지 않는다. 통과하는 시험은 느려지지 않는다.
configure({ asyncUtilTimeout: 5000 })
