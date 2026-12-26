// Synced between the separately packaged Atlas and Compass web clients.
export type Location = { lat: number; lon: number; speed?: number };
export type Profile = 'pedestrian' | 'car';
export type XY = [number, number]; // GeoJSON order
export type Cue = { at: number; action: string; road: string; exit: number };
export type Route = {
  engine: 'OsmAnd' | 'OsmAnd graph';
  profile: Profile;
  points: XY[];
  steps: Cue[];
  meters: number;
  seconds: number;
};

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
export function instruction(step: Cue, profile: Profile = 'pedestrian') {
  const [icon, action] = turns[step.action];
  const what = step.action === 'depart' && profile === 'car' ? 'Start driving' : action;
  const turn =
    step.action === 'roundabout' ? what + (step.exit ? ', take exit ' + step.exit : ', follow the route') : what;
  const join = ['depart', 'continue'].includes(step.action) ? ' on ' : ' onto ';
  return { icon, label: turn + (step.road ? join + step.road : '') };
}

// Project onto each path segment in local metres. Segment lengths, not distances
// to the next vertex, determine when the turn is due. GPS jitter cannot rewind a cue.
export function itinerary(route: Route) {
  const [x0, y0] = route.points[0];
  const scale = Math.cos((y0 * Math.PI) / 180);
  const project = (x: number, y: number): XY => [(x - x0) * 111195 * scale, (y - y0) * 111195];
  const path = route.points.map(([x, y]) => project(x, y));
  const along = [0];
  for (let i = 1; i < path.length; i++) {
    const [x, y] = path[i - 1];
    along.push(along[i - 1] + Math.hypot(path[i][0] - x, path[i][1] - y));
  }
  const total = along[along.length - 1];
  const at = route.steps.map((s) => along[s.at]);
  const driving = route.profile === 'car';
  let progress = 0;
  let previous: XY | undefined;
  function locate(fix: Location) {
    const [px, py] = project(fix.lon, fix.lat);
    // At a crossing a tiny GPS difference can put the fix on a much later
    // leg. Prefer a neighboring segment when both fits are similarly good.
    const horizon = previous ? 70 + 2 * Math.hypot(px - previous[0], py - previous[1]) : 100;
    let localGap = Infinity,
      localPosition = 0;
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
      const alongRoute = along[i - 1] + fraction * length;
      if (driving && alongRoute >= progress - 20 && alongRoute <= progress + horizon && gap < localGap) {
        localPosition = alongRoute;
        localGap = gap;
      }
      if (gap < nearest) {
        nearest = gap;
        position = alongRoute;
      }
    }
    // Even an accepted GPS fix can be 25 m off on parallel carriageways.
    // Don't jump past an entire loop while the current leg still fits.
    if (localGap <= 25 && (position > progress + horizon || localGap <= nearest + 7)) {
      nearest = localGap;
      position = localPosition;
    }
    if (nearest > (driving ? 60 : 35) || position < progress - 45) return { state: 'off-route' } as const;
    previous = [px, py];
    progress = Math.max(progress, position);
    const [x, y] = path[path.length - 1];
    if (total - progress <= (driving ? 20 : 15) && Math.hypot(px - x, py - y) <= (driving ? 20 : 12))
      return { state: 'arrived' } as const;
    const index = at.findIndex((m, i) => i > 0 && (m >= progress - 3 || i === at.length - 1));
    return { state: 'guiding', index, next: Math.max(0, at[index] - progress), remaining: total - progress } as const;
  }
  return { locate, at };
}
