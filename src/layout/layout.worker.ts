import { recommend } from './recommend'
import { compareScenarios } from './compare'
import type { Project } from '../model/types'

// 배치 추천과 배치안 비교는 시뮬레이션을 여러 번 돌리므로 Web Worker에서 실행한다.
type Msg = { id: number; kind: 'recommend'; project: Project; scenarioId: string | null } | { id: number; kind: 'compare'; project: Project }

self.onmessage = (e: MessageEvent<Msg>) => {
  const m = e.data
  try {
    const result = m.kind === 'recommend' ? recommend(m.project, m.scenarioId) : compareScenarios(m.project)
    ;(self as unknown as Worker).postMessage({ id: m.id, result })
  } catch (err) {
    ;(self as unknown as Worker).postMessage({ id: m.id, error: err instanceof Error ? err.message : String(err) })
  }
}
