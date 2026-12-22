/**
 * React wiring for "Show my location" and "Nearby memories".
 *
 * The rules are in ./logic.ts and the device calls in ./platform.ts. This file
 * joins them to the viewer: the position watch, the foreground-only rule, the
 * marker on the globe, and the nearby alerts. Positions stay in memory.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import * as Cesium from 'cesium';
import { bindPinVisibility } from '../renderers/pinVisibility.js';
import {
  locationNote,
  nearbyMemories,
  nearbyNotice,
  notifyNote,
  statusForLocationAccess,
  statusForNotificationAccess,
  takeUnannounced,
  tooRoughForNearby,
  type DevicePosition,
  type LocatedMemory,
  type LocationStatus,
  type NotifyStatus,
} from './logic.js';
import {
  locationPermission,
  onNearbyAlertOpened,
  requestNotificationAccess,
  showNearbyAlert,
  stopEarlierWatch,
  watchDevicePosition,
} from './platform.js';

/** How long to wait before starting a stopped watch again. */
const RETRY_MS = 5_000;

/** How long the reason alerts stayed off is shown, over the map. */
const NOTIFY_NOTE_MS = 12_000;

const NO_MEMORIES: readonly LocatedMemory[] = [];

/** Foreground means the page is visible. Read on demand, never at import. */
const inForeground = (): boolean =>
  typeof document === 'undefined' || document.visibilityState !== 'hidden';

export interface DeviceLocation {
  /** "Show my location" is on. */
  locating: boolean;
  /** "Nearby memories" is on. Only ever true while `locating` is. */
  nearby: boolean;
  /** The last fix. Held in memory; never stored, logged or sent. */
  position: DevicePosition | null;
  /** A short message for the top bar, or null. */
  note: string | null;
  toggleLocating: () => void;
  toggleNearby: () => void;
}

export function useDeviceLocation({
  viewer,
  memories = NO_MEMORIES,
  onFirstFix,
  onAlertOpened,
}: {
  viewer: Cesium.Viewer | null;
  memories?: readonly LocatedMemory[];
  /** The first fix after location was switched on. */
  onFirstFix?: (at: DevicePosition) => void;
  /** They tapped an alert about this memory, and it is on the map. */
  onAlertOpened?: (memoryId: string) => void;
}): DeviceLocation {
  const [locating, setLocating] = useState(false);
  const [nearby, setNearby] = useState(false);
  const [position, setPosition] = useState<DevicePosition | null>(null);
  const [status, setStatus] = useState<LocationStatus>('off');
  const [notify, setNotify] = useState<NotifyStatus>('off');
  const [openedAlert, setOpenedAlert] = useState<string | null>(null);
  // Counts the times the watch has to start again with what the person now allows.
  const [restarts, setRestarts] = useState(0);
  // Memory ids already announced this session. A ref because nothing renders from it.
  const announced = useRef(new Set<string>());
  const locatingRef = useRef(locating);
  locatingRef.current = locating;
  // A pending notification prompt must not switch alerts on after location was
  // turned off while it was open. Each "location off" starts a new epoch.
  const asking = useRef(false);
  const epoch = useRef(0);
  // Set by a tap and used once, so coming back to the app never brings the question up again.
  const mayAsk = useRef(false);
  const awaitingFirstFix = useRef(false);
  const firstFix = useRef(onFirstFix);
  firstFix.current = onFirstFix;

  useEffect(() => { void stopEarlierWatch(); }, []);

  // The watch runs only while location is on AND the page is in the foreground.
  useEffect(() => {
    if (!locating) return undefined;
    let live = true;
    let starting = false;
    let stop: (() => void) | null = null;
    let retry: number | null = null;

    const halt = () => {
      const stopWatch = stop;
      stop = null;
      stopWatch?.();
    };
    const cancelRetry = () => {
      if (retry !== null) window.clearTimeout(retry);
      retry = null;
    };
    const startLater = () => {
      retry ??= window.setTimeout(() => {
        retry = null;
        void start();
      }, RETRY_MS);
    };

    const start = async (): Promise<void> => {
      if (!live || stop || starting || !inForeground()) return;
      starting = true;
      try {
        const ask = mayAsk.current;
        mayAsk.current = false;
        const { access, precise } = await locationPermission('approximate', ask);
        if (!live) return;
        const next = statusForLocationAccess(access);
        if (next !== 'waiting') {
          setStatus(next);
          if (next === 'unavailable') {
            // Location is off for the whole phone, so nobody was asked yet.
            mayAsk.current = ask;
            startLater();
          }
          return;
        }
        if (!inForeground()) return;
        setStatus('waiting');
        const stopWatch = await watchDevicePosition(
          precise,
          (fix) => {
            // A fix that lands after the page went to the background is dropped.
            if (!live || !inForeground()) return;
            setPosition(fix);
            setStatus('tracking');
            if (!awaitingFirstFix.current) return;
            awaitingFirstFix.current = false;
            firstFix.current?.(fix);
          },
          (failure) => {
            if (!live || !inForeground()) return;
            setStatus(failure);
            halt();
            // A denial is the user's answer, so it waits for the next tap. Any
            // other failure is retried, because the platform can stop a watch on
            // its own (iOS clears it after a timeout).
            if (failure !== 'denied') startLater();
          },
        );
        if (!live || !inForeground()) {
          stopWatch();
          return;
        }
        stop = stopWatch;
      } finally {
        starting = false;
      }
    };

    const onVisibility = () => {
      if (inForeground()) {
        void start();
      } else {
        cancelRetry();
        halt();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    void start();

    return () => {
      live = false;
      document.removeEventListener('visibilitychange', onVisibility);
      cancelRetry();
      halt();
    };
  }, [locating, restarts]);

  // Nearby alerts: each memory at most once per session, and only in the foreground. One alert
  // counts them all and opens the nearest, because dozens can lie at one address.
  const tooRough = nearby && position !== null && tooRoughForNearby(position);
  useEffect(() => {
    if (!nearby || !position || tooRough || !inForeground()) return;
    const fresh = takeUnannounced(announced.current, nearbyMemories(position, memories));
    if (!fresh[0]) return;
    showNearbyAlert(fresh[0].id, nearbyNotice(fresh.length), setOpenedAlert).catch((error: unknown) => {
      console.warn('[atlas] could not show a nearby alert', error);
    });
  }, [nearby, position, tooRough, memories]);

  useEffect(() => {
    if (notify === 'off' || notify === 'on') return undefined;
    const timer = window.setTimeout(() => setNotify('off'), NOTIFY_NOTE_MS);
    return () => window.clearTimeout(timer);
  }, [notify]);

  // A tap can start the app, so its memory waits here for the map and the memories to load.
  useEffect(() => onNearbyAlertOpened(setOpenedAlert), []);
  useEffect(() => {
    if (openedAlert === null || !viewer || !memories.some(({ id }) => id === openedAlert)) return;
    setOpenedAlert(null);
    onAlertOpened?.(openedAlert);
  }, [openedAlert, viewer, memories, onAlertOpened]);

  // The marker: one data source for the viewer's lifetime. The dot is shown only
  // while there is a fix, so an idle globe carries an empty source and nothing else.
  const marker = useRef<{ source: Cesium.CustomDataSource; dot: Cesium.Entity } | null>(null);
  useEffect(() => {
    if (!viewer || viewer.isDestroyed()) return undefined;
    const source = new Cesium.CustomDataSource('atlas-device');
    const dot = source.entities.add({
      id: 'device:position',
      show: false,
      point: {
        pixelSize: 12,
        color: Cesium.Color.DODGERBLUE,
        outlineColor: Cesium.Color.WHITE,
        outlineWidth: 2,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
      ellipse: {
        semiMajorAxis: 1,
        semiMinorAxis: 1,
        material: Cesium.Color.DODGERBLUE.withAlpha(0.18),
        heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
      },
    });
    source.show = false;
    bindPinVisibility(source, viewer.scene);
    marker.current = { source, dot };
    // dataSources.add resolves on a microtask while remove() is synchronous, so
    // the removal waits for the add, as the memory layer does.
    const added = viewer.dataSources.add(source);
    return () => {
      marker.current = null;
      void added.then((d) => {
        if (!viewer.isDestroyed()) viewer.dataSources.remove(d ?? source, true);
      });
    };
  }, [viewer]);

  useEffect(() => {
    const current = marker.current;
    if (!current || !viewer || viewer.isDestroyed()) return;
    const { dot } = current;
    if (!position) {
      current.source.show = false;
    } else {
      dot.position = new Cesium.ConstantPositionProperty(
        Cesium.Cartesian3.fromDegrees(position.lon, position.lat),
      );
      current.source.show = true;
      const ring = dot.ellipse;
      if (ring) {
        const radius = Math.max(position.accuracyMetres ?? 0, 5);
        ring.semiMajorAxis = new Cesium.ConstantProperty(radius);
        ring.semiMinorAxis = new Cesium.ConstantProperty(radius);
        ring.show = new Cesium.ConstantProperty(position.accuracyMetres !== null);
      }
    }
    // The viewer does not render on a timer, so ask for the frame that shows this.
    viewer.scene.requestRender();
  }, [viewer, position]);

  const switchOn = useCallback((ask: boolean) => {
    mayAsk.current = ask;
    awaitingFirstFix.current = true;
    setStatus('requesting');
    setLocating(true);
  }, []);

  const toggleLocating = useCallback(() => {
    if (locating) {
      // Nearby alerts need a position, so they stop with location.
      epoch.current += 1;
      setLocating(false);
      setNearby(false);
      setPosition(null);
      return;
    }
    switchOn(true);
  }, [locating, switchOn]);

  const toggleNearby = useCallback(() => {
    if (nearby) {
      setNearby(false);
      return;
    }
    if (asking.current) return;
    asking.current = true;
    const startedIn = epoch.current;
    // Notification access is requested here, from the tap, and nowhere else. The
    // request is made before any await, so the browser sees the tap itself.
    void requestNotificationAccess().then(async (notifications) => {
      const next = statusForNotificationAccess(notifications);
      setNotify(next);
      if (next !== 'on') return;
      const { access, precise } = await locationPermission('precise', true);
      if (startedIn !== epoch.current) return;
      if (access === 'granted' && !precise) setNotify('approximate');
      setNearby(precise);
      // Location goes on whatever they allowed: the map can show an approximate position, and a
      // refusal has a note to show.
      if (locatingRef.current) setRestarts((n) => n + 1);
      // Nobody was asked while location is off for the whole phone.
      else switchOn(access === 'unavailable');
    }).finally(() => { asking.current = false; });
  }, [nearby, switchOn]);

  return {
    locating,
    nearby,
    position,
    note: locationNote(locating ? status : 'off') ?? notifyNote(tooRough ? 'approximate' : notify),
    toggleLocating,
    toggleNearby,
  };
}
