import { useMemo, useState } from 'react';
import { mediaThumb, type AtlasMemory } from '../model/atlasModel.js';
import { canLocate, latestLocated } from '../story/resume.js';
import { ClockIcon, PlayIcon, PinIcon } from './icons.js';

/** A compact table of contents that works even for a story without photos. */
export function AtlasJournal({ memories, selected, onSelect, onClose, onPlay, sample }: {
  memories: AtlasMemory[];
  selected: string | null;
  onSelect: (memory: AtlasMemory) => void;
  onClose: () => void;
  onPlay: () => void;
  sample: boolean;
}) {
  const [filter, setFilter] = useState('');
  const [limit, setLimit] = useState(40);
  const ordered = useMemo(() => memories.filter(canLocate).sort((a, b) =>
    sample ? a.timeMs - b.timeMs : b.timeMs - a.timeMs), [memories, sample]);
  const rows = useMemo(() => {
    const query = filter.trim().toLocaleLowerCase();
    return query ? ordered.filter(m =>
      [m.title, m.place, m.whenDate, m.category].join(' ').toLocaleLowerCase().includes(query)) : ordered;
  }, [ordered, filter]);
  const latest = latestLocated(ordered);
  return (
    <section className="atlas-journal" aria-label="Memory index" onKeyDown={e => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
    }}>
      <div className="atlas-menu-head"><strong>Memories</strong>
        <button type="button" aria-label="Close memories" onClick={onClose}>×</button>
      </div>
      <div className="index-actions">
        {latest && <button onClick={() => onSelect(latest)}><ClockIcon/>Latest</button>}
        {ordered.length > 0 && <button onClick={onPlay}><PlayIcon/>Guided journey</button>}
      </div>
      {ordered.length > 5 && <input type="search" value={filter} placeholder="Filter by place, date or title"
        aria-label="Filter memories" onChange={e => { setFilter(e.target.value); setLimit(40); }}/>}
      <div className="index-list">
        {rows.length === 0 && <p>{ordered.length ? 'No matches. Try a place or year.' : 'No moments with a location in this view.'}</p>}
        {rows.slice(0, limit).map(m => {
          const image = mediaThumb(m);
          return <button key={m.id} aria-current={m.id === selected ? 'true' : undefined} onClick={() => onSelect(m)}>
            {image ? <img src={image} loading="lazy" alt=""/> : <PinIcon/>}
            <span><b>{m.place || m.title}</b><span>{m.whenDate} · {m.whenTime} solar</span></span>
          </button>;
        })}
        {limit < rows.length && <button onClick={() => setLimit(limit + 40)}>Show more</button>}
      </div>
      {sample && <a className="photo-credit" href="/stories/credits.html" target="_blank" rel="noopener">About the sample photographs ↗</a>}
    </section>
  );
}
