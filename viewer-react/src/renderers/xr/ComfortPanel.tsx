/**
 * The comfort settings, inside the session.
 *
 * There is no DOM in an immersive session, so a settings screen in the page is
 * not a settings screen at all — by the time someone needs these controls they
 * are wearing the headset and feeling ill, and "take it off, find the browser
 * tab, come back" is not a recovery path. So the panel is scene geometry: a
 * card in player space, next to the credits panel, clickable with a controller
 * ray in a session and with the mouse in a flat window.
 *
 * Every toggle defaults on (see `DEFAULT_COMFORT`) and every change is written
 * to `localStorage` immediately, because the person who switches one off is
 * making a considered choice and should not have to make it again, while the
 * person who never opens this panel gets the careful defaults for ever.
 */
import { useEffect, useState } from 'react';
import { CanvasTexture, LinearFilter, SRGBColorSpace } from 'three';
import type { ComfortSettings } from './comfort.js';
import { CARD_M_PER_PX, labelFontReady, type LabelCard } from './labelCard.js';
import { RowCard } from './RowCard.js';
import { FacingViewer } from './SceneFurniture.js';
import type { WorldHandle } from './useGlobeLocomotion.js';

interface Row {
  key: keyof ComfortSettings;
  label: string;
  hint: string;
}

const ROWS: Row[] = [
  { key: 'tunnel', label: 'Comfort tunnel', hint: 'Narrows the view while you move' },
  { key: 'steadyStars', label: 'Steady stars', hint: 'The sky stays still as the globe turns' },
  { key: 'snapTurn', label: 'Snap turn', hint: 'The stick turns the view in steps' },
  { key: 'levelHorizon', label: 'Level horizon', hint: 'Your wrists cannot tilt the globe' },
  { key: 'rightHanded', label: 'Point with the right hand', hint: 'Off: point with the left one' },
];

// The layout, in canvas pixels: a row for each setting, and one to close the card.
const WIDTH = 480;
const PAD = 16;
const HEADER = 38;
const ROW_H = 56;
const HEIGHT = PAD * 2 + HEADER + (ROWS.length + 1) * ROW_H;
const rowTop = (i: number) => PAD + HEADER + i * ROW_H;

const SCALE = 2;
const FONT = "'Manrope', system-ui, -apple-system, sans-serif";
const INK = '#e8f2f4';
const MUTED = '#a3babf';
const ON = '#e8f2f4';
const OFF = 'rgba(232, 242, 244, 0.22)';
const BACKING = 'rgba(15, 22, 33, 0.95)';

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawPanel(settings: ComfortSettings): LabelCard {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH * SCALE;
  canvas.height = HEIGHT * SCALE;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(SCALE, SCALE);
  ctx.textBaseline = 'alphabetic';

  ctx.fillStyle = BACKING;
  roundRect(ctx, 0, 0, WIDTH, HEIGHT, 14);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 236, 202, 0.24)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = INK;
  ctx.font = `600 24px ${FONT}`;
  ctx.fillText('Comfort', PAD, PAD + 22);

  ROWS.forEach((row, i) => {
    const top = rowTop(i);
    const on = settings[row.key];

    ctx.fillStyle = INK;
    ctx.font = `600 22px ${FONT}`;
    ctx.fillText(row.label, PAD, top + 24);
    ctx.fillStyle = MUTED;
    ctx.font = `500 18px ${FONT}`;
    ctx.fillText(row.hint, PAD, top + 47);

    // Toggle: a pill with the knob to the right when on. Colour alone would be
    // a poor signal here — it has to read at a glance, in a headset, from a
    // metre away, to someone who is already uncomfortable.
    const pillW = 48;
    const pillH = 26;
    const x = WIDTH - PAD - pillW;
    const y = top + (ROW_H - pillH) / 2;
    ctx.fillStyle = on ? ON : OFF;
    roundRect(ctx, x, y, pillW, pillH, pillH / 2);
    ctx.fill();
    ctx.fillStyle = on ? '#101721' : '#e8f2f4';
    ctx.beginPath();
    ctx.arc(on ? x + pillW - pillH / 2 : x + pillH / 2, y + pillH / 2, pillH / 2 - 3.5, 0, Math.PI * 2);
    ctx.fill();
  });

  ctx.fillStyle = INK;
  ctx.font = `600 22px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.fillText('Done', WIDTH / 2, rowTop(ROWS.length) + ROW_H / 2 + 8);

  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.minFilter = LinearFilter;
  texture.anisotropy = 4;
  const rows = Array.from({ length: ROWS.length + 1 }, (_, i) => ({ top: rowTop(i) / HEIGHT, bottom: rowTop(i + 1) / HEIGHT }));
  return { texture, aspect: WIDTH / HEIGHT, height: HEIGHT, rows };
}

export interface ComfortPanelProps {
  world: WorldHandle;
  settings: ComfortSettings;
  onToggle: (key: keyof ComfortSettings) => void;
  onClose: () => void;
  /** Where it sits in player space. */
  position: [number, number, number];
}

export function ComfortPanel({ world, settings, onToggle, onClose, position }: ComfortPanelProps) {
  const [card, setCard] = useState<LabelCard | null>(null);

  useEffect(() => {
    let live = true;
    // Manrope may not have reached the font set yet; a card drawn before it has
    // bakes the platform fallback in for good.
    void labelFontReady().then(() => { if (live) setCard(drawPanel(settings)); });
    return () => { live = false; };
  }, [settings]);
  useEffect(() => () => card?.texture.dispose(), [card]);

  if (!card) return null;
  return (
    <FacingViewer world={world} position={position}>
      <RowCard
        name="atlas-comfort"
        card={card}
        width={WIDTH * CARD_M_PER_PX}
        height={HEIGHT * CARD_M_PER_PX}
        rays={world.rays}
        order={30}
        renderOrder={26}
        canChoose={() => true}
        onChoose={(row) => {
          const setting = ROWS[row];
          if (setting) onToggle(setting.key);
          else onClose();
        }}
      />
    </FacingViewer>
  );
}
