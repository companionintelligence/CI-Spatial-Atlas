/**
 * The share section only promises what it can deliver.
 *
 * Sharing moved out of the top bar and into the Import & export panel, and the
 * the first version offered an embed in its explanatory copy unconditionally.
 *
 * That is false in exactly the state this panel is most used in. A view backed
 * by Companion Memory cannot be embedded: the credentials are stripped on the
 * way out (they have to be), so a reader would get the bundled sample instead,
 * and `shareLink` refuses with `private-source` before it even parses the URL —
 * `embed-ui.test.ts` pins that the snippet, the size presets and the "Copy
 * embed code" button are all absent in that case. So a connected author was
 * being offered embed code and getting a paragraph explaining why there is
 * none.
 *
 * The entry opens a Share sheet; it does not copy until the reader presses
 * Copy there. A private Memory view also cannot put its data in the link.
 */
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { InteropPanel, type InteropPanelProps } from '../src/interop/InteropPanel.js';

const noop = () => {};

const panel = (props: Partial<InteropPanelProps> = {}): string =>
  renderToStaticMarkup(createElement(InteropPanel, {
    open: true,
    onClose: noop,
    story: null,
    files: [],
    onImported: noop,
    onRemoveFile: noop,
    onClearImported: noop,
    memory: null,
    onMemoryImported: noop,
    onShare: noop,
    ...props,
  } as InteropPanelProps));

const CONNECTED = { url: 'https://ci.example/graphql', token: 't' };

describe('a story that can be embedded', () => {
  it('opens sharing without claiming it has already copied anything', () => {
    const html = panel();
    expect(html).toContain('Share this view');
    expect(html).toContain('Share map position and time');
    expect(html).not.toContain('Copy a link');
  });
});

describe('the KML export', () => {
  const story = (parts: object) => ({ schema: 'companion.atlas/story@1', id: 's', title: 'Days', scenes: [], items: [], ...parts }) as never;
  const scenes = [{ id: 'a', title: 'Arrival', camera: { location: { lat: 43.2, lon: 5.4 } } }];
  const place = { id: 'p', type: 'marker', title: 'Harbor', position: { lat: 43.2, lon: 5.4 } };
  const off = /<button class="atlas-btn" disabled="">(?:(?!<\/button>).)*Export KML/;

  it('is not offered for a story that has only scenes, and says why', () => {
    const html = panel({ story: story({ scenes }) });
    expect(html).toMatch(off);
    expect(html).toContain('made of scenes, which KML can’t hold');
    const mixed = panel({ story: story({ scenes, items: [place] }) });
    expect(mixed).not.toMatch(off);
    expect(mixed).toContain('KML for Google Earth, without scenes');
  });
});

describe('a memory-backed story, which cannot be embedded', () => {
  it('does not offer an iframe it will refuse to produce', () => {
    const html = panel({ memory: CONNECTED });
    expect(html).toContain('Share this view');
    expect(html).not.toMatch(/iframe/);
  });

  it('labels the button for what it will actually do', () => {
    const html = panel({ memory: CONNECTED });
    expect(html).toContain('Share map position and time');
    expect(html).not.toContain('Copy a link');
  });

  it('still offers the link and explains that private memories are excluded', () => {
    const html = panel({ memory: CONNECTED });
    expect(html).toMatch(/Share map position and time/i);
    expect(html).toMatch(/private memories/i);
  });
});

describe('when sharing is off for the session', () => {
  it('renders no share section at all', () => {
    // `chrome.share` false — AtlasApp withholds `onShare`, so the button cannot
    // open a panel the chrome policy never mounted.
    const html = panel({ onShare: undefined });
    expect(html).not.toContain('Share this view');
    // …and the rest of the panel is untouched.
    expect(html).toContain('Bring data in');
  });
});
