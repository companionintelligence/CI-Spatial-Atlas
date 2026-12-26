import { useEffect, useRef, useState } from 'react';
import type { AtlasMemory } from '../model/atlasModel.js';
import type { NearbyPlace } from '../memory/nearbyPlaces.js';
import type { MemoryWeather } from '../memory/weather.js';
import { canRunOllama, suggestPhoto, photoEngine, photoNotice, type PhotoEngine } from '../scrapbook/photoCaption.js';
import { appendPhotoDescription, browserWriter, captionSeed, maxCaptionLength, polishCaption } from '../scrapbook/captions.js';
import { photoFailure } from '../scrapbook/storyPhotos.js';
import { localModelHelp } from '../scrapbook/ollamaCaption.js';

interface CaptionProps {
  memory: AtlasMemory;
  weather?: MemoryWeather | null;
  nearby?: NearbyPlace[] | null;
  saved?: string;
  /** A full or refused storage did not take the last change of the scrapbook. */
  notKept?: boolean;
  onSave: (text: string) => void;
}

/** What somebody typed for a memory and has not saved, until the page closes. One Escape too many closes the card. */
const unsaved = new Map<string, string>();

export function CaptionEditor(props: CaptionProps) {
  // A late model response must not replace a newly selected visit's caption.
  return <VisitEditor key={props.memory.id} {...props}/>;
}

function VisitEditor({ memory, weather, nearby, saved, notKept, onSave }: CaptionProps) {
  // Two maps can give the same id to different memories.
  const key = `${memory.id} ${memory.title}`;
  const [draft, setDraft] = useState<string | null>(() => unsaved.get(key) ?? null);
  // The field asks for the keyboard when somebody opens it, and not when the card opens with it.
  const kept = useRef(draft !== null);
  /** The text that the field began with. */
  const first = useRef<string | null>(null);
  useEffect(() => {
    if (draft === null || draft === first.current) unsaved.delete(key);
    else unsaved.set(key, draft);
  }, [draft, key]);
  const [model, setModel] = useState<'browser' | 'ollama'>();
  const [working, setWorking] = useState<'photo' | 'text'>();
  const busy = !!working;
  const [vision, setVision] = useState<PhotoEngine>();
  const still = memory.media?.kind === 'image';
  const [message, setMessage] = useState('');
  const [before, setBefore] = useState<{ text: string; ai: boolean; palette?: boolean }>();
  const pending = useRef<AbortController>();
  const input = useRef<HTMLTextAreaElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const editing = draft !== null;
  useEffect(() => {
    let alive = true;
    // Only check a built-in capability. Never probe loopback on render.
    if (editing) void (async () => {
      let ready = false;
      try { ready = await browserWriter()?.availability() === 'available'; } catch { /* unsupported browser */ }
      if (alive) setModel(ready ? 'browser' : canRunOllama() ? 'ollama' : undefined);
    })();
    if (editing && still) void photoEngine().then(engine => { if (alive) setVision(engine); });
    return () => {
      alive = false;
      pending.current?.abort();
      pending.current = undefined;
    };
  }, [editing, still]);

  const improve = async (photo: boolean) => {
    if (draft === null || busy || (photo ? !vision : !model)) return;
    const request = new AbortController();
    pending.current = request;
    setWorking(photo ? 'photo' : 'text');
    setMessage('');
    const timer = setTimeout(() => request.abort(), photo ? 75_000 : 45_000);
    try {
      const suggestion = photo ? await suggestPhoto(memory, request.signal, vision) : undefined;
      const result = suggestion
        ? appendPhotoDescription(draft, suggestion.text)
        : await polishCaption(draft, request.signal, model === 'browser' ? undefined : 'ollama');
      request.signal.throwIfAborted();
      if (draft.trim() === result) setMessage('The model suggested no changes.');
      else {
        if (suggestion?.palette) setMessage(suggestion.visionUnavailable
          ? 'Apple Vision couldn’t analyze this photo. Atlas sampled its colors.'
          : 'No clear scene match. Atlas sampled the photo’s colors.');
        setBefore({ text: draft, ai: !suggestion?.palette, palette: suggestion?.palette });
        setDraft(result);
        input.current?.scrollIntoView({ block: 'nearest' });
        if (input.current) input.current.scrollTop = 0;
      }
    } catch (e) {
      if (request !== pending.current) return;
      if (photo && vision) {
        setMessage(photoFailure(e, vision) + ' Your draft is unchanged.');
        return;
      }
      const reason = e instanceof Error ? e.message : '';
      setMessage(reason === 'No note' ? 'Write a few words to polish.' :
        reason === 'Remove links' ? 'Remove links from your note before using AI.' :
        reason === 'No installed model' ? 'No local writing model is available. Polishing needs Ollama with a model such as gemma3:1b.' :
        reason === 'Unusable caption' || reason === 'Incomplete generation' ? 'Couldn’t use that suggestion. Your draft is unchanged.' :
        model === 'ollama' ? localModelHelp() + ' You can still edit and save the draft.' :
        'Couldn’t edit on this device. Your draft is unchanged.');
    } finally {
      clearTimeout(timer);
      if (request === pending.current) { setWorking(undefined); pending.current = undefined; }
    }
  };
  /** The pressed button goes away, so the keyboard goes on from the one that takes its place. */
  const moveOn = () => requestAnimationFrame(() => (next.current ?? input.current)?.focus());
  const close = () => {
    pending.current?.abort();
    pending.current = undefined;
    setWorking(undefined);
    setMessage('');
    setBefore(undefined);
    setModel(undefined);
    setVision(undefined);
    setDraft(null);
    kept.current = false;
    moveOn();
  };
  const brief = editing && captionSeed(memory, weather, nearby, true);
  return <section className="visit-caption" aria-label="Scrapbook caption">
    {notKept && <p className="sb-status err" role="alert">
      Not everything could be kept on this device. Open the scrapbook and download the story before you close Atlas.
    </p>}
    {draft === null ? <>
      {saved && <><h3>Scrapbook caption</h3><p>{saved}</p></>}
      <button type="button" className="info-text-action" ref={next} onClick={() => setDraft(first.current = saved ?? captionSeed(memory, weather, nearby))}>
        {saved ? 'Edit caption' : 'Draft a scrapbook caption'}
      </button>
    </> : <>
      <label>Scrapbook caption
        {/* What two files say about one place can be longer together, and stays whole. */}
        <textarea ref={input} autoFocus={!kept.current} value={draft} readOnly={busy} rows={5} maxLength={Math.max(maxCaptionLength, saved?.length ?? 0)}
          onChange={event => { setDraft(event.target.value); setMessage(''); }} />
      </label>
      {brief && brief !== draft && !before && <button type="button" className="info-text-action" ref={next} disabled={busy} onClick={() => {
        setBefore({ text: draft, ai: false }); setDraft(brief); setMessage(''); moveOn();
      }}>Use a short summary of this visit</button>}
      {(model || (still && vision)) && <>
        {((still && vision) || model === 'ollama') && <p className="info-fine">
          {still && vision && photoNotice(vision) + ' '}
          {model === 'ollama' && 'Polish sends only the note to local Ollama.'}
        </p>}
        {/* Not disabled while they work: a disabled button loses the keyboard focus. */}
        {still && vision && <button type="button" className="info-text-action" aria-disabled={busy} onClick={() => void improve(true)}>
          {working === 'photo' ? 'Describing photo…' : vision === 'ios' ? 'Suggest scenes or colors' : 'Describe photo with local AI'}
        </button>}
        {model && <button type="button" className="info-text-action" disabled={!draft.trim()} aria-disabled={busy} onClick={() => void improve(false)}>
          {working === 'text' ? 'Editing…' : model === 'browser' ? 'Polish with on-device AI' : 'Polish with local AI'}
        </button>}
      </>}
      {before && <button type="button" className="info-text-action" ref={next} disabled={busy} onClick={() => {
        setDraft(before.text); setBefore(undefined); setMessage(''); moveOn();
      }}>{before.ai ? 'Undo AI edit' : before.palette ? 'Undo photo colors' : 'Undo summary'}</button>}
      {message && <p role="status">{message}</p>}
      <p className="info-fine">{before?.ai ? 'AI can misread details. Review before saving. ' : ''}
        Saving adds this stop to the scrapbook on this device. Your original memory stays intact.</p>
      <div className="atlas-insp-actions">
        <button type="button" className="atlas-btn primary" disabled={busy || !draft.trim()} onClick={() => { onSave(draft.trim()); close(); }}>Save caption</button>
        <button type="button" className="atlas-btn" onClick={busy ? () => {
          pending.current?.abort(); pending.current = undefined; setWorking(undefined);
        } : close}>{busy ? 'Stop' : 'Cancel'}</button>
      </div>
      {saved && <button type="button" className="info-text-action" onClick={() => { onSave(''); close(); }}>Use original text</button>}
    </>}
  </section>;
}
