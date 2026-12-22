/**
 * Atlas in VR with no connection (public/offline/headset/vr.js), run against a stand-in for the
 * browser: the Quest app is this page then, and the person in it can see only what it draws.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';

const SOURCE = readFileSync(fileURLToPath(new URL('../public/offline/headset/vr.js', import.meta.url)), 'utf8');

type Listener = () => void;
const UP = new Vector3(0, 1, 0);
const settle = () => new Promise((resolve) => setTimeout(resolve));

function openPage({ xr = true, allowed = true, online = false } = {}) {
  const listeners: Record<string, Listener> = {};
  const listen = (on: string) => (type: string, listener: Listener) => { listeners[`${on} ${type}`] = listener; };
  const state = { allowed, online, words: [] as string[], cards: [] as number[][], draws: 0 };

  const button = { hidden: true, addEventListener: listen('button') };
  const gl = new Proxy({} as Record<string, unknown>, {
    get: (_target, name: string) => {
      if (name === 'getUniformLocation') return (_program: unknown, uniform: string) => uniform;
      if (name === 'uniformMatrix4fv') {
        return (uniform: string, _transpose: boolean, value: Float32Array) => { if (uniform === 'card') state.cards.push([...value]); };
      }
      if (name === 'drawArrays') return () => { state.draws += 1; };
      return name === name.toUpperCase() ? name : () => ({});
    },
  });
  const paper = { fillRect() {}, fillText: (text: string) => { state.words.push(text); } };
  const document = {
    getElementById: () => button,
    createElement: () => ({
      getContext: (kind: string) => {
        if (kind === 'webgl') return gl;
        state.words = [];
        return paper;
      },
    }),
  };

  let next: (time: number, frame: unknown) => void;
  const session = {
    updateRenderState() {},
    addEventListener: listen('session'),
    requestReferenceSpace: async () => ({ addEventListener: listen('space') }),
    requestAnimationFrame: (callback: typeof next) => { next = callback; },
    end: vi.fn(async () => {}),
  };
  const requestSession = vi.fn(async () => {
    if (!state.allowed) throw new DOMException('A press is needed', 'SecurityError');
    return session;
  });
  const reload = vi.fn();
  const close = vi.fn();
  const fetchFake = vi.fn(async () => {
    if (!state.online) throw new TypeError('Failed to fetch');
    return {};
  });
  class Layer {
    getViewport() { return { x: 0, y: 0, width: 1, height: 1 }; }
  }

  new Function('document', 'navigator', 'fetch', 'location', 'addEventListener', 'XRWebGLLayer', 'close', SOURCE)(
    document,
    xr ? { xr: { requestSession, isSessionSupported: async () => true } } : {},
    fetchFake, { reload }, listen('window'), Layer, close,
  );

  const identity = new Matrix4().toArray();
  const eye = { projectionMatrix: identity, transform: { inverse: { matrix: identity } } };
  return {
    state, button, session, requestSession, reload, close, fetch: fetchFake,
    happens: async (what: string) => { listeners[what]!(); await settle(); },
    /** One frame, with the head at a place and turned by so many degrees. */
    look: (position: [number, number, number], degrees: number) => {
      const turn = new Quaternion().setFromAxisAngle(UP, (degrees * Math.PI) / 180);
      const matrix = new Matrix4().compose(new Vector3(...position), turn, new Vector3(1, 1, 1)).toArray();
      next(0, { getViewerPose: () => ({ transform: { matrix }, views: [eye, eye] }) });
      const card = new Matrix4().fromArray(state.cards.at(-1)!);
      return {
        at: new Vector3().setFromMatrixPosition(card).toArray().map((n) => +n.toFixed(3)),
        faces: new Vector3().setFromMatrixColumn(card, 2).toArray().map((n) => +n.toFixed(3) + 0),
      };
    },
  };
}

describe('Atlas in VR with no connection', () => {
  it('opens VR by itself, with a card in front of the person for both eyes', async () => {
    const page = openPage();
    await settle();
    expect(page.requestSession).toHaveBeenCalledWith('immersive-vr');
    expect(page.state.words[0]).toBe('You’re offline');

    // Turned to the left, which is towards -X: the card is there, and looks back at them.
    expect(page.look([1, 1.6, 2], 90)).toEqual({ at: [-0.2, 1.6, 2], faces: [1, 0, 0] });
    expect(page.state.draws).toBe(2);
    // It hangs in the room and not on the head.
    expect(page.look([1, 1.6, 2], 0).at).toEqual([-0.2, 1.6, 2]);
    await page.happens('space reset');
    expect(page.look([1, 1.6, 2], 0)).toEqual({ at: [1, 1.6, 0.8], faces: [0, 0, 1] });
  });

  it('leaves VR for Atlas only when there is a connection', async () => {
    const page = openPage();
    await settle();
    await page.happens('session select');
    expect(page.reload).not.toHaveBeenCalled();
    expect(page.state.words[2]).toMatch(/^Still offline/);

    page.state.online = true;
    await page.happens('session select');
    expect(page.fetch).toHaveBeenLastCalledWith('/headset/', expect.objectContaining({ method: 'HEAD', cache: 'no-store' }));
    expect(page.reload).toHaveBeenCalledTimes(1);
  });

  it('says how to leave, and closes the app', async () => {
    const page = openPage();
    await settle();
    expect(page.state.words.at(-1)).toBe('Squeeze the grip to leave.');
    await page.happens('session squeeze');
    expect(page.session.end).toHaveBeenCalledTimes(1);
    expect(page.close).toHaveBeenCalledTimes(1);
  });

  it('opens Atlas when the connection comes back', async () => {
    const page = openPage();
    await settle();
    page.state.online = true;
    await page.happens('window online');
    expect(page.reload).toHaveBeenCalledTimes(1);
  });

  it('offers a button where the browser wants a press first', async () => {
    const page = openPage({ allowed: false });
    await settle();
    expect(page.button.hidden).toBe(false);
    page.state.allowed = true;
    await page.happens('button click');
    expect(page.requestSession).toHaveBeenCalledTimes(2);
    expect(page.state.words[0]).toBe('You’re offline');
  });

  it('is a page like the other one where there is no VR', async () => {
    const page = openPage({ xr: false });
    await page.happens('window online');
    expect(page.button.hidden).toBe(true);
    expect(page.reload).not.toHaveBeenCalled();
  });
});
