import { coordinates, distance, instruction, itinerary, type Location, type Walk } from './itinerary';
import { drawWalk } from './walkMap';
import './directions.css';

const call = async (input: object, signal: AbortSignal) => {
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

export function openDirections(destination?: Location, title?: string) {
  if (document.querySelector('dialog.ci-directions')) return;
  const dialog = node('dialog', '', 'ci-directions');
  dialog.setAttribute('aria-label', 'Walking directions');
  const head = node('div', '', 'wd-head');
  const close = node('button', 'Close');
  head.append(node('h2', 'Walking directions'), close);
  const form = node('form');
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
  let current: Walk;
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
  field('From', from).append(locate);
  field('To', to).append(preview);
  to.value = title || (destination ? destination.lat + ', ' + destination.lon : '');
  dialog.append(
    head,
    form,
    notice,
    choices,
    panel,
    node(
      'small',
      'OsmAnd · © OpenStreetMap contributors · ODbL\nSearch and routes stay on your Hub. Check signs and crossings.',
    ),
  );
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
    if (toggle) toggle.textContent = 'Start walking';
  }
  function reset() {
    stop();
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
  close.onclick = () => dialog.close();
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
    notice.textContent = 'Location unavailable. Enter a starting point to preview the walk.';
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
        if (coords.accuracy > 25) return failedGps();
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
    notice.textContent = tracking ? 'Off route. Recalculating on your Hub…' : 'Calculating on your Hub…';
    const response = await call(
      { op: 'route', lat: start.lat, lon: start.lon, endLat: end.lat, endLon: end.lon },
      signal,
    );
    const walk: Walk = await response.json();
    if (signal.aborted) return;
    current = walk;
    path = itinerary(walk);
    busy = false;
    notice.textContent = tracking ? 'Route updated' : '';
    const summary = node('div', '', 'wd-summary');
    const time = Math.max(1, Math.round(walk.seconds / 60));
    summaryText = node('strong', distance(walk.meters) + ' · ' + time + ' min');
    summary.append(summaryText);
    toggle = node('button', tracking ? 'Stop walking' : 'Start walking', 'wd-primary');
    toggle.onclick = toggleWalk;
    summary.append(toggle);
    cue = node('div', '', 'wd-cue');
    cue.setAttribute('aria-live', 'polite');
    const canvas = node('canvas');
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'Walking route from ' + from.value + ' to ' + to.value);
    list = node('ol');
    list.setAttribute('aria-label', 'Walking steps');
    walk.steps.forEach((step, i) => {
      const row = node('li');
      const { icon, label } = instruction(step);
      row.append(
        node('b', icon),
        node('span', label),
        node('small', i ? distance(path.at[i] - path.at[i - 1]) : 'Start'),
      );
      list.append(row);
    });
    panel.replaceChildren(summary, cue, canvas, list);
    marker = drawWalk(canvas, walk, call, signal);
    if (tracking) follow(start);
  }

  function problem(error: unknown) {
    reset();
    notice.textContent =
      error instanceof Error && error.message === '404'
        ? 'No walk found. Choose two points near paths in the installed region, 10 m to 30 km apart.'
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

  function follow(fix: Location) {
    if (!tracking || busy || document.hidden || !target) return;
    const match = path.locate(fix);
    marker(fix);
    if (match.state === 'off-route') {
      cue.textContent = 'Off route';
      if (Date.now() - lastRetry < 12000) return;
      lastRetry = Date.now();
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
      summaryText.textContent = 'Walk complete';
      list.hidden = true;
      toggle.hidden = true;
      return;
    }
    const { icon, label } = instruction(current.steps[match.index]);
    notice.textContent = 'Walking to ' + to.value;
    const minutes = Math.max(1, Math.round((current.seconds * match.remaining) / current.meters / 60));
    summaryText.textContent = distance(match.remaining) + ' · ' + minutes + ' min left';
    cue.textContent = icon + '  ' + (match.next < 6 ? 'Now' : 'In ' + distance(match.next)) + ' · ' + label;
    const row = list.children[match.index] as HTMLElement;
    row.querySelector('small')!.textContent = distance(match.next);
    if (!row.hasAttribute('aria-current')) {
      for (let i = 0; i < match.index; i++) (list.children[i] as HTMLElement).hidden = true;
      list.querySelector('[aria-current]')?.removeAttribute('aria-current');
      row.setAttribute('aria-current', 'step');
      list.scrollTop = 0;
    }
  }
  function toggleWalk() {
    if (tracking) {
      reset();
      notice.textContent = 'Walk stopped.';
      return;
    }
    if (!navigator.geolocation) return failedGps();
    tracking = true;
    form.hidden = true;
    toggle.textContent = 'Stop walking';
    const { signal } = pending;
    notice.textContent = 'Waiting for a location fix…';
    watch = navigator.geolocation.watchPosition(
      ({ coords }) => {
        if (signal.aborted || document.hidden || !tracking) return;
        if (coords.accuracy > 25) {
          cue.textContent = 'Waiting for more accurate GPS…';
          return;
        }
        follow({ lat: coords.latitude, lon: coords.longitude });
      },
      (error) => {
        if (signal.aborted || !tracking) return;
        if (error.code === 1) failedGps();
        else cue.textContent = 'GPS lost. Waiting for your position…';
      },
      gps,
    );
  }
}
