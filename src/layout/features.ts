import type { Project, Unit, PlaceWeights } from '../model/types'
import type { AnalysisResult } from '../engine/analyze'
import { buildGraph } from '../engine/graph'
import { linkCost, shortestCosts } from '../engine/syntax'
import { zScores } from '../scoring/score'

// ===== 호실 특징(표준점수) — 업종 요구조건과 곱해서 적합도를 만든다 (docs/SPEC.md 8장) =====

export interface UnitFeatures {
  id: string
  depth: number // 출입구 깊이 z (클수록 깊다)
  nach: number
  nain: number
  visibility: number
  floor: number // 층 보정 z
  elevator: number // 엘리베이터 접근성 z (클수록 가깝다)
  area: number
}

export function computeFeatures(project: Project, analysis: AnalysisResult, units: Unit[]): Map<string, UnitFeatures> {
  const S = project.settings
  const rk = analysis.radiusKeys.includes(String(S.radii.selectedMetric)) ? String(S.radii.selectedMetric) : 'n'
  const res = new Map(analysis.units.map((u) => [u.unitId, u]))

  // 엘리베이터 접근성: 같은 층에서 가장 가까운 엘리베이터까지의 비용
  const g = buildGraph(project)
  const elevNodes = new Map<string, Set<number>>()
  for (const l of g.links) {
    if (l.kind !== 'elevator') continue
    for (const id of [l.from, l.to]) {
      const f = g.nodes[id].floorId
      if (!elevNodes.has(f)) elevNodes.set(f, new Set())
      elevNodes.get(f)!.add(id)
    }
  }
  const cost = (l: Parameters<typeof linkCost>[0]) => linkCost(l, S.analysis.metricWeight)
  const rows = new Map<number, Float64Array>()
  const elevCost = units.map((u) => {
    const node = res.get(u.id)?.nodeId
    const targets = elevNodes.get(u.floorId)
    if (node === null || node === undefined || !targets || !targets.size) return null
    let row = rows.get(node)
    if (!row) { row = shortestCosts(g, node, cost); rows.set(node, row) }
    return Math.min(...[...targets].map((t) => row![t]))
  })

  const col = <T,>(fn: (u: Unit, i: number) => T) => units.map(fn)
  const depthV = col((u) => res.get(u.id)?.entranceDepth ?? null)
  const finite = depthV.filter((v): v is number => v !== null)
  const worst = finite.length ? Math.max(...finite) : 0
  const z = {
    depth: zScores(depthV.map((v) => v ?? worst)),
    nach: zScores(col((u) => res.get(u.id)?.metrics[rk]?.nach ?? null)),
    nain: zScores(col((u) => res.get(u.id)?.metrics[rk]?.nain ?? null)),
    visibility: zScores(col((u) => res.get(u.id)?.visibility ?? null)),
    floor: zScores(col((u) => S.floorAdjust[u.floorId] ?? 0)),
    area: zScores(col((u) => u.area)),
    elevator: zScores(elevCost.map((v) => (v === null || !Number.isFinite(v) ? null : -v))),
  }
  const out = new Map<string, UnitFeatures>()
  units.forEach((u, i) => {
    out.set(u.id, {
      id: u.id,
      depth: z.depth[i] ?? 0, nach: z.nach[i] ?? 0, nain: z.nain[i] ?? 0, visibility: z.visibility[i] ?? 0,
      floor: z.floor[i] ?? 0, elevator: z.elevator[i] ?? 0, area: z.area[i] ?? 0,
    })
  })
  return out
}

// 업종 요구조건(가중치) × 호실 특징 = 적합도
export function fit(f: UnitFeatures, w: PlaceWeights): number {
  return w.depth * f.depth + w.nach * f.nach + w.nain * f.nain + w.visibility * f.visibility + w.floor * f.floor + w.elevator * f.elevator + w.area * f.area
}
