import type { ScenarioTypeInfo } from './types'

/** 시험용 유형 선언 — 서버 `GET /scenario-types` 의 지금 값과 같다(서버 시험 `ScenarioTypesEndpointTests` 가 고정한다). */
export const SCENARIO_TYPES: ScenarioTypeInfo[] = [
  { type: 'inspection', takes_photos: true, trainable: true, ml_can_judge: true, tiers: ['memory', 'ml', 'vlm'] },
  { type: 'classification', takes_photos: true, trainable: true, ml_can_judge: true, tiers: ['memory', 'ml', 'vlm'] },
  {
    type: 'verification', takes_photos: true, trainable: false, ml_can_judge: false, tiers: ['match', 'vlm'],
    not_trainable_because: '오투입 확인 시나리오는 분류 학습을 하지 않는다(일치 · 불일치는 기대 품번에 상대적이라 사진만으로 배울 수 없고, 판정 단에 ML 이 없다)',
  },
  {
    type: 'counting', takes_photos: true, trainable: false, ml_can_judge: false, tiers: ['detector'],
    not_trainable_because: '계수 시나리오는 분류 학습을 하지 않는다(OK/NG 는 개수가 허용 범위 안이냐이지 사진의 불량이 아니고, 검출 학습은 사람이 확정한 상자 주석을 모으는 길이 없다)',
  },
  {
    type: 'monitoring', takes_photos: false, trainable: false, ml_can_judge: false, tiers: [],
    not_trainable_because: '스트림 감시 시나리오는 사진을 판정하지 않아 학습하지 않는다',
  },
]
