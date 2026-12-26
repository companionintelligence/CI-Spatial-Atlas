import { photoTimeLabel, type PhotoClock } from '../model/photoClock.js';
import { displayPlaceName } from '../model/browse.js';
import { clockFace } from '../model/clockPicker.js';
import { useNearbyPlaces } from '../memory/nearbyPlaces.js';
import { DayWeather } from './DayWeather.js';
import { PlaceContext } from './PlaceContext.js';
import { CaptionEditor } from './CaptionEditor.js';
import { showRows } from './keyboardPlace.js';
import { samplePlaceContext } from '../story/samplePlaces.js';
import { coversPlace, type MapPack } from '../offline/maps.js';
import { useLayoutEffect, useRef, useId, useState } from 'react';
import { ExternalArrow, StreetViewDialog } from './StreetViewDialog.js';
import { PinIcon, ClockIcon, CameraIcon, PlaneIcon, SaveIcon, BuildingIcon, EnlargeIcon, PlayIcon } from './icons.js';
import { mediaFull, mediaThumb, mediaVideo, whenClock, whenLine, type AtlasMemory, type AtlasPlaceSummary } from '../model/atlasModel.js';
import type { MemoryWeather } from '../memory/weather.js';
import { streetViewEmbedAvailable, streetViewPanoramaUrl } from '../memory/streetview.js';
import './MemoryInspector.css';

const fmtDate = (ms: number, timeZone?: string) =>
  clockFace(ms, timeZone ?? 0).whenDate;

function formatDuration(mins: number): string {
  if (mins < 60) return `${Math.round(mins)} min`;
  const h = Math.floor(mins / 60);
  const m = Math.round(mins % 60);
  return m ? `${h}h ${m}m` : `${h}h`;
}

interface AerialAction {
  onRooftop?: (m: AtlasMemory) => void;
  rooftopBusy?: boolean;
  rooftop3D?: boolean;
}

function PlaceViews({ memory, panorama, onRooftop, rooftop3D, rooftopBusy }: AerialAction & {
  memory: AtlasMemory;
  panorama: string;
}) {
  const description = useId();
  const [preview, setPreview] = useState(false);
  const configured = streetViewEmbedAvailable();
  const maps = (
    <a className={configured ? 'street-external' : 'atlas-btn'} href={panorama} target="_blank"
      rel="noopener noreferrer" referrerPolicy="no-referrer" aria-describedby={description}
      title="Explore 360° in Google Maps">
      {configured ? 'Open Maps' : 'Street View'} <ExternalArrow />
    </a>
  );
  return (
    <div className="memory-views">
      <div className="atlas-insp-actions">
        {onRooftop && (
          <button type="button" className="atlas-btn" disabled={rooftopBusy} aria-busy={rooftopBusy}
            title={rooftop3D ? 'Load 3D buildings and fly to the surface here' : 'Fly closer for an aerial view'} onClick={() => onRooftop(memory)}>
            <BuildingIcon aria-hidden="true" />{rooftopBusy ? 'Flying…' : rooftop3D ? '3D rooftop' : 'Fly closer'}
          </button>
        )}
        {configured ? (
          <button type="button" className="atlas-btn" aria-haspopup="dialog" aria-describedby={description}
            title="Explore a nearby panorama in Atlas"
            onClick={event => { event.currentTarget.focus(); setPreview(true); }}>
            <CameraIcon aria-hidden="true" />Street View
          </button>
        ) : maps}
      </div>
      <div className="memory-views-credit">
        <span id={description}>Google Maps · Current coverage</span>
        {configured && maps}
      </div>
      {preview && <StreetViewDialog memory={memory} panorama={panorama} dismiss={() => setPreview(false)} />}
    </div>
  );
}

// Wait for the original to load before covering the preview. Never follow a
// thumbnail to a different origin or preload an entire journey during playback.
function VisitPhoto({ memory, preview, upgrade, onError }: {
  memory: AtlasMemory; preview: string; upgrade: boolean; onError: () => void;
}) {
  const [loaded, setLoaded] = useState(false);
  const full = upgrade && memory.media?.kind === 'image' && mediaFull(memory);
  let original: string | undefined;
  if (full && full !== preview && typeof window !== 'undefined') {
    try {
      const small = new URL(preview, window.location.href);
      const large = new URL(full, window.location.href);
      if (large.origin === small.origin && !large.username && !large.password &&
          (large.protocol === 'https:' || large.origin === window.location.origin)) original = large.href;
    } catch { /* Retain the usable preview. */ }
  }
  return <>
    <img className="hero-media" src={preview} alt="" referrerPolicy="no-referrer" onError={onError}/>
    {original && <img className="hero-media visit-original" src={original} alt=""
      loading="lazy" decoding="async" referrerPolicy="no-referrer"
      style={{ opacity: loaded ? 1 : 0 }} onLoad={() => setLoaded(true)} />}
  </>;
}

function CameraClock({ info, onChange, children }: {
  info: PhotoClock; onChange: (day: boolean) => boolean; children: React.ReactNode;
}) {
  const [day, setDay] = useState(false);
  const [error, setError] = useState(false);
  return <details className="photo-clock">
    <summary>{children}<span>{info.corrected ? 'Camera time' : 'Adjust time'}</span></summary>
    <p>{info.corrected ? 'Using the camera clock in ' + info.zone + '.' :
      'If this camera saved local time without a timezone, use the clock at the photo location.'}</p>
    <b>{photoTimeLabel(info.corrected ? info.saved : info.local, info.zone)}</b>
    <label><input type="checkbox" checked={day} onChange={e => setDay(e.target.checked)}/>
      Include other photos from this camera date and time zone</label>
    <button className="atlas-btn primary" type="button" onClick={() => setError(!onChange(day))}>
      {info.corrected ? 'Restore saved time' : 'Use camera time'}
    </button>
    <p>Changes the timeline, sunlight and weather here. The time in Memory stays as it is.</p>
    {error && <p role="status">Atlas could not save this choice.</p>}
  </details>;
}

interface InspectorProps extends AerialAction {
  photoClock?: PhotoClock;
  onClockChange?: (day: boolean) => boolean;
  serverMap?: MapPack | null;
  memory: AtlasMemory | null;
  related: AtlasMemory[];
  place?: AtlasPlaceSummary | null;
  placeDescription?: string;
  weather?: MemoryWeather | null;
  sample?: boolean;
  onDismiss?: () => void;
  onRead?: () => void;
  onFly: (m: AtlasMemory) => void;
  onExpand: () => void;
  collected: boolean;
  onCollect?: () => void;
  caption?: string;
  onCaption?: (text: string) => void;
  notKept?: boolean;
}

function VisitList({ title, items, selected, choose }: {
  title: string;
  items: AtlasMemory[];
  selected: string;
  choose: (m: AtlasMemory) => void;
}) {
  const [start, setStart] = useState(() => Math.max(0, items.findIndex(m => m.id === selected) - 15));
  const [limit, setLimit] = useState(start + 30);
  return <section className="memory-stops">
    <h3>{title}</h3>
    {start > 0 && <button className="info-text-action" onClick={(event) =>
      showRows(event, () => setStart(Math.max(0, start - 30)), event.currentTarget.nextElementSibling, 'previousElementSibling')}>Show previous</button>}
    {items.slice(start, limit).map(m => {
      const photo = mediaThumb(m);
      return <button type="button" key={m.id} className="visit-row"
        aria-current={m.id === selected ? 'true' : undefined} onClick={() => choose(m)}>
        {photo ? <img src={photo} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <PinIcon/>}
        <span><b>{m.title}</b><small>{[m.whenDate, m.whenTime].filter(Boolean).join(' · ')}</small></span>
        {m.id === selected && <span className="current-stop">Here</span>}
      </button>;
    })}
    {limit < items.length && <button className="info-text-action" onClick={(event) =>
      showRows(event, () => setLimit(limit + 30), event.currentTarget.previousElementSibling)}>Show more</button>}
  </section>;
}

export function MemoryInspector(props: InspectorProps) {
  const { memory } = props;
  const nearby = useNearbyPlaces(memory?.lat, memory?.lon);
  const [expanded, setExpanded] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const [failedImage, setFailedImage] = useState<string>();
  const scroll = useRef<HTMLDivElement>(null);
  const peek = useRef<HTMLButtonElement>(null);
  const comingFromList = useRef(false);
  const previous = useRef(memory?.id);
  // Reading a visit list shouldn't move the map or leave the next title
  // scrolled off-screen. The card is a single scroll surface below the toolbar.
  useLayoutEffect(() => {
    const pane = scroll.current;
    if (pane) {
      const here = browsing && pane.querySelector<HTMLElement>('.visit-row[aria-current=true]');
      pane.scrollTop = here
        ? pane.scrollTop + here.getBoundingClientRect().top - pane.getBoundingClientRect().top - (pane.clientHeight - here.offsetHeight) / 2
        : 0;
    }
    if (memory?.id !== previous.current) {
      if (!comingFromList.current) setExpanded(false);
      setBrowsing(false);
      setFailedImage(undefined);
      previous.current = memory?.id;
      comingFromList.current = false;
    }
  }, [memory?.id, browsing, expanded]);

  if (!memory) return null;
  const { place, placeDescription, related, weather, onRead, onDismiss, onCollect, collected,
    serverMap, onRooftop, rooftop3D, rooftopBusy, onFly, onExpand, sample, caption, onCaption, notKept } = props;
  const panorama = streetViewPanoramaUrl(memory.lat, memory.lon);
  const src = mediaThumb(memory);
  const hero = src === failedImage ? undefined : src;
  const videoUrl = mediaVideo(memory);
  const visits = place?.memories ?? [];
  const others = related.filter(m => !visits.some(v => v.id === m.id));
  const showList = visits.length > 1 || related.length > 0;
  const context = sample ? samplePlaceContext(memory.id) : undefined;
  const site = displayPlaceName(memory.place || place?.name);
  const city = site?.split(',')[0];
  /** A place in a map file often has only one name, which is the title already. */
  const where = site === memory.title ? undefined : site;
  const time = whenClock(memory);
  const when = whenLine(memory);
  const dateLine = when && <span className="memory-time"><ClockIcon/>{when}</span>;
  const peekWeather = weather
    ? [weather.overrideClock ? 'Chosen' : weather.illustrative ? 'Sample' : null, Math.round(weather.tempC) + '°C', weather.code >= 0 ? weather.label : null]
      .filter(Boolean).join(' · ') : null;
  const onVisit = (m: AtlasMemory) => {
    comingFromList.current = memory.id !== m.id;
    setBrowsing(false);
    onFly(m);
    scroll.current?.focus({ preventScroll: true });
  };
  // The pressed button goes away with its size of the card, so the keyboard goes on from what takes its place.
  const resize = (full: boolean) => {
    setExpanded(full);
    if (!full) setBrowsing(false);
    requestAnimationFrame(() => (full ? scroll : peek).current?.focus({ preventScroll: true }));
  };
  const closeMobile = () => resize(false);
  return <aside className={'atlas-inspector memory-detail ' + (expanded ? 'mobile-expanded' : 'mobile-peek')}
    aria-label="Memory detail" onPointerDown={onRead} onWheel={onRead} onKeyDown={event => {
      if (event.key === 'Escape' && event.target instanceof HTMLTextAreaElement) {
        event.stopPropagation();
        event.currentTarget.querySelector<HTMLElement>('.memory-scroll')?.focus({ preventScroll: true });
        return;
      }
      if (event.key === 'Escape' && (browsing || expanded)) {
        event.stopPropagation();
        if (browsing) { setBrowsing(false); scroll.current?.focus({ preventScroll: true }); }
        else closeMobile();
      }
      onRead?.();
    }}>
    <div className="memory-head">
      <button type="button" className="atlas-insp-peek" ref={peek} aria-expanded={expanded}
        aria-label={'Expand details for ' + memory.title} onClick={() => resize(true)}>
        {hero && <img key={hero} className="peek-thumbnail" src={hero} alt="" referrerPolicy="no-referrer"
          onError={() => setFailedImage(hero)}/>}
        <span className="atlas-insp-peek-main">
          <span className="atlas-insp-peek-title">{memory.title}</span>
          <span className="atlas-insp-peek-weather">{peekWeather || where || time}</span>
        </span>
        {memory.whenDate && <span className="atlas-insp-peek-date">{memory.whenDate}</span>}
        <svg className="atlas-insp-peek-arrow" width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M4 11L9 6L14 11" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg>
      </button>
      <div className="memory-tabs" role="group" aria-label="Memory views">
        <button type="button" aria-pressed={!browsing} onClick={() => setBrowsing(false)}>Overview</button>
        {showList && <button type="button" aria-pressed={browsing} onClick={() => setBrowsing(true)}>
          {visits.length > 1 ? (sample && city && city.length < 15 ? 'In ' + city : 'At this place') + ' · ' + visits.length : 'Around this time'}</button>}
      </div>
      <button className="memory-collapse" type="button" aria-label="Collapse details" onClick={closeMobile}>
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M4 7L9 12L14 7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg>
      </button>
      {onDismiss && <button className="dismiss-memory" type="button" aria-label="Close memory" onClick={onDismiss}>×</button>}
    </div>
    <div className="memory-scroll" ref={scroll} tabIndex={0} role="region" aria-label={memory.title}>
      {browsing && showList && <div className="memory-history">
        {visits.length > 1 && <VisitList key={memory.id} title={site || 'Moments at this place'} items={visits}
          selected={memory.id} choose={onVisit}/>}
        {others.length > 0 && <VisitList title="Around this time" items={others} selected={memory.id} choose={onVisit}/>}
      </div>}
      <div hidden={browsing && showList}>
        {hero || videoUrl ? (
          <button className="atlas-insp-hero" onClick={onExpand} aria-label={videoUrl ? 'Play full video' : 'Open full image'}>
            {hero ? <VisitPhoto key={hero} memory={memory} preview={hero} upgrade={!onRead} onError={() => setFailedImage(hero)}/>
              : <span className="hero-media hero-video-placeholder">Play video</span>}
            <span className={'expand-hint' + (videoUrl ? ' is-video' : '')}>{videoUrl ? <PlayIcon/> : <EnlargeIcon/>}</span>
          </button>
        ) : null}
        <div className="atlas-insp-body" key={memory.id}>
          <header className="memory-heading">
            {props.photoClock && props.onClockChange
              ? <CameraClock key={memory.id + time} info={props.photoClock} onChange={props.onClockChange}>{dateLine}</CameraClock>
              : dateLine}
            <h2 className="atlas-insp-title">{memory.title}</h2>
            <div className="memory-location">
              {where && <div className="memory-city"><PinIcon/><span>{where}</span></div>}
              {peekWeather && <button className="weather-jump" type="button" onClick={() => {
                const panel = scroll.current?.querySelector<HTMLElement>('.day-weather');
                if (!panel || !scroll.current) return;
                const target = panel.querySelector<HTMLElement>('summary,button');
                target?.focus({ preventScroll: true });
                scroll.current.scrollTop += panel.getBoundingClientRect().top - scroll.current.getBoundingClientRect().top - 12;
              }}>{peekWeather} ↓</button>}
            </div>
          </header>
          {memory.narrative && <p className="memory-story">{memory.narrative}</p>}
          <div className="memory-tools">
            <div className="atlas-insp-actions">
              <button className="atlas-btn primary" onClick={() => { closeMobile(); onFly(memory); }}><PlaneIcon/>Fly here</button>
              {onCollect && <button className={'atlas-btn' + (collected ? ' collected' : '')} aria-pressed={collected}
                title={collected ? 'Remove from your scrapbook' : 'Save to your scrapbook'} onClick={onCollect}>
                <SaveIcon/>{collected ? 'Saved' : 'Save'}
              </button>}
            </div>
            {serverMap && <div className="atlas-meta-row"><PinIcon/>
              {coversPlace(serverMap, memory.lat, memory.lon) ? 'Saved map' : 'Outside the saved area'}
            </div>}
            {!serverMap && panorama && <PlaceViews memory={memory} panorama={panorama}
              rooftop3D={rooftop3D} rooftopBusy={rooftopBusy}
              onRooftop={onRooftop && (m => { closeMobile(); onRooftop(m); })}/>}
          </div>
          <DayWeather memory={memory} weather={weather} offline={!!serverMap}/>
          <PlaceContext context={context} description={placeDescription} placeName={city}
            lat={memory.lat} lon={memory.lon} offline={!!serverMap}/>
          {onCaption && <CaptionEditor nearby={nearby} memory={memory} weather={weather} saved={caption} notKept={notKept} onSave={onCaption}/>}
          <details className="memory-details">
            <summary>Location and details</summary>
            {memory.place && site !== memory.place && <p>{memory.place}</p>}
            {panorama && <p>{memory.lat!.toFixed(5)}, {memory.lon!.toFixed(5)}</p>}
            {memory.durationMinutes != null && memory.durationMinutes > 0 && <p>Duration · {formatDuration(memory.durationMinutes)}</p>}
            {memory.category && <p>{memory.category}</p>}
            {place && place.visits > 1 && <p>{place.visits} {sample ? 'moments' : 'visits'}{Number.isFinite(place.firstMs) &&
              ` · ${fmtDate(place.firstMs, memory.timeZone)} – ${fmtDate(place.lastMs, memory.timeZone)}`}</p>}
            {!!memory.tags?.length && <div className="atlas-tags">{memory.tags.map(t => <span className="atlas-tag" key={t}>{t}</span>)}</div>}
          </details>
        </div>
      </div>
    </div>
  </aside>;
}
