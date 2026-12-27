import { useEffect, useRef, useState } from 'react';
import { approvedHistoryMemory, hasHistoryGrant, historyDraftScope } from '../auth/historyGrant.js';
import { companionApprovalAvailable, memoryConnectAvailable } from '../memory/available.js';
import { nativeMemoryUrl, signedMemoryToken } from '../memory/auth.js';
import { rememberedMemoryUrl } from '../story/rememberedMemory.js';
import { ConnectToMemory } from '../ui/ConnectToMemory.js';
import { HistoryGrantConnect } from '../ui/HistoryGrantConnect.js';
import { DisconnectMemory } from '../ui/DisconnectMemory.js';
import { loadCesium } from '../cesiumRuntime.js';
import { mountExplorer, type ExplorerOptions } from './explorer.js';
import { readPair, type Identity, type Pair } from './review.js';

async function selectedMemory(): Promise<Identity | null> {
  const configured = (import.meta as unknown as { env: Record<string, string | undefined> }).env.VITE_MEMORY_URL;
  if (!configured && !nativeMemoryUrl() && hasHistoryGrant()) {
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
  if (window.top !== window || location.search || !memoryConnectAvailable()) return undefined;
  try { return readPair(hash); }
  catch { return undefined; }
}

/** Launch with opaque visit IDs only. Never attach the selection to a shareable story or an XR handoff. */
export function SpatialVisits({ hash }: { hash: string }) {
  const [linked] = useState(() => readIntent(hash));
  const [switching, setSwitching] = useState(false);
  const [direct, setDirect] = useState<Identity | null>(null);
  const [approval, setApproval] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    history.replaceState(history.state, '', location.pathname + '#spatial');
  }, []);
  useEffect(() => {
    if (linked === undefined || switching || !root.current) return;
    return mountExplorer(root.current, {
      identity: direct ? async () => direct : approval ? async () => {
        const memory = await approvedHistoryMemory();
        const scope = historyDraftScope();
        return memory.token && scope ? {
          api: memory.url, bearer: memory.token, current: () => historyDraftScope() === scope,
        } : null;
      } : selectedMemory,
      linked, peer: 'Compass',
      showMap, mapLabel: 'Show on globe',
      mapNote: 'Built-in NASA imagery. The marker shows position only, without elevation.',
    });
  }, [linked, direct, approval, switching]);

  const exit = () => {
    history.replaceState(null, '', location.pathname);
    location.reload();
  };
  return <main className="mc-recovery">
    <section className="sr-review" aria-label="Room visits">
      <div className="sr-actions">
        <h2>Atlas · Room visits</h2>
        <button type="button" onClick={exit}>Close visits</button>
      </div>
      {linked === undefined ? <p role="alert">Open a valid visit link in a standalone Atlas browser with Memory access enabled.</p>
        : switching ? <div className="mc-body">
          {companionApprovalAvailable() && <HistoryGrantConnect focused onApproved={() => {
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
            {direct ? <button type="button" onClick={exit}>End review sign-in</button>
              : <DisconnectMemory/>}
          </div>
        </>}
    </section>
  </main>;
}
