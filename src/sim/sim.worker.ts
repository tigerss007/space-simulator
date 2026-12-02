import { simulate } from './simulate'
import type { Project, Unit } from '../model/types'

// 시뮬레이션은 화면이 멈추지 않도록 Web Worker에서 실행한다.
self.onmessage = (e: MessageEvent<{ id: number; project: Project; units: Unit[] }>) => {
  const { id, project, units } = e.data
  try {
    ;(self as unknown as Worker).postMessage({ id, result: simulate(project, units) })
  } catch (err) {
    ;(self as unknown as Worker).postMessage({ id, error: err instanceof Error ? err.message : String(err) })
  }
}
