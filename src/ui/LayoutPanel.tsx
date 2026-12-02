import { useMemo, useState } from 'react'
import { useStore } from '../store'
import { effectiveUnits } from '../model/scenario'
import type { PlaceKind, PlaceWeights } from '../model/types'
import { OBJECTIVE_LABEL } from '../layout/recommend'
import { NumberField } from './NumberField'

const KIND_LABEL: Record<PlaceKind, string> = { anchor: '앵커 (깊은 자리)', impulse: '충동형 (입구 근처·통과 동선)', retail: '일반 리테일 (통합도 높은 자리)', purpose: '목적형 (엘리베이터 접근)' }
const W_LABEL: Record<keyof PlaceWeights, string> = { depth: '깊이', nach: '선택도', nain: '통합도', visibility: '가시성', floor: '층 보정', elevator: '엘리베이터', area: '면적' }
const KINDS: PlaceKind[] = ['anchor', 'impulse', 'retail', 'purpose']

// 오른쪽 '배치 추천' 탭: 업종 요구조건·MD 구성비 입력, 추천 실행, 후보 저장
export function LayoutPanel() {
  const project = useStore((s) => s.project)
  const scenarioId = useStore((s) => s.scenarioId)
  const rec = useStore((s) => s.recommend)
  const runRecommend = useStore((s) => s.runRecommend)
  const saveCandidate = useStore((s) => s.saveCandidate)
  const setScenario = useStore((s) => s.setScenario)
  const updateSettings = useStore((s) => s.updateSettings)
  const scenarios = project.scenarios
  const L = project.settings.layout
  const [newCat, setNewCat] = useState('')
  const units = useMemo(() => effectiveUnits(project, scenarioId), [project, scenarioId])
  const total = units.reduce((s, u) => s + u.area, 0) || 1
  const lockedCount = units.filter((u) => u.locked).length
  const cats = useMemo(() => [...new Set([...Object.keys(L.mdMix), ...units.map((u) => u.category).filter(Boolean)])], [L.mdMix, units])
  const sum = Object.values(L.mdMix).reduce((a, b) => a + b, 0)
  const set = (patch: Partial<typeof L>) => updateSettings((s) => ({ ...s, layout: { ...s.layout, ...patch } }))
  const savedNames = new Set(scenarios.map((s) => s.name))

  const fmtObj = (v: number) => (L.objective === 'rent' ? `${Math.round(v / 10000).toLocaleString()}만원` : L.objective === 'upper' ? `${(v * 100).toFixed(1)}%` : v.toFixed(3))

  return (
    <div>
      <p className="hint">업종마다 원하는 자리 성격과 목표 면적 비율(MD 구성비)을 정하면, <b>앵커 위치 후보</b>를 여러 개 만들어 각각 시뮬레이션한 뒤 순위를 매깁니다. <b>잠금</b>한 호실은 건드리지 않습니다. 보정 전 가정값입니다.</p>

      <h4>추천 순위 기준</h4>
      <select value={L.objective} onChange={(e) => set({ objective: e.target.value as typeof L.objective })} style={{ width: '100%' }}>
        {(Object.keys(OBJECTIVE_LABEL) as (keyof typeof OBJECTIVE_LABEL)[]).map((k) => <option key={k} value={k}>{OBJECTIVE_LABEL[k]}</option>)}
      </select>

      <h4>업종별 성격과 목표 면적 비율 (MD 구성비)</h4>
      <table className="kv mix"><thead><tr><th>업종</th><th>성격</th><th>목표 %</th><th>현재 %</th></tr></thead><tbody>
        {cats.map((c) => {
          const cur = (units.filter((u) => u.category === c).reduce((s, u) => s + u.area, 0) / total) * 100
          return (
            <tr key={c}>
              <td>{c}</td>
              <td>
                <select value={L.categoryKind[c] ?? 'retail'} onChange={(e) => set({ categoryKind: { ...L.categoryKind, [c]: e.target.value as PlaceKind } })} aria-label={`${c} 성격`}>
                  {KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k].split(' ')[0]}</option>)}
                </select>
              </td>
              <td><NumberField label={`${c} 목표 비율`} width={52} min={0} step={1} value={L.mdMix[c] ?? 0} onChange={(v) => set({ mdMix: { ...L.mdMix, [c]: v } })} /></td>
              <td className="dim">{cur.toFixed(1)}</td>
            </tr>
          )
        })}
      </tbody></table>
      <div className="row">
        <input placeholder="업종 추가" value={newCat} style={{ width: 90 }} onChange={(e) => setNewCat(e.target.value)} />
        <button disabled={!newCat.trim()} onClick={() => { set({ mdMix: { ...L.mdMix, [newCat.trim()]: 5 }, categoryKind: { ...L.categoryKind, [newCat.trim()]: 'retail' } }); setNewCat('') }}>추가</button>
        <span className="dim">합계 {sum}%</span>
        <button onClick={() => sum > 0 && set({ mdMix: Object.fromEntries(Object.entries(L.mdMix).map(([k, v]) => [k, Math.round((v / sum) * 1000) / 10])) })}>100%로 맞추기</button>
      </div>

      <div className="row" style={{ marginTop: 10 }}>
        <button className="primary" disabled={rec.status === 'running'} onClick={runRecommend}>{rec.status === 'running' ? '추천 계산 중…' : '추천 배치 만들기'}</button>
        <span className="dim">잠금 호실 {lockedCount}개 (보고 있는 배치안 기준)</span>
      </div>
      {rec.error && <p className="hint err">오류: {rec.error}</p>}
      {rec.result?.warnings.map((w, i) => <p key={i} className="hint err">⚠ {w}</p>)}

      {rec.result && rec.result.candidates.length > 0 && (
        <>
          <h4>추천 결과 <span className="dim">({(rec.result.ms / 1000).toFixed(1)}초)</span></h4>
          <p className="hint">기준값 큰 순입니다. 마음에 드는 후보는 배치안으로 저장해 3D와 비교 화면에서 보세요.</p>
          {rec.result.candidates.map((c, i) => {
            const saved = savedNames.has(c.name)
            return (
              <div key={c.key} className="cand">
                <div><b>{c.name}</b> <span className="dim">· 기준값 {fmtObj(c.objective)}</span></div>
                <div className="dim">{c.description}</div>
                <div className="dim">
                  균형 {c.summary.balance.toFixed(3)} · 상층부 통행 {(c.summary.upperShare * 100).toFixed(1)}% · 월 임대료 {Math.round(c.summary.totalRent / 10000).toLocaleString()}만원 · 교환 개선 {c.swaps}회
                </div>
                <button disabled={saved} onClick={() => saveCandidate(c)}>{saved ? '저장됨' : '배치안으로 저장'}</button>
                {i === 0 && <span className="gbadge" style={{ background: '#08306b', color: '#fff', marginLeft: 6 }}>1위</span>}
              </div>
            )
          })}
          <button onClick={() => {
            const ids = rec.result!.candidates.slice(0, L.saveTop).filter((c) => !savedNames.has(c.name)).map((c) => saveCandidate(c))
            if (ids.length) setScenario(ids[0]) // 가장 순위가 높은 안을 보여준다
          }}>
            상위 {L.saveTop}개 한 번에 저장
          </button>
        </>
      )}

      <details>
        <summary>업종 성격별 요구조건 (지표 가중치)</summary>
        <p className="hint">적합도 = Σ 가중치 × 호실 특징(표준점수). 깊이는 + 이면 깊은 자리, − 이면 얕은 자리를 원합니다.</p>
        <table className="kv"><thead><tr><th></th>{(Object.keys(W_LABEL) as (keyof PlaceWeights)[]).map((k) => <th key={k} style={{ fontSize: 10 }}>{W_LABEL[k]}</th>)}</tr></thead><tbody>
          {KINDS.map((k) => (
            <tr key={k}>
              <td style={{ fontSize: 11 }}>{KIND_LABEL[k].split(' ')[0]}</td>
              {(Object.keys(W_LABEL) as (keyof PlaceWeights)[]).map((w) => (
                <td key={w}><NumberField label={`${k} ${W_LABEL[w]}`} width={44} step={0.1} value={L.kindWeights[k][w]}
                  onChange={(v) => set({ kindWeights: { ...L.kindWeights, [k]: { ...L.kindWeights[k], [w]: v } } })} /></td>
              ))}
            </tr>
          ))}
        </tbody></table>
        <div className="row">후보 평가 보행자 수 <NumberField label="후보 보행자 수" width={60} min={50} step={50} value={L.candidateAgents} onChange={(v) => set({ candidateAgents: v })} />
          저장 개수 <NumberField label="저장 개수" width={44} min={1} max={10} value={L.saveTop} onChange={(v) => set({ saveTop: Math.round(v) })} /></div>
      </details>
    </div>
  )
}
