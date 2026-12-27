import { describe, expect, it } from 'vitest';
import { openReview, readPair, verifyComparison, type Comparison, type Visit } from '../src/spatial/review.js';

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
