import { useEffect, useRef, useState } from 'react';
import type { AtlasMemory } from '../model/atlasModel.js';
import type { MemoryWeather } from '../memory/weather.js';
import { browserWriter, captionSeed, maxCaptionLength, polishCaption } from '../scrapbook/captions.js';

export function CaptionEditor({ memory, weather, saved, onSave }: {
  memory: AtlasMemory;
  weather?: MemoryWeather | null;
  saved?: string;
  onSave: (text: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [before, setBefore] = useState<string>();
  const pending = useRef<AbortController>();
  const editing = draft !== null;
  useEffect(() => {
    let alive = true;
    const model = browserWriter();
    if (editing && typeof model?.availability === 'function') {
      void model.availability().then(status => { if (alive) setAvailable(status === 'available'); }).catch(() => {});
    }
    return () => { alive = false; pending.current?.abort(); };
  }, [editing]);
  const improve = async () => {
    if (!draft || busy) return;
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setError(false);
    const timer = setTimeout(() => request.abort(), 30_000);
    try {
      const result = await polishCaption(draft, request.signal);
      if (!request.signal.aborted) { setBefore(draft); setDraft(result); }
    } catch {
      if (request === pending.current) setError(true);
    } finally {
      clearTimeout(timer);
      if (request === pending.current) setBusy(false);
    }
  };
  const close = () => {
    pending.current?.abort();
    pending.current = undefined;
    setBusy(false);
    setError(false);
    setBefore(undefined);
    setDraft(null);
  };
  return <section className="visit-caption" aria-label="Scrapbook caption">
    {draft === null ? <>
      {saved && <><h3>Scrapbook caption</h3><p>{saved}</p></>}
      <button className="info-text-action" onClick={() => setDraft(saved ?? captionSeed(memory, weather))}>
        {saved ? 'Edit caption' : 'Draft a scrapbook caption'}
      </button>
    </> : <>
      <label>Scrapbook caption
        <textarea autoFocus value={draft} readOnly={busy} rows={5} maxLength={maxCaptionLength}
          onChange={event => setDraft(event.target.value)} />
      </label>
      {available && <button className="info-text-action" disabled={busy || !draft.trim()} onClick={improve}>
        {busy ? 'Editing…' : 'Polish with on-device AI'}
      </button>}
      {before != null && <button className="info-text-action" disabled={busy} onClick={() => {
        setDraft(before); setBefore(undefined);
      }}>Undo AI edit</button>}
      {error && <p role="status">Couldn’t edit on this device. Your draft is unchanged.</p>}
      <p className="info-fine">{before != null ? 'Check the AI edit before saving. ' : ''}
        Saving adds this stop to the scrapbook on this device. Your original memory stays intact.</p>
      <div className="atlas-insp-actions">
        <button className="atlas-btn primary" disabled={busy || !draft.trim()} onClick={() => { onSave(draft.trim()); close(); }}>Save caption</button>
        <button className="atlas-btn" onClick={close}>Cancel</button>
      </div>
      {saved && <button className="info-text-action" onClick={() => { onSave(''); close(); }}>Use original text</button>}
    </>}
  </section>;
}
