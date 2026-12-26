import { describe, expect, it } from 'vitest';
import { STORY_SCHEMA_ID, type Story } from '@companion-atlas/story';
import { idsOf, withOwnIds, withoutCopies } from '../src/interop/ownIds.js';

const note = (id: string, text: string, lat = 1) =>
  ({ id, type: 'note', text, position: { lat, lon: 2 } }) as unknown as NonNullable<Story['items']>[number];
const story = (over: Partial<Story>): Story =>
  ({ schema: STORY_SCHEMA_ID, id: 'local-imports', title: 'My map', items: [], scenes: [], ...over });

it('a story without the older copies of a note shows the note itself in its scenes', () => {
  const [camp, before] = [note('n', 'Our camp.'), note('n-b', 'Camp?')];
  const both = story({ items: [camp, before], scenes: [{ id: 's', title: 'Camp', itemIds: ['n-b'] }] });
  expect(withoutCopies(both, new Map([['n-b', 'n']]))).toEqual(story({ items: [camp], scenes: [{ id: 's', title: 'Camp', itemIds: ['n'] }] }));
  expect(withoutCopies(both, new Map())).toBe(both);
});

describe('two stories on one map', () => {
  it('both keep their first note, and the scenes of the second still show the right one', () => {
    const taken = idsOf();
    const first = withOwnIds(story({ items: [note('draw-note-1', 'Mine')] }), taken, 'a');
    const second = withOwnIds(story({
      items: [note('draw-note-1', 'Yours')],
      scenes: [{ id: 'scene-1', itemIds: ['draw-note-1', 'elsewhere'] }],
    }), taken, 'b');
    expect(first.items!.map((i) => i.id)).toEqual(['draw-note-1']);
    expect(second.items!.map((i) => i.id)).toEqual(['draw-note-1-b']);
    expect(second.scenes).toEqual([{ id: 'scene-1', itemIds: ['draw-note-1-b', 'elsewhere'] }]);
  });

  it('leave what is the same in both alone, in whatever order its fields come', () => {
    const taken = idsOf();
    withOwnIds(story({ items: [note('n', 'Same')], scenes: [{ id: 's', title: 'One', itemIds: ['n'] }] }), taken, 'a');
    const again = story({
      items: [{ position: { lon: 2, lat: 1 }, text: 'Same', type: 'note', id: 'n' } as never],
      scenes: [{ itemIds: ['n'], title: 'One', id: 's' }],
    });
    expect(withOwnIds(again, taken, 'b')).toBe(again);
  });

  it('leave a photo of a Memory alone whose link was only signed again', () => {
    const photo = (signature: string) => story({ media: [{
      id: 'p', kind: 'image', uri: `https://memory.example/static/photos/a.jpg?X-Amz-Date=${signature}&X-Amz-Signature=${signature}`,
    }] });
    const taken = idsOf(photo('1').media);
    const again = photo('2');
    expect(withOwnIds(again, taken, 'b')).toBe(again);
    const other = story({ media: [{ id: 'p', kind: 'image', uri: 'https://memory.example/watch?v=2' }] });
    expect(withOwnIds(other, idsOf([{ ...other.media![0]!, uri: 'https://memory.example/watch?v=1' }]), 'b')).not.toBe(other);
  });

  it('tell apart two scenes that are written the same and show different notes', () => {
    const taken = idsOf();
    const scenes = [{ id: 's', title: 'One', itemIds: ['n'] }];
    withOwnIds(story({ items: [note('n', 'Mine')], scenes }), taken, 'a');
    const second = withOwnIds(story({ items: [note('n', 'Yours')], scenes }), taken, 'b');
    expect(second.scenes).toEqual([{ id: 's-b', title: 'One', itemIds: ['n-b'] }]);
  });

  it('keep the way between two stops of a renamed journey, and older references to photos', () => {
    const taken = idsOf();
    const photo = (url: string) => ({ id: 'p', kind: 'image', url }) as unknown as NonNullable<Story['media']>[number];
    withOwnIds(story({ media: [photo('a.jpg')], scenes: [{ id: '1', title: 'A' }] }), taken, 'a');
    const second = withOwnIds(story({
      media: [photo('b.jpg')],
      scenes: [{ id: '1', title: 'B', mediaIds: ['p'] }, { id: '2', items: ['p'], travelFromPrevious: { fromId: '1', mode: 'walk' } as never }],
    }), taken, 'b');
    expect(second.media!.map((m) => m.id)).toEqual(['p-b']);
    expect(second.scenes).toEqual([
      { id: '1-b', title: 'B', mediaIds: ['p-b'] },
      { id: '2', items: ['p-b'], travelFromPrevious: { fromId: '1-b', mode: 'walk' } },
    ]);
  });
});
