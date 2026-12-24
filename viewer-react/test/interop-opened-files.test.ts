/** What Import & export says about the files that somebody opened, and where. */
import { createElement } from 'react';
import type { Story } from '@companion-atlas/story';
import { describe, expect, it, vi } from 'vitest';
import { importText } from '../src/interop/importFile.js';
import { InteropPanel } from '../src/interop/InteropPanel.js';
import { exportStoryWithReport } from '../src/interop/memoryTransfer.js';
import { resolveImportedStory } from '../src/interop/useImported.js';
import { all, mount, settle, words } from './mount.js';

vi.mock('../src/interop/memoryTransfer.js', async (original) => ({ ...await original<object>(), exportStoryWithReport: vi.fn() }));

const walk = importText('may.gpx', `<gpx><trk><name>May</name><trkseg>
  <trkpt lat="1" lon="2"/><trkpt lat="1" lon="3"/></trkseg></trk></gpx>`);
const broken = importText('notes.txt', 'nothing');
const none = () => {};
const NOT_KEPT = 'not kept after you close or reload Atlas';

function panel(files: (typeof walk)[], kept: boolean, inJourney = false) {
  const { page, unmount } = mount(createElement(InteropPanel, {
    open: true, onClose: none, story: null, files, kept, inJourney, onImported: none, onRemoveFile: none, onClearImported: none,
    memory: { url: 'https://ci.example/graphql', token: 't' }, onMemoryImported: none,
  }));
  const said = words(page);
  unmount();
  return said;
}

/** The panel over a connected Memory, with its export. */
function exporting(story: Story, files: (typeof walk)[], onFilesSaved: (files: readonly (typeof walk)[]) => void) {
  const { page, unmount } = mount(createElement(InteropPanel, {
    open: true, onClose: none, story, files, onImported: none, onRemoveFile: none, onClearImported: none,
    memory: { url: 'https://ci.example/graphql', token: 't' }, onMemoryImported: none, onFilesSaved,
  }));
  const save = async (failed: { id: string; reason: string }[], warnings: string[] = []) => {
    vi.mocked(exportStoryWithReport).mockResolvedValueOnce({
      ok: true, mediaEventIds: [], placeIds: [], skipped: [], failed, lossy: [], warnings,
    });
    all(page, 'button').find((button) => words(button) === 'Export to Memory')!.props.onClick();
    await settle();
  };
  return { save, unmount };
}

describe('files opened in Atlas', () => {
  it('are named right under the button, before the long form for a Memory', () => {
    const said = panel([broken], false);
    const [button, file, memory] = ['Choose files', 'notes.txt', 'Import from Memory'].map((text) => said.indexOf(text));
    expect(button).toBeGreaterThan(-1);
    expect(file).toBeGreaterThan(button!);
    expect(memory).toBeGreaterThan(file!);
  });

  it('come with a warning where Atlas does not keep them', () => {
    expect(panel([walk], false)).toContain(NOT_KEPT);
    expect(panel([walk], true)).not.toContain(NOT_KEPT);
    // Nothing is lost of a file that could not be read.
    expect(panel([broken], false)).not.toContain(NOT_KEPT);
  });

  it('can be exported outside a journey only, which has nothing of them', () => {
    expect(panel([walk], false)).toContain('Export story JSON below');
    const playing = panel([walk], false, true);
    expect(playing).toContain(NOT_KEPT);
    expect(playing).toContain('go back to all memories first');
    expect(playing).not.toContain('Export story JSON below');
  });

  it('are waited for before a map kept on this device leaves Atlas', () => {
    const map: Story = { schema: 'companion.atlas/story@1', id: 'local-imports', title: 'My map', scenes: [], items: walk.items };
    const exports = (story: Story | null) => {
      const { page, unmount } = mount(createElement(InteropPanel, {
        open: true, onClose: none, story, files: [], kept: true, onImported: none, onRemoveFile: none, onClearImported: none,
        memory: null, onMemoryImported: none,
      }));
      const seen = [words(page).includes('Loading your files…'),
        ...all(page, 'button').filter((button) => words(button).startsWith('Export')).map((button) => button.props.disabled)];
      unmount();
      return seen;
    };
    expect(exports(null)).toEqual([true, true, true]);
    expect(exports(map)).toEqual([false, false, false]);
  });

  it('are kept once their Memory has all of them', async () => {
    const story: Story = { schema: 'companion.atlas/story@1', id: 'trip', title: 'Trip', scenes: [], items: walk.items };
    const onFilesSaved = vi.fn();
    const told = importText('trip.json', JSON.stringify({ ...story, scenes: [{ id: 'one', title: 'One', description: 'We left early.' }] }));
    expect(told.story?.scenes).toHaveLength(1);
    const { save, unmount } = exporting(story, [walk, told], onFilesSaved);
    await save([{ id: 'may', reason: 'No room' }]);
    await save([], ['Only the first 499 of 800 items fit in one save.']);
    expect(onFilesSaved).not.toHaveBeenCalled();
    await save([]);
    // The words of a scene do not go to Memory with its places.
    expect(onFilesSaved).toHaveBeenCalledWith([walk]);
    unmount();

    const saved = { ...walk, saved: true };
    expect(panel([saved], false)).not.toContain(NOT_KEPT);
    expect(panel([saved, importText('june.gpx', '<gpx><wpt lat="1" lon="2"><name>June</name></wpt></gpx>')], false)).toContain(NOT_KEPT);
    expect([[walk], [saved]].map((files) => resolveImportedStory(story, false, files).unsavedFiles)).toEqual([true, false]);
  });

  it('are not taken for saved when a journey went to Memory, which has only its own stops', async () => {
    const journey: Story = { schema: 'companion.atlas/story@1', id: 'scrapbook', title: 'Weekend', scenes: [{ id: 'sb-one', title: 'One' }] };
    const onFilesSaved = vi.fn();
    const { save, unmount } = exporting(journey, [walk], onFilesSaved);
    await save([]);
    expect(onFilesSaved.mock.calls.flat(2)).toEqual([]);
    unmount();
  });
});
