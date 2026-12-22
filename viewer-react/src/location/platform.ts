/**
 * The device edge of the location feature.
 *
 * Inside the phone apps this uses their Capacitor plugins (native/bridge.ts). In
 * a browser it uses the Web APIs. Nothing here keeps a position or sends one. The
 * rules live in ./logic.ts.
 */
import { isDesktopShell, nativePlatform, nativePlugin } from '../native/bridge.js';
import {
  devicePositionFrom,
  locationAccessFromState,
  locationPermissionFrom,
  notificationAccessFromState,
  notificationIdFor,
  statusForGeolocationError,
  type DevicePosition,
  type LocationPermission,
  type LocationStatus,
  type NearbyNotice,
  type NotificationAccess,
  type PositionFix,
} from './logic.js';

type PermissionStates = Record<'location' | 'coarseLocation', string>;

/** The slice of @capacitor/geolocation the viewer calls. */
interface CapGeolocation {
  checkPermissions(): Promise<PermissionStates>;
  requestPermissions(options: { permissions: string[] }): Promise<PermissionStates>;
  watchPosition(
    options: { enableHighAccuracy?: boolean; maximumAge?: number; timeout?: number },
    callback: (position: PositionFix | null, error?: unknown) => void,
  ): Promise<string>;
  clearWatch(options: { id: string }): Promise<void>;
}

interface AlertTap {
  actionId: string;
  notification: { extra?: { memoryId?: unknown } };
}

/** The slice of @capacitor/local-notifications the viewer calls. */
interface CapLocalNotifications {
  requestPermissions(): Promise<{ display: string }>;
  createChannel(channel: { id: string; name: string; importance: number }): Promise<void>;
  schedule(options: {
    notifications: Array<{
      id: number;
      title: string;
      body: string;
      channelId: string;
      isExactNotification: boolean;
      extra: { memoryId: string };
    }>;
  }): Promise<unknown>;
  addListener(
    event: 'localNotificationActionPerformed',
    listener: (tap: AlertTap) => void,
  ): Promise<{ remove(): Promise<void> }>;
}

const geolocationPlugin = () => nativePlugin<CapGeolocation>('Geolocation');
const notificationsPlugin = () => nativePlugin<CapLocalNotifications>('LocalNotifications');

/** Alerts under a name of their own in Android's settings, at its usual level of notice. */
const CHANNEL = { id: 'nearby', name: 'Nearby memory alerts', importance: 3 } as const;

/**
 * Whether this app can read a position at all. The desktop app's web view asks on Windows. On
 * macOS and Linux it refuses without asking, so there the controls are left out.
 */
export function locationAvailable(): boolean {
  return !isDesktopShell() || navigator.userAgent.includes('Windows');
}

/**
 * Whether this build offers nearby alerts, the one feature that needs a precise position.
 * `VITE_ATLAS_NEARBY=off` leaves them out, for a store that does not allow that permission
 * (viewer-react/mobile/README.md has the line for the Android manifest).
 */
export function nearbyAlertsAvailable(
  env: Record<string, string | undefined> = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {},
): boolean {
  return locationAvailable() && env.VITE_ATLAS_NEARBY?.trim().toLowerCase() !== 'off';
}

/**
 * What the person allows. With `ask`, the phone puts the question to them if they have not
 * answered it. Only a tap may do that. An approximate position is enough to show where they are,
 * so precise is asked for only when nearby alerts are switched on. Android 12 and later put these
 * as two questions, other phones as one.
 *
 * On the web nothing can be checked in advance. The browser shows its prompt
 * when the watch starts and reports a refusal as error code 1, so this reports
 * 'granted' and lets the watch decide.
 */
export async function locationPermission(need: 'approximate' | 'precise', ask: boolean): Promise<LocationPermission> {
  const geolocation = geolocationPlugin();
  if (!geolocation) {
    const offered = typeof navigator !== 'undefined' && 'geolocation' in navigator;
    return { access: offered ? 'granted' : 'unavailable', precise: offered };
  }
  const name = need === 'precise' ? 'location' : 'coarseLocation';
  try {
    const states = await geolocation.checkPermissions();
    if (!ask || locationAccessFromState(states[name]) !== 'prompt') return locationPermissionFrom(states);
    return locationPermissionFrom(await geolocation.requestPermissions({ permissions: [name] }));
  } catch {
    // Location services switched off at the OS level make the check throw.
    return { access: 'unavailable', precise: false };
  }
}

/**
 * Where the next page finds the watch that runs now. It is not an `atlas.` name, because "Delete
 * everything" removes those just before it loads that page.
 */
const WATCH_KEY = 'atlas-running-watch';

/** Note the running watch, or null when there is none. Returns the one noted before. */
function noteWatch(id: string | null): string | null {
  try {
    const before = localStorage.getItem(WATCH_KEY);
    if (id === null) localStorage.removeItem(WATCH_KEY);
    else localStorage.setItem(WATCH_KEY, id);
    return before;
  } catch { return null; }
}

/**
 * Stop a watch that an earlier page left on. The plugin goes on with it after the page is loaded
 * again, or iOS has ended the page's process, and only its id stops it.
 */
export async function stopEarlierWatch(): Promise<void> {
  const geolocation = geolocationPlugin();
  const id = noteWatch(null);
  if (!geolocation || !id) return;
  // While the question is open nothing runs, and on an iPhone clearWatch would bring it up.
  if ((await locationPermission('approximate', false)).access === 'prompt') return;
  // Android refuses an id from before the app was started.
  await geolocation.clearWatch({ id }).catch(() => undefined);
}

/**
 * Start watching the device position. Resolves to the function that stops the
 * watch. `onFix` receives each usable fix; `onError` receives the status a
 * failure means. The platform decides when to stop reporting, so the caller
 * owns the restart.
 *
 * `precise` must be what the person allows. Android asks again when a watch wants
 * more, and an iPhone gives a position 3 km wide when it wants less. Foreground use
 * only, so the battery cost is bounded by the time the app is open.
 */
export async function watchDevicePosition(
  precise: boolean,
  onFix: (position: DevicePosition) => void,
  onError: (status: LocationStatus) => void,
): Promise<() => void> {
  const options = { enableHighAccuracy: precise, maximumAge: 5_000, timeout: 30_000 };
  const geolocation = geolocationPlugin();
  if (geolocation) {
    const id = await geolocation.watchPosition(options, (position, error) => {
      if (position) {
        const fix = devicePositionFrom(position);
        if (fix) onFix(fix);
        return;
      }
      onError(statusForGeolocationError(error));
    });
    noteWatch(id);
    return () => {
      noteWatch(null);
      void geolocation.clearWatch({ id });
    };
  }
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    onError('unavailable');
    return () => {};
  }
  const id = navigator.geolocation.watchPosition(
    (position) => {
      const fix = devicePositionFrom(position);
      if (fix) onFix(fix);
    },
    (error) => onError(statusForGeolocationError(error)),
    options,
  );
  return () => navigator.geolocation.clearWatch(id);
}

function webNotificationAccess(permission: NotificationPermission): NotificationAccess {
  if (permission === 'granted') return 'granted';
  if (permission === 'denied') return 'denied';
  return 'prompt';
}

/**
 * Ask for notification access. Called only from the "Nearby memories" tap. The
 * first call is made before any await, so the browser sees it as the tap itself.
 */
export async function requestNotificationAccess(): Promise<NotificationAccess> {
  const notifications = notificationsPlugin();
  try {
    if (notifications) {
      const access = notificationAccessFromState((await notifications.requestPermissions()).display);
      if (access === 'granted' && nativePlatform() === 'android') await notifications.createChannel(CHANNEL);
      return access;
    }
    if (typeof Notification === 'undefined') return 'unsupported';
    return webNotificationAccess(await Notification.requestPermission());
  } catch {
    // The request failed, so nothing was granted or refused. Stay off without
    // reporting it as a block.
    return 'prompt';
  }
}

/**
 * Show one nearby alert now. Native: a local notification with no schedule,
 * which the plugin fires at once. Web: a Notification, or the service worker's
 * showNotification where the page cannot make one (Chromium on Android).
 *
 * Tapping it calls `opened` where the page made it. Everywhere else the tap
 * arrives through `onNearbyAlertOpened`.
 */
export async function showNearbyAlert(
  memoryId: string,
  notice: NearbyNotice,
  opened: (memoryId: string) => void,
): Promise<void> {
  const id = notificationIdFor(memoryId);
  const notifications = notificationsPlugin();
  if (notifications) {
    await notifications.schedule({
      notifications: [{
        id,
        title: notice.title,
        body: notice.body,
        channelId: CHANNEL.id,
        extra: { memoryId },
        // The default asks for exact alarms. The app has no such permission, and Android would
        // open its settings page for it at every alert.
        isExactNotification: false,
      }],
    });
    return;
  }
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  const options = { body: notice.body, tag: String(id), data: { memoryId } };
  try {
    const alert = new Notification(notice.title, options);
    alert.onclick = () => {
      window.focus();
      alert.close();
      opened(memoryId);
    };
    return;
  } catch {
    // Fall through to the service worker.
  }
  const registration = await navigator.serviceWorker?.getRegistration();
  await registration?.showNotification(notice.title, options);
}

/**
 * Hear which memory a tapped alert was about. The phone apps hold on to a tap that started the
 * app until something listens. On the web the service worker (public/sw.js) passes it on.
 */
export function onNearbyAlertOpened(opened: (memoryId: string) => void): () => void {
  const open = (memoryId: unknown) => { if (typeof memoryId === 'string') opened(memoryId); };
  const notifications = notificationsPlugin();
  if (notifications) {
    const listener = notifications.addListener('localNotificationActionPerformed', ({ actionId, notification }) => {
      // iOS reports a dismissed alert here too.
      if (actionId === 'tap') open(notification.extra?.memoryId);
    });
    return () => { void listener.then((l) => l.remove()); };
  }
  const worker = typeof navigator === 'undefined' ? undefined : navigator.serviceWorker;
  const hear = ({ data }: MessageEvent) => open(data?.nearbyMemory);
  worker?.addEventListener('message', hear);
  return () => worker?.removeEventListener('message', hear);
}
