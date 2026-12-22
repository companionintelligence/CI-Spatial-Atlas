/** Where the cards hang that are not on the planet: on a hand, or around the person (headFrame.ts). */
import { Euler, Object3D, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { carriesCard, facing, follow, park, UP, type Follower } from '../src/renderers/xr/headFrame.js';
import { READING_DISTANCE } from '../src/renderers/xr/wristPanel.js';

const DEG = Math.PI / 180;
const turned = (yaw: number, pitch = 0, roll = 0) => new Quaternion().setFromEuler(new Euler(pitch * DEG, yaw * DEG, roll * DEG, 'YXZ'));

describe('facing', () => {
  it('is the turn around the vertical, however far the head is tilted', () => {
    expect(facing(turned(0))).toBeCloseTo(0);
    expect(facing(turned(70, -60, 20))).toBeCloseTo(70 * DEG);
    expect(facing(turned(-150, 40))).toBeCloseTo(-150 * DEG);
  });

  it('keeps the last turn for someone who looks straight down', () => {
    expect(facing(turned(35, -90), 1.2)).toBe(1.2);
  });
});

describe('park', () => {
  it('hangs a card around the seat, and as large to the eye as on a hand', () => {
    const seat = { position: new Vector3(2, 0, 1), quaternion: new Quaternion().setFromAxisAngle(UP, 90 * DEG) };
    const head = new Vector3(2, 1.2, 1);
    const card = new Object3D();
    // Ahead of the seat, which faces -X.
    park(card, new Vector3(0, 1.2, -0.9), seat, head);
    expect(card.position.toArray().map((n) => +n.toFixed(6))).toEqual([1.1, 1.2, 1]);
    expect(card.scale.x).toBeCloseTo(0.9 / READING_DISTANCE);
  });
});

describe('carriesCard', () => {
  const position = new Vector3();
  const grip = {} as XRSpace;
  const frame = { getPose: (space: XRSpace) => (space === grip ? { transform: { position: { x: 1, y: 2, z: 3 }, orientation: { x: 0, y: 0, z: 0, w: 1 } } } : undefined) } as unknown as XRFrame;
  const input = (handedness: XRHandedness, more: object = {}) => ({ handedness, targetRayMode: 'tracked-pointer', gripSpace: grip, ...more });
  const session = (...inputSources: object[]) => ({ inputSources }) as unknown as XRSession;
  const carries = (one: XRSession) => carriesCard(one, frame, {} as XRReferenceSpace, 'left', position, new Quaternion());

  it('needs the other hand to point at the card', () => {
    expect(carries(session(input('left'), input('right')))).toBe(true);
    expect(position.toArray()).toEqual([1, 2, 3]);
    expect(carries(session(input('left')))).toBe(false);
    expect(carries(session(input('right')))).toBe(false);
    // A look and pinch comes from no hand in particular, and points at nothing in between.
    expect(carries(session(input('left'), { handedness: 'right', targetRayMode: 'transient-pointer' }))).toBe(false);
  });

  it('keeps the card on a bare hand while the other one is out of sight', () => {
    const hands = session(input('left', { hand: new Map() }), input('right', { hand: new Map() }));
    expect(carries(hands)).toBe(true);
    (hands.inputSources as unknown as object[]).pop();
    expect(carries(hands)).toBe(true);
    // In a session that has never seen two there may be only one.
    expect(carries(session(input('left', { hand: new Map() })))).toBe(false);
  });

  it('does not hang a card on a hand that is not tracked', () => {
    expect(carries(session(input('left', { gripSpace: {} }), input('right')))).toBe(false);
  });
});

describe('follow', () => {
  const settle = (follower: Follower, yaw: number, frames = 90) => {
    let at = 0;
    for (let i = 0; i < frames; i++) at = follow(follower, yaw * DEG, 1 / 90) / DEG;
    return at;
  };

  it('stays put for a glance and comes along for a turn', () => {
    const follower: Follower = { yaw: null, turning: false };
    expect(settle(follower, 10)).toBeCloseTo(10);
    expect(settle(follower, 30)).toBeCloseTo(10);
    expect(Math.abs(settle(follower, 60) - 60)).toBeLessThan(1);
  });

  it('takes the short way around behind the person', () => {
    const follower: Follower = { yaw: 170 * DEG, turning: false };
    const at = settle(follower, -140, 5);
    expect(at).toBeGreaterThan(170);
    expect(at).toBeLessThan(220);
  });
});
