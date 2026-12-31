/**
 * The story that a headset view shows, from the same places as the map's: the address, a connected
 * Memory, or the bundled postcards. `XRAtlasApp` says on a page what `HeadsetApp` says inside VR.
 */
import { useEffect, useMemo, useState } from 'react';
import { restoredView } from '../../embed/embedUrl.js';
import type { MemorySource } from '../../memory/client.js';
import { linkPhotoWeather } from '../../memory/stationWeather.js';
import { deriveModel, nameUnplacedMemories } from '../../model/atlasModel.js';
import { localHandoffScope, readLocalHandoff } from '../../story/localHandoff.js';
import { linkedMoment } from '../../story/resume.js';
import { isScrapbook } from '../../story/travelDisplay.js';
import { usePlaces } from '../../story/usePlaces.js';
import { useStory } from '../../story/useStory.js';
import { locatedStops, openingMoment, opensAt } from './journeyPlayback.js';
import { storyPaths } from './pathData.js';
import type { StoryGlobeProps } from './useStoryGlobe.js';

export type XRStory =
  | { status: 'loading' }
  | { status: 'failed'; error: string | null; memoryUrl?: string; historyScope: boolean }
  /** Nothing that VR can show: no memory has a place, or the map has notes only. */
  | { status: 'empty'; memory: boolean }
  /** The Memory is there when the story came from one, and not with a map that was taken along. */
  | { status: 'ready'; story: StoryGlobeProps; memory: MemorySource | null };

export function useXRStory(): XRStory {
  const { story: loadedStory, error, loading, source, isSample, memory, historyGrantActive } = useStory();
  const [localStory, setLocalStory] = useState<typeof loadedStory>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [localLoading, setLocalLoading] = useState(true);
  useEffect(() => {
    if (!loadedStory || loading || error) return;
    let live = true;
    setLocalLoading(true);
    void readLocalHandoff(loadedStory, source, memory)
      .then((next) => { if (live) setLocalStory(next?.story ?? null); })
      .catch((reason: unknown) => {
        if (live) setLocalError(reason instanceof Error ? reason.message : String(reason));
      })
      .finally(() => { if (live) setLocalLoading(false); });
    return () => { live = false; };
  }, [loadedStory, source, loading, error, memory]);
  const story = localStory ?? loadedStory;
  const model = useMemo(() => {
    if (!story) return null;
    const view = deriveModel(story);
    if (localStory && loadedStory && historyGrantActive && isScrapbook(localStory)) {
      linkPhotoWeather(view.memories, deriveModel(loadedStory).memories);
    }
    return view;
  }, [story, localStory, loadedStory, historyGrantActive]);
  const { places } = usePlaces(!localStory && !localLoading && source === 'memory' ? memory : null);
  const named = useMemo(() => model ? nameUnplacedMemories(model.memories, places) : [], [model, places]);
  const opening = useMemo(() => {
    if (!model) return null;
    const asked = restoredView(window.location.search).timeMs;
    const time = asked === null ? null : linkedMoment(model.memories, asked);
    if (time === null && source === 'story' && !localStory) {
      // A story starts at its beginning, and the vacation at its first postcard. A saved
      // date still wins, and the legacy demo keeps its original globe overview.
      const [first] = locatedStops(model.memories);
      return first && !(isSample && story?.id !== 'world-postcards') ? opensAt(first, model.timeline) : null;
    }
    return openingMoment(model.memories, model.timeline, time,
      new URLSearchParams(window.location.search).get('xrVisit'));
  }, [model, isSample, localStory, story, source]);

  if (loading || (loadedStory && localLoading)) return { status: 'loading' };
  if (error || localError || !model || !story) {
    return {
      status: 'failed', error: error ?? localError, memoryUrl: memory?.url,
      historyScope: historyGrantActive && !localError,
    };
  }
  if (locatedStops(model.memories).length === 0 && storyPaths(story).length === 0) {
    return { status: 'empty', memory: source === 'memory' && !localStory };
  }
  return {
    status: 'ready',
    memory: source === 'memory' && !localStory ? memory : null,
    story: {
      story,
      memories: named,
      places,
      sample: isSample && !localStory && story.id === 'world-postcards',
      draftScope: localStory ? null : source === 'memory' && memory
        ? localHandoffScope(story, source, memory) : isSample ? story.id : null,
      focusedId: opening?.id ?? null,
      openingMs: opening?.timeMs ?? null,
      localHandoff: !!localStory,
      fromMemory: source === 'memory' || story.id === 'companion-memory',
      dataLabel: localStory && story.provenance?.source === 'companion-atlas' ? 'Scrapbook' : localStory ? 'Local import' : isSample ? 'Demo data' : source === 'memory' ? 'Companion Memory' : isScrapbook(story) ? 'Scrapbook' : story.visibility === 'private' ? 'Private story' : 'Published story',
    },
  };
}
