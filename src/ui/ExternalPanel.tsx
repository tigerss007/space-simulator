import { useStore } from '../store'
import type { AttractorType, Barrier, ExternalFactors, LargeRetailType, DistanceBand } from '../model/types'
import { INFLOW_KINDS, INFLOW_LABEL, computeInflow } from '../external/inflow'
import { NumberField } from './NumberField'
import { TextField } from './TextField'
import { useMemo } from 'react'

const BARRIERS: Barrier[] = ['none', '대로', '철도', '하천', '옹벽']
const RETAIL_TYPES: LargeRetailType[] = ['대형마트', '백화점', '아울렛', '복합몰']
const BANDS: DistanceBand[] = ['근접', '중거리', '원거리']
const ATTR_TYPES: AttractorType[] = ['학원가', '학교', '병원', '공공시설', '공원', '업무시설']

function DirSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const ents = useStore((s) => s.project.entrances)
  const floors = useStore((s) => s.project.floors)
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="들어오는 출입구">
      <option value="">자동 (주출입구에 고르게)</option>
      {ents.map((e) => <option key={e.id} value={e.id}>{e.name} ({floors.find((f) => f.id === e.floorId)?.name})</option>)}
    </select>
  )
}

type ListKey = 'nearbyCommercial' | 'largeRetail' | 'transit' | 'attractors'

export function ExternalPanel() {
  const project = useStore((s) => s.project)
  const update = useStore((s) => s.updateExternal)
  const updateSettings = useStore((s) => s.updateSettings)
  const ex = project.external
  const X = project.settings.external
  const inflow = useMemo(() => computeInflow(project), [project])
  const set = (fn: (e: ExternalFactors) => ExternalFactors) => update(fn)
  const patchItem = <K extends ListKey>(key: K, i: number, patch: Partial<ExternalFactors[K][number]>) =>
    set((e) => ({ ...e, [key]: e[key].map((x, j) => (j === i ? { ...x, ...patch } : x)) }) as ExternalFactors)
  const remove = (key: ListKey, i: number) => set((e) => ({ ...e, [key]: e[key].filter((_, j) => j !== i) }) as ExternalFactors)
  const maxRaw = Math.max(1, ...inflow.entrances.map((e) => Math.abs(e.raw)))

  return (
    <div>
      <p className="hint">입력한 외부 요인은 <b>건물 전체 유입 지수</b>가 되고, 방향(출입구)에 따라 <b>입구별 유입 가중치</b>로 나뉩니다. 모든 계수는 <b>보정 전 가정값</b>입니다.</p>

      <h4>입구별 유입 (건물 전체 유입 지수 {Math.round(inflow.total).toLocaleString()})</h4>
      {inflow.entrances.length === 0 && <p className="hint err">출입구가 없습니다. 2D 편집기에서 출입구를 놓아 주세요.</p>}
      <div className="inflow">
        {inflow.entrances.map((e) => (
          <div key={e.entranceId} className="inrow">
            <div className="inname">{e.name} <b>{Math.round(e.weight * 100)}%</b> <span className="dim">({Math.round(e.raw).toLocaleString()})</span></div>
            <div className="inbar"><span style={{ width: `${(Math.max(0, e.raw) / maxRaw) * 100}%` }} /></div>
            <div className="dim inkinds">
              {INFLOW_KINDS.filter((k) => Math.abs(e.byKind[k]) > 0.5).map((k) => `${INFLOW_LABEL[k]} ${Math.round(e.byKind[k]).toLocaleString()}`).join(' · ') || '-'}
            </div>
          </div>
        ))}
      </div>
      {inflow.warnings.map((w, i) => <p key={i} className="hint err">⚠ {w}</p>)}

      <h4>배후세대 (도보 권역별)</h4>
      {ex.residential.bands.map((b, i) => (
        <fieldset key={i} className="vcard">
          <legend>{b.walkMin}분 권역</legend>
          <div className="row">
            세대수 <NumberField label="세대수" width={70} min={0} step={100} value={b.households} onChange={(v) => set((e) => ({ ...e, residential: { bands: e.residential.bands.map((x, j) => (j === i ? { ...x, households: v } : x)) } }))} />
            소득지수 <NumberField label="소득지수" width={52} min={0} step={0.05} value={b.avgPriceIndex} onChange={(v) => set((e) => ({ ...e, residential: { bands: e.residential.bands.map((x, j) => (j === i ? { ...x, avgPriceIndex: v } : x)) } }))} />
          </div>
          <div className="row">
            아동 가구 비율 <NumberField label="아동 비율" width={52} min={0} max={1} step={0.01} value={b.childHouseholdRatio} onChange={(v) => set((e) => ({ ...e, residential: { bands: e.residential.bands.map((x, j) => (j === i ? { ...x, childHouseholdRatio: v } : x)) } }))} />
          </div>
          <div className="row">방향 <DirSelect value={b.directionEntranceId ?? ''} onChange={(v) => set((e) => ({ ...e, residential: { bands: e.residential.bands.map((x, j) => (j === i ? { ...x, directionEntranceId: v } : x)) } }))} /></div>
        </fieldset>
      ))}

      <h4>근접상권 <button onClick={() => set((e) => ({ ...e, nearbyCommercial: [...e.nearbyCommercial, { name: `상권 ${e.nearbyCommercial.length + 1}`, walkDistanceM: 300, storeCount: 50, linkStrength: 0.5, barrier: 'none', complementarity: 0.5, directionEntranceId: '' }] }))}>+ 추가</button></h4>
      {ex.nearbyCommercial.map((c, i) => (
        <fieldset key={i} className="vcard">
          <legend><TextField label="상권 이름" width={120} value={c.name} onCommit={(v) => patchItem('nearbyCommercial', i, { name: v })} /> <button onClick={() => remove('nearbyCommercial', i)}>삭제</button></legend>
          <div className="row">
            도보거리(m) <NumberField label="도보거리" width={58} min={0} step={10} value={c.walkDistanceM} onChange={(v) => patchItem('nearbyCommercial', i, { walkDistanceM: v })} />
            점포수 <NumberField label="점포수" width={52} min={0} value={c.storeCount} onChange={(v) => patchItem('nearbyCommercial', i, { storeCount: v })} />
          </div>
          <div className="row">
            연결강도 <NumberField label="연결강도" width={48} min={0} max={1} step={0.05} value={c.linkStrength} onChange={(v) => patchItem('nearbyCommercial', i, { linkStrength: v })} />
            보완성 <NumberField label="보완성" width={48} min={0} max={1} step={0.05} value={c.complementarity} onChange={(v) => patchItem('nearbyCommercial', i, { complementarity: v })} />
            단절
            <select value={c.barrier} onChange={(e) => patchItem('nearbyCommercial', i, { barrier: e.target.value as Barrier })}>
              {BARRIERS.map((b) => <option key={b} value={b}>{b === 'none' ? '없음' : b}</option>)}
            </select>
          </div>
          <div className="row">방향 <DirSelect value={c.directionEntranceId} onChange={(v) => patchItem('nearbyCommercial', i, { directionEntranceId: v })} /></div>
        </fieldset>
      ))}

      <h4>대형유통 <button onClick={() => set((e) => ({ ...e, largeRetail: [...e.largeRetail, { name: `대형유통 ${e.largeRetail.length + 1}`, type: '대형마트', gfa: 10000, distanceBand: '중거리', directionEntranceId: '' }] }))}>+ 추가</button></h4>
      {ex.largeRetail.map((r, i) => (
        <fieldset key={i} className="vcard">
          <legend><TextField label="대형유통 이름" width={120} value={r.name} onCommit={(v) => patchItem('largeRetail', i, { name: v })} /> <button onClick={() => remove('largeRetail', i)}>삭제</button></legend>
          <div className="row">
            유형
            <select value={r.type} onChange={(e) => patchItem('largeRetail', i, { type: e.target.value as LargeRetailType })}>{RETAIL_TYPES.map((t) => <option key={t}>{t}</option>)}</select>
            거리
            <select value={r.distanceBand} onChange={(e) => patchItem('largeRetail', i, { distanceBand: e.target.value as DistanceBand })}>{BANDS.map((t) => <option key={t}>{t}</option>)}</select>
          </div>
          <div className="row">연면적(㎡) <NumberField label="연면적" width={72} min={0} step={1000} value={r.gfa} onChange={(v) => patchItem('largeRetail', i, { gfa: v })} /></div>
          <p className="hint" style={{ margin: 0 }}>근접이면 시너지(+), 중거리면 잠식(−), 원거리면 영향 없음</p>
          <div className="row">방향 <DirSelect value={r.directionEntranceId} onChange={(v) => patchItem('largeRetail', i, { directionEntranceId: v })} /></div>
        </fieldset>
      ))}

      <h4>대중교통 <button onClick={() => set((e) => ({ ...e, transit: [...e.transit, { name: `역 ${e.transit.length + 1}`, dailyRidership: 20000, walkDistanceM: 100, directionEntranceId: '' }] }))}>+ 추가</button></h4>
      {ex.transit.map((t, i) => (
        <fieldset key={i} className="vcard">
          <legend><TextField label="교통 이름" width={120} value={t.name} onCommit={(v) => patchItem('transit', i, { name: v })} /> <button onClick={() => remove('transit', i)}>삭제</button></legend>
          <div className="row">
            일 승하차 <NumberField label="승하차" width={70} min={0} step={1000} value={t.dailyRidership} onChange={(v) => patchItem('transit', i, { dailyRidership: v })} />
            도보(m) <NumberField label="도보거리" width={52} min={0} step={10} value={t.walkDistanceM} onChange={(v) => patchItem('transit', i, { walkDistanceM: v })} />
          </div>
          <div className="row">방향 <DirSelect value={t.directionEntranceId} onChange={(v) => patchItem('transit', i, { directionEntranceId: v })} /></div>
        </fieldset>
      ))}

      <h4>유인시설 <button onClick={() => set((e) => ({ ...e, attractors: [...e.attractors, { name: `유인시설 ${e.attractors.length + 1}`, type: '학원가', size: 20, walkDistanceM: 300, directionEntranceId: '' }] }))}>+ 추가</button></h4>
      {ex.attractors.map((a, i) => (
        <fieldset key={i} className="vcard">
          <legend><TextField label="유인시설 이름" width={120} value={a.name} onCommit={(v) => patchItem('attractors', i, { name: v })} /> <button onClick={() => remove('attractors', i)}>삭제</button></legend>
          <div className="row">
            유형
            <select value={a.type} onChange={(e) => patchItem('attractors', i, { type: e.target.value as AttractorType })}>{ATTR_TYPES.map((t) => <option key={t}>{t}</option>)}</select>
            규모 <NumberField label="규모" width={52} min={0} value={a.size} onChange={(v) => patchItem('attractors', i, { size: v })} />
          </div>
          <div className="row">도보(m) <NumberField label="도보거리" width={58} min={0} step={10} value={a.walkDistanceM} onChange={(v) => patchItem('attractors', i, { walkDistanceM: v })} /></div>
          <div className="row">방향 <DirSelect value={a.directionEntranceId} onChange={(v) => patchItem('attractors', i, { directionEntranceId: v })} /></div>
        </fieldset>
      ))}

      <details>
        <summary>계수 (보정 전 가정값)</summary>
        <table className="kv"><tbody>
          <tr><td>보행분 감쇠 β</td><td><NumberField label="β" step={0.01} min={0} value={X.beta} onChange={(v) => updateSettings((s) => ({ ...s, external: { ...s.external, beta: v } }))} /></td></tr>
          <tr><td>거리 감쇠 (1/m)</td><td><NumberField label="거리 감쇠" step={0.001} min={0} width={72} value={X.distanceDecayPerM} onChange={(v) => updateSettings((s) => ({ ...s, external: { ...s.external, distanceDecayPerM: v } }))} /></td></tr>
          <tr><td>상권 점포당 환산</td><td><NumberField label="점포당" step={5} min={0} value={X.commercialPerStore} onChange={(v) => updateSettings((s) => ({ ...s, external: { ...s.external, commercialPerStore: v } }))} /></td></tr>
          <tr><td>교통 유입 비율</td><td><NumberField label="교통 비율" step={0.005} min={0} width={72} value={X.transitCapture} onChange={(v) => updateSettings((s) => ({ ...s, external: { ...s.external, transitCapture: v } }))} /></td></tr>
          <tr><td>대형유통 시너지 / 잠식</td><td>
            <NumberField label="시너지" step={0.1} min={0} width={52} value={X.retail.synergy} onChange={(v) => updateSettings((s) => ({ ...s, external: { ...s.external, retail: { ...s.external.retail, synergy: v } } }))} />{' '}
            <NumberField label="잠식" step={0.1} min={0} width={52} value={X.retail.cannibal} onChange={(v) => updateSettings((s) => ({ ...s, external: { ...s.external, retail: { ...s.external.retail, cannibal: v } } }))} />
          </td></tr>
          {INFLOW_KINDS.map((k) => (
            <tr key={k}><td>{INFLOW_LABEL[k]} 가중</td><td><NumberField label={`${INFLOW_LABEL[k]} 가중`} step={0.1} min={0} width={52} value={X.weights[k]} onChange={(v) => updateSettings((s) => ({ ...s, external: { ...s.external, weights: { ...s.external.weights, [k]: v } } }))} /></td></tr>
          ))}
          {BARRIERS.filter((b) => b !== 'none').map((b) => (
            <tr key={b}><td>단절 계수: {b}</td><td><NumberField label={`${b} 단절`} step={0.05} min={0} max={1} width={52} value={X.barrier[b]} onChange={(v) => updateSettings((s) => ({ ...s, external: { ...s.external, barrier: { ...s.external.barrier, [b]: v } } }))} /></td></tr>
          ))}
        </tbody></table>
      </details>
    </div>
  )
}
