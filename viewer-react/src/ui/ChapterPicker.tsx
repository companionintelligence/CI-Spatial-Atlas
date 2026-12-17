import type { AtlasMemory } from '../model/atlasModel.js';
import type { Story } from '@companion-atlas/story';

/** The first scene of each chapter is a stable target even if dates change. */
export function ChapterPicker({ story, memories, onSelect }: {
  story: Story;
  memories: AtlasMemory[];
  onSelect: (memory: AtlasMemory) => void;
}) {
  const provenance = story.provenance;
  if (!provenance || !('chapters' in provenance) || !Array.isArray(provenance.chapters)) return null;
  const scenes = new Map(memories.map(m => [m.id, m]));
  const chapters = provenance.chapters.filter((chapter: unknown): chapter is {
    place: string; sceneId: string; title: string;
  } => !!chapter && typeof chapter === 'object' &&
    'sceneId' in chapter && typeof chapter.sceneId === 'string' && scenes.has(chapter.sceneId) &&
    'place' in chapter && typeof chapter.place === 'string' &&
    'title' in chapter && typeof chapter.title === 'string');
  if (!chapters.length) return null;
  return <select className="atlas-chapters" aria-label="Jump to chapter" value="" onChange={event => {
    const first = scenes.get(event.currentTarget.value);
    if (first) onSelect(first);
  }}>
    <option value="" disabled>Jump to chapter · {chapters.length} stops</option>
    {chapters.map(({ place, sceneId, title }, i) =>
      <option key={sceneId} value={sceneId}>{i + 1}. {place.split(',')[0]} · {title}</option>)}
  </select>;
}
