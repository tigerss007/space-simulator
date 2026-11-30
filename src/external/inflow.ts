import type { Project } from '../model/types'

// ===== 외부 요인 → 건물 전체 유입 지수 → 입구별 유입 가중치 (docs/SPEC.md 5장) =====
// 모든 계수는 settings.external의 "보정 전 가정값"이다. 배치안끼리 상대 비교용으로만 쓴다.

export type InflowKind = 'residential' | 'commercial' | 'retail' | 'transit' | 'attractor'
export const INFLOW_KINDS: InflowKind[] = ['residential', 'commercial', 'retail', 'transit', 'attractor']
export const INFLOW_LABEL: Record<InflowKind, string> = {
  residential: '배후세대', commercial: '근접상권', retail: '대형유통', transit: '대중교통', attractor: '유인시설',
}

export interface InflowComponent {
  kind: InflowKind
  name: string
  value: number // 대형유통 중거리(잠식)는 음수
  entranceId: string | null // null이면 방향 미지정 → 주출입구들에 고르게 나눈다
}

export interface EntranceInflow {
  entranceId: string
  name: string
  raw: number // 음수가 될 수 있는 합계
  weight: number // 0~1, 전체 합 = 1
  byKind: Record<InflowKind, number>
}

export interface InflowResult {
  components: InflowComponent[]
  entrances: EntranceInflow[]
  total: number // 건물 전체 유입 지수 (구성 요소 합)
  warnings: string[]
}

export function computeComponents(project: Project): InflowComponent[] {
  const X = project.settings.external
  const ex = project.external
  const dir = (id: string | undefined) => (id ? id : null)
  const out: InflowComponent[] = []

  // 배후세대 접근성 = Σ 세대수 × 소득지수 × e^(−β × 보행분)
  for (const b of ex.residential.bands) {
    out.push({
      kind: 'residential', name: `${b.walkMin}분 권역 ${b.households.toLocaleString()}세대`,
      value: X.weights.residential * b.households * b.avgPriceIndex * Math.exp(-X.beta * b.walkMin),
      entranceId: dir(b.directionEntranceId),
    })
  }
  // 근접상권 = 점포수 × 점포당 환산 × 연결강도 × 보완성 × 거리감쇠 × 단절계수
  for (const c of ex.nearbyCommercial) {
    out.push({
      kind: 'commercial', name: c.name,
      value: X.weights.commercial * c.storeCount * X.commercialPerStore * c.linkStrength * c.complementarity
        * Math.exp(-X.distanceDecayPerM * c.walkDistanceM) * (X.barrier[c.barrier] ?? 1),
      entranceId: dir(c.directionEntranceId),
    })
  }
  // 대형유통: 근접 +(시너지), 중거리 −(잠식), 원거리 0
  for (const r of ex.largeRetail) {
    const sign = r.distanceBand === '근접' ? X.retail.synergy : r.distanceBand === '중거리' ? -X.retail.cannibal : 0
    out.push({
      kind: 'retail', name: `${r.name} (${r.distanceBand})`,
      value: X.weights.retail * sign * (X.retail.typeCoef[r.type] ?? 1) * (r.gfa / 1000) * X.retail.perThousandM2,
      entranceId: dir(r.directionEntranceId),
    })
  }
  for (const t of ex.transit) {
    out.push({
      kind: 'transit', name: t.name,
      value: X.weights.transit * t.dailyRidership * X.transitCapture * Math.exp(-X.distanceDecayPerM * t.walkDistanceM),
      entranceId: dir(t.directionEntranceId),
    })
  }
  for (const a of ex.attractors) {
    out.push({
      kind: 'attractor', name: a.name,
      value: X.weights.attractor * a.size * X.attractorPerSize * (X.attractorTypeCoef[a.type] ?? 1) * Math.exp(-X.distanceDecayPerM * a.walkDistanceM),
      entranceId: dir(a.directionEntranceId),
    })
  }
  return out
}

export function computeInflow(project: Project): InflowResult {
  const warnings: string[] = []
  const entrances = project.entrances
  const ids = new Set(entrances.map((e) => e.id))
  const components = computeComponents(project).map((c) => {
    if (c.entranceId && !ids.has(c.entranceId)) {
      warnings.push(`'${c.name}'이(가) 존재하지 않는 출입구를 가리켜 방향 미지정으로 처리했습니다.`)
      return { ...c, entranceId: null }
    }
    return c
  })
  const total = components.reduce((s, c) => s + c.value, 0)
  if (!entrances.length) return { components, entrances: [], total, warnings: [...warnings, '출입구가 없어 유입을 나눌 수 없습니다.'] }

  // 방향이 없는 요소는 주출입구들(없으면 모든 출입구)에 고르게 나눈다
  const spread = entrances.filter((e) => e.type === '주출입구')
  const spreadSet = spread.length ? spread : entrances
  const rows: EntranceInflow[] = entrances.map((e) => ({
    entranceId: e.id, name: e.name, raw: 0, weight: 0,
    byKind: { residential: 0, commercial: 0, retail: 0, transit: 0, attractor: 0 },
  }))
  const byId = new Map(rows.map((r) => [r.entranceId, r]))
  for (const c of components) {
    const targets = c.entranceId ? [byId.get(c.entranceId)!] : spreadSet.map((e) => byId.get(e.id)!)
    for (const t of targets) {
      const v = c.value / targets.length
      t.byKind[c.kind] += v
      t.raw += v
    }
  }
  const pos = rows.reduce((s, r) => s + Math.max(0, r.raw), 0)
  if (pos > 1e-9) {
    for (const r of rows) r.weight = Math.max(0, r.raw) / pos
  } else {
    // 외부 요인이 없거나 모두 잠식이면 주출입구에 고르게
    warnings.push('유입을 만드는 외부 요인이 없어 주출입구에 고르게 나눴습니다.')
    for (const e of spreadSet) byId.get(e.id)!.weight = 1 / spreadSet.length
  }
  return { components, entrances: rows, total, warnings }
}
