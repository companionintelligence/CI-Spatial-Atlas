/**
 * App root for the immersive path.
 *
 * The Cesium shell (`AtlasApp`) is a desktop application — rails, drawers, a
 * scrubber, a command palette — and none of that reaches a headset, where there
 * is no DOM inside the session. Rather than bend that shell, the XR route loads
 * the same Story from the same place and hands it straight to the globe.
 *
 * Loading, failure and "connected but empty" are worth the same care here as in
 * the flat app: a blank sky in a headset is indistinguishable from a crash.
 */
import { useEffect, useMemo, useState } from 'react';
import { linkPhotoWeather } from '../../memory/stationWeather.js';
import { isScrapbook } from '../../story/travelDisplay.js';
import { useStory } from '../../story/useStory.js';
import { usePlaces } from '../../story/usePlaces.js';
import { localHandoffScope, readLocalHandoff } from '../../story/localHandoff.js';
import { deriveModel, nameUnplacedMemories } from '../../model/atlasModel.js';
import { openingMoment } from './journeyPlayback.js';
import { restoredView } from '../../embed/embedUrl.js';
import { XRStoryScene, type XREntry } from '../XRStoryScene.js';
import { mapFromXR } from '../rendererChoice.js';
import { storyPaths } from './pathData.js';
import { StoryLoadError } from '../../ui/StoryLoadError.js';

/** `entry` says which session the scene leads with: see `XRStoryScene`. */
export function XRAtlasApp({ entry = 'vr' }: { entry?: XREntry } = {}) {
  const { story: loadedStory, error, loading, source, isSample, memory, historyGrantActive } = useStory();
  const [localStory, setLocalStory] = useState<typeof loadedStory>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [localLoading, setLocalLoading] = useState(true);
  useEffect(() => {
    if (!loadedStory || loading || error) return;
    let live = true;
    setLocalLoading(true);
    void readLocalHandoff(loadedStory, source, memory)
      .then((next) => { if (live) setLocalStory(next); })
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
    const time = restoredView(window.location.search).timeMs;
    if (time === null && isSample && !localStory) {
      // Start the vacation at its first postcard. A saved date still wins,
      // and the legacy demo keeps its original globe overview.
      return story?.id === 'world-postcards'
        ? openingMoment(model.memories, model.timeline, model.timeline.startMs) : null;
    }
    return openingMoment(model.memories, model.timeline, time,
      new URLSearchParams(window.location.search).get('xrVisit'));
  }, [model, isSample, localStory, story]);

  if (loading || (loadedStory && localLoading)) {
    return (
      <div className="atlas-boot">
        <div className="msg">Loading Companion Atlas…</div>
      </div>
    );
  }

  if (error || localError || !model || !story) {
    return <StoryLoadError error={error ?? localError} memoryUrl={memory?.url}
      historyScope={historyGrantActive && !localError} />;
  }

  if (source === 'memory' && model.memories.length === 0 && storyPaths(story).length === 0) {
    return (
      <div className="atlas-boot">
        <div className="msg">
          <strong>No places found in this search</strong>
          <span>Companion Memory connected, but none of the matching memories have coordinates.</span>
          <a className="atlas-btn primary" href={mapFromXR(window.location.href).href}>Return to map</a>
        </div>
      </div>
    );
  }

  return (
    <XRStoryScene
      story={story}
      memories={named}
      places={places}
      sample={isSample && !localStory && story.id === 'world-postcards'}
      draftScope={localStory ? null : source === 'memory' && memory
        ? localHandoffScope(story, source, memory) : isSample ? story.id : null}
      focusedId={opening?.id ?? null}
      openingMs={opening?.timeMs ?? null}
      localHandoff={!!localStory}
      fromMemory={source === 'memory' || story.id === 'companion-memory'}
      entry={entry}
      dataLabel={localStory && story.provenance?.source === 'companion-atlas' ? 'Scrapbook' : localStory ? 'Local import' : isSample ? 'Demo data' : source === 'memory' ? 'Companion Memory' : isScrapbook(story) ? 'Scrapbook' : story.visibility === 'private' ? 'Private story' : 'Published story'}
    />
  );
}
