import { describe, it, expect } from 'vitest'
import { simulate } from './simulate'
import { mulberry32, hash01 } from './rng'
import { createSampleProject } from '../model/sample'
import { effectiveUnits } from '../model/scenario'
import { emptyProject, addCorridor, addUnit, addEntrance, rectPolygon } from '../editor/ops'
import type { Project } from '../model/types'

const clone = (p: Project): Project => JSON.parse(JSON.stringify(p))
const strip = (r: ReturnType<typeof simulate>) => ({ ...r, ms: 0 })

// 직선 복도(0~40m, 구간 20m 둘) + 같은 크기 호실 2개(U1: 앞쪽, U2: 뒤쪽) + 입구 1개
function line(): Project {
  let p = emptyProject('line')
  const f = p.floors[0].id
  p.settings.analysis.maxSegmentM = 20
  p = addCorridor(p, f, [[0, 0], [40, 0]]).project
  p = addUnit(p, f, rectPolygon([2, 2], [12, 12])).project // U1 (구간 0)
  p = addUnit(p, f, rectPolygon([28, 2], [38, 12])).project // U2 (구간 1)
  p = addEntrance(p, f, [0, 0], '주출입구').project
  p.settings.simulation = { ...p.settings.simulation, noise: 0, impulse: 0, agentCount: 20000 }
  return p
}

describe('난수', () => {
  it('같은 seed는 같은 수열, 다른 seed는 다른 수열', () => {
    const a = mulberry32(7), b = mulberry32(7), c = mulberry32(8)
    const sa = [a(), a(), a()], sb = [b(), b(), b()], sc = [c(), c(), c()]
    expect(sa).toEqual(sb)
    expect(sa).not.toEqual(sc)
    expect(sa.every((v) => v >= 0 && v < 1)).toBe(true)
  })
  it('해시는 입력이 같으면 같고 0~1 범위', () => {
    expect(hash01(1, 2, 3)).toBe(hash01(1, 2, 3))
    expect(hash01(1, 2, 3)).not.toBe(hash01(1, 3, 2))
    const v = Array.from({ length: 200 }, (_, i) => hash01(5, i, i * 3))
    expect(v.every((x) => x >= 0 && x < 1)).toBe(true)
  })
})

describe('시뮬레이션', () => {
  it('같은 seed로 돌리면 결과가 똑같다, seed가 다르면 달라진다', () => {
    const p = clone(createSampleProject())
    p.settings.simulation.agentCount = 300
    const a = simulate(p, effectiveUnits(p, 'scn-a'))
    const b = simulate(p, effectiveUnits(p, 'scn-a'))
    expect(strip(a)).toEqual(strip(b))
    p.settings.simulation.seed = 99
    const c = simulate(p, effectiveUnits(p, 'scn-a'))
    expect(c.nodeTraffic).not.toEqual(a.nodeTraffic)
  })

  it('목적지 선택 확률 = 흡인력/(비용+1)^γ (손계산)', () => {
    // 같은 흡인력, U1 비용 0, U2 비용 = 거리가중 0.004 × 20m = 0.08 → P(U1) = 1/(1+1/1.08)
    const p = line()
    const r = simulate(p, p.units, { destProbs: [1] })
    const v1 = r.unitTraffic[p.units[0].id].destVisits, v2 = r.unitTraffic[p.units[1].id].destVisits
    expect(v1 + v2).toBe(20000)
    expect(v1 / 20000).toBeCloseTo(1 / (1 + 1 / 1.08), 1)
    expect(Math.abs(v1 / 20000 - 1 / (1 + 1 / 1.08))).toBeLessThan(0.015)
  })

  it('앵커는 같은 조건의 다른 호실보다 목적지로 더 많이 선택된다 (앵커 배수 2)', () => {
    const p = line()
    p.settings.simulation.gamma = 0 // 거리 영향 제거: 순수 흡인력 비율
    p.units[1].isAnchor = true
    const r = simulate(p, p.units, { destProbs: [1] })
    const ratio = r.unitTraffic[p.units[1].id].destVisits / 20000
    expect(Math.abs(ratio - 2 / 3)).toBeLessThan(0.015)
  })

  it('면적^α: 면적이 4배면 α=0.5에서 흡인력 2배', () => {
    let p = line()
    p = { ...p, units: p.units.map((u, i) => (i === 1 ? { ...u, area: 400 } : { ...u, area: 100 })) }
    p.settings.simulation.gamma = 0
    const r = simulate(p, p.units, { destProbs: [1] })
    expect(Math.abs(r.unitTraffic[p.units[1].id].destVisits / 20000 - 2 / 3)).toBeLessThan(0.015)
  })

  it('입구별로 가중치에 비례해 보행자가 생긴다', () => {
    const p = clone(createSampleProject())
    p.settings.simulation.agentCount = 4000
    const r = simulate(p, effectiveUnits(p, null))
    const total = Object.values(r.entranceAgents).reduce((a, b) => a + b, 0)
    expect(total).toBe(4000)
    for (const e of r.inflow.entrances) {
      expect(Math.abs((r.entranceAgents[e.entranceId] ?? 0) / total - e.weight)).toBeLessThan(0.03)
    }
  })

  it('충동 방문은 방문 수만 늘리고 목적지 방문 수는 그대로', () => {
    const p = line()
    p.settings.simulation.agentCount = 2000
    const off = simulate(p, p.units, { destProbs: [1] })
    p.settings.simulation.impulse = 0.5
    const on = simulate(p, p.units, { destProbs: [1] })
    const sum = (r: typeof on, k: 'visits' | 'destVisits') => Object.values(r.unitTraffic).reduce((s, u) => s + u[k], 0)
    expect(sum(on, 'destVisits')).toBe(sum(off, 'destVisits'))
    expect(sum(on, 'visits')).toBeGreaterThan(sum(off, 'visits'))
  })

  it('목적지는 1~3곳, 보행자 경로는 입구에서 시작해 입구로 돌아온다', () => {
    const p = clone(createSampleProject())
    p.settings.simulation.agentCount = 200
    const r = simulate(p, effectiveUnits(p, null))
    const dest = Object.values(r.unitTraffic).reduce((s, u) => s + u.destVisits, 0)
    expect(dest).toBeGreaterThanOrEqual(200)
    expect(dest).toBeLessThanOrEqual(600)
    expect(r.tracks.length).toBe(200)
    const entPts = p.entrances.map((e) => e.point.join(','))
    for (const t of r.tracks) {
      expect(entPts).toContain(`${t.x[0]},${t.y[0]}`)
      expect(`${t.x[0]},${t.y[0]}`).toBe(`${t.x[t.x.length - 1]},${t.y[t.y.length - 1]}`)
      expect(t.t.every((v, i) => i === 0 || v >= t.t[i - 1])).toBe(true)
      expect(t.dur).toBeGreaterThan(0)
    }
  })

  it('복도 노드 통과 횟수는 호실 통과 횟수와 맞는다', () => {
    const p = line()
    p.settings.simulation.agentCount = 500
    const r = simulate(p, p.units, { destProbs: [1] })
    // 각 호실의 통과 횟수는 그 호실이 붙은 구간의 노드 통행량과 같다 (구간당 호실 1개)
    const passes = p.units.map((u) => r.unitTraffic[u.id].passes)
    expect(passes[0]).toBe(r.nodeTraffic[0])
    expect(passes[1]).toBe(r.nodeTraffic[1])
    // 입구가 구간 0에 있으므로 모든 보행자가 구간 0을 지난다
    expect(r.nodeTraffic[0]).toBeGreaterThanOrEqual(500)
  })

  it('다른 층 호실을 가면 수직동선을 거쳐 층이 바뀐다', () => {
    const p = clone(createSampleProject())
    p.settings.simulation.agentCount = 600
    const r = simulate(p, effectiveUnits(p, null))
    const crossed = r.tracks.filter((t) => new Set(t.f).size > 1)
    expect(crossed.length).toBeGreaterThan(0)
    // 상층 호실도 방문된다
    const up = p.units.filter((u) => u.floorId === '3F').reduce((s, u) => s + r.unitTraffic[u.id].destVisits, 0)
    expect(up).toBeGreaterThan(0)
  })
})

describe('외부 요인 → 내부 통행 (완료 기준)', () => {
  it('근접상권 방향을 바꾸면 입구별 유입과 내부 통행 분포가 달라진다', () => {
    const p = clone(createSampleProject())
    p.settings.simulation.agentCount = 3000
    const run = (dir: string) => {
      const q = clone(p)
      q.external.nearbyCommercial[0].directionEntranceId = dir
      q.external.nearbyCommercial[0].storeCount = 400 // 영향이 뚜렷하게 보이도록 키움
      return simulate(q, effectiveUnits(q, null))
    }
    const a = run('ent-blvd'), b = run('ent-apt')
    expect(b.entranceAgents['ent-apt']).toBeGreaterThan(a.entranceAgents['ent-apt'])
    expect(b.entranceAgents['ent-blvd']).toBeLessThan(a.entranceAgents['ent-blvd'])
    expect(b.nodeTraffic).not.toEqual(a.nodeTraffic)
  })
})
