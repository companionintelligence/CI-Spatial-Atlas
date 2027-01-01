import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { historyDraftScope } from '../auth/historyGrant.js';
import { applyPhotoClocks, changePhotoClocks, readPhotoChoices, savePhotoChoices, type PhotoClock } from '../model/photoClock.js';
import { loadStory, timelineBounds, type Story } from '@companion-atlas/story';
import { fetchMemoryStory, type MemorySource, type PartialMemory } from '../memory/client.js';
import { keepMediaFresh } from '../memory/freshMedia.js';
import { hasMemorySelection, MEMORY_CONNECTION_REQUIRED, memoryScopeFromSearch } from '../memory/scope.js';
import { takeLostDrafts } from '../scrapbook/lostDrafts.js';
import {
  nativeConnectionUnanswered, nativeMemoryUrl, restoreNativeMemoryConnection, storedMemoryApiKey, storedMemoryToken,
  storeMemoryCredentials,
} from '../memory/auth.js';
import { restoreKeptData } from '../native/keptData.js';
import { memoryCredentialsAllowed, withoutCredentials } from '../embed/embedMode.js';
import { companionHubFromEnv, discoverCompanionResources, type CompanionLlm, type CompanionResources } from '../discovery/companion.js';
import { finishPortalSignIn } from '../auth/portalReturn.js';
import { approvedHistoryMemory, hasHistoryGrant, historyGrantUnanswered, restoreHistoryGrant } from '../auth/historyGrant.js';
import { exactTimes } from './exactTimes.js';
import { dropExpiredHandoffs } from './localHandoff.js';
import { takeApprovedDraft } from './ownWork.js';
import { confirmMemoryUrl, rememberedMemoryUrl, selectedBrowserMemory, type BrowserMemoryChoice } from './rememberedMemory.js';

const env = (import.meta as unknown as { env: Record<string, string | undefined> }).env;

/** The Companion Hub this build discovers from, or null. Set with VITE_COMPANION_HUB_URL. */
const COMPANION_HUB = companionHubFromEnv(env);
export const SAMPLE_STORY_URL = '/stories/world-postcards.json';
// Keep shared links to the original three-photo story identified as demos.
const LEGACY_SAMPLE_URL = '/stories/sample-pacific-journey.json';

/** Shown while a phone has not opened its saved sign-in yet. The sample would pass for their own trip. */
export const SAVED_SIGN_IN_LATE = 'Atlas is still looking for your saved connection. This is taking longer than usual.';
const savedSignInLate = () => nativeConnectionUnanswered() || historyGrantUnanswered();

/** An explicit demo URL must still be labelled as demo in the viewer and XR. */
export function isBundledSampleStory(explicit: string | null, origin: string): boolean {
  if (!explicit) return true;
  try {
    const url = new URL(explicit, origin);
    return url.origin === origin && (url.pathname === SAMPLE_STORY_URL || url.pathname === LEGACY_SAMPLE_URL)
      && !url.search && !url.hash;
  } catch {
    return false;
  }
}

/** A published story requested in the URL outranks configured or saved Memory settings. */
export function explicitStoryWins(storyParam: string | null, _memoryParam: string | null): boolean {
  return Boolean(storyParam);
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

/**
 * The token and API key in an address. They belong after the #, which a browser sends to no server,
 * so none can log them. Links from before that have them in the query.
 */
function credentialsIn({ hash, searchParams }: URL) {
  const after = new URLSearchParams(hash.slice(1));
  const read = (name: string) => after.get(name) || searchParams.get(name);
  return { token: read('token'), apiKey: read('apiKey') };
}

/**
 * Take a token or API key out of the address, so that it does not stay in the
 * address bar, in the history or in a screenshot. This tab keeps it for the
 * Memory named beside it. If the tab cannot, the address stays as it was,
 * because the next reload would lose it.
 */
export function takeUrlCredentials(): void {
  const url = new URL(window.location.href);
  const memoryUrl = url.searchParams.get('memory');
  const { token, apiKey } = credentialsIn(url);
  if (!memoryUrl || !(token || apiKey) || !memoryCredentialsAllowed(url.search)) return;
  if (!storeMemoryCredentials(memoryUrl, {
    accessToken: token || storedMemoryToken(memoryUrl), apiKey: apiKey || storedMemoryApiKey(memoryUrl),
  })) return;
  url.searchParams.delete('token');
  url.searchParams.delete('apiKey');
  url.hash = withoutCredentials(url.hash);
  window.history.replaceState(window.history.state, '', url);
}

/** URL credentials belong only to the Memory named in that same URL. */
export function credentialsForMemory(
  source: BrowserMemoryChoice['source'],
  input: {
    urlToken?: string | null;
    urlApiKey?: string | null;
    storedToken?: string;
    storedApiKey?: string;
    buildToken?: string;
    buildApiKey?: string;
  },
): { token?: string; apiKey?: string } {
  return {
    token: (source === 'address-bar' ? input.urlToken : null) ?? input.storedToken ??
      (source === 'build' ? input.buildToken : undefined),
    apiKey: (source === 'address-bar' ? input.urlApiKey : null) ?? input.storedApiKey ??
      (source === 'build' ? input.buildApiKey : undefined),
  };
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
 *    `#token=<jwt>` or `#apiKey=<key>`, which leave the address once read) or the
 *    `VITE_MEMORY_URL`, `VITE_MEMORY_TOKEN` / `VITE_MEMORY_API_KEY` env vars, or the short-lived
 *    token from the in-viewer sign-in, or the connection a native shell saved
 *    at its last sign-in — queries CI-Server's located `search()` and maps it
 *    to a Story. A person-approved history grant resolves its one Memory through
 *    Portal ahead of an address saved in this PWA. Otherwise
 *    `VITE_COMPANION_HUB_URL` discovers the Memory server from the Hub
 *    (docs/DISCOVERY.md).
 *  - **A published Story**: `?story=<url>` (accepts legacy Atlas + Earth-2
 *    documents), falling back to the bundled sample so the viewer renders out of
 *    the box. An explicit story wins over a Memory URL or saved address.
 */
export function useStory(): {
  story: Story | null;
  photoClocks: Map<string, PhotoClock>;
  /** `clocks` holds those of photos from elsewhere too, such as the trips of the scrapbook (`clockPhotos`). */
  setPhotoClock: (id: string, day: boolean, clocks?: ReadonlyMap<string, PhotoClock>) => boolean;
  /** Corrects the camera clocks of other memories from the same Memory as this story's. */
  clockPhotos: (story: Story) => { story: Story; clocks: ReadonlyMap<string, PhotoClock> };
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
  /** Set when that Memory has more than `story` shows. The UI must say so: nothing else on the globe does. */
  partial: PartialMemory | null;
  /** The address and bearer for this load came from the person-approved Portal grant. */
  historyGrantActive: boolean;
  /** The Companion Hub's discovery, when the build names a Hub. Null otherwise. */
  companion: CompanionState | null;
  /** Loads the story again. What is on the map stays until then, and also when that fails. */
  reload: () => void;
} {
  const [story, setStory] = useState<Story | null>(null);
  const [partial, setPartial] = useState<PartialMemory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [isSample, setIsSample] = useState(false);
  // Set when the load resolves to a Memory server the Hub named, so the shell reports the
  // connection the viewer actually made, not only the build's configuration.
  const [resolved, setResolved] = useState<{ source: StorySource; memory: MemorySource } | null>(null);
  const [companion, setCompanion] = useState<CompanionState | null>(null);
  const [attempt, setAttempt] = useState(0);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  const shown = useRef(false);
  useState(takeUrlCredentials); // Before anything below reads the address.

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
  const { token: urlToken, apiKey: urlApiKey } = urlCredentials ? credentialsIn(new URL(window.location.href)) : { token: null, apiKey: null };
  const memoryParam = urlCredentials ? params.get('memory') : null;
  // The installed PWA launches at `/`, without the `?memory=` the connect
  // sheet used in the previous tab. Only the sheet saves a Memory address;
  // a shared link never rewrites it, and embeds cannot read it.
  const browserChoice = selectedBrowserMemory(
    window.location.search,
    env.VITE_MEMORY_URL,
    urlCredentials,
    urlCredentials ? rememberedMemoryUrl() : null,
  );
  const configuredMemoryUrl = browserChoice.url;
  // The saved PWA address is user-controlled. Never pair it with a credential
  // baked for a different deployment, even though it is a configured choice.
  // A separately approved grant outranks a remembered browser address, while
  // a URL choice, deployment setting, native connection, or embed still wins.
  const useHistoryGrant = hasHistoryGrant() && canUseApprovedHistoryGrant({
    explicitStory, memoryParam, configuredMemoryUrl: memoryParam ?? env.VITE_MEMORY_URL,
    nativeMemoryUrl: nativeMemoryUrl(), embed: !urlCredentials,
  });
  // A story link must open that story even when this device has a remembered
  // Memory. Otherwise Hub discovery comes after configured/browser choices,
  // then the native shell's Keychain connection.
  const memoryUrl = explicitStory || useHistoryGrant ? null : configuredMemoryUrl ?? nativeMemoryUrl();
  // A URL supplied in the address bar is an explicit connection choice. Do not
  // silently combine it with credentials baked into a different deployment:
  // that is especially dangerous for `?memory=/memory`, where the intended
  // credential is the same-origin CI-Server session cookie. URL credentials
  // apply only when `?memory=` explicitly selects their server.
  const { token: memoryToken, apiKey: memoryApiKey } = credentialsForMemory(browserChoice.source, {
    urlToken,
    urlApiKey,
    storedToken: memoryUrl ? storedMemoryToken(memoryUrl) : undefined,
    storedApiKey: memoryUrl ? storedMemoryApiKey(memoryUrl) : undefined,
    buildToken: env.VITE_MEMORY_TOKEN,
    buildApiKey: env.VITE_MEMORY_API_KEY,
  });
  const source: StorySource = memoryUrl || useHistoryGrant ? 'memory' : 'story';
  const late = !explicitStory && !memoryUrl && !useHistoryGrant && savedSignInLate();

  useEffect(() => { void dropExpiredHandoffs(); }, []);

  useEffect(() => {
    let cancelled = false;
    if (late) {
      setError(SAVED_SIGN_IN_LATE);
      setLoading(false);
      void (async () => {
        while (!cancelled && savedSignInLate()) {
          await new Promise((resolve) => setTimeout(resolve, 1000));
          await Promise.all([restoreNativeMemoryConnection(), restoreHistoryGrant()]);
        }
        // As at the start: what was kept for this Memory goes back once the sign-in is there, before Atlas reads it.
        await restoreKeptData().catch((error: unknown) => {
          console.warn('[atlas] could not put back what was kept on this device', error);
        });
        if (cancelled) return;
        setError(null);
        setLoading(true);
        reload();
      })();
      return () => { cancelled = true; };
    }
    (async () => {
      let cut: PartialMemory | null = null;
      const onPartial = (found: PartialMemory) => { cut = found; };
      const show = (found: Story) => {
        if (cancelled) return;
        shown.current = true;
        setStory(found);
        setPartial(cut);
      };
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
          void takeApprovedDraft(approved); // Before the scrapbook is read.
          const scoped = { ...approved, ...memoryScopeFromSearch(window.location.search) };
          if (!cancelled) setResolved({ source: 'memory', memory: scoped });
          keepMediaFresh(approved);
          const approval = historyDraftScope();
          const found = await fetchMemoryStory(scoped, { onPartial });
          // Before the scrapbook is open. It would write over what comes later. And only while the approval that Memory
          // answered is still there: without it, or with the next one, another person's scrapbook could open.
          if (!cancelled && !shown.current && historyDraftScope() === approval) takeLostDrafts(found, scoped);
          show(found);
          return;
        }
        // Nothing configured: ask the Companion Hub where the Memory server is. Only when
        // the build names a Hub, and never over an explicit `?story=`. Once is enough: when the
        // Hub does not answer later, the sample must not take the place of their Memory.
        const found = resolved?.memory.url;
        let discovered: CompanionResources | null = null;
        if (!configuredMemoryUrl && !explicit && !found && COMPANION_HUB) {
          discovered = await discoverCompanionResources(COMPANION_HUB);
        }
        if (!cancelled && !found && COMPANION_HUB) {
          setCompanion({ hub: COMPANION_HUB, memory: Boolean(discovered?.memory), llm: discovered?.llm ?? null });
        }
        const target = explicit ? null : configuredMemoryUrl ?? found ?? discovered?.memory?.url ?? memoryUrl ?? null;
        if (target) {
          // The build's Memory keeps its build credentials. A discovered or
          // user-saved Memory gets only the token this tab signed in with for
          // that exact server, never the build's token or API key.
          const { token, apiKey } = credentialsForMemory(configuredMemoryUrl ? browserChoice.source : null, {
            urlToken,
            urlApiKey,
            storedToken: storedMemoryToken(target),
            storedApiKey: storedMemoryApiKey(target),
            buildToken: env.VITE_MEMORY_TOKEN,
            buildApiKey: env.VITE_MEMORY_API_KEY,
          });
          // Reported before the request, so a load that fails still names the Memory it
          // tried: the load screen offers sign-in for that server.
          if (!cancelled) setResolved({ source: 'memory', memory: { url: target, token, apiKey } });
          keepMediaFresh({ url: target, token, apiKey });
          s = await fetchMemoryStory(
            { url: target, token, apiKey, ...memoryScopeFromSearch(window.location.search) }, { onPartial },
          );
          if (!cancelled && browserChoice.source === 'address-bar') confirmMemoryUrl(target);
        } else {
          // A filtered deep link is a request for their own history. A cold
          // tab must ask for access before rendering any unrelated sample.
          // An explicit story (including a deliberate sample choice) still wins.
          if (!explicit && urlCredentials && hasMemorySelection(window.location.search)) {
            memoryScopeFromSearch(window.location.search);
            throw new Error(MEMORY_CONNECTION_REQUIRED);
          }
          const url = explicit ?? SAMPLE_STORY_URL;
          const res = await fetch(url);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          s = exactTimes(loadStory(await res.json()));
          // Without a single date in it, its clock would stand at the start of 1970.
          if (timelineBounds(s).stop.startsWith('1970-01-01T')) s.createdAt = new Date().toISOString();
          // No `?story=` and no memory source means we fell back to the bundled
          // demo. Flag it so the shell can label it rather than passing fixtures
          // off as the user's own memories.
          if (!cancelled) setIsSample(isBundledSampleStory(explicit, window.location.origin));
        }
        show(s);
      } catch (e) {
        if (!cancelled && !shown.current) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  const [choices, setChoices] = useState(readPhotoChoices);
  const deviceScope = useHistoryGrant ? historyDraftScope() : undefined;
  const data = useMemo(() => story && deviceScope
    ? applyPhotoClocks(story, deviceScope, choices)
    : { story, clocks: new Map<string, PhotoClock>() }, [story, deviceScope, choices]);
  const clockPhotos = useCallback((other: Story) => deviceScope
    ? applyPhotoClocks(other, deviceScope, choices)
    : { story: other, clocks: new Map<string, PhotoClock>() }, [deviceScope, choices]);
  return {
    story: data.story,
    photoClocks: data.clocks,
    clockPhotos,
    setPhotoClock: (id, day, clocks = data.clocks) => {
      const next = changePhotoClocks(new Map(clocks), id, day, choices);
      if (!savePhotoChoices(next)) return false;
      setChoices(next);
      return true;
    },
    error,
    loading,
    source: resolved?.source ?? source,
    isSample,
    memory: resolved?.memory ?? (memoryUrl ? { url: memoryUrl, token: memoryToken, apiKey: memoryApiKey } : null),
    partial,
    historyGrantActive: useHistoryGrant,
    companion,
    reload,
  };
}
