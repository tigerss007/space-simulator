import { describe, it, expect } from 'vitest'
import { computeComponents, computeInflow } from './inflow'
import { createSampleProject } from '../model/sample'
import { emptyProject, addEntrance } from '../editor/ops'
import type { Project } from '../model/types'

const clone = (p: Project): Project => JSON.parse(JSON.stringify(p))
// 구성 요소를 하나씩 손으로 계산하기 위한 최소 프로젝트: 출입구 2개(주출입구 A, B)
function base(): Project {
  let p = emptyProject('t')
  p = addEntrance(p, p.floors[0].id, [0, 0], '주출입구').project
  p = addEntrance(p, p.floors[0].id, [10, 0], '주출입구').project
  p.entrances[0].id = 'A'; p.entrances[1].id = 'B'
  return p
}

describe('외부 요인 계산 (손계산)', () => {
  it('배후세대: 1000세대 × 소득지수 1.2 × e^(−0.1×10)', () => {
    const p = base()
    p.external.residential.bands = [{ walkMin: 10, households: 1000, avgPriceIndex: 1.2, childHouseholdRatio: 0.3, directionEntranceId: 'A' }]
    const [c] = computeComponents(p)
    expect(c.value).toBeCloseTo(1000 * 1.2 * Math.exp(-1))
  })

  it('근접상권: 점포 50 × 60 × 연결 0.5 × 보완 0.8 × e^(−0.003×200) × 대로 0.5', () => {
    const p = base()
    p.external.nearbyCommercial = [{ name: '상권', walkDistanceM: 200, storeCount: 50, linkStrength: 0.5, barrier: '대로', complementarity: 0.8, directionEntranceId: 'A' }]
    expect(computeComponents(p)[0].value).toBeCloseTo(50 * 60 * 0.5 * 0.8 * Math.exp(-0.6) * 0.5)
  })

  it('대형유통: 근접 +, 중거리 −, 원거리 0 (대형마트 12,000㎡)', () => {
    const p = base()
    const mk = (band: '근접' | '중거리' | '원거리') => ({ name: band, type: '대형마트' as const, gfa: 12000, distanceBand: band, directionEntranceId: 'A' })
    p.external.largeRetail = [mk('근접'), mk('중거리'), mk('원거리')]
    const v = computeComponents(p).map((c) => c.value)
    expect(v[0]).toBeCloseTo(1 * 1 * 12 * 40)
    expect(v[1]).toBeCloseTo(-0.6 * 1 * 12 * 40)
    expect(Math.abs(v[2])).toBe(0)
  })

  it('교통·유인시설', () => {
    const p = base()
    p.external.transit = [{ name: '역', dailyRidership: 40000, walkDistanceM: 100, directionEntranceId: 'A' }]
    p.external.attractors = [{ name: '학원', type: '학원가', size: 40, walkDistanceM: 250, directionEntranceId: 'B' }]
    const [t, a] = computeComponents(p)
    expect(t.value).toBeCloseTo(40000 * 0.02 * Math.exp(-0.3))
    expect(a.value).toBeCloseTo(40 * 10 * 1 * Math.exp(-0.75))
  })
})

describe('입구별 유입 가중치', () => {
  it('방향이 정해진 요소는 그 출입구로, 가중치 합은 1', () => {
    const p = base()
    p.external.transit = [{ name: '역', dailyRidership: 10000, walkDistanceM: 0, directionEntranceId: 'A' }]
    p.external.attractors = [{ name: '학원', type: '학원가', size: 20, walkDistanceM: 0, directionEntranceId: 'B' }]
    const r = computeInflow(p)
    const a = r.entrances.find((e) => e.entranceId === 'A')!
    const b = r.entrances.find((e) => e.entranceId === 'B')!
    expect(a.raw).toBeCloseTo(200) // 10000 × 0.02
    expect(b.raw).toBeCloseTo(200) // 20 × 10 × 1
    expect(a.weight).toBeCloseTo(0.5)
    expect(a.weight + b.weight).toBeCloseTo(1)
    expect(r.total).toBeCloseTo(400)
  })

  it('방향을 바꾸면 입구별 유입이 달라진다 (완료 기준)', () => {
    const p = clone(createSampleProject())
    const w = (q: Project) => Object.fromEntries(computeInflow(q).entrances.map((e) => [e.entranceId, e.weight]))
    const before = w(p)
    p.external.nearbyCommercial[0].directionEntranceId = 'ent-apt'
    const after = w(p)
    expect(after['ent-apt']).toBeGreaterThan(before['ent-apt'])
    expect(after['ent-blvd']).toBeLessThan(before['ent-blvd'])
  })

  it('방향이 없는 요소는 주출입구들에 고르게 나뉜다 (지하철연결 제외)', () => {
    const p = clone(createSampleProject())
    p.external = { ...p.external, residential: { bands: [{ walkMin: 5, households: 1000, avgPriceIndex: 1, childHouseholdRatio: 0.3, directionEntranceId: '' }] }, nearbyCommercial: [], largeRetail: [], transit: [], attractors: [] }
    const r = computeInflow(p)
    const get = (id: string) => r.entrances.find((e) => e.entranceId === id)!.weight
    expect(get('ent-blvd')).toBeCloseTo(0.5)
    expect(get('ent-apt')).toBeCloseTo(0.5)
    expect(get('ent-subway')).toBe(0)
  })

  it('잠식이 커서 음수가 되는 출입구는 0으로 처리한다', () => {
    const p = base()
    p.external.transit = [{ name: '역', dailyRidership: 1000, walkDistanceM: 0, directionEntranceId: 'A' }] // +20
    p.external.largeRetail = [{ name: '마트', type: '대형마트', gfa: 20000, distanceBand: '중거리', directionEntranceId: 'B' }] // 음수
    const r = computeInflow(p)
    expect(r.entrances.find((e) => e.entranceId === 'B')!.raw).toBeLessThan(0)
    expect(r.entrances.find((e) => e.entranceId === 'B')!.weight).toBe(0)
    expect(r.entrances.find((e) => e.entranceId === 'A')!.weight).toBeCloseTo(1)
  })

  it('외부 요인이 하나도 없으면 주출입구에 고르게 나누고 경고한다', () => {
    const r = computeInflow(base())
    expect(r.entrances.map((e) => e.weight)).toEqual([0.5, 0.5])
    expect(r.warnings.length).toBeGreaterThan(0)
  })

  it('존재하지 않는 출입구를 가리키면 경고 후 미지정 처리', () => {
    const p = base()
    p.external.transit = [{ name: '역', dailyRidership: 1000, walkDistanceM: 0, directionEntranceId: '없는입구' }]
    const r = computeInflow(p)
    expect(r.warnings.some((w) => w.includes('역'))).toBe(true)
    expect(r.entrances[0].weight).toBeCloseTo(0.5)
  })
})
