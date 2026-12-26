// Synced between the separately packaged Atlas and Compass web clients.
export type Location = { lat: number; lon: number };
export type XY = [number, number]; // GeoJSON order
export type Cue = { at: number; action: string; road: string; exit: number };
export type Walk = { engine: 'OsmAnd'; points: XY[]; steps: Cue[]; meters: number; seconds: number };

export function coordinates(text: string): Location | undefined {
  const match = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(text);
  if (!match || Math.abs(+match[1]) > 90 || Math.abs(+match[2]) > 180) return;
  return { lat: +match[1], lon: +match[2] };
}

export function distance(m: number) {
  return m >= 1000 ? (m / 1000).toFixed(1) + ' km' : Math.round(m) + ' m';
}

const turns: Record<string, [string, string]> = {
  depart: ['↑', 'Start walking'],
  arrive: ['●', 'Arrive near your destination'],
  continue: ['↑', 'Continue'],
  left: ['↰', 'Turn left'],
  right: ['↱', 'Turn right'],
  'slight-left': ['↖', 'Bear left'],
  'slight-right': ['↗', 'Bear right'],
  'sharp-left': ['↙', 'Sharp left'],
  'sharp-right': ['↘', 'Sharp right'],
  'keep-left': ['↖', 'Keep left'],
  'keep-right': ['↗', 'Keep right'],
  'u-turn': ['↶', 'Make a U-turn'],
  roundabout: ['⟳', 'At the roundabout'],
};
export function instruction(step: Cue) {
  const [icon, what] = turns[step.action];
  const turn =
    step.action === 'roundabout' ? what + (step.exit ? ', take exit ' + step.exit : ', follow the route') : what;
  const join = ['depart', 'continue'].includes(step.action) ? ' on ' : ' onto ';
  return { icon, label: turn + (step.road ? join + step.road : '') };
}

// Project onto each path segment in local metres. Segment lengths, not distances
// to the next vertex, determine when the turn is due. GPS jitter cannot rewind a cue.
export function itinerary(walk: Walk) {
  const [x0, y0] = walk.points[0];
  const scale = Math.cos((y0 * Math.PI) / 180);
  const project = (x: number, y: number): XY => [(x - x0) * 111195 * scale, (y - y0) * 111195];
  const path = walk.points.map(([x, y]) => project(x, y));
  const along = [0];
  for (let i = 1; i < path.length; i++) {
    const [x, y] = path[i - 1];
    along.push(along[i - 1] + Math.hypot(path[i][0] - x, path[i][1] - y));
  }
  const total = along[along.length - 1];
  const at = walk.steps.map((s) => along[s.at]);
  let progress = 0;
  function locate(fix: Location) {
    const [px, py] = project(fix.lon, fix.lat);
    let nearest = Infinity,
      position = 0;
    for (let i = 1; i < path.length; i++) {
      const [x, y] = path[i - 1],
        dx = path[i][0] - x,
        dy = path[i][1] - y;
      const length = along[i] - along[i - 1];
      if (!length) continue;
      const fraction = Math.min(1, Math.max(0, ((px - x) * dx + (py - y) * dy) / (length * length)));
      const gap = Math.hypot(px - x - fraction * dx, py - y - fraction * dy);
      if (gap < nearest) {
        nearest = gap;
        position = along[i - 1] + fraction * length;
      }
    }
    if (nearest > 35 || position < progress - 45) return { state: 'off-route' } as const;
    progress = Math.max(progress, position);
    const [x, y] = path[path.length - 1];
    if (total - progress <= 15 && Math.hypot(px - x, py - y) <= 12) return { state: 'arrived' } as const;
    const index = at.findIndex((m, i) => i > 0 && (m >= progress - 3 || i === at.length - 1));
    return { state: 'walking', index, next: Math.max(0, at[index] - progress), remaining: total - progress } as const;
  }
  return { locate, at };
}
