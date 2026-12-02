import type { PlaceKind, Project, Unit } from '../model/types'
import { analyze } from '../engine/analyze'
import { simulate } from '../sim/simulate'
import { computeScoring } from '../scoring/score'
import { effectiveUnits } from '../model/scenario'
import { computeFeatures, fit, type UnitFeatures } from './features'
import { assignGreedy, improveBySwap, type AssignInput } from './assign'
import { summarize, type ScenarioSummary } from './summary'

// ===== 배치 추천 (docs/SPEC.md 8장) =====
// 1) 앵커 위치 후보(층별 집중 / 층 분산 / 전체 최적)를 만들고
// 2) 후보마다 나머지 업종을 "업종 요구조건 × 호실 특징" 적합도가 최대가 되도록 탐욕 배정(+교환 개선)한 뒤
// 3) 후보마다 시뮬레이션해 예상 월 임대료 합계로 순위를 매긴다. 잠금(locked) 호실은 건드리지 않는다.

export interface Candidate {
  key: string
  name: string
  description: string
  overrides: Record<string, { category: string; isAnchor: boolean }>
  anchorUnitIds: string[]
  objective: number // 선택한 추천 기준의 값 (순위 기준)
  summary: ScenarioSummary
  swaps: number
}

export interface RecommendResult {
  candidates: Candidate[]
  warnings: string[]
  lockedCount: number
  ms: number
}

export const OBJECTIVE_LABEL = {
  balance: '층별 통행 균형 (층마다 고르게 사람이 지나는 정도)',
  upper: '상층부 통행 비중 (지상 2층 이상)',
  rent: '예상 월 임대료 합계 (등급이 건물 안 상대 순위라 배치를 바꿔도 거의 같을 수 있음)',
} as const

export function objectiveValue(o: 'balance' | 'upper' | 'rent', s: ScenarioSummary): number {
  return o === 'balance' ? s.balance : o === 'upper' ? s.upperShare : s.totalRent
}

type Placement = { name: string; unitToCat: Map<string, string> }

export function recommend(project: Project, baseScenarioId: string | null): RecommendResult {
  const t0 = Date.now()
  const L = project.settings.layout
  const warnings: string[] = []
  const units = effectiveUnits(project, baseScenarioId)
  const analysis = analyze(project)
  const feats = computeFeatures(project, analysis, units)
  const kindOf = (c: string): PlaceKind => L.categoryKind[c] ?? 'retail'
  const F = (u: Unit): UnitFeatures => feats.get(u.id)!

  const cats = Object.entries(L.mdMix).filter(([, v]) => v > 0).map(([c]) => c)
  if (!cats.length) return { candidates: [], warnings: ['업종별 목표 비율이 모두 0입니다. MD 구성비를 입력해 주세요.'], lockedCount: 0, ms: 0 }
  const anchorCats = cats.filter((c) => kindOf(c) === 'anchor')
  const otherCats = cats.filter((c) => kindOf(c) !== 'anchor')
  const locked = units.filter((u) => u.locked)
  const pool = units.filter((u) => !u.locked)

  // 이미 잠금 호실이 차지한 앵커 자리는 비운다
  const openSlots = anchorCats
    .filter((c) => !locked.some((u) => u.isAnchor && u.category === c))
    .sort((a, b) => L.mdMix[b] - L.mdMix[a])
  const n = Math.min(openSlots.length, pool.length)
  if (openSlots.length > pool.length) warnings.push('잠그지 않은 호실이 앵커 업종 수보다 적습니다.')

  const aFit = (u: Unit) => fit(F(u), L.kindWeights.anchor)
  const byFit = [...pool].sort((a, b) => aFit(b) - aFit(a) || a.id.localeCompare(b.id))
  const zip = (chosen: Unit[]) => {
    const bySize = [...chosen].sort((a, b) => b.area - a.area || a.id.localeCompare(b.id))
    return new Map(bySize.map((u, i) => [u.id, openSlots[i]]))
  }

  // ---- 앵커 위치 후보 ----
  const placements: Placement[] = []
  if (n === 0) placements.push({ name: '앵커 고정', unitToCat: new Map() })
  else {
    const floors = [...project.floors].sort((a, b) => a.level - b.level)
    for (const f of floors) {
      const onFloor = byFit.filter((u) => u.floorId === f.id)
      if (onFloor.length < n) continue
      placements.push({ name: `앵커 ${f.name}`, unitToCat: zip(onFloor.slice(0, n)) })
    }
    if (floors.length >= 2 && n >= 2) {
      const order = floors
        .map((f) => ({ f, best: byFit.find((u) => u.floorId === f.id) }))
        .filter((x) => x.best)
        .sort((a, b) => aFit(b.best!) - aFit(a.best!))
      const used = new Set<string>()
      const chosen: Unit[] = []
      for (let i = 0; i < n; i++) {
        const pick = byFit.find((u) => u.floorId === order[i % order.length].f.id && !used.has(u.id))
        if (pick) { used.add(pick.id); chosen.push(pick) }
      }
      if (chosen.length === n) placements.push({ name: '앵커 분산', unitToCat: zip(chosen) })
    }
    placements.push({ name: '앵커 최적 위치', unitToCat: zip(byFit.slice(0, n)) })
  }
  // 같은 배치는 하나만
  const seen = new Set<string>()
  const uniq = placements.filter((p) => {
    const key = [...p.unitToCat].sort(([a], [b]) => a.localeCompare(b)).map(([u, c]) => `${u}:${c}`).join('|')
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })

  const totalArea = units.reduce((s, u) => s + u.area, 0)
  const evalProject: Project = {
    ...project,
    settings: { ...project.settings, simulation: { ...project.settings.simulation, agentCount: L.candidateAgents } },
  }

  const candidates: Candidate[] = uniq.map((pl, idx) => {
    // 고정: 잠금 호실 + 이번 후보의 앵커
    const fixed = new Map<string, { category: string; isAnchor: boolean }>()
    for (const u of locked) fixed.set(u.id, { category: u.category, isAnchor: u.isAnchor })
    for (const [id, c] of pl.unitToCat) fixed.set(id, { category: c, isAnchor: true })
    const free = pool.filter((u) => !fixed.has(u.id))

    const anchorsArea = units.filter((u) => fixed.get(u.id)?.isAnchor).reduce((s, u) => s + u.area, 0)
    const R = otherCats.reduce((s, c) => s + L.mdMix[c], 0)
    const remaining: Record<string, number> = {}
    for (const c of otherCats) {
      const lockedArea = locked.filter((u) => !u.isAnchor && u.category === c).reduce((s, u) => s + u.area, 0)
      remaining[c] = Math.max(0, (L.mdMix[c] / R) * (totalArea - anchorsArea) - lockedArea)
    }
    const input: AssignInput = {
      units: free.map((u) => ({ id: u.id, floorId: u.floorId, area: u.area })),
      features: feats, categories: otherCats, kindOf, weights: L.kindWeights, remaining,
    }
    let swaps = 0
    const assign = otherCats.length ? assignGreedy(input) : new Map<string, string>()
    if (otherCats.length) swaps = improveBySwap(input, assign)

    const overrides: Candidate['overrides'] = {}
    for (const u of units) {
      const f = fixed.get(u.id)
      overrides[u.id] = f ? { ...f } : { category: assign.get(u.id) ?? u.category, isAnchor: false }
    }

    // 후보 평가: 같은 seed로 시뮬레이션 → 점수·임대료
    const evalUnits = units.map((u) => ({ ...u, ...overrides[u.id] }))
    const sim = simulate(evalProject, evalUnits, { maxTracks: 0 })
    const scoring = computeScoring(project, analysis, evalUnits, sim)
    const name = `추천안 ${idx + 1} (${pl.name})`
    const summary = summarize(project, analysis, evalUnits, sim, scoring, null, name)
    const anchorDesc = [...pl.unitToCat].map(([id, c]) => `${c}→${units.find((u) => u.id === id)!.name}`).join(', ')
    return {
      key: `${idx}`, name, objective: objectiveValue(L.objective, summary), summary, swaps, anchorUnitIds: [...pl.unitToCat.keys()], overrides,
      description: anchorDesc ? `앵커: ${anchorDesc}` : '앵커는 잠금 호실을 그대로 둡니다',
    }
  })
  candidates.sort((a, b) => b.objective - a.objective || b.summary.totalRent - a.summary.totalRent || a.name.localeCompare(b.name))
  candidates.forEach((c, i) => { c.name = `추천안 ${i + 1} (${c.name.replace(/^추천안 \d+ \(|\)$/g, '')})`; c.summary.name = c.name })
  return { candidates, warnings, lockedCount: locked.length, ms: Date.now() - t0 }
}
