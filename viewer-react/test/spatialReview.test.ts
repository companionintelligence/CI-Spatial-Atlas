import { describe, expect, it, vi } from 'vitest';
import { openReview, parseVisitPair, readPair, readVisitFile, verifyComparison, type Comparison, type Visit } from '../src/spatial/review.js';
import { visitTiming } from '../src/spatial/reviewTime.js';
import { reviewGeometry, reviewPoints } from '../src/spatial/reviewPoints.js';
import { listenForReview, sharedPair, sourceOrigin } from '../src/spatial/handoff.js';

const pair = { before: 'a'.repeat(32), after: 'b'.repeat(32) };
function visit(earlier: boolean): Visit {
  return {
    placeId: '1'.repeat(32), placeName: 'Workshop', roomId: '2'.repeat(32), roomName: 'Storage',
    visitId: earlier ? pair.before : pair.after, revision: 2,
    observedAt: earlier ? '2026-12-21T10:00:00Z' : '2026-12-25T10:00:00Z',
    frameId: '3'.repeat(32), aligned: true,
    objects: [{ objectId: '4'.repeat(32), label: 'Drill', confirmed: true,
      positionM: [earlier ? 0 : 2, 1, 2], accuracyM: 0.1, evidenceId: '6'.repeat(32), earth: null }],
  };
}
function sample(): Comparison {
  return {
    before: visit(true), after: visit(false),
    changes: [{ objectId: '4'.repeat(32), label: 'Drill', distanceM: 2, status: 'moved' }],
  };
}

describe('review from Memory', () => {
  it('only reads a private Place from this session with explicit selection, and clears authority on account change', async () => {
    const place = '12345678-1234-4123-8123-123456789012';
    const calls: string[] = [];
    let current = true;
    let revoked = false;
    let change = false;
    let unexpected = false;
    const object = { label:'Lamp', aliases:['Desk light'], lastSeenRoom:{room:'Study', capturedAt:'2026-12-21T12:00:00Z'} };
    vi.stubGlobal('fetch', async (url: string, options: RequestInit) => {
      calls.push(url);
      if (url.endsWith('/session')) return Response.json({version:1,accountId:'reader',canRead:true});
      expect(options).toMatchObject({credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer'});
      expect(options.headers).toMatchObject({'X-Spatial-Account':'reader', Authorization:'Bearer signed'});
      if (revoked) return new Response(null,{status:404});
      if (change) current = false;
      return Response.json({name:'Place',revision:1,simulated:true,
        objects:[unexpected ? {...object,geometry:{coordinates:[11,12]}} : object]});
    });
    try {
      const client=await openReview({ api:'https://hub.example/api/graphql', bearer:'signed',current:()=>current },new AbortController().signal);
      for (const invalid of ['https://other.example/api', place + '/../other', 'space_key', '']) {
        await expect(client.viewer(invalid)).rejects.toThrow();
      }
      expect(calls).toHaveLength(1);
      expect(await client.viewer(place)).toEqual({name:'Place',revision:1,simulated:true,objects:[object]});
      expect(calls[1]).toBe('https://hub.example/api/spaces/' + place + '/viewer');
      revoked=true;
      await expect(client.viewer(place)).rejects.toThrow();
      revoked=false;
      unexpected=true;
      await expect(client.viewer(place)).rejects.toThrow();
      unexpected=false;
      change=true;
      await expect(client.viewer(place)).rejects.toThrow();
      const count=calls.length;
      await expect(client.viewer(place)).rejects.toThrow();
      expect(calls).toHaveLength(count);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('waits for a stable foreground before requesting visits, without extending the original deadline', async () => {
    vi.useFakeTimers();
    try {
      for (const reason of ['foreground', 'expired', 'switched', 'cancelled']) {
        const send = vi.fn(), clear = vi.fn();
        const win = Object.assign(new EventTarget(), { opener: { postMessage: send } });
        const doc = Object.assign(new EventTarget(), { hidden: true });
        vi.stubGlobal('window', win);
        vi.stubGlobal('document', doc);
        const remote = { close: vi.fn() };
        vi.stubGlobal('MessageChannel', class { port1 = { close: vi.fn(), postMessage: vi.fn() }; port2 = remote; });
        let same = true;
        const session = listenForReview('https://memory.test', () => same, vi.fn(), clear);
        await Promise.resolve();
        expect(win.opener).toBeNull();
        const hide = (hidden: boolean) => {
          doc.hidden = hidden;
          doc.dispatchEvent(new Event('visibilitychange'));
        };
        vi.advanceTimersByTime(reason === 'expired' ? 89_000 : 1000);
        hide(false);
        vi.advanceTimersByTime(400);
        hide(true);
        vi.advanceTimersByTime(300);
        hide(false);
        if (reason === 'switched') same = false;
        if (reason === 'cancelled') session.close();
        vi.advanceTimersByTime(449);
        expect(send).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        if (reason === 'foreground') {
          expect(send).toHaveBeenCalledWith('companion.review.ready.v1', 'https://memory.test', [remote]);
          hide(true);
          hide(false);
          vi.advanceTimersByTime(500);
          expect(send).toHaveBeenCalledTimes(1);
        } else {
          expect(send).not.toHaveBeenCalled();
          expect(clear).toHaveBeenCalledTimes(1);
          expect(remote.close).toHaveBeenCalledTimes(1);
        }
        session.close();
      }
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('only renews a live view and terminates it on timeout, revoke, replacement, account change or hide', async () => {
    vi.useFakeTimers();
    try {
      for (const reason of ['wait', 'timeout', 'close', 'replacement', 'switch', 'hidden', 'late']) {
        const send = vi.fn();
        const win = Object.assign(new EventTarget(), { opener: { postMessage: send } });
        const doc = Object.assign(new EventTarget(), { hidden: false });
        vi.stubGlobal('window', win);
        vi.stubGlobal('document', doc);
        const port = { onmessage: null as null | ((e: { data: unknown; ports: [] }) => void), close: vi.fn(), postMessage: vi.fn() };
        const remote = { close: vi.fn() };
        vi.stubGlobal('MessageChannel', class { port1 = port; port2 = remote; });
        let same = true;
        const draw = vi.fn(), clear = vi.fn();
        const session = listenForReview('https://memory.test', () => same, draw, clear);
        await Promise.resolve();
        vi.advanceTimersByTime(450);
        expect(send).toHaveBeenCalledWith('companion.review.ready.v1', 'https://memory.test', [remote]);
        expect(win.opener).toBeNull();
        const { before, after } = sample();
        before.objects[0].evidenceId = after.objects[0].evidenceId = null;
        const open = { type: 'companion.review.open.v1', pair: { schema: 'companion.visits.v1', visits: [before, after] } };
        const deliver = (data: unknown) => port.onmessage?.({ data, ports: [] });
        if (reason === 'wait') vi.advanceTimersByTime(90_000);
        deliver(open);
        if (reason !== 'wait') {
          expect(draw).toHaveBeenCalledTimes(1);
          vi.advanceTimersByTime(50_000);
          deliver('companion.review.renew.v1');
          vi.advanceTimersByTime(50_000);
          expect(session.active()).toBe(true);
          if (reason === 'timeout') vi.advanceTimersByTime(10_000);
          if (reason === 'close') deliver('companion.review.close.v1');
          if (reason === 'replacement') deliver(open);
          if (reason === 'switch') { same = false; vi.advanceTimersByTime(500); }
          if (reason === 'hidden') { doc.hidden = true; doc.dispatchEvent(new Event('visibilitychange')); }
          if (reason === 'late') { vi.setSystemTime(Date.now() + 20_000); deliver('companion.review.renew.v1'); }
        }
        deliver(open);
        expect(draw).toHaveBeenCalledTimes(reason === 'wait' ? 0 : 1);
        expect(session.active()).toBe(false);
        expect(clear).toHaveBeenCalledTimes(1);
        expect(port.postMessage).toHaveBeenCalledWith('companion.review.closed.v1');
        expect(port.close).toHaveBeenCalledTimes(1);
      }
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('addresses exactly one absolute, secure opener origin without paths or credentials', () => {
    const hash = (from: string) => '#spatial-review?' + new URLSearchParams({ from });
    for (const from of ['https://memory.example', 'https://home.test:8891', 'http://localhost:5173', 'http://127.0.0.1']) {
      expect(sourceOrigin(hash(from))).toBe(from);
      expect(sourceOrigin(hash(from) + '&from=' + from)).toBeNull();
      expect(sourceOrigin(hash(from) + '&token=extra')).toBeNull();
    }
    for (const from of ['', '*', 'null', 'data:text/html,hi', 'https://user@memory.example',
      'http://private.test', 'http://localhost.example', 'https://memory.example/',
      'https://memory.example?server=bad', 'https://memory.example#location', 'https://memory.example/path']) {
      expect(sourceOrigin(hash(from))).toBeNull();
    }
    expect(sourceOrigin('#spatial?from=https%3A%2F%2Fexample.org')).toBeNull();
  });

  it('accepts one strict pair, derives changes and refuses evidence, Earth and extra fields', () => {
    const { before, after } = sample();
    before.objects[0].evidenceId = after.objects[0].evidenceId = null;
    const pair = { schema: 'companion.visits.v1', visits: [before, after] };
    const message = { type: 'companion.review.open.v1', pair };
    expect(sharedPair(message).changes).toEqual(sample().changes);
    const target = { objectId: before.objects[0].objectId, record: 'a' };
    expect(sharedPair({ ...message, selection: target }).selection).toEqual(target);
    for (const selection of [null, {}, { ...target, record: 'c' }, { ...target, objectId: '9'.repeat(32) }, { ...target, other: 1 }]) {
      expect(() => sharedPair({ ...message, selection })).toThrow();
    }
    for (const input of [null, {}, { ...message, token: 'secret' }, { ...message, type: 'other' },
      { ...message, pair: { ...pair, visits: [before, after, after] } },
      { ...message, pair: { ...pair, changes: [] } }]) {
      expect(() => sharedPair(input)).toThrow();
    }
    for (const index of [0, 1]) {
      for (const extra of [{ evidenceId: 'd'.repeat(32) }, { earth: { lat: 40, lng: 14, approximate: true, accuracyM: null } },
        { positionM: [0, 0, Number.NaN] }, { positionM: new Array(3) }, { photo: 'not permitted' }]) {
        const input = structuredClone(message);
        Object.assign(input.pair.visits[index].objects[0], extra);
        expect(() => sharedPair(input)).toThrow();
      }
    }
  });
});

describe('local reviewed pair', () => {
  const schema = 'companion.visits.v1';
  const file = (input: unknown) => readVisitFile(new Blob([JSON.stringify(input)]));
  const read = (a: Visit, b: Visit) => file({ schema, visits: [a, b] });

  it('uses neutral sides and no direction for either upload time, even with confirmed separation', async () => {
    for (const mask of [0, 1, 2, 3]) {
      const { before, after } = sample();
      if (mask & 1) before.roomName += ' · upload times';
      if (mask & 2) after.roomName += ' · upload times';
      const result = await read(before, after);
      const timing = visitTiming(before, after);
      expect(timing.ordered).toBe(mask === 0);
      expect(timing.earlier).toBe(mask ? 'Visit A' : 'Earlier');
      expect(timing.later).toBe(mask ? 'Visit B' : 'Later');
      expect(timing.note.includes('Capture order is unknown')).toBe(mask !== 0);
      expect(result.changes[0].status).toBe('moved');
      const [point] = reviewPoints(result);
      expect(point.status).toBe(mask ? 'separated' : 'moved');
      expect(point.distanceM).toBe(2);
    }
  });

  it('derives a comparison from exact identities, without inventing capture times or coordinates', async () => {
    const { before, after } = sample();
    expect(await read(before, after)).toEqual(sample());
    before.roomName = after.roomName = 'Storage · upload times';
    before.objects.push({ ...before.objects[0], objectId: '5'.repeat(32) });
    after.objects.push({ ...after.objects[0], objectId: '6'.repeat(32) });
    after.objects[0].label = 'Electric drill';
    const result = await read(before, after);
    expect(result.before).toEqual(before);
    expect(result.after).toEqual(after);
    expect(result.changes.map(c => c.status)).toEqual(['moved', 'only_before', 'only_after']);
    expect(result.changes[0].label).toBe('Electric drill');
    expect(verifyComparison(result, pair)).toBe(result);
  });

  it('requires at least 15 cm and separated uncertainty bounds for movement', async () => {
    const { before, after } = sample();
    before.objects[0].accuracyM = after.objects[0].accuracyM = 0.125;
    after.objects[0].positionM = [0.25, 1, 2];
    expect((await read(before, after)).changes[0].status).toBe('within_error');
    before.objects[0].accuracyM = after.objects[0].accuracyM = 0;
    after.objects[0].positionM[0] = 0.149;
    expect((await read(before, after)).changes[0].status).toBe('within_error');
    after.objects[0].positionM[0] = 0.15;
    expect((await read(before, after)).changes[0].status).toBe('moved');
  });

  it('keeps confirmed positions with unknown accuracy separate from movement claims', async () => {
    const { before, after } = sample();
    after.objects[0].accuracyM = null;
    const result = await read(before, after);
    expect(result.changes[0].status).toBe('unverified');
    expect(result.changes[0].distanceM).toBeNull();
    const points = reviewPoints(result);
    expect(points[0].status).toBe('unverified');
    expect(points[0].distanceM).toBeUndefined();
    expect(points[0].later?.position).toEqual([2, 1, 2]);
    for (const patch of [{ confirmed: false }, { positionM: null }]) {
      const next = visit(false);
      Object.assign(next.objects[0], patch);
      const comparison = await read(before, next);
      expect(comparison.changes[0].status).toBe('unverified');
      expect(reviewPoints(comparison)).toEqual([]);
    }
    after.frameId = '8'.repeat(32);
    expect(reviewPoints(await read(before, after))).toEqual([]);
  });

  it('rejects other formats, extra fields, malformed UTC, oversize and inconsistent records', async () => {
    const { before, after } = sample();
    for (const payload of [
      { schema: 'companion.room-replay/1', visits: [before, after] },
      { schema, visits: [before, after], changes: [] },
      { schema, visits: [before] }, { schema, visits: [before, after, after] },
      { schema, visits: [after, before] }, { schema, visits: [before, before] },
    ]) await expect(file(payload)).rejects.toThrow();
    for (const patch of [
      { capturedAt: before.observedAt }, { observedAt: '0000-01-01T10:00:00Z' },
      { observedAt: '2024-02-30T10:00:00Z' }, { observedAt: '2026-12-21T10:00:00.1234Z' },
      { observedAt: after.observedAt }, { placeId: 'f'.repeat(32) }, { visitId: after.visitId },
      { revision: 0 }, { roomName: ' storage' }, { roomId: 'G'.repeat(32) }, { frameId: null },
      { objects: [...before.objects, ...before.objects] },
    ]) await expect(read({ ...before, ...patch }, after)).rejects.toThrow();
    for (const patch of [
      { photo: 'private' }, { accuracyM: -1 }, { positionM: [0, 0, 1000001] }, { evidenceId: 'invalid' },
      { earth: { lat: 1, lng: 2, approximate: false, accuracyM: null } },
      { earth: { lat: 1, lng: 2, approximate: true, accuracyM: null, extra: true } },
    ]) await expect(read({ ...before, objects: [Object.assign({}, before.objects[0], patch)] }, after)).rejects.toThrow();
    await expect(readVisitFile(new Blob([new Uint8Array([255])]))).rejects.toThrow();
    await expect(readVisitFile(new Blob([' '.repeat(1024 * 1024), JSON.stringify({ schema, visits: [before, after] })]))).rejects.toThrow();
  });
});

describe('reviewed room visits', () => {
  it('takes only distinct opaque IDs, never a server or credential from a handoff', () => {
    const hash = '#spatial?before=' + pair.before + '&after=' + pair.after;
    expect(readPair(hash)).toEqual(pair);
    expect(readPair('#spatial')).toBeNull();
    for (const bad of [hash + '&token=x', hash + '&memory=https://other.invalid', hash.slice(0,-1), hash.replace(pair.after,pair.before)])
      expect(() => readPair(bad)).toThrow();
  });

  it('compares room positions without GPS and preserves uncertainty and evidence separately', () => {
    const record = sample();
    expect(verifyComparison(record, pair).changes[0].distanceM).toBe(2);
    record.after.objects[0].earth = { lat: 34, lng: 48, approximate: true, accuracyM: 30 };
    const result = verifyComparison(record, pair);
    expect(result.after.objects[0].earth?.approximate).toBe(true);
    expect(result.after.objects[0].evidenceId).toBe('6'.repeat(32));
  });

  it('refuses a mismatched, incomplete or unsupported movement claim', () => {
    for (const alter of [
      (r: Comparison) => r.after.aligned = false,
      (r: Comparison) => r.after.frameId = 'd'.repeat(32),
      (r: Comparison) => r.after.roomId = 'd'.repeat(32),
      (r: Comparison) => r.after.visitId = 'd'.repeat(32),
      (r: Comparison) => r.after.observedAt = r.before.observedAt,
      (r: Comparison) => r.after.objects[0].accuracyM = 4,
      (r: Comparison) => r.after.objects[0].confirmed = false,
      (r: Comparison) => r.after.objects.push(r.after.objects[0]),
      (r: Comparison) => r.changes[0].distanceM = 11,
      (r: Comparison) => r.changes[0].label = 'Other',
      (r: Comparison) => r.before.objects[0].earth = { lat: 34, lng: 48, approximate: false, accuracyM: null },
      (r: Comparison) => r.changes.pop(),
    ]) {
      const r = sample();
      alter(r);
      expect(() => verifyComparison(r, pair)).toThrow();
    }
  });

  it('accepts unverified only for a paired sighting without reliable distance', () => {
    const r = sample();
    r.changes[0].status = 'unverified';
    r.changes[0].distanceM = null;
    expect(() => verifyComparison(r, pair)).toThrow();
    r.before.objects[0].confirmed = false;
    expect(verifyComparison(r, pair)).toBe(r);
    r.before.objects = [];
    expect(() => verifyComparison(r, pair)).toThrow();
    r.changes[0].status = 'only_after';
    expect(verifyComparison(r, pair)).toBe(r);
  });

  it('requires both manually selected revisions to still match on compare', () => {
    const r = sample();
    for (const revisions of [{ before: 2, after: 1 }, { before: 1, after: 2 }]) {
      expect(() => verifyComparison(r, { ...pair, revisions })).toThrow();
    }
    expect(verifyComparison(r, { ...pair, revisions: { before: 2, after: 2 } })).toBe(r);
  });

  it('asks for summaries on every supported page, retains only headings and opens links directly', async () => {
    const original = globalThis.fetch;
    const v = visit(true);
    const { visitId, revision, observedAt, placeId, placeName, roomId, roomName } = v;
    const heading = { visitId, revision, observedAt, placeId, placeName, roomId, roomName };
    const identity = { api: 'https://example.org/api', bearer: 'token', current: () => true };
    try {
      for (const canSummarize of [true, false, undefined]) {
        const calls: URL[] = [];
        globalThis.fetch = async (url, options) => {
          const route = new URL(String(url));
          if (route.pathname.endsWith('/session')) return Response.json({ version: 1, canRead: true, accountId: 'owner', canSummarize });
          expect(new Headers(options?.headers).get('X-Spatial-Account')).toBe('owner');
          calls.push(route);
          if (route.pathname.endsWith('/compare')) return Response.json(sample());
          return Response.json({ visits: [canSummarize ? { ...heading, objectCount: 1 } : v],
            nextCursor: route.searchParams.has('cursor') ? null : 'older+/=' });
        };
        const client = await openReview(identity, new AbortController().signal);
        expect(await client.compare(pair)).toEqual(sample());
        expect(calls.map(r => r.pathname)).toEqual(['/api/v1/spatial/compare']);
        expect(calls[0].searchParams.has('summary')).toBe(false);
        const first = await client.list();
        expect(first).toEqual({ visits: [heading], nextCursor: 'older+/=' });
        expect(await client.list(first.nextCursor!)).toEqual({ visits: [heading], nextCursor: null });
        expect(calls[2].searchParams.get('cursor')).toBe('older+/=');
        for (const route of calls.slice(1)) {
          expect(route.searchParams.get('summary')).toBe(canSummarize ? '1' : null);
          expect(route.searchParams.get('limit')).toBe('10');
        }
      }
    } finally { globalThis.fetch = original; }
  });

  it('does not downgrade to full reads on invalid summaries or capability flags', async () => {
    const original = globalThis.fetch;
    const { visitId, revision, observedAt, placeId, placeName, roomId, roomName } = visit(true);
    const heading = { visitId, revision, observedAt, placeId, placeName, roomId, roomName, objectCount: 1 };
    const identity = { api: 'https://example.org/api', bearer: 'token', current: () => true };
    try {
      let flag: unknown = 'true';
      let requests = 0;
      let item: unknown;
      globalThis.fetch = async url => {
        if (String(url).endsWith('/session')) return Response.json({ version: 1, canRead: true, accountId: 'owner', canSummarize: flag });
        requests++;
        return Response.json({ visits: [item], nextCursor: null });
      };
      await expect(openReview(identity, new AbortController().signal)).rejects.toThrow();
      flag = true;
      const client = await openReview(identity, new AbortController().signal);
      const broken = [null, { ...heading, objectCount: -1 }, { ...heading, objectCount: 201 }, { ...heading, revision: 0 },
        { ...heading, visitId: 'wrong' }, { ...heading, frameId: null }, { ...heading, objects: [] }, visit(true)];
      for (item of broken) await expect(client.list()).rejects.toThrow();
      expect(requests).toBe(broken.length);
    } finally { globalThis.fetch = original; }
  });

  it('checks the selected account, never sends cookies and discards a late answer after account change', async () => {
    let current = true;
    const calls: { url: string; options?: RequestInit }[] = [];
    const original = globalThis.fetch;
    try {
      globalThis.fetch = async (url, options) => {
        calls.push({ url: String(url), options });
        if (calls.length === 1) return Response.json({ version: 1, canRead: true, accountId: 'owner' });
        current = false;
        return Response.json(sample());
      };
      const session = await openReview({ api: 'https://private.example/api', bearer: 'owner-token', current: () => current }, new AbortController().signal);
      await expect(session.compare(pair)).rejects.toThrow();
      await expect(session.list()).rejects.toThrow();
      expect(calls).toHaveLength(2);
      expect(calls[0].url).toBe('https://private.example/api/v1/spatial/session');
      expect(calls[1].options).toMatchObject({ credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
        headers: { 'X-Spatial-Account': 'owner', Authorization: 'Bearer owner-token' } });
    } finally { globalThis.fetch = original; }
  });
});

describe('local comparison geometry', () => {
  function registered() {
    const a = visit(true), b = visit(false);
    const controls = [[0, 0, 0], [3, 0, 0], [3, 1, 3], [0, 2, 3], [1, 1, 1]];
    a.objects = controls.map(([x, y, z], i) => ({
      ...a.objects[0], objectId: String(4 + i).repeat(32), label: 'Mark ' + i,
      positionM: [x, y, z], accuracyM: 0.01,
    }));
    b.aligned = false;
    b.frameId = null;
    // A quarter turn and translation. Only the last sighting differs in room coordinates.
    b.objects = a.objects.map((o, i) => {
      const [x, y, z] = o.positionM!;
      return { ...o, positionM: [10 - z, y + 2, 3 + x + (i === 4 ? 0.8 : 0)] };
    });
    return [a, b];
  }
  const read = (visits: Visit[]) => parseVisitPair({ schema: 'companion.visits.v1', visits });

  it('overlays a robust local fit without changing measured data or granting an automatic movement arrow', () => {
    const visits = registered();
    const original = JSON.stringify(visits);
    const result = read(visits);
    const geometry = reviewGeometry(result);
    const { alignment } = geometry;
    expect(alignment.mode).toBe('automatic');
    expect(alignment.inliers).toBe(4);
    expect(alignment.points[4].status).toBe('estimated');
    expect(alignment.points[4].distanceM).toBeCloseTo(0.8);
    const points = reviewPoints(result, geometry);
    expect(points[4].later?.position[0]).toBeCloseTo(1.8);
    expect(points[4].later?.position[2]).toBeCloseTo(1);
    expect(points.every(p => p.status === 'unverified' && p.distanceM === undefined)).toBe(true);
    expect(JSON.stringify(visits)).toBe(original);
    expect(result.changes.every(c => c.status === 'unverified' && c.distanceM === null)).toBe(true);
    expect(() => verifyComparison({ ...result, changes: result.changes.map(c => ({
      ...c, status: 'moved', distanceM: 0.8,
    })) }, pair)).toThrow();
  });

  it('keeps unknown accuracy unverified in both derived and recorded frames', () => {
    const [a, b] = registered();
    b.objects[0].accuracyM = null;
    const estimate = reviewGeometry(read([a, b])).alignment;
    expect(estimate.mode).toBe('automatic');
    expect(estimate.points[4].status).toBe('unverified');
    const file = sample();
    file.after.objects[0].accuracyM = null;
    file.after.objects[0].positionM = [0, 1.08, 2];
    const result = read([file.before, file.after]);
    const shared = reviewGeometry(result).alignment;
    expect(shared.mode).toBe('shared');
    expect(shared.points[0].status).toBe('unverified');
    expect(shared.points[0].distanceM).toBeCloseTo(0.08);
    expect(reviewPoints(result)[0].distanceM).toBeUndefined();
  });

  it('declines an underconstrained or inconsistent fit and ignores unconfirmed identities', () => {
    const [a, b] = registered();
    b.objects[0].confirmed = b.objects[1].confirmed = false;
    const sparse = read([a, b]);
    expect(reviewGeometry(sparse).alignment.matched).toBe(3);
    expect(reviewGeometry(sparse).alignment.mode).toBe('insufficient');
    expect(reviewPoints(sparse)).toEqual([]);
    b.objects[0].confirmed = b.objects[1].confirmed = true;
    b.objects[0].positionM = [40, 50, 60];
    const conflict = read([a, b]);
    const { alignment } = reviewGeometry(conflict);
    expect(alignment.mode).toBe('ambiguous');
    expect(alignment.points.every(p => p.distanceM === null && p.b === null)).toBe(true);
    expect(reviewPoints(conflict)).toEqual([]);
  });
});
