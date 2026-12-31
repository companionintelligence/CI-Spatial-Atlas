import { BookOpen, ChevronLeft, ExternalLink, Images, MapPin, Search, Timer, X } from 'lucide-react';
import type { Story } from '@companion-atlas/story';
import { HistoryStudio } from './HistoryStudio.js';
import { ChapterPicker } from './ChapterPicker.js';
import { useMemo, useState } from 'react';
import { showRows } from './keyboardPlace.js';
import { mediaThumb, mediaVideo, type AtlasMemory } from '../model/atlasModel.js';
import { matchesMemory, matchesPlace, terms } from '../model/browse.js';
import { byTime } from '../model/storyClock.js';
import { memoryLine, placeLine, undatedLine, type FilePlace } from '../story/filePlaces.js';
import { canLocate, latestLocated } from '../story/resume.js';
import { ownPageHref } from '../native/publicHref.js';
import { ClockIcon, PlayIcon, PinIcon, CameraIcon } from './icons.js';

const viewIcons = { Moments: Timer, Media: Images, Places: MapPin };
type View = keyof typeof viewIcons;
const NONE: readonly FilePlace[] = [];
function Thumbnail({ memory }: { memory: AtlasMemory }) {
  const src = mediaThumb(memory);
  const [failed, setFailed] = useState<string>();
  if (src && failed !== src) return <img src={src} loading="lazy" decoding="async" referrerPolicy="no-referrer"
    onError={() => setFailed(src)} alt=""/>;
  return mediaVideo(memory) ? <PlayIcon/> : src ? <CameraIcon/> : <PinIcon/>;
}

export function AtlasJournal({ memories, places = NONE, selected, onSelect, onPlace, onClose, onPlay, onMakeStory, onMedia, sample, loading, story }: {
  story: Story;
  memories: AtlasMemory[];
  /** What the map holds besides memories: mostly lines, areas and tracks from a file. */
  places?: readonly FilePlace[];
  selected: string | null;
  onSelect: (memory: AtlasMemory) => void;
  onPlace?: (place: FilePlace) => void;
  onMedia: (memory: AtlasMemory, group: AtlasMemory[]) => void;
  onClose: () => void;
  onPlay: () => void;
  onMakeStory?: (rows:AtlasMemory[], title:string)=>void;
  sample: boolean;
  /** The files that this device keeps are not back yet. */
  loading?: boolean;
}) {
  const [studio, setStudio] = useState(false);
  const [filter, setFilter] = useState('');
  const [view, setView] = useState<View>(() => places.length && !memories.some(canLocate) ? 'Places' : 'Moments');
  const [site, setSite] = useState<string | null>(null);
  const [limit, setLimit] = useState(36);
  const ordered = useMemo(() => memories.filter(canLocate).sort((a, b) =>
    sample || a.undated || b.undated ? byTime(a, b) : b.timeMs - a.timeMs), [memories, sample]);
  const rows = useMemo(() => {
    const query = terms(filter);
    return ordered.filter(m => matchesMemory(m, query));
  }, [ordered, filter]);
  const groups = useMemo(() => {
    const groups = new Map<string, AtlasMemory[]>();
    for (const m of rows) {
      const key = m.placeId || m.place || [m.lat?.toFixed(3), m.lon?.toFixed(3)].join(', ');
      const bucket = groups.get(key);
      if (bucket) bucket.push(m);
      else groups.set(key, [m]);
    }
    return groups;
  }, [rows]);
  const others = useMemo(() => {
    const query = terms(filter);
    return places.filter(p => matchesPlace(p, query));
  }, [places, filter]);
  const selectedGroup = site && groups.get(site) || null;
  const entries = selectedGroup ?? rows;
  const media = entries.filter(m => mediaThumb(m) || mediaVideo(m));
  const latest = latestLocated(ordered);
  const grouping = view === 'Places' && !selectedGroup;
  const count = grouping ? groups.size + others.length : view === 'Media' ? media.length : entries.length;
  const reset = () => { setSite(null); setLimit(36); };
  /** Nothing here, but what they look for is no memory and is in the other view. */
  const underPlaces = view !== 'Places' && others.length > 0 && (!ordered.length || !!filter.trim());
  return (
    <section className="atlas-journal" aria-label="Memory index" onKeyDown={e => {
      if (e.key === 'Escape') { e.stopPropagation(); if (studio) setStudio(false); else if (site) reset(); else onClose(); }
    }}>
      <div className="atlas-menu-head"><strong><BookOpen aria-hidden="true"/>Memories</strong>
        <button type="button" aria-label="Close memories" onClick={onClose}><X aria-hidden="true"/></button>
      </div>
      {studio && onMakeStory ? <HistoryStudio memories={ordered} sample={sample} initial={filter}
        onPlay={onMakeStory} onVisit={onSelect} onBack={()=>setStudio(false)}/> : <>
      <div className="index-actions">
        {latest && <button onClick={() => onSelect(latest)}><ClockIcon/>Latest</button>}
        {ordered.length > 0 && <button onClick={onPlay}><PlayIcon/>Guided journey</button>}
      </div>
      {onMakeStory && ordered.length>0 && <button type="button" className="studio-create" onClick={()=>setStudio(true)}>
        <CameraIcon/> Tell a story
      </button>}
      <ChapterPicker story={story} memories={memories} onSelect={onSelect} />
      <label className="journal-filter">
        <Search aria-hidden="true" />
        <input type="search" value={filter} placeholder="Filter by place, date or title"
          aria-label="Filter memories" onChange={e => { setFilter(e.target.value); reset(); }}/>
      </label>
      <div className="browse-switch" role="group" aria-label="Browse memories">
        {(['Moments', 'Media', 'Places'] as const).map(mode => {
          const Icon = viewIcons[mode];
          return <button key={mode} aria-pressed={view === mode} onClick={() => { setView(mode); reset(); }}>
            <Icon aria-hidden="true"/>{mode}{mode === 'Media' && !site ? ' · ' + media.length : ''}
          </button>;
        })}
      </div>
      {selectedGroup && <button className="journal-back" onClick={reset}><ChevronLeft aria-hidden="true"/>All places · {entries[0]?.place || site}</button>}
      {view === 'Media' ? <div className="journal-gallery">
        {media.slice(0, limit).map(m => <button key={m.id} type="button"
          aria-label={['Open ' + m.title, m.whenDate].filter(Boolean).join(', ')} onClick={() => onMedia(m, media)}>
          <Thumbnail memory={m}/><span>{m.place?.split(',')[0] || m.title}</span>
          {mediaVideo(m) && <i aria-hidden="true"><PlayIcon/></i>}
        </button>)}
      </div> : <div className="index-list">
        {grouping ? <>
          {[...groups].slice(0, limit).map(([id, group]) => {
            const cover = group.find(m => mediaThumb(m)) ?? group[0]!;
            const total = group.filter(m => mediaThumb(m) || mediaVideo(m)).length;
            return <button key={id} onClick={() => { setSite(id); setLimit(36); }}>
              <Thumbnail memory={cover}/>
              <span><b>{cover.place || cover.title}</b><span>{group.length === 1 && cover.undated ? undatedLine(cover)
                : `${group.length} ${group.length === 1 ? 'moment' : 'moments'} · ${total} with media`}</span></span>
            </button>;
          })}
          {others.slice(0, Math.max(0, limit - groups.size)).map(p =>
            <button key={'file:' + p.id} onClick={() => onPlace?.(p)}>
              <PinIcon/>
              <span><b>{p.name}</b><span>{placeLine(p)}</span></span>
            </button>)}
        </> : entries.slice(0, limit).map(m =>
          <button key={m.id} aria-current={m.id === selected ? 'true' : undefined} onClick={() => onSelect(m)}>
            <Thumbnail memory={m}/>
            <span><b>{m.title}</b><span>{memoryLine(m, m.place !== m.title ? m.place?.split(',')[0] : undefined)}</span></span>
          </button>)}
      </div>}
      {!count && <p className="sb-empty">{
        loading && !ordered.length && !places.length ? 'Loading your files…'
        : underPlaces ? (ordered.length ? 'No memory matches.' : 'There are no memories on this map.')
        : !ordered.length && !places.length ? 'No moments with a location in this view.'
        : view === 'Media' ? 'No photos or videos match this view.' : 'No matches. Try a place or year.'}</p>}
      {!count && underPlaces && <button type="button" className="journal-more" onClick={() => { setView('Places'); reset(); }}>
        {`Show ${others.length.toLocaleString()} under Places`}</button>}
      {limit < count && <button className="journal-more" onClick={(event) =>
        showRows(event, () => setLimit(limit + 36), event.currentTarget.previousElementSibling?.lastElementChild)}>Show more · {count - limit} left</button>}
      </>}
      {sample && <a className="photo-credit" href={ownPageHref('/stories/credits.html')} target="_blank" rel="noopener">About the sample photographs <ExternalLink aria-hidden="true"/></a>}
    </section>
  );
}
