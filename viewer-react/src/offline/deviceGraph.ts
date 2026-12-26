import type { Cue, Profile, Route, XY } from './itinerary';

// ExportRoads.java emits the two OsmAnd profiles. Speeds are directional cm/s,
// coordinates 1e-7 degrees, and negative obstacle delays mean impassable.
export type Road = [
  id: number,
  name: string,
  kind: string,
  circle: boolean,
  speeds: number[],
  coordinates: number[],
  stops: number[][],
  restrictions: number[][],
];
type Vertex = { point: XY; x: number; y: number; out: Edge[] };
type Edge = { from: Vertex; to: Vertex; road: Road; speed: number; delay: number; length: number };
type Snap = { point: XY; along: Map<Edge, number>; vertex?: Vertex };
type Visit = { edge: Edge; cost: number; score: number; parent?: Visit; via?: Road };
type Part = { edge: Edge; point: XY; meters: number };

function permitted(edge: Edge, next: Edge, via?: Road) {
  // OBF types 1–4 forbid a movement, 5–7 specify the only legal continuation.
  // An "only" rule applies at its junction, not at every bend in the incoming way.
  const rules = edge.road[7].filter((r) => !r[2]);
  if (via) rules.push(...via[7].filter((r) => r[2] === edge.road[0]));
  let only = false,
    allowed = false;
  for (const [id, type] of rules) {
    if (type <= 4) {
      if (next.road[0] === id && !(type === 3 && next.road === edge.road && next.to !== edge.from)) return false;
    } else if (edge.to.out.some((e) => e.road[0] === id)) {
      only = true;
      if (next.road[0] === id) allowed = true;
    }
  }
  return !only || allowed;
}
function angle(a: Edge, b: Edge) {
  const bearing = (e: Edge) => Math.atan2(e.to.x - e.from.x, e.to.y - e.from.y);
  return ((((bearing(b) - bearing(a)) * 180) / Math.PI + 540) % 360) - 180;
}
function transition(a: Edge, b: Edge) {
  if (a.road === b.road || a.road[3]) return 0;
  const turn = Math.abs(angle(a, b));
  return turn > 135 ? 25 : turn > 40 ? 6 : 1;
}

// Keep the incoming directed edge in the search state so a prohibited turn
// cannot be bypassed by merging two different approaches to a junction.
class Queue {
  items: Visit[] = [];
  add(value: Visit) {
    let n = this.items.length;
    while (n) {
      const parent = (n - 1) >> 1;
      if (this.items[parent].score <= value.score) break;
      this.items[n] = this.items[parent];
      n = parent;
    }
    this.items[n] = value;
  }
  take() {
    const first = this.items[0],
      last = this.items.pop()!;
    if (this.items.length) {
      let i = 0;
      while (i * 2 + 1 < this.items.length) {
        let j = i * 2 + 1;
        if (j + 1 < this.items.length && this.items[j + 1].score < this.items[j].score) j++;
        if (this.items[j].score >= last.score) break;
        this.items[i] = this.items[j];
        i = j;
      }
      this.items[i] = last;
    }
    return first;
  }
}

export function network(roads: Road[], bounds: number[], profile: Profile) {
  const car = profile === 'car';
  const [west, south, east, north] = bounds;
  const scale = Math.cos(((south + north) * Math.PI) / 360) * 111195;
  const vertices = new Map<string, Vertex>();
  const edges: Edge[] = [];
  let fastest = 0;
  function vertex(x: number, y: number) {
    const key = x + ',' + y;
    let v = vertices.get(key);
    if (!v) {
      const point: XY = [x / 1e7, y / 1e7];
      v = { point, x: (point[0] - west) * scale, y: (point[1] - south) * 111195, out: [] };
      vertices.set(key, v);
    }
    return v;
  }
  const index = car ? 0 : 2;
  for (const road of roads) {
    const xy = road[5],
      speeds = road[4];
    if (!(speeds[index] || speeds[index + 1])) continue;
    if (car && ['via_ferrata', 'elevator', 'steps', 'cycleway', 'footway', 'bridleway', 'path'].includes(road[2]))
      continue;
    const delays = new Map(road[6].map((row) => [row[0], row]));
    let a = vertex(xy[0], xy[1]);
    for (let i = 1; i < xy.length / 2; i++) {
      const b = vertex(xy[2 * i], xy[2 * i + 1]);
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      if (length > 0.02) {
        for (const reverse of [0, 1]) {
          const dir = index + reverse,
            speed = speeds[dir] / 100;
          const delay = delays.get(i - reverse)?.[dir + 1] ?? 0;
          if (!speed || delay < 0) continue;
          const edge = { from: reverse ? b : a, to: reverse ? a : b, road, speed, delay, length };
          fastest = Math.max(fastest, speed);
          edge.from.out.push(edge);
          edges.push(edge);
        }
      }
      a = b;
    }
  }
  vertices.clear();
  function snap([lon, lat]: XY): Snap | undefined {
    const x = (lon - west) * scale,
      y = (lat - south) * 111195;
    let min = car ? 60 : 35,
      match: Snap | undefined;
    for (const edge of edges) {
      const { from: a, to: b, length } = edge;
      if (
        x < Math.min(a.x, b.x) - min ||
        x > Math.max(a.x, b.x) + min ||
        y < Math.min(a.y, b.y) - min ||
        y > Math.max(a.y, b.y) + min
      )
        continue;
      const dx = b.x - a.x,
        dy = b.y - a.y;
      const f = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (length * length)));
      const gap = Math.hypot(a.x + dx * f - x, a.y + dy * f - y);
      if (gap > min + 1e-6) continue;
      if (!match || gap < min - 1e-6) {
        const vertex = f <= 1e-7 ? a : f >= 1 - 1e-7 ? b : undefined;
        match = {
          point: vertex?.point ?? [
            a.point[0] + (b.point[0] - a.point[0]) * f,
            a.point[1] + (b.point[1] - a.point[1]) * f,
          ],
          along: new Map(),
          vertex,
        };
        min = gap;
      }
      match.along.set(edge, f);
    }
    return match;
  }
  function route(from: XY, to: XY): Route | null {
    for (const [x, y] of [from, to]) {
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < west || x > east || y < south || y > north) return null;
    }
    const direct = Math.hypot((to[0] - from[0]) * scale, (to[1] - from[1]) * 111195);
    if (direct < 10 || direct > (car ? 200000 : 30000)) return null;
    const start = snap(from),
      end = snap(to);
    if (!start || !end) return null;
    const queue = new Queue();
    const best = new Map<Edge, number>(),
      viaBest = new Map<Road, Map<Edge, number>>();
    let finish: Visit | undefined,
      limit = Infinity;
    const gx = (end.point[0] - west) * scale,
      gy = (end.point[1] - south) * 111195;
    const add = (edge: Edge, f: number, parent?: Visit) => {
      const incoming = parent?.edge;
      if (incoming && (edge.to === incoming.from || (car && !permitted(incoming, edge, parent?.via)))) return;
      let via: Road | undefined;
      if (car && incoming) {
        if (incoming.road === edge.road) via = parent?.via;
        else if (incoming.road[7].some((r) => r[2] === edge.road[0])) via = incoming.road;
      }
      const base = (parent?.cost ?? 0) + (car && incoming ? transition(incoming, edge) : 0);
      const goal = end.vertex === edge.to ? 1 : end.along.get(edge);
      if (goal !== undefined && goal >= f) {
        const cost = base + ((goal - f) * edge.length) / edge.speed;
        if (cost < limit) {
          finish = { edge, cost, score: cost, parent };
          limit = cost;
        }
      }
      const cost = base + ((1 - f) * edge.length) / edge.speed + edge.delay;
      const score = cost + Math.hypot(edge.to.x - gx, edge.to.y - gy) / fastest;
      if (score >= limit) return;
      if (via && !viaBest.has(via)) viaBest.set(via, new Map());
      const visited = via ? viaBest.get(via)! : best;
      if (cost >= (visited.get(edge) ?? Infinity)) return;
      visited.set(edge, cost);
      queue.add({ edge, cost, score, parent, via });
    };
    if (start.vertex) for (const edge of start.vertex.out) add(edge, 0);
    else for (const [edge, f] of start.along) add(edge, f);
    let count = 0;
    while (queue.items.length) {
      const v = queue.take();
      if (v.score >= limit) break;
      if (++count > 1100000) return null;
      if (v.cost !== (v.via ? viaBest.get(v.via) : best)?.get(v.edge)) continue;
      for (const edge of v.edge.to.out) add(edge, 0, v);
    }
    if (!finish) return null;
    const parts: Part[] = [];
    let meters = 0;
    for (let v: Visit | undefined = finish; v; v = v.parent) {
      if (parts.length >= 19999) return null;
      const a = v.parent ? v.edge.from.point : start.point;
      const b = v === finish ? end.point : v.edge.to.point;
      const length = Math.hypot((b[0] - a[0]) * scale, (b[1] - a[1]) * 111195);
      if (length > 0.01) {
        parts.push({ edge: v.edge, point: b, meters: length });
        meters += length;
      }
    }
    if (meters < 5 || !parts.length) return null;
    parts.reverse();
    const points = [start.point, ...parts.map((p) => p.point)];
    const steps = instructions(parts, car);
    if (steps.length > 1000) return null;
    return { engine: 'OsmAnd graph', profile, points, steps, meters: Math.round(meters), seconds: Math.ceil(limit) };
  }
  return route;
}

function instructions(parts: Part[], car: boolean) {
  const steps: Cue[] = [{ action: 'depart', at: 0, road: parts[0].edge.road[1], exit: 0 }];
  for (let i = 1; i < parts.length; i++) {
    const prev = parts[i - 1].edge,
      next = parts[i].edge;
    if (next.road[3] && !prev.road[3]) {
      let j = i,
        exit = 0;
      while (j < parts.length && parts[j].edge.road[3]) {
        const e = parts[j++].edge;
        if (e.to.out.some((o) => !o.road[3] && (!car || permitted(e, o)))) exit++;
      }
      steps.push({
        at: i,
        action: 'roundabout',
        road: parts[j]?.edge.road[1] ?? '',
        exit: j < parts.length ? exit : 0,
      });
      i = j;
      continue;
    }
    if (prev.road[3] || next.road[3]) continue;
    const alternatives = prev.to.out.some((e) => e !== next && e.to !== prev.from && (!car || permitted(prev, e)));
    if (!alternatives && prev.road[1] === next.road[1]) continue;
    const turn = angle(prev, next),
      degrees = Math.abs(turn);
    if (degrees < (alternatives ? 25 : 60)) continue;
    const side = turn > 0 ? 'right' : 'left';
    const action = degrees > 155 ? 'u-turn' : degrees > 118 ? 'sharp-' + side : degrees < 45 ? 'slight-' + side : side;
    steps.push({ at: i, action, road: next.road[1], exit: 0 });
  }
  steps.push({ at: parts.length, action: 'arrive', road: '', exit: 0 });
  return steps;
}
