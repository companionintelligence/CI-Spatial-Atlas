/** What a map file holds besides memories: mostly places without a date, which had no name and no card. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Item, Place, Story } from '@companion-atlas/story';
import type { AtlasMemory } from '../src/model/atlasModel.js';
import { drawnByTools, filePlaces, isHidden, kindOfPlace, placeLine, withoutDrawn, type FilePlace } from '../src/story/filePlaces.js';
import { AtlasJournal } from '../src/ui/AtlasJournal.js';
import { PlaceCard } from '../src/ui/PlaceCard.js';
import { all, mount, words } from './mount.js';

const at = { lat: 37.8, lon: -122.4 };
const story = (items: unknown[], more: Partial<Story> = {}) =>
  ({ id: 'my-map', title: 'My map', items, media: [], scenes: [], layers: [], ...more }) as unknown as Story;
const places = (...items: unknown[]) => filePlaces(story(items), items.map((item) => (item as Item).id));
const cafe = { id: 'cafe', type: 'marker', title: 'Harbor cafe', description: 'Ask for the lemon cake.\nClosed on Mondays.', position: at };

describe('the places of a file', () => {
  it('have the name and the text that the file gives them', () => {
    expect(places(cafe)).toEqual([{
      id: 'cafe', item: cafe, name: 'Harbor cafe', description: 'Ask for the lemon cake.\nClosed on Mondays.',
      latitude: 37.8, longitude: -122.4, visitStats: { visitCount: 0, lastVisitAt: undefined },
    }]);
  });

  it('are called what they are when the file has no name for them, and a note by its first words', () => {
    const list = places(
      { id: 'a', type: 'marker', position: at },
      { id: 'b', type: 'marker', title: ' ', description: 'Pin', position: at },
      { id: 'c', type: 'note', text: 'Meet at noon\nby the clock', position: at },
      { id: 'd', type: 'note', title: 'Bring water', text: 'Bring water', position: at },
    );
    expect(list.map((p) => [p.name, p.description])).toEqual([
      ['Pin', undefined], ['Pin', undefined], ['Meet at noon', 'Meet at noon\nby the clock'], ['Bring water', undefined],
    ]);
    expect(list.map(kindOfPlace)).toEqual(['Pin', 'Pin', 'Note', 'Note']);
  });

  it('include lines, areas and tracks, which stand where one can see them', () => {
    const bend = [{ lat: 0, lon: 0 }, { lat: 5, lon: 5 }, { lat: 0, lon: 10 }];
    const list = places(
      { id: 'line', type: 'line', title: 'Ferry', positions: bend },
      { id: 'area', type: 'polygon', title: 'Park', positions: [{ lat: 0, lon: 0 }, { lat: 0, lon: 2 }, { lat: 2, lon: 2 }, { lat: 2, lon: 0 }] },
      { id: 'track', type: 'track', title: 'Walk', path: bend.map((p, i) => ({ ...p, time: `2026-05-0${i + 1}T08:00:00Z` })) },
    );
    expect(list.map((p) => [kindOfPlace(p), p.latitude, p.longitude])).toEqual([['Line', 5, 5], ['Area', 1, 1], ['Track', 5, 5]]);
    expect(list[2]!.visitStats.lastVisitAt).toBe('2026-05-01T08:00:00Z');
  });

  it('are only the ones that no memory stands for, each of them once, and no photos', () => {
    const photo = { id: 'photo', type: 'photo', uri: 'https://x.test/a.jpg', position: at };
    const all = story([cafe, { ...cafe, id: 'dated' }, cafe, photo]);
    expect(filePlaces(all, ['cafe', 'photo']).map((p) => p.id)).toEqual(['cafe']);
  });

  it('do not show the address of a sound as its text', () => {
    const sounds = story([], { media: [
      { id: 'bells', kind: 'audio', uri: 'https://x.test/private/bells.mp3', caption: 'Bells', location: at },
      { id: 'waves', kind: 'audio', uri: 'https://x.test/private/waves.mp3', caption: 'Waves', description: 'Low tide', location: at },
    ] } as unknown as Partial<Story>);
    expect(filePlaces(sounds, ['bells', 'waves']).map((p) => [p.name, p.description])).toEqual([['Bells', undefined], ['Waves', 'Low tide']]);
  });

  it('are left out by the switches for drawings, where a track is an outline', () => {
    const [pin, track] = places(cafe, { id: 't', type: 'track', path: [at] });
    expect(isHidden(pin!.item, new Set(['marker']))).toBe(true);
    expect(isHidden(pin!.item, new Set(['line', 'photo']))).toBe(false);
    expect(isHidden(track!.item, new Set(['line']))).toBe(true);
    // Photos have a switch of their own, which is about their pictures and not about their pins.
    expect(isHidden({ type: 'photo' } as Item, new Set(['photo']))).toBe(false);
  });
});

describe('what the drawing tools draw already', () => {
  const note = { id: 'draw-note-1', type: 'note', text: 'Meet at noon', position: at, source: { kind: 'manual' } } as unknown as Item;

  it('is not drawn again from an export of the same map', () => {
    expect([...drawnByTools(story([note, cafe]), [note], null)]).toEqual(['draw-note-1']);
    expect([...drawnByTools(story([note, cafe]), [], null)]).toEqual([]);
  });

  it('is not mistaken for something else that has the same id', () => {
    const theirs = { ...note, text: 'Somebody else wrote this' } as Item;
    expect([...drawnByTools(story([theirs]), [note], null)]).toEqual([]);
  });

  it('includes the drawings of a linked story, also once they are deleted here', () => {
    const linked = story([note, cafe]);
    expect([...drawnByTools(linked, [note], linked)]).toEqual(['draw-note-1']);
    expect([...drawnByTools(linked, [], linked)]).toEqual(['draw-note-1']);
  });
});

describe('what comes from a Memory', () => {
  const drawing = (id: string, text: string, position = at) =>
    ({ id, type: 'note', text, position, source: { kind: 'manual' } }) as unknown as Item;
  const mine = drawing('draw-note-3f9a2c01', 'Meet at noon');
  const texts = (from: Story, drawn: Item[]) => withoutDrawn(from, drawn).items!.map((item) => [item.id, 'text' in item ? item.text : item.title]);

  it('keeps the drawings of another device', () => {
    const journey = story([mine, cafe]);
    expect(withoutDrawn(journey, [])).toBe(journey);
    expect(withoutDrawn(journey, [drawing('draw-note-77aa00bb', 'Something else')])).toBe(journey);
  });

  it('leaves out the ones of this device, also when they were changed since', () => {
    expect(texts(story([mine, cafe]), [mine])).toEqual([['cafe', 'Harbor cafe']]);
    expect(texts(story([mine, cafe]), [drawing(mine.id, 'Meet at one', { lat: 1, lon: 2 })])).toEqual([['cafe', 'Harbor cafe']]);
  });

  it('does not take somebody else\u2019s first note for one\u2019s own, which had the same id up to 0.3.3', () => {
    const [here, there] = [drawing('draw-note-1', 'Mine'), drawing('draw-note-1', 'Theirs', { lat: 1, lon: 2 })];
    const scene = { id: 's', title: 'S', itemIds: ['draw-note-1'] };
    const journey = withoutDrawn(story([there], { scenes: [scene] } as unknown as Partial<Story>), [here]);
    expect(journey.items!.map(({ id }) => id)).toEqual(['draw-note-1-saved']);
    expect(journey.scenes[0]!.itemIds).toEqual(['draw-note-1-saved']);
    expect(texts(story([here]), [here])).toEqual([]);
  });

  it('leaves out an event that is a saved drawing of this device', () => {
    const event = (sourceId: string, position = at) =>
      ({ id: 'mem:e1', type: 'marker', title: 'Meet at noon', position, source: { kind: 'ci-memory', memoryId: 'e1', sourceId } }) as unknown as Item;
    const kept = (item: Item, drawn: Item) => withoutDrawn(story([item]), [drawn]).items!.length;
    expect(kept(event(`companion-memory:${mine.id}`, { lat: 1, lon: 2 }), mine)).toBe(0);
    expect(kept(event('companion-memory:draw-note-77aa00bb'), mine)).toBe(1);
    // Two devices that counted have one event for both notes, the one that was saved last.
    const first = drawing('draw-note-1', 'Mine');
    expect(kept(event('companion-memory:draw-note-1'), first)).toBe(0);
    expect(kept(event('companion-memory:draw-note-1', { lat: 1, lon: 2 }), first)).toBe(1);
  });
});

describe('the card of a place', () => {
  const card = (place: Place) => renderToStaticMarkup(createElement(PlaceCard, { place, onFly: () => {}, onClose: () => {} }));

  it('says what it is, without visits that nobody counted', () => {
    const html = card(places(cafe)[0]!);
    for (const text of ['Harbor cafe', 'Ask for the lemon cake.', 'Pin', '37.80°N 122.40°W', 'Fly here']) expect(html).toContain(text);
    expect(html).not.toContain('visit');
  });

  it('has the date of a recording', () => {
    const [walk] = places({ id: 't', type: 'track', title: 'Walk', path: [{ ...at, time: '2026-05-04T20:00:00Z' }] });
    expect(card(walk!)).toMatch(/May 4, 2026/);
  });

  it('has the date of the file, also without an hour or from long ago', () => {
    const dated = (time: string) => card(places({ ...cafe, time })[0]!);
    expect(dated('2024-05-01')).toContain('May 1, 2024');
    expect(dated('2024-05')).toContain('May 2024');
    expect(dated('2024-05-02T03:00:00Z')).toContain('May 1, 2024');
    expect(dated('0079-08-24')).toContain('Aug 24, 79');
    expect(dated('0001-01-01T00:00:00Z')).toBe(card(places(cafe)[0]!));
  });

  it('still counts the visits to a place of a Memory', () => {
    const home = { id: 'home', name: 'Home', placeKind: 'address', latitude: 1, longitude: 2, visitStats: { visitCount: 3, lastVisitAt: null } };
    expect(card(home as unknown as Place)).toContain('3 visits');
    expect(card(home as unknown as Place)).toContain('Address');
  });
});

describe('the list of memories', () => {
  const journal = (more: { memories?: AtlasMemory[]; places?: FilePlace[]; onPlace?: (place: FilePlace) => void }) => mount(createElement(AtlasJournal, {
    story: story([]), memories: [], selected: null, sample: false, onSelect: () => {}, onClose: () => {}, onPlay: () => {}, onMedia: () => {}, ...more,
  })).page;
  const old = places(cafe, { id: 'mill', type: 'marker', title: 'Old mill', position: at });
  const dinner = { id: 'm', title: 'Dinner', timeMs: 0, lat: 1, lon: 2, tod: 'day', whenDate: 'Jan 1', whenTime: '', gradient: '' } as AtlasMemory;

  it('opens with the places when nothing on the map has a date', () => {
    const onPlace = vi.fn();
    const page = journal({ places: old, onPlace });
    expect(words(page)).toContain('Harbor cafe');
    expect(words(page)).toContain('Pin · Ask for the lemon cake.');
    expect(words(page)).not.toContain('No moments');
    all(page, 'button').find((b) => words(b).startsWith('Old mill'))!.props.onClick();
    expect(onPlace).toHaveBeenCalledExactlyOnceWith(old[1]);
  });

  it('finds them by their text, and says where they are from the other views', async () => {
    const page = journal({ places: old });
    all(page, 'input')[0]!.props.onChange({ target: { value: 'lemon' } });
    await vi.waitFor(() => expect(words(page)).not.toContain('Old mill'));
    expect(words(page)).toContain('Harbor cafe');
    all(page, 'button').find((b) => words(b) === 'Moments')!.props.onClick();
    await vi.waitFor(() => expect(words(page)).toContain('What is on this map has no date.'));
    all(page, 'button').find((b) => words(b) === 'Show 1 under Places')!.props.onClick();
    await vi.waitFor(() => expect(words(page)).toContain('Harbor cafe'));
  });

  it('says so too when only something else has a date', async () => {
    const page = journal({ memories: [dinner], places: old });
    const type = (value: string) => all(page, 'input')[0]!.props.onChange({ target: { value } });
    type('lemon');
    await vi.waitFor(() => expect(words(page)).toContain('Nothing with a date matches. Show 1 under Places'));
    type('nowhere');
    await vi.waitFor(() => expect(words(page)).toContain('No matches. Try a place or year.'));
    type('');
    all(page, 'button').find((b) => words(b).startsWith('Media'))!.props.onClick();
    await vi.waitFor(() => expect(words(page)).toContain('No photos or videos match this view.'));
    expect(words(page)).not.toContain('under Places');
  });

  it('starts with the moments when there are some, and is empty when there is nothing', () => {
    expect(words(journal({ memories: [dinner], places: old }))).not.toContain('Harbor cafe');
    expect(words(journal({}))).toContain('No moments with a location in this view.');
  });
});

it('a line in a list is one line', () => {
  const [long] = places({ id: 'x', type: 'marker', title: 'X', description: `${'word '.repeat(40)}\nmore`, position: at });
  expect(placeLine(long!).length).toBeLessThan(90);
  expect(placeLine(long!)).not.toContain('\n');
});
