import { describe, expect, it } from 'vitest';
import { memoryToStory, type MediaItem } from '@companion-atlas/story';
import { cameraInstant, civilTime, photoZone } from '../src/model/civilTime.js';
import { applyPhotoClocks, changePhotoClocks, photoClock } from '../src/model/photoClock.js';
import { clockTarget, daysWithMemories } from '../src/model/clockPicker.js';
import { deriveModel } from '../src/model/atlasModel.js';
import { subsolarPoint } from '../src/renderers/xr/skyTime.js';

const west = 'America/Los_Angeles';
const raw = '2016-04-25T09:54:41.789Z';
const saved = Date.parse(raw);
const corrected = Date.parse('2016-04-25T16:54:41.789Z');
const shot: MediaItem = {
  id: 'mem:one', sourceMemoryId: 'one', kind: 'image', capturedAt: raw,
  location: { lat: 37.77, lon: -122.42 }, uri: 'https://example.test/one.jpg',
};
const story = memoryToStory({ search: { edges: ['one','two','three'].map((id,i) => ({ node: {
  __typename: 'EventType', id, mediaContentType: 'image/jpeg', mediaUrl: shot.uri,
  locationCoordinates: { type: 'Point', coordinates: [-122.42,37.77] },
  startTime: [raw, '2016-04-25T12:34:59.000Z', '2016-04-26T08:00:00Z'][i],
} })) } });

describe('historical local time', () => {
  it('uses the zone at the photo and preserves seconds and milliseconds', () => {
    expect(photoZone(37.77,-122.42)).toBe(west);
    expect(cameraInstant(saved,west)).toBe(corrected);
    expect(civilTime(corrected,west)).toMatchObject({whenTime:'9:54 AM',zoneLabel:'PDT',offset:-7*3600000});
    expect(civilTime(Date.parse('2016-01-08T17:54Z'),west).zoneLabel).toBe('PST');
    expect(civilTime(corrected,'Asia/Kathmandu').whenTime).toBe('10:39 PM');
    expect(Math.abs(subsolarPoint(corrected).lon+122.42)).toBeLessThan(90);
    expect(Math.abs(subsolarPoint(saved).lon+122.42)).toBeGreaterThan(90);
  });
  it('handles changes in offset, fractional zones, and the date line', () => {
    expect(cameraInstant(Date.parse('2024-03-10T02:20:00Z'),west)).toBeNull();
    expect(cameraInstant(Date.parse('2024-11-03T01:30:00Z'),west)).toBeNull();
    expect(cameraInstant(saved,'Asia/Kathmandu')).toBe(saved-345*60000);
    expect(cameraInstant(saved,'Pacific/Kiritimati')).toBe(saved-14*3600000);
    expect(clockTarget('2024-06-01T10:00', west, Date.parse('2024-02-01'), Date.parse('2024-12-01'))).toBe(Date.parse('2024-06-01T17:00Z'));
    expect(photoZone(99,1)).toBeUndefined();
  });
  it('has an answer for every year of the calendar, in every zone', () => {
    const years = { '-000044': '45 BC', '0000': '1 BC', '0001': '1', '0079': '79', '0476': '476', '0999': '999', '1066': '1066', '9999': '9999', '+012024': '12024' };
    for (const [year, name] of Object.entries(years)) for (const zone of ['Europe/Rome', west, 'Asia/Tokyo', 'UTC']) {
      const noon = Date.parse(`${year}-06-15T12:00:00Z`);
      const there = civilTime(noon, zone);
      expect([zone, there.whenDate]).toEqual([zone, `Jun 15, ${name}`]);
      expect(there.stamp).toBe(new Date(noon + there.offset).toISOString().slice(0, there.stamp.length));
      expect(cameraInstant(noon + there.offset, zone)).toBe(noon);
    }
    for (const end of [8.64e15, -8.64e15]) expect(civilTime(end, 'Asia/Tokyo').offset).toBe(civilTime(end / 2, 'Asia/Tokyo').offset);
    // Rome kept its own time then: a zone would read GMT+0:49:56.
    expect(civilTime(Date.parse('0079-08-24T12:00:00Z'), 'Europe/Rome')).toMatchObject({ whenTime: '12:49 PM', zoneLabel: 'solar' });
  });
  it('leaves absolute timestamps, ungrounded dates and videos alone', () => {
    for (const item of [{...shot, timeEstimated:true}, {...shot,kind:'video' as const},
      {...shot,capturedAt:'2016-04-25T09:54:41-07:00'}, {...shot,exif:{OffsetTimeOriginal:'-07:00'}},
      {...shot,exif:{GPSDateStamp:'2015:03:21'}},{...shot,location:undefined}]) {
      expect(photoClock(item,'A',new Set())).toBeUndefined();
    }
  });
  it('applies an explicit choice to one selected photo or a loaded date, never another account', () => {
    const initial = applyPhotoClocks(story,'A',new Set());
    expect(initial.story).toBe(story);
    expect(initial.clocks.size).toBe(3);
    const one = changePhotoClocks(initial.clocks,'mem:one',false,new Set());
    expect(one.size).toBe(1);
    const all = changePhotoClocks(initial.clocks,'mem:one',true,one);
    expect(all.size).toBe(2);
    expect(applyPhotoClocks(story,'B',all).story).toBe(story);
    const after = applyPhotoClocks(story,'A',all);
    const data = deriveModel(after.story);
    expect(data.timeline.startMs).toBe(corrected);
    expect(data.timeline.stopMs).toBe(Date.parse('2016-04-26T08:00Z'));
    expect(data.memories[0]).toMatchObject({whenTime:'9:54 AM',zoneLabel:'PDT',timeMs:corrected});
    expect(daysWithMemories(data.memories,west).get('2016-04-25')?.length).toBe(2);
    expect(story.media?.[0]?.capturedAt).toBe(raw);
    expect(changePhotoClocks(after.clocks,'mem:one',true,all).size).toBe(0);
  });
  it('corrects a photo in a history longer than one call may have arguments', () => {
    const visits = Array.from({ length: 600_000 }, (_, i) => (
      { id: `v${i}`, type: 'marker' as const, position: { lat: 1, lon: 2 }, time: `${2010 + (i % 10)}-01-01T00:00:00Z` }));
    const choices = new Set([photoClock(shot,'A',new Set())!.key]);
    expect(applyPhotoClocks({ ...story, media: [shot], items: visits },'A',choices).story.timeline)
      .toMatchObject({ start: '2010-01-01T00:00:00.000Z', stop: '2019-01-01T00:00:00.000Z' });
  }, 60_000);
});
