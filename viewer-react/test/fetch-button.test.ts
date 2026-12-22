import { createElement as h, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FetchButton } from '../src/ui/FetchButton.js';
import { all, mount, words, type Node } from './mount.js';

afterEach(() => vi.unstubAllGlobals());

/** A section that shows its answer in the place of the button. */
let answer: (found: boolean) => void;
let press: ReturnType<typeof vi.fn>;
function Lookup({ busy }: { busy: boolean }) {
  const [found, setFound] = useState(false);
  answer = setFound;
  return h('section', { tabIndex: -1 }, found ? h('p', null, 'Rain') : h(FetchButton, { busy, onPress: press, children: 'Look up' }));
}
const open = (busy = false) => {
  press = vi.fn();
  const { page } = mount(h(Lookup, { busy }));
  const [section] = all(page, 'section');
  const [button] = all(page, 'button');
  const focus = vi.fn();
  (button as Node & { closest: unknown }).closest = (type: string) => type === 'section' ? { focus } : null;
  return { page, section, button, focus };
};

describe('a button that fetches something', () => {
  it('can keep the keyboard focus while it waits, and asks once', () => {
    const { button } = open(true);
    expect(button.props.disabled).toBeUndefined();
    expect(button.props['aria-disabled']).toBe(true);
    button.props.onClick?.();
    expect(press).not.toHaveBeenCalled();
    open().button.props.onClick();
    expect(press).toHaveBeenCalledTimes(1);
  });

  it('hands the focus to its section when the answer takes its place', async () => {
    const { page, button, focus } = open();
    vi.stubGlobal('document', { activeElement: button });
    answer(true);
    await vi.waitFor(() => expect(words(page)).toBe('Rain'));
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it('leaves the focus where it is when somebody has gone on', async () => {
    const { page, focus } = open();
    vi.stubGlobal('document', { activeElement: {} });
    answer(true);
    await vi.waitFor(() => expect(words(page)).toBe('Rain'));
    expect(focus).not.toHaveBeenCalled();
  });
});
