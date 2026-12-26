// node mobile/ios/offline/prepare.mjs /path/to/regions [output/ci-drive]
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { mkdirSync, readFileSync, readdirSync, writeFileSync, renameSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import assert from 'node:assert/strict';
import vm from 'node:vm';

const source = fileURLToPath(new URL('../../../src/offline/', import.meta.url));
const folder = process.argv[2];
const dest = resolve(process.argv[3] ?? fileURLToPath(new URL('../App/App/ci-drive', import.meta.url)));
assert(folder && dest.endsWith('/ci-drive'), 'Supply a trusted region directory and a ci-drive target.');
const catalog = JSON.parse(readFileSync(join(folder, 'catalog.json')));
assert(Array.isArray(catalog) && catalog.length && catalog.length <= 200);
const hash = data => createHash('sha256').update(data).digest('hex');
const bundle = await build({
  entryPoints: [fileURLToPath(new URL('./drive.ts', import.meta.url))],
  bundle: true, format: 'iife', globalName: 'DriveEngine', target: 'safari15', write: false,
  supported: { 'import-meta': true },
});
const js = bundle.outputFiles[0].text;
assert(!/\b(fetch|XMLHttpRequest|WebSocket|AudioContext|document|import\.meta)\b/.test(js));
const engine = vm.runInNewContext(js + '\nDriveEngine');
const { gunzipSync } = await import('node:zlib');
mkdirSync(dirname(dest), {recursive:true});
const out = mkdtempSync(dest + '-stage-');
const save = (name, data) => writeFileSync(join(out, name), data);
try {
  save('engine.js', js);
  const index = readFileSync(join(source,'voiceIndex.ts'),'utf8');
  const wav = readFileSync(join(source,'guidance-en.wav'));
  assert(index.includes(hash(wav)) && wav.toString('ascii',8,12) === 'WAVE');
  assert(wav.readUInt16LE(20) === 1 && wav.readUInt16LE(22) === 1 &&
    wav.readUInt32LE(24) === 16000 && wav.readUInt16LE(34) === 16);
  let start = 12;
  while (wav.toString('ascii', start, start+4) !== 'data') {
    const size = wav.readUInt32LE(start+4);
    start += 8 + size + size % 2;
  }
  const samples = wav.subarray(start+8, start+8+wav.readUInt32LE(start+4));
  for (const [,clip,at,length] of index.matchAll(/'([a-z0-9-]+)': \[(\d+), (\d+)\]/g)) {
    const pcm = samples.subarray(2*at, 2*(Number(at)+Number(length)));
    assert(pcm.length === 2*length && pcm.length);
    save(clip + '.pcm', pcm);
  }
  for (const {name, sha256, bytes} of catalog) {
    assert(/^[0-9a-f]{64}$/.test(sha256) && bytes > 12 && bytes <= 256*1024*1024);
    const file = sha256 + '.cimap';
    const data = readFileSync(join(folder, file));
    assert(data.length === bytes && hash(data) === sha256 && data.toString('utf8',0,8) === 'CIMAP01\n');
    const offset = 12 + data.readUInt32LE(8);
    const json = gunzipSync(data.subarray(12,offset),{maxOutputLength:64*1024*1024}).toString('utf8');
    const info = JSON.parse(engine.load(json));
    assert(info.name === name && info.tiles.reduce((n,row) => n + row[3], offset) === bytes);
    save(file, data);
  }
  save('catalog.json', JSON.stringify(catalog));
  save('NOTICE.txt', '© OpenStreetMap contributors · ODbL 1.0 · https://www.openstreetmap.org/copyright\nRoads from OsmAnd profiles. Andorra extract by Geofabrik.\n');
  if (existsSync(dest)) {
    const marker = join(dest, 'README.txt');
    const managed = existsSync(marker) && readFileSync(marker, 'utf8').startsWith('Prepare offline driving maps here');
    assert(managed || (existsSync(join(dest, 'catalog.json')) && existsSync(join(dest, 'engine.js'))),
      'Refusing to replace an unrelated directory');
    assert(resolve(folder) !== dest && readdirSync(dest, { withFileTypes: true }).every(entry =>
      entry.isFile() && /^(README\.txt|catalog\.json|engine\.js|NOTICE\.txt|[0-9a-f]{64}\.cimap|[a-z0-9-]+\.pcm)$/.test(entry.name)),
      'Keep source maps and other files outside the generated directory');
    if (managed) save('README.txt', readFileSync(marker));
    renameSync(dest, out + '-previous');
  }
  try { renameSync(out, dest); }
  catch (e) {
    if (existsSync(out + '-previous')) renameSync(out + '-previous', dest);
    throw e;
  }
  rmSync(out+'-previous', {recursive:true, force:true});
} finally {
  rmSync(out, {recursive:true,force:true});
}
