// Run after prepare.mjs against the public Andorra fixture.
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import vm from 'node:vm';

const root = new URL('../App/App/ci-drive/', import.meta.url);
const map = readFileSync(new URL('81d037348235a4d69cf9d1e6d2b41a97b953c5af107a38885e8d4913d233add2.cimap',root));
const context = vm.createContext({}, { codeGeneration: { strings: false, wasm: false } });
vm.runInContext(readFileSync(new URL('engine.js',root),'utf8'),context);
const api = context.DriveEngine;
const region = JSON.parse(api.load(gunzipSync(map.subarray(12,12+map.readUInt32LE(8))).toString()));
assert.equal(region.tiles.length,5331);
const to = '42.5098, 1.5381';
const from = '42.5069391, 1.5212467';
assert.throws(() => api.preview(from, '0, 0'));
assert.throws(() => api.preview('Unknown place in this region',to));
const choices = JSON.parse(api.preview('Andorra la Vella',to));
assert.equal(choices.state,'origin');
assert.equal(choices.choices.filter(p=>p.name==='Andorra la Vella').length,2);
const plan = JSON.parse(api.preview(from,to));
assert.deepEqual([plan.points.length,plan.meters,plan.seconds],[178,1891,247]);
function track(at,lat,lon,clips) {
  const state = JSON.parse(api.fix(lat,lon,0,at));
  assert.deepEqual(state.clips,clips);
  for (const clip of clips) assert(existsSync(new URL(clip+'.pcm',root)));
  return state;
}
track(1,42.5069391,1.5212467,['in-75','right']);
track(2,42.5069391,1.5212467,[]);
track(7,42.5074768,1.5217218,['right']);
track(18,42.5063102,1.5215957,['exit-3']);
const detour = track(26,42.5045,1.5256,['reroute','in-100','left']);
assert.deepEqual([detour.meters,detour.points.length,detour.seconds],[1382,107,218]);
track(35,42.5049675,1.5266329,['left']);
assert.equal(track(90,42.5098025,1.5379124,['arrive']).state,'arrived');
api.preview(from,to);
assert.equal(track(100,0,0,['lost']).state,'off-route');
assert.equal(track(104,42.5045,1.5256,[]).state,'off-route');
assert.equal(track(108,42.5045,1.5256,['reroute','in-100','left']).state,'guiding');
console.log('Andorra drive, local search, deduplication, reroute, arrival and recovery passed.');
