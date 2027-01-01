/**
 * A Companion Memory in memory, for the parts of it that the server uses: the search, which answers with
 * 100 events at most and leaves out what is later than the end of the range, and the mutations that save.
 */
export interface FakeEvent {
  id: string;
  title: string;
  startTime: string;
  /** [longitude, latitude] */
  at: [number, number];
  /** 'none' for an event that is only a place and a date. */
  media?: 'image/jpeg' | 'video/mp4' | 'none';
  /** 'ingest' when `startTime` only says when it was imported. */
  timeSource?: string;
  /** Such as 'visit', 'travel' or 'journey' from Google Timeline. 'event' when not given. */
  eventType?: string;
  endTime?: string;
  /** The place that Memory linked it to. */
  place?: { id: string; name: string };
}

interface Sent {
  headers: Record<string, string>;
  variables: Record<string, any>;
}

export function fakeMemory(events: FakeEvent[] = []) {
  const searches: Sent[] = [];
  const saved: Sent[] = [];

  function search({ query = '', first, after, startTime, endTime, eventTypes, bbox }: Record<string, any>) {
    const inside = ([lon, lat]: [number, number]) => !bbox || (lon >= bbox[0] && lat >= bbox[1] && lon <= bbox[2] && lat <= bbox[3]);
    const found = events
      .filter(({ title, startTime: at, eventType = 'event', at: coordinates }) =>
        title.toLowerCase().includes(query.toLowerCase()) &&
        !(startTime && new Date(at) < new Date(startTime)) && !(endTime && new Date(at) > new Date(endTime)) &&
        !(eventTypes?.length && !eventTypes.includes(eventType)) && inside(coordinates))
      .sort((a, b) => Date.parse(b.startTime) - Date.parse(a.startTime));
    const from = Number(after ?? 0);
    const to = from + Math.min(first, 100);
    return {
      totalCount: found.length,
      pageInfo: { hasNextPage: to < found.length, endCursor: String(to) },
      edges: found.slice(from, to).map(({ id, title, startTime: at, at: coordinates, media = 'image/jpeg', timeSource, eventType, endTime: end, place }) => {
        const signed = (part: string) => `/companion/00000000-0000-4000-${part}-${id.padStart(12, '0')}?X-Amz-Expires=300&X-Amz-Signature=s1`;
        const file = media === 'none' ? {} : { mediaContentType: media, mediaUrl: signed('8000'), previewUrl: signed('9000') };
        const more = { ...(eventType ? { eventType } : {}), ...(end ? { endTime: end } : {}), ...(place ? { location: place } : {}) };
        return { node: { __typename: 'EventType', id, title, startTime: at, timeSource, locationCoordinates: { type: 'Point', coordinates }, ...file, ...more } };
      }),
    };
  }

  async function fetch(_url: string, init: RequestInit): Promise<Response> {
    const { query, variables } = JSON.parse(init.body as string);
    const sent = { headers: init.headers as Record<string, string>, variables };
    if (query.includes('search(')) {
      searches.push(sent);
      const words = query.includes('query: $query') ? variables.query : '';
      return Response.json({ data: { search: search({ ...variables, query: words }) } });
    }
    if (query.includes('createEvent(')) saved.push(sent);
    const event = { ...variables.input, id: 'evt_story' };
    return Response.json({ data: { createEvent: event, updateEvent: event } });
  }

  return { fetch, searches, saved };
}
