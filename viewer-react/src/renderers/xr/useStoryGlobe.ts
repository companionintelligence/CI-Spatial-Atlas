/** What the globe shows of a story, and where the person is in it: the part both headset views share. */
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Place, Story } from '@companion-atlas/story';
import { useNearbyPlaces } from '../../memory/nearbyPlaces.js';
import { displayPlaceName } from '../../model/browse.js';
import { deriveModel, type AtlasMemory } from '../../model/atlasModel.js';
import type { FileNames } from '../../interop/fileNames.js';
import { useScrapbook } from '../../scrapbook/useScrapbook.js';
import { samplePlaceContext } from '../../story/samplePlaces.js';
import { initialTilePolicy } from './ImageryGlobe.js';
import { locatedStops, playbackFor } from './journeyPlayback.js';
import { failedTileSource, isSavedSource, type TileSource } from './tilePolicy.js';
import { captionExcerpt, visitNote } from './visitNote.js';

export interface StoryGlobeProps {
  story: Story;
  /** Pre-derived memories, when the caller already has them. */
  memories?: AtlasMemory[];
  focusedId?: string | null;
  openingMs?: number | null;
  places?: Place[];
  sample?: boolean;
  draftScope?: string | null;
  localHandoff?: boolean;
  fromMemory?: boolean;
  /** Says whether this is the bundled demo or a connected data source. */
  dataLabel?: string;
}

/** Nothing here comes from a file that somebody opened beside the story. */
const NO_FILES: FileNames = { of: new Map(), ids: new Map(), then: new Map(), stories: [], under: new Set() };

export function useStoryGlobe({
  story, memories, focusedId, openingMs = null, localHandoff = false, fromMemory = false,
  dataLabel, places, sample = false, draftScope = null,
}: StoryGlobeProps) {
  const derived = useMemo(() => deriveModel(story), [story]);
  const model = memories ?? derived.memories;
  const [focused, setFocused] = useState<string | null>(focusedId ?? null);
  const [tiles, setTiles] = useState(initialTilePolicy);
  const [instant, setInstant] = useState(openingMs);
  const [playing, setPlaying] = useState(false);
  const scrapbook = useScrapbook(draftScope, useMemo(() => ({ memories: model, covered: derived.covered, names: NO_FILES, drafts: [] }), [model, derived]));
  const offline = isSavedSource(tiles.source);
  const stops = useMemo(() => locatedStops(model), [model]);
  const journey = useMemo(() => playbackFor(story, model, fromMemory), [story, model, fromMemory]);
  const current = stops.find(m => m.id === focused);
  const context = useMemo(() => sample && current ? samplePlaceContext(current.id) : undefined, [sample, current]);
  const description = current?.placeId ? places?.find(p => p.id === current.placeId)?.description : undefined;
  const nearby = useNearbyPlaces(current?.lat, current?.lon);
  const note = useMemo(() => visitNote(context, description, nearby), [context, description, nearby]);
  // The map and the preview share the same base-story draft. Handed-off
  // scrapbooks already carry the reviewed caption in their scene narrative.
  const caption = draftScope && current ? scrapbook.draft.captions.find(c => c.id === current.id)?.text : undefined;
  const saved = caption ?? (localHandoff ? current?.narrative : undefined);

  useEffect(() => {
    if (focusedId !== undefined) setFocused(focusedId);
  }, [focusedId]);

  const focus = useCallback((memory: AtlasMemory) => setFocused(memory.id), []);
  const clearFocus = useCallback(() => setFocused(null), []);
  const onSourceFailed = useCallback((failed: TileSource, allowIon?: boolean) => {
    setTiles(policy => failedTileSource(policy, failed, allowIon));
  }, []);
  const onSourceChange = useCallback((source: TileSource) => {
    setTiles(policy => !policy.hybrid || policy.source === source || (source !== 'satellite' && source !== policy.near)
      ? policy : { ...policy, source });
  }, []);

  return {
    /** What `GlobeScene` draws. */
    scene: {
      story,
      memories: model,
      timeline: derived.timeline,
      journey,
      openingMs,
      onTime: setInstant,
      onPlaying: setPlaying,
      dataLabel: offline ? [dataLabel, 'Saved map'].filter(Boolean).join(' · ') : dataLabel,
      focusedId: focused,
      caption: current && saved
        ? captionExcerpt(saved, current.title, current.undated ? '' : current.whenDate, displayPlaceName(current.place)) : undefined,
      note,
      onFocus: focus,
      onClearFocus: clearFocus,
      source: tiles.source,
      onSourceFailed,
      onSourceChange,
      autoGoogle: tiles.hybrid ? tiles.near : null,
    },
    offline,
    stops,
    current,
    instant,
    playing,
    /** What is known about the current stop, for a page that has room to show it. */
    visit: { context, description, nearby, caption },
    setCaption: scrapbook.setCaption,
  };
}
