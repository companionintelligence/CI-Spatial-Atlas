/**
 * The off-hand menu: every memory, reachable.
 *
 * Before this, the immersive path drew 290 pins and could label six of them,
 * and the only way to reach a seventh was to grab the planet and go looking.
 * `flyTo` had existed in the locomotion module the whole time with no caller.
 *
 * The shape is the one VR has settled on for "a list you consult without
 * leaving what you are doing": a panel riding the non-dominant hand, pointed at
 * with the other. It borrows nothing from the desktop shell's palette except
 * the idea — there is no DOM inside a session, so the rows are drawn on a
 * canvas through `labelCard.ts`, the same way every other readable surface in
 * this scene is.
 *
 * Three things it deliberately does not do:
 *
 *  - **No continuous locomotion.** Selecting a memory is one eased flight to a
 *    fixed framing and then stillness. Wander ships no continuous translation
 *    at all and holds Meta's "Comfortable" rating for it; a globe you already
 *    hold in your hands has even less excuse for sliding a viewer around.
 *  - **No keyboard.** Voice when the browser has it (`voiceSearch.ts`), and a
 *    complete keyboard-free path — sort, category, initial, pager — when it
 *    does not, which includes the emulator this is tested in.
 *  - **No state of its own worth testing.** What the rows say and what they do
 *    is `memoryIndex.ts`, pure and unit-tested; this file is the panel and the
 *    wrist, and `RowCard.tsx` is the ray.
 *
 * How big it is, how far off the hand it hangs and when it is up at all are in
 * `wristPanel.ts` — the arithmetic that decides whether this is a thing you
 * hold or a wall you stand behind, with the measurements that settled it.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { cue } from '../../story/sound.js';
import { Group, Matrix4, Quaternion, Vector3 } from 'three';
import type { AtlasMemory } from '../../model/atlasModel.js';
import { drawInfoCard, labelFontReady, type LabelCard } from './labelCard.js';
import {
  applyAction,
  buildMenu,
  initialMenuState,
  viewAnchor,
  type MenuAction,
  type MenuControls,
  type MenuRow,
  type MenuState,
  type MenuTime,
} from './memoryIndex.js';
import { carriesCard, park } from './headFrame.js';
import { hearsInput, type RayTarget } from './rayInput.js';
import { RowCard } from './RowCard.js';
import type { WorldHandle } from './useGlobeLocomotion.js';
import { dictate, voiceSearchAvailable, type Dictation } from './voiceSearch.js';
import {
  fadeTowards,
  glanceVisible,
  panelHeight,
  panelLift,
  PANEL_PX,
  PANEL_WIDTH,
} from './wristPanel.js';

/**
 * Where it hangs when no hand can carry it: with one controller, which has to do the pointing, and
 * when Atlas is used by looking and pinching. Left of the globe and low, from where the person was
 * at the last recentre.
 */
const PARKED = new Vector3(-0.68, -0.34, -0.87);

const RAD2DEG = 180 / Math.PI;

const other = (hand: XRHandedness): XRHandedness => (hand === 'left' ? 'right' : 'left');

const _p = new Vector3();
const _q = new Quaternion();
const _offset = new Vector3();
const _x = new Vector3();
const _y = new Vector3();
const _z = new Vector3();
const _up = new Vector3();
const _basis = new Matrix4();
const _gaze = new Vector3();
const _toHand = new Vector3();

export interface WristMenuProps {
  world: WorldHandle;
  memories: AtlasMemory[];
  /** Selecting a row calls this; the scene decides how to fly there. */
  onTravel: (memory: AtlasMemory) => void;
  /** The rows that are about the scene, and not about this list. */
  onControl: (action: MenuAction) => void;
  /** Which hand points. The panel rides the other one. */
  dominant?: XRHandedness;
  time?: MenuTime;
  helpOpen?: boolean;
  controls?: MenuControls;
  /** Whether to offer search by voice, where the browser has it. */
  voice?: boolean;
  /** Another card hangs where this one is parked. */
  covered?: boolean;
}

export function WristMenu({
  world, memories, onTravel, onControl, dominant = 'right', time, helpOpen = false, controls, voice = true, covered = false,
}: WristMenuProps) {
  const root = useRef<Group>(null);
  const rows = useRef<RayTarget>(null);
  /** Where the off hand's grip was this frame, for the dev handle to report. */
  const grip = useRef(new Vector3());
  /** The panel is on that hand, which then cannot point at it. */
  const riding = useRef(false);
  /** Degrees between the gaze and the hand, and whether that is enough to show it. */
  const glance = useRef(0);
  const shown = useRef(false);
  /** 0–1 fade, so the panel arrives and leaves rather than blinking. */
  const lit = useRef(0);
  const dictation = useRef<Dictation | null>(null);
  const [up, setUp] = useState(false);
  /** The card, with the rows that are on it. */
  const [drawn, setDrawn] = useState<{ card: LabelCard; rows: MenuRow[] } | null>(null);
  const [state, setState] = useState<MenuState>(() => initialMenuState());

  useEffect(() => {
    setState((s) => ({ ...s, voiceAvailable: voice && voiceSearchAvailable() }));
    return () => dictation.current?.cancel();
  }, [voice]);

  const view = useMemo(() => {
    const result = buildMenu(memories, state, time, helpOpen, controls);
    // The places and page controls are the primary actions. Keep filters
    // together below the list, with static time information last.
    const rank = ({ action }: typeof result.rows[number]) =>
      action.kind === 'select' ? 0 : action.kind === 'page' ? 1 : action.kind === 'none' ? 3 : 2;
    result.rows.sort((a, b) => rank(a) - rank(b));
    return result;
  }, [memories, state, time, helpOpen, controls]);

  const listen = useCallback(() => {
    if (dictation.current) {
      dictation.current.cancel();
      dictation.current = null;
      setState((s) => ({ ...s, listening: false }));
      return;
    }
    const session = dictate((text) => {
      dictation.current = null;
      setState((s) => (text ? { ...s, text, page: 0, listening: false } : { ...s, listening: false }));
    });
    dictation.current = session;
    if (session) setState((s) => ({ ...s, listening: true }));
  }, []);

  const dispatch = useCallback(
    (action: MenuAction) => {
      switch (action.kind) {
        case 'select':
          onTravel(action.memory);
          return;
        case 'voice':
          listen();
          return;
        case 'none':
          return;
        case 'order': case 'category': case 'initial': case 'clear': case 'page':
          break;
        default:
          cue('select');
          onControl(action);
          return;
      }
      cue('select');
      setState((s) => {
        const next = applyAction(s, action);
        // "Nearest" has to mean nearest to what you are looking at *now*, so the
        // origin is sampled at the moment the viewer asks for it rather than
        // tracked live — a list that reorders itself under the pointer as the
        // globe drifts is unusable.
        return next.order === 'nearby' && s.order !== 'nearby'
          ? { ...next, origin: viewAnchor(world.transform, world.head) }
          : next;
      });
    },
    [listen, onTravel, onControl, world],
  );

  useEffect(() => {
    // The time on it changes many times a second while a journey plays. Draw it only to be read.
    if (!up) return;
    let live = true;
    void labelFontReady().then(() => {
      if (!live) return;
      const card = drawInfoCard(
        view.heading,
        view.rows.map((r) => r.label),
        PANEL_PX,
        PANEL_PX,
        view.rows.map(row => row.action.kind),
      );
      setDrawn({ card, rows: view.rows });
    });
    return () => { live = false; };
  }, [view, up]);
  useEffect(() => () => drawn?.card.texture.dispose(), [drawn]);

  // A dev handle on the live menu, for the same reason `GlobeScene` exposes one:
  // driving a controller ray onto a specific row from a test is a lot of
  // arithmetic to prove something the pure tests already cover, and this makes
  // "select row 7, assert the world moved" a two-line check in a real session.
  useEffect(() => {
    const env = (import.meta as unknown as { env: Record<string, unknown> }).env;
    if (!env.DEV) return;
    const w = window as unknown as { __atlasWristMenu?: unknown };
    w.__atlasWristMenu = {
      heading: view.heading,
      rows: view.rows.map((r) => `${r.action.kind}: ${r.label}`),
      total: view.total,
      pages: view.pages,
      select: (i: number) => {
        const row = view.rows[i];
        if (row) dispatch(row.action);
      },
      /** Which row the controller ray is on right now. */
      hovered: () => rows.current?.hovered ?? -1,
      /** Where the panel is this frame, so a test can aim a real ray at a row. */
      pose: () =>
        root.current && drawn
          ? {
              position: root.current.position.toArray(),
              quaternion: root.current.quaternion.toArray(),
              width: PANEL_WIDTH * root.current.scale.x,
              height: panelHeight(drawn.card.aspect) * root.current.scale.y,
              rows: drawn.card.rows,
            }
          : null,
      /** The hand it rides, so a check can measure the panel against the wrist. */
      grip: () => grip.current.toArray(),
      /** Why the panel is or is not up right now. */
      glance: () => ({ angleDeg: glance.current, shown: shown.current, opacity: lit.current }),
    };
    return () => {
      delete w.__atlasWristMenu;
    };
  }, [view, dispatch, drawn]);

  // Ahead of the card itself, which reads the fade.
  useFrame((frameState, delta, frame) => {
    const group = root.current;
    if (!group) return;

    const xr = frameState.gl.xr;
    const session = xr.getSession?.();
    const space = xr.getReferenceSpace?.();
    if (!session || !frame || !space) {
      group.visible = shown.current = false;
      lit.current = 0;
      return;
    }
    // No hand has a place under a system menu, and the list would jump to where it is parked.
    if (!hearsInput(session)) return;

    // --- where the panel is ------------------------------------------------
    riding.current = carriesCard(session, frame, space, other(dominant), _p, _q);
    if (riding.current) {
      // Straight up from the hand, in world space, by its own half-height and a
      // finger's width — enough that the bottom edge clears the fingers and no
      // more. Deliberately *not* up the grip's own axis, which is what the flat
      // 0.2 m this replaces did: a naturally held controller tilts forward, so
      // its +Y runs up and back, and the lift swung the panel towards the face
      // instead of raising it. Measured, from a hand 0.46 m away it left the
      // panel 0.31 m from the eye. Up is up.
      group.position.copy(_p).add(_offset.set(0, panelLift(drawn ? panelHeight(drawn.card.aspect) : 0), 0));
      group.scale.setScalar(1);
      grip.current.copy(_p);
      _up.set(0, 1, 0).applyQuaternion(_q); // roll with the wrist
    } else {
      park(group, PARKED, world.seat, world.head);
      _up.set(0, 1, 0);
    }

    // Turn to the head. A wrist panel that keeps a fixed angle to the forearm
    // is only readable at one wrist rotation; turning it means a glance is
    // enough, which is the whole point of putting it on a hand.
    _z.copy(world.head).sub(group.position);
    if (_z.lengthSq() < 1e-8) _z.set(0, 0, 1);
    _z.normalize();
    _x.copy(_up).cross(_z);
    if (_x.lengthSq() < 1e-8) _x.copy(_up.set(0, 1, 0)).cross(_z);
    _x.normalize();
    _y.copy(_z).cross(_x);
    group.quaternion.setFromRotationMatrix(_basis.makeBasis(_x, _y, _z));

    // --- is it being looked at ---------------------------------------------
    // A wrist UI is up when the wrist is, and out of the way when it is not.
    if (riding.current) {
      const view = frame.getViewerPose(space);
      if (view) _gaze.set(0, 0, -1).applyQuaternion(_q.copy(view.transform.orientation));
      else frameState.camera.getWorldDirection(_gaze);
      _toHand.copy(grip.current).sub(world.head);
      const reach = _toHand.length();
      glance.current =
        reach > 1e-6
          ? Math.acos(Math.min(1, Math.max(-1, _toHand.divideScalar(reach).dot(_gaze)))) * RAD2DEG
          : 0;
      // A press that started on a row holds it up until the release. A panel
      // that fades out from under a held trigger would take the choice with it.
      shown.current = rows.current?.armed != null || glanceVisible(shown.current, glance.current);
    } else {
      shown.current = !covered;
      glance.current = 0;
    }
    if (shown.current !== up) setUp(shown.current);
    lit.current = fadeTowards(lit.current, shown.current && drawn ? 1 : 0, delta);
    group.visible = lit.current > 0.01;
  }, -95);

  return (
    <group ref={root} visible={false}>
      {drawn && (
        <RowCard
          ref={rows}
          card={drawn.card}
          width={PANEL_WIDTH}
          height={panelHeight(drawn.card.aspect)}
          rays={world.rays}
          order={40}
          renderOrder={30}
          canChoose={(row) => (drawn.rows[row]?.action.kind ?? 'none') !== 'none'}
          onChoose={(row) => dispatch(drawn.rows[row]!.action)}
          ignores={(source) => !shown.current || (riding.current && source.handedness === other(dominant))}
          dragged={() => world.dragged > 6}
          lit={lit}
        />
      )}
    </group>
  );
}
