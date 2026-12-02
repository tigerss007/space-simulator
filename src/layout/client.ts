import type { Project } from '../model/types'
import { recommend, type RecommendResult } from './recommend'
import { compareScenarios } from './compare'
import type { ScenarioSummary } from './summary'

let worker: Worker | null = null
let seq = 0
const pending = new Map<number, { resolve: (r: never) => void; reject: (e: Error) => void }>()

function getWorker(): Worker | null {
  if (worker) return worker
  if (typeof Worker === 'undefined') return null
  worker = new Worker(new URL('./layout.worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = (e: MessageEvent<{ id: number; result?: unknown; error?: string }>) => {
    const p = pending.get(e.data.id)
    if (!p) return
    pending.delete(e.data.id)
    if (e.data.error) p.reject(new Error(e.data.error))
    else p.resolve(e.data.result as never)
  }
  return worker
}

function call<T>(msg: Record<string, unknown>, fallback: () => T): Promise<T> {
  const w = getWorker()
  if (!w) return Promise.resolve().then(fallback)
  const id = ++seq
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (r: never) => void, reject })
    w.postMessage({ id, ...msg })
  })
}

export const runRecommend = (project: Project, scenarioId: string | null) =>
  call<RecommendResult>({ kind: 'recommend', project, scenarioId }, () => recommend(project, scenarioId))
export const runCompare = (project: Project) =>
  call<ScenarioSummary[]>({ kind: 'compare', project }, () => compareScenarios(project))
