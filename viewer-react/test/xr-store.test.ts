/** How a session begins (src/renderers/xr/xrStore.ts), with the library's own store and a stand-in for the browser. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createAtlasXRStore } from '../src/renderers/xr/xrStore.js';

type Answer = () => Promise<void>;
const never: Answer = () => new Promise(() => {});
let answer: Answer;
let rates: number[] | undefined;

class Session extends EventTarget {
  supportedFrameRates = rates && new Float32Array(rates);
  asked: number[] = [];
  updateTargetFrameRate(rate: number) { this.asked.push(rate); return answer(); }
  inputSources = [];
  environmentBlendMode = 'opaque';
}

/** What three.js does with a session, without the drawing. */
class Manager extends EventTarget {
  session?: Session;
  setReferenceSpaceType() {}
  setFoveation() {}
  getSession() { return this.session; }
  async setSession(session: Session) {
    this.session = session;
    this.dispatchEvent(new Event('sessionstart'));
  }
}

let session: Session;
let store: ReturnType<typeof createAtlasXRStore>;
beforeEach(() => {
  [answer, rates] = [async () => {}, [72, 90, 120]];
  vi.stubGlobal('window', { location: new URL('https://atlas.example.org/') });
  vi.stubGlobal('navigator', { userAgent: '', xr: Object.assign(new EventTarget(), { requestSession: async () => (session = new Session()) }) });
  vi.stubGlobal('XRWebGLLayer', { getNativeFramebufferScaleFactor: () => 1 });
  vi.stubGlobal('Element', class {});
  store = createAtlasXRStore(false);
  store.setWebXRManager(new Manager() as never);
});
afterEach(() => vi.unstubAllGlobals());

it.each<[string, Answer]>([['never answers', never], ['refuses', () => Promise.reject(new Error('No'))]])(
  'has begun when VR has, also in a browser that %s when it is asked for a frame rate', async (_name, says) => {
    answer = says;
    await store.enterVR();
    expect(store.getState().session).toBe(session);
    // Other news about the session is no reason to ask again.
    store.setState({ visibilityState: 'visible-blurred' });
    expect(session.asked).toEqual([72]);
    session.dispatchEvent(new Event('end'));
    expect(store.getState().session).toBeUndefined();
  });

it.each([[[90, 120]], [undefined]])('does not ask for a rate that the headset does not have: %s', async (has) => {
  rates = has;
  await store.enterVR();
  expect(store.getState().session).toBe(session);
  expect(session.asked).toEqual([]);
});
