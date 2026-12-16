import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PinIcon, ClockIcon, CameraIcon, SunIcon, MoonIcon, PlaneIcon, SaveIcon, BuildingIcon } from './icons.js';
import { mediaThumb, mediaVideo, type AtlasMemory, type AtlasPlaceSummary } from '../model/atlasModel.js';
import type { MemoryWeather } from '../memory/weather.js';
import { streetViewAvailable, streetViewMessage, streetViewPanoramaUrl } from '../memory/streetview.js';
import { useStreetView } from '../story/useStreetView.js';
import './MemoryInspector.css';
import './StreetView.css';

const fmtDate = (ms: number) =>
  new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

/** "2 years 4 months" — how long this place has been part of the person's life. */
function spanLabel(firstMs: number, lastMs: number): string {
  const days = Math.max(0, Math.round((lastMs - firstMs) / 86_400_000));
  if (days < 1) return 'same day';
  if (days < 31) return `over ${days} day${days === 1 ? '' : 's'}`;
  const months = Math.round(days / 30.44);
  if (months < 24) return `over ${months} month${months === 1 ? '' : 's'}`;
  const years = Math.floor(months / 12);
  const rem = months % 12;
  return `over ${years} year${years === 1 ? '' : 's'}${rem ? ` ${rem} mo` : ''}`;
}

function formatDuration(mins: number): string {
  if (mins < 60) return `${Math.round(mins)} min`;
  const h = Math.floor(mins / 60);
  const m = Math.round(mins % 60);
  return m ? `${h}h ${m}m` : `${h}h`;
}

const TOD_LABEL: Record<AtlasMemory['tod'], string> = { dawn: 'Dawn', day: 'Daylight', dusk: 'Dusk', night: 'Night' };

/**
 * The moment badge: time of day, wall clock, and available weather context.
 * Archive values are modeled estimates, not observations at this exact place.
 */
function MomentBadge({ memory, weather }: { memory: AtlasMemory; weather?: MemoryWeather | null }) {
  return (
    <div className="now">
      {memory.tod === 'night' ? <MoonIcon /> : <SunIcon />}{TOD_LABEL[memory.tod]} · {memory.whenTime} solar
      {/* No weather is the common case — the archive has gaps and lags real time
          by days — so it drops out silently rather than leaving an empty chip. */}
      {weather && <span className="wx">
        {weather.source === 'embedded' ? '' : 'Est. '}{Math.round(weather.tempC)}°C · {weather.label}
        {weather.attribution && <>{' · '}<a href={weather.attribution.url} target="_blank" rel="noopener noreferrer" title={weather.attribution.text} aria-label={`${weather.attribution.text}, ${weather.attribution.licence}`}>Open-Meteo · {weather.attribution.licence}</a></>}
      </span>}
    </div>
  );
}

interface AerialAction {
  onRooftop?: (m: AtlasMemory) => void;
  rooftopBusy?: boolean;
}

function ExternalArrow() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6"
      strokeLinecap="round" strokeLinejoin="round"><path d="M3 13 13 3M4 3h9v9" /></svg>
  );
}

function StreetViewImage({ memory, retry }: { memory: AtlasMemory; retry: () => void }) {
  const { shot, status } = useStreetView(memory, { width: 640, height: 400 });
  const [phase, setPhase] = useState<'loading' | 'loaded' | 'failed' | 'timeout'>('loading');
  useEffect(() => {
    if (!shot || phase !== 'loading') return;
    const timer = window.setTimeout(() => setPhase('timeout'), 12_000);
    return () => window.clearTimeout(timer);
  }, [shot, phase]);

  const error = status === 'checking' ? null : status === 'idle' ? 'unavailable'
    : status !== 'found' ? status : phase === 'failed' ? 'unavailable' : phase === 'timeout' ? 'timeout' : null;
  return (
    <figure className="street-frame">
      {shot && !error && (
        <img src={shot.url} referrerPolicy="strict-origin" onError={() => setPhase('failed')}
          onLoad={() => setPhase('loaded')} hidden={phase !== 'loaded'}
          alt={`Street View near ${memory.place || memory.title}`} />
      )}
      <figcaption role="status" aria-atomic="true">
        {error ? streetViewMessage[error] : phase === 'loaded'
          ? <><span translate="no">Google Maps</span> · {shot?.captured ? `Captured ${shot.captured}` : 'Capture date unavailable'}</>
          : status === 'checking' ? 'Checking nearby streets…' : 'Loading Street View…'}
      </figcaption>
      {(error === 'timeout' || error === 'unavailable') && <button type="button" onClick={retry}>Try again</button>}
    </figure>
  );
}

/** Street View cannot share the screen with a non-Google basemap. Use an
 * opaque native modal and an opaque backdrop, including during loading. */
function StreetViewDialog({ memory, panorama, dismiss }: {
  memory: AtlasMemory; panorama: string; dismiss: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [attempt, setAttempt] = useState(0);
  const title = useId();
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return createPortal(
    <dialog ref={dialog} className="atlas-street" aria-labelledby={title}
      onKeyDown={event => event.stopPropagation()}
      onCancel={event => { event.preventDefault(); dismiss(); }}>
      <header>
        <div>
          <span>Street View</span>
          <h2 id={title}>{memory.place || memory.title}</h2>
        </div>
        <button type="button" aria-label="Close Street View" onClick={dismiss}>
          <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7"
            strokeLinecap="round"><path d="m5 5 10 10M5 15 15 5" /></svg>
        </button>
      </header>
      <StreetViewImage key={attempt} memory={memory} retry={() => {
        dialog.current?.querySelector('button')?.focus();
        setAttempt(value => value + 1);
      }} />
      <footer>
        <span>Your memory · {memory.whenDate}</span>
        <a href={panorama} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
          Explore in Google Maps <ExternalArrow />
        </a>
      </footer>
    </dialog>, document.body,
  );
}

function PlaceViews({ memory, panorama, onRooftop, rooftopBusy }: AerialAction & {
  memory: AtlasMemory;
  panorama: string;
}) {
  const description = useId();
  const [preview, setPreview] = useState(false);
  const configured = streetViewAvailable();
  const maps = (
    <a className={configured ? 'memory-views-link' : 'atlas-btn'} href={panorama} target="_blank"
      rel="noopener noreferrer" referrerPolicy="no-referrer" aria-describedby={description}
      title="Open this location in Google Maps in a new tab">
      {configured ? 'Explore 360°' : 'Street View'} <ExternalArrow />
    </a>
  );
  return (
    <div className="memory-views">
      <div className="atlas-insp-actions">
        {onRooftop && (
          <button type="button" className="atlas-btn" disabled={rooftopBusy} aria-busy={rooftopBusy}
            title="Fly closer for an aerial view" onClick={() => onRooftop(memory)}>
            <BuildingIcon aria-hidden="true" />{rooftopBusy ? 'Flying…' : 'Fly closer'}
          </button>
        )}
        {configured ? (
          <button type="button" className="atlas-btn" aria-haspopup="dialog" aria-describedby={description}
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

export function MemoryInspector({ memory, related, place, weather, onRooftop, rooftopBusy, onDismiss, onFly, onExpand, collected, onCollect }: AerialAction & {
  memory: AtlasMemory | null;
  related: AtlasMemory[];
  /** Everything else that happened at this memory's place, for the visit history. */
  place?: AtlasPlaceSummary | null;
  /** Weather metadata or a modeled archive estimate for this place and hour. */
  weather?: MemoryWeather | null;
  onDismiss?: () => void;
  onFly: (m: AtlasMemory) => void;
  onExpand: () => void;
  /** Whether this memory is already in the scrapbook draft. */
  collected: boolean;
  /** Omitted when collecting is off — an embedded reader's scrapbook is
   *  per-browser state they can never save, curate or open, so the button would
   *  appear to work and go nowhere. */
  onCollect?: () => void;
}) {
  const [mobileExpanded, setMobileExpanded] = useState(false);
  useEffect(() => { setMobileExpanded(false); }, [memory?.id]);
  if (!memory) return null;
  const panorama = streetViewPanoramaUrl(memory.lat, memory.lon);
  const coord = panorama && memory.lat != null && memory.lon != null
    ? `${Math.abs(memory.lat).toFixed(2)}°${memory.lat >= 0 ? 'N' : 'S'} ${Math.abs(memory.lon).toFixed(2)}°${memory.lon >= 0 ? 'E' : 'W'}`
    : '—';
  const hero = mediaThumb(memory);
  const videoUrl = mediaVideo(memory);
  const tags = memory.tags?.length ? memory.tags : [];
  const mediaLabel = memory.media?.kind === 'video' ? 'Video' : memory.media ? 'Photo'
    : memory.sourceKind === 'import' && memory.itemType === 'marker' ? 'Imported waypoint'
    : memory.sourceKind === 'ci-memory' ? 'Companion Memory'
    : 'Place';
  const peekWeather = weather
    ? `${weather.source === 'embedded' ? '' : 'Est. '}${Math.round(weather.tempC)}°C · ${weather.label}`
    : null;
  return (
    <aside className={`atlas-inspector${mobileExpanded ? ' mobile-expanded' : ' mobile-peek'}`} aria-label="Memory detail">
      {onDismiss && <button className="dismiss-memory" type="button" aria-label="Close memory" onClick={onDismiss}>×</button>}
      <button
        type="button"
        className="atlas-insp-peek"
        aria-expanded={mobileExpanded}
        aria-label={`${mobileExpanded ? 'Collapse' : 'Expand'} details for ${memory.title}${peekWeather ? `, ${peekWeather}` : ''}`}
        onClick={() => setMobileExpanded((open) => !open)}
      >
        <span className="atlas-insp-peek-main">
          <span className="atlas-insp-peek-title">{memory.title}</span>
          {peekWeather && <span className="atlas-insp-peek-weather">{peekWeather}</span>}
        </span>
        <span className="atlas-insp-peek-date">{memory.whenDate}</span>
        <span className="atlas-insp-peek-arrow" aria-hidden="true">{mobileExpanded ? '⌄' : '⌃'}</span>
      </button>
      {/* A hero only when there is a real image. This used to paint
          `memory.gradient` — an invented colour wash — into a photo frame for
          every memory, and a personal archive's located events are almost all
          calendar entries, rides and orders with no media at all. A frame full
          of fake photos is what made the app read as a mockup; when there is
          nothing to show, the panel leads with the place instead. */}
      {hero || videoUrl ? (
        <button className="atlas-insp-hero" onClick={onExpand} aria-label={videoUrl ? 'Play full video' : 'Open full image'}>
          {hero ? <img className="hero-media" src={hero} alt="" /> : <span className="hero-media hero-video-placeholder">Play video</span>}
          <div className="tint" />
          <span className={`expand-hint${videoUrl ? ' is-video' : ''}`}>{videoUrl ? '▶' : '⤢'}</span>
        </button>
      ) : null}
      <div className="atlas-insp-body">
        <div className="atlas-insp-plainhead"><MomentBadge memory={memory} weather={weather} /></div>
        <div className="atlas-insp-title">{memory.title}</div>
        {memory.narrative && <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5, color: 'var(--atlas-fg-dim)' }}>{memory.narrative}</p>}
        <div className="atlas-insp-actions">
          <button className="atlas-btn primary" onClick={() => onFly(memory)}><PlaneIcon />Fly here</button>
          {onCollect && (
            <button
              className={`atlas-btn${collected ? ' collected' : ''}`}
              onClick={onCollect}
              aria-pressed={collected}
              title={collected ? 'Remove from your scrapbook' : 'Save to your scrapbook'}
            >
              <SaveIcon />{collected ? 'Saved' : 'Save'}
            </button>
          )}
        </div>
        {panorama && (
          <PlaceViews key={JSON.stringify([memory.id, memory.lat, memory.lon])} memory={memory} panorama={panorama}
            onRooftop={onRooftop && (m => { setMobileExpanded(false); onRooftop(m); })} rooftopBusy={rooftopBusy} />
        )}
        <div className="atlas-meta-row"><PinIcon />{memory.place ?? 'Unknown place'} <span className="m">{coord}</span></div>
        <div className="atlas-meta-row"><ClockIcon />{memory.whenDate} <span className="m">{memory.whenTime}</span></div>
        {memory.durationMinutes != null && memory.durationMinutes > 0 && (
          <div className="atlas-meta-row"><ClockIcon />Lasted <span className="m">{formatDuration(memory.durationMinutes)}</span></div>
        )}
        <div className="atlas-meta-row"><CameraIcon />{mediaLabel}{memory.category ? <span className="m">{memory.category}</span> : null}</div>
        {tags.length > 0 && <div className="atlas-tags">
          {tags.map((t) => <span className="atlas-tag" key={t}>{t}</span>)}
        </div>}
        {place && place.visits > 1 && (
          <>
            <div className="atlas-divider" />
            <div className="atlas-insp-label">Your history here</div>
            <div className="atlas-visits">
              <div className="v-count"><b>{place.visits}</b><span>visit{place.visits === 1 ? '' : 's'}</span></div>
              <div className="v-span">
                {fmtDate(place.firstMs)} → {fmtDate(place.lastMs)}
                <small>{spanLabel(place.firstMs, place.lastMs)}</small>
              </div>
            </div>
            <div className="atlas-visit-list">
              {place.memories
                .filter((m) => m.id !== memory.id)
                .sort((a, b) => b.timeMs - a.timeMs)
                .slice(0, 5)
                .map((m) => (
                  <button key={m.id} className="visit-row" onClick={() => onFly(m)} title={m.title}>
                    <span className="vr-date">{fmtDate(m.timeMs)}</span>
                    <span className="vr-title">{m.title}</span>
                  </button>
                ))}
            </div>
          </>
        )}
        {related.length > 0 && (
          <>
            <div className="atlas-divider" />
            <div className="atlas-insp-label">Around this time</div>
            <div className="atlas-related">
              {related.slice(0, 4).map((m) => {
                const t = mediaThumb(m);
                return (
                  <button key={m.id} className="atlas-rel" onClick={() => onFly(m)} style={{ border: 0, background: 'none', padding: 0, cursor: 'pointer' }} aria-label={m.title}>
                    {t
                      ? <img className="ph" src={t} alt="" loading="lazy" />
                      : <span className="ph ph-text">{m.title}</span>}
                    <small>{m.whenDate === memory.whenDate ? m.whenTime : m.whenDate}</small>
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
