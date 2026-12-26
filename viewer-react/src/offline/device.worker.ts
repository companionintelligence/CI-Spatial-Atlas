import { ensure, lookup, unpack } from './devicePack';
import { network } from './deviceGraph';
import type { Profile } from './itinerary';

// Worker owns the selected immutable snapshot. Never read network or storage here.
let pack: Awaited<ReturnType<typeof unpack>> | undefined;
let active: Profile | undefined;
let plan: ReturnType<typeof network> | undefined;

self.onmessage = async ({ data: { id, body } }) => {
  try {
    let result: unknown = null;
    if (body.op === 'load') {
      pack = await unpack(body.blob, body.sha256);
      active = undefined;
      plan = undefined;
      result = { name: pack.data.name, version: body.sha256 };
    } else {
      ensure(pack);
      if (body.op === 'coverage') result = { maxZoom: pack.maxZoom };
      if (body.op === 'api') result = lookup(pack.data, body.q);
      if (body.op === 'tile') result = pack.tile(body.z, body.x, body.y);
      if (body.op === 'route') {
        const { profile, lon, lat, endLon, endLat } = body;
        ensure(profile === 'pedestrian' || profile === 'car');
        if (!plan || active !== profile) {
          plan = network(pack.data.roads, pack.data.bounds, profile);
          active = profile;
        }
        result = plan([lon, lat], [endLon, endLat]);
      }
    }
    self.postMessage({ id, result, status: result ? 200 : 404 });
  } catch {
    self.postMessage({ id, status: 503 });
  }
};
