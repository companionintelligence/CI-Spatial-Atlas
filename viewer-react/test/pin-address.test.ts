/**
 * A pin can mark somebody's home. Its position goes to a public geocoder only
 * when the person asks for the address, and no finer than an address needs.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinAddress, type PinAddress } from '../src/authoring/pinAddress.js';

const home = { lat: 64.146612, lon: -21.942634 };
const church = {
  features: [{
    geometry: { coordinates: [-21.9426, 64.1466] },
    properties: { name: 'Hallgrímskirkja', city: 'Reykjavík', country: 'Iceland' },
  }],
};

let calls: string[];
let answer: (body: unknown) => void;
let shown: PinAddress;
let pin: ReturnType<typeof createPinAddress>;

beforeEach(() => {
  calls = [];
  vi.stubGlobal('fetch', vi.fn((url: string) => {
    calls.push(url);
    return new Promise((resolve) => { answer = (body) => resolve({ ok: true, json: async () => body }); });
  }));
  shown = { label: '', state: 'idle' };
  pin = createPinAddress((next) => { shown = next; });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the address of a pin', () => {
  it('sends nothing when a pin is dropped, moved or removed', () => {
    pin.follow(home);
    pin.follow({ ...home, lat: 10 });
    pin.follow(null);
    expect(calls).toEqual([]);
    expect(shown.state).toBe('idle');
  });

  it('sends the place to four decimals once the address is asked for', async () => {
    pin.follow(home);
    const finding = pin.find();
    expect(shown.state).toBe('looking');
    const { searchParams } = new URL(calls[0]!);
    expect([searchParams.get('lat'), searchParams.get('lon')]).toEqual(['64.1466', '-21.9426']);
    answer(church);
    await finding;
    expect(shown).toEqual({ label: 'Hallgrímskirkja, Reykjavík, Iceland', state: 'found' });
  });

  it('says so when there is no address', async () => {
    pin.follow(home);
    const finding = pin.find();
    answer({ features: [] });
    await finding;
    expect(shown).toEqual({ label: '', state: 'none' });
  });

  it('can be asked again after a lookup that did not work', async () => {
    pin.follow(home);
    vi.stubGlobal('fetch', async () => { throw new Error('offline'); });
    await pin.find();
    expect(shown).toEqual({ label: '', state: 'failed' });
    vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => church }));
    await pin.find();
    expect(shown.state).toBe('found');
  });

  it('never puts an old address on a pin that has moved', async () => {
    pin.follow(home);
    const finding = pin.find();
    pin.follow({ ...home, lat: 10 });
    answer(church);
    await finding;
    expect(shown).toEqual({ label: '', state: 'idle' });
  });

  it('keeps the name of a place picked from the address search', () => {
    pin.adopt({ ...home, label: 'Hallgrímskirkja' });
    // The pin arrives there a moment later.
    pin.follow({ ...home });
    expect(shown).toEqual({ label: 'Hallgrímskirkja', state: 'found' });
    pin.rename('The church');
    expect(shown.label).toBe('The church');
    pin.follow(null);
    expect(shown).toEqual({ label: '', state: 'idle' });
    expect(calls).toEqual([]);
  });

  it('stops looking when lookups are switched off', async () => {
    pin.follow(home);
    const finding = pin.find();
    pin.stop();
    answer(church);
    await finding;
    expect(shown.state).toBe('idle');
  });
});
