/**
 * "Show my location" and "Nearby memories" as the viewer runs them, on a phone made of stand-ins
 * for the Capacitor plugins. The rules they follow are in device-location.test.ts.
 */
import { createElement, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocatedMemory } from '../src/location/logic.js';
import { useDeviceLocation, type DeviceLocation } from '../src/location/useDeviceLocation.js';
import { mount } from './mount.js';

vi.mock('cesium', () => ({}));
vi.mock('../src/renderers/pinVisibility.js', () => ({ bindPinVisibility() {} }));

const here = { lat: 51.5, lon: 0 };
const OFF = 'Your position is not available right now.';

/** Location as a whole, and what the person allows Atlas. */
const phone = { on: true, allowed: 'granted' };
const permissions = async () => {
  if (!phone.on) throw new Error('Location services are not enabled.');
  return { location: phone.allowed, coarseLocation: phone.allowed };
};
let watches = 0;
const geolocation = {
  checkPermissions: vi.fn(permissions),
  requestPermissions: vi.fn(async () => { await permissions(); phone.allowed = 'granted'; return permissions(); }),
  watchPosition: vi.fn(async (_options: unknown, callback: (position: unknown) => void) => {
    setTimeout(() => callback({ coords: { latitude: here.lat, longitude: here.lon, accuracy: 15 } }));
    return `watch-${(watches += 1)}`;
  }),
  clearWatch: vi.fn(async (_options: { id: string }) => {}),
};
interface Alert { title: string; body: string; extra: { memoryId: string } }
const notifications = {
  requestPermissions: async () => ({ display: 'granted' }),
  createChannel: async () => {},
  schedule: vi.fn(async (_options: { notifications: Alert[] }) => {}),
  addListener: async () => ({ remove: async () => {} }),
};
const alerts = () => notifications.schedule.mock.calls.flatMap(([options]) => options.notifications);

const pages: { unmount: () => void }[] = [];
/** Opens a page, which can be left the way a crash leaves it: with nothing cleaned up. */
function open(memories: LocatedMemory[] = []) {
  const now = {} as DeviceLocation & { setMemories: (memories: LocatedMemory[]) => void };
  pages.push(mount(createElement(() => {
    const [known, setMemories] = useState(memories);
    Object.assign(now, useDeviceLocation({ viewer: null, memories: known }), { setMemories });
    return null;
  })));
  return now;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.clearAllMocks();
  Object.assign(phone, { on: true, allowed: 'granted' });
  const stored = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => { stored.set(key, value); },
    removeItem: (key: string) => { stored.delete(key); },
  });
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
  vi.stubGlobal('Capacitor', {
    isNativePlatform: () => true,
    getPlatform: () => 'ios',
    Plugins: { Geolocation: geolocation, LocalNotifications: notifications },
  });
});
afterEach(() => {
  for (const page of pages.splice(0)) page.unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('nearby alerts', () => {
  const delivery = (id: number): LocatedMemory => ({ id: `delivery-${id}`, title: 'Delivery', lat: here.lat + id * 1e-5, lon: here.lon });

  it('announce everything at one address once, and open the nearest', async () => {
    const page = open([3, 1, 2].map(delivery));
    page.toggleNearby();
    await vi.waitFor(() => expect(alerts()).toHaveLength(1));
    expect(alerts()[0]).toMatchObject({ body: '3 memories are within 300 m of you.', extra: { memoryId: 'delivery-1' } });

    // The others were announced with it, so only a new one is news.
    page.setMemories([1, 2, 3, 4].map(delivery));
    await vi.waitFor(() => expect(alerts()).toHaveLength(2));
    expect(alerts()[1]).toMatchObject({ body: 'A memory is within 300 m of you.', extra: { memoryId: 'delivery-4' } });
  });
});

describe('location that is switched off for the whole phone', () => {
  it('is noticed when it comes back, without another tap', async () => {
    phone.on = false;
    const page = open();
    page.toggleLocating();
    await vi.waitFor(() => expect(page.note).toBe(OFF));
    // The first try after this one finds it off as well.
    await vi.advanceTimersByTimeAsync(5_000);
    phone.on = true;
    await vi.advanceTimersByTimeAsync(5_000);
    await vi.waitFor(() => expect(page.position).toMatchObject(here));
    expect(page.note).toBeNull();
  });

  it.each([['toggleLocating' as const], ['toggleNearby' as const]])(
    'leaves the question for when it is back on, after %s', async (toggle) => {
      Object.assign(phone, { on: false, allowed: 'prompt' });
      const page = open();
      page[toggle]();
      await vi.waitFor(() => expect(page.note).toBe(OFF));
      phone.on = true;
      await vi.advanceTimersByTimeAsync(5_000);
      await vi.waitFor(() => expect(page.position).toMatchObject(here));
      expect(geolocation.requestPermissions).toHaveBeenCalledWith({ permissions: ['coarseLocation'] });
    },
  );
});

describe('a page that ended with the switch on', () => {
  it('has its watch stopped by the next page, whose switch is off', async () => {
    const first = open();
    first.toggleLocating();
    await vi.waitFor(() => expect(first.position).not.toBeNull());
    const id = await geolocation.watchPosition.mock.results[0]!.value as string;
    expect(geolocation.clearWatch).not.toHaveBeenCalled();

    const next = open();
    await vi.waitFor(() => expect(geolocation.clearWatch).toHaveBeenCalledWith({ id }));
    expect(next.locating).toBe(false);
    expect(geolocation.watchPosition).toHaveBeenCalledTimes(1);
  });
});
