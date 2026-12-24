/** "Remove all" in Import & export deletes what this device keeps, so it asks before it takes several files. */
import { createElement } from 'react';
import { expect, it, vi } from 'vitest';
import { importText } from '../src/interop/importFile.js';
import { InteropPanel } from '../src/interop/InteropPanel.js';
import { all, mount, words, type Node } from './mount.js';

const walk = (name: string) => importText(name, `<gpx><trk><name>${name}</name><trkseg>
  <trkpt lat="1" lon="2"/><trkpt lat="1" lon="3"/></trkseg></trk></gpx>`);
const broken = importText('notes.txt', 'nothing');
const none = () => {};

function open(files: ReturnType<typeof walk>[], kept = true) {
  const onClearImported = vi.fn();
  const { page } = mount(createElement(InteropPanel, {
    open: true, onClose: none, story: null, files, kept, onImported: none, onRemoveFile: none, onClearImported,
    memory: null, onMemoryImported: none,
  }));
  const press = (name: string) => {
    const button = all(page, 'button').find((b: Node) => words(b) === name);
    button!.props.onClick();
  };
  return { page, press, onClearImported };
}

it('asks before several kept files go', async () => {
  const { page, press, onClearImported } = open([walk('may.gpx'), walk('june.gpx'), broken]);
  press('Remove all');
  await vi.waitFor(() => expect(words(page)).toContain('files off your map?'));
  press('Keep them');
  await vi.waitFor(() => expect(words(page)).not.toContain('files off your map?'));
  expect(onClearImported).not.toHaveBeenCalled();
  press('Remove all');
  await vi.waitFor(() => expect(words(page)).toContain('files off your map?'));
  press('Remove all files');
  expect(onClearImported).toHaveBeenCalledOnce();
});

it.each([
  ['one file', [walk('may.gpx')], true],
  ['files that could not be read', [broken, importText('b.txt', '?')], true],
  ['files that are not kept', [walk('may.gpx'), walk('june.gpx')], false],
])('does not ask for %s', (_what, files, kept) => {
  const { press, onClearImported } = open(files, kept);
  press('Remove all');
  expect(onClearImported).toHaveBeenCalledOnce();
});
