import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { timelineBounds, type Story } from '@companion-atlas/story';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeItems } from '../src/authoring/persist.js';
import { importText } from '../src/interop/importFile.js';
import { resolveImportedStory } from '../src/interop/useImported.js';
import { deriveModel } from '../src/model/atlasModel.js';
import { framePoints } from '../src/story/localStory.js';
import { dropFile, keepFile, keptFiles, opensOnMyMap, rememberMyMap } from '../src/story/myMap.js';

const PIN = JSON.stringify({
  type: 'Feature', properties: { name: 'Pier' }, geometry: { type: 'Point', coordinates: [13.4, 52.5] },
});

beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  });
  vi.stubGlobal('indexedDB', new IDBFactory());
});
afterEach(() => vi.unstubAllGlobals());

describe('which map opens', () => {
  it('is the sample until someone starts their own, and what they last chose after that', () => {
    expect(opensOnMyMap()).toBe(false);
    rememberMyMap(true);
    expect(opensOnMyMap()).toBe(true);
    rememberMyMap(false);
    expect(opensOnMyMap()).toBe(false);
  });

  it('defaults to the local map in an offline app and respects a saved choice', () => {
    expect(opensOnMyMap(true)).toBe(true);
    rememberMyMap(false);
    expect(opensOnMyMap(true)).toBe(false);
    rememberMyMap(true);
    expect(opensOnMyMap(true)).toBe(true);
  });

  it('is their own for someone who drew before there was a choice', () => {
    writeItems(null, [{ id: 'mine', type: 'marker', position: { lat: 1, lon: 2 } }]);
    expect(opensOnMyMap()).toBe(true);
    rememberMyMap(false);
    expect(opensOnMyMap()).toBe(false);
  });
});

describe('files kept on this device', () => {
  it('come back in the order they were added, with the same feature ids', async () => {
    expect(await keptFiles()).toEqual([]);
    expect(await keepFile({ fileName: 'pier.geojson', text: PIN })).toBe(true);
    expect(await keepFile({ fileName: 'walk.gpx', text: '<gpx/>' })).toBe(true);

    const files = await keptFiles();
    expect(files.map((file) => file.fileName)).toEqual(['pier.geojson', 'walk.gpx']);
    const again = importText(files[0]!.fileName, files[0]!.text);
    expect(again.error).toBeUndefined();
    expect(again.items).toEqual(importText('pier.geojson', PIN).items);
  });

  it('are removed one at a time, even one that shares its name or is still being written', async () => {
    const newer = { fileName: 'pier.geojson', text: PIN.replace('Pier', 'New pier') };
    void keepFile({ fileName: 'pier.geojson', text: PIN });
    void keepFile(newer);
    await dropFile(importText('pier.geojson', PIN));
    expect(await keptFiles()).toEqual([newer]);
  });

  it('are never mixed up, even when another tab removes one at the same moment', async () => {
    const [first, second, third] = ['First', 'Second', 'Third'].map((name) => ({ fileName: 'pier.geojson', text: PIN.replace('Pier', name) }));
    for (const file of [first!, second!, third!]) await keepFile(file);
    const device = indexedDB;
    let opened = 0;
    vi.stubGlobal('indexedDB', { open: (name: string, version: number) => {
      opened += 1;
      // The other tab gets in after the first look at the files, and removes the oldest.
      if (opened === 2) device.open(name).onsuccess = (event) => {
        const files = (event.target as IDBOpenDBRequest).result.transaction('files', 'readwrite').objectStore('files');
        files.openCursor().onsuccess = (found) => { (found.target as IDBRequest<IDBCursorWithValue>).result.delete(); };
      };
      return device.open(name, version);
    } });
    await dropFile(importText('pier.geojson', third!.text));
    expect(await keptFiles()).toEqual([second]);
  });

  it('are kept once, however often they are opened', async () => {
    await keepFile({ fileName: 'pier.geojson', text: PIN });
    expect(await keepFile({ fileName: 'pier.geojson', text: PIN })).toBe(true);
    expect(await keptFiles()).toHaveLength(1);
  });

  it('says so when this device cannot keep one, and still opens', async () => {
    vi.stubGlobal('indexedDB', { open: () => { throw new DOMException('Storage is off', 'SecurityError'); } });
    expect(await keepFile({ fileName: 'pier.geojson', text: PIN })).toBe(false);
    expect(await keptFiles()).toEqual([]);
    await expect(dropFile(importText('pier.geojson', PIN))).resolves.toBeUndefined();
  });
});

describe('an empty map of their own', () => {
  const sample: Story = {
    schema: 'companion.atlas/story@1', id: 'demo', title: 'Demo',
    timeline: { start: '2026-03-14T08:00:00Z', stop: '2026-03-14T20:00:00Z' },
    items: [{ id: 'demo-pin', type: 'marker', position: { lat: 1, lon: 2 } }], scenes: [],
  };

  it('replaces the sample, but never a linked story or a Memory', () => {
    const mine = resolveImportedStory(sample, true, [], true);
    expect(mine).toMatchObject({ usingLocalStory: true, hasLocalFiles: false });
    expect(mine.baseStory).toMatchObject({ title: 'My map', items: [], scenes: [] });
    expect(resolveImportedStory(sample, false, [], true).baseStory).toBe(sample);
    expect(resolveImportedStory(sample, true, [], false).baseStory).toBe(sample);
  });

  it('has a timeline and no memories', () => {
    const { baseStory } = resolveImportedStory(sample, true, [], true);
    const { start, stop } = timelineBounds(baseStory!);
    expect(Date.parse(stop)).toBeGreaterThanOrEqual(Date.parse(start));
    expect(deriveModel(baseStory!).memories).toEqual([]);
    expect(framePoints(baseStory!)).toEqual([]);
  });
});
