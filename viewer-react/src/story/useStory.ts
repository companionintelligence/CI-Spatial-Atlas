import { useEffect, useState } from 'react';
import { loadStory, type Story } from '@companion-atlas/story';
import { fetchMemoryStory, type MemorySource } from '../memory/client.js';
import { memoryScopeFromSearch } from '../memory/scope.js';
import { nativeMemoryUrl, storedMemoryToken } from '../memory/auth.js';
import { memoryCredentialsAllowed } from '../embed/index.js';
import { companionHubFromEnv, discoverCompanionResources, type CompanionLlm, type CompanionResources } from '../discovery/companion.js';
import { finishPortalSignIn } from '../auth/portalReturn.js';
import { approvedHistoryMemory, hasHistoryGrant } from '../auth/historyGrant.js';

const env = (import.meta as unknown as { env: Record<string, string | undefined> }).env;

/** The Companion Hub this build discovers from, or null. Set with VITE_COMPANION_HUB_URL. */
const COMPANION_HUB = companionHubFromEnv(env);
const SAMPLE_STORY_URL = '/stories/sample-pacific-journey.json';
const DEFAULT_APPROVED_HISTORY_LIMIT = 200;

/** An explicit demo URL must still be labelled as demo in the viewer and XR. */
export function isBundledSampleStory(explicit: string | null, origin: string): boolean {
  if (!explicit) return true;
  try {
    const url = new URL(explicit, origin);
    return url.origin === origin && url.pathname === SAMPLE_STORY_URL && !url.search && !url.hash;
  } catch {
    return false;
  }
}

/** A published story requested in the URL outranks build-time Memory settings. */
export function explicitStoryWins(storyParam: string | null, memoryParam: string | null): boolean {
  return Boolean(storyParam && !memoryParam);
}

/** An addressed history grant never rides along with a caller-selected Memory URL. */
export function canUseApprovedHistoryGrant(input: {
  explicitStory: string | null;
  memoryParam: string | null;
  configuredMemoryUrl: string | null | undefined;
  nativeMemoryUrl: string | null | undefined;
  embed: boolean;
}): boolean {
  return !input.explicitStory && input.memoryParam === null && !input.configuredMemoryUrl &&
    !input.nativeMemoryUrl && !input.embed;
}

export type StorySource = 'memory' | 'story';

/** What the Companion Hub reported, when the build names one. */
export interface CompanionState {
  hub: string;
  /** True when the Hub published a Memory server. */
  memory: boolean;
  /** An LLM resource the Hub published. It is recorded only: nothing calls it yet. */
  llm: CompanionLlm | null;
}

/**
 * Load the 4D unit the globe renders. Two sources:
 *  - **Companion Memory** (real data): `?memory=<ci-server-url>` (optionally
 *    `&token=<jwt>` or `&apiKey=<key>`) or the `VITE_MEMORY_URL`,
 *    `VITE_MEMORY_TOKEN` / `VITE_MEMORY_API_KEY` env vars, or the short-lived
 *    token from the in-viewer sign-in, or the connection a native shell saved
 *    at its last sign-in —
 *    queries CI-Server's located `search()` and maps it to a Story. With none of
 *    those set, a person-approved history grant resolves its one Memory through
 *    Portal. Otherwise `VITE_COMPANION_HUB_URL` can discover a Memory server
 *    (docs/DISCOVERY.md).
 *  - **A published Story**: `?story=<url>` (accepts legacy Atlas + Earth-2
 *    documents), falling back to the bundled sample so the viewer renders out of
 *    the box. An explicit story wins over a build-time Memory URL; an explicit
 *    `?memory=` still wins when both URL parameters are present.
 */
export function useStory(): {
  story: Story | null;
  error: string | null;
  loading: boolean;
  source: StorySource;
  /**
   * True when the globe is showing the bundled demo story because nothing real
   * was configured. The UI must say so — synthetic places rendered with no
   * marking are indistinguishable from real memories, which reads as a fake
   * product rather than a disconnected one.
   */
  isSample: boolean;
  /** The connected Companion Memory, with a read-only historyScope when approved through Portal. */
  memory: MemorySource | null;
  /** The address and bearer for this load came from the person-approved Portal grant. */
  historyGrantActive: boolean;
  /** The Companion Hub's discovery, when the build names a Hub. Null otherwise. */
  companion: CompanionState | null;
} {
  const [story, setStory] = useState<Story | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [isSample, setIsSample] = useState(false);
  // Set when the load resolves to a Memory server the Hub named, so the shell reports the
  // connection the viewer actually made, not only the build's configuration.
  const [resolved, setResolved] = useState<{ source: StorySource; memory: MemorySource } | null>(null);
  const [companion, setCompanion] = useState<CompanionState | null>(null);

  const params = new URLSearchParams(window.location.search);
  const explicitStory = params.get('story')?.trim() || null;
  // An iframe's `src` is written by the *embedding* page, so in embed mode
  // every parameter is attacker-supplied: `?embed=1&memory=https://evil&token=…`
  // would point Atlas at a server of the embedder's choosing, with credentials,
  // inside a frame they control — and the viewer would faithfully connect. An
  // embed renders `?story=` or the bundled sample and nothing else.
  //
  // Environment variables are unaffected: those are the deployment's own
  // choice, not something a third-party page can write.
  const urlCredentials = memoryCredentialsAllowed(window.location.search);
  const memoryParam = urlCredentials ? params.get('memory') : null;
  // An address in the URL or the build is an explicit choice. The Companion Hub (below)
  // comes next, then a native shell's saved connection, which main.tsx restores before this
  // hook runs. Portal and Hub discovery stay the primary path.
  const configuredMemoryUrl = memoryParam ?? env.VITE_MEMORY_URL;
  const memoryUrl = configuredMemoryUrl ?? nativeMemoryUrl();
  // A URL supplied in the address bar is an explicit connection choice. Do not
  // silently combine it with credentials baked into a different deployment:
  // that is especially dangerous for `?memory=/memory`, where the intended
  // credential is the same-origin CI-Server session cookie. A caller can still
  // opt into a bearer/key explicitly with `?token=` or `?apiKey=`.
  const sessionToken = memoryUrl ? storedMemoryToken(memoryUrl) : undefined;
  const memoryToken = (urlCredentials ? params.get('token') : null) ?? sessionToken ?? (memoryParam == null ? env.VITE_MEMORY_TOKEN : undefined);
  const memoryApiKey = (urlCredentials ? params.get('apiKey') : null) ?? (memoryParam == null ? env.VITE_MEMORY_API_KEY : undefined);
  const preferStory = explicitStoryWins(explicitStory, memoryParam);
  const useHistoryGrant = hasHistoryGrant() && canUseApprovedHistoryGrant({
    explicitStory, memoryParam, configuredMemoryUrl, nativeMemoryUrl: nativeMemoryUrl(),
    embed: !urlCredentials,
  });
  const source: StorySource = (memoryUrl && !preferStory) || useHistoryGrant ? 'memory' : 'story';

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // A Portal sign-in that just came back is finished first, so its token is in
        // place before the Memory request is made.
        await finishPortalSignIn(env);
        let s: Story;
        const explicit = explicitStory;
        // This token is separate from capture sign-in. Portal resolves its one
        // person-approved appliance before Atlas sends a bearer to Memory.
        // URL/build/native/embedded sources never enter this branch.
        if (useHistoryGrant) {
          const approved = await approvedHistoryMemory();
          const requested = memoryScopeFromSearch(window.location.search);
          const scoped = { ...approved, ...requested, maxItems: requested.maxItems ?? DEFAULT_APPROVED_HISTORY_LIMIT };
          if (!cancelled) setResolved({ source: 'memory', memory: scoped });
          const history = await fetchMemoryStory(scoped);
          if (!cancelled) setStory(history);
          return;
        }
        // Nothing configured: ask the Companion Hub where the Memory server is. Only when
        // the build names a Hub, and never over an explicit `?story=`.
        let discovered: CompanionResources | null = null;
        if (!configuredMemoryUrl && !explicit && COMPANION_HUB) {
          discovered = await discoverCompanionResources(COMPANION_HUB);
        }
        if (!cancelled && COMPANION_HUB) {
          setCompanion({ hub: COMPANION_HUB, memory: Boolean(discovered?.memory), llm: discovered?.llm ?? null });
        }
        const target = preferStory ? null : configuredMemoryUrl ?? discovered?.memory?.url ?? memoryUrl ?? null;
        if (target) {
          // A configured Memory keeps its build credentials, read again after the Portal
          // return above. A discovered or saved Memory gets only the token this tab signed in
          // with for that exact server, never the build's own token or API key.
          const urlToken = urlCredentials ? params.get('token') : null;
          const token = configuredMemoryUrl
            ? (urlToken ?? storedMemoryToken(target) ?? (memoryParam == null ? env.VITE_MEMORY_TOKEN : undefined))
            : storedMemoryToken(target);
          const apiKey = configuredMemoryUrl ? memoryApiKey : undefined;
          // Reported before the request, so a load that fails still names the Memory it
          // tried: the load screen offers sign-in for that server.
          if (!cancelled) setResolved({ source: 'memory', memory: { url: target, token, apiKey } });
          s = await fetchMemoryStory({ url: target, token, apiKey, ...memoryScopeFromSearch(window.location.search) });
        } else {
          const url = explicit ?? SAMPLE_STORY_URL;
          const res = await fetch(url);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          s = loadStory(await res.json());
          // No `?story=` and no memory source means we fell back to the bundled
          // demo. Flag it so the shell can label it rather than passing fixtures
          // off as the user's own memories.
          if (!cancelled) setIsSample(isBundledSampleStory(explicit, window.location.origin));
        }
        if (!cancelled) setStory(s);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    story,
    error,
    loading,
    source: resolved?.source ?? source,
    isSample,
    memory: resolved?.memory ?? (memoryUrl && !preferStory ? { url: memoryUrl, token: memoryToken, apiKey: memoryApiKey } : null),
    historyGrantActive: useHistoryGrant,
    companion,
  };
}
