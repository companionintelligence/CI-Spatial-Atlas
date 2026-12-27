import { describe, it, expect } from 'vitest';
import { spatialPhotoLink } from '../src/memory/spatialPhoto.js';

const event = 'bbad742d-c75a-4755-820b-6b0935ea50d3';
const source = { id: 'mem:' + btoa('event:' + event), sourceKind: 'ci-memory', itemType: 'photo' };
const memory = 'https://studio.lab.ts.net:18442';
describe('Photo Time Machine from a located Memory', () => {
  it('keeps the private Portal and Memory ports distinct across sign-in', () => {
    const issuer = 'https://studio.lab.ts.net:18443';
    const target = new URL(spatialPhotoLink(source, memory + '/api/graphql', issuer)!);
    expect(target.origin).toBe(issuer);
    expect(target.pathname).toBe('/spatial-photo');
    expect(target.search).toBe('');
    expect(Object.fromEntries(new URLSearchParams(target.hash.slice(1)))).toEqual({ memory, event });
    for (const extra of ['/private', '?next=x', '#account']) {
      expect(spatialPhotoLink(source, memory, issuer + extra)).toBeUndefined();
    }
    expect(spatialPhotoLink(source, memory, 'http://studio.lab.ts.net:18443')).toBeUndefined();
  });

  it('retains the paired port and never forwards the query, title, media or credential', () => {
    for (const itemType of ['photo', 'video']) {
      const target = new URL(spatialPhotoLink({ ...source, itemType }, memory + '/api/graphql?token=secret')!);
      expect(target.origin + target.pathname).toBe('https://hub.ci.computer/spatial-photo');
      expect(target.search).toBe('');
      expect([...new URLSearchParams(target.hash.slice(1))]).toEqual([['memory',memory],['event',event]]);
    }
  });
  it('skips unconnected, non-media, untrusted and non-event sources', () => {
    for (const url of [undefined,'/memory','http://untrusted.test','https://user@host.test','https://host.test/other']) {
      expect(spatialPhotoLink(source,url)).toBeUndefined();
    }
    for (const change of [{sourceKind:'kml'},{id:'mem:bad'},{itemType:'marker'},{id:'mem:'+btoa('place:'+event)}]) {
      expect(spatialPhotoLink({...source,...change}, memory)).toBeUndefined();
    }
    expect(spatialPhotoLink(source, memory, 'https://x.example/foo')).toBeUndefined();
  });
});
