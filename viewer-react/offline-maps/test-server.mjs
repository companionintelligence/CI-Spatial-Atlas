import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { createMapServer } from './server.mjs'

// A solid black 512 × 512 lossless WebP. The suite never contacts a tile server.
const image = Buffer.from('UklGRiwAAABXRUJQVlA4TCAAAAAv/8F/AAcQEf0PCASS/b1nKKL/Gf/5z3/+85///Of/AA==', 'base64')
const webp = (data = image) => new Response(data, { headers: { 'Content-Type': 'image/webp' } })
const area = { lat: 37.7749, lon: -122.4194, radiusKm: 2 }
const key = randomUUID()
const auth = { Authorization: 'Bearer ' + key }
const post = (payload = area, credentials = auth) => ({
  method: 'POST', headers: { ...credentials, 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
})

async function directory(t) {
  const dir = await mkdtemp(join(tmpdir(), 'atlas-offline-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

async function serve(t, dir, options = {}) {
  const server = await createMapServer({ dir, key, request: async () => webp(), ...options })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const close = () => new Promise(resolve => server.close(resolve))
  t.after(close)
  const url = `http://127.0.0.1:${server.address().port}/offline-maps/`
  const read = (path = '', init) => fetch(url + path, init)
  const send = async (status, path = '', init) => {
    const response = await read(path, init)
    const result = await response.json()
    assert.equal(response.status, status, JSON.stringify(result))
    assert.ok(!JSON.stringify(result).includes(key))
    if (status >= 400) assert.equal(typeof result.error, 'string')
    return result
  }
  return { close, read, send }
}

test('save, restart without network or admin access, serve local XYZ, then delete', async t => {
  const dir = await directory(t)
  const calls = new Set()
  const api = await serve(t, dir, { request: async (url, options) => {
    assert.match(url, /^https:\/\/tiles\.mapterhorn\.com\/imagery\/\d+\/\d+\/\d+\.webp$/)
    assert.match(options.headers['User-Agent'], /CompanionAtlas/)
    assert.ok(!JSON.stringify(options.headers).includes(key))
    assert.equal(options.redirect, 'error')
    calls.add(url)
    return webp()
  } })
  assert.deepEqual(await api.send(200), { enabled: true, busy: false, packs: [] })
  const pack = await api.send(201, '', post())
  assert.match(pack.id, /^[a-f0-9-]{36}$/)
  assert.equal(new Date(pack.createdAt).toISOString(), pack.createdAt)
  assert.equal(pack.tiles, calls.size)
  assert.equal(pack.bytes, pack.tiles * image.length)
  assert.equal(pack.levels.length, 14)
  assert.deepEqual(pack.levels[0], { z: 0, xMin: 0, xMax: 0, yMin: 0, yMax: 0 })
  assert.deepEqual(pack.levels[13], { z: 13, xMin: 1309, xMax: 1310, yMin: 3165, yMax: 3166 })
  assert.ok(calls.has('https://tiles.mapterhorn.com/imagery/13/1310/3166.webp'))
  assert.deepEqual(await readdir(dir), [pack.id])
  await api.close()

  let requests = 0
  const offline = await serve(t, dir, { key: '', request: async () => { requests++; throw new Error() } })
  assert.deepEqual(await offline.send(200), { enabled: false, busy: false, packs: [pack] })
  const tilePath = pack.id + '/13/1310/3166.webp'
  const tile = await offline.read(tilePath)
  assert.equal(tile.headers.get('content-type'), 'image/webp')
  assert.deepEqual(Buffer.from(await tile.arrayBuffer()), image)
  await offline.send(404, pack.id + '/14/0/0.webp')
  await offline.send(404, pack.id + '/13/0/0.webp')
  await offline.send(404, pack.id + '/0/0/0.webp?url=https://example.org')
  await offline.send(404, pack.id + '/pack.json')
  await offline.send(404, '%2f../0/0/0.webp')
  await offline.send(403, '', post())
  await offline.send(403, pack.id, { method: 'DELETE', headers: auth })
  assert.equal(requests, 0)
  await offline.close()

  const writable = await serve(t, dir)
  await writable.send(401, pack.id, { method: 'DELETE' })
  await writable.send(404, 'not-a-pack', { method: 'DELETE', headers: auth })
  await writable.send(200, pack.id, { method: 'DELETE', headers: auth })
  await writable.send(404, tilePath)
  assert.deepEqual((await writable.send(200)).packs, [])
  assert.deepEqual(await readdir(dir), [])
})

test('missing, short, invalid and oversize admin keys disable writes', async t => {
  for (const bad of ['', 'x'.repeat(15), 'bad key with blanks', 'x'.repeat(129)]) {
    const { send } = await serve(t, await directory(t), { key: bad })
    assert.equal((await send(200)).enabled, false)
    await send(403, '', post())
  }
})

test('reject invalid actors, geometry, oversized requests and arbitrary sources before fetching', async t => {
  const dir = await directory(t)
  let calls = 0
  const { send } = await serve(t, dir, { request: async () => { calls++; return webp() } })
  await send(401, '', post(area, {}))
  await send(401, '', post(area, { Authorization: 'Bearer ' + randomUUID() }))
  await send(405, '', { method: 'PUT' })
  await send(400, '', { ...post(), body: '{' })
  await send(400, '', { ...post(), headers: auth })
  for (const payload of [null, {}, { ...area, radiusKm: '2' }, { ...area, radiusKm: -1 },
    { ...area, lat: 85.05 }, { ...area, lat: -91 }, { ...area, lon: 179.999 },
    { ...area, lon: -190 }, { ...area, lon: null }, { ...area, url: 'https://example.org' }]) {
    await send(400, '', post(payload))
  }
  await send(413, '', post('x'.repeat(2000)))
  await send(413, '', post({ ...area, lat: 84, radiusKm: 10 }))
  assert.equal(calls, 0)
  assert.deepEqual(await readdir(dir), [])
})

test('reject concurrent writes and make only completed requests visible', async t => {
  const dir = await directory(t)
  const gate = Promise.withResolvers()
  const started = Promise.withResolvers()
  let active = 0, peak = 0
  const { send } = await serve(t, dir, { request: async () => {
    peak = Math.max(peak, ++active)
    started.resolve()
    await gate.promise
    active--
    return webp()
  } })
  const saving = send(201, '', post({ ...area, radiusKm: 5 }))
  await started.promise
  try {
    assert.deepEqual(await send(200), { enabled: true, busy: true, packs: [] })
    await send(409, '', post())
  } finally { gate.resolve() }
  const saved = await saving
  assert.equal(peak, 4)
  assert.deepEqual(await send(200), { enabled: true, busy: false, packs: [saved] })
})

test('reject invalid imagery and cancel sibling requests before cleaning up', async t => {
  const dir = await directory(t)
  const dimensions = Buffer.from(image)
  dimensions[21] = 0
  const invalid = [
    () => new Response('not available', { status: 429 }),
    () => new Response(image, { headers: { 'Content-Type': 'text/html' } }),
    () => webp(image.subarray(0, -1)),
    () => webp(dimensions),
    () => webp(Buffer.alloc(1024 * 1024 + 1)),
    () => { throw new Error('private failure details') },
  ]
  let run, requests = 0, cancelled = 0
  const { send } = await serve(t, dir, { request: async (_, { signal }) => {
    if (++requests === 1) return run()
    try { await delay(500, undefined, { signal }) } catch (error) { cancelled++; throw error }
    return webp()
  } })
  for (run of invalid) {
    requests = 0
    const result = await send(502, '', post())
    assert.ok(!result.error.includes('private failure details'))
    assert.deepEqual(await readdir(dir), [])
    assert.deepEqual(await send(200), { enabled: true, busy: false, packs: [] })
  }
  assert.equal(cancelled, invalid.length * 3)
})

test('recover interrupted operations and enforce the server-wide quota across restarts', async t => {
  const dir = await directory(t)
  await mkdir(join(dir, '.partial-' + randomUUID()))
  await mkdir(join(dir, '.partial-unrelated'))
  for (let i = 0; i < 16; i++) {
    const id = randomUUID()
    await mkdir(join(dir, id))
    await writeFile(join(dir, id, 'pack.json'), JSON.stringify({
      ...area, id, bytes: 32 * 1024 * 1024, createdAt: new Date().toISOString(),
    }))
  }
  const { send } = await serve(t, dir)
  await send(507, '', post())
  assert.equal((await send(200)).packs.length, 16)
  const files = await readdir(dir)
  assert.ok(files.includes('.partial-unrelated'))
  assert.equal(files.length, 17)
})

test('total streamed bytes are bounded per pack even without Content-Length', async t => {
  const dir = await directory(t)
  const padded = Buffer.alloc(1024 * 1024)
  image.copy(padded)
  padded.writeUInt32LE(padded.length - 8, 4)
  padded.writeUInt32LE(padded.length - 20, 16)
  const { send } = await serve(t, dir, { request: async () => webp(padded) })
  const result = await send(413, '', post({ ...area, radiusKm: 10 }))
  assert.match(result.error, /32 MiB/)
  assert.deepEqual(await readdir(dir), [])
})

test('client disconnect aborts active downloads and never publishes a partial pack', async t => {
  const dir = await directory(t)
  const started = Promise.withResolvers()
  let cancelled = 0
  const { read, send } = await serve(t, dir, { request: async (_, { signal }) => {
    started.resolve()
    try { await delay(1500, undefined, { signal }) } catch (error) { cancelled++; throw error }
    return webp()
  } })
  const controller = new AbortController()
  const saving = read('', { ...post(), signal: controller.signal })
  await started.promise
  controller.abort()
  await assert.rejects(saving, { name: 'AbortError' })
  for (let i = 0; i < 50 && (await send(200)).busy; i++) await delay(20)
  assert.equal(cancelled, 4)
  assert.deepEqual(await send(200), { enabled: true, busy: false, packs: [] })
  assert.deepEqual(await readdir(dir), [])
})

test('sparse imagery publishes the highest complete zoom, including after restart', async t => {
  const dir = await directory(t)
  const api = await serve(t, dir, { request: async url =>
    url.endsWith('/13/1309/3165.webp') ? new Response(null, { status: 404 }) : webp() })
  const pack = await api.send(201, '', post())
  assert.equal(pack.levels.at(-1).z, 12)
  assert.equal(pack.bytes, pack.tiles * image.length)
  const files = await readdir(join(dir, pack.id))
  assert.equal(files.length, pack.tiles + 1)
  assert.equal(files.some(f => f.startsWith('13-')), false)
  await api.close()
  const restarted = await serve(t, dir)
  assert.deepEqual((await restarted.send(200)).packs, [pack])
})

test('local-only uses the app key only against the local Hub and disables public imagery downloads', async t => {
  const calls = []
  const env = { CI_LOCAL_ONLY: 'on', HUB_URL: 'http://ci-hub:5002', HUB_APP_KEY: key, CI_APP_URN: 'ci-atlas:ci-marketplace' }
  const api = await serve(t, await directory(t), { env, request: async (url, options) => {
    assert.equal(url, 'http://ci-hub:5002/api/geocode/apps/ci-atlas%3Aci-marketplace/local')
    assert.equal(options.headers.Authorization, 'Bearer ' + key)
    assert.equal(options.redirect, 'error')
    const body = JSON.parse(options.body)
    calls.push(body)
    if (body.op === 'coverage') return Response.json({ maxZoom: 12 })
    return body.op === 'tile' ? webp() : Response.json({ type: 'FeatureCollection', features: [] })
  } })
  assert.equal((await api.send(200)).enabled, false)
  const post = body => ({ method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  await api.send(403, '', post(area))
  assert.deepEqual(await api.send(200, 'coverage'), { maxZoom: 12 })
  await api.send(200, 'places', post({ op: 'api', q: 'Synthetic address' }))
  assert.equal((await api.read('tiles/2/1/3')).headers.get('content-type'), 'image/webp')
  const route = { op: 'route', lat: 1, lon: 2, endLat: 1, endLon: 3 }
  await api.send(404, 'places', post(route))
  await api.send(404, 'navigation', post(route))
  const nav = post(route)
  nav.headers['x-ci-navigation'] = '1'
  nav.headers['sec-fetch-site'] = 'cross-site'
  await api.send(404, 'navigation', nav)
  nav.headers['sec-fetch-site'] = 'same-origin'
  await api.send(200, 'navigation', nav)
  env.HUB_URL = 'https://photon.komoot.io'
  await api.send(503, 'places', post({ op: 'reverse', lat: 1, lon: 2 }))
  assert.deepEqual(calls, [{ op: 'coverage' }, { op: 'api', q: 'Synthetic address' }, { op: 'tile', z: 2, x: 1, y: 3 }, route])
})
