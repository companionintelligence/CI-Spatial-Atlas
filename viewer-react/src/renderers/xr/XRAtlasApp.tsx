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
import { useEffect } from 'react';
import { onFileLaunched } from '../../interop/launchedFiles.js';
import { XRStoryScene, type XREntry } from '../XRStoryScene.js';
import { mapFromXR } from '../rendererChoice.js';
import { EarlierWork } from '../../ui/EarlierWork.js';
import { StoryLoadError } from '../../ui/StoryLoadError.js';
import { useXRStory } from './useXRStory.js';

/** `entry` says which session the scene leads with: see `XRStoryScene`. */
export function XRAtlasApp({ entry = 'vr' }: { entry?: XREntry } = {}) {
  const view = useXRStory();
  // The installed app brings this window forward for a link that is opened, and leaves following it
  // to the page. Files are for the map: nothing here can show one.
  useEffect(() => onFileLaunched(() => {}), []);

  if (view.status === 'loading') {
    return (
      <div className="atlas-boot">
        <div className="msg">Loading Companion Atlas…</div>
      </div>
    );
  }

  if (view.status === 'failed') {
    return <StoryLoadError error={view.error} memoryUrl={view.memoryUrl} historyScope={view.historyScope} />;
  }

  if (view.status === 'empty') {
    const back = mapFromXR(window.location.href);
    back.searchParams.set('xrReturn', '1'); // To what was open there: their own map, or files over a story.
    return (
      <div className="atlas-boot">
        <div className="msg">
          <strong>No places yet</strong>
          <span>{view.memory
            ? 'Memory is connected, but none of its memories have a place on the map.'
            : 'VR shows photos, named places, tracks, lines and areas. This map has none of them.'}</span>
          <a className="atlas-btn primary" href={back.href}>Return to map</a>
        </div>
      </div>
    );
  }

  return (
    <>
      <XRStoryScene {...view.story} entry={entry} />
      {view.memory && <EarlierWork memory={view.memory} />}
    </>
  );
}
