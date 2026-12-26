// Same-origin companion to the Marketplace viewer. Only an explicit admin POST
// contacts Mapterhorn. A missing tile is always a local 404, even while online.
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { constants } from 'node:fs'
import { mkdir, readFile, readdir, rename, rm, statfs, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const MiB = 1024 * 1024
const MAX_PACK = 32 * MiB
const MAX_TOTAL = 512 * MiB
const MAX_PACKS = 24
const MAX_TILES = 256
const PREFIX = '/offline-maps/'
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
const hash = value => createHash('sha256').update(value).digest()

class MapError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function region(input, maxLevel = 13) {
  if (!input || typeof input !== 'object' || Object.keys(input).length !== 3 ||
      !Number.isFinite(input.lat) || !Number.isFinite(input.lon) ||
      ![2, 5, 10].includes(input.radiusKm)) {
    throw new MapError(400, 'Send only numeric lat, lon and radiusKm (2, 5 or 10).')
  }
  const { lat, lon, radiusKm } = input
  const rad = Math.PI / 180
  const arc = radiusKm / 6371.0088
  const dy = arc / rad
  if (Math.abs(lat) + dy >= 85.0511287798066) {
    throw new MapError(400, 'This area crosses the Web Mercator latitude limit.')
  }
  const dx = Math.asin(Math.sin(arc) / Math.cos(lat * rad)) / rad
  if (Math.abs(lon) + dx >= 180) {
    throw new MapError(400, 'This area crosses the international date line.')
  }
  const levels = []
  let tiles = 0
  for (let z = 0; z <= maxLevel; z++) {
    const n = 2 ** z
    const x = degrees => Math.floor((degrees + 180) / 360 * n)
    const y = degrees => Math.floor((1 - Math.asinh(Math.tan(degrees * rad)) / Math.PI) / 2 * n)
    const xMin = x(lon - dx), xMax = x(lon + dx)
    const yMin = y(lat + dy), yMax = y(lat - dy)
    levels.push({ z, xMin, xMax, yMin, yMax })
    tiles += (xMax - xMin + 1) * (yMax - yMin + 1)
  }
  if (tiles > MAX_TILES) throw new MapError(413, 'Area exceeds 256 tiles. Choose a smaller radius.')
  return { lat, lon, radiusKm, levels, tiles }
}

async function requestRegion(req, parse = region) {
  const invalid = () => new MapError(400, 'Expected a JSON map area.')
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') throw invalid()
  let size = 0
  const parts = []
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > 1024) throw new MapError(413, 'Request is too large.')
    parts.push(chunk)
  }
  let body
  try { body = JSON.parse(Buffer.concat(parts).toString()) } catch { throw invalid() }
  return parse(body)
}

// The public imagery endpoint serves simple 512px lossy or lossless WebP.
// Check the container, chunk bounds, frame signature and dimensions before saving.
function validTile(b) {
  if (b.length < 30 || b.toString('latin1', 0, 4) !== 'RIFF' ||
      b.readUInt32LE(4) + 8 !== b.length || b.toString('latin1', 8, 12) !== 'WEBP') return false
  const size = b.readUInt32LE(16)
  if (20 + size + (size % 2) !== b.length) return false
  switch (b.toString('latin1', 12, 16)) {
    case 'VP8 ':
      return !(b[20] & 1) && b.readUIntBE(23, 3) === 0x9d012a &&
        b.readUInt16LE(26) === 512 && b.readUInt16LE(28) === 512
    case 'VP8L': {
      const dimensions = b.readUInt32LE(21)
      return b[20] === 0x2f && (dimensions & 0x3fff) === 511 &&
        ((dimensions >> 14) & 0x3fff) === 511 && dimensions >>> 29 === 0
    }
    default: return false
  }
}

export async function downloadTile(z, x, y, signal, request = fetch) {
  const url = `https://tiles.mapterhorn.com/imagery/${z}/${x}/${y}.webp`
  const response = await request(url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
    redirect: 'error',
    headers: { Accept: 'image/webp', 'User-Agent': 'CompanionAtlasOffline/1.0 (+https://atlas.ci.computer/)' },
  })
  // The imagery pyramid is sparse at high zoom, especially at high
  // latitudes. An absent tile may reduce resolution. Never downgrade on
  // corrupt data, an authentication failure or a transient upstream error.
  if (response.status === 404 && z > 10) {
    await response.body?.cancel()
    return null
  }
  const invalid = () => new MapError(502, 'The imagery provider did not return a valid map tile.')
  if (response.status !== 200 || response.headers.get('content-type')?.split(';')[0] !== 'image/webp' ||
      Number(response.headers.get('content-length')) > MiB || !response.body) {
    await response.body?.cancel()
    throw invalid()
  }
  const parts = []
  let bytes = 0
  for await (const part of response.body) {
    bytes += part.length
    if (bytes > MiB) throw invalid()
    parts.push(part)
  }
  const tile = Buffer.concat(parts)
  if (!validTile(tile)) throw invalid()
  return tile
}

const tileName = (z, x, y) => `${z}-${x}-${y}.webp`

async function savePack(dir, area, packs, request, res) {
  const id = randomUUID()
  const temp = join(dir, '.partial-' + id)
  const used = [...packs.values()].reduce((sum, pack) => sum + pack.bytes, 0)
  const disk = await statfs(dir)
  const budget = Math.min(MAX_PACK, MAX_TOTAL - used, disk.bavail * disk.bsize - 8 * MiB)
  const full = () => new MapError(507, 'Map storage limit reached. Remove a saved area or free disk space.')
  if (budget <= 0 || packs.size >= MAX_PACKS) throw full()
  const queue = []
  for (const { z, xMin, xMax, yMin, yMax } of area.levels) {
    for (let x = xMin; x <= xMax; x++) {
      for (let y = yMin; y <= yMax; y++) queue.push([z, x, y])
    }
  }
  let bytes = 0
  let maxLevel = area.levels.length - 1
  const written = []
  const controller = new AbortController()
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(225_000)])
  const cancel = () => controller.abort()
  if (res.destroyed) cancel()
  res.once('close', cancel)
  async function worker() {
    while (queue.length) {
      signal.throwIfAborted()
      const [z, x, y] = queue.pop()
      if (z > maxLevel) continue
      let tile
      try {
        tile = await downloadTile(z, x, y, signal, request)
      } catch (error) {
        if (error instanceof MapError) throw error
        throw new MapError(502, 'Map download interrupted. Try again in a moment.')
      }
      if (!tile) {
        maxLevel = Math.min(maxLevel, z - 1)
        continue
      }
      if (z > maxLevel) continue
      bytes += tile.length
      if (bytes > budget) {
        if (budget < MAX_PACK) throw full()
        throw new MapError(413, 'Area exceeds 32 MiB. Choose a smaller radius.')
      }
      const file = join(temp, tileName(z, x, y))
      await writeFile(file, tile, { flag: 'wx', signal })
      written.push({ z, file, size: tile.length })
    }
  }

  await mkdir(temp, { mode: 0o700 })
  try {
    const workers = Array.from({ length: 4 }, worker)
    try { await Promise.all(workers) } catch (error) {
      controller.abort()
      await Promise.allSettled(workers)
      throw error
    }
    signal.throwIfAborted()
    for (const { z, file, size } of written) {
      if (z <= maxLevel) continue
      await rm(file)
      bytes -= size
    }
    const { lat, lon, radiusKm } = area
    const pack = { id, ...region({ lat, lon, radiusKm }, maxLevel), bytes, createdAt: new Date().toISOString() }
    await writeFile(join(temp, 'pack.json'), JSON.stringify(pack), { signal })
    await rename(temp, join(dir, id))
    packs.set(id, pack)
    return pack
  } catch (error) {
    await rm(temp, { recursive: true, force: true })
    if (signal.reason?.name === 'TimeoutError') throw new MapError(504, 'Map download timed out.')
    throw error
  } finally {
    res.off('close', cancel)
  }
}

async function loadPacks(dir, enabled) {
  const packs = new Map()
  if (enabled) await mkdir(dir, { recursive: true, mode: 0o700 })
  const entries = await readdir(dir, { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT' && !enabled) return []
    throw error
  })
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const id = entry.name
    if (enabled && id.startsWith('.partial-') && UUID.test(id.slice(9))) {
      await rm(join(dir, id), { recursive: true, force: true })
    }
    if (!UUID.test(id)) continue
    const { lat, lon, radiusKm, createdAt, bytes, levels } = JSON.parse(await readFile(join(dir, id, 'pack.json'), 'utf8'))
    if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > MAX_PACK ||
        typeof createdAt !== 'string' || new Date(createdAt).toISOString() !== createdAt) {
      throw new Error('Invalid map manifest')
    }
    const maxLevel = Array.isArray(levels) ? levels.length - 1 : 13
    if (maxLevel < 10 || maxLevel > 13) throw new Error('Invalid map zoom range')
    packs.set(id, { id, ...region({ lat, lon, radiusKm }, maxLevel), bytes, createdAt })
  }
  return packs
}

export async function createMapServer({
  dir = process.env.ATLAS_MAPS_DIR || '/data/maps',
  key = process.env.ATLAS_MAP_ADMIN || '',
  request = fetch,
  env = process.env,
} = {}) {
  const local = /^(true|yes|1|on|enabled)$/i.test(env.CI_LOCAL_ONLY?.trim() ?? '')
  async function fromHub(input) {
    if (!local || !/^http:\/\/ci-(?:os-)?hub:(5002|3000)$/.test(env.HUB_URL) ||
        !env.HUB_APP_KEY?.trim() || env.CI_APP_URN !== 'ci-atlas:ci-marketplace') throw new MapError(503, 'Local maps unavailable.')
    const answer = await request(env.HUB_URL + '/api/geocode/apps/' + encodeURIComponent(env.CI_APP_URN) + '/local', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(9000),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + env.HUB_APP_KEY },
      body: JSON.stringify(input),
    })
    if (!answer.ok) throw new MapError(answer.status === 404 ? 404 : 503, 'Local map unavailable.')
    return answer
  }
  const enabled = !local && /^[A-Za-z0-9_-]{16,128}$/.test(key)
  const expected = hash('Bearer ' + key)
  const packs = await loadPacks(dir, enabled)
  let busy = false
  return createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    const json = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(body))
    }
    const missing = () => new MapError(404, 'Map area or tile not found.')
    try {
      if (!req.url.startsWith(PREFIX)) throw missing()
      const path = req.url.slice(PREFIX.length)
      if (local && path === 'navigation' && req.method === 'POST') {
        if (req.headers['x-ci-navigation'] !== '1' ||
            (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')) throw missing()
        const input = await requestRegion(req, value => value)
        if (!['api', 'route', 'tile', 'coverage'].includes(input?.op)) throw missing()
        const reply = await fromHub(input)
        if (input.op !== 'tile') return json(200, await reply.json())
        const type = reply.headers.get('content-type')?.split(';')[0]
        if (!['image/png', 'image/jpeg', 'image/webp'].includes(type)) throw missing()
        res.writeHead(200, { 'Content-Type': type })
        return res.end(Buffer.from(await reply.arrayBuffer()))
      }
      if (local && path === 'places' && req.method === 'POST') {
        if (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') throw missing()
        const input = await requestRegion(req, value => value)
        if (!['api', 'reverse'].includes(input?.op)) throw missing()
        const reply = await fromHub(input)
        return json(200, await reply.json())
      }
      if (req.method === 'GET') {
        if (local && path === 'coverage') {
          const reply = await fromHub({ op: 'coverage' })
          return json(200, { maxZoom: (await reply.json()).maxZoom })
        }
        const localTile = local && /^tiles\/(\d{1,2})\/(\d{1,7})\/(\d{1,7})$/.exec(path)
        if (localTile) {
          const [, z, x, y] = localTile
          const reply = await fromHub({ op: 'tile', z: +z, x: +x, y: +y })
          const type = reply.headers.get('content-type')?.split(';')[0]
          if (!['image/png', 'image/jpeg', 'image/webp'].includes(type)) throw missing()
          const image = Buffer.from(await reply.arrayBuffer())
          res.writeHead(200, { 'Content-Type': type })
          return res.end(image)
        }
        if (!path) return json(200, { enabled, busy, packs: [...packs.values()].sort((a, b) =>
          b.createdAt.localeCompare(a.createdAt)) })
        const match = /^([^/]+)\/(\d{1,2})\/(\d{1,4})\/(\d{1,4})\.webp$/.exec(path)
        if (!match) throw missing()
        const [, id, z, x, y] = match
        const level = packs.get(id)?.levels[Number(z)]
        if (!level || x < level.xMin || x > level.xMax || y < level.yMin || y > level.yMax) throw missing()
        const tile = await readFile(join(dir, id, tileName(+z, +x, +y)), {
          flag: constants.O_RDONLY | constants.O_NOFOLLOW,
        })
        res.writeHead(200, { 'Content-Type': 'image/webp', 'Content-Length': tile.length })
        return res.end(tile)
      }
      if (req.method !== 'POST' && req.method !== 'DELETE') throw new MapError(405, 'Method not allowed.')
      if (!enabled) throw new MapError(403, 'Saving maps is disabled on this server.')
      if (!timingSafeEqual(hash(req.headers.authorization || ''), expected)) {
        throw new MapError(401, 'A valid map administrator key is required.')
      }
      if ((req.method === 'POST' && path) || (req.method === 'DELETE' && !packs.has(path))) throw missing()
      if (busy) throw new MapError(409, 'Another map operation is in progress.')
      busy = true
      try {
        if (req.method === 'POST') {
          return json(201, await savePack(dir, await requestRegion(req), packs, request, res))
        }
        const tombstone = join(dir, '.partial-' + path)
        await rename(join(dir, path), tombstone)
        packs.delete(path)
        await rm(tombstone, { recursive: true, force: true })
        return json(200, { deleted: true })
      } finally {
        busy = false
      }
    } catch (error) {
      req.resume()
      if (res.destroyed) return
      if (error instanceof MapError) return json(error.status, { error: error.message })
      if (error.code === 'ENOENT') return json(404, { error: missing().message })
      if (error.code === 'ENOSPC') return json(507, { error: 'Insufficient disk space.' })
      return json(500, { error: 'Map storage unavailable.' })
    }
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const server = await createMapServer()
    server.listen(8789, '127.0.0.1')
  } catch {
    console.error('Could not open the offline map directory. Check permissions and map manifests.')
    process.exitCode = 1
  }
}
