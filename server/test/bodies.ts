/** Bodies for the story routes, as [route, body]. Both servers have to take and refuse the same. */

/** With any of these in it, the viewer would refuse the whole story. */
export const UNREADABLE_BODIES: Array<[route: string, body: object]> = [
  ['media', { sources: [{ url: 'https://example.test/a.jpg' }] }],
  ['media', { sources: [{ uri: 'https://example.test/a.jpg', capturedAt: 'March 11' }] }],
  ['media', { sources: [{ uri: 'https://example.test/a.jpg', location: [64, -21] }] }],
  ['media', { sources: ['https://example.test/a.jpg'], defaultLocation: 'Reykjavik' }],
  ['scenes', { title: 'Geyser', time: 'March 11, around noon' }],
  ['scenes', { title: 'Geyser', time: { stop: '2026-03-11' } }],
  ['scenes', { title: 'Geyser', camera: { range: 2600 } }],
  ['scenes', { title: 'Geyser', camera: 'Reykjavik' }],
  ['scenes', { title: 'Geyser', narrative: null }],
  ['scenes', { title: 'Geyser', mediaIds: 'm1' }],
  ['publish', { visibility: 'publc' }],
];

/** What publishing answers to a text, which `fetch` sends when nobody names the type. */
export const PUBLISH_TEXTS: Array<[text: string | undefined, status: number, answer: object]> = [
  [undefined, 200, { visibility: 'unlisted' }],
  ['', 200, { visibility: 'unlisted' }],
  ['{"visibility":"public"}', 200, { visibility: 'public' }],
  ['public', 400, { error: 'invalid_body' }],
];

/** Names that a route does not know, and what its answer says about them. */
export const BODIES_WITH_MORE: Array<[route: string, body: object, ignored: string[] | undefined]> = [
  ['', { title: 'Trip', items: [], visibility: 'public' }, ['items', 'visibility']],
  ['', { title: 'Trip', description: 'Two days' }, undefined],
  ['scenes', { title: 'Geyser', lat: 64, lon: -21, date: '2026-03-11' }, ['lat', 'lon', 'date']],
  ['scenes', { title: 'Geyser', time: '2026-03-11', transition: null }, undefined],
  ['media', { sources: ['https://example.test/a.jpg', { uri: 'https://example.test/b.jpg', id: 'mem:evt_1', lat: 64 }], place: 'Reykjavik' },
    ['place', 'sources[1].lat']],
  ['media', { sources: ['https://example.test/a.jpg'], defaultLocation: null }, undefined],
];

export const READABLE_BODIES: Array<[route: string, body: object]> = [
  ['media', { sources: ['https://example.test/a.jpg'], defaultLocation: { lat: 64, lon: -21 } }],
  ['media', {
    sources: [
      { id: 'mem:evt_1', uri: 'https://example.test/b.jpg', capturedAt: '2026-03-11T09:00:00Z', location: { lat: 65, lon: -18 }, caption: 'Geyser' },
      'https://example.test/c.jpg',
    ],
    defaultLocation: null,
  }],
  ['scenes', { title: 'Geyser' }],
  ['scenes', { title: 'Geyser', time: '2026-03-11', camera: { location: { lat: 64, lon: -21 }, range: 2600 } }],
  ['scenes', { title: 'Geyser', time: { start: '2026-03-11', stop: '2026-03-12' }, camera: { lat: 64, lon: -21 } }],
  ['scenes', { title: 'Geyser', narrative: 'Hot.', mediaIds: ['m1'], transition: { kind: 'cut' } }],
  // `null` asks for the usual flight, and what the routes do not keep cannot spoil the story.
  ['scenes', { title: 'Geyser', transition: null, layout: 'postcard' }],
  ['publish', { visibility: 'unlisted' }],
];
