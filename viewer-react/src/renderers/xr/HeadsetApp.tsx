/**
 * Atlas for a headset, at /headset/: it opens in VR at once, with no page first. The Quest app is this
 * page, and what goes wrong is said inside VR, where a page cannot be seen. The page keeps an Enter VR
 * button for a browser that wants a press, and for coming back.
 */
import { Component, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useXRSessionModeSupported } from '@react-three/xr';
import { isMemoryAuthError } from '../../memory/auth.js';
import { MEMORY_CONNECTION_REQUIRED } from '../../memory/scope.js';
import { cue, unlockSound } from '../../story/sound.js';
import { SAMPLE_STORY_URL } from '../../story/useStory.js';
import { GlobeScene } from './GlobeScene.js';
import { StatusCard } from './StatusCard.js';
import { useStoryGlobe, type StoryGlobeProps } from './useStoryGlobe.js';
import { useXRStory } from './useXRStory.js';
import { XRCanvas } from './XRCanvas.js';
import { createAtlasXRStore } from './xrStore.js';

const xrStore = createAtlasXRStore(false);

type Credited = { onAttributions: (lines: string[]) => void };

function StoryGlobe({ onAttributions, ...props }: StoryGlobeProps & Credited) {
  const { scene } = useStoryGlobe(props);
  return <GlobeScene {...scene} onAttributions={onAttributions} standalone />;
}

/** How long it may take before there is something to choose. */
const LONG_WAIT_MS = 10_000;

function Loading({ again }: { again: () => void }) {
  const [long, setLong] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setLong(true), LONG_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return long
    ? <StatusCard heading="Still loading" lines={['The connection may be slow.']} actions={[{ label: 'Try again', run: again }]} />
    : <StatusCard heading="Companion Atlas" lines={['Loading the globe…']} />;
}

function HeadsetStory({ again, onAttributions }: { again: () => void } & Credited) {
  const view = useXRStory();
  if (view.status === 'ready') return <StoryGlobe {...view.story} onAttributions={onAttributions} />;
  if (view.status === 'loading') return <Loading again={again} />;

  const tryAgain = { label: 'Try again', run: again };
  const sampleTrip = {
    label: 'Explore the sample trip',
    run: () => {
      // Not a visit to another address, which would end the session.
      window.history.replaceState(null, '', `?${new URLSearchParams({ story: SAMPLE_STORY_URL })}`);
      again();
    },
  };
  if (view.status === 'empty') {
    return <StatusCard heading="No places yet" lines={view.memory
      ? ['Memory is connected, but none of its memories', 'have a place on the map.']
      : ['VR shows photos, named places, tracks, lines and areas.', 'This map has none of them.']}
      actions={[sampleTrip, tryAgain]} />;
  }
  if (!navigator.onLine) {
    return <StatusCard heading="You’re offline" lines={['Connect the headset to Wi-Fi, then try again.']} actions={[tryAgain]} />;
  }
  // A browser keeps a sign-in in its own tab. A dated link can require
  // approval even before there is a Memory address to connect to.
  if (view.error === MEMORY_CONNECTION_REQUIRED || (view.memoryUrl && isMemoryAuthError(view.error))) {
    return <StatusCard heading="See your memories in the browser"
      lines={['Open the browser on this headset, go to', `${window.location.host}, connect there and choose Enter VR.`]}
      actions={[sampleTrip, tryAgain]} />;
  }
  if (!view.memoryUrl) {
    return <StatusCard heading="Couldn’t load this story" lines={['Check the connection, then try again.']} actions={[tryAgain]} />;
  }
  return <StatusCard heading="Couldn’t reach Memory" lines={['Check that it is running and connected.']}
    actions={[tryAgain, sampleTrip]} />;
}

/** `AppErrorBoundary` shows a page, and nobody sees that one from inside VR. */
class SceneErrorBoundary extends Component<{ again: () => void; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch(error: Error) {
    console.error('[atlas] the globe could not be drawn', error);
  }

  override render() {
    return this.state.failed
      ? <StatusCard heading="Atlas stopped" lines={['Something went wrong with the globe.']} actions={[{ label: 'Try again', run: this.props.again }]} />
      : this.props.children;
  }
}

/** Runs `then` once everything around it in the canvas is there, the renderer included. */
function WhenConnected({ then }: { then: () => void }) {
  useEffect(then, [then]);
  return null;
}

export function HeadsetApp() {
  const [attempt, setAttempt] = useState(0);
  const again = useCallback(() => setAttempt((n) => n + 1), []);
  const [connected, setConnected] = useState(false);
  /** What there is to say about the last press on the button. */
  const [answer, setAnswer] = useState<'waiting' | 'refused'>();
  const [credits, setCredits] = useState<string[]>([]);
  const supported = useXRSessionModeSupported('immersive-vr');
  const asking = useRef(false);
  const pressed = useRef(false);
  const pendingPress = useRef(false);

  const enter = useCallback(async (press: boolean) => {
    if (xrStore.getState().session || pendingPress.current) return;
    // Allow one tap while the automatic launch is still being answered.
    // Extra taps during the manual attempt must not queue a second request
    // that would reopen a permission prompt immediately after a refusal.
    if (press) {
      pendingPress.current = pressed.current = true;
      setAnswer('waiting');
    }
    if (asking.current) return;
    asking.current = true;
    unlockSound();
    let opened = false;
    // A press that comes while the browser is still refusing the first try gets a try of its own.
    for (let first = true; !opened && (first || pressed.current); first = false) {
      const wanted = pressed.current;
      pressed.current = false;
      opened = await xrStore.enterVR().then(() => true, () => false);
      if (opened) cue('open');
      // Without a press it is up to the browser, and the button is there.
      if (opened || !pressed.current) setAnswer(!opened && wanted ? 'refused' : undefined);
    }
    asking.current = pressed.current = pendingPress.current = false;
  }, []);

  const connect = useCallback(() => {
    setConnected(true);
    // Now, and not once there is a globe: the tap on the app's icon counts for a short while only.
    void enter(false);
  }, [enter]);

  // Coming here from another page in VR: the browser says so a moment after the page has opened.
  useEffect(() => {
    const granted = () => void enter(false);
    navigator.xr?.addEventListener('sessiongranted', granted);
    return () => navigator.xr?.removeEventListener('sessiongranted', granted);
  }, [enter]);

  return (
    <main className="headset">
      <XRCanvas store={xrStore}>
        <WhenConnected then={connect} />
        <SceneErrorBoundary key={attempt} again={again}>
          <HeadsetStory again={again} onAttributions={setCredits} />
        </SceneErrorBoundary>
      </XRCanvas>
      <section className="headset-door">
        <h1>Companion Atlas</h1>
        {supported === false ? (
          <>
            <p>This is Atlas for a VR headset. You can also explore the map here.</p>
            <a className="atlas-btn" href="/">Open the map</a>
          </>
        ) : (
          <button id="enter-vr" className="atlas-btn" type="button" disabled={!connected} onClick={() => void enter(true)}
            aria-disabled={answer === 'waiting'} aria-busy={answer === 'waiting'}>
            {answer === 'waiting' ? 'Opening…' : 'Enter VR'}
          </button>
        )}
        {/* A headset that sleeps, or has a question of its own on the screen, does not answer. There from
            the start, because a screen reader reads out only what changes in a status that it knows. */}
        <p role="status">{answer === 'waiting' && 'Waiting for the headset. Put it on and check for a boundary or permission prompt.'}</p>
        {answer === 'refused' && <p role="alert">VR did not start. Check the headset for a message, then try again.</p>}
        <nav aria-label="Credits">
          <a href="/stories/credits.html" target="_blank" rel="noopener noreferrer">Photo credits</a>
          <a href="/map-credits.html" target="_blank" rel="noopener noreferrer">Map credits</a>
          <a href="/licenses/THIRD-PARTY-NOTICES.txt" target="_blank" rel="noopener noreferrer">Open source licenses</a>
        </nav>
        <small>{credits.join(' · ')}</small>
      </section>
    </main>
  );
}
