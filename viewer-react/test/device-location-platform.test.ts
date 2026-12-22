/**
 * What the location feature asks the phone for, with stand-ins for the Capacitor plugins. The
 * rules it follows are in device-location.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  locationAvailable,
  locationPermission,
  nearbyAlertsAvailable,
  onNearbyAlertOpened,
  requestNotificationAccess,
  showNearbyAlert,
  stopEarlierWatch,
  watchDevicePosition,
} from '../src/location/platform.js';
import { nearbyNotice } from '../src/location/logic.js';
import { deleteDeviceData } from '../src/story/deviceData.js';

type States = { location: string; coarseLocation: string };
const both = (state: string): States => ({ location: state, coarseLocation: state });
/** What Android reports once somebody chose Approximate. */
const approximate: States = { location: 'prompt-with-rationale', coarseLocation: 'granted' };

function phone(platform: 'ios' | 'android', now: States, answer: States = now) {
  const listeners = new Map<string, (event: unknown) => void>();
  const geolocation = {
    checkPermissions: vi.fn(async () => now),
    requestPermissions: vi.fn(async () => answer),
    watchPosition: vi.fn(async (_options: unknown, _callback: unknown) => 'watch-1'),
    clearWatch: vi.fn(async () => {}),
  };
  const notifications = {
    requestPermissions: vi.fn(async () => ({ display: 'granted' })),
    createChannel: vi.fn(async () => {}),
    schedule: vi.fn(async (_options: { notifications: Record<string, unknown>[] }) => {}),
    addListener: vi.fn(async (event: string, listener: (event: unknown) => void) => {
      listeners.set(event, listener);
      return { remove: async () => { listeners.delete(event); } };
    }),
  };
  vi.stubGlobal('Capacitor', {
    isNativePlatform: () => true,
    getPlatform: () => platform,
    Plugins: { Geolocation: geolocation, LocalNotifications: notifications },
  });
  return { geolocation, notifications, listeners };
}

afterEach(() => vi.unstubAllGlobals());

describe('asking for location on a phone', () => {
  it('asks only for approximate location to show where somebody is', async () => {
    const { geolocation } = phone('android', both('prompt'), approximate);
    expect(await locationPermission('approximate', true)).toEqual({ access: 'granted', precise: false });
    expect(geolocation.requestPermissions).toHaveBeenCalledWith({ permissions: ['coarseLocation'] });
  });

  it('does not ask again when approximate is enough and already allowed', async () => {
    const { geolocation } = phone('android', approximate);
    expect(await locationPermission('approximate', true)).toEqual({ access: 'granted', precise: false });
    expect(geolocation.requestPermissions).not.toHaveBeenCalled();
  });

  it('asks for precise location for the alerts, and takes approximate as the answer', async () => {
    const { geolocation } = phone('android', approximate, approximate);
    expect(await locationPermission('precise', true)).toEqual({ access: 'granted', precise: false });
    expect(geolocation.requestPermissions).toHaveBeenCalledWith({ permissions: ['location'] });
  });

  it('reports a refusal as one', async () => {
    phone('android', both('prompt'), both('denied'));
    expect(await locationPermission('approximate', true)).toEqual({ access: 'denied', precise: false });
  });

  it('puts no question to anybody who did not just tap the switch', async () => {
    const { geolocation } = phone('android', both('prompt'), both('granted'));
    expect(await locationPermission('approximate', false)).toEqual({ access: 'prompt', precise: false });
    expect(geolocation.requestPermissions).not.toHaveBeenCalled();
  });

  it('says there is no position when location is switched off for the whole phone', async () => {
    const { geolocation } = phone('ios', both('granted'));
    geolocation.checkPermissions.mockRejectedValue(new Error('Location services are not enabled.'));
    expect(await locationPermission('approximate', true)).toEqual({ access: 'unavailable', precise: false });
  });

  it('never watches for more than is allowed, because Android would ask for it', async () => {
    const { geolocation } = phone('android', approximate);
    const stop = await watchDevicePosition(false, () => {}, () => {});
    expect(geolocation.watchPosition.mock.calls[0]![0]).toMatchObject({ enableHighAccuracy: false });
    stop();
    expect(geolocation.clearWatch).toHaveBeenCalledWith({ id: 'watch-1' });
  });
});

// The plugin goes on with a watch when its page is loaded again, or iOS ends the page's process.
describe('a watch whose page has ended', () => {
  beforeEach(() => {
    const stored = new Map<string, string>();
    const storage = {
      get length() { return stored.size; },
      key: (i: number) => [...stored.keys()][i] ?? null,
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => { stored.set(key, value); },
      removeItem: (key: string) => { stored.delete(key); },
    };
    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('sessionStorage', storage);
  });
  const watch = () => watchDevicePosition(true, () => {}, () => {});

  it('is stopped by the next page, once', async () => {
    const { geolocation } = phone('ios', both('granted'));
    await watch();
    await stopEarlierWatch();
    await stopEarlierWatch();
    expect(geolocation.clearWatch.mock.calls).toEqual([[{ id: 'watch-1' }]]);
  });

  it('is stopped while location is off for the whole phone, and does not come back with it', async () => {
    const { geolocation } = phone('ios', both('granted'));
    await watch();
    geolocation.checkPermissions.mockRejectedValue(new Error('Location services are not enabled.'));
    await stopEarlierWatch();
    expect(geolocation.clearWatch).toHaveBeenCalledWith({ id: 'watch-1' });
  });

  it('is found even after "Delete everything", which loads that page', async () => {
    const { geolocation } = phone('ios', both('granted'));
    await watch();
    localStorage.setItem('atlas.my-map', '1');
    await deleteDeviceData();
    expect(localStorage.getItem('atlas.my-map')).toBeNull();
    await stopEarlierWatch();
    expect(geolocation.clearWatch).toHaveBeenCalledWith({ id: 'watch-1' });
  });

  it('is not looked for when it was stopped on its own page', async () => {
    const { geolocation } = phone('ios', both('granted'));
    (await watch())();
    await stopEarlierWatch();
    expect(geolocation.clearWatch).toHaveBeenCalledTimes(1);
  });

  it('brings up no question after a new start, as clearWatch on an iPhone would', async () => {
    const { geolocation } = phone('ios', both('prompt'));
    await watch();
    await stopEarlierWatch();
    expect(geolocation.clearWatch).not.toHaveBeenCalled();
  });

  it('may be gone already, which Android reports as an error', async () => {
    const { geolocation } = phone('android', both('granted'));
    await watch();
    geolocation.clearWatch.mockRejectedValue(new Error('WatchId not found.'));
    await expect(stopEarlierWatch()).resolves.toBeUndefined();
  });
});

describe('a nearby alert on a phone', () => {
  it('carries its memory for the tap, and shows nothing about it', async () => {
    const { notifications } = phone('android', both('granted'));
    await showNearbyAlert('grandma-house', nearbyNotice(), () => {});
    const [alert] = notifications.schedule.mock.calls[0]![0].notifications;
    expect(alert).toMatchObject({ extra: { memoryId: 'grandma-house' }, channelId: 'nearby' });
    expect(`${alert!.title} ${alert!.body}`).not.toContain('grandma');
  });

  it('does not send people to Android’s settings for exact alarms', async () => {
    const { notifications } = phone('android', both('granted'));
    await showNearbyAlert('m1', nearbyNotice(), () => {});
    expect(notifications.schedule.mock.calls[0]![0].notifications[0]).toMatchObject({ isExactNotification: false });
  });

  it('has a channel by the time it is shown, on the one system that has channels', async () => {
    const android = phone('android', both('granted'));
    expect(await requestNotificationAccess()).toBe('granted');
    expect(android.notifications.createChannel).toHaveBeenCalledWith(expect.objectContaining({ id: 'nearby' }));
    const ios = phone('ios', both('granted'));
    expect(await requestNotificationAccess()).toBe('granted');
    expect(ios.notifications.createChannel).not.toHaveBeenCalled();
  });

  it('opens its memory when it is tapped, and not when it is dismissed', async () => {
    const { listeners } = phone('ios', both('granted'));
    const opened: string[] = [];
    const stop = onNearbyAlertOpened((memoryId) => opened.push(memoryId));
    const act = (actionId: string, extra?: object) =>
      listeners.get('localNotificationActionPerformed')?.({ actionId, notification: { id: 1, extra } });
    act('dismiss', { memoryId: 'm1' });
    act('tap');
    expect(opened).toEqual([]);
    act('tap', { memoryId: 'm1' });
    expect(opened).toEqual(['m1']);
    stop();
    await vi.waitFor(() => expect(listeners.size).toBe(0));
  });
});

describe('a nearby alert in a browser', () => {
  it('opens its memory when it is clicked, and brings the page to the front', async () => {
    const made: { onclick?: () => void; close: () => void }[] = [];
    const focus = vi.fn();
    vi.stubGlobal('window', { focus });
    vi.stubGlobal('Notification', class {
      static permission = 'granted';
      onclick?: () => void;
      close = vi.fn();
      constructor() { made.push(this); }
    });
    const opened: string[] = [];
    await showNearbyAlert('m1', nearbyNotice(), (memoryId) => opened.push(memoryId));
    made[0]!.onclick!();
    expect(opened).toEqual(['m1']);
    expect(focus).toHaveBeenCalledOnce();
    expect(made[0]!.close).toHaveBeenCalledOnce();
  });

  it('hears about a click from the service worker, where the page cannot make alerts itself', () => {
    const worker = new EventTarget();
    vi.stubGlobal('navigator', { serviceWorker: worker });
    const opened: string[] = [];
    const stop = onNearbyAlertOpened((memoryId) => opened.push(memoryId));
    const send = (data: unknown) => worker.dispatchEvent(new MessageEvent('message', { data }));
    send({ type: 'something else' });
    send(null);
    send({ nearbyMemory: 'm1' });
    stop();
    send({ nearbyMemory: 'm2' });
    expect(opened).toEqual(['m1']);
  });
});

describe('where the controls are offered', () => {
  const desktop = (userAgent: string) => {
    vi.stubGlobal('isTauri', true);
    vi.stubGlobal('navigator', { userAgent });
  };

  it('is everywhere but the desktop app on macOS and Linux, which refuse location unasked', () => {
    expect(locationAvailable()).toBe(true);
    desktop('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36');
    expect(locationAvailable()).toBe(true);
    desktop('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15');
    expect(locationAvailable()).toBe(false);
    expect(nearbyAlertsAvailable({})).toBe(false);
    desktop('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15');
    expect(locationAvailable()).toBe(false);
  });

  it('leaves the alerts out of a build that asks for that', () => {
    expect(nearbyAlertsAvailable({})).toBe(true);
    expect(nearbyAlertsAvailable({ VITE_ATLAS_NEARBY: 'off' })).toBe(false);
  });
});
