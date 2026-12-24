/** Journeys that Atlas saved to a Memory come back with an import. They could not be opened again. */
import { createElement } from 'react';
import { expect, it, vi } from 'vitest';
import type { Story } from '@companion-atlas/story';
import { MemoryImportSection } from '../src/interop/MemorySections.js';
import { EMPTY_MEMORY_FILTER } from '../src/interop/memoryTransfer.js';
import type { MemoryTransferState } from '../src/interop/useMemoryTransfer.js';
import { all, mount, words } from './mount.js';

const saved = (id: string, title: string) => ({ id, title, items: [], media: [], scenes: [], layers: [] }) as unknown as Story;
const none = () => {};
const transfer = (stories: Story[]): MemoryTransferState => ({
  connected: true, filter: EMPTY_MEMORY_FILTER, setFilter: none, clearFilter: none, importing: false, progress: null, problems: [],
  lastImport: {
    connected: true, story: saved('companion-memory', 'My memories'), places: [], stories, placeOfMemory: new Map(), warnings: [],
    stats: { media: 1, markers: 0, places: 0, stories: stories.length, pages: 1, truncated: false },
  },
  runImport: none, cancelImport: none, exporting: false, exportProgress: null, lastExport: null, runExport: none,
});

it('offers every saved journey by its title', () => {
  const journeys = [saved('a', 'Summer'), saved('b', 'Winter')];
  const onOpenStory = vi.fn();
  const { page } = mount(createElement(MemoryImportSection, { transfer: transfer(journeys), onOpenStory }));
  const buttons = all(page, 'button').filter((button) => words(button).startsWith('Open'));
  expect(buttons.map((button) => words(button).replace(/\s+/g, ' '))).toEqual(['Open “ Summer ”', 'Open “ Winter ”']);
  buttons[1]!.props.onClick();
  expect(onOpenStory).toHaveBeenCalledExactlyOnceWith(journeys[1]);
});

it('offers nothing where a journey cannot be played', () => {
  const { page } = mount(createElement(MemoryImportSection, { transfer: transfer([saved('a', 'Summer')]) }));
  expect(words(page)).not.toContain('Summer');
});
