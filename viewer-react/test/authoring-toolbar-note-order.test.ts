/**
 * The panel's half of two fixes:
 *
 *   - A note used to be a two-step process. The text field lived below "Click
 *     the globe to start", so a first-time user read the instruction, clicked,
 *     got refused ("A note needs some text."), and only THEN found the field
 *     they needed to have filled in first. The field now renders above that
 *     instruction, and the instruction itself says what to do next depending
 *     on whether text is already there.
 *   - Measuring between pins needs a visible way to choose it before the
 *     first click, exactly like a marker's address box sits above its
 *     coordinates rather than below — a control discovered only after a click
 *     already went the wrong way is too late to help.
 *
 * Rendered with `react-dom/server`, same as `authoring-toolbar-measure-undo`:
 * no DOM in this workspace, and static markup answers every question here
 * (which control exists, in what order, and what it currently says).
 */
import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  AuthoringToolbar,
  type AuthoringToolbarProps,
} from '../src/authoring/Toolbar.js';
import { createDraft, snapshot } from '../src/authoring/draft.js';
import { DEFAULT_STYLE } from '../src/authoring/style.js';
import { all, mount } from './mount.js';

const noop = () => {};

const render = (props: Partial<AuthoringToolbarProps> = {}): string =>
  renderToStaticMarkup(
    createElement(AuthoringToolbar, {
      mode: 'idle',
      onMode: noop,
      draft: snapshot(createDraft('idle')),
      onFinish: noop,
      onCancel: noop,
      onUndoVertex: noop,
      style: DEFAULT_STYLE,
      onStyle: noop,
      noteText: '',
      onNoteText: noop,
      selection: null,
      onDelete: noop,
      onCaptureCamera: noop,
      ...props,
    }),
  );

describe('something to know before going on', () => {
  it('stands above the tools, and only when there is something', () => {
    const notice = 'Not everything could be kept on this device.';
    const html = render({ notice });
    expect(html).toMatch(/role="alert">.*Not everything could be kept on this device\./);
    expect(html.indexOf(notice)).toBeLessThan(html.indexOf('draw-mode'));
    expect(render()).not.toContain('role="alert"');
  });
});

describe('the address search says what came of it', () => {
  it('shows why there are no rows', () => {
    const html = render({ mode: 'marker', onSearchAddress: noop, onUseAddress: noop, addressNotice: 'No matching places.' });
    expect(html).toContain('role="status">No matching places.</p>');
  });

  it('offers a failed lookup again, and not one that found nothing', () => {
    const pin = { mode: 'marker' as const, draft: { ...snapshot(createDraft('marker')), point: { lat: 1, lon: 2 } }, onFindAddress: noop };
    expect(render({ ...pin, placeState: 'failed' })).toMatch(/could not be looked up.*Find the address/);
    expect(render({ ...pin, placeState: 'none' })).not.toContain('Find the address');
  });
});

describe('a note\'s text field is typed before the click that needs it, not after', () => {
  it('renders the note text field ahead of "Click the globe to start"', () => {
    const html = render({ mode: 'note' });
    const fieldIndex = html.indexOf('Note text');
    const instructionIndex = html.indexOf('the globe');
    expect(fieldIndex).toBeGreaterThan(-1);
    expect(instructionIndex).toBeGreaterThan(-1);
    expect(fieldIndex).toBeLessThan(instructionIndex);
  });

  it('tells the author to type first when the field is still empty', () => {
    const html = render({ mode: 'note', noteText: '' });
    expect(html).toContain('Type the note above, then click the globe to place it.');
    expect(html).not.toContain('Click the globe to place the note.');
  });

  it('says the click will now work, once there is text to place', () => {
    const html = render({ mode: 'note', noteText: 'Found the trailhead marker here.' });
    expect(html).toContain('Click the globe to place the note.');
    expect(html).not.toContain('Type the note above');
  });

  it('carries the typed text into the field\'s value, so it is not lost on re-render', () => {
    const html = render({ mode: 'note', noteText: 'Old bridge, now closed.' });
    expect(html).toContain('value="Old bridge, now closed."');
  });

  it('does not show the inline field for any other tool', () => {
    for (const mode of ['marker', 'line', 'polygon', 'idle'] as const) {
      const html = render({ mode });
      expect(html).not.toContain('Note text');
      expect(html).not.toContain('What happened here?');
    }
  });

  it('keeps the separate "editing a placed note" field working, gated on selection alone', () => {
    // That field is a different control from the inline one above — it edits
    // an already-committed note, reachable with no draw tool armed at all.
    const html = render({
      mode: 'idle',
      selection: {
        kind: 'item',
        id: 'n1',
        item: { id: 'n1', type: 'note', text: 'Existing note', position: { lon: 0, lat: 0 } } as never,
      },
      noteText: 'Existing note',
    });
    expect(html).toContain('Existing note');
  });
});

describe('the selected drawing', () => {
  const selected = (item: object) => render({
    mode: 'idle', selection: { kind: 'item', id: 'draw-polygon-37f93c90', item: { id: 'draw-polygon-37f93c90', ...item } as never },
  });

  it('is named by its title, or by what it is, never by its id', () => {
    const area = selected({ type: 'polygon', positions: [] });
    expect(area).toContain('Selected: <b>area</b>');
    expect(area).not.toContain('37f93c90');
    expect(selected({ type: 'marker', title: 'Desert camp' })).toMatch(/Selected: <b>Desert camp<\/b>(<!-- -->)? · marker/);
  });
});

describe('the Finish button', () => {
  it('is there for a shape that waits for it, and not for a note, which its click places', () => {
    const staged = (mode: 'marker' | 'note') => render({ mode, noteText: 'A note', draft: { ...snapshot(createDraft(mode)), vertexCount: 1, canFinish: true } });
    expect(staged('marker')).toContain('>Finish<');
    expect(staged('note')).not.toContain('>Finish<');
  });
});

describe('a note whose place was chosen before its words', () => {
  const waiting = { ...snapshot(createDraft('note')), vertexCount: 1, canFinish: true, point: { lat: 1, lon: 2 } };

  it('says what is missing, and offers to place it there once it is written', () => {
    const html = render({ mode: 'note', draft: { ...waiting, warning: 'A note needs some text.' } });
    expect(html).toContain('Type the note above. It goes here:');
    expect(html).toMatch(/disabled=""[^>]*>Place note</);
    const written = render({ mode: 'note', draft: waiting, noteText: 'The old boathouse' });
    expect(written).toContain('The note goes here:');
    expect(written).toMatch(/draw-action primary">Place note</);
    expect(render({ mode: 'note', noteText: 'The old boathouse' })).not.toContain('Place note');
  });

  it('is placed with Enter, and Enter alone places none', () => {
    const enter = (props: Partial<AuthoringToolbarProps>, event = {}) => {
      const onFinish = vi.fn();
      const blur = vi.fn();
      const { page, unmount } = mount(createElement(AuthoringToolbar, {
        mode: 'note', onMode: noop, draft: waiting, onFinish, onCancel: noop, onUndoVertex: noop, style: DEFAULT_STYLE,
        onStyle: noop, noteText: 'The old boathouse', onNoteText: noop, selection: null, onDelete: noop, onCaptureCamera: noop, ...props,
      }));
      const field = all(page, 'input').find((input) => input.props.placeholder === 'What happened here?')!;
      field.props.onKeyDown({ key: 'Enter', nativeEvent: {}, currentTarget: { blur }, ...event });
      unmount();
      return [onFinish.mock.calls.length, blur.mock.calls.length];
    };
    expect(enter({})).toEqual([1, 1]);
    expect(enter({ noteText: '  ' })).toEqual([0, 1]);
    expect(enter({ draft: snapshot(createDraft('note')) })).toEqual([0, 1]);
    // This Enter picks a word in the keyboard's list.
    expect(enter({}, { nativeEvent: { isComposing: true } })).toEqual([0, 0]);
  });
});

describe('"click points" measuring is chosen before the first click, not after', () => {
  it('offers a choice between any points and pins while measuring', () => {
    const html = render({ mode: 'measure' });
    expect(html).toContain('Any points');
    expect(html).toContain('Pins');
    expect(html).toContain('Measure between');
  });

  it('marks whichever mode is active', () => {
    const free = render({ mode: 'measure', measureMode: 'free' });
    expect(free).toMatch(/draw-measure-mode-btn active"[^>]*aria-pressed="true"[^>]*>\s*Any points/);

    const points = render({ mode: 'measure', measureMode: 'points' });
    expect(points).toMatch(/draw-measure-mode-btn active"[^>]*aria-pressed="true"[^>]*>\s*Pins/);
  });

  it('describes what a click does, specific to the active mode', () => {
    const draft = { ...snapshot(createDraft('measure')), vertexCount: 0 };
    expect(render({ mode: 'measure', draft, measureMode: 'free' }))
      .toContain('Click two or more points to measure.');
    expect(render({ mode: 'measure', draft, measureMode: 'points' }))
      .toContain('Click two or more pins to measure between them.');
  });

  it('does not offer the toggle for any tool other than measure', () => {
    expect(render({ mode: 'line' })).not.toContain('Measure between');
    expect(render({ mode: 'idle' })).not.toContain('Measure between');
  });
});
