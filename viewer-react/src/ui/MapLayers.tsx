import {
  BookOpen, Earth, Layers, Map as MapIcon, Moon, Mountain, Satellite, SlidersHorizontal,
  Trees, X, type LucideIcon,
} from 'lucide-react';
import { OfflineMaps, type OfflineProps } from '../offline/OfflineMaps.js';
import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type FormEvent, type ReactNode, type SetStateAction, type SVGProps } from 'react';
import { BASEMAPS, DEFAULT_BASEMAP } from '../renderers/basemaps.js';
import type { SatelliteSource } from '../renderers/openMaps.js';
import type { SceneModeName } from '../renderers/CesiumStoryViewer.js';
import { CloudIcon, DownloadIcon, BuildingIcon, LayersIcon, PlusIcon, SearchIcon, SunIcon } from './icons.js';
import {
  describeAvailability,
  FORMAT_META,
  isAvailableAt,
  LAYER_FORMATS,
  matchesQuery,
  searchCatalog,
  type AtlasLayer,
  type CatalogEntry,
  type LayerControl,
  type LayerFormat,
} from '../layers/index.js';
import { LAYER_CATALOG } from '../layers/catalog.js';
import { byMouse } from './keyboardPlace.js';
import { usePressOutside } from './pressOutside.js';
import { safeHref } from './safeUrl.js';
import '../layers/layers.css';
import './MapLayers.css';

/** The optional layer manager adds display, overlay stack and catalog tabs. */
export function MapLayers({
  open, basemap, satelliteSource, sunLighting, buildings, buildingsAvailable, buildingsError, sceneMode = '3d',
  onBasemap, onToggleSun, onToggleBuildings, onToggle, onClose,
  layers, failedLayers, display, weatherEffects, onWeather, offline, catalog = LAYER_CATALOG,
}: {
  open: boolean;
  offline?: OfflineProps;
  basemap: string;
  /** The imagery provider actually supplying the default Satellite map. */
  satelliteSource?: SatelliteSource;
  sunLighting: boolean;
  buildings: boolean;
  /** The viewer can load buildings through Google Maps or Cesium ion. */
  buildingsAvailable: boolean;
  buildingsError?: string | null;
  sceneMode?: SceneModeName;
  onBasemap: (id: string) => void;
  onToggleSun: () => void;
  onToggleBuildings: () => void;
  onToggle: () => void;
  onClose: () => void;
  /** The layer stack. Omit to render the original basemap-only popover. */
  layers?: LayerControl;
  /** The ids of the layers whose source has not answered. */
  failedLayers?: ReadonlySet<string>;
  display?: ReactNode;
  weatherEffects?: boolean;
  onWeather?: () => void;
  /** Override the built-in catalog (tests, or a deployment with its own set). */
  catalog?: CatalogEntry[];
}) {
  const popRef = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState<PanelTab>('basemap');
  // Here, because the form goes away with its tab.
  const [typed, setTyped] = useState(NO_LAYER_YET);

  const [manage, setManage] = useState(false);
  const close = useCallback(() => { onClose(); if (!byMouse()) popRef.current?.querySelector('button')?.focus(); }, [onClose]);
  // The pressed row goes away with its page, so the keyboard goes on from the button that leads back.
  const showOffline = (show: boolean) => {
    setManage(show);
    requestAnimationFrame(() => popRef.current?.querySelector<HTMLElement>(show ? '.offline-back' : '.offline-entry')?.focus());
  };
  usePressOutside(open, target => popRef.current?.contains(target) ?? false, onClose);
  useEffect(() => {
    if (!open) { setManage(false); return; }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, close]);

  return (
    <div className="atlas-layers" ref={popRef}>
      <button
        className="atlas-icon-btn"
        aria-label="Map layers"
        aria-expanded={open}
        aria-haspopup="dialog"
        data-label="Map"
        title="Map style and layers"
        onClick={onToggle}
      >
        <LayersIcon />
        <span className="atlas-action-label" aria-hidden="true">Map</span>
      </button>

      {open && (
        <div className={`atlas-layers-pop${layers ? ' has-manager' : ''}`} role="dialog" aria-label="Map layers">
          <div className="atlas-menu-head"><strong><Layers aria-hidden="true"/>Map & atmosphere</strong><button type="button" aria-label="Close map menu" onClick={close}><X aria-hidden="true"/></button></div>
          {manage && offline ? <OfflineMaps {...offline} back={() => showOffline(false)} /> : <>
          {layers && (
            <div className="laym-tabs" role="tablist" aria-label="Layer panels"
              onKeyDown={event => {
                const tabs = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
                const at = tabs.indexOf(document.activeElement as HTMLButtonElement);
                const next = event.key === 'ArrowRight' ? at + 1 : event.key === 'ArrowLeft' ? at - 1
                  : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : null;
                if (next == null || at < 0) return;
                event.preventDefault();
                const target = tabs[(next + tabs.length) % tabs.length];
                target.focus();
                target.click();
              }}>
              <Tab id="basemap" current={tab} onSelect={setTab}>Basemap</Tab>
              {display && <Tab id="display" current={tab} onSelect={setTab}>Display</Tab>}
              <Tab id="layers" current={tab} onSelect={setTab} count={layers.count}>Layers</Tab>
              <Tab id="catalog" current={tab} onSelect={setTab}>Catalog</Tab>
            </div>
          )}

          {(!layers || tab === 'basemap') && (
            <div role={layers ? 'tabpanel' : undefined} aria-label="Basemap">
              <BasemapPanel
                basemap={basemap}
                satelliteSource={satelliteSource}
                sunLighting={sunLighting}
                buildings={buildings && sceneMode === '3d'}
                globe={sceneMode === '3d'}
                buildingsAvailable={buildingsAvailable}
                buildingsError={buildingsError}
                onBasemap={onBasemap}
                onToggleSun={onToggleSun}
                onToggleBuildings={onToggleBuildings}
              />
              {onWeather && <button type="button" className={`lay-row${weatherEffects ? ' active' : ''}`}
                aria-pressed={weatherEffects} onClick={onWeather}>
                <CloudIcon/><span className="lay-label">Weather</span>
                <span className="lay-hint">{weatherEffects ? 'At the selected place and hour' : 'Show weather at the selected time'}</span>
              </button>}
              {offline && <button type="button" className={`lay-row offline-entry${offline.active ? ' active' : ''}`}
                onClick={() => showOffline(true)}>
                <DownloadIcon /><span className="lay-label">Offline maps</span>
                <span className="lay-hint">{offline.active ? 'Viewing a saved area · Manage maps' : 'Save an area to your server'}</span>
              </button>}
            </div>
          )}

          {tab === 'display' && display && <div role="tabpanel" aria-label="Display">{display}</div>}

          {layers && tab === 'layers' && (
            <div role="tabpanel" aria-label="Layers">
              {offline?.active && <p>Layers are paused while viewing a saved area. Choose an online basemap to show them.</p>}
              <LayerStackPanel control={layers} failed={failedLayers} typed={typed} onTyped={setTyped} />
            </div>
          )}

          {layers && tab === 'catalog' && (
            <div role="tabpanel" aria-label="Catalog">
              <CatalogPanel control={layers} catalog={catalog} />
            </div>
          )}
          </>}
        </div>
      )}
    </div>
  );
}

type PanelTab = 'display' | 'basemap' | 'layers' | 'catalog';

const panelIcons: Record<PanelTab, LucideIcon> = {
  basemap: MapIcon, display: SlidersHorizontal, layers: Layers, catalog: BookOpen,
};
const mapIcons: Partial<Record<string, LucideIcon>> = {
  imagery: Satellite, streets: MapIcon, terrain: Mountain, natural: Earth, dark: Moon,
  gibs: Satellite, 'mapbox-satellite': Satellite, 'mapbox-outdoors': Trees,
};

function Tab({ id, current, onSelect, count, children }: {
  id: PanelTab;
  current: PanelTab;
  onSelect: (t: PanelTab) => void;
  count?: number;
  children: ReactNode;
}) {
  const Icon = panelIcons[id];
  return (
    <button
      className="laym-tab"
      role="tab"
      type="button"
      aria-selected={current === id}
      tabIndex={current === id ? 0 : -1}
      onClick={() => onSelect(id)}
    >
      <Icon aria-hidden="true"/>{children}
      {count ? <span className="laym-count">{count}</span> : null}
    </button>
  );
}

/** Basemap controls and the current satellite provider. */
function BasemapPanel({ basemap, satelliteSource, sunLighting, buildings, buildingsAvailable, buildingsError, globe, onBasemap, onToggleSun, onToggleBuildings }: {
  basemap: string;
  satelliteSource?: SatelliteSource;
  sunLighting: boolean;
  buildings: boolean;
  buildingsAvailable: boolean;
  buildingsError?: string | null;
  globe: boolean;
  onBasemap: (id: string) => void;
  onToggleSun: () => void;
  onToggleBuildings: () => void;
}) {
  // Google replaces the globe. The OpenStreetMap fallback is an overlay.
  const photo = buildings && !buildingsError?.startsWith('OpenStreetMap');
  const featured = ['imagery', 'streets', 'terrain', 'natural'];
  const mainMaps = featured.flatMap((id) => BASEMAPS.filter((b) => b.id === id));
  const otherMaps = BASEMAPS.filter((b) => !featured.includes(b.id));
  const [moreOpen, setMoreOpen] = useState(() => otherMaps.some((b) => b.id === basemap));
  const option = (b: (typeof BASEMAPS)[number]) => {
    const Icon = mapIcons[b.id] ?? MapIcon;
    return (
      <button
        key={b.id}
        className={`lay-opt${!photo && b.id === basemap ? ' active' : ''}`}
        aria-pressed={!photo && b.id === basemap}
        onClick={() => onBasemap(b.id)}
      >
        <Icon className="lay-symbol" aria-hidden="true" />
        <span className="lay-label">{b.label}</span>
        <span className="lay-hint">{b.id === DEFAULT_BASEMAP && satelliteSource === 'ion' ? 'Cesium ion World Imagery' : b.hint}</span>
      </button>
    );
  };
  return (
    <>
      {/* Hidden where no provider is set up: there is nothing the person using it can do about that. */}
      {(buildingsAvailable || buildingsError) && <button
        className={`lay-row${buildings ? ' active' : ''}`}
        aria-pressed={buildings}
        disabled={!buildingsAvailable || !globe}
        onClick={onToggleBuildings}
      >
        <BuildingIcon />
        <span className="lay-label">3D buildings</span>
        <span className="lay-hint" aria-live="polite">
          {!globe ? 'Switch to 3D to see buildings'
            : buildingsError ?? (buildings ? 'Google Photorealistic 3D Tiles' : 'Google Maps · Photorealistic 3D Tiles')}
        </span>
      </button>}

      <div className="lay-head">Basemap</div>
      {buildings && <p className="lay-switch-note">Choose a map below to turn off 3D buildings.</p>}
      <div className="lay-grid">
        {mainMaps.map(option)}
      </div>
      {otherMaps.length > 0 && <details className="lay-extra" open={moreOpen} onToggle={(event) => setMoreOpen(event.currentTarget.open)}>
        <summary>More basemaps{otherMaps.some((b) => b.id === basemap) ? ` · ${BASEMAPS.find((b) => b.id === basemap)?.label}` : ''}</summary>
        <div className="lay-grid">{otherMaps.map(option)}</div>
      </details>}

      <div className="lay-head">Lighting</div>
      <button
        className={`lay-row${sunLighting && !photo ? ' active' : ''}`}
        aria-pressed={sunLighting && !photo}
        disabled={photo}
        onClick={onToggleSun}
      >
        <SunIcon />
        <span className="lay-label">Sun &amp; day/night</span>
        <span className="lay-hint">
          {/* Google's tiles carry their own surface and the renderer hides the
              globe underneath them, so globe lighting draws nothing at all
              while they are on. Say so, rather than leaving a live-looking
              toggle that cannot change the picture. */}
          {photo
            ? 'Hidden while 3D buildings are on'
            : sunLighting
              ? 'Follow the story clock'
              : 'Evenly lit globe'}
        </span>
      </button>
    </>
  );
}

// ---- the stack -------------------------------------------------------------

function LayerStackPanel({ control, failed, typed, onTyped }: { control: LayerControl; failed?: ReadonlySet<string> } & LayerFormProps) {
  const [query, setQuery] = useState('');
  const shown = useMemo(
    () => control.stack.filter((l) => matchesQuery(l, query)),
    [control.stack, query],
  );

  return (
    <>
      <AddLayerForm control={control} typed={typed} onTyped={onTyped} />

      {control.count > 0 && (
        <>
          <div className="lay-head">
            {control.count} layer{control.count === 1 ? '' : 's'}
          </div>
          <label className="laym-search">
            <SearchIcon aria-hidden="true" />
            <input
              type="search"
              value={query}
              placeholder="Filter by name or kind"
              aria-label="Filter layers"
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        </>
      )}

      {control.outsideWindow.length > 0 && (
        <p className="laym-note">
          {control.outsideWindow.length} layer{control.outsideWindow.length === 1 ? '' : 's'} switched on
          {' '}but outside the current time. The globe hides them until the clock reaches their window.
        </p>
      )}

      {control.count === 0 ? (
        <p className="laym-empty">
          No layers yet. Paste a tile, GeoJSON, KML, CZML, 3D Tiles or terrain URL above,
          {' '}or pick something from the catalog.
        </p>
      ) : shown.length === 0 ? (
        <p className="laym-empty">Nothing matches “{query}”.</p>
      ) : (
        <ul className="laym-list">
          {shown.map((layer, i) => (
            <LayerRow
              key={layer.id}
              layer={layer}
              control={control}
              failed={failed?.has(layer.id)}
              /* A filtered list's neighbors may be separated by hidden layers. */
              atTop={i === 0 || !!query.trim()}
              atBottom={i === shown.length - 1 || !!query.trim()}
            />
          ))}
        </ul>
      )}
    </>
  );
}

function LayerRow({ layer, control, failed, atTop, atBottom }: {
  layer: AtlasLayer;
  control: LayerControl;
  failed?: boolean;
  atTop: boolean;
  atBottom: boolean;
}) {
  const meta = FORMAT_META[layer.format];
  const outside = !isAvailableAt(layer, control.timeMs, control.lon);
  const window = describeAvailability(layer.availability);
  const percent = Math.round(layer.opacity * 100);
  // A layer can come with somebody else's story.
  const source = safeHref(layer.attribution?.url);

  return (
    <li className={`laym-row${layer.visible ? '' : ' is-hidden'}${outside && layer.visible ? ' is-outside' : ''}`}>
      <button
        className="laym-eye"
        type="button"
        aria-pressed={layer.visible}
        aria-label={`${layer.visible ? 'Hide' : 'Show'} ${layer.name}`}
        title={layer.visible ? 'Hide' : 'Show'}
        onClick={() => control.toggle(layer.id)}
      >
        {layer.visible ? <EyeIcon /> : <EyeOffIcon />}
      </button>

      <span className="laym-name" title={layer.url}>{layer.name}</span>

      <span className="laym-meta">
        <span className="laym-pill">{meta.label}</span>
        {window && <span className={`laym-pill is-time${outside ? ' is-outside' : ''}`}>{window}</span>}
        {outside && layer.visible && <span className="laym-pill is-outside">Outside the current time</span>}
        {layer.attribution?.text && (
          <span className="laym-credit">
            {source
              ? <a href={source} target="_blank" rel="noreferrer noopener">{layer.attribution.text}</a>
              : layer.attribution.text}
            {layer.attribution.licence && <> · <span className="laym-licence">{layer.attribution.licence}</span></>}
          </span>
        )}
        {failed && layer.visible && !outside && (
          <span className="laym-failed" role="status">
            Nothing from this layer has loaded. Check its address, and whether it covers this part of the map.
            {' '}Its server may also not let other sites read it.
          </span>
        )}
      </span>

      <span className="laym-actions">
        {/* Reordering is buttons rather than drag: buttons are keyboard- and
            screen-reader-operable for free, and `control.moveTo` is there for a
            pointer drag to call when one is added. */}
        <button
          className="laym-btn" type="button" disabled={atTop}
          aria-label={`Move ${layer.name} up, in front`}
          title="Move up (in front)"
          onClick={() => control.raise(layer.id)}
        ><ChevronUpIcon /></button>
        <button
          className="laym-btn" type="button" disabled={atBottom}
          aria-label={`Move ${layer.name} down, behind`}
          title="Move down (behind)"
          onClick={() => control.lower(layer.id)}
        ><ChevronDownIcon /></button>
        <button
          className="laym-btn is-danger" type="button"
          aria-label={`Remove ${layer.name}`}
          title="Remove"
          onClick={() => control.remove(layer.id)}
        ><TrashIcon /></button>
      </span>

      <span className="laym-slider">
        <input
          type="range" min={0} max={100} step={1} value={percent}
          aria-label={`Opacity of ${layer.name}`}
          onChange={(e) => control.setOpacity(layer.id, Number(e.target.value) / 100)}
        />
        <span>{percent}%</span>
      </span>
    </li>
  );
}

// ---- add by URL ------------------------------------------------------------

const NO_LAYER_YET = { url: '', credit: '', format: 'auto' as LayerFormat | 'auto' };
interface LayerFormProps {
  /** What the form holds. */
  typed: typeof NO_LAYER_YET;
  onTyped: Dispatch<SetStateAction<typeof NO_LAYER_YET>>;
}

function AddLayerForm({ control, typed, onTyped }: { control: LayerControl } & LayerFormProps) {
  const { url, credit, format } = typed;
  const [error, setError] = useState<{ problem: string; suggestion: string } | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);

  const submit = useCallback(async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setWarnings([]);
    const result = await control.addByUrl(url, { format, credit });
    if (!result.ok) { setError({ problem: result.problem, suggestion: result.suggestion }); return; }
    // Clear the field on success only: a rejected URL is usually one edit away
    // from a good one, and retyping it is the last thing the user wants to do.
    onTyped(NO_LAYER_YET);
    setWarnings(result.warnings);
  }, [control, url, credit, format, onTyped]);

  return (
    <form className="laym-form" onSubmit={submit}>
      <div className="lay-head">Add a layer</div>
      <input
        type="url"
        value={url}
        placeholder="https://…/{z}/{x}/{y}.png, tileset.json, .geojson…"
        aria-label="Layer URL"
        onChange={(e) => { const url = e.target.value; onTyped((now) => ({ ...now, url })); }}
      />
      <input
        type="text"
        value={credit}
        placeholder="Credit, if its owner asks for one"
        aria-label="Credit"
        onChange={(e) => { const credit = e.target.value; onTyped((now) => ({ ...now, credit })); }}
      />
      <div className="laym-form-row">
        <select
          value={format}
          aria-label="Layer kind"
          onChange={(e) => { const format = e.target.value as LayerFormat | 'auto'; onTyped((now) => ({ ...now, format })); }}
        >
          <option value="auto">Detect the kind from the URL</option>
          {LAYER_FORMATS.map((f) => (
            <option key={f} value={f}>{FORMAT_META[f].label}: {FORMAT_META[f].hint}</option>
          ))}
        </select>
        <button className="laym-add" type="submit" disabled={control.busy || !url.trim()}>
          <PlusIcon aria-hidden="true" /> {control.busy ? 'Checking…' : 'Add'}
        </button>
      </div>

      {error && (
        <p className="laym-error" role="alert">
          <b>{error.problem}</b>
          <span>{error.suggestion}</span>
        </p>
      )}
      {warnings.map((w) => (
        <p className="laym-warning" key={w} role="status">
          <b>Added, with a caveat</b>
          <span>{w}</span>
        </p>
      ))}
    </form>
  );
}

// ---- catalog ---------------------------------------------------------------

function CatalogPanel({ control, catalog }: { control: LayerControl; catalog: CatalogEntry[] }) {
  const [query, setQuery] = useState('');
  const results = useMemo(() => searchCatalog(query, catalog), [query, catalog]);
  const added = useMemo(
    () => new Map(control.layers.map(layer => [layer.catalogId, layer])),
    [control.layers],
  );

  return (
    <>
      <label className="laym-search">
        <SearchIcon aria-hidden="true" />
        <input
          type="search"
          value={query}
          placeholder="Satellite, topo, night, NASA…"
          aria-label="Search the layer catalog"
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>

      {results.length === 0 ? (
        <p className="laym-empty">
          Nothing in the catalog matches “{query}”.
          {' '}Any tile, GeoJSON, KML, CZML, 3D Tiles or terrain URL can be added by hand from the Layers tab.
        </p>
      ) : (
        <ul className="laym-cat">
          {results.map((entry) => {
            const layer = added.get(entry.id);
            const action = layer ? (layer.visible ? 'Hide' : 'Show') : 'Add';
            return (
              <li key={entry.id} className={`laym-cat-row${added.has(entry.id) ? ' is-added' : ''}`}>
                <span className="laym-name">{entry.name}</span>
                <span className="laym-desc">{entry.description}</span>
                <span className="laym-credit">
                  {entry.attribution.url
                    ? <a href={entry.attribution.url} target="_blank" rel="noreferrer noopener">{entry.attribution.text}</a>
                    : entry.attribution.text}
                  {entry.attribution.licence && <> · <span className="laym-licence">{entry.attribution.licence}</span></>}
                </span>
                <button
                  className="laym-add"
                  type="button"
                  aria-label={`${action} ${entry.name}`}
                  onClick={() => layer ? control.toggle(layer.id) : control.addFromCatalog(entry)}
                >
                  {action}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

// ---- icons -----------------------------------------------------------------
// Local rather than added to `ui/icons.tsx`: they exist for this panel's row
// controls and nothing else uses them yet. Same 24-box, same stroke weight, so
// they sit with the shared set if they ever earn a place in it.

type P = SVGProps<SVGSVGElement>;
const S = (props: P) => ({
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.7,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
  ...props,
});

const EyeIcon = (p: P) => (
  <svg {...S(p)}><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" /><circle cx="12" cy="12" r="2.6" /></svg>
);
const EyeOffIcon = (p: P) => (
  <svg {...S(p)}><path d="M3 3l18 18" /><path d="M10.6 6.1A9.9 9.9 0 0 1 12 6c6.4 0 10 6 10 6a17 17 0 0 1-3.2 3.8M6.2 8.3A17 17 0 0 0 2 12s3.6 6 10 6a10 10 0 0 0 3.3-.5" /></svg>
);
const ChevronUpIcon = (p: P) => <svg {...S(p)}><path d="m6 14 6-6 6 6" /></svg>;
const ChevronDownIcon = (p: P) => <svg {...S(p)}><path d="m6 10 6 6 6-6" /></svg>;
const TrashIcon = (p: P) => (
  <svg {...S(p)}><path d="M4 7h16M9.5 7V5.5A1.5 1.5 0 0 1 11 4h2a1.5 1.5 0 0 1 1.5 1.5V7M6.5 7l.8 12a1.6 1.6 0 0 0 1.6 1.5h6.2a1.6 1.6 0 0 0 1.6-1.5l.8-12" /></svg>
);
