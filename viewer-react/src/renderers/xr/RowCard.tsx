/**
 * A card whose rows can be chosen, with a ray in a headset and with the mouse in a window. The wrist
 * list, the comfort settings and the start-up card are all one of these, so that a press does the
 * same thing on each of them.
 */
import { forwardRef, useImperativeHandle, useRef } from 'react';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import type { Mesh, MeshBasicMaterial } from 'three';
import { rowAtPoint, type LabelCard } from './labelCard.js';
import { isOutsideLoop, isShown, rayOnPanel, useRayTarget, type RayHit, type RayInput, type RayTarget } from './rayInput.js';

/** The tint over the row that a ray or the mouse is on. */
const HIGHLIGHT_OPACITY = 0.22;

export interface RowCardProps {
  /** For scripts/xr-simulator.mjs, which aims a controller at a row of it. */
  name?: string;
  card: LabelCard;
  /** Size in player metres. */
  width: number;
  height: number;
  rays: RayInput | undefined;
  /** See `RayTarget`. */
  order: number;
  renderOrder: number;
  canChoose: (row: number) => boolean;
  onChoose: (row: number) => void;
  /** Sources that cannot point here, such as the hand that carries the card. */
  ignores?: (source: XRInputSource) => boolean;
  /** Whether the mouse has been turning the globe: letting go over a row is then not a choice. */
  dragged?: () => boolean;
  /** How far the card has faded in, 0 to 1. Read every frame. */
  lit?: { readonly current: number };
}

export const RowCard = forwardRef<RayTarget, RowCardProps>(function RowCard(
  { name, card, width, height, rays, order, renderOrder, canChoose, onChoose, ignores, dragged, lit }, ref,
) {
  const panel = useRef<Mesh>(null);
  const highlight = useRef<Mesh>(null);
  /** The row under the mouse, or -1. */
  const mouse = useRef(-1);

  const isChoice = (row: RayHit | null): row is number => typeof row === 'number' && row >= 0 && canChoose(row);
  const target = useRayTarget(rays, {
    order,
    solid: true,
    aim: (ray, source) => {
      const at = ignores?.(source) ? null : rayOnPanel(ray, panel.current, width, height);
      // Between the rows is still on the card: a press there is not for what is behind it.
      return at && rowAtPoint(card.rows, at.x, at.y);
    },
    select: (row) => { if (isChoice(row)) onChoose(row); },
  });
  useImperativeHandle(ref, () => target, [target]);

  useFrame(() => {
    const face = panel.current;
    const bar = highlight.current;
    if (!face || !bar) return;
    const opacity = lit?.current ?? 1;
    (face.material as MeshBasicMaterial).opacity = opacity;
    (bar.material as MeshBasicMaterial).opacity = HIGHLIGHT_OPACITY * opacity;
    // The XR library stops a ray at a hidden card unless it is told not to.
    face.pointerEvents = isShown(face) ? 'auto' : 'none';

    const row = target.armed === null ? target.hovered ?? mouse.current
      : target.armed === target.hovered ? target.armed : null;
    const bounds = isChoice(row) ? card.rows?.[row] : undefined;
    bar.visible = !!bounds;
    if (!bounds) return;
    bar.scale.set(width * 0.97, (bounds.bottom - bounds.top) * height, 1);
    bar.position.set(0, (0.5 - (bounds.top + bounds.bottom) / 2) * height, 0.001);
  });

  const rowUnder = (event: ThreeEvent<PointerEvent | MouseEvent>) =>
    event.uv && panel.current && isShown(panel.current) && isOutsideLoop(event)
      ? rowAtPoint(card.rows, event.uv.x, 1 - event.uv.y) : -1;

  return (
    <>
      {/* Depth testing off, like every other card here: it must never be buried by the planet it is
          used to navigate. */}
      <mesh
        ref={panel}
        name={name}
        userData={{ rows: card.rows }}
        renderOrder={renderOrder}
        frustumCulled={false}
        onPointerMove={(event) => { mouse.current = rowUnder(event); }}
        onPointerOut={() => { mouse.current = -1; }}
        onClick={(event) => {
          const row = rowUnder(event);
          if (!isChoice(row) || dragged?.()) return;
          event.stopPropagation();
          onChoose(row);
        }}
      >
        <planeGeometry args={[width, height]} />
        <meshBasicMaterial map={card.texture} transparent depthTest={false} depthWrite={false} toneMapped={false} />
      </mesh>
      <mesh ref={highlight} renderOrder={renderOrder + 1} frustumCulled={false} visible={false}>
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial color="#c5e8dc" transparent depthTest={false} depthWrite={false} toneMapped={false} />
      </mesh>
    </>
  );
});
