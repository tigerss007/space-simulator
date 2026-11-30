import type { Project, Unit } from '../model/types'
import { simulate, type SimResult } from './simulate'

let worker: Worker | null = null
let seq = 0
const pending = new Map<number, { resolve: (r: SimResult) => void; reject: (e: Error) => void }>()

function getWorker(): Worker | null {
  if (worker) return worker
  if (typeof Worker === 'undefined') return null
  worker = new Worker(new URL('./sim.worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = (e: MessageEvent<{ id: number; result?: SimResult; error?: string }>) => {
    const p = pending.get(e.data.id)
    if (!p) return
    pending.delete(e.data.id)
    if (e.data.error) p.reject(new Error(e.data.error))
    else p.resolve(e.data.result!)
  }
  return worker
}

export function runSimulation(project: Project, units: Unit[]): Promise<SimResult> {
  const w = getWorker()
  if (!w) return Promise.resolve().then(() => simulate(project, units))
  const id = ++seq
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    w.postMessage({ id, project, units })
  })
}
