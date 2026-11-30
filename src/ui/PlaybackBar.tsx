import { useEffect, useState } from 'react'
import { useStore } from '../store'
import { playback } from '../sim/playback'

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

// 3D 화면 아래의 재생 컨트롤: 재생/일시정지, 처음으로, 속도, 보행자 표시
export function PlaybackBar() {
  const sim = useStore((s) => s.sim)
  const status = useStore((s) => s.simStatus)
  const playing = useStore((s) => s.playing)
  const setPlaying = useStore((s) => s.setPlaying)
  const speed = useStore((s) => s.playSpeed)
  const setSpeed = useStore((s) => s.setPlaySpeed)
  const show = useStore((s) => s.showAgents)
  const setShow = useStore((s) => s.setShowAgents)
  const [, tick] = useState(0)
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 250); return () => clearInterval(t) }, [])
  if (!sim || !sim.tracks.length) return status === 'running' ? <div className="playbar">시뮬레이션 계산 중…</div> : null
  return (
    <div className="playbar">
      <button onClick={() => setPlaying(!playing)} aria-label={playing ? '일시정지' : '재생'}>{playing ? '⏸ 일시정지' : '▶ 재생'}</button>
      <button onClick={() => { playback.time = 0 }} aria-label="처음으로">⏮</button>
      <label className="inline">속도
        <select value={speed} onChange={(e) => setSpeed(+e.target.value)}>
          {[0.5, 1, 2, 4, 8].map((v) => <option key={v} value={v}>{v}배</option>)}
        </select>
      </label>
      <label className="inline"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} />보행자 보기</label>
      <span className="dim">{mmss(Math.min(playback.time, sim.duration))} / {mmss(sim.duration)} · {sim.tracks.length.toLocaleString()}명 표시{sim.agents > sim.tracks.length ? ` (전체 ${sim.agents.toLocaleString()}명 집계)` : ''}</span>
      {status === 'running' && <span className="dim">갱신 중…</span>}
    </div>
  )
}
