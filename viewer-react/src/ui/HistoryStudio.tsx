import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { STORY_SCHEMA_ID, type Story } from '@companion-atlas/story';
import { type AtlasMemory, mediaThumb } from '../model/atlasModel.js';
import { askHistory, chapters, highlights, historyTitle, placesByVisits, routeSummary } from '../scrapbook/history.js';
import { browserWriter, captionSeed, polishCaption } from '../scrapbook/captions.js';
import { photoEngine, photoNotice, type PhotoEngine } from '../scrapbook/photoCaption.js';
import { photoDrafts, type PhotoEdit } from '../scrapbook/storyPhotos.js';
import { downloadBlob, fileStem } from '../interop/exportFile.js';
import { historyFile, HistoryFileError } from '../scrapbook/historyFile.js';
import { recordingType, makeFilm } from '../scrapbook/film.js';
import { LeavingContext, leavingCopy, usePrivatePlaces, type LeavingCopy, type PrivatePlacesState } from '../memory/privatePlaces.js';
import { PlayIcon, PinIcon } from './icons.js';
import { PrivatePlacesNote } from './PrivatePlacesNote.js';
import './historyStudio.css';

type Props = {
  memories: AtlasMemory[];
  sample: boolean;
  initial: string;
  onBack: () => void;
  onVisit: (m: AtlasMemory) => void;
  onPlay: (rows: AtlasMemory[], title: string) => void;
};

const pictureId = (id: string) => `studio-picture:${id}`;

/** The stops as a story, to check both visit and capture locations without copying any image URLs. */
export function stopsStory(rows: readonly AtlasMemory[]): Story {
  return {
    schema: STORY_SCHEMA_ID, id: 'history-studio', title: '',
    media: rows.flatMap((m) => m.media?.location
      ? [{ id: pictureId(m.id), kind: 'image' as const, uri: 'about:blank', location: m.media.location }] : []),
    scenes: rows.map((m) => ({
      id: m.id,
      ...(m.media?.location ? { mediaIds: [pictureId(m.id)] } : {}),
      ...(m.undated ? {} : { time: new Date(m.timeMs).toISOString() }),
      ...(m.lat != null && m.lon != null ? { camera: { location: { lat: m.lat, lon: m.lon } } } : {}),
    })),
  } as Story;
}

/** The stops that the file and the film may hold: all but those the copy left out. Null while it waits for Memory. */
export function rowsThatLeave<T extends { id: string }>(rows: readonly T[], copy: LeavingCopy): T[] | null {
  if (!copy.story) return null;
  const gone = new Set(copy.leftOut.map(({ id }) => id));
  return rows.filter((m) => !gone.has(m.id) && !gone.has(pictureId(m.id)));
}

function spokenVoice() {
  return typeof window.speechSynthesis !== 'undefined'
    ? window.speechSynthesis.getVoices().find(v => v.localService && /^en\b/i.test(v.lang)) : undefined;
}

function ThenAndNow({ group }: { group: AtlasMemory[] }) {
  const photos = group.filter(x => !x.undated && mediaThumb(x));
  const [amount, setAmount] = useState(50);
  const first = photos[0], last = photos.at(-1);
  if (!first || !last || first.timeMs === last.timeMs) return null;
  return <figure className="studio-compare">
    <div>
      <img src={mediaThumb(last)} alt={last.title} referrerPolicy="no-referrer"/>
      <img src={mediaThumb(first)} alt={first.title} style={{clipPath:'inset(0 '+(100-amount)+'% 0 0)'}} referrerPolicy="no-referrer"/>
      <i style={{left:amount+'%'}}/>
    </div>
    <input type="range" min="0" max="100" value={amount} aria-label="Compare first and last photo" onChange={e => setAmount(Number(e.target.value))}/>
    <figcaption><span>{first.whenDate}</span><span>{last.whenDate}</span></figcaption>
  </figure>;
}

export function HistoryStudio({ memories, sample, initial, onPlay, onVisit, onBack }: Props) {
  const [query,setQuery] = useState(initial);
  const [key,setKey] = useState('');
  const [excluded,setExcluded] = useState(new Set<string>());
  const [notes,setNotes] = useState(new Map<string,string>());
  const [vision,setVision] = useState<PhotoEngine>();
  const [suggestions,setSuggestions] = useState(new Map<string,PhotoEdit>());
  const [title,setTitle] = useState('');
  const [message,setMessage] = useState('');
  const [busy,setBusy] = useState(false);
  const [speaking,setSpeaking] = useState(false);
  const [voice,setVoice] = useState(spokenVoice);
  const [chapter,setChapter] = useState(-1);
  const [film,setFilm] = useState<{ blob: Blob; rows: AtlasMemory[]; privacy: PrivatePlacesState['s'] }>();
  const task = useRef<AbortController | null>(null);
  const speech = useRef<SpeechSynthesisUtterance | null>(null);
  const matches = useMemo(() => askHistory(memories,query),[memories,query]);
  const places = useMemo(() => placesByVisits(matches),[matches]);
  const site = places.find(g => g.key === key);
  const rows = site?.rows ?? matches;
  const parts = useMemo(()=>chapters(rows),[rows]);
  const selection = parts[chapter]?.rows ?? rows;
  const cut = useMemo(() => highlights(selection).filter(m=>!excluded.has(m.id)),[selection,excluded]);
  const photos = cut.filter(m=>m.media?.kind==='image' && !suggestions.has(m.id));
  const route = useMemo(() => routeSummary(selection),[selection]);
  // The file and the film leave Atlas, so they go without the stops near home and work.
  const leaving = useContext(LeavingContext);
  const stops = useMemo(() => stopsStory(cut), [cut]);
  const privacy = usePrivatePlaces(leaving.memory, stops);
  const copy = useMemo(() => leavingCopy(stops, privacy.state, leaving.putBack), [stops, privacy.state, leaving.putBack]);
  const out = useMemo(() => rowsThatLeave(cut, copy), [copy, cut]);
  // A finished film can still contain a stop the user just hid. Only offer the exact cut
  // approved for export now, even if the check changed while the film was being made.
  const movie = film && out && film.privacy === privacy.state.s && film.rows.length === out.length
    && film.rows.every((row, i) => row === out[i]) ? film.blob : undefined;
  useEffect(() => { if (film && !movie) setFilm(undefined); }, [film, movie]);
  const name = title.trim() || historyTitle(cut);
  /** A title that Atlas made is made from the stops that the file has. */
  const outName = title.trim() || historyTitle(out ?? cut);
  const caption = (m: AtlasMemory) => notes.get(m.id) ?? (m.narrative || m.place || '').slice(0,600);

  function stopReading() {
    if (speech.current) {
      speech.current = null;
      window.speechSynthesis.cancel();
    }
  }
  useEffect(()=>{
    let alive=true;
    void photoEngine().then(engine=>{ if (alive) setVision(engine); });
    const voices = ()=>setVoice(spokenVoice());
    window.speechSynthesis?.addEventListener('voiceschanged', voices);
    return () => {
      alive=false;
      window.speechSynthesis?.removeEventListener('voiceschanged', voices);
      task.current?.abort();
      stopReading();
    };
  },[]);
  function edit() {
    stopReading(); setSpeaking(false); setFilm(undefined); setMessage('');
  }
  function focus(id:string, part=-1) {
    edit(); setKey(id); setChapter(part); setExcluded(new Set()); setTitle('');
  }
  function write(id:string, text:string) {
    edit(); setNotes(prev=>new Map(prev).set(id,text));
    setSuggestions(prev=>{const next=new Map(prev);next.delete(id);return next;});
  }
  function undoPhoto(id: string, suggestion: PhotoEdit) {
    edit();
    setNotes(prev=>{
      const next=new Map(prev);
      if (suggestion.before===undefined) next.delete(id);
      else next.set(id,suggestion.before);
      return next;
    });
    setSuggestions(prev=>{const next=new Map(prev);next.delete(id);return next;});
  }
  function read() {
    if (speaking) { stopReading(); setSpeaking(false); return; }
    if (!voice?.localService || !cut.length) return;
    const line = new SpeechSynthesisUtterance([name,...cut.map(m=>[m.title,caption(m)].filter(Boolean).join('. '))].join('. '));
    line.voice=voice;
    line.onend=line.onerror=()=>{ if(speech.current===line){speech.current=null;setSpeaking(false);} };
    speech.current=line; setSpeaking(true); window.speechSynthesis.speak(line);
  }
  async function run(action: 'caption'|'film'|'save'|'photos') {
    if(task.current)return;
    edit(); setBusy(true);
    const control=new AbortController();
    task.current=control;
    try {
      if (action==='photos') {
        if (!vision) return;
        const { edits, failure, palettes, visionUnavailable }=await photoDrafts(photos,notes,vision,control.signal,
          step=>setMessage('Describing photo '+step+' of '+photos.length+'…'));
        control.signal.throwIfAborted();
        setNotes(prev=>new Map([...prev,...Array.from(edits,([id,value])=>[id,value.after] as const)]));
        setSuggestions(prev=>new Map([...prev,...edits]));
        const descriptions = edits.size - palettes;
        setMessage([visionUnavailable && 'Apple Vision couldn’t analyze every photo.',
          descriptions && (vision === 'ios' ? 'Scene tags' : 'AI suggestions') + ' for '+descriptions+' of '+photos.length+' photos.',
          palettes && 'Sampled colors from '+palettes+(palettes === 1 ? ' photo.' : ' photos.'),
          edits.size ? 'Review before sharing.' : 'No captions changed.', failure].filter(Boolean).join(' '));
      } else if (action==='save') {
        if (!out) return;
        const file = await historyFile(out.map(m=>({...m,narrative:caption(m)})), outName, control.signal, setMessage);
        control.signal.throwIfAborted();
        downloadBlob(file, fileStem(outName, 'journey') + '.story.json');
        setMessage('Story file prepared. Keep this copy private.');
      } else if (action==='film') {
        if (!out) return;
        const result=await makeFilm(out.map(memory=>({memory,caption:caption(memory)})),control.signal,setMessage);
        if (!control.signal.aborted) { setFilm({ blob: result, rows: out, privacy: privacy.state.s }); setMessage(''); }
      } else {
        const drafts=new Map<string,string>();
        let improved=0;
        for (const m of cut) {
          if(notes.has(m.id))continue;
          control.signal.throwIfAborted();
          setMessage('Writing stop '+(drafts.size+1)+'…');
          const seed=captionSeed(m,undefined,undefined,true);
          let body=seed;
          if (browserWriter()) {
            try {body=await polishCaption(seed,control.signal);if (body!==seed) improved++;}
            catch {control.signal.throwIfAborted();}
          }
          drafts.set(m.id,body);
        }
        if(!control.signal.aborted){
          setNotes(prev=>new Map([...prev,...drafts]));
          setMessage(improved ? 'On-device AI edited '+improved+' of '+drafts.size+' drafts. Review before sharing.'
            : drafts.size ? 'Drafted from dates, places and notes on this device.' : 'All captions already edited.');
        }
      }
    } catch(err) {
      if (!control.signal.aborted) {
        if (action === 'save') setMessage(err instanceof HistoryFileError ? err.message : 'Could not prepare this file. Your edits are still here.');
        else setMessage(action==='film' && err instanceof Error ? err.message : 'Drafting stopped. Your edits are still here.');
      }
    } finally {
      if(task.current===control){task.current=null;setBusy(false);}
    }
  }
  return <div className="history-studio">
    <button className="studio-back" onClick={onBack}>‹ Back to memories</button>
    <h3>Tell a story</h3>
    <p>Search {sample ? 'the sample' : 'this map'} by person, place, season or year. Search runs on this device.</p>
    <fieldset disabled={busy}>
      <input type="search" aria-label="Ask my history" placeholder="Summer photos by the ocean" maxLength={160} value={query}
        onChange={e=>{setQuery(e.target.value);focus('');}}/>
      <div className="studio-options">
        {['Photos','At night','Near the ocean'].map(q=><button key={q} aria-pressed={query===q} onClick={()=>{setQuery(q===query?'':q);focus('');}}>{q}</button>)}
      </div>
      {/\boceans?\b/i.test(query) && <p>Matches coastal words in the notes, titles, places or tags.</p>}
      <p role="status">{matches.length ? matches.length.toLocaleString()+' matches · '+places.length.toLocaleString()+' places' : 'No matches here. Try a place or year.'}</p>
      {!!matches.length && <>
        <label>Places by days visited
          <select value={site?.key ?? ''} onChange={e=>focus(e.target.value)}>
            <option value="">All places</option>
            {places.map(p=><option key={p.key} value={p.key}>{p.name} · {p.days || 'Undated'}{p.days ? p.days===1?' day':' days':''}</option>)}
          </select>
        </label>
        {site && <ThenAndNow group={site.rows}/>}
        {parts.length>1 && <label>Chapters
          <select value={parts[chapter]?chapter:-1} onChange={e=>focus(key,Number(e.target.value))}>
            <option value={-1}>All {parts.length} chapters</option>
            {parts.map((part,i)=><option key={i} value={i}>{part.name} · {part.rows[0].whenDate} · {part.rows.length}</option>)}
          </select>
        </label>}
        {route.legs.length>0 && <details><summary>Travel estimates · {route.legs.length} legs</summary>
          <p>Direct distance divided by available time sets a minimum speed. A break or detour can change the estimate.</p>
          {route.legs.slice(0,40).map(l=><p key={l.to.id}><b>{l.to.title}</b> · {l.distanceKm.toFixed(1)} km
            {l.minimumKmh!=null && l.mode!=='invalid' ? ' · ≥ '+l.minimumKmh.toFixed(1)+' km/h' : ''} · {{
              stay:'Same area', gap:'Gap in history', invalid:'Check date and place', unknown:'Uncertain', walk:'Possibly walking',
              bike:'Possibly cycling', motor:'Possibly by road or rail', flight:'Possible flight',
            }[l.mode]}</p>)}
          {route.legs.length>40 && <p>Showing the first 40 legs. Select a chapter for more detail.</p>}
        </details>}
        <label>Story title<input type="text" maxLength={120} value={title} placeholder={historyTitle(cut)} onChange={e=>{edit();setTitle(e.target.value);}}/></label>
        <p>{cut.length} of {selection.length.toLocaleString()} stops selected{selection.length>12?' · Highlights only':''}. Save a story file before leaving to keep edits.</p>
        <button className="studio-play" disabled={!cut.length} onClick={()=>{
          onPlay(cut.map(m=>({...m,narrative:caption(m)})), name);
        }}><PlayIcon/> Play on the globe</button>
        <div className="studio-options">
          <button disabled={!out?.length} onClick={()=>void run('save')}>Save story file</button>
          <button disabled={!cut.length} onClick={()=>void run('caption')}>Draft captions</button>
          {vision && !!photos.length && <button aria-describedby="studio-photo-notice" onClick={()=>void run('photos')}>
            {vision==='ios'?'Suggest scenes or colors':'Describe photos with AI'}
          </button>}
          {voice && <button disabled={!cut.length} onClick={read}>{speaking?'Stop reading':'Read aloud'}</button>}
          {!sample && recordingType() && <button disabled={!out?.length} onClick={()=>void run('film')}>Make silent film</button>}
          {!!excluded.size && <button onClick={()=>{edit();setExcluded(new Set());}}>Restore stops</button>}
        </div>
        <PrivatePlacesNote state={privacy.state} leftOut={copy.leftOut} putBack={copy.putBack}
          onPutBack={leaving.add} onLeaveOut={leaving.remove} onRetry={privacy.retry}
          onAnyway={privacy.anyway} anywayLabel="Save anyway"
          lineClass="studio-private" buttonClass="studio-private-button" />
        {vision && !!photos.length && <p id="studio-photo-notice">{photoNotice(vision)} Original memories stay unchanged.</p>}
        {!!movie && <button className="studio-play" onClick={()=>downloadBlob(movie,fileStem(outName,'atlas')+(movie.type==='video/mp4'?'.mp4':'.webm'))}>Save film</button>}
      </>}
    </fieldset>
    {movie ? <p role="status">Your silent, captioned film is ready.</p> : message && <p role="status">{message}</p>}
    {busy && <button onClick={()=>{task.current?.abort();setMessage('Stopped.');}}>Cancel</button>}
    {cut.map(m=><div className="studio-stop" key={m.id}>
      <button disabled={busy} onClick={()=>onVisit(m)} aria-label={'Visit '+m.title}>
        {mediaThumb(m) ? <img loading="lazy" src={mediaThumb(m)} alt="" referrerPolicy="no-referrer"/> : <PinIcon/>}
        <span><b>{m.title}</b><small>{m.whenDate} {m.whenTime}</small></span>
      </button>
      <button disabled={busy} aria-label={'Remove '+m.title+' from this story'} onClick={()=>{edit();setExcluded(prev=>new Set(prev).add(m.id));}}>×</button>
      <textarea aria-label={'Caption for '+m.title} disabled={busy} value={caption(m)} maxLength={600} placeholder="Add a caption" onChange={e=>write(m.id,e.target.value)}/>
      {suggestions.has(m.id) && <button className="studio-undo" disabled={busy} onClick={()=>undoPhoto(m.id,suggestions.get(m.id)!)}>{vision==='ios'?'Undo photo suggestion':'Undo AI suggestion'}</button>}
    </div>)}
  </div>;
}
