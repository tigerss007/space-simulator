import type { Project } from '../model/types'
import { analyze } from '../engine/analyze'
import { simulate } from '../sim/simulate'
import { computeScoring } from '../scoring/score'
import { effectiveUnits } from '../model/scenario'
import { summarize, type ScenarioSummary } from './summary'

// 기본 배치와 모든 배치안을 같은 seed·같은 조건으로 시뮬레이션해 결과를 비교한다.
export function compareScenarios(project: Project): ScenarioSummary[] {
  const analysis = analyze(project)
  const ids: (string | null)[] = [null, ...project.scenarios.map((s) => s.id)]
  return ids.map((id) => {
    const units = effectiveUnits(project, id)
    const sim = simulate(project, units, { maxTracks: 0 })
    const scoring = computeScoring(project, analysis, units, sim)
    const name = id === null ? '(기본 배치)' : project.scenarios.find((s) => s.id === id)!.name
    return summarize(project, analysis, units, sim, scoring, id, name)
  })
}
