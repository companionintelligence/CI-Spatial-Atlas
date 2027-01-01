import { AccessError, NotAvailable, StaleSelection, openReview, readVisitFile, type Comparison, type Identity, type Observation, type Pair, type Visit, type VisitHeading } from './review.js';
import { usesUploadTime, visitTiming } from './reviewTime.js';
import { listenForReview, sourceOrigin, type Selection } from './handoff.js';
import { byteLimit, layerPause, layerPeriod, readPublicLayer, type PublicLayer } from './publicLayer.js';
import { orbitView } from '../room-replay/orbit.js';
import type { AlignedPoint, Alignment } from './visitAlignment.js';
import { watchLeaving } from './leaving.js';
import { nativePlatform } from '../native/bridge.js';
import { reviewGeometry, reviewPoints } from './reviewPoints.js';
import './explorer.css';

/** Shared, transient view. The host supplies sign-in, navigation and its own map. */
export interface ExplorerOptions {
  identity: () => Promise<Identity | null>;
  linked: Pair | null;
  peer: 'Atlas' | 'Compass';
  showMap: (host: HTMLElement, point: NonNullable<Observation['earth']>, signal: AbortSignal, layer?: PublicLayer) => Promise<void>;
  mapLabel: string;
  mapNote: string;
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

function button(name: string, handler: () => void) {
  const b = element('button', name);
  b.type = 'button';
  b.onclick = handler;
  return b;
}

/**
 * A field for one file. Android greys out files whose type it does not know, like .geojson, so there the list is open and
 * the reader says which file it cannot use.
 */
function fileField(accept: string) {
  const file = element('input');
  file.type = 'file';
  if (nativePlatform() !== 'android') file.accept = accept;
  return file;
}

const date = (v: VisitHeading) => (usesUploadTime(v) ? 'Uploaded ' : 'Captured ') +
  v.observedAt.replace('T', ' ').replace(/(?:\.000)?Z$/, ' UTC');
const changeText = {
  moved: 'Moved',
  within_error: 'Below movement threshold',
  unverified: 'Comparison unverified',
  only_before: 'Recorded on the earlier visit only',
  only_after: 'Recorded on the later visit only',
};
const metres = (m: number) => m.toLocaleString(undefined, { maximumFractionDigits: 3 }) + ' m';
const uncertainty = (m: number | null) => m === null ? 'accuracy unknown' : '±' + metres(m);

const gap = (m: number) => m < 1 ? (100 * m).toLocaleString(undefined, { maximumFractionDigits: 1 }) + ' cm' : metres(m);

function alignmentNote({ mode, inliers, matched, rmsM, points }: Alignment) {
  if (mode === 'shared') {
    const unknown = points.filter(p => p.uncertaintyM === null).length;
    return 'Shared room frame · ' + matched + ' matched' +
      (unknown ? ' · ' + unknown + ' with unknown accuracy. These gaps cannot confirm movement.' : '');
  }
  if (mode === 'automatic') return 'Automatic alignment · ' + inliers + ' of ' + matched +
    ' landmarks agree · RMS fit error ' + gap(rmsM!) + '. Estimated gaps need review. The reference landmarks may also have shifted.';
  if (mode === 'ambiguous') return 'Separate room frames. Landmarks disagree, so no overlay or distances are shown.';
  return 'Separate room frames. To align these visits, confirm at least four matching landmarks spread around the room.';
}

// Absolute component lengths in the displayed frame. The bar scale is shared
// across all objects, including vertical gaps invisible in the floor plan.
function gapDetails(point: AlignedPoint, maximum: number, automatic: boolean) {
  const box = element('div');
  box.className = 'sr-gap';
  const { a, b, distanceM, status, uncertaintyM } = point;
  if (!b || distanceM === null) return box;
  box.append(element('strong', (automatic ? 'Estimated gap · ' : 'Position gap · ') + gap(distanceM)));
  for (const [i, axis] of ['X', 'Y', 'Z'].entries()) {
    const length = Math.abs(a[i] - b[i]);
    const row = element('div', axis);
    const track = element('span');
    const bar = element('i');
    bar.style.width = (maximum ? 100 * length / maximum : 0) + '%';
    track.append(bar);
    row.append(track, gap(length));
    box.append(row);
  }
  if (status === 'estimated') box.append(element('small', 'Review this difference. This object was excluded from the fit.'));
  if (uncertaintyM === null) box.append(element('small', 'Accuracy unknown. A gap alone cannot establish movement.'));
  else if (!automatic) box.append(element('small', 'Combined position error · ' + gap(uncertaintyM)));
  return box;
}

function roomLabel(v: VisitHeading) {
  return v.placeName === v.roomName ? v.roomName : v.placeName + ' / ' + v.roomName;
}

function visitLabel(v: VisitHeading) {
  return roomLabel(v) + ' · ' + date(v) + ' · rev ' + v.revision;
}

// Explicit signed-in reads only. No coordinates, route, public layer, file or
// opener receives this selection. Clearing the host also retires pending reads.
function privateViewer(host: HTMLElement, read: Awaited<ReturnType<typeof openReview>>, active: () => boolean, signal: AbortSignal) {
  const panel = element('details');
  const name = element('label', 'Place ID from Companion Memory');
  const input = element('input');
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.maxLength = 36;
  name.append(input);
  const status = element('p');
  status.setAttribute('role', 'status');
  const results = element('div');
  let request = 0;
  let expiry: ReturnType<typeof setTimeout>;
  const clear = () => {
    request++;
    clearTimeout(expiry);
    results.replaceChildren();
    status.textContent = '';
  };
  const open = async () => {
    clear();
    const id = request;
    status.textContent = 'Checking access…';
    try {
      const place = await read.viewer(input.value.trim());
      if (!active() || id !== request) return;
      status.textContent = place.name + ' · Revision ' + place.revision + (place.simulated ? ' · Simulation' : '');
      const search = element('input');
      search.type = 'search';
      search.autocomplete = 'off';
      const label = element('label', 'Exact label or alias');
      label.append(search);
      const list = element('div');
      results.append(label, list);
      const normalize = (value: string) => value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
      const draw = (offset = 0) => {
        const query = normalize(search.value);
        const rows = place.objects.filter(o => !query || [o.label, ...o.aliases].some(alias => normalize(alias) === query));
        list.replaceChildren(element('p', !rows.length ? 'No matching reviewed object.'
          : query && rows.length > 1 ? 'Multiple objects match. Check their evidence in Memory.'
          : rows.length === 1 ? '1 reviewed object' : rows.length + ' reviewed objects'));
        for (const row of rows.slice(offset, offset + 20)) {
          const item = element('p', row.label);
          if (row.aliases.length) item.append(element('small', 'Also called · ' + row.aliases.join(', ')));
          const last = row.lastSeenRoom;
          item.append(element('small', last
            ? 'Last seen in ' + last.room + ' · ' + new Date(last.capturedAt).toLocaleString()
            : 'Last room unknown'));
          list.append(item);
        }
        if (offset) list.append(button('Previous objects', () => draw(offset - 20)));
        if (rows.length > offset + 20) list.append(button('Next objects', () => draw(offset + 20)));
      };
      search.oninput = () => draw();
      draw();
      expiry = setTimeout(() => {
        clear();
        status.textContent = 'Read again to check access and refresh this Place.';
      }, 30000);
    } catch {
      if (active() && id === request)
        status.textContent = 'Place unavailable. Check the ID, sign in directly and ask the owner for spatial access.';
    }
  };
  input.oninput = clear;
  panel.ontoggle = () => { if (!panel.open) clear(); };
  signal.addEventListener('abort', clear, { once: true });
  panel.append(element('summary', 'Private Place viewer'),
    element('p', 'Paste the ID from Scanned Places. Labels and last-seen rooms clear after 30 seconds.'),
    name, button('Read Place', () => void open()), status, results);
  host.append(panel);
}

function picker(host: HTMLElement, read: Awaited<ReturnType<typeof openReview>>, compare: (pair: Pair) => void,
  fail: (e: unknown) => void, active: () => boolean) {
  const before = element('select');
  const after = element('select');
  const first = element('label', 'Visit A');
  const last = element('label', 'Visit B');
  first.append(before);
  last.append(after);
  const windows = element('div');
  windows.className = 'sr-pickers';
  windows.append(first, last);
  const summary = element('p');
  summary.setAttribute('role', 'status');
  const submit = button('Compare visits', () => {
    const left = visits.get(before.value);
    const right = visits.get(after.value);
    if (left && right) compare({ before: left.visitId, after: right.visitId,
      revisions: { before: left.revision, after: right.revision } });
  });
  const visits = new Map<string, VisitHeading>();
  const options = (select: HTMLSelectElement, choices: VisitHeading[]) => {
    const previous = select.value;
    select.replaceChildren(...choices.map(v => new Option(visitLabel(v), v.visitId)));
    if (choices.some(v => v.visitId === previous)) select.value = previous;
    select.disabled = !choices.length;
  };
  const describePair = () => {
    const a = visits.get(before.value);
    const b = visits.get(after.value);
    summary.textContent = !visits.size ? 'No reviewed visits found. Publish a room from Scan first.'
      : a && b ? visitTiming(a, b).note || 'Choose two visits in the same room.'
      : 'No matching record precedes this timestamp. Choose a different Visit B or load more visits.';
  };
  const earlier = () => {
    const later = visits.get(after.value);
    options(before, later ? [...visits.values()].filter(v => v.placeId === later.placeId && v.roomId === later.roomId &&
      Date.parse(v.observedAt) < Date.parse(later.observedAt)) : []);
    submit.disabled = !before.value;
    describePair();
  };
  before.onchange = describePair;
  after.onchange = earlier;
  let cursor: string | undefined;
  const more = button('Load more visits', () => void load());
  async function load() {
    more.disabled = submit.disabled = before.disabled = after.disabled = true;
    summary.textContent = 'Finding visits…';
    try {
      const page = await read.list(cursor);
      if (!active()) return;
      for (const visit of page.visits) visits.set(visit.visitId, visit);
      options(after, [...visits.values()]);
      cursor = page.nextCursor ?? undefined;
      more.hidden = !cursor;
      more.disabled = false;
      earlier();
    } catch (e) { fail(e); }
  }
  host.append(summary, windows, submit, more);
  void load();
}

/** A metric X/Z plan uses the same extent for both visits only when aligned. */
function drawPlan(host: HTMLElement, v: Visit, other: Visit, selected: string, choose: (id: string) => void,
  aligned: boolean, overlay: boolean) {
  const positions = [...v.objects, ...(aligned ? other.objects : [])].flatMap(o => o.positionM ? [o.positionM] : []);
  if (!v.objects.some(o => o.positionM)) {
    host.append(element('p', 'No room positions were recorded for this visit.'));
    return;
  }
  const xs = positions.map(p => p[0]);
  const zs = positions.map(p => p[2]);
  const midX = (Math.min(...xs) + Math.max(...xs)) / 2;
  const midZ = (Math.min(...zs) + Math.max(...zs)) / 2;
  const scale = Math.max(1, Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs));
  const plan = element('div');
  plan.className = 'sr-plan';
  const place = (marker: HTMLElement, p: number[]) => {
    marker.style.left = 50 + (p[0] - midX) / scale * 80 + '%';
    marker.style.top = 50 + (p[2] - midZ) / scale * 80 + '%';
    plan.append(marker);
  };
  const here = v.objects.find(o => o.objectId === selected);
  const there = other.objects.find(o => o.objectId === selected);
  const compare = aligned && overlay && here?.confirmed && there?.confirmed && there.positionM && here.positionM;
  if (compare && there?.positionM && here?.positionM) {
    const dx = here.positionM[0] - there.positionM[0];
    const dz = here.positionM[2] - there.positionM[2];
    const line = element('i');
    line.className = 'sr-connector';
    line.style.width = 80 * Math.hypot(dx, dz) / scale + '%';
    line.style.transform = 'rotate(' + Math.atan2(dz, dx) + 'rad)';
    place(line, there.positionM);
    const ghost = element('span');
    ghost.setAttribute('aria-hidden', 'true');
    place(ghost, there.positionM);
  }
  v.objects.forEach((o, i) => {
    if (!o.positionM) return;
    const marker = button(String(i + 1), () => choose(o.objectId));
    marker.setAttribute('aria-label', 'Show ' + o.label + ' · ' + (i + 1));
    marker.setAttribute('aria-pressed', String(selected === o.objectId));
    place(marker, o.positionM);
  });
  host.append(plan, element('small', 'X right, Z down · Grid ' + metres(scale / 8) +
    (compare ? ' · Outline shows the other visit.' : '')));
}

/** Owned by one comparison. Never put this file in account storage, a share link or a saved story. */
function layerPicker(active: () => boolean, refresh: () => void) {
  const controls = element('details');
  controls.className = 'sr-context';
  const summary = element('summary', 'Add public map layer');
  const file = fileField('.geojson,.json,application/geo+json,application/json');
  const fileLabel = element('label', 'Local GeoJSON file');
  fileLabel.append(file);
  const credit = element('input');
  credit.type = 'text';
  credit.maxLength = 240;
  credit.autocomplete = 'off';
  credit.spellcheck = false;
  credit.placeholder = 'Source, author and license';
  const creditLabel = element('label', 'Attribution (required if missing from file)');
  creditLabel.append(credit);
  const status = element('p');
  status.setAttribute('role', 'status');
  const form = element('div');
  form.className = 'sr-pickers';
  form.append(fileLabel, creditLabel);
  let layer: PublicLayer | undefined;
  let enabled = false;
  const showStatus = (paused: boolean) => {
    const state = !enabled ? 'Off' : paused ? 'Paused' : 'On';
    summary.textContent = layer ? 'Public map layer · ' + state : 'Add public map layer';
  };
  const update = () => {
    form.hidden = !!layer;
    remove.hidden = !layer;
    toggle.textContent = enabled ? 'Hide public layer' : 'Show public layer';
    status.textContent = layer ? 'Public · ' + layer.featureCount + (layer.featureCount === 1 ? ' feature · ' : ' features · ') +
      layer.attribution + ' · ' + layerPeriod(layer) : '';
    refresh();
  };
  const toggle = button('Show public layer', () => void load());
  const remove = button('Remove file', () => {
    layer = undefined;
    enabled = false;
    update();
  });
  remove.hidden = true;
  async function load() {
    if (!active()) return;
    if (!layer) {
      const source = file.files?.[0];
      if (!source || !source.size || source.size > byteLimit) {
        status.textContent = 'Choose a GeoJSON file up to 2 MB.';
        return;
      }
      toggle.disabled = credit.disabled = file.disabled = true;
      try {
        const text = await source.text();
        if (!active()) return;
        layer = readPublicLayer(text, credit.value);
        credit.value = file.value = '';
      } catch {
        if (active()) status.textContent = 'Check the attribution, WGS84 geometry and dates. Put validFrom and validTo only on the collection, in date order.';
        return;
      } finally {
        toggle.disabled = credit.disabled = file.disabled = false;
      }
    }
    enabled = !enabled;
    update();
  }
  controls.append(summary, element('p', 'View a public dataset beside your selected private observation. The file stays in this review. No external tiles are requested.'),
    element('small', 'GeoJSON FeatureCollection · 2 MB · 1,000 shapes · 10,000 vertices. Polygons show outlines only.'),
    element('small', 'Optional validFrom and validTo apply to the whole collection. Use UTC dates or timestamps ending in Z. Both limits are inclusive.'),
    form, status, toggle, remove);
  return { controls, showStatus, visible: () => enabled ? layer : undefined };
}

type DisplayOptions = Pick<ExplorerOptions, 'showMap' | 'mapNote'> &
  Partial<Pick<ExplorerOptions, 'peer' | 'mapLabel'>> & { shared?: boolean; selection?: Selection };

function display(host: HTMLElement, result: Comparison, opts: DisplayOptions, reset: () => void, signal: AbortSignal, active: () => boolean) {
  const { before, after, changes } = result;
  const timing = visitTiming(before, after);
  const geometry = reviewGeometry(result);
  const { alignment, projected } = geometry;
  const automatic = alignment.mode === 'automatic';
  const differences = new Map(alignment.points.map(p => [p.objectId, p]));
  const largest = alignment.points.reduce<AlignedPoint | undefined>((best, p) =>
    (p.distanceM ?? -1) > (best?.distanceM ?? -1) ? p : best, undefined);
  const summary = element('p', alignmentNote(alignment));
  summary.className = 'sr-alignment';
  const captions = timing.ordered ? changeText : {
    ...changeText, moved: 'Positions differ', only_before: 'Recorded in Visit A only', only_after: 'Recorded in Visit B only',
  };
  const switcher = element('div');
  switcher.className = 'sr-pickers';
  const detail = element('section');
  const actions = element('div');
  actions.className = 'sr-actions';
  if (opts.peer) {
    const peer = element('a', 'Open both in ' + opts.peer + ' ↗');
    const origin = opts.peer === 'Atlas' ? 'https://atlas.ci.computer/' : 'https://xr.ci.computer/';
    peer.href = origin + '#spatial?before=' + before.visitId + '&after=' + after.visitId;
    peer.target = '_blank';
    peer.rel = 'noreferrer noopener';
    actions.append(button('Choose other visits', reset), peer);
  } else {
    actions.append(button(opts.shared ? 'End private review' : 'Clear file', reset));
  }
  const title = element('h3');
  const context = layerPicker(active, () => render());
  const hasPosition = [before, after].some(v => v.objects.some(o => o.earth && !o.earth.approximate && o.earth.accuracyM !== null));
  host.replaceChildren(...(opts.peer ? [] : [actions]), title, switcher,
    ...(timing.note ? [element('p', timing.note)] : []), summary, detail, ...(hasPosition ? [context.controls] : []));
  if (opts.peer) host.append(actions);
  let current = opts.selection?.record === 'a' ? before : after;
  let selected = opts.selection?.objectId ?? changes.find(c => c.status === 'moved')?.objectId ??
    alignment.points.find(p => p.status === 'estimated')?.objectId ?? largest?.objectId ?? '';
  let map: AbortController | undefined;
  const view = element('div');
  const plan = element('div');
  const layout = element('div');
  layout.className = 'sr-layout';
  const sidebar = element('div');
  const mapSlot = element('div');
  layout.append(view, sidebar);
  detail.append(layout, mapSlot);
  const points = reviewPoints(result, geometry);
  const overlay = document.createElement('input');
  overlay.type = 'checkbox';
  overlay.checked = true;
  const mode = () => overlay.checked ? 'both' : current === before ? 'earlier' : 'later';
  const choose = (id: string) => {
    if (!active()) return;
    selected = id;
    render();
    detail.querySelector<HTMLButtonElement>('.sr-list [aria-pressed=true]')?.focus({ preventScroll: true });
  };
  const orbit = orbitView(plan, (engine, host) => {
    if (!active()) throw new Error('Review expired');
    return engine.showPoints(host, points, mode(), selected, choose, timing);
  });
  if (points.length) {
    const layers = element('label');
    layers.className = 'sr-overlay';
    layers.append(overlay, ' Overlay both visits');
    overlay.onchange = () => redraw();
    view.append(orbit.controls, plan, orbit.host, layers, orbit.message);
  } else view.append(plan);
  signal.addEventListener('abort', () => {
    map?.abort();
    orbit.clear();
  }, { once: true });
  const visitButton = (name: string, visit: Visit) => {
    const b = button(name, () => { current = visit; render(); });
    b.append(element('small', date(visit)));
    return b;
  };
  const earlier = visitButton(timing.earlier, before);
  const later = visitButton(timing.later, after);
  switcher.append(earlier, later);
  const redraw = () => {
    plan.replaceChildren();
    drawPlan(plan, current === before ? before : projected, current === before ? projected : before,
      selected, choose, !!alignment.toA, overlay.checked);
    orbit.update(mode(), selected);
  };
  const render = () => {
    map?.abort();
    if (!active()) return;
    const layer = context.visible();
    const v = current;
    const pause = layer && layerPause(layer, timing.ordered ? Date.parse(v.observedAt) : null);
    title.textContent = roomLabel(v);
    earlier.setAttribute('aria-pressed', String(v === before));
    later.setAttribute('aria-pressed', String(v === after));
    const list = element('div');
    list.className = 'sr-list';
    const all = [...v.objects.map(o => o.objectId), ...changes.map(c => c.objectId).filter(id => !v.objects.some(o => o.objectId === id))];
    if (!selected) selected = all[0];
    redraw();
    const info = element('div');
    info.className = 'sr-detail';
    info.setAttribute('aria-live', 'polite');
    const picked = v.objects.find(o => o.objectId === selected);
    const frame = element('div');
    const legend = element('p');
    let openLocal: (() => void) | undefined;
    if (picked) {
      info.append(element('strong', picked.label + (picked.confirmed ? '' : ' · Identity unconfirmed')));
      const difference = differences.get(selected);
      if (difference?.b) info.append(gapDetails(difference, largest?.distanceM ?? 0, automatic));
      if (picked.positionM) info.append(element('p', (automatic ? 'Original ' : '') + 'X / Y / Z  ' + picked.positionM.map(metres).join(' / ') + ' · ' + uncertainty(picked.accuracyM)));
      const p = picked.earth;
      if (p) {
        const rough = p.approximate || p.accuracyM === null;
        info.append(element('p', (rough ? 'Approximate area' : 'Earth position') + ' · ' + uncertainty(p.accuracyM)));
        if (!rough) {
          info.append(element('p', p.lat.toFixed(6) + ', ' + p.lng.toFixed(6)));
          const show = () => {
            if (!active()) return;
            frame.className = 'sr-map';
            const currentMap = map = new AbortController();
            void opts.showMap(frame, p, currentMap.signal, layer).catch(() => {
              if (!currentMap.signal.aborted) frame.textContent = 'Map unavailable. The room plan is still available.';
            });
          };
          if (layer && !pause) {
            openLocal = show;
            legend.append(element('strong', 'Private marker · ' + picked.label + ' · ' + uncertainty(p.accuracyM)),
              element('small', 'Public points and outlines in gold · ' + layer.attribution + ' · ' + layerPeriod(layer)));
          } else if (!layer && opts.mapLabel) {
            const open = button(opts.mapLabel, () => {
              open.hidden = true;
              show();
              frame.scrollIntoView({ block: 'nearest' });
            });
            info.append(open, element('small', opts.mapNote));
          } else if (!layer) info.append(element('small', opts.mapNote));
        }
      } else info.append(element('p', 'No Earth position.'));
      const evidence = element('details');
      evidence.append(element('summary', 'Source and identifiers'),
        element('p', 'Visit ' + v.visitId + ' · revision ' + v.revision),
        element('p', 'Object ' + picked.objectId),
        element('p', picked.evidenceId ? 'Evidence ' + picked.evidenceId : 'No evidence reference.'));
      info.append(evidence);
    } else if (all.length) info.append(element('p', 'No sighting on this visit. It might have been missed.'));
    sidebar.replaceChildren(list, info);
    if (!all.length) list.append(element('p', 'No reviewed objects on either visit.'));
    for (const id of all) {
      const c = changes.find(c => c.objectId === id)!;
      const n = v.objects.findIndex(o => o.objectId === id);
      const name = n >= 0 ? (n + 1) + '. ' + v.objects[n].label : c.label;
      const row = button(name, () => choose(id));
      row.setAttribute('aria-pressed', String(id === selected));
      const difference = differences.get(id);
      let description = captions[c.status];
      if (c.distanceM !== null) description += ' · ' + metres(c.distanceM);
      else if (difference?.distanceM != null) {
        if (difference.status === 'estimated') description = 'Review estimated difference';
        description += ' · ' + gap(difference.distanceM) + ' gap';
      }
      row.append(element('small', description));
      list.append(row);
    }
    // Reveal a selected difference even when the handoff targets a row below the fold.
    const activeRow = list.querySelector<HTMLButtonElement>('[aria-pressed=true]');
    if (activeRow) {
      const offset = activeRow.getBoundingClientRect().top - list.getBoundingClientRect().top;
      list.scrollTop = Math.max(0, offset - (list.clientHeight - activeRow.offsetHeight) / 2);
    }
    context.showStatus(!openLocal);
    if (layer && !openLocal) {
      legend.setAttribute('role', 'status');
      legend.textContent = 'Public layer paused. ' + (pause || 'Select an observation with a precise Earth position and known accuracy.');
    }
    mapSlot.replaceChildren(...(layer ? [legend] : []), frame);
    openLocal?.();
  };
  render();
}

/** A temporary Memory selection cannot sign in, list other visits, or open a map. */
export function mountSharedReview(root: HTMLElement, hash: string, accountGuard: () => () => boolean) {
  const origin = sourceOrigin(hash);
  const clear = () => root.replaceChildren(element('p', 'Private review closed. Open these visits again from Memory.'));
  if (!origin || !window.opener || window.top !== window || location.search) {
    clear();
    return clear;
  }

  const source = element('small', 'From ' + origin);
  const details = element('div');
  details.textContent = 'Waiting for the two visits from Memory…';
  root.replaceChildren(source, details);
  const session = listenForReview(origin, accountGuard(), comparison => {
    display(details, comparison, {
      shared: true,
      selection: comparison.selection,
      mapNote: '',
      showMap: async () => { throw new Error('No Earth coordinates in a private review'); },
    }, session.close, session.signal, session.active);
  }, clear);
  return session.close;
}

/** Open only a file chosen in this view. No history request, receiver, peer URL or account storage. */
export function mountFileReview(root: HTMLElement, opts: Omit<DisplayOptions, 'peer'>, accountGuard: () => () => boolean) {
  const note = element('p', 'Choose the private JSON file from Review for Memory in Scan. The two visits stay in this tab. Leaving or closing this view clears them.');
  const file = fileField('.json,application/json');
  const picker = element('label', 'Reviewed visits file · up to 1 MB');
  picker.className = 'sr-context';
  picker.append(file);
  const status = element('p');
  status.setAttribute('role', 'status');
  const body = element('div');
  root.replaceChildren(note, picker, status, body);
  let review: AbortController | undefined;
  const hide = () => reset('File cleared. Choose a file to review it again.');
  const leaving = watchLeaving(root, () => { if (review) hide(); });
  const reset = (message = '') => {
    review?.abort();
    review = undefined;
    body.replaceChildren();
    file.value = '';
    picker.hidden = note.hidden = false;
    status.textContent = message;
  };
  file.onchange = async () => {
    const source = file.files?.[0];
    reset();
    if (!source || leaving.left()) return;
    const { signal } = review = new AbortController();
    const unchanged = accountGuard();
    const active = () => !signal.aborted && !leaving.left() && unchanged();
    const watch = setInterval(() => {
      if (leaving.left()) hide();
      else if (!active()) reset('Your account changed. Choose a file again.');
    }, 500);
    signal.addEventListener('abort', () => clearInterval(watch), { once: true });
    status.textContent = 'Checking both visits…';
    try {
      const comparison = await readVisitFile(source);
      if (!active()) return;
      picker.hidden = note.hidden = true;
      status.textContent = 'Private · Local file only';
      display(body, comparison, opts, () => reset(), signal, active);
    } catch {
      if (!signal.aborted) reset('Choose a valid companion.visits.v1 file up to 1 MB with two visits to one room.');
    }
  };
  window.addEventListener('pagehide', hide);
  window.addEventListener('hashchange', hide);
  return () => {
    leaving.stop();
    window.removeEventListener('pagehide', hide);
    window.removeEventListener('hashchange', hide);
    file.onchange = null;
    reset();
    root.replaceChildren();
  };
}

/** Closing, switching account or hiding a view must also stop delayed responses and map work. */
export function mountExplorer(root: HTMLElement, opts: ExplorerOptions) {
  let controller: AbortController | undefined;
  let deadline: ReturnType<typeof setTimeout>;
  let selection = opts.linked;
  const clear = () => {
    controller?.abort();
    clearTimeout(deadline);
    root.replaceChildren();
  };
  const retry = (message: string) => {
    clear();
    const alert = element('p', message);
    alert.setAttribute('role', 'status');
    root.append(alert, button('Reload visits', () => void start()));
  };
  async function start(pair = selection) {
    clear();
    if (document.hidden) return;
    selection = pair;
    const { signal } = controller = new AbortController();
    root.append(element('p', 'Opening reviewed visits…'));
    let user: Identity | null = null;
    const active = () => !signal.aborted && !leaving.left() && !!user?.current();
    const fail = (error: unknown) => {
      if (signal.aborted) return;
      if (error instanceof StaleSelection) {
        selection = null;
        retry('A visit changed since you chose it. Reload and select the current revisions.');
        return;
      }
      retry(error instanceof AccessError ? 'Sign in with your own Companion Memory account to open these visits.'
        : error instanceof NotAvailable ? 'These visits or spatial review are unavailable on this Memory.'
        : 'Could not verify the visit data. Check your connection and Memory version.');
    };
    try {
      user = await opts.identity();
      if (!user || !active()) throw new AccessError();
      const client = await openReview(user, signal);
      if (!active()) throw new AccessError();
      const body = element('div');
      root.replaceChildren(element('small', 'Private · ' + client.host), body);
      const watch = setInterval(() => {
        if (leaving.left()) clear();
        else if (!active()) retry('Your Memory connection changed. Sign in to review visits again.');
      }, 1000);
      signal.addEventListener('abort', () => clearInterval(watch), { once: true });
      deadline = setTimeout(() => retry('Refresh to check access and see the latest revisions.'), 120000);
      if (!pair) {
        privateViewer(body, client, active, signal);
        picker(body, client, selected => void start(selected), fail, active);
        return;
      }
      const comparison = await client.compare(pair);
      if (!active()) throw new AccessError();
      display(body, comparison, opts, () => void start(null), signal, active);
    } catch (error) { fail(error); }
  }
  const leaving = watchLeaving(root, clear, () => { if (!root.childNodes.length) void start(); });
  window.addEventListener('pagehide', clear);
  void start();
  return () => {
    clear();
    leaving.stop();
    window.removeEventListener('pagehide', clear);
  };
}
