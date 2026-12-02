import { useEffect, useMemo, useState } from 'react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { useStore } from '../store'
import { GRADES } from '../scoring/score'
import type { ScenarioSummary } from '../layout/summary'

const SERIES = ['#2171b5', '#e4572e', '#2a9d8f', '#9b5de5', '#f2a900', '#6c757d', '#c0587e', '#4b6a2f']
const pct = (v: number) => `${(v * 100).toFixed(1)}%`
const man = (v: number) => `${Math.round(v / 10000).toLocaleString()}만원`

// 아래 '배치안 비교' 탭: 기본 배치와 모든 배치안을 같은 seed로 비교
export function ComparePanel() {
  const project = useStore((s) => s.project)
  const compare = useStore((s) => s.compare)
  const status = useStore((s) => s.compareStatus)
  const err = useStore((s) => s.compareError)
  const runCompare = useStore((s) => s.runCompare)
  const scenarioId = useStore((s) => s.scenarioId)
  const setScenario = useStore((s) => s.setScenario)
  const setMetric = useStore((s) => s.setViewMetric)
  const setDiffPair = useStore((s) => s.setDiffPair)
  const setCenterMode = useStore((s) => s.setCenterMode)
  const centerMode = useStore((s) => s.centerMode)
  const saveCurrent = useStore((s) => s.saveCurrentAsScenario)
  const duplicate = useStore((s) => s.duplicateScenario)
  const rename = useStore((s) => s.renameScenario)
  const del = useStore((s) => s.deleteScenario)
  const [ref, setRef] = useState<string>('') // 기준 배치안 ('' = 기본 배치)
  const [name, setName] = useState('')

  // 탭이 열려 있는 동안 건물·설정이 바뀌면 다시 비교한다
  useEffect(() => {
    const t = setTimeout(runCompare, 400)
    return () => clearTimeout(t)
  }, [project, runCompare])

  const cols = compare ?? []
  const base = cols.find((c) => (c.id ?? '') === ref) ?? cols[0]
  const floors = useMemo(() => [...project.floors].sort((a, b) => b.level - a.level), [project.floors])
  const cur = project.scenarios.find((s) => s.id === scenarioId)

  const delta = (v: number, r: number | undefined, fmt: (x: number) => string, ratio = false) => {
    if (r === undefined || v === r) return null
    const d = v - r
    return <span className={`delta ${d > 0 ? 'up' : 'down'}`}>{d > 0 ? '+' : '−'}{ratio ? `${(Math.abs(d) * 100).toFixed(1)}%p` : fmt(Math.abs(d))}</span>
  }
  const row = (label: string, get: (c: ScenarioSummary) => number, fmt: (x: number) => string, ratio = false, hint?: string) => (
    <tr key={label} title={hint}>
      <td>{label}</td>
      {cols.map((c) => (
        <td key={c.id ?? 'base'} className={c === base ? 'refcol' : ''}>{fmt(get(c))} {c !== base && base && delta(get(c), get(base), fmt, ratio)}</td>
      ))}
    </tr>
  )

  const chartData = floors.map((f) => ({
    floor: f.name,
    ...Object.fromEntries(cols.map((c) => [c.name, +((c.floors.find((x) => x.floorId === f.id)?.trafficShare ?? 0) * 100).toFixed(1)])),
  }))

  const showDiff = (otherId: string) => {
    setDiffPair([base?.id ?? '', otherId])
    setMetric('diff')
    if (centerMode === '2d') setCenterMode('split')
  }

  return (
    <div>
      <div className="row">
        <b>배치안 관리</b>
        <input placeholder="새 배치안 이름" value={name} onChange={(e) => setName(e.target.value)} style={{ width: 130 }} />
        <button onClick={() => { saveCurrent(name.trim() || `${cur?.name ?? '기본 배치'} 저장본`); setName('') }}>지금 배치를 새 배치안으로 저장</button>
        {cur && (
          <>
            <button onClick={() => duplicate(cur.id)}>복제</button>
            <button onClick={() => { const n = window.prompt('새 이름', cur.name); if (n) rename(cur.id, n) }}>이름 바꾸기</button>
            <button onClick={() => window.confirm(`'${cur.name}'을(를) 삭제할까요?`) && del(cur.id)}>삭제</button>
          </>
        )}
        <button onClick={runCompare}>다시 계산</button>
        {status === 'running' && <span className="dim">비교 계산 중…</span>}
      </div>
      {err && <p className="hint err">오류: {err}</p>}
      {!compare && status !== 'error' && <p className="hint">비교 계산 중…</p>}
      {project.scenarios.length === 0 && compare && <p className="hint">배치안이 없습니다. 오른쪽 '배치 추천'으로 만들거나 위 버튼으로 현재 배치를 저장해 보세요.</p>}

      {compare && cols.length > 0 && (
        <div className="cmpwrap">
          <div className="cmptable">
            <table>
              <thead>
                <tr>
                  <th>
                    <span className="dim">기준(±) </span>
                    <select value={base?.id ?? ''} onChange={(e) => setRef(e.target.value)} aria-label="기준 배치안">
                      {cols.map((c) => <option key={c.id ?? ''} value={c.id ?? ''}>{c.name}</option>)}
                    </select>
                  </th>
                  {cols.map((c) => (
                    <th key={c.id ?? 'base'} className={c === base ? 'refcol' : ''}>
                      {c.name}
                      <div>
                        <button onClick={() => setScenario(c.id)} disabled={c.id === scenarioId}>{c.id === scenarioId ? '보는 중' : '3D로 보기'}</button>
                        {c !== base && <button onClick={() => showDiff(c.id ?? '')}>차이 지도</button>}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr><td>앵커 위치</td>{cols.map((c) => <td key={c.id ?? 'b'}>{c.anchors.length ? floors.filter((f) => c.anchors.some((a) => a.floorId === f.id)).map((f) => `${f.name} ×${c.anchors.filter((a) => a.floorId === f.id).length}`).join(', ') : '없음'}</td>)}</tr>
                {row('층별 통행 균형 (0~1)', (c) => c.balance, (v) => v.toFixed(3), false, '1 − 층별 면적당 통행량의 변동계수. 클수록 층마다 고르게 사람이 지납니다')}
                {row('상층부 통행 비중', (c) => c.upperShare, pct, true, '지상 2층 이상 호실 앞 통과 횟수 비율')}
                {floors.map((f) => row(`${f.name} 통행 비중`, (c) => c.floors.find((x) => x.floorId === f.id)?.trafficShare ?? 0, pct, true))}
                {floors.map((f) => row(`${f.name} 평균 점수`, (c) => c.floors.find((x) => x.floorId === f.id)?.avgScore ?? 0, (v) => v.toFixed(2)))}
                {row('앵커 방문 비중', (c) => c.anchorVisitShare, pct, true, '목적지 방문 중 앵커 호실로 간 비율')}
                {GRADES.map((g) => row(`${g}등급 호실 수`, (c) => c.gradeCount[g], (v) => String(v)))}
                {row('예상 월 임대료 합계', (c) => c.totalRent, man, false, '등급이 건물 안 상대 순위라 배치를 바꿔도 거의 같을 수 있습니다')}
                {row('총 방문 수', (c) => c.totalVisits, (v) => v.toLocaleString())}
              </tbody>
            </table>
            <p className="hint">같은 seed·같은 보행자 수로 계산해 공정하게 비교합니다. ± 는 기준 배치안과의 차이입니다. 보정 전 가정값이라 절대값이 아니라 상대 비교용입니다.</p>
          </div>
          <div className="cmpchart">
            <div className="dim">층별 통행 비중 (%)</div>
            <ResponsiveContainer width="100%" height={200}>
              <BarChart data={chartData} margin={{ top: 4, right: 8, bottom: 0, left: 0 }} barCategoryGap={12}>
                <CartesianGrid vertical={false} stroke="#e4e7ec" />
                <XAxis dataKey="floor" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 11 }} unit="%" width={36} />
                <Tooltip formatter={(v, n) => [`${v}%`, n]} />
                {cols.map((c, i) => <Bar key={c.id ?? 'b'} dataKey={c.name} fill={SERIES[i % SERIES.length]} stroke="#fff" strokeWidth={1} isAnimationActive={false} />)}
              </BarChart>
            </ResponsiveContainer>
            <ul className="chartlegend">
              {cols.map((c, i) => <li key={c.id ?? 'b'}><span className="dot" style={{ background: SERIES[i % SERIES.length] }} />{c.name}</li>)}
            </ul>
          </div>
        </div>
      )}
    </div>
  )
}
