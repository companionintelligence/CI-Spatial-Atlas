import { localOnly } from '../localOnly.js';
import { useEffect, useRef } from 'react';
import { InstallAtlas } from './InstallAtlas.js';
import { byMouse } from './keyboardPlace.js';
import { onPressOutside } from './pressOutside.js';
import { commandKeys } from './shortcuts.js';
import type { SceneModeName } from '../renderers/CesiumStoryViewer.js';
import {
  BrandMark, ClockIcon, GlobeIcon, PeopleIcon, ImagesIcon, CameraIcon,
  SearchIcon, ExchangeIcon, SlidesIcon, PencilIcon, ARIcon,
  CloudIcon, FlagIcon, InfoIcon, PinIcon, PlaneIcon,
} from './icons.js';

/** One entry of the More menu. */
interface RailItem {
  label: string;
  Icon: typeof CloudIcon;
  onClick: () => void;
  active?: boolean;
  badge?: number;
}
export function Rail({
  onFrameAll, onPeople, peopleOpen, onCollections, collectionsOpen, scrapbookCount,
  onPresent, onInterop, interopOpen, canPresent, importedCount, onDraw, drawing,
  onScenes, scenesOpen, sceneCount, authoring = true, interopEnabled = true,
  onMemory, memoryConnected, memoryOpen, myMap, onAbout, reportHref,
}: {
  /** Omitted when nobody is named on these memories. */
  onPeople?: () => void;
  peopleOpen: boolean;
  onCollections: () => void;
  collectionsOpen: boolean;
  scrapbookCount: number;
  onPresent: () => void;
  onInterop: () => void;
  interopOpen: boolean;
  /** A story with no authored scenes has nothing to present — the control is
   *  hidden rather than shown disabled, for the same reason the old "Settings
   *  (coming soon)" button was removed below. */
  canPresent: boolean;
  importedCount: number;
  /** Without the map there is nothing to draw on. */
  onDraw?: () => void;
  /** Armed state, so the rail shows a tool is live — a drawing mode that looks
   *  identical to browsing is how people lose a click. */
  drawing: boolean;
  onFrameAll: () => void;
  onScenes: () => void;
  scenesOpen: boolean;
  /** Badge, and the honest signal that a story is being written. */
  sceneCount: number;
  /** Drawing and scene editing are hidden on a bundled demo. */
  authoring?: boolean;
  /** Local file import and export work on the demo too, without a Memory server. */
  interopEnabled?: boolean;
  /** Opens the connect dialog, or the connection's own one once there is a connection. */
  onMemory?: () => void;
  /** Switches between the sample and the map kept on this device. Omitted when a Memory or a
   *  linked story is open, which take the place of both. */
  myMap?: { open: boolean; show: (open: boolean) => void };
  onAbout: () => void;
  /** Where to report the story on screen, when somebody shared it with a link. */
  reportHref?: string;
  memoryConnected?: boolean;
  memoryOpen?: boolean;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const inside = (target: Element) => menu.current?.contains(target) ?? true;
    const close = () => { if (menu.current) menu.current.open = false; };
    const focus = (e: Event) => { if (!inside(e.target as Element)) close(); };
    // Escape is for the menu alone, so this hears it before whatever lies behind the menu.
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !menu.current?.open) return;
      e.stopImmediatePropagation();
      close();
      menu.current.querySelector('summary')?.focus();
    };
    const stop = onPressOutside(inside, close);
    window.addEventListener('focusin', focus);
    window.addEventListener('keydown', key, { capture: true });
    return () => {
      stop();
      window.removeEventListener('focusin', focus);
      window.removeEventListener('keydown', key, { capture: true });
    };
  }, []);
  const items: RailItem[] = [
    { label: 'Explore all memories', Icon: GlobeIcon, onClick: onFrameAll },
    ...(onPeople ? [{ label: 'People', Icon: PeopleIcon, onClick: onPeople, active: peopleOpen }] : []),
    ...(canPresent ? [{ label: 'Play guided journey', Icon: SlidesIcon, onClick: onPresent }] : []),
    ...(interopEnabled ? [{ label: 'Import & export', Icon: ExchangeIcon, onClick: onInterop, active: interopOpen, badge: importedCount }] : []),
    ...(authoring && onDraw ? [{ label: drawing ? 'Stop drawing' : 'Draw on the globe', Icon: PencilIcon, onClick: onDraw, active: drawing }] : []),
    ...(authoring ? [{ label: 'Scenes', Icon: CameraIcon, onClick: onScenes, active: scenesOpen, badge: sceneCount }] : []),
    ...(myMap ? [myMap.open
      ? { label: 'View the sample journey', Icon: PlaneIcon, onClick: () => myMap.show(false) }
      : { label: 'My own map', Icon: PinIcon, onClick: () => myMap.show(true) }] : []),
    ...(onMemory ? [{ label: memoryConnected ? 'Manage Companion Memory' : 'Connect to Companion Memory',
      Icon: CloudIcon, onClick: onMemory, active: memoryOpen }] : []),
    { label: 'About Atlas', Icon: InfoIcon, onClick: onAbout },
  ];
  return <>
    <button className="atlas-nav-action saved-button" title="Scrapbook" aria-label="Scrapbook"
        aria-pressed={collectionsOpen} onClick={onCollections}>
      <ImagesIcon/><span>Scrapbook</span>{scrapbookCount > 0 && <b>{scrapbookCount}</b>}
    </button>
    <details className="atlas-more" ref={menu}>
      <summary aria-label="More tools" title="More tools">
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="5" cy="12" r="1.9"/><circle cx="12" cy="12" r="1.9"/><circle cx="19" cy="12" r="1.9"/>
        </svg>
      </summary>
      <nav aria-label="More tools">
        {items.map(({ label, Icon, onClick, active, badge }) =>
          <button type="button" key={label} aria-label={label} aria-pressed={active} onClick={() => {
            if (menu.current) { menu.current.open = false; if (!byMouse()) menu.current.querySelector('summary')?.focus(); }
            onClick();
          }}>
            <Icon/>{label}{badge ? <b>{badge}</b> : null}
          </button>)}
        {reportHref && <a href={reportHref}><FlagIcon/>Report this story</a>}
        <InstallAtlas />
      </nav>
    </details>
  </>;
}

const SCENE_MODES: { id: SceneModeName; short: string; label: string }[] = [
  { id: '3d', short: '3D', label: 'Globe' },
  { id: 'columbus', short: '2.5D', label: 'Flat map with height' },
  { id: '2d', short: '2D', label: 'Flat map' },
];

export function TopBar({
  sound, onSound, onSearch, onFrameAll, tools, onJournal, journalOpen, onViewInAR, onViewInVR, handoffError,
  live, sample, localData, kept, layers,
  sceneMode = '3d', onSceneMode,
  deviceNote, onConnect,
}: {
  sound?: boolean;
  onSound?: () => void;
  onSearch: () => void;
  onJournal?: () => void;
  journalOpen?: boolean;
  tools?: React.ReactNode;
  /** Frame the camera on every located memory. Beside the projection control
   *  because both answer "where am I looking from", not "what is on the map". */
  onFrameAll?: () => void;
  /** Reload into the AR entry. Passed only where the device can start AR and the
   *  page is not in an iOS WebView (see `useViewInAR`); absent means no control. */
  onViewInAR?: () => void;
  /** Reload into the immersive VR root, carrying local files in this tab. */
  onViewInVR?: () => void;
  handoffError?: string | null;
  /** A short message about the location or notification controls, when the
   *  user has to act (permission refused, no position, and so on). */
  deviceNote?: string | null;
  live?: boolean;
  /** Showing the bundled demo story because no Companion Memory is connected. */
  sample?: boolean;
  /** Locally imported files are on this globe but have not been saved to Memory. */
  localData?: boolean;
  /** That map is kept on this device, not only while this tab is open. */
  kept?: boolean;
  /** Opens the connect sheet from the demo badge: the one place a visitor is told how to
   *  see their own memories. */
  onConnect?: () => void;
  /** Map-layers control, rendered inline in the bar. */
  layers?: React.ReactNode;
  /** Projection. Sits beside the layer control because it is the same kind of
   *  decision — how the world is drawn, not what is on it. */
  sceneMode?: SceneModeName;
  onSceneMode?: (mode: SceneModeName) => void;
}) {
  const cycleTarget = sceneMode === '3d' ? '2d' : '3d';
  const currentProjection = sceneMode === '3d' ? '3D globe' : sceneMode === '2d' ? '2D flat map' : '2.5D map with height';
  const targetProjection = cycleTarget === '2d' ? '2D flat map' : '3D globe';
  return (
    <header className="atlas-mast">
      <button className="atlas-signature" aria-label="Companion Atlas · Fit all places" onClick={onFrameAll}>
        <BrandMark gradientId="atlas-bm-top" aria-hidden="true" /> <span>Atlas</span>
      </button>
      <nav className="atlas-tools" aria-label="Primary">
        <button className="atlas-nav-action" title={`Search memories and places (${commandKeys('K')})`} aria-label="Search memories and places"
          aria-keyshortcuts="Meta+K Control+K" onClick={onSearch}><SearchIcon/><span>Search</span></button>
        {localOnly() && <button className="atlas-nav-action" title="Walking directions" aria-label="Walking directions"
          onClick={() => void import('../offline/directions.js').then(m => m.openDirections())}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" width="19" height="19" aria-hidden="true">
            <path d="M6 16h11a4 4 0 0 0 0-8H6m3-3L6 8l3 3"/><circle cx="5" cy="16" r="2"/>
          </svg><span>Directions</span></button>}
        {onJournal && <button className="atlas-nav-action" title="Memories" aria-label="Memories"
          aria-pressed={journalOpen} onClick={onJournal}><ClockIcon/><span>Memories</span></button>}
        {layers}
        {tools}
      </nav>
      <div className="atlas-account">
        {onSound && <button className="atlas-icon-btn atlas-sound" type="button" aria-pressed={sound}
          aria-label="Sound effects" title={sound ? 'Mute sound effects' : 'Enable sound effects'} onClick={onSound}>
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 9h4l5-4v14l-5-4H3z"/>
            <path d={sound ? 'M16 8a6 6 0 0 1 0 8M19 5a10 10 0 0 1 0 14' : 'm16 9 6 6m0-6-6 6'}/>
          </svg>
        </button>}
        {localData && <span className="atlas-origin" title={`${kept ? 'Kept on this device only' : 'Not saved: these files go when you close Atlas'}. Export the map in Import & export.`}>Local</span>}
        {live && <span className="atlas-origin connected" title="Connected to Companion Memory">Connected</span>}
        {sample && onConnect && <button type="button" className="atlas-connect-action" title="Connect your memories" aria-label="Connect your memories" onClick={onConnect}>
          <CloudIcon/><span>Connect memories</span>
        </button>}
      {onViewInAR && (
        // Beside fit-all: both change where the world is seen from. Activating it
        // reloads the page in the AR entry, so the renderer is never switched
        // under a mounted globe.
        <button
          className="atlas-icon-btn"
          data-label="AR"
          title="View in AR: place the globe in your room"
          aria-label="View in AR"
          onClick={onViewInAR}
        >
          <ARIcon />
        </button>
      )}
      {onViewInVR && (
        <button
          className="atlas-icon-btn"
          data-label="VR"
          title="View in VR on this device"
          aria-label="View in VR"
          onClick={onViewInVR}
        >
          <GlobeIcon />
        </button>
      )}
      </div>
      <div className="atlas-projection">
      {onSceneMode && (
        // A three-way segmented control rather than a 2D/3D toggle: Columbus is
        // a real third answer — a flat map that still has height, which is
        // where a 3D tileset or a raised track still reads and plain 2D
        // flattens it away. A toggle would have hidden it or dropped it.
        <div className="atlas-scenemode" role="group" aria-label="Projection">
          {SCENE_MODES.map(({ id, short, label }) => (
            <button
              key={id}
              type="button"
              className={`atlas-scenemode-btn${sceneMode === id ? ' active' : ''}`}
              data-mode={id}
              aria-pressed={sceneMode === id}
              title={label}
              aria-label={label}
              onClick={() => onSceneMode(id)}
            >
              {short}
            </button>
          ))}
        </div>
      )}
      {onSceneMode && (
        // The same capability in one button, for a bar too narrow to hold
        // three. Which of the two is shown is a CSS decision (see atlas.css);
        // both are always in the DOM, so nothing here depends on measuring the
        // viewport in JavaScript. A cycle button is a weaker affordance than a
        // segmented control — you cannot see the options — so its visible text
        // shows the current projection while its accessible name gives the
        // switch target.
        <button
          type="button"
          className="atlas-scenemode-cycle"
          data-label="View"
          title={`Currently ${currentProjection}; switch to ${targetProjection}`}
          aria-label={`Currently ${currentProjection}; switch to ${targetProjection}`}
          onClick={() => onSceneMode(cycleTarget)}
        >
          {SCENE_MODES.find(({ id }) => id === sceneMode)?.short}
        </button>
      )}
      </div>
      {deviceNote && <span className="atlas-device-note" role="status">{deviceNote}</span>}
      {handoffError && <span className="atlas-device-note" role="alert">{handoffError}</span>}
    </header>
  );
}
