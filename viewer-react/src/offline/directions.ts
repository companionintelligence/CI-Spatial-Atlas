import { coordinates, distance, instruction, itinerary, type Location, type Route, type Profile } from './itinerary';
import { drawRoute } from './routeMap';
import { announcement, LocalVoice, narration, type Clip } from './voice';
import { deviceMaps } from './deviceMaps';
import { deviceAudio, supported } from './deviceStore';
import { showDrivingMaps, type ShellDrive } from './nativeDrive';
import './directions.css';

const hubCall = async (input: object, signal: AbortSignal) => {
  const response = await fetch('/offline-maps/navigation', {
    method: 'POST',
    mode: 'same-origin',
    redirect: 'error',
    cache: 'no-store',
    signal,
    headers: { 'Content-Type': 'application/json', 'X-CI-Navigation': '1' },
    body: JSON.stringify(input),
  });
  if (!response.ok) throw new Error(String(response.status));
  return response;
};

function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', name = '') {
  const el = document.createElement(tag);
  el.textContent = text;
  el.className = name;
  return el;
}

type Place = { properties: Record<string, string>; geometry: { coordinates: [number, number] } };
const gps = { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 };

export function openDirections(destination?: Location, title?: string, standalone = false) {
  if (document.querySelector('dialog.ci-directions')) return;
  const dialog = node('dialog', '', 'ci-directions');
  dialog.setAttribute('aria-label', 'Offline directions');
  const head = node('div', '', 'wd-head');
  const close = node('button', 'Close');
  head.append(node('h2', standalone ? document.title.replace('Companion ', '') : 'Offline directions'), close);
  const shell = (window as { Capacitor?: { getPlatform?(): string; Plugins?: { OfflineDrive?: ShellDrive } } }).Capacitor;
  const platform = standalone ? undefined : shell?.getPlatform?.();
  const driver = platform === 'android' || platform === 'ios' ? shell?.Plugins?.OfflineDrive : undefined;
  if (platform === 'ios' && location.protocol === 'capacitor:' && !supported()) {
    close.onclick = () => dialog.close();
    dialog.onclose = () => dialog.remove();
    dialog.onkeydown = (event) => event.stopPropagation();
    dialog.append(head);
    showDrivingMaps(dialog, driver, destination, title);
    return;
  }
  const form = node('form');
  const modes = node('div', '', 'wd-modes');
  modes.setAttribute('role', 'group');
  modes.setAttribute('aria-label', 'Travel mode');
  const pedestrian = node('button', 'Walk'),
    car = node('button', 'Drive');
  pedestrian.type = car.type = 'button';
  modes.append(pedestrian, car);
  const credit = node('small');
  const maps = deviceMaps(standalone, () => {
    reset();
    origin = undefined;
    from.value = '';
    target = undefined;
    to.value = '';
    showSource();
  });
  const call = (body: object, signal: AbortSignal) =>
    maps.offline() ? maps.request(body, signal) : hubCall(body, signal);
  function showSource() {
    credit.textContent =
      (maps.offline() ? 'OsmAnd road data' : 'OsmAnd') +
      ' · © OpenStreetMap contributors · ODbL\nSearch and routes stay on ' +
      (maps.offline() ? 'this device.' : 'your Hub.') +
      ' Follow local signs and restrictions.';
  }
  showSource();
  form.append(modes);
  const audio = node('div', '', 'wd-audio');
  const mute = node('button', 'Voice on'),
    repeat = node('button', 'Repeat');
  const audioStatus = node('small');
  audioStatus.setAttribute('role', 'status');
  audio.append(mute, repeat, audioStatus);
  let spoken = true,
    profile: Profile = 'pedestrian';
  let narrate = narration(),
    latest: Location | undefined,
    clips: Clip[] = [];
  let lost = false;
  let lossTimer: number | undefined;
  const player = new LocalVoice(() => {
    spoken = false;
    audioStatus.textContent = 'Voice unavailable. Follow the screen.';
    voiceControls();
  });
  function voiceControls() {
    mute.textContent = spoken ? 'Voice on' : 'Voice off';
    mute.setAttribute('aria-pressed', String(spoken));
    repeat.hidden = !tracking;
    repeat.disabled = !spoken || !clips.length;
  }
  function say(next: Clip[], play = true, afterReroute = false) {
    clips = next;
    voiceControls();
    if (spoken && play) void player.speak(() => clips, afterReroute);
  }
  mute.onclick = () => {
    spoken = !spoken;
    audioStatus.textContent = '';
    if (!spoken) player.close();
    else if (tracking) {
      player.enable(maps.offline() ? deviceAudio : undefined);
      if (clips.length) void player.speak(() => clips);
    }
    voiceControls();
  };
  repeat.onclick = () => {
    if (tracking && spoken) void player.speak(() => clips);
  };
  function selectMode(value: Profile) {
    if (value !== profile) reset();
    profile = value;
    car.setAttribute('aria-pressed', String(profile === 'car'));
    pedestrian.setAttribute('aria-pressed', String(profile === 'pedestrian'));
    if (!panel.childElementCount)
      notice.textContent =
        profile === 'car'
          ? 'Choose a destination near a road. Set up your drive while parked.'
          : 'Search the downloaded region or enter latitude, longitude.';
  }
  pedestrian.onclick = () => selectMode('pedestrian');
  car.onclick = () => selectMode('car');
  const notice = node('p', 'Search the downloaded region or enter latitude, longitude.', 'wd-status');
  notice.setAttribute('role', 'status');
  const choices = node('div', '', 'wd-choices');
  const panel = node('section');
  const from = node('input'),
    to = node('input');
  const preview = node('button', 'Find route', 'wd-primary');
  const locate = node('button', 'Use GPS');
  locate.type = 'button';
  let origin: Location | undefined,
    target = destination;
  let watch: number | undefined;
  let pending = new AbortController();
  let tracking = false,
    busy = false,
    lastRetry = 0;
  let path: ReturnType<typeof itinerary>;
  let marker: (p: Location) => void;
  let current: Route;
  let summaryText: HTMLElement;
  let cue: HTMLElement;
  let toggle: HTMLButtonElement;
  let list: HTMLOListElement;

  function field(name: string, input: HTMLInputElement) {
    const row = node('div', '', 'wd-row');
    input.placeholder = 'Place or coordinates';
    input.maxLength = 120;
    input.required = true;
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.setAttribute('aria-label', name);
    row.append(node('span', name), input);
    form.append(row);
    return row;
  }
  selectMode('pedestrian');
  voiceControls();
  field('From', from).append(locate);
  field('To', to).append(preview);
  form.append(maps.panel);
  // The native driver owns its GPS, voice and route. Never leave
  // a parallel WebView watch or audio player running after a handoff.
  if (driver) {
    void driver.available().then(({ enabled }) => {
      if (!enabled || !dialog.isConnected) return;
      const launch = node('button', 'Drive with screen locked', 'wd-primary');
      launch.type = 'button';
      launch.onclick = async () => {
        if (tracking || busy) return;
        const format = (p: Location | undefined, field: HTMLInputElement) =>
          p ? p.lat + ', ' + p.lon : field.value === 'My position' ? '' : field.value;
        const args = { origin: format(origin, from), destination: format(target, to) };
        reset();
        try {
          await driver.open(args);
          dialog.close();
        } catch {
          notice.textContent = 'Could not open offline driving. Check the installed map.';
        }
      };
      form.append(launch);
    }).catch(() => {});
  }
  to.value = title || (destination ? destination.lat + ', ' + destination.lon : '');
  dialog.append(head, form, audio, notice, choices, panel, credit);
  document.body.append(dialog);
  dialog.showModal();

  // Losing permission also clears any fix previously inserted in the form.
  let permission: PermissionStatus | undefined;
  const changed = () => {
    if (permission?.state !== 'granted' && (tracking || from.value === 'My position')) failedGps();
  };
  navigator.permissions
    ?.query({ name: 'geolocation' })
    .then((state) => {
      if (dialog.isConnected) {
        permission = state;
        state.addEventListener('change', changed);
      }
    })
    .catch(() => {});
  function stop() {
    tracking = false;
    if (watch !== undefined) navigator.geolocation.clearWatch(watch);
    watch = undefined;
    form.hidden = false;
    latest = undefined;
    window.clearTimeout(lossTimer);
    clips = [];
    lost = false;
    voiceControls();
  }
  function reset() {
    stop();
    player.close();
    pending.abort();
    pending = new AbortController();
    busy = false;
    lastRetry = 0;
    preview.disabled = false;
    choices.replaceChildren();
    panel.replaceChildren();
    notice.textContent = '';
  }
  function dispose() {
    maps.close();
    reset();
    permission?.removeEventListener('change', changed);
    document.removeEventListener('visibilitychange', visibility);
    window.removeEventListener('pagehide', dispose);
    dialog.remove();
  }
  function visibility() {
    if (document.hidden) {
      reset();
      origin = undefined;
      from.value = '';
      notice.textContent = 'Directions paused. Choose a starting point to continue.';
    }
  }
  close.onclick = () => {
    reset();
    dialog.close();
  };
  dialog.oncancel = () => reset();
  dialog.onclose = dispose;
  window.addEventListener('pagehide', dispose);
  document.addEventListener('visibilitychange', visibility);
  dialog.onkeydown = (e) => e.stopPropagation();
  from.oninput = () => {
    reset();
    origin = undefined;
  };
  to.oninput = () => {
    reset();
    target = undefined;
  };

  function failedGps() {
    reset();
    origin = undefined;
    from.value = '';
    notice.textContent = 'Location unavailable. Enter a starting point to preview the route.';
  }
  locate.onclick = () => {
    reset();
    origin = undefined;
    from.value = '';
    if (!navigator.geolocation) return failedGps();
    const { signal } = pending;
    notice.textContent = 'Finding your position…';
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (signal.aborted) return;
        if (!(coords.accuracy >= 0 && coords.accuracy <= 25)) return failedGps();
        origin = { lat: coords.latitude, lon: coords.longitude };
        from.value = 'My position';
        notice.textContent = '';
        to.focus();
      },
      () => {
        if (!signal.aborted) failedGps();
      },
      gps,
    );
  };

  async function choose(input: HTMLInputElement, signal: AbortSignal) {
    const response = await call({ op: 'api', q: input.value.trim(), lang: 'en', limit: 6 }, signal);
    const { features }: { features: Place[] } = await response.json();
    if (signal.aborted) return;
    notice.textContent = features.length
      ? input === from
        ? 'Choose a starting point'
        : 'Choose a destination'
      : 'No match in the installed region. Try coordinates.';
    for (const { properties: p, geometry } of features) {
      const [lon, lat] = geometry.coordinates;
      const label =
        [p.name, p.street, p.housenumber, p.city].filter((s, i, all) => s && all.indexOf(s) === i).join(' · ') ||
        lat + ', ' + lon;
      const option = node('button', label);
      option.onclick = () => {
        input.value = label;
        if (input === from) origin = { lat, lon };
        else target = { lat, lon };
        form.requestSubmit();
      };
      choices.append(option);
    }
  }

  async function plan(start: Location, end: Location, signal: AbortSignal) {
    busy = true;
    maps.panel.open = false;
    const source = maps.offline() ? 'this device' : 'your Hub';
    notice.textContent = (tracking ? 'Off route. Recalculating on ' : 'Calculating on ') + source + '…';
    const response = await call(
      { op: 'route', profile, lat: start.lat, lon: start.lon, endLat: end.lat, endLon: end.lon },
      signal,
    );
    const route: Route = await response.json();
    if (signal.aborted) return;
    if (route.profile !== profile || route.engine !== (maps.offline() ? 'OsmAnd graph' : 'OsmAnd'))
      throw new Error('Unexpected route');
    current = route;
    path = itinerary(route);
    narrate = narration();
    busy = false;
    notice.textContent = tracking ? 'Route updated' : '';
    const summary = node('div', '', 'wd-summary');
    const time = Math.max(1, Math.round(route.seconds / 60));
    summaryText = node('strong', distance(route.meters) + ' · ' + time + ' min');
    summary.append(summaryText);
    const driving = profile === 'car';
    toggle = node(
      'button',
      tracking ? (driving ? 'Stop driving' : 'Stop walking') : driving ? 'Start driving' : 'Start walking',
      'wd-primary',
    );
    toggle.onclick = toggleTrip;
    summary.append(toggle);
    cue = node('div', '', 'wd-cue');
    cue.setAttribute('aria-live', 'polite');
    const canvas = node('canvas');
    canvas.setAttribute('role', 'img');
    canvas.setAttribute(
      'aria-label',
      (driving ? 'Driving' : 'Walking') + ' route from ' + from.value + ' to ' + to.value,
    );
    list = node('ol');
    list.setAttribute('aria-label', driving ? 'Driving steps' : 'Walking steps');
    route.steps.forEach((step, i) => {
      const row = node('li');
      const { icon, label } = instruction(step, profile);
      row.append(
        node('b', icon),
        node('span', label),
        node('small', i ? distance(path.at[i] - path.at[i - 1]) : 'Start'),
      );
      list.append(row);
    });
    panel.replaceChildren(summary, cue, canvas, list);
    marker = drawRoute(canvas, route, call, signal);
    // Reroutes can finish several fixes later. Never guide using the stale origin.
    if (tracking) {
      if (latest) follow(latest, true);
      else cue.textContent = 'Waiting for an accurate location…';
    }
  }

  function problem(error: unknown) {
    reset();
    notice.textContent =
      error instanceof Error && error.message === '404'
        ? profile === 'car'
          ? 'No drive found. Choose two points near roads in the installed region, 10 m to 200 km apart.'
          : 'No walk found. Choose two points near paths in the installed region, 10 m to 30 km apart.'
        : maps.offline()
          ? 'Device map unavailable. Check your download. No online route was requested.'
          : 'Local service unavailable. Check the regional map and routing service on your Hub.';
  }
  form.onsubmit = async (event) => {
    event.preventDefault();
    reset();
    const { signal } = pending;
    preview.disabled = true;
    try {
      origin ??= coordinates(from.value);
      target ??= coordinates(to.value);
      if (!origin || !target) await choose(!origin ? from : to, signal);
      else await plan(origin, target, signal);
    } catch (e) {
      if (!signal.aborted) problem(e);
    } finally {
      if (!signal.aborted) preview.disabled = false;
    }
  };

  function follow(fix: Location, afterReroute = false) {
    if (!tracking || busy || document.hidden || !target) return;
    const match = path.locate(fix);
    marker(fix);
    if (match.state === 'off-route') {
      cue.textContent = 'Off route';
      say([]);
      if (Date.now() - lastRetry < 12000) return;
      lastRetry = Date.now();
      say(['reroute']);
      const { signal } = pending;
      void plan(fix, target, signal).catch((e) => {
        if (!signal.aborted) problem(e);
      });
      return;
    }
    if (match.state === 'arrived') {
      stop();
      cue.textContent = 'Arrived near ' + to.value;
      notice.textContent = 'Location tracking stopped.';
      summaryText.textContent = profile === 'car' ? 'Drive complete' : 'Walk complete';
      say(['arrive']);
      list.hidden = true;
      toggle.hidden = true;
      return;
    }
    const step = current.steps[match.index];
    const { icon, label } = instruction(step, profile);
    const prompt = announcement(step, match.next, profile, fix.speed ?? 0);
    // Let a short recalculation prompt finish unless the next turn is imminent.
    say(prompt.clips, narrate(match.index, prompt.phase), afterReroute && prompt.phase !== 'turn');
    notice.textContent = (profile === 'car' ? 'Driving to ' : 'Walking to ') + to.value;
    const minutes = Math.max(1, Math.round((current.seconds * match.remaining) / current.meters / 60));
    summaryText.textContent = distance(match.remaining) + ' · ' + minutes + ' min left';
    cue.textContent =
      icon + '  ' + (match.next < (profile === 'car' ? 10 : 6) ? 'Now' : 'In ' + distance(match.next)) + ' · ' + label;
    const row = list.children[match.index] as HTMLElement;
    row.querySelector('small')!.textContent = distance(match.next);
    if (!row.hasAttribute('aria-current')) {
      for (let i = 0; i < match.index; i++) (list.children[i] as HTMLElement).hidden = true;
      list.querySelector('[aria-current]')?.removeAttribute('aria-current');
      row.setAttribute('aria-current', 'step');
      list.scrollTop = 0;
    }
  }
  function waitForGps() {
    latest = undefined;
    cue.textContent = 'Waiting for an accurate location…';
    if (lost) return;
    lost = true;
    say([]);
    // Silence the old turn immediately, but ignore momentary receiver resets.
    lossTimer = window.setTimeout(() => {
      if (tracking && lost) say(['lost']);
    }, 900);
  }
  function toggleTrip() {
    if (tracking) {
      reset();
      notice.textContent = 'Guidance stopped.';
      return;
    }
    if (!navigator.geolocation) return failedGps();
    tracking = true;
    form.hidden = true;
    toggle.textContent = profile === 'car' ? 'Stop driving' : 'Stop walking';
    if (spoken) player.enable(maps.offline() ? deviceAudio : undefined);
    voiceControls();
    const { signal } = pending;
    notice.textContent = 'Waiting for a location fix…';
    watch = navigator.geolocation.watchPosition(
      ({ coords }) => {
        if (signal.aborted || document.hidden || !tracking) return;
        if (!(coords.accuracy >= 0 && coords.accuracy <= 25)) return waitForGps();
        window.clearTimeout(lossTimer);
        if (lost) narrate = narration();
        lost = false;
        latest = { lat: coords.latitude, lon: coords.longitude, speed: coords.speed ?? 0 };
        follow(latest);
      },
      (error) => {
        if (signal.aborted || !tracking) return;
        if (error.code === 1) failedGps();
        else waitForGps();
      },
      gps,
    );
  }
}
