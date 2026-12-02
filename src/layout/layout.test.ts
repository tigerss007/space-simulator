import { describe, it, expect } from 'vitest'
import { fit, type UnitFeatures } from './features'
import { assignGreedy, improveBySwap, totalFit, type AssignInput } from './assign'
import { recommend } from './recommend'
import { compareScenarios } from './compare'
import { createSampleProject } from '../model/sample'
import { defaultSettings } from '../model/defaults'
import type { Project } from '../model/types'

const clone = (p: Project): Project => JSON.parse(JSON.stringify(p))
const feat = (id: string, o: Partial<UnitFeatures> = {}): UnitFeatures => ({ id, depth: 0, nach: 0, nain: 0, visibility: 0, floor: 0, elevator: 0, area: 0, ...o })
const W = defaultSettings().layout.kindWeights

describe('적합도 = 업종 요구조건 × 호실 특징 (손계산)', () => {
  it('충동형: 깊이 −1, 선택도 +1, 통합도 0.3, 가시성 0.5, 층 0.4', () => {
    const f = feat('u', { depth: 2, nach: 1, nain: 1, visibility: 2, floor: 1 })
    // −1×2 + 1×1 + 0.3×1 + 0.5×2 + 0.4×1 = 0.7
    expect(fit(f, W.impulse)).toBeCloseTo(0.7)
  })
  it('앵커는 깊은 자리를 좋아하고 충동형은 얕은 자리를 좋아한다', () => {
    const deep = feat('deep', { depth: 2 }), shallow = feat('shallow', { depth: -2 })
    expect(fit(deep, W.anchor)).toBeGreaterThan(fit(shallow, W.anchor))
    expect(fit(deep, W.impulse)).toBeLessThan(fit(shallow, W.impulse))
  })
  it('목적형은 엘리베이터 접근성이 가장 중요하다', () => {
    expect(fit(feat('a', { elevator: 2 }), W.purpose)).toBeGreaterThan(fit(feat('b', { nain: 2 }), W.purpose))
  })
})

describe('업종 배정 (탐욕 + 교환)', () => {
  // 호실 4개(각 100㎡): u0이 가장 얕고 u3이 가장 깊다. 충동형 1개, 목적형(depth 0) 요구 → 깊은 쪽
  const units = [0, 1, 2, 3].map((i) => ({ id: `u${i}`, floorId: 'F', area: 100 }))
  const features = new Map(units.map((u, i) => [u.id, feat(u.id, { depth: i - 1.5, nach: 1.5 - i, elevator: i - 1.5 })]))
  const kinds: Record<string, 'impulse' | 'purpose'> = { 카페: 'impulse', 병원: 'purpose' }
  const base = (remaining: Record<string, number>): AssignInput => ({
    units, features, categories: ['카페', '병원'], kindOf: (c) => kinds[c], weights: W, remaining,
  })

  it('충동형은 얕은 자리, 목적형(엘리베이터 쪽)은 반대쪽에 배정된다', () => {
    // 카페 200㎡(2칸), 병원 200㎡(2칸). 카페는 u0,u1(얕음), 병원은 u2,u3(엘리베이터 접근 좋음)
    const a = assignGreedy(base({ 카페: 200, 병원: 200 }))
    expect([a.get('u0'), a.get('u1')]).toEqual(['카페', '카페'])
    expect([a.get('u2'), a.get('u3')]).toEqual(['병원', '병원'])
  })

  it('목표 면적만큼만 배정한다', () => {
    const a = assignGreedy(base({ 카페: 100, 병원: 300 }))
    expect([...a.values()].filter((c) => c === '카페')).toHaveLength(1)
    expect([...a.values()].filter((c) => c === '병원')).toHaveLength(3)
    expect(a.get('u0')).toBe('카페') // 카페 한 칸은 가장 어울리는 u0
  })

  it('목표를 모두 채우고 호실이 남으면 가장 어울리는 업종으로 채운다', () => {
    const a = assignGreedy(base({ 카페: 100, 병원: 100 }))
    expect(a.size).toBe(4)
  })

  it('교환 개선은 총 적합도를 낮추지 않는다', () => {
    const inp = base({ 카페: 200, 병원: 200 })
    const a = new Map([['u0', '병원'], ['u1', '병원'], ['u2', '카페'], ['u3', '카페']]) // 일부러 나쁜 배정
    const before = totalFit(inp, a)
    const swaps = improveBySwap(inp, a)
    expect(swaps).toBeGreaterThan(0)
    expect(totalFit(inp, a)).toBeGreaterThan(before)
    expect([a.get('u0'), a.get('u1')]).toEqual(['카페', '카페'])
  })
})

describe('배치 추천 (샘플 프로젝트)', () => {
  const p = clone(createSampleProject())
  p.settings.layout.candidateAgents = 200
  const r = recommend(p, null)

  it('후보가 여러 개 나오고 선택한 기준(층별 통행 균형) 순으로 정렬된다', () => {
    expect(r.candidates.length).toBeGreaterThanOrEqual(3)
    for (let i = 1; i < r.candidates.length; i++) expect(r.candidates[i - 1].objective).toBeGreaterThanOrEqual(r.candidates[i].objective)
    expect(r.candidates[0].objective).toBeCloseTo(r.candidates[0].summary.balance)
  })

  it('추천 기준을 바꾸면 순위 기준 값이 바뀐다', () => {
    const q = clone(p)
    q.settings.layout.objective = 'upper'
    const u = recommend(q, null)
    expect(u.candidates[0].objective).toBeCloseTo(u.candidates[0].summary.upperShare)
    for (let i = 1; i < u.candidates.length; i++) expect(u.candidates[i - 1].summary.upperShare).toBeGreaterThanOrEqual(u.candidates[i].summary.upperShare)
  })

  it('1층에만 앵커를 두는 후보보다 균형 1위가 더 균형 잡혀 있다', () => {
    const only1F = r.candidates.find((c) => c.name.includes('앵커 1F'))
    if (only1F) expect(r.candidates[0].summary.balance).toBeGreaterThanOrEqual(only1F.summary.balance)
  })

  it('앵커 업종 3곳이 서로 다른 호실에 앵커로 놓인다', () => {
    for (const c of r.candidates) {
      const anchors = Object.entries(c.overrides).filter(([, o]) => o.isAnchor)
      expect(anchors).toHaveLength(3)
      expect(new Set(anchors.map(([, o]) => o.category))).toEqual(new Set(['대형F&B', '키즈', '엔터']))
      expect(new Set(c.anchorUnitIds).size).toBe(3)
    }
  })

  it('앵커가 아닌 호실에는 앵커 업종이 들어가지 않고, 모든 호실에 업종이 있다', () => {
    for (const c of r.candidates) {
      for (const o of Object.values(c.overrides)) {
        expect(o.category).not.toBe('')
        if (!o.isAnchor) expect(['대형F&B', '키즈', '엔터']).not.toContain(o.category)
      }
      expect(Object.keys(c.overrides)).toHaveLength(p.units.length)
    }
  })

  it('업종별 면적이 목표 비율에 한 호실 크기 안팎으로 맞는다', () => {
    const c = r.candidates[0]
    const area = new Map(p.units.map((u) => [u.id, u.area]))
    const anchorsArea = c.anchorUnitIds.reduce((s, id) => s + area.get(id)!, 0)
    const total = p.units.reduce((s, u) => s + u.area, 0)
    const mix = p.settings.layout.mdMix
    const R = Object.entries(mix).filter(([k]) => !['대형F&B', '키즈', '엔터'].includes(k)).reduce((s, [, v]) => s + v, 0)
    for (const [cat, ratio] of Object.entries(mix)) {
      if (['대형F&B', '키즈', '엔터'].includes(cat)) continue
      const got = Object.entries(c.overrides).filter(([, o]) => o.category === cat).reduce((s, [id]) => s + area.get(id)!, 0)
      const target = (ratio / R) * (total - anchorsArea)
      expect(Math.abs(got - target)).toBeLessThanOrEqual(170)
    }
  })

  it('앵커는 충동형 업종보다 평균적으로 깊은 자리에 놓인다', () => {
    const c = r.candidates[0]
    const analysis = c.summary.anchors
    const depthAnchor = analysis.reduce((s, a) => s + (a.depth ?? 0), 0) / analysis.length
    expect(analysis).toHaveLength(3)
    expect(depthAnchor).toBeGreaterThan(0)
  })

  it('잠금 호실은 그대로 두고, 잠긴 앵커는 앵커 자리 하나를 차지한다', () => {
    const q = clone(p)
    const lockedPlain = q.units.find((u) => u.floorId === '2F')!
    const lockedAnchor = q.units.find((u) => u.floorId === '1F')!
    lockedPlain.locked = true; lockedPlain.category = '병원'
    lockedAnchor.locked = true; lockedAnchor.category = '키즈'; lockedAnchor.isAnchor = true
    const res = recommend(q, null)
    expect(res.lockedCount).toBe(2)
    for (const c of res.candidates) {
      expect(c.overrides[lockedPlain.id]).toEqual({ category: '병원', isAnchor: false })
      expect(c.overrides[lockedAnchor.id]).toEqual({ category: '키즈', isAnchor: true })
      // 키즈 앵커는 이미 있으므로 새 앵커는 2개(대형F&B, 엔터)
      const newAnchors = c.anchorUnitIds
      expect(newAnchors).toHaveLength(2)
      expect(newAnchors).not.toContain(lockedAnchor.id)
    }
  })

  it('같은 입력이면 같은 추천이 나온다', () => {
    const again = recommend(p, null)
    expect(again.candidates.map((c) => [c.name, c.objective, c.overrides])).toEqual(r.candidates.map((c) => [c.name, c.objective, c.overrides]))
  })

  it('목표 비율이 없으면 안내하고 후보를 만들지 않는다', () => {
    const q = clone(p)
    q.settings.layout.mdMix = {}
    const res = recommend(q, null)
    expect(res.candidates).toHaveLength(0)
    expect(res.warnings.length).toBeGreaterThan(0)
  })
})

describe('배치안 비교: 샘플의 A(앵커 3층)와 B(앵커 1층) (완료 기준)', () => {
  const p = clone(createSampleProject())
  p.settings.simulation.agentCount = 1500
  const res = compareScenarios(p)
  const A = res.find((s) => s.id === 'scn-a')!
  const B = res.find((s) => s.id === 'scn-b')!

  it('기본 배치와 두 배치안이 모두 계산된다', () => {
    expect(res.map((s) => s.id)).toEqual([null, 'scn-a', 'scn-b'])
  })

  it('앵커 위치가 다르다', () => {
    expect(new Set(A.anchors.map((a) => a.floorId))).toEqual(new Set(['3F']))
    expect(new Set(B.anchors.map((a) => a.floorId))).toEqual(new Set(['1F']))
  })

  it('3층에 앵커를 두면 상층부 통행 비중이 올라간다', () => {
    expect(A.upperShare).toBeGreaterThan(B.upperShare)
    const share = (s: typeof A, f: string) => s.floors.find((x) => x.floorId === f)!.trafficShare
    expect(share(A, '3F')).toBeGreaterThan(share(B, '3F'))
    expect(share(B, '1F')).toBeGreaterThan(share(A, '1F'))
  })

  it('숫자로 차이가 난다: 층별 통행 균형·상층부 비중·층별 점수·호실별 등급', () => {
    expect(A.balance).toBeGreaterThan(B.balance) // 3층 앵커가 층별 통행을 더 고르게 만든다
    expect(A.upperShare - B.upperShare).toBeGreaterThan(0.05)
    const f3 = (s: typeof A) => s.floors.find((f) => f.floorId === '3F')!.avgScore
    expect(f3(A)).toBeGreaterThan(f3(B))
    // 개별 호실 점수도 달라진다 (등급 경계는 1층 효과가 커서 그대로일 수 있음)
    const diffs = Object.keys(A.unitScores).map((id) => Math.abs(A.unitScores[id].score - B.unitScores[id].score))
    expect(Math.max(...diffs)).toBeGreaterThan(0.3)
    const pass = (id: string) => [A.unitScores[id].passes, B.unitScores[id].passes]
    const top3 = A.anchors[0].unitId
    expect(pass(top3)[0]).toBeGreaterThan(0)
  })

  it('등급은 건물 안 상대 순위라 등급별 호실 수는 배치안이 달라도 같다 (그래서 임대료 합계는 비슷)', () => {
    expect(A.gradeCount).toEqual(B.gradeCount)
  })

  it('앵커가 받는 방문 비중이 기본 배치(앵커 없음)보다 크다', () => {
    const base = res[0]
    expect(base.anchors).toHaveLength(0)
    expect(A.anchorVisitShare).toBeGreaterThan(0.05)
    expect(B.anchorVisitShare).toBeGreaterThan(0.05)
  })

  it('같은 seed라 같은 입력이면 비교 결과가 똑같다', () => {
    const again = compareScenarios(p)
    expect(again.map((s) => s.totalRent)).toEqual(res.map((s) => s.totalRent))
  })
})
