/** What someone points with in a session, and the words for it. */
import { useEffect, useState } from 'react';

/** Controllers, bare hands, a look with a pinch, or a finger on a phone's screen. */
export type InputKind = 'controllers' | 'hands' | 'look' | 'touch';

export function inputKind(sources: Iterable<Pick<XRInputSource, 'targetRayMode' | 'hand'>>): InputKind | null {
  for (const { targetRayMode, hand } of sources) {
    if (targetRayMode === 'tracked-pointer') return hand ? 'hands' : 'controllers';
    if (targetRayMode === 'transient-pointer') return 'look';
    if (targetRayMode === 'screen') return 'touch';
  }
  return null;
}

/** The last one used: a look and a touch come and go with every pinch and tap. Null until the first. */
export function useInputKind(session: XRSession | undefined): InputKind | null {
  const [kind, setKind] = useState<InputKind | null>(null);
  useEffect(() => {
    if (!session) return;
    const read = () => setKind((last) => inputKind(session.inputSources) ?? last);
    read();
    session.addEventListener('inputsourceschange', read);
    return () => session.removeEventListener('inputsourceschange', read);
  }, [session]);
  return kind;
}

export interface HintOptions {
  /** There is a journey to play. */
  play: boolean;
  /** B and Y show the route, for want of stops to step between. */
  route: boolean;
  /** The hand that carries the list. */
  listHand: 'left' | 'right';
}

const PLAY = 'Left stick · Play / pause';
const step = (route: boolean) => (route ? 'B / Y   View route' : 'Y   Previous  ·  B   Next');

/** The few lines that are always in view. */
export function statusHints(kind: InputKind | null, { play, route, listHand }: HintOptions): string[] {
  const list = `Look at ${listHand} hand · List`;
  switch (kind) {
    case 'controllers': return [...(play ? [PLAY] : []), step(route), 'A / X   Recenter', list];
    case 'hands': return ['Pinch and move to turn Earth', list];
    case 'look': return ['Pinch and move to turn Earth', 'Look at a pin and pinch to visit'];
    case 'touch': return ['Tap a pin to visit'];
    default: return [];
  }
}

export function helpLines(kind: InputKind | null, { play, route, listHand }: HintOptions): string[] {
  switch (kind) {
    case 'hands': return [
      'Pinch and move your hand to turn Earth',
      'Pinch with both hands to zoom',
      'Point at a pin or a row and pinch to visit',
      `Look at your ${listHand} hand for the list`,
      'Everything else is in the list',
    ];
    case 'look': return [
      'Pinch and move your hand to turn Earth',
      'Pinch with both hands to zoom',
      'Look at a pin or a row and pinch to visit',
      'Everything else is in the list on your left',
    ];
    case 'touch': return [
      'Tap a pin to visit',
      'Walk around Earth to see its other side',
      'Everything else is in the list on your left',
    ];
    default: return [
      'Grip to turn or drag Earth',
      'Both grips or stick up/down to zoom',
      'Trigger a pin or wrist row to visit',
      'A / X   Recenter at this moment',
      step(route),
      ...(play ? [PLAY, 'Right stick click   Comfort settings'] : ['Stick click   Comfort settings']),
      'Trigger in the sky to move through days',
      'Two hands in the sky to move through years',
    ];
  }
}
