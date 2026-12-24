import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { streetViewEmbedAvailable, streetViewEmbedUrl } from '../memory/streetview.js';
import './StreetView.css';

export interface StreetPlace {
  lat?: number;
  lon?: number;
  title: string;
  place?: string;
  whenDate?: string;
  undated?: boolean;
}

export function ExternalArrow() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6"
      strokeLinecap="round" strokeLinejoin="round"><path d="M3 13 13 3M4 3h9v9" /></svg>
  );
}

function StreetPanorama({ memory, wide, retry }: { memory: StreetPlace; wide: boolean; retry: () => void }) {
  const src = streetViewEmbedUrl(memory.lat, memory.lon, undefined, wide ? 1000 : 120);
  const [phase, setPhase] = useState<'loading' | 'loaded' | 'slow'>('loading');
  useEffect(() => {
    if (phase !== 'loading') return;
    const timer = window.setTimeout(() => setPhase('slow'), 12_000);
    return () => window.clearTimeout(timer);
  }, [phase]);

  // A cross-origin load event only signals navigation. The provider renders
  // coverage or authorization messages itself. Keep the Maps link accessible.
  return (
    <div className="street-frame">
      {src && <iframe src={src} title="Interactive Street View panorama" allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
        onLoad={() => setPhase('loaded')} onError={() => setPhase('slow')} />}
      {phase !== 'loaded' && <div className="street-loading" role="status">
        {phase === 'loading' ? 'Finding a nearby panorama…' :
          <>Street View is taking longer than usual. <button type="button" onClick={retry}>Retry</button></>}
      </div>}
    </div>
  );
}

/** Street View cannot share the screen with a non-Google basemap. Use an
 * opaque native modal and an opaque backdrop, including during loading. */
export function StreetViewDialog({ memory, panorama, dismiss, resume }: {
  memory: StreetPlace; panorama: string; dismiss: () => void;
  resume?: { label: string; enter: () => void };
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [wide, setWide] = useState(false);
  const embedded = streetViewEmbedAvailable();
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
        <button type="button" aria-label="Close Street View" title="Back to the map" onClick={dismiss}>
          <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7"
            strokeLinecap="round"><path d="m5 5 10 10M5 15 15 5" /></svg>
        </button>
      </header>
      {embedded ? <StreetPanorama key={attempt} memory={memory} wide={wide} retry={() => {
        dialog.current?.querySelector('button')?.focus();
        setAttempt(value => value + 1);
      }} /> : (
        <div className="street-frame">
          <div className="street-loading" role="status">
            <strong>Explore this spot in Google Maps</strong>
            <span>Google Maps opens in your browser and looks for a panorama near here. Atlas gives it only the location.</span>
          </div>
        </div>
      )}
      <footer>
        {embedded && <div className="street-coverage">
          <span>{memory.whenDate && !memory.undated ? `Memory · ${memory.whenDate} · Imagery date may differ` : 'Google Maps · Current coverage'}</span>
          <button type="button" onClick={() => { setWide(value => !value); setAttempt(value => value + 1); }}>
            {wide ? 'Return to this spot' : 'Search within 1 km'}
          </button>
        </div>}
        {resume && <button type="button" onClick={resume.enter}>{resume.label}</button>}
        <a href={panorama} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
          Open Google Maps <ExternalArrow />
        </a>
      </footer>
    </dialog>, document.body,
  );
}
