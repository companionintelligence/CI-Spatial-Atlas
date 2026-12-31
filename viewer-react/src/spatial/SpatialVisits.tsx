import { useEffect, useRef, useState } from 'react';
import { approvedHistoryMemory, hasHistoryGrant, historyDraftScope } from '../auth/historyGrant.js';
import { companionApprovalAvailable, memoryConnectAvailable } from '../memory/available.js';
import { nativeMemoryUrl, signedMemoryToken, unchangedTabAuth } from '../memory/auth.js';
import { rememberedMemoryUrl } from '../story/rememberedMemory.js';
import { escapePageLayer, onBack, watchBack } from '../native/atlasShell.js';
import { ConnectToMemory } from '../ui/ConnectToMemory.js';
import { HistoryGrantConnect } from '../ui/HistoryGrantConnect.js';
import { DisconnectMemory } from '../ui/DisconnectMemory.js';
import { loadCesium } from '../cesiumRuntime.js';
import { mountExplorer, mountFileReview, mountSharedReview, type ExplorerOptions } from './explorer.js';
import { readPair, type Identity, type Pair } from './review.js';

async function selectedMemory(): Promise<Identity | null> {
  const configured = (import.meta as unknown as { env: Record<string, string | undefined> }).env.VITE_MEMORY_URL;
  // Beside the phone apps' own sign-in there is an approval only when it was given here.
  if (!configured && hasHistoryGrant()) {
    const memory = await approvedHistoryMemory();
    const scope = historyDraftScope();
    if (!memory.token || !scope) return null;
    return { api: memory.url, bearer: memory.token, current: () => historyDraftScope() === scope };
  }
  const api = configured || nativeMemoryUrl() || rememberedMemoryUrl();
  const bearer = api && signedMemoryToken(api);
  if (!api || !bearer) return null;
  return { api: new URL(api, location.origin).href, bearer, current: () => signedMemoryToken(api) === bearer };
}

const showMap: ExplorerOptions['showMap'] = async (target, point, signal, layer) => {
  await loadCesium();
  if (signal.aborted) return;
  const { roomGlobe } = await import('./roomGlobe.js');
  await roomGlobe(target, point, signal, layer);
};

function readIntent(hash: string) {
  // Handle all handoff attempts in the isolated view, including malformed ones.
  if (hash.startsWith('#spatial-review')) return 'shared' as const;
  if (window.top !== window || location.search) return undefined;
  if (hash === '#spatial-file') return 'file' as const;
  if (!memoryConnectAvailable()) return undefined;
  try { return readPair(hash); }
  catch { return undefined; }
}

function accountGuard() {
  const unchanged = unchangedTabAuth();
  const scope = historyDraftScope();
  const address = rememberedMemoryUrl();
  return () => unchanged() && historyDraftScope() === scope && rememberedMemoryUrl() === address;
}

const localGlobe = { showMap, mapLabel: 'Show on globe',
  mapNote: 'Built-in NASA imagery. The marker shows position only, without elevation.' };

/** Goes to the map. */
function exit() {
  history.replaceState(null, '', location.pathname);
  location.reload();
}

/** Launch with opaque visit IDs only. Never attach the selection to a shareable story or an XR handoff. */
export function SpatialVisits({ hash }: { hash: string }) {
  const [linked] = useState(() => readIntent(hash));
  const [switching, setSwitching] = useState(false);
  const [direct, setDirect] = useState<Identity | null>(null);
  const [approval, setApproval] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const anchor = linked === 'shared' ? location.search + '#spatial-review' : linked === 'file' ? '#spatial-file' : '#spatial';
    history.replaceState(history.state, '', location.pathname + anchor);
  }, [linked]);
  useEffect(() => {
    if (linked === undefined || switching || !root.current) return;
    if (linked === 'shared') return mountSharedReview(root.current, hash, accountGuard);
    if (linked === 'file') return mountFileReview(root.current, localGlobe, accountGuard);
    return mountExplorer(root.current, {
      identity: direct ? async () => direct : approval ? async () => {
        const memory = await approvedHistoryMemory();
        const scope = historyDraftScope();
        return memory.token && scope ? {
          api: memory.url, bearer: memory.token, current: () => historyDraftScope() === scope,
        } : null;
      } : selectedMemory,
      linked, peer: 'Compass',
      ...localGlobe,
    });
  }, [linked, direct, approval, switching, hash]);

  // Android's Back closes a dialog, and otherwise the visits. The app itself closes from the map.
  useEffect(() => {
    const stops = [
      onBack(() => {
        if (!escapePageLayer('dialog[open]')) exit();
        return true;
      }),
      watchBack(() => true),
    ];
    return () => stops.forEach((stop) => stop());
  }, []);

  return <main className="mc-recovery">
    <section className="sr-review" aria-label="Room visits">
      <div className="sr-actions">
        <h2>Atlas · Room visits</h2>
        <button type="button" onClick={exit}>Close visits</button>
      </div>
      {linked === undefined ? <p role="alert">Open a valid visit link in a standalone Atlas browser with Memory access enabled.</p>
        : linked === 'file' || linked === 'shared' ? <div ref={root}/>
        : switching ? <div className="mc-body">
          {companionApprovalAvailable() && <HistoryGrantConnect focused keepSignIn onApproved={() => {
            setApproval(true);
            setSwitching(false);
          }}/>}
          <h3>Sign in directly</h3>
          <ConnectToMemory onSignedIn={(api, bearer) => {
            setDirect({ api, bearer, current: () => true });
            setSwitching(false);
          }}/>
        </div> : <>
          <div ref={root}/>
          <div className="sr-actions">
            <button type="button" onClick={() => {
              setDirect(null);
              setSwitching(true);
            }}>Sign in or switch account</button>
            <button type="button" onClick={() => {
              history.replaceState(null, '', location.pathname + '#spatial-file');
              location.reload();
            }}>Open reviewed visits file</button>
            {direct ? <button type="button" onClick={exit}>End review sign-in</button>
              : <DisconnectMemory/>}
          </div>
        </>}
    </section>
  </main>;
}
