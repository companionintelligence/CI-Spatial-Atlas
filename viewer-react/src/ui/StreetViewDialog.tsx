import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { AtlasMemory } from '../model/atlasModel.js';
import { streetViewEmbedUrl } from '../memory/streetview.js';
import './StreetView.css';

export function ExternalArrow() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6"
      strokeLinecap="round" strokeLinejoin="round"><path d="M3 13 13 3M4 3h9v9" /></svg>
  );
}

function StreetPanorama({ memory, retry }: { memory: AtlasMemory; retry: () => void }) {
  const src = streetViewEmbedUrl(memory.lat, memory.lon);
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
  memory: AtlasMemory; panorama: string; dismiss: () => void;
  resume?: { label: string; enter: () => void };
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
        <button type="button" aria-label="Close Street View" title="Back to the map" onClick={dismiss}>
          <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7"
            strokeLinecap="round"><path d="m5 5 10 10M5 15 15 5" /></svg>
        </button>
      </header>
      <StreetPanorama key={attempt} memory={memory} retry={() => {
        dialog.current?.querySelector('button')?.focus();
        setAttempt(value => value + 1);
      }} />
      <footer>
        <span>Memory · {memory.whenDate} · Imagery date may differ</span>
        {resume && <button type="button" onClick={resume.enter}>{resume.label}</button>}
        <a href={panorama} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
          Open Google Maps <ExternalArrow />
        </a>
      </footer>
    </dialog>, document.body,
  );
}
