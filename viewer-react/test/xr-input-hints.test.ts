/** The words for whatever someone points with (inputHints.ts). */
import { describe, expect, it } from 'vitest';
import { helpLines, inputKind, statusHints, type InputKind } from '../src/renderers/xr/inputHints.js';

const source = (targetRayMode: XRTargetRayMode, hand?: XRHand) => ({ targetRayMode, hand });
const OPTIONS = { play: true, route: false, listHand: 'left' } as const;
const words = (kind: InputKind | null) => [...statusHints(kind, OPTIONS), ...helpLines(kind, OPTIONS)].join('\n');

describe('what someone points with', () => {
  it('tells controllers, hands, a look and a touch apart', () => {
    expect(inputKind([source('tracked-pointer')])).toBe('controllers');
    expect(inputKind([source('tracked-pointer', new Map() as unknown as XRHand)])).toBe('hands');
    expect(inputKind([source('transient-pointer')])).toBe('look');
    expect(inputKind([source('screen')])).toBe('touch');
    expect(inputKind([])).toBeNull();
  });

  it('names buttons only to someone who holds them', () => {
    expect(words('controllers')).toMatch(/Trigger/);
    for (const kind of ['hands', 'look', 'touch'] as const) expect(words(kind), kind).not.toMatch(/trigger|grip|stick|A \/ X/i);
  });

  it('says nothing in the scene until it knows', () => {
    expect(statusHints(null, OPTIONS)).toEqual([]);
  });

  it('follows the hand that carries the list, and leaves out a journey that is not there', () => {
    expect(statusHints('hands', { ...OPTIONS, listHand: 'right' }).join()).toMatch(/right hand/);
    expect(statusHints('controllers', { ...OPTIONS, play: false }).join()).not.toMatch(/Play/);
  });
});
