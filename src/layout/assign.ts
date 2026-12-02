import type { PlaceKind, PlaceWeights } from '../model/types'
import { fit, type UnitFeatures } from './features'

// ===== 업종 배정: 탐욕 알고리즘 + 같은 크기끼리 교환 개선 =====

export interface AssignUnit { id: string; floorId: string; area: number }

export interface AssignInput {
  units: AssignUnit[] // 배정 대상(고정되지 않은) 호실
  features: Map<string, UnitFeatures>
  categories: string[] // 배정할 업종 (앵커 업종 제외)
  kindOf: (category: string) => PlaceKind
  weights: Record<PlaceKind, PlaceWeights>
  remaining: Record<string, number> // 업종별로 더 채워야 하는 면적(㎡)
}

const fitOf = (inp: AssignInput, unitId: string, cat: string) => fit(inp.features.get(unitId)!, inp.weights[inp.kindOf(cat)])

// 가장 적합도가 높은 (호실, 업종) 쌍부터 확정한다. 목표 면적을 채운 업종은 닫고,
// 모든 업종이 찼는데 호실이 남으면 적합도가 가장 높은 업종에 넣는다.
export function assignGreedy(inp: AssignInput): Map<string, string> {
  const left = { ...inp.remaining }
  const free = new Set(inp.units.map((u) => u.id))
  const byId = new Map(inp.units.map((u) => [u.id, u]))
  const out = new Map<string, string>()
  // 1단계: 남은 목표 면적이 호실 면적의 절반 이상일 때만 배정(한 호실씩 넘치는 오차가 쌓이지 않게)
  // 2단계: 목표가 조금이라도 남은 업종에 배정 / 3단계: 모두 찼으면 가장 어울리는 업종에 배정
  let phase = 1
  while (free.size) {
    let best: { u: string; c: string; v: number } | null = null
    for (const u of free) for (const c of inp.categories) {
      const a = byId.get(u)!.area
      if (phase === 1 ? left[c] < 0.5 * a - 1e-9 : phase === 2 ? left[c] <= 1e-9 : false) continue
      const v = fitOf(inp, u, c)
      if (!best || v > best.v + 1e-12) best = { u, c, v }
    }
    if (!best) { phase++; continue }
    out.set(best.u, best.c)
    left[best.c] -= byId.get(best.u)!.area
    free.delete(best.u)
  }
  return out
}

// 면적이 비슷한(±20%) 두 호실의 업종을 맞바꿨을 때 전체 적합도가 오르면 교환한다.
export function improveBySwap(inp: AssignInput, assign: Map<string, string>, maxPasses = 6): number {
  const ids = inp.units.map((u) => u.id)
  const area = new Map(inp.units.map((u) => [u.id, u.area]))
  let swaps = 0
  for (let pass = 0; pass < maxPasses; pass++) {
    let changed = false
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const a = ids[i], b = ids[j]
      const ca = assign.get(a)!, cb = assign.get(b)!
      if (ca === cb) continue
      const A = area.get(a)!, B = area.get(b)!
      if (Math.abs(A - B) / Math.max(A, B) > 0.2) continue
      const delta = fitOf(inp, a, cb) + fitOf(inp, b, ca) - fitOf(inp, a, ca) - fitOf(inp, b, cb)
      if (delta > 1e-9) { assign.set(a, cb); assign.set(b, ca); swaps++; changed = true }
    }
    if (!changed) break
  }
  return swaps
}

export function totalFit(inp: AssignInput, assign: Map<string, string>): number {
  let s = 0
  for (const [u, c] of assign) s += fitOf(inp, u, c)
  return s
}
