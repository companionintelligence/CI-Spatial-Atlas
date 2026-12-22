import * as Cesium from 'cesium';
import { useEffect, useRef, useState } from 'react';
import { centerSurface } from '../renderers/rooftop.js';
import { DownloadIcon, TrashIcon } from '../ui/icons.js';
import { changeMap, readMaps, type MapPack } from './maps.js';
import { ownPageHref } from '../native/publicHref.js';
import './offline.css';

export interface OfflineProps {
  viewer: Cesium.Viewer | null;
  active: MapPack | null;
  select: (pack: MapPack | null) => void;
}

function mapCenter(viewer: Cesium.Viewer | null) {
  if (!viewer || viewer.isDestroyed()) return null;
  const point = centerSurface(viewer);
  if (!point) return null;
  const c = Cesium.Cartographic.fromCartesian(point);
  if (!c) return null;
  const degrees = (r: number) => +Cesium.Math.toDegrees(r).toFixed(4);
  return { lat: degrees(c.latitude), lon: degrees(c.longitude) };
}
const coords = (p: { lat: number; lon: number }) =>
  Math.abs(p.lat).toFixed(3) + '° ' + (p.lat < 0 ? 'S' : 'N') + ' · ' +
  Math.abs(p.lon).toFixed(3) + '° ' + (p.lon < 0 ? 'W' : 'E');
const size = (bytes: number) => (bytes / (1024 * 1024)).toFixed(1) + ' MiB';

export function OfflineMaps({ viewer, active, select, back }: OfflineProps & { back: () => void }) {
  const [center, setCenter] = useState(() => mapCenter(viewer));
  const [radiusKm, setRadius] = useState(2);
  const [inventory, setInventory] = useState<Awaited<ReturnType<typeof readMaps>>>();
  const [error, setError] = useState('');
  const [working, setWorking] = useState('');
  const [revision, refresh] = useState(0);
  const key = useRef<HTMLInputElement>(null);
  const busy = !!working || inventory?.busy;
  useEffect(() => {
    if (!viewer || viewer.isDestroyed()) return;
    const update = () => setCenter(mapCenter(viewer));
    update();
    return viewer.camera.moveEnd.addEventListener(update);
  }, [viewer]);
  useEffect(() => {
    const controller = new AbortController();
    let poll: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const result = await readMaps(controller.signal);
        if (controller.signal.aborted) return;
        setInventory(result);
        if (result.busy) poll = setTimeout(load, 2000);
      } catch {
        if (!controller.signal.aborted) setError('Cannot reach the map server. Check the Hub connection.');
      }
    };
    void load();
    return () => { controller.abort(); clearTimeout(poll); };
  }, [revision]);

  async function saveOrDelete(pack?: MapPack) {
    if (busy || (!center && !pack) || !key.current) return;
    if (pack && !window.confirm('Delete this area for everyone using this Atlas server?')) return;
    const secret = key.current.value;
    key.current.value = '';
    setError('');
    setWorking(pack ? 'Removing area…' : 'Downloading to server…');
    try {
      const area = await changeMap(secret, pack ?? { ...center!, radiusKm });
      // A download may finish after the user closes this panel and moves
      // elsewhere. Never hijack the camera once they leave.
      if (key.current && (area || pack?.id === active?.id)) select(area);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update the saved maps.');
      key.current?.focus();
    } finally {
      setWorking('');
      refresh(n => n + 1);
    }
  }

  const canWrite = inventory?.enabled && window.isSecureContext;
  return <section className="offline-maps" aria-label="Offline maps">
    <button className="offline-back" type="button" onClick={back}>‹ Basemaps</button>
    <h3>Offline maps</h3>
    <p>Save satellite imagery around the map center. Everyone on this server can see the area. Stay connected to your Hub to view it.</p>
    {canWrite && <>
      <div className="offline-region">
        <strong>{center ? coords(center) : 'Point the camera at Earth'}</strong>
        <div role="group" aria-label="Area radius">
          {[2, 5, 10].map(r => <button type="button" key={r} aria-pressed={radiusKm === r}
            onClick={() => setRadius(r)} disabled={busy}>{r} km</button>)}
        </div>
        <p>{radiusKm} km radius · Up to 32 MiB per area</p>
      </div>
      <label>Map operator key
        <input ref={key} type="password" autoComplete="off" maxLength={128} spellCheck={false}
          placeholder="Set in Marketplace" disabled={busy} />
      </label>
      <button type="button" className="offline-save" onClick={() => void saveOrDelete()} disabled={!center || busy}>
        <DownloadIcon />Download area
      </button>
    </>}
    {inventory && !canWrite && <p className="offline-note">{inventory.enabled
      ? 'Open Atlas over HTTPS or localhost to manage saved areas.'
      : 'To enable downloads, set a map operator key in Marketplace.'}</p>}
    {error && <p role="alert">{error} <button type="button" onClick={() => { setError(''); refresh(n => n + 1); }}>Refresh</button></p>}
    <div role="status">{working || (inventory?.busy ? 'The server is downloading an area…' : !inventory && !error ? 'Checking server…' : '')}</div>
    {inventory && <>
      <h4>On this server <span>{size(inventory.packs.reduce((sum, p) => sum + p.bytes, 0))} / 512 MiB</span></h4>
      {!inventory.packs.length && <p>No saved areas yet.</p>}
      {inventory.packs.map(pack => <div className="offline-item" key={pack.id}>
        <button type="button" onClick={() => select(pack)} aria-pressed={pack.id === active?.id}>
          <strong>{coords(pack)}</strong>
          <span>{pack.radiusKm} km · Zoom {pack.levels.length - 1} · {size(pack.bytes)} · {new Date(pack.createdAt).toLocaleDateString()}</span>
        </button>
        {canWrite && <button type="button" aria-label={'Delete ' + coords(pack)} disabled={busy}
          onClick={() => void saveOrDelete(pack)}><TrashIcon /></button>}
      </div>)}
    </>}
    <p>Saved areas use <a href={ownPageHref('/map-credits.html#saved-areas')} target="_blank" rel="noreferrer">Mapterhorn imagery</a>. Buildings, Street View and live layers require an online map.</p>
  </section>;
}
