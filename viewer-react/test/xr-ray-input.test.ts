/**
 * Whose a press is (rayInput.ts), against stand-ins for WebXR's input sources.
 *
 * Everything that can be chosen in a headset goes through this loop. What it gets wrong is felt at
 * once and hard to explain: a row that acts twice, a list that turns the globe, a pin that opens
 * because the hand went past it.
 */
import { Group, Mesh, PlaneGeometry, Ray, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  createRayInput, hearsInput, isOnPanel, isOutsideLoop, pressIsOnTarget, pressIsTaken, rayOnPanel, stepRays,
  type RayHit, type RayTarget,
} from '../src/renderers/xr/rayInput.js';

interface Kind {
  mode?: XRTargetRayMode;
  buttons?: number;
  hand?: boolean;
}

/** One trigger, pair of fingers or look, which the tests move by hand. */
function source({ mode = 'tracked-pointer', buttons = 2, hand = false }: Kind = {}) {
  const pads = Array.from({ length: buttons }, () => ({ pressed: false, value: 0 }));
  const input = {
    targetRayMode: mode, handedness: 'right', hand: hand ? new Map() : undefined,
    gamepad: buttons ? { buttons: pads } : undefined,
  } as unknown as XRInputSource;
  return { input, at: new Vector3(), tracked: true, pull(value: number) { pads[0] = { pressed: value > 0.6, value }; } };
}
type Source = ReturnType<typeof source>;

function scene() {
  const rays = createRayInput();
  const chosen: RayHit[] = [];
  let now: Source[] = [];
  const target = (order: number, solid: boolean) => {
    const under = new Map<XRInputSource, RayHit>();
    const made: RayTarget = {
      order, solid, hovered: null, armed: null,
      aim: (_ray, input) => under.get(input) ?? null,
      select: (hit) => chosen.push(hit),
    };
    rays.targets.add(made);
    return Object.assign(made, {
      /** What this source's ray is on here from now on. */
      point: (from: Source, hit: RayHit | null) => { if (hit === null) under.delete(from.input); else under.set(from.input, hit); },
    });
  };
  return {
    rays, chosen,
    list: target(40, true),
    pins: target(0, false),
    /** One frame, with these sources and no others. */
    frame: (...sources: Source[]) => {
      now = sources;
      stepRays(rays, now.map((one) => one.input), (input, pose) => {
        const from = now.find((one) => one.input === input)!;
        pose.hand.copy(from.at);
        return from.tracked;
      });
    },
  };
}

describe('choosing with a trigger', () => {
  it('chooses on release, once, and only what the press began on', () => {
    const { list, chosen, frame } = scene();
    const hand = source();
    list.point(hand, 3);
    frame(hand);
    expect(list.hovered).toBe(3);

    hand.pull(1);
    frame(hand);
    frame(hand);
    expect(list.armed).toBe(3);
    expect(chosen).toEqual([]);
    hand.pull(0);
    frame(hand);
    frame(hand);
    expect(chosen).toEqual([3]);

    // Slid to the next row, or on to the list from nowhere.
    hand.pull(1);
    frame(hand);
    list.point(hand, 4);
    hand.pull(0);
    frame(hand);
    list.point(hand, null);
    hand.pull(1);
    frame(hand);
    list.point(hand, 4);
    hand.pull(0);
    frame(hand);
    expect(chosen).toEqual([3]);
  });

  it('is for the card in front, and not for the pin behind it', () => {
    const { list, pins, chosen, frame } = scene();
    const hand = source();
    list.point(hand, 1);
    pins.point(hand, 'reykjavik');
    hand.pull(0);
    frame(hand);
    hand.pull(1);
    frame(hand);
    expect(pins.hovered).toBeNull();
    hand.pull(0);
    frame(hand);
    expect(chosen).toEqual([1]);
  });

  it('chooses nothing for a trigger that was down already, or a controller that is lost', () => {
    const { list, chosen, frame } = scene();
    const hand = source();
    list.point(hand, 2);
    hand.pull(1);
    frame(hand);
    hand.pull(0);
    frame(hand);
    expect(chosen).toEqual([]);

    hand.pull(1);
    frame(hand);
    frame();
    expect(chosen).toEqual([]);
  });
});

describe('one press has one job', () => {
  it('keeps a pinch on a card from the globe and the sky until the fingers are apart', () => {
    const { rays, list, frame } = scene();
    const hand = source({ hand: true });
    list.point(hand, 1);
    frame(hand);
    // Before it closes: the hand reads as holding the globe a moment before the press is there.
    expect(isOnPanel(rays, hand.input)).toBe(true);

    hand.pull(1);
    frame(hand);
    list.point(hand, null);
    frame(hand);
    expect(isOnPanel(rays, hand.input)).toBe(true);
    expect(pressIsOnTarget(rays, hand.input)).toBe(true);

    hand.pull(0.4);
    frame(hand);
    frame(hand);
    expect(pressIsTaken(rays, hand.input)).toBe(true);
    hand.pull(0);
    frame(hand);
    expect(pressIsTaken(rays, hand.input)).toBe(false);
    expect(isOnPanel(rays, hand.input)).toBe(false);
  });

  it('turns the globe with a pinch that moves, and visits a pin with one that does not', () => {
    const { rays, pins, chosen, frame } = scene();
    const hand = source({ hand: true });
    pins.point(hand, 'tokyo');
    frame(hand);
    // A pin stands on the globe, so the hand takes hold of the globe too.
    expect(isOnPanel(rays, hand.input)).toBe(false);
    hand.pull(1);
    frame(hand);
    expect(isOnPanel(rays, hand.input)).toBe(false);
    hand.at.set(0.05, 0, 0);
    frame(hand);
    hand.pull(0);
    frame(hand);
    expect(chosen).toEqual([]);

    hand.pull(1);
    frame(hand);
    hand.at.x += 0.01;
    hand.pull(0);
    frame(hand);
    expect(chosen).toEqual(['tokyo']);
    // The flight that this starts would stop at once if the same pinch still counted.
    expect(pressIsTaken(rays, hand.input)).toBe(true);
  });

  it('lets a controller move while its trigger picks a pin, because its grip holds the globe', () => {
    const { pins, chosen, frame } = scene();
    const hand = source();
    pins.point(hand, 'tokyo');
    frame(hand);
    hand.pull(1);
    frame(hand);
    hand.at.set(0.2, 0, 0);
    frame(hand);
    hand.pull(0);
    frame(hand);
    expect(chosen).toEqual(['tokyo']);
  });

  it('does not take a frame without tracking for a movement', () => {
    const { pins, chosen, frame } = scene();
    const hand = source({ hand: true });
    hand.at.set(0.3, 1, -0.4);
    pins.point(hand, 'tokyo');
    frame(hand);
    hand.pull(1);
    frame(hand);
    hand.tracked = false;
    const at = hand.at.clone();
    hand.at.set(0, 0, 0);
    frame(hand);
    hand.tracked = true;
    hand.at.copy(at);
    hand.pull(0);
    frame(hand);
    expect(chosen).toEqual(['tokyo']);
  });
});

// On Vision Pro a pinch is a source of its own, there for as long as the fingers are closed. So is a
// finger on the screen of a phone.
describe('looking and pinching', () => {
  const look = () => source({ mode: 'transient-pointer', buttons: 1 });

  it('chooses what the eyes were on when the fingers closed, though the hand shakes', () => {
    const { list, chosen, frame } = scene();
    const pinch = look();
    pinch.pull(1);
    list.point(pinch, 5);
    frame(pinch);
    list.point(pinch, 6);
    pinch.at.set(0.01, 0, 0);
    frame(pinch);
    expect(list.armed).toBe(5);
    frame();
    expect(chosen).toEqual([5]);
  });

  it('chooses no pin when the hand has turned the globe', () => {
    const { pins, chosen, frame } = scene();
    const pinch = look();
    pins.point(pinch, 'tokyo');
    frame(pinch);
    pinch.at.set(0.1, 0, 0);
    frame(pinch);
    frame();
    expect(chosen).toEqual([]);
  });

  it('chooses with a tap on a phone, which has no buttons to read', () => {
    const { pins, chosen, frame } = scene();
    const tap = source({ mode: 'screen', buttons: 0 });
    pins.point(tap, 'tokyo');
    frame(tap);
    expect(chosen).toEqual([]);
    frame();
    expect(chosen).toEqual(['tokyo']);
  });
});

describe('what else can press', () => {
  it('hears nothing while the system has its menu open', () => {
    const session = (visibilityState?: string) => ({ visibilityState }) as unknown as XRSession;
    expect(hearsInput(session('visible'))).toBe(true);
    expect(hearsInput(session('visible-blurred'))).toBe(false);
    expect(hearsInput(session('hidden'))).toBe(false);
    // Older browsers do not say.
    expect(hearsInput(session())).toBe(true);
  });

  // The XR library sends a click for every press under 300 ms, and the loop has chosen by then.
  it('leaves clicks to the mouse and to what the loop cannot read', () => {
    const click = (kind?: Kind) => ({ pointerState: kind && { inputSource: source(kind).input } });
    expect(isOutsideLoop({})).toBe(true);
    expect(isOutsideLoop(click())).toBe(true);
    expect(isOutsideLoop(click({}))).toBe(false);
    expect(isOutsideLoop(click({ hand: true }))).toBe(false);
    expect(isOutsideLoop(click({ mode: 'transient-pointer', buttons: 0 }))).toBe(false);
    // A phone in a cardboard viewer.
    expect(isOutsideLoop(click({ mode: 'gaze', buttons: 0 }))).toBe(true);
  });
});

describe('a ray on a panel', () => {
  const panel = () => {
    const place = new Group();
    const face = new Mesh(new PlaneGeometry(0.4, 0.2));
    place.position.set(1, 1, -2);
    place.rotation.y = Math.PI / 2;
    place.add(face);
    return { place, face };
  };
  /** Straight at the panel, from in front of it, this far right of its middle and above it. */
  const ray = (right: number, up: number) => new Ray(new Vector3(3, 1 + up, -2 - right), new Vector3(-1, 0, 0));

  it('is measured from the top left, as the rows are', () => {
    const { face } = panel();
    const at = rayOnPanel(ray(-0.1, 0.05), face, 0.4, 0.2)!;
    expect(at.x).toBeCloseTo(0.25);
    expect(at.y).toBeCloseTo(0.25);
    expect(rayOnPanel(ray(0.21, 0), face, 0.4, 0.2)).toBeNull();
    expect(rayOnPanel(ray(0, -0.11), face, 0.4, 0.2)).toBeNull();
    const away = ray(0, 0);
    away.direction.negate();
    expect(rayOnPanel(away, face, 0.4, 0.2)).toBeNull();
  });

  it('misses one that is not drawn', () => {
    const { place, face } = panel();
    place.visible = false;
    expect(rayOnPanel(ray(0, 0), face, 0.4, 0.2)).toBeNull();
    expect(rayOnPanel(ray(0, 0), null, 0.4, 0.2)).toBeNull();
  });
});
