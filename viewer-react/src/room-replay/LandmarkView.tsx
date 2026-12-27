import { useEffect, useRef, useState } from 'react'
import type { LandmarkPair } from './landmarks.js'
import type { Mode } from './Plan.js'

const sides = ['earlier', 'later'] as const
const cm = (metres: number) => (metres * 100).toFixed(1) + ' cm'

export function LandmarkView({ pair }: { pair: LandmarkPair }) {
  const [mode, setMode] = useState<Mode>('both')
  const [focus, select] = useState(pair.rows[0].thingId)
  const point = pair.rows.find(row => row.thingId === focus)!
  const host = useRef<HTMLDivElement>(null)
  const viewer = useRef<ReturnType<typeof import('./spatial.js').showPoints> | null>(null)
  const [message, setMessage] = useState('Opening 3D…')
  const latest = useRef({ mode, focus })
  useEffect(() => {
    latest.current = { mode, focus }
    viewer.current?.update(mode, focus)
  }, [mode, focus])
  useEffect(() => {
    const container = host.current!
    let closed = false
    function unavailable() {
      if (!closed) setMessage('3D unavailable. The paired coordinates are listed below.')
    }
    container.addEventListener('webglcontextlost', unavailable, true)
    void import('./spatial.js').then(({ showPoints }) => {
      if (closed) return
      const { mode, focus } = latest.current
      viewer.current = showPoints(container, pair.rows, mode, focus, select)
      setMessage('Drag to orbit. Pinch or scroll to zoom. Choose a landmark and press Focus for a closer look.')
    }).catch(unavailable)
    return () => {
      closed = true
      container.removeEventListener('webglcontextlost', unavailable, true)
      viewer.current?.dispose()
      viewer.current = null
    }
  }, [pair])
  return <>
    <div className="rr-title">
      <div>
        <small>Local file · Reviewed points only</small>
        <h1>{pair.room}</h1>
        <p>Only these landmarks share a frame. Differences between estimates do not establish movement, clearance or whole-room alignment.</p>
      </div>
    </div>
    <div className="rr-columns">
      <section className="rr-card rr-explorer" aria-label="Landmark explorer">
        <div className="rr-timeline" role="group" aria-label="Visit">
          {(['earlier', 'later', 'both'] as const).map(id =>
            <button key={id} aria-pressed={mode === id} onClick={() => setMode(id)}>
              {{ earlier: 'Earlier', later: 'Later', both: 'Compare' }[id]}
            </button>)}
        </div>
        <div className="rr-line">
          <strong>{point.label}</strong>
          <div className="rr-legend"><span style={{color:'#ffbd74'}}>Earlier</span><span>Later</span></div>
        </div>
        <div ref={host} style={{ height: 'clamp(310px, 45vh, 550px)' }} />
        <p role="status">{message}</p>
        <div className="rr-coords">
          {sides.filter(side => mode === 'both' || mode === side).map(side =>
            <div key={side}>
              <small>{side} · x, y, z (m)</small>
              {point[side].position.map(v => v.toFixed(3)).join(', ')}
            </div>)}
        </div>
      </section>
      <aside>
        <section className="rr-card" aria-label="Landmarks">
          <h2>Landmarks</h2>
          <p>Distance between the two estimates</p>
          <div className="rr-items">
            {pair.rows.map((row, i) =>
              <button key={row.thingId} aria-pressed={focus === row.thingId} onClick={() => select(row.thingId)}>
                <b>{i+1}</b><strong>{row.label}</strong><span>{cm(row.distanceM)}</span>
              </button>)}
          </div>
        </section>
        <section className="rr-card">
          <h2>Local coordinates</h2>
          <p>Y measures height relative to the grid. The grid has no surveyed floor level or compass bearing. These points stay in this tab until you clear them or leave.</p>
        </section>
      </aside>
    </div>
  </>
}
