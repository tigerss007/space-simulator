import type { Project, Unit, Vec2 } from '../model/types'
import { buildGraph, nearestNode, type Graph, type Link } from '../engine/graph'
import { linkCost, MinHeap, shortestCosts } from '../engine/syntax'
import { dist } from '../engine/geom'
import { computeInflow, type InflowResult } from '../external/inflow'
import { hash01, mulberry32 } from './rng'

// ===== 에이전트 유동 시뮬레이션 (docs/SPEC.md 6장) =====
// 1) 입구별 유입 가중치에 비례해 보행자를 입구에 만든다.
// 2) 보행자마다 목적지 1~3곳을 고른다. 확률 ∝ 흡인력 / (3D 비용 + 오프셋)^γ,
//    흡인력 = 업종 기본 흡인력 × 면적^α (앵커는 배수).
// 3) 3D 비용 그래프 위에서 노이즈가 섞인 최단경로로 이동하고, 목적지를 모두 들른 뒤 입구로 돌아간다.
// 4) 지나가는 세그먼트·호실 앞마다 통과 횟수를 쌓고, 확률적으로 충동 방문도 한다.
// 같은 seed → 같은 결과.

export interface AgentTrack {
  t0: number // 입장 시각(초)
  dur: number // 이동 총 시간(초)
  t: number[] // 입장 후 경과 시간(초)
  x: number[]
  y: number[]
  f: number[] // floorIds 인덱스
}

export interface UnitTraffic { passes: number; visits: number; destVisits: number }

export interface SimResult {
  agents: number
  seed: number
  nodeTraffic: number[]
  unitTraffic: Record<string, UnitTraffic>
  entranceAgents: Record<string, number>
  tracks: AgentTrack[]
  floorIds: string[]
  duration: number // 마지막 보행자가 끝나는 시각
  inflow: InflowResult
  warnings: string[]
  ms: number
}

export interface SimOptions {
  destProbs?: number[] // 목적지 개수 확률 [1곳, 2곳, 3곳...] (기본 0.5/0.35/0.15)
  maxTracks?: number // 애니메이션용으로 저장할 보행자 수 상한
}

interface SimUnit { id: string; node: number; attract: number; impulseMult: number; door: Vec2; floorId: string }

function sharedPoint(g: Graph, a: number, b: number): Vec2 {
  const n = g.nodes[a], m = g.nodes[b]
  let best: { d: number; p: Vec2 } = { d: Infinity, p: n.mid }
  for (const p of [n.a, n.b]) for (const q of [m.a, m.b]) {
    const d = dist(p, q)
    if (d < best.d) best = { d, p: [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2] }
  }
  return best.p
}

// 노이즈가 섞인 최단경로 (링크 목록 반환)
function noisyPath(g: Graph, s: number, t: number, cost: (l: Link) => number): Link[] | null {
  if (s === t) return []
  const n = g.nodes.length
  const dist = new Float64Array(n).fill(Infinity)
  const prev: (Link | null)[] = new Array(n).fill(null)
  const done = new Uint8Array(n)
  const heap = new MinHeap()
  dist[s] = 0
  heap.push(0, s)
  while (heap.size) {
    const [d, v] = heap.pop()
    if (done[v]) continue
    done[v] = 1
    if (v === t) break
    for (const l of g.adj[v]) {
      const nd = d + cost(l)
      if (!done[l.to] && nd < dist[l.to]) { dist[l.to] = nd; prev[l.to] = l; heap.push(nd, l.to) }
    }
  }
  if (!Number.isFinite(dist[t])) return null
  const links: Link[] = []
  for (let v = t; v !== s; v = prev[v]!.from) links.push(prev[v]!)
  return links.reverse()
}

export function simulate(project: Project, units: Unit[], opt: SimOptions = {}): SimResult {
  const t0 = Date.now()
  const S = project.settings
  const sim = S.simulation
  const w = S.analysis.metricWeight
  const tol = S.analysis.attachToleranceM
  const destProbs = opt.destProbs ?? [0.5, 0.35, 0.15]
  const maxTracks = opt.maxTracks ?? 1200
  const g = buildGraph(project)
  const warnings = [...g.warnings]
  const inflow = computeInflow(project)
  warnings.push(...inflow.warnings)
  const floors = [...project.floors].sort((a, b) => a.level - b.level)
  const floorIdx = new Map(floors.map((f, i) => [f.id, i]))
  const baseCost = (l: Link) => linkCost(l, w)

  // 호실: 문이 붙은 세그먼트와 흡인력
  const simUnits: SimUnit[] = []
  for (const u of units) {
    const door = project.unitDoors.find((d) => d.unitId === u.id)
    const at = door ? nearestNode(g, u.floorId, door.point, door.corridorId) : null
    if (!door || !at || at.dist > tol) { warnings.push(`호실 '${u.name}'은(는) 복도에 붙어 있지 않아 시뮬레이션에서 제외했습니다.`); continue }
    const base = sim.categoryAttraction[u.category] ?? 1
    simUnits.push({
      id: u.id, node: at.id, door: door.point, floorId: u.floorId,
      attract: base * Math.pow(u.area, sim.alpha) * (u.isAnchor ? sim.anchorBoost : 1),
      impulseMult: sim.impulseCategories.includes(u.category) ? 2 : 1,
    })
  }
  const unitsAtNode = new Map<number, SimUnit[]>()
  for (const u of simUnits) {
    if (!unitsAtNode.has(u.node)) unitsAtNode.set(u.node, [])
    unitsAtNode.get(u.node)!.push(u)
  }

  // 입구: 유입 가중치가 있고 복도에 붙은 곳만
  const gates: { id: string; node: number; weight: number; point: Vec2; floorId: string }[] = []
  for (const e of project.entrances) {
    const wgt = inflow.entrances.find((x) => x.entranceId === e.id)?.weight ?? 0
    if (wgt <= 0) continue
    const at = nearestNode(g, e.floorId, e.point)
    if (!at || at.dist > tol) { warnings.push(`출입구 '${e.name}'가 복도에 붙어 있지 않아 시뮬레이션에서 제외했습니다.`); continue }
    gates.push({ id: e.id, node: at.id, weight: wgt, point: e.point, floorId: e.floorId })
  }
  const wsum = gates.reduce((s, x) => s + x.weight, 0)

  const nodeTraffic = new Array<number>(g.nodes.length).fill(0)
  const unitTraffic: Record<string, UnitTraffic> = Object.fromEntries(simUnits.map((u) => [u.id, { passes: 0, visits: 0, destVisits: 0 }]))
  const entranceAgents: Record<string, number> = Object.fromEntries(gates.map((x) => [x.id, 0]))
  const tracks: AgentTrack[] = []
  const N = Math.max(0, Math.round(sim.agentCount))
  if (!gates.length || !simUnits.length || wsum <= 0) {
    if (!gates.length) warnings.push('유입이 있는 출입구가 없어 시뮬레이션을 실행하지 못했습니다.')
    return { agents: 0, seed: sim.seed, nodeTraffic, unitTraffic, entranceAgents, tracks, floorIds: floors.map((f) => f.id), duration: 0, inflow, warnings, ms: Date.now() - t0 }
  }

  // 출발점(입구·호실 세그먼트)에서의 3D 비용 (캐시)
  const rows = new Map<number, Float64Array>()
  const rowFrom = (n: number) => { let r = rows.get(n); if (!r) { r = shortestCosts(g, n, baseCost); rows.set(n, r) } return r }

  const rng = mulberry32(sim.seed)
  const pick = (weights: number[]): number => {
    const sum = weights.reduce((a, b) => a + b, 0)
    if (sum <= 0) return -1
    let r = rng() * sum
    for (let i = 0; i < weights.length; i++) { r -= weights[i]; if (r < 0) return i }
    return weights.length - 1
  }
  const probCum = destProbs.reduce((a, b) => a + b, 0)

  let duration = 0
  for (let i = 0; i < N; i++) {
    // 입구 선택
    const gate = gates[pick(gates.map((x) => x.weight))]
    entranceAgents[gate.id]++
    // 목적지 개수
    let r = rng() * probCum, nDest = destProbs.length
    for (let k = 0; k < destProbs.length; k++) { r -= destProbs[k]; if (r < 0) { nDest = k + 1; break } }
    // 목적지 선택: 흡인력 / (비용 + 오프셋)^γ
    const dests: SimUnit[] = []
    let cur = gate.node
    for (let k = 0; k < nDest; k++) {
      const row = rowFrom(cur)
      const cand = simUnits.filter((u) => !dests.includes(u))
      const p = cand.map((u) => (Number.isFinite(row[u.node]) ? u.attract / Math.pow(row[u.node] + sim.costOffset, sim.gamma) : 0))
      const idx = pick(p)
      if (idx < 0) break
      dests.push(cand[idx])
      cur = cand[idx].node
    }
    if (!dests.length) continue

    // 경로: 입구 → 목적지들 → 입구. 링크마다 노이즈를 섞은 비용을 쓴다.
    const agentSeed = (Math.imul(sim.seed, 1000003) + i) | 0
    let leg = 0
    const noisy = (l: Link) => {
      const h = hash01(agentSeed + leg * 7919, l.from, l.to)
      return baseCost(l) * (1 + sim.noise * (2 * h - 1)) + sim.noise * 0.1 * h
    }
    const stops = [gate.node, ...dests.map((d) => d.node), gate.node]
    const routeNodes: number[] = [gate.node]
    const routeLinks: Link[] = []
    const legEnds: number[] = [] // 각 목적지에 도착한 routeNodes 인덱스
    let ok = true
    for (let k = 0; k + 1 < stops.length; k++, leg++) {
      const links = noisyPath(g, stops[k], stops[k + 1], noisy)
      if (!links) { ok = false; break }
      for (const l of links) { routeNodes.push(l.to); routeLinks.push(l) }
      if (k < dests.length) legEnds.push(routeNodes.length - 1)
    }
    if (!ok) continue

    // 통과 횟수와 충동 방문
    const visited = new Set<string>(dests.map((d) => d.id))
    dests.forEach((d) => { unitTraffic[d.id].visits++; unitTraffic[d.id].destVisits++ })
    for (const n of routeNodes) {
      nodeTraffic[n]++
      for (const u of unitsAtNode.get(n) ?? []) {
        unitTraffic[u.id].passes++
        if (!visited.has(u.id) && rng() < sim.impulse * u.impulseMult) {
          visited.add(u.id)
          unitTraffic[u.id].visits++
        }
      }
    }

    // 애니메이션용 경로 (일부 보행자만 저장)
    if (tracks.length < maxTracks) {
      const wp: { p: Vec2; f: number; extra: number }[] = []
      const fidx = (nodeId: number) => floorIdx.get(g.nodes[nodeId].floorId) ?? 0
      wp.push({ p: gate.point, f: floorIdx.get(gate.floorId) ?? 0, extra: 0 })
      wp.push({ p: g.nodes[routeNodes[0]].mid, f: fidx(routeNodes[0]), extra: 0 })
      routeLinks.forEach((l, j) => {
        const B = g.nodes[l.to]
        if (l.kind === 'walk') wp.push({ p: sharedPoint(g, l.from, l.to), f: fidx(l.from), extra: 0 })
        else if (l.pa && l.pb) {
          const dz = Math.abs((floors[fidx(l.to)]?.elevation ?? 0) - (floors[fidx(l.from)]?.elevation ?? 0))
          wp.push({ p: l.pa, f: fidx(l.from), extra: 0 })
          wp.push({ p: l.pb, f: fidx(l.to), extra: Math.max(3, dz * 2) }) // 타고 이동하는 거리(m)
        }
        wp.push({ p: B.mid, f: fidx(l.to), extra: 0 })
        // 목적지 도착: 호실 문 앞에서 잠시 머문다
        const di = legEnds.indexOf(j + 1)
        if (di >= 0) {
          const d = dests[di]
          wp.push({ p: d.door, f: floorIdx.get(d.floorId) ?? 0, extra: 0 })
          wp.push({ p: d.door, f: floorIdx.get(d.floorId) ?? 0, extra: -(5 + Math.floor(rng() * 15)) * sim.walkSpeed }) // 음수: 머무는 시간(초×속도)
          wp.push({ p: B.mid, f: fidx(l.to), extra: 0 })
        }
      })
      // 목적지가 출발 세그먼트와 같아서 링크가 없는 경우의 체류 처리
      if (!routeLinks.length) {
        const d = dests[0]
        wp.push({ p: d.door, f: floorIdx.get(d.floorId) ?? 0, extra: 0 })
      }
      wp.push({ p: gate.point, f: floorIdx.get(gate.floorId) ?? 0, extra: 0 })
      const tr: AgentTrack = { t0: rng() * sim.spawnWindowSec, dur: 0, t: [0], x: [wp[0].p[0]], y: [wp[0].p[1]], f: [wp[0].f] }
      let time = 0
      for (let k = 1; k < wp.length; k++) {
        const a = wp[k - 1], b = wp[k]
        let seconds: number
        if (b.extra < 0) seconds = -b.extra / sim.walkSpeed
        else seconds = (a.f !== b.f ? b.extra : dist(a.p, b.p)) / sim.walkSpeed
        time += Math.max(seconds, 0)
        tr.t.push(Math.round(time * 100) / 100)
        tr.x.push(Math.round(b.p[0] * 100) / 100)
        tr.y.push(Math.round(b.p[1] * 100) / 100)
        tr.f.push(b.f)
      }
      tr.dur = time
      duration = Math.max(duration, tr.t0 + time)
      tracks.push(tr)
    }
  }

  return {
    agents: N, seed: sim.seed, nodeTraffic, unitTraffic, entranceAgents, tracks,
    floorIds: floors.map((f) => f.id), duration, inflow, warnings, ms: Date.now() - t0,
  }
}
