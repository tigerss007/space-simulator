import type { Project, Unit } from '../model/types'
import type { AnalysisResult } from '../engine/analyze'
import type { SimResult } from '../sim/simulate'
import { GRADES, type Grade, type ScoringResult } from '../scoring/score'

// ===== 배치안 한 개의 결과 요약 (비교 화면용) =====

export interface FloorSummary {
  floorId: string
  name: string
  level: number
  traffic: number // 그 층 호실 앞 통과 횟수 합
  trafficShare: number // 전체 대비 비율(0~1)
  avgScore: number // 그 층 호실의 평균 점수(z 합산 원값)
  sCount: number
  rent: number // 월 임대료 합 (원)
  area: number // 임대 면적(㎡)
  density: number // 면적당 통행량
}

export interface AnchorSummary { unitId: string; name: string; floorId: string; category: string; passes: number; visits: number; depth: number | null }

export interface ScenarioSummary {
  id: string | null
  name: string
  agents: number
  totalRent: number
  gradeCount: Record<Grade, number>
  floors: FloorSummary[]
  anchors: AnchorSummary[]
  balance: number // 층별 통행 균형 지수(0~1): 1 − 층별 면적당 통행량의 변동계수. 클수록 층마다 고르게 사람이 지난다
  upperShare: number // 지상 2층 이상(level>0) 통행 비율
  anchorVisitShare: number // 앵커가 받은 목적지 방문 비율
  totalVisits: number
  unitScores: Record<string, { score: number; grade: Grade; passes: number }>
}

export function summarize(
  project: Project, analysis: AnalysisResult, units: Unit[], sim: SimResult, scoring: ScoringResult,
  id: string | null, name: string,
): ScenarioSummary {
  const traffic = (u: string) => sim.unitTraffic[u]?.passes ?? 0
  const totalTraffic = units.reduce((s, u) => s + traffic(u.id), 0) || 1
  const floors = [...project.floors].sort((a, b) => b.level - a.level).map((f) => {
    const us = scoring.units.filter((u) => u.floorId === f.id)
    const t = units.filter((u) => u.floorId === f.id).reduce((s, u) => s + traffic(u.id), 0)
    return {
      floorId: f.id, name: f.name, level: f.level, traffic: t, trafficShare: t / totalTraffic,
      avgScore: us.length ? us.reduce((s, u) => s + u.score, 0) / us.length : 0,
      sCount: us.filter((u) => u.grade === 'S').length,
      rent: us.reduce((s, u) => s + u.monthlyRent, 0),
      area: units.filter((u) => u.floorId === f.id).reduce((s, u) => s + u.area, 0),
      density: 0,
    }
  })
  for (const f of floors) f.density = f.area > 0 ? f.traffic / f.area : 0
  const dens = floors.filter((f) => f.area > 0).map((f) => f.density)
  const mean = dens.reduce((a, b) => a + b, 0) / (dens.length || 1)
  const cv = mean > 0 ? Math.sqrt(dens.reduce((a, b) => a + (b - mean) ** 2, 0) / dens.length) / mean : 0
  const balance = Math.max(0, 1 - cv)
  const depth = new Map(analysis.units.map((u) => [u.unitId, u.entranceDepth]))
  const anchors = units.filter((u) => u.isAnchor).map((u) => ({
    unitId: u.id, name: u.name, floorId: u.floorId, category: u.category,
    passes: traffic(u.id), visits: sim.unitTraffic[u.id]?.visits ?? 0, depth: depth.get(u.id) ?? null,
  }))
  const totalDest = Object.values(sim.unitTraffic).reduce((s, u) => s + u.destVisits, 0) || 1
  const anchorDest = units.filter((u) => u.isAnchor).reduce((s, u) => s + (sim.unitTraffic[u.id]?.destVisits ?? 0), 0)
  const levelOf = new Map(project.floors.map((f) => [f.id, f.level]))
  const upper = units.filter((u) => (levelOf.get(u.floorId) ?? 0) > 0).reduce((s, u) => s + traffic(u.id), 0)
  return {
    id, name, agents: sim.agents, totalRent: scoring.totalRent,
    gradeCount: Object.fromEntries(GRADES.map((g) => [g, scoring.gradeSummary[g].count])) as Record<Grade, number>,
    floors, anchors, balance, upperShare: upper / totalTraffic, anchorVisitShare: anchorDest / totalDest,
    totalVisits: Object.values(sim.unitTraffic).reduce((s, u) => s + u.visits, 0),
    unitScores: Object.fromEntries(scoring.units.map((u) => [u.unitId, { score: u.score, grade: u.grade, passes: traffic(u.unitId) }])),
  }
}
