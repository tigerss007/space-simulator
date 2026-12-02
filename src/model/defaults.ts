import type { Settings } from './types'

// 모든 계수는 "보정 전 가정값"이다. 실측 데이터로 보정되기 전까지 상대 비교용으로만 쓴다.
export const defaultSettings = (): Settings => ({
  vertical: {
    escalatorUp: 1.0,
    escalatorDown: 1.0,
    scissorTransfer: 0.5,
    voidVisibleFactor: 0.8,
    elevatorBase: 1.5,
    elevatorWaitFactor: 0.02,
    elevatorPerFloor: 0.1,
    stairsPerFloor: 2.5,
    stairsExponent: 1.5,
    rampPerFloor: 0.5,
    scissorOffsetM: 12,
  },
  analysis: { maxSegmentM: 8, metricWeight: 0.004, attachToleranceM: 6, visibilityRays: 90, visibilityRangeM: 60 },
  radii: { angular: 'n', metric: [50, 100, 200], selectedMetric: 100 },
  weights: { nain: 1, nach: 0.7, entranceDepth: 0.8, visibility: 0.5, traffic: 1, floorBonus: 0.4, frontage: 0.3 },
  layout: {
    mdMix: { '대형F&B': 8, 키즈: 5, 엔터: 7, 카페: 8, 디저트: 5, 편의: 5, 패션: 22, 잡화: 12, 식음: 10, 병원: 6, 학원: 6, 서비스: 6 },
    categoryKind: {
      '대형F&B': 'anchor', 키즈: 'anchor', 엔터: 'anchor',
      카페: 'impulse', 디저트: 'impulse', 편의: 'impulse',
      패션: 'retail', 잡화: 'retail', 식음: 'retail',
      병원: 'purpose', 학원: 'purpose', 서비스: 'purpose',
    },
    kindWeights: {
      anchor: { depth: 1, nach: 0, nain: 0.2, visibility: 0, floor: 0, elevator: 0, area: 0.3 },
      impulse: { depth: -1, nach: 1, nain: 0.3, visibility: 0.5, floor: 0.4, elevator: 0, area: 0 },
      retail: { depth: -0.3, nach: 0.4, nain: 1, visibility: 0.3, floor: 0.3, elevator: 0, area: 0 },
      purpose: { depth: 0, nach: 0, nain: 0.3, visibility: 0, floor: 0, elevator: 0.8, area: 0 },
    },
    objective: 'balance',
    candidateAgents: 400,
    saveTop: 3,
  },
  floorAdjust: {},
  grade: { sMax: 10, aMax: 35, bMax: 70 },
  rent: { baseRentPerM2: 50000, multipliers: { S: 1.5, A: 1.2, B: 1.0, C: 0.7 } },
  external: {
    beta: 0.1,
    distanceDecayPerM: 0.003,
    weights: { residential: 1, commercial: 1, retail: 1, transit: 1, attractor: 1 },
    commercialPerStore: 60,
    barrier: { none: 1, 대로: 0.5, 철도: 0.25, 하천: 0.4, 옹벽: 0.3 },
    retail: { perThousandM2: 40, synergy: 1, cannibal: 0.6, typeCoef: { 대형마트: 1, 백화점: 1.2, 아울렛: 0.9, 복합몰: 1.5 } },
    transitCapture: 0.02,
    attractorPerSize: 10,
    attractorTypeCoef: { 학원가: 1, 학교: 0.8, 병원: 1, 공공시설: 0.6, 공원: 0.5, 업무시설: 1.2 },
  },
  simulation: {
    seed: 1, agentCount: 500, alpha: 0.5, gamma: 1, costOffset: 1, noise: 0.3, impulse: 0.08, anchorBoost: 2,
    walkSpeed: 1.3, spawnWindowSec: 120,
    categoryAttraction: { '대형F&B': 3, 키즈: 2.2, 엔터: 2.5, 카페: 1.2, 디저트: 1.1, 편의: 1, 식음: 1.5, 패션: 1.3, 잡화: 1, 병원: 1.2, 학원: 1.1, 서비스: 0.9 },
    impulseCategories: ['카페', '디저트', '편의'],
  },
})

export const emptyExternal = () => ({
  residential: { bands: [] },
  nearbyCommercial: [],
  largeRetail: [],
  transit: [],
  attractors: [],
})

// 저장 파일에 없는 설정 항목은 기본값으로 채운다. (예전 버전 파일·자동저장 호환)
export function mergeDefaults<T>(defaults: T, given: unknown): T {
  if (Array.isArray(defaults) || typeof defaults !== 'object' || defaults === null) {
    return (given === undefined || given === null ? defaults : given) as T
  }
  const g = (given && typeof given === 'object' ? given : {}) as Record<string, unknown>
  const out: Record<string, unknown> = { ...g }
  for (const [k, v] of Object.entries(defaults as Record<string, unknown>)) out[k] = mergeDefaults(v, g[k])
  return out as T
}
