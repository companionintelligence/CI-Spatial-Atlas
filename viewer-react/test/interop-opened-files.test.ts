/** What Import & export says about the files that somebody opened, and where. */
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { importText } from '../src/interop/importFile.js';
import { InteropPanel } from '../src/interop/InteropPanel.js';
import { mount, words } from './mount.js';

const walk = importText('may.gpx', `<gpx><trk><name>May</name><trkseg>
  <trkpt lat="1" lon="2"/><trkpt lat="1" lon="3"/></trkseg></trk></gpx>`);
const broken = importText('notes.txt', 'nothing');
const none = () => {};
const NOT_KEPT = 'not kept after you close or reload Atlas';

function panel(files: (typeof walk)[], kept: boolean) {
  const { page, unmount } = mount(createElement(InteropPanel, {
    open: true, onClose: none, story: null, files, kept, onImported: none, onRemoveFile: none, onClearImported: none,
    memory: { url: 'https://ci.example/graphql', token: 't' }, onMemoryImported: none,
  }));
  const said = words(page);
  unmount();
  return said;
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
});
