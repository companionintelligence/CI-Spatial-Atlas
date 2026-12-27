import type { RoomObject } from './shared.js'

// Reviewed points share only a local Y-up frame. This type cannot be
// passed off as a calibrated room replay, a timestamp or a movement finding.
export type LandmarkRow = {
  thingId: string
  label: string
  earlier: RoomObject
  later: RoomObject
  distanceM: number
  status: 'estimate'
}
export type LandmarkPair = { room: string; rows: LandmarkRow[] }

function invalid(): never {
  throw new Error('Choose a reviewed .landmarks.json file with paired points in local metres.')
}
function record(value: unknown, keys: string[]): Record<string, unknown> {
  if (typeof value !== 'object' || !value || Array.isArray(value)) return invalid()
  if (Object.keys(value).some((key) => !keys.includes(key))) return invalid()
  return value as Record<string, unknown>
}
function name(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 96 || /[\p{Cc}\p{Cf}]/u.test(value))
    return invalid()
  return value.trim()
}
function position(value: unknown): RoomObject['position'] {
  if (!Array.isArray(value) || value.length !== 3 ||
    !value.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 100000))
    return invalid()
  return [value[0], value[1], value[2]]
}
export function parseLandmarks(data: unknown): LandmarkPair {
  const { schema, room, points } = record(data, ['schema', 'room', 'points'])
  if (schema !== 'companion.reviewed-landmarks/1' || !Array.isArray(points) || !points.length || points.length > 500)
    return invalid()
  const names = new Set<string>()
  const rows = points.map((item, i): LandmarkRow => {
    const point = record(item, ['label', 'earlier', 'later'])
    const label = name(point.label)
    const key = label.normalize('NFKC').toLowerCase()
    if (names.has(key)) return invalid()
    names.add(key)
    const thingId = 'point-' + i
    function sighting(side: 'earlier' | 'later'): RoomObject {
      return { thingId, label, observationId: thingId + '-' + side, position: position(point[side]) }
    }
    const earlier = sighting('earlier')
    const later = sighting('later')
    const distanceM = Math.hypot(...earlier.position.map((v, axis) => v - later.position[axis]!))
    return { thingId, label, earlier, later, distanceM, status: 'estimate' }
  })
  return { room: name(room), rows }
}
export async function loadLandmarks(file: File): Promise<LandmarkPair> {
  if (file.size > 512 * 1024) return invalid()
  try {
    return parseLandmarks(JSON.parse(await file.text()))
  } catch {
    return invalid()
  }
}
