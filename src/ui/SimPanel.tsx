import { useMemo } from 'react'
import { useStore } from '../store'
import { NumberField } from './NumberField'
import { effectiveUnits } from '../model/scenario'
import { fmt } from './heat'

function Slider({ label, value, min, max, step, onChange, hint }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; hint?: string }) {
  return (
    <label className="wrow">
      <span className="wl">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} />
      <span className="wv">{value}</span>
      {hint && <span className="dim wn">{hint}</span>}
    </label>
  )
}

export function SimPanel() {
  const project = useStore((s) => s.project)
  const scenarioId = useStore((s) => s.scenarioId)
  const sim = useStore((s) => s.sim)
  const status = useStore((s) => s.simStatus)
  const err = useStore((s) => s.simError)
  const updateSettings = useStore((s) => s.updateSettings)
  const resetPlayback = useStore((s) => s.resetPlayback)
  const S = project.settings.simulation
  const set = (patch: Partial<typeof S>) => updateSettings((s) => ({ ...s, simulation: { ...s.simulation, ...patch } }))
  const units = useMemo(() => effectiveUnits(project, scenarioId), [project, scenarioId])
  const cats = useMemo(() => {
    const names = new Set([...Object.keys(S.categoryAttraction), ...units.map((u) => u.category).filter(Boolean)])
    return [...names]
  }, [S.categoryAttraction, units])
  const top = useMemo(() => {
    if (!sim) return []
    return units.map((u) => ({ u, t: sim.unitTraffic[u.id] })).filter((x) => x.t).sort((a, b) => b.t.passes - a.t.passes).slice(0, 5)
  }, [sim, units])

  return (
    <div>
      <p className="hint">입구별 유입 가중치에 비례해 가상 보행자를 만들고, 목적지를 골라 걷게 합니다. <b>같은 seed면 결과가 똑같아서</b> 배치안을 공정하게 비교할 수 있습니다. 보정 전 가정값입니다.</p>
      <div className="row">
        seed <NumberField label="seed" width={70} min={0} value={S.seed} onChange={(v) => set({ seed: Math.floor(v) })} />
        <button onClick={() => set({ seed: Math.floor(Math.random() * 100000) })}>새 seed</button>
        <button onClick={resetPlayback}>처음부터 재생</button>
      </div>
      <Slider label="보행자 수" value={S.agentCount} min={50} max={3000} step={50} onChange={(v) => set({ agentCount: v })} hint="클수록 통계가 안정되지만 계산이 오래 걸립니다 (화면에는 최대 1,200명까지 움직입니다)" />
      <Slider label="경로 노이즈" value={S.noise} min={0} max={1} step={0.05} onChange={(v) => set({ noise: v })} hint="0이면 모두 최단경로로만 걷습니다" />
      <Slider label="충동 방문 확률" value={S.impulse} min={0} max={0.5} step={0.01} onChange={(v) => set({ impulse: v })} hint="지나가다 호실에 들를 기본 확률" />
      <Slider label="면적 지수 α" value={S.alpha} min={0} max={1.5} step={0.05} onChange={(v) => set({ alpha: v })} />
      <Slider label="거리 지수 γ" value={S.gamma} min={0} max={3} step={0.1} onChange={(v) => set({ gamma: v })} hint="클수록 가까운 호실을 더 선호" />
      <Slider label="앵커 흡인력 배수" value={S.anchorBoost} min={1} max={5} step={0.1} onChange={(v) => set({ anchorBoost: v })} />

      <h4>결과 {status === 'running' && <span className="dim">계산 중…</span>}</h4>
      {err && <p className="hint err">시뮬레이션 오류: {err}</p>}
      {sim && sim.agents > 0 ? (
        <>
          <table className="kv"><tbody>
            {sim.inflow.entrances.filter((e) => e.weight > 0).map((e) => (
              <tr key={e.entranceId}><td>{e.name}</td><td>{(sim.entranceAgents[e.entranceId] ?? 0).toLocaleString()}명</td></tr>
            ))}
            <tr><td>계산 시간</td><td>{sim.ms}ms</td></tr>
          </tbody></table>
          <div className="dim">통과 횟수 상위 호실</div>
          <table className="kv"><tbody>
            {top.map(({ u, t }) => <tr key={u.id}><td>{u.name} {u.category && <span className="dim">({u.category})</span>}</td><td>{t.passes} · 방문 {t.visits}</td></tr>)}
          </tbody></table>
        </>
      ) : <p className="hint">{status === 'running' ? '' : '시뮬레이션 결과가 없습니다. 출입구와 복도, 호실이 있는지 확인해 주세요.'}</p>}
      {sim?.warnings.map((w, i) => <p key={i} className="hint err">⚠ {w}</p>)}

      <details>
        <summary>업종별 기본 흡인력</summary>
        <p className="hint">호실 흡인력 = 업종 기본 흡인력 × 면적^α (앵커는 배수 적용). 목록에 없는 업종은 1입니다.</p>
        <table className="kv"><tbody>
          {cats.map((c) => (
            <tr key={c}><td>{c}</td><td><NumberField label={`${c} 흡인력`} step={0.1} min={0} width={56} value={S.categoryAttraction[c] ?? 1}
              onChange={(v) => set({ categoryAttraction: { ...S.categoryAttraction, [c]: v } })} /></td></tr>
          ))}
        </tbody></table>
        <p className="hint">충동 방문이 2배로 잘 일어나는 업종: {S.impulseCategories.join(', ') || '없음'}</p>
      </details>
      <p className="hint">참고: 가장 많이 지나는 곳의 통과 횟수 {sim ? fmt(Math.max(0, ...sim.nodeTraffic), 0) : '-'}</p>
    </div>
  )
}
