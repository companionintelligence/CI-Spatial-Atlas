import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Canvas } from '@react-three/fiber';
import { XR, createXRStore, useXRSessionModeSupported } from '@react-three/xr';
import type { Story } from '@companion-atlas/story';
import { deriveModel, type AtlasMemory } from '../model/atlasModel.js';
import { GlobeScene } from './xr/GlobeScene.js';
import { googleApiKey, initialTileSource, tilePreference, type TileSource } from './xr/ImageryGlobe.js';

/**
 * Immersive WebXR renderer (R3F).
 *
 * Cesium has no WebXR (ADR-0001), so headsets get the same Story on a three.js
 * globe — but "the same Story" has to mean the same Earth, not a coloured
 * sphere. This renderer streams real imagery as 3D Tiles, is driven by
 * Google Earth VR's grab locomotion, and puts each memory's title and date on a
 * card you can read from where you are standing.
 *
 * The parts, in the order they matter:
 *
 *  - `xr/worldTransform.ts` — the player-space ↔ Earth-space transform, and the
 *    reason planet-scale coordinates survive float32 poses. Unit-tested.
 *  - `xr/useGlobeLocomotion.ts` — grip to grab, two grips to zoom; plus mouse
 *    fallbacks so the same state machine is usable in a flat browser window.
 *  - `xr/ImageryGlobe.tsx` — Esri World Imagery (keyless) or Google
 *    Photorealistic 3D Tiles, through NASA-AMMOS `3d-tiles-renderer`.
 *  - `xr/MemoryPins.tsx` — pins at real coordinates, sized by angle, with
 *    readable cards for the ones being looked at.
 *
 * URL switches: `?renderer=xr` forces this renderer, `?view=ar` makes it lead
 * with AR (see rendererChoice.ts), `?tiles=esri|google` chooses the imagery,
 * and `?xremu=quest3` runs the WebXR device emulator so a session can be entered
 * (and driven) without a headset. `?emulate=1` remains a legacy alias for the
 * default Quest 3 profile.
 */

export const xrStore = createXRStore({
  // Emulation is installed once, before the renderer is dynamically imported,
  // by `maybeInstallXREmulator()` in main.tsx. Passing the old store-level
  // `emulate` option as well created a second iwer runtime, which produced
  // duplicate-three warnings and an extra, misleading "Enter XR" control.
  // Foveation trades edge sharpness for fill rate. The globe's detail is where
  // the viewer is looking, so this is nearly free.
  foveation: 0.4,
});

/**
 * The session the scene leads with. `ar` is the entry from the flat viewer's
 * "View in AR" control: the same scene, with Enter AR as the action a phone
 * can take. Nothing starts on load. A browser opens an immersive session only
 * in response to a tap, so the entry is a button, not an automatic start.
 */
export type XREntry = 'vr' | 'ar';

export interface XRStorySceneProps {
  story: Story;
  /** Pre-derived memories, when the caller already has them. */
  memories?: AtlasMemory[];
  focusedId?: string | null;
  onPick?: (memory: AtlasMemory) => void;
  /** The session the page leads with. VR is the route it has always been. */
  entry?: XREntry;
  /** Says whether this is the bundled demo or a connected data source. */
  dataLabel?: string;
}

export function XRStoryScene({ story, memories, focusedId, onPick, entry = 'vr', dataLabel }: XRStorySceneProps) {
  const derived = useMemo(() => deriveModel(story), [story]);
  const model = memories ?? derived.memories;
  const [focused, setFocused] = useState<string | null>(focusedId ?? null);
  const [source, setSource] = useState<TileSource>(initialTileSource);
  const [googleFailed, setGoogleFailed] = useState(false);
  const [credits, setCredits] = useState<string[]>([]);
  const [vrSupported, setVrSupported] = useState<boolean | null>(null);
  const [entryError, setEntryError] = useState<string | null>(null);
  const [showFlatTools, setShowFlatTools] = useState(false);
  const arSupported = useXRSessionModeSupported('immersive-ar');

  useEffect(() => {
    if (focusedId !== undefined) setFocused(focusedId);
  }, [focusedId]);

  useEffect(() => {
    let live = true;
    const xr = navigator.xr;
    if (!xr) {
      setVrSupported(false);
      return;
    }
    void xr
      .isSessionSupported('immersive-vr')
      .then((ok) => live && setVrSupported(ok))
      .catch(() => live && setVrSupported(false));
    return () => {
      live = false;
    };
  }, []);

  const focus = useCallback(
    (memory: AtlasMemory) => {
      setFocused(memory.id);
      onPick?.(memory);
    },
    [onPick],
  );

  // Photorealistic tiles need the Map Tiles API enabled on the key, which is a
  // separate switch from the other Maps products Atlas uses. Falling back keeps
  // a misconfigured key from leaving the viewer staring at an empty sky.
  const onSourceFailed = useCallback((failed: TileSource) => {
    if (failed === 'google') {
      setGoogleFailed(true);
      setSource('esri');
    }
  }, []);

  const enter = useCallback(async (mode: XREntry) => {
    setEntryError(null);
    try {
      if (mode === 'vr') await xrStore.enterVR();
      else await xrStore.enterAR();
    } catch {
      setEntryError(`Could not start ${mode.toUpperCase()}. Check headset permissions and try again.`);
    }
  }, []);

  return (
    <div style={styles.root}>
      <Canvas
        style={styles.canvas}
        dpr={[1, 1.75]}
        // `alpha` must be on at context-creation time: a canvas made without
        // it can never composite over passthrough, and the AR session then
        // shows a black rectangle where the room should be. Harmless in VR,
        // where the scene fills the frame anyway.
        gl={{ antialias: true, powerPreference: 'high-performance', alpha: true }}
        // `rotation` is load-bearing: without it R3F aims the default camera at
        // the scene origin, which here is the floor between the viewer's feet —
        // the globe sits in front of them at eye height and never enters the
        // frustum, so the scene renders black with nothing to explain it.
        //
        // Near/far are re-derived every frame from where the viewer is
        // (`depthRange`); these are only what the first frame uses.
        camera={{ fov: 62, near: 0.02, far: 400, position: [0, 1.6, 0], rotation: [0, 0, 0] }}
      >
        <XR store={xrStore}>
          <GlobeScene
            story={story}
            memories={model}
            timeline={derived.timeline}
            dataLabel={dataLabel}
            focusedId={focused}
            onFocus={focus}
            source={source}
            onSourceFailed={onSourceFailed}
            onSourceChange={setSource}
            autoGoogle={tilePreference() === 'hybrid' && !!googleApiKey() && !googleFailed}
            onAttributions={setCredits}
          />
        </XR>
      </Canvas>

      <div style={styles.chrome}>
        {vrSupported === true && (
          <button type="button" style={styles.enter} onClick={() => void enter('vr')}>
            Enter VR
          </button>
        )}
        {/* AR is offered only where the device actually has passthrough; on a
            headset without it the session request just fails, and a button that
            can only disappoint is worse than one that was never there. */}
        {entry === 'ar' && arSupported && (
          <button type="button" style={styles.enter} onClick={() => void enter('ar')}>
            Enter AR
          </button>
        )}
        <button type="button" style={styles.enter} aria-controls="atlas-xr-flat-controls" aria-expanded={showFlatTools} onClick={() => setShowFlatTools((value) => !value)}>
          Controls
        </button>
        {dataLabel && <span style={styles.dataLabel}>{dataLabel}</span>}
        <span style={styles.note}>
          {entry === 'ar' && arSupported
            ? 'Drag to turn the globe. Enter AR to place it in your room.'
            : vrSupported === false
              ? 'No headset detected — drag to turn the globe, scroll to zoom.'
              : 'Drag to turn the globe, scroll to zoom.'}
        </span>
      </div>
      {showFlatTools && (
        <aside id="atlas-xr-flat-controls" style={styles.flatControls} aria-label="Globe controls">
          <strong style={styles.flatControlsHeading}>Explore the globe</strong>
          <p style={styles.flatControlsText}>Drag to turn Earth. Scroll or pinch to zoom toward the pointer. Select a memory pin to turn to that place.</p>
          <strong style={styles.flatControlsHeading}>In VR</strong>
          <p style={styles.flatControlsText}>Squeeze a grip to grab Earth. Use both grips or the thumbstick to zoom. Press A or X to recenter; click the stick for comfort settings.</p>
        </aside>
      )}
      {entryError && <div role="alert" style={styles.entryError}>{entryError}</div>}

      {/* Third-party imagery: the credit is a condition of using it. In a
          session there is no DOM, so the scene carries it too (see InfoPanel). */}
      <div style={styles.credit}>{credits.join(' · ')}</div>
    </div>
  );
}

const styles: Record<string, CSSProperties> = {
  root: {
    position: 'absolute',
    inset: 0,
    background: 'var(--background, #041620)',
    color: '#e8f2f4',
    fontFamily: "var(--font-sans, 'Manrope', system-ui, sans-serif)",
  },
  canvas: { position: 'absolute', inset: 0, touchAction: 'none' },
  chrome: {
    position: 'absolute',
    top: 16,
    left: 16,
    display: 'flex',
    alignItems: 'center',
    gap: 12,
    flexWrap: 'wrap',
    pointerEvents: 'none',
  },
  enter: {
    pointerEvents: 'auto',
    background: 'var(--primary, #c5e8dc)',
    color: 'var(--primary-foreground, #041620)',
    border: 'none',
    borderRadius: 999,
    padding: '10px 20px',
    fontWeight: 600,
    fontSize: 14,
    letterSpacing: 0.2,
    cursor: 'pointer',
  },
  note: { fontSize: 12, opacity: 0.7 },
  flatControls: {
    position: 'absolute',
    zIndex: 2,
    top: 68,
    left: 16,
    boxSizing: 'border-box',
    width: 'min(300px, calc(100vw - 32px))',
    maxHeight: 'calc(100vh - 112px)',
    overflowY: 'auto',
    borderRadius: 14,
    border: '1px solid rgba(114, 221, 212, 0.38)',
    background: 'rgba(4, 22, 32, 0.94)',
    boxShadow: '0 12px 36px rgba(0, 0, 0, 0.34)',
    padding: '16px 18px',
    fontSize: 13,
    lineHeight: 1.5,
  },
  flatControlsHeading: { display: 'block', fontSize: 13, color: '#72ddd4' },
  flatControlsText: { margin: '5px 0 14px', color: '#d5e3e6' },
  dataLabel: {
    background: 'rgba(5, 31, 43, 0.82)',
    border: '1px solid rgba(114, 221, 212, 0.55)',
    borderRadius: 999,
    padding: '6px 10px',
    fontSize: 11,
    fontWeight: 700,
    letterSpacing: 0.3,
  },
  entryError: {
    position: 'absolute',
    top: 62,
    left: 16,
    maxWidth: 340,
    borderRadius: 10,
    background: 'rgba(5, 31, 43, 0.94)',
    border: '1px solid #ee998f',
    padding: '10px 12px',
    fontSize: 13,
  },
  credit: {
    position: 'absolute',
    bottom: 10,
    left: 16,
    right: 16,
    fontSize: 11,
    opacity: 0.6,
    pointerEvents: 'none',
  },
};
