import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onPressOutside } from '../src/ui/pressOutside.js';

/** A page whose events come from `target`, which is a button or the globe. */
function page() {
  const listeners = new EventTarget();
  const fire = (type: string, target: object, extra: object = {}) => {
    const event = new Event(type);
    Object.defineProperty(event, 'target', { value: target });
    listeners.dispatchEvent(Object.assign(event, extra));
  };
  vi.stubGlobal('window', {
    addEventListener: listeners.addEventListener.bind(listeners),
    removeEventListener: listeners.removeEventListener.bind(listeners),
  });
  return { press: (target: object, pointerType: string) => fire('pointerdown', target, { pointerType }), click: (target: object) => fire('click', target) };
}
const button = { closest: () => ({}) };
const globe = { closest: () => null };
const panel = { closest: () => ({}) };

describe('pressing outside an open panel', () => {
  let screen: ReturnType<typeof page>;
  let close: ReturnType<typeof vi.fn<() => void>>;
  let stop: () => void;
  beforeEach(() => {
    screen = page();
    close = vi.fn<() => void>();
    stop = onPressOutside(target => (target as object) === panel, close);
  });
  afterEach(() => { stop(); vi.unstubAllGlobals(); });

  it('closes with the press for a mouse, and for a finger on the globe', () => {
    screen.press(button, 'mouse');
    expect(close).toHaveBeenCalledTimes(1);
    screen.press(globe, 'touch');
    expect(close).toHaveBeenCalledTimes(2);
  });

  // An iPhone drops the tap when the panel closes, and the map's controls return, before it.
  it.each(['touch', 'pen'])('waits for the tap when a %s presses a button', (pointer) => {
    screen.press(button, pointer);
    expect(close).not.toHaveBeenCalled();
    screen.click(button);
    expect(close).toHaveBeenCalledTimes(1);
    screen.click(button);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('leaves the panel open for a press inside, also after one that slid off a button', () => {
    screen.press(button, 'touch');
    screen.press(panel, 'touch');
    screen.click(panel);
    expect(close).not.toHaveBeenCalled();
  });

  it('does nothing more once it is stopped', () => {
    screen.press(button, 'touch');
    stop();
    screen.click(button);
    screen.press(globe, 'touch');
    expect(close).not.toHaveBeenCalled();
  });
});
