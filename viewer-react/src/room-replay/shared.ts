// Companion room replay v1. No media, device credentials or signed URLs. Times are UTC ISO strings.
// Use opaque stable ids, strings 1..256 chars; labels <=160; max 500 objects per visit, exact reviewed IDs only.
export interface RoomVisit {
  schema: 'companion.room-visit/1'
  worldId: string
  areaId: string
  room: string
  frame: string // include calibration identity, axis version, metric frame and georef revision
  axes: 'east-up-south'
  scanId: string
  sessionId: string // unique physical walk, never autosave
  revision: string
  capturedAt: string
  simulated: boolean
  origin?: { lat: number; lon: number; heightM?: number; accuracyM?: number } // verified WGS84 scene origin only, optional ellipsoid height
  objects: { thingId: string; observationId: string; label: string; position: [number, number, number] }[] // per-sighting xyz metres in shared scene. partial coverage.
}
export interface RoomReplay {
  schema: 'companion.room-replay/1'
  earlier: RoomVisit
  later: RoomVisit
}
// shape for clients, derived from pair via compareVisits(replay)
export interface RoomChange {
  thingId: string
  label: string
  status: 'moved' | 'stable' | 'earlier-only' | 'later-only'
  earlier?: RoomVisit['objects'][number]
  later?: RoomVisit['objects'][number]
  distanceM?: number
}
// Validated projection shared with Compass and Atlas. No credentials, URLs or media in this contract.
export type RoomObject = RoomVisit['objects'][number]
export const movementThresholdM = 0.15
const bad = (message: string): never => {
  throw new Error(message)
}
function record(value: unknown): Record<string, unknown> {
  if (!value || Array.isArray(value) || typeof value !== 'object')
    return bad('Choose a room comparison exported from Memory.')
  return value as Record<string, unknown>
}
function str(value: unknown, limit = 256): string {
  if (typeof value !== 'string' || !value.trim() || value.length > limit || /[\p{Cc}\p{Cf}]/u.test(value))
    return bad('A visit has an invalid label or identifier.')
  return value
}
function numberIn(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max)
    return bad('A visit contains invalid coordinates.')
  return value
}
function readOrigin(value: unknown): NonNullable<RoomVisit['origin']> {
  const r = record(value)
  const origin: NonNullable<RoomVisit['origin']> = { lat: numberIn(r.lat, -90, 90), lon: numberIn(r.lon, -180, 180) }
  if (r.heightM !== undefined) origin.heightM = numberIn(r.heightM, -12000, 100000)
  if (r.accuracyM !== undefined) origin.accuracyM = numberIn(r.accuracyM, 0, 100000)
  return origin
}
function readVisit(input: unknown): RoomVisit {
  const r = record(input)
  if (r.schema !== 'companion.room-visit/1' || r.axes !== 'east-up-south' || typeof r.simulated !== 'boolean')
    return bad('A visit needs a supported, registered room frame.')
  const capturedAt = str(r.capturedAt)
  if (
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(capturedAt) ||
    !Number.isFinite(Date.parse(capturedAt)) ||
    new Date(capturedAt).toISOString().slice(0, 19) !== capturedAt.slice(0, 19)
  )
    return bad('These visits need verified UTC capture times.')
  if (!Array.isArray(r.objects) || r.objects.length > 500)
    return bad('This version supports up to 500 objects per visit.')
  const ids = new Set<string>(),
    observations = new Set<string>()
  const objects = r.objects.map((item): RoomObject => {
    const object = record(item)
    const thingId = str(object.thingId),
      observationId = str(object.observationId)
    if (ids.has(thingId) || observations.has(observationId))
      return bad('There are ambiguous sightings. Review the object links in Scan.')
    ids.add(thingId)
    observations.add(observationId)
    const p = object.position
    if (!Array.isArray(p) || p.length !== 3) return bad('A sighting has no 3D position.')
    return {
      thingId,
      observationId,
      label: str(object.label, 160),
      position: [numberIn(p[0], -100000, 100000), numberIn(p[1], -100000, 100000), numberIn(p[2], -100000, 100000)]
    }
  })
  return {
    schema: 'companion.room-visit/1',
    axes: 'east-up-south',
    worldId: str(r.worldId),
    areaId: str(r.areaId),
    frame: str(r.frame),
    room: str(r.room, 160),
    scanId: str(r.scanId),
    sessionId: str(r.sessionId),
    revision: str(r.revision),
    capturedAt,
    simulated: r.simulated,
    ...(r.origin == null ? {} : { origin: readOrigin(r.origin) }),
    objects
  }
}

export function parseReplay(input: unknown): RoomReplay {
  const r = record(input)
  if (r.schema !== 'companion.room-replay/1') return bad('Choose a .room.json comparison from Memory.')
  const earlier = readVisit(r.earlier),
    later = readVisit(r.later)
  if (earlier.worldId !== later.worldId || earlier.areaId !== later.areaId || earlier.frame !== later.frame)
    return bad('Choose two aligned scans of the same room and frame revision.')
  const a = earlier.origin,
    b = later.origin
  if (
    (a === undefined) !== (b === undefined) ||
    (a && b && (a.lat !== b.lat || a.lon !== b.lon || a.heightM !== b.heightM))
  )
    return bad('Both visits need the same verified room origin or local coordinates only.')
  if (earlier.simulated !== later.simulated) return bad('A simulated visit cannot be matched to a real one.')
  if (
    earlier.sessionId === later.sessionId ||
    earlier.scanId === later.scanId ||
    Date.parse(earlier.capturedAt) >= Date.parse(later.capturedAt)
  )
    return bad('Choose two distinct capture sessions, earlier first.')
  if (!earlier.objects.length && !later.objects.length) return bad('No positioned sightings to review.')
  return { schema: 'companion.room-replay/1', earlier, later }
}
export async function loadReplayFile(file: File): Promise<RoomReplay> {
  if (file.size > 4 * 1024 * 1024) return bad('Choose a room comparison smaller than 4 MiB.')
  let json: unknown
  try {
    json = JSON.parse(await file.text())
  } catch {
    return bad('Could not read this room comparison. Choose a JSON export from Memory.')
  }
  return parseReplay(json)
}
export function compareVisits(input: RoomReplay): RoomChange[] {
  const pair = parseReplay(input)
  const a = new Map(pair.earlier.objects.map((o) => [o.thingId, o]))
  const b = new Map(pair.later.objects.map((o) => [o.thingId, o]))
  const rank = { moved: 0, 'earlier-only': 1, 'later-only': 2, stable: 3 }
  return Array.from(new Set([...a.keys(), ...b.keys()]), (thingId): RoomChange => {
    const earlier = a.get(thingId),
      later = b.get(thingId)
    if (!earlier) return { thingId, label: later!.label, status: 'later-only', later: later! }
    if (!later) return { thingId, label: earlier.label, status: 'earlier-only', earlier }
    const [x, y, z] = earlier.position,
      [u, v, w] = later.position
    const distanceM = Math.hypot(u - x, v - y, w - z)
    return {
      thingId,
      label: later.label,
      status: distanceM >= movementThresholdM ? 'moved' : 'stable',
      earlier,
      later,
      distanceM
    }
  }).sort(
    (x, y) =>
      rank[x.status] - rank[y.status] || (y.distanceM ?? 0) - (x.distanceM ?? 0) || x.thingId.localeCompare(y.thingId)
  )
}

// Invert the WGS84 east/north/up tangent frame through Earth-centred coordinates.
// Keep Y floor-relative. No origin means no invented pin. No returned altitude.
export function geoPosition(visit: RoomVisit, position: [number, number, number]): { lat: number; lon: number } | null {
  const origin = visit.origin
  if (!origin) return null
  const rad = Math.PI / 180,
    lat = origin.lat * rad,
    lon = origin.lon * rad
  const s = Math.sin(lat),
    c = Math.cos(lat),
    sl = Math.sin(lon),
    cl = Math.cos(lon)
  const f = 1 / 298.257223563,
    e2 = f * (2 - f),
    a = 6378137
  const n = a / Math.sqrt(1 - e2 * s * s),
    h = (origin.heightM ?? 0) + position[1]
  const east = position[0],
    north = -position[2]
  const x = ((n + h) * c - north * s) * cl - east * sl,
    y = ((n + h) * c - north * s) * sl + east * cl
  const z = (n * (1 - e2) + h) * s + north * c,
    p = Math.hypot(x, y)
  let phi = Math.atan2(z, p * (1 - e2))
  for (let i = 0; i < 6; i++) {
    const sp = Math.sin(phi)
    phi = Math.atan2(z + (e2 * a * sp) / Math.sqrt(1 - e2 * sp * sp), p)
  }
  return { lat: phi / rad, lon: Math.atan2(y, x) / rad }
}

export function sampleReplay(): RoomReplay {
  const visit = (second: boolean): RoomVisit => {
    const scanId = second ? 'walk-02' : 'walk-01'
    const seen = (thingId: string, label: string, x: number, y: number, z: number): RoomObject => ({
      thingId,
      label,
      position: [x, y, z],
      observationId: scanId + '-' + thingId
    })
    return {
      schema: 'companion.room-visit/1',
      worldId: 'example-quay',
      areaId: 'studio',
      room: 'Harbour studio',
      axes: 'east-up-south',
      frame: 'studio-v1',
      simulated: true,
      revision: '1',
      scanId,
      sessionId: 'session-' + scanId,
      capturedAt: second ? '2026-06-09T16:15:00.000Z' : '2026-06-02T10:30:00.000Z',
      origin: { lat: 37.80781, lon: -122.40532, accuracyM: 8 },
      objects: [
        seen('seat-a', 'Blue chair', second ? 1.5 : -1.5, 0.48, second ? -1.1 : 0.9),
        seen('seat-b', 'Oak chair', -1.45, 0.48, -1.3),
        seen('worktop', 'Writing desk', -2.4, 0.78, -0.25),
        seen('fern', 'Fern', 1.2, 0.63, 1.33),
        second ? seen('box', 'Record box', 0.1, 0.33, 0.05) : seen('lamp', 'Floor lamp', 2.35, 1.05, 0.32)
      ]
    }
  }
  return { schema: 'companion.room-replay/1', earlier: visit(false), later: visit(true) }
}
const when = (visit: RoomVisit) => visit.capturedAt.slice(0, 10)
export function describeChange(pair: RoomReplay, item: RoomChange): string {
  const label = item.label
  if (item.status === 'earlier-only')
    return label + ' was seen on ' + when(pair.earlier) + ' only. The later scan cannot tell us if it left.'
  if (item.status === 'later-only')
    return label + ' was seen on ' + when(pair.later) + ' only. We cannot tell when it arrived.'
  if (item.status === 'stable') return label + ' was in about the same spot in both visits, within 15 cm.'
  const p = item.earlier!.position,
    q = item.later!.position
  const delta = [q[0] - p[0], q[1] - p[1], q[2] - p[2]]
  const positive = pair.earlier.origin ? ['east', 'up', 'south'] : ['along +X', 'up', 'along +Z']
  const negative = pair.earlier.origin ? ['west', 'down', 'north'] : ['along −X', 'down', 'along −Z']
  const direction = delta
    .map((v, i) => (Math.abs(v) < 0.05 ? '' : Math.abs(v).toFixed(2) + ' m ' + (v > 0 ? positive[i] : negative[i])))
    .filter(Boolean)
    .join(', ')
  return label + ' was ' + item.distanceM!.toFixed(2) + ' m from its earlier position (' + direction + ').'
}
// Deterministic answers stay local. Never send a room file to a public improvisation endpoint.
export function answerQuestion(pair: RoomReplay, question: string, focusId?: string): string {
  const changes = compareVisits(pair)
  const q = question.toLowerCase().trim()
  if (/\b(who|why|stolen|stole|bought|cost|owns?)\b/.test(q))
    return 'The visits show positions. They cannot tell me who moved something, why, or who owns it.'
  if (/\b(when|dates?|times?)\b/.test(q))
    return (
      'The scans are from ' +
      when(pair.earlier) +
      ' and ' +
      when(pair.later) +
      '. The exact time of a change between them is unknown.'
    )
  const matches = changes.filter((item) =>
    [item.label, item.earlier?.label].some((label) => label && q.includes(label.toLowerCase()))
  )
  const tokens = new Set(
    q
      .split(/[^\p{L}\p{N}]+/u)
      .filter(
        (w) =>
          w.length > 2 &&
          ![
            'the',
            'was',
            'and',
            'see',
            'room',
            'any',
            'did',
            'show',
            'last',
            'where',
            'what',
            'changed',
            'moved',
            'this',
            'that',
            'which',
            'from',
            'both',
            'earlier',
            'later',
            'only',
            'there',
            'new',
            'missing',
            'not',
            'first',
            'second',
            'has',
            'how',
            'far',
            'about',
            'visit',
            'visits',
            'today',
            'compare',
            'were',
            'same',
            'objects',
            'items'
          ].includes(w)
      )
  )
  const partial = changes.filter((item) =>
    item.label
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .some((w) => tokens.has(w))
  )
  const options = matches.length ? matches : partial
  if (options.length > 1) return 'I see more than one match. Select a marker to identify the exact object.'
  const selected =
    options[0] ??
    (focusId && /\b(it|this|that|selected|focus)\b/.test(q) ? changes.find((i) => i.thingId === focusId) : undefined)
  if (selected) return describeChange(pair, selected)
  if (/\b(missing|gone|disappeared|absent|unseen|new|only|added)\b/.test(q)) {
    const rows = changes.filter(
      (c) => c.status === (/\b(new|added|later|second)\b/.test(q) ? 'later-only' : 'earlier-only')
    )
    return rows.length
      ? rows
          .slice(0, 3)
          .map((c) => describeChange(pair, c))
          .join(' ')
      : 'I found no matching single-visit observations.'
  }
  if (!/\b(moved|changed|compare|different|changes|summary|overview|difference|differences)\b/.test(q))
    return 'I can compare recorded positions. Select an object or ask what moved, what was missing, or when the scans were taken.'
  const moved = changes.filter((i) => i.status === 'moved')
  const partialCount = changes.filter((i) => i.status.endsWith('-only')).length
  return (
    (moved.length
      ? moved
          .slice(0, 3)
          .map((c) => describeChange(pair, c))
          .join(' ') + (moved.length > 3 ? ' Plus ' + (moved.length - 3) + ' other changes.' : '')
      : 'I found no linked positions differing by 15 cm or more.') +
    (partialCount
      ? ' ' + partialCount + ' ' + (partialCount === 1 ? 'object was' : 'objects were') + ' recorded in just one visit.'
      : '')
  )
}
