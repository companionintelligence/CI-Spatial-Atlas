import type { RoomChange, RoomReplay } from './shared.js'
export type Mode = 'earlier' | 'later' | 'both'
export type MapProps = {
  replay: RoomReplay
  changes: RoomChange[]
  mode: Mode
  thingId: string
  select: (id: string) => void
}

const color = { earlier: '#ffc078', later: '#63edce', stable: '#c5d5ed' }
export function Plan({ replay, changes, mode, thingId, select }: MapProps) {
  // One stable extent across visits. X is east, Z is south. Height is shown separately.
  const points = [...replay.earlier.objects, ...replay.later.objects]
  const axis = (index: number) => {
    const numbers = points.map((p) => p.position[index])
    const lo = Math.min(...numbers),
      hi = Math.max(...numbers)
    return { mid: (lo + hi) / 2, span: hi - lo }
  }
  const x = axis(0),
    z = axis(2)
  const scale = Math.min(444 / Math.max(x.span, 1), 225 / Math.max(z.span, 1))
  const project = (p: number[]) => [280 + (p[0] - x.mid) * scale, 163 + (p[2] - z.mid) * scale]
  const unit = 10 ** Math.floor(Math.log10(110 / scale))
  const step = unit * scale < 20 ? 5 * unit : unit * scale < 40 ? 2 * unit : unit
  // Separate coincident labels with leader lines. Keep the measured point fixed.
  const labels = new Map<string, number[]>()
  const occupied: number[][] = []
  for (const change of changes)
    for (const k of ['earlier', 'later'] as const) {
      const point = change[k]
      if (
        !point ||
        (mode !== 'both' && k !== mode) ||
        (mode === 'both' && k === 'earlier' && change.status === 'stable')
      )
        continue
      const [u, v] = project(point.position)
      let chosen = [u, v]
      for (let i = 0; i < 17; i++) {
        const theta = (i * Math.PI) / 4,
          radius = i === 0 ? 0 : i <= 8 ? 40 : 78
        const px = u + radius * Math.cos(theta),
          py = v + radius * Math.sin(theta)
        if (px < 23 || px > 524 || py < 25 || py > 295 || occupied.some(([x, y]) => Math.hypot(x - px, y - py) < 38))
          continue
        chosen = [px, py]
        break
      }
      occupied.push(chosen)
      labels.set(k + change.thingId, chosen)
    }
  const ordered = changes
    .map((change, i) => ({ change, num: i + 1 }))
    .sort((a, b) => Number(a.change.thingId === thingId) - Number(b.change.thingId === thingId))
  return (
    <svg
      className="rr-plan"
      viewBox="0 0 560 334"
      role="group"
      aria-label="Positions looking down. Use the observations list for overlapping markers."
    >
      <defs>
        <pattern id="rr-grid" width={step * scale} height={step * scale} patternUnits="userSpaceOnUse">
          <path d={'M 0 ' + step * scale + ' V0 H' + step * scale} fill="none" stroke="#33485e" strokeWidth="1.3" />
          <circle r="2.3" fill="#7e9ab3" />
        </pattern>
        <marker
          id="rr-tip"
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M0 0 10 5 0 10Z" fill={color.later} />
        </marker>
      </defs>
      <rect width="100%" height="100%" fill="url(#rr-grid)" rx="12" />
      <g fill="#ccd9e6" fontSize="14" fontWeight="600">
        <text x="531" y="24" textAnchor="middle">
          {replay.earlier.origin ? 'N' : '−Z'}
        </text>
        <path d="M531 28l-7 20 7-4 7 4z" />
        <path d={'M20 301v6h' + step * scale + 'v-6'} stroke="#ccd9e6" fill="none" strokeWidth="2" />
        <text x="20" y="326">
          {Number(step.toPrecision(3))} m
        </text>
      </g>
      {mode === 'both' &&
        ordered.map(({ change: c }) => {
          if (c.status !== 'moved') return null
          const [a, b] = project(c.earlier!.position),
            [u, v] = project(c.later!.position)
          const d = Math.hypot(u - a, v - b)
          if (d < 40) return null
          const r = 17 / d
          return (
            <line
              key={c.thingId}
              x1={a + (u - a) * r}
              y1={b + (v - b) * r}
              x2={u - (u - a) * r}
              y2={v - (v - b) * r}
              stroke={color.later}
              strokeWidth={c.thingId === thingId ? 3 : 2}
              strokeDasharray="6 5"
              markerEnd="url(#rr-tip)"
            />
          )
        })}
      {ordered.map(({ change: c, num }) =>
        (['earlier', 'later'] as const).map((k) => {
          const point = c[k]
          if (!point || (mode !== 'both' && k !== mode)) return null
          const stable = c.status === 'stable' && mode === 'both'
          if (stable && k === 'earlier') return null
          const [a, b] = project(point.position)
          const [u, v] = labels.get(k + c.thingId)!
          const focused = thingId === c.thingId
          const ink = stable ? color.stable : color[k]
          return (
            <g
              key={k + c.thingId}
              role="button"
              tabIndex={0}
              aria-label={point.label + ' · ' + (stable ? 'both visits' : k)}
              aria-pressed={focused}
              onClick={() => select(c.thingId)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  select(c.thingId)
                }
              }}
              transform={'translate(' + u + ' ' + v + ')'}
              style={{ cursor: 'pointer' }}
            >
              <title>{point.label + ' · ' + point.position.join(', ') + ' m'}</title>
              {(a !== u || b !== v) && (
                <>
                  <line x1={a - u} y1={b - v} x2="0" y2="0" stroke={ink} strokeWidth="1.5" />
                  <circle cx={a - u} cy={b - v} r="3" fill={ink} />
                </>
              )}
              <circle r="24" fill={ink} opacity={focused ? 0.17 : 0} />
              <circle r={focused ? 17 : 15} fill={focused ? ink : '#101e30'} stroke={ink} strokeWidth="2" />
              <text
                fill={focused ? '#0d1b27' : ink}
                fontSize={num >= 100 ? 12 : 16}
                fontWeight="700"
                textAnchor="middle"
                y="5"
              >
                {num}
              </text>
            </g>
          )
        })
      )}
    </svg>
  )
}
