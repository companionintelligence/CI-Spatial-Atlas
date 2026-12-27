import { spatialPhotoLink } from '../memory/spatialPhoto.js';
import { displayPlaceName } from '../model/browse.js';
import { NextIcon, PrevIcon, PinIcon } from './icons.js';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { mediaFull, mediaThumb, mediaVideo, whenLine, type AtlasMemory } from '../model/atlasModel.js';
import { photoCredit } from './photoCredits.js';
import './Lightbox.css';

/** Full-bleed media view for a memory. Shows a real image or playable video when
 *  the story carries a loadable URL, otherwise the memory's tint hero. Focus is
 *  moved into the dialog on open, trapped, and restored to the trigger on close. */
export function Lightbox({ memory, memoryEndpoint, group = [], onSelect, onMap, onClose }: {
  memory: AtlasMemory | null;
  memoryEndpoint?: string;
  group?: AtlasMemory[];
  onSelect?: (m: AtlasMemory) => void;
  onMap?: (m: AtlasMemory) => void;
  onClose: () => void;
}) {
  const [broken, setBroken] = useState<string>();
  const index = group.findIndex(m => m.id === memory?.id);
  const step = (delta: number) => { const next = group[index + delta]; if (index >= 0 && next) onSelect?.(next); };
  const visible = !!memory;
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    if (visible) {
      restoreRef.current = document.activeElement as HTMLElement | null;
      closeRef.current?.focus();
    } else if (restoreRef.current) {
      restoreRef.current.focus?.();
      restoreRef.current = null;
    }
  }, [visible]);

  // Escape at the document level: clicking the photo blurs the close button, and
  // a dialog-scoped handler would go dead once focus falls back to <body>.
  useEffect(() => {
    if (!memory) return;
    // Handled here, so that the app leaves the memory open that the photo belongs to.
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); onClose(); } };
    // Native video controls have their own keyboard stops. Keep them reachable
    // and redirect only focus that actually leaves this dialog.
    const onFocus = (e: FocusEvent) => {
      if (dialogRef.current && !dialogRef.current.contains(e.target as Node)) closeRef.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('focusin', onFocus);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('focusin', onFocus); };
  }, [memory, onClose]);

  if (!memory) return null;
  const videoUrl = mediaVideo(memory);
  const url = mediaFull(memory);
  const spatial = spatialPhotoLink(memory, memoryEndpoint, (import.meta as ImportMeta & { env?: { VITE_SPATIAL_PORTAL?: string } }).env?.VITE_SPATIAL_PORTAL);
  const credit = videoUrl ? undefined : photoCredit(url);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.target instanceof HTMLVideoElement) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      e.stopPropagation();
      step(e.key === 'ArrowLeft' ? -1 : 1);
    }
  };

  return (
    <div ref={dialogRef} className="atlas-lightbox" onClick={onClose} role="dialog" aria-modal="true" aria-label={memory.title} onKeyDown={onKeyDown}>
      <button ref={closeRef} className="lb-close" aria-label="Close" onClick={onClose}>✕</button>
      <figure className="lb-figure" onClick={(e) => e.stopPropagation()}>
        {broken === (videoUrl || url) && (videoUrl || url)
          ? <p role="status">This file could not be loaded. Check your connection, then reload Atlas.</p>
          : videoUrl
          ? <video key={memory.id} src={videoUrl} onError={() => setBroken(videoUrl)} poster={mediaThumb(memory)} className="lb-media" controls autoPlay playsInline preload="metadata" tabIndex={0} aria-label={memory.title} />
          : url
          ? <img src={url} referrerPolicy="no-referrer" onError={() => setBroken(url)} alt={memory.title} className="lb-media" />
          : <div className="lb-media lb-tint" style={{ background: memory.gradient }} aria-hidden="true" />}
        <figcaption className="lb-cap">
          <b>{memory.title}</b>
          {memory.narrative && <p>{memory.narrative}</p>}
          <span>{[displayPlaceName(memory.place), whenLine(memory)].filter(Boolean).join(' · ')}</span>
          {spatial && <a className="lb-spatial" href={spatial} target="_blank" rel="noopener noreferrer">
            {videoUrl ? 'Create spatial still' : 'Create spatial photo'}
          </a>}
          {credit && <a className="lb-credit" href={credit.href} target="_blank" rel="noopener noreferrer">
            Photo: {credit.author}, {credit.licence}
          </a>}
        </figcaption>
        {(onMap || (onSelect && group.length > 1)) && <div className="lb-actions">
          {onSelect && index >= 0 && group.length > 1 && <>
            <button aria-label="Previous media" disabled={!index} onClick={() => step(-1)}><PrevIcon/></button>
            <span aria-live="polite">{index + 1} / {group.length}</span>
            <button aria-label="Next media" disabled={index === group.length - 1} onClick={() => step(1)}><NextIcon/></button>
          </>}
          {onMap && <button onClick={() => onMap(memory)}><PinIcon/>Show on map</button>}
        </div>}
      </figure>
    </div>
  );
}
