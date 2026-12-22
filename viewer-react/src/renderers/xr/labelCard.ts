/**
 * Memory labels, drawn on a 2D canvas and used as a texture.
 *
 * The alternative — SDF text via troika — pulls its default typeface off a CDN
 * at runtime and gives no control over the card around the words. Drawing the
 * whole card here keeps the immersive labels on the same Manrope and the same
 * token palette as every other Atlas surface, needs no network, and puts the
 * title, the date and the place in one quad instead of four draw calls.
 */
import { CanvasTexture, LinearFilter, SRGBColorSpace } from 'three';

export interface LabelCard {
  texture: CanvasTexture;
  hasPhoto?: boolean;
  /** Card width / height, so the caller can size a quad by height alone. */
  aspect: number;
  /** Card height in the pixels it was laid out in. See `CARD_M_PER_PX`. */
  height: number;
  /**
   * Where each line of an info card sits, as a fraction of the card's height
   * measured from the top.
   *
   * A pointable list has to answer "which line is the ray on?", and the answer
   * has to come from the same numbers that drew the text — deriving it a second
   * time in the caller means a highlight that drifts off its row the moment the
   * type metrics here change.
   */
  rows?: readonly CardRow[];
}

export interface CardRow {
  top: number;
  bottom: number;
}

export interface LabelContent {
  title: string;
  when?: string;
  place?: string;
  caption?: string;
  accent?: string;
  photo?: ImageBitmap;
  /** Who took the photo, and its license. It takes the lines it needs: a credit cut short is none. */
  credit?: string;
}

/** Drawn at 2x so the card survives being leaned into. */
const SCALE = 2;
const PAD = 16;
const TITLE_SIZE = 26;
const META_SIZE = 19;
const LINE = 34;
const MAX_WIDTH = 420;
const FONT = "'Manrope', system-ui, -apple-system, sans-serif";

/**
 * What `drawInfoCard` lays a card out on, in px.
 *
 * Exported because a caller that has to size the card *in metres* — the wrist
 * panel, whose whole legibility budget is "how tall is a row from where it is
 * read" — otherwise has to re-derive these numbers and silently disagrees with
 * this file the moment the type changes. See `wristPanel.ts`.
 */
export const INFO_CARD_METRICS = { pad: PAD, heading: LINE, row: META_SIZE + 7 } as const;

/**
 * How large a card that hangs in the scene is, in player metres for each px it was laid out in.
 *
 * One number for all of them, so that no card's words are smaller than another's. The body text is
 * 19 px, which this makes one degree tall from 1.4 m, about as far away as any of them hangs.
 */
export const CARD_M_PER_PX = 0.0013;

/** How tall a `drawInfoCard` card with this many rows comes out, in px. */
export function infoCardHeight(rows: number): number {
  return INFO_CARD_METRICS.pad * 2 + INFO_CARD_METRICS.heading + rows * INFO_CARD_METRICS.row;
}

const INK = '#e8f2f4';
const MUTED = '#a3babf';
const BACKING = 'rgba(4, 22, 32, 0.96)';

function wrap(ctx: CanvasRenderingContext2D, text: string, max: number, maxLines: number, gap = /\s+/): string[] {
  const words = text.trim().split(gap);
  const lines: string[] = [];
  let index = 0;
  while (index < words.length && lines.length < maxLines) {
    let line = words[index++]!;
    while (index < words.length && ctx.measureText(line + ' ' + words[index]).width <= max) {
      line += ' ' + words[index++];
    }
    if ((index < words.length && lines.length + 1 === maxLines) || ctx.measureText(line).width > max) {
      // Avoid horizontally squeezing long names or filenames until unreadable.
      const chars = Array.from(line.slice(0, 100));
      while (chars.length && ctx.measureText(chars.join('') + '…').width > max) chars.pop();
      line = chars.join('') + '…';
    }
    lines.push(line);
  }
  return lines;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * Render one memory card. The caller owns the returned texture and must
 * `dispose()` it — these are per-memory and a globe full of them would
 * otherwise leak a canvas each.
 */
export function drawLabelCard({ title, when, place, caption, accent = '#c5e8dc', photo, credit }: LabelContent): LabelCard {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;

  // Measure first, at 1x, then size the canvas and redraw at SCALE.
  ctx.font = `600 ${TITLE_SIZE}px ${FONT}`;
  const titleLines = wrap(ctx, title || 'Untitled memory', MAX_WIDTH, 2);
  let width = Math.max(...titleLines.map((l) => ctx.measureText(l).width));
  ctx.font = `500 ${META_SIZE}px ${FONT}`;
  // The wider a card, the smaller its words, so a credit wraps. Its longest word still has to fit.
  for (const line of [when, place, ...credit?.split(' ') ?? []]) if (line) width = Math.max(width, ctx.measureText(line).width);
  width = Math.min(Math.max(width, 140), MAX_WIDTH) + PAD * 2 + 10;

  const metaLines = (when ? 1 : 0) + (place ? 1 : 0);
  if (photo || caption) width = Math.max(380, width);
  const captionLines = caption ? wrap(ctx, caption, width - PAD * 2 - 10, 2) : [];
  const creditLines = credit ? wrap(ctx, credit, width - PAD * 2 - 10, Infinity, / /) : [];
  const photoHeight = photo ? Math.round(width * 0.56) : 0;
  const height = photoHeight + PAD * 2 + titleLines.length * LINE + (metaLines + captionLines.length + creditLines.length) * (META_SIZE + 8);

  canvas.width = Math.ceil(width * SCALE);
  canvas.height = Math.ceil(height * SCALE);
  ctx.scale(SCALE, SCALE);
  ctx.textBaseline = 'alphabetic';

  ctx.fillStyle = BACKING;
  roundRect(ctx, 0, 0, width, height, 12);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 236, 202, 0.28)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  if (photo) {
    const w = width - 16;
    const h = photoHeight - 8;
    // Keep portrait photos and panoramas intact instead of slicing through
    // faces or cutting off the edges of a landscape.
    const scale = Math.min(w / photo.width, h / photo.height);
    ctx.save();
    roundRect(ctx, 8, 8, w, h, 7);
    ctx.clip();
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(photo, 8 + (w - photo.width * scale) / 2, 8 + (h - photo.height * scale) / 2,
      photo.width * scale, photo.height * scale);
    ctx.restore();
  } else {
    ctx.fillStyle = accent;
    roundRect(ctx, 0, 8, 5, height - 16, 2.5);
    ctx.fill();
  }

  let y = photoHeight + PAD + TITLE_SIZE;
  const left = photo ? PAD : PAD + 10;
  ctx.fillStyle = INK;
  ctx.font = `600 ${TITLE_SIZE}px ${FONT}`;
  for (const line of titleLines) {
    ctx.fillText(line, left, y, width - left - PAD);
    y += LINE;
  }

  y -= LINE - TITLE_SIZE - 6;
  ctx.font = `500 ${META_SIZE}px ${FONT}`;
  if (when) {
    ctx.fillStyle = accent;
    ctx.fillText(when, left, y, width - left - PAD);
    y += META_SIZE + 8;
  }
  if (place) {
    ctx.fillStyle = MUTED;
    ctx.fillText(wrap(ctx, place, width - left - PAD, 1)[0], left, y, width - left - PAD);
    y += META_SIZE + 8;
  }
  for (const [lines, ink] of [[captionLines, INK], [creditLines, MUTED]] as const) {
    ctx.fillStyle = ink;
    for (const line of lines) {
      ctx.fillText(line, left, y, width - left - PAD);
      y += META_SIZE + 8;
    }
  }

  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  // Preserve the small text. Mipmapping the photograph and caption
  // together blurred the date and place at controller distance.
  texture.minFilter = LinearFilter;
  texture.generateMipmaps = false;
  texture.anisotropy = 4;
  return { texture, aspect: width / height, height, hasPhoto: !!photo };
}

/**
 * A plain multi-line panel, for the things that must be readable inside a
 * headset and have nowhere else to go: the imagery attribution (required by
 * both providers' terms) and the control hints. There is no DOM in an immersive
 * session, so an overlay in the page is not a substitute.
 */
export function drawInfoCard(heading: string, lines: string[], maxWidth = 900, minWidth = 0, actions?: string[]): LabelCard {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;

  // Size to the content rather than to a fixed width: the longest line is an
  // imagery credit, and truncating an attribution to fit a card is not a
  // licence anyone granted. `minWidth` is for the one card that must *not*
  // resize with its content — a menu whose rows shift under a pointer between
  // one redraw and the next is a menu you cannot hit.
  ctx.font = `600 ${TITLE_SIZE - 4}px ${FONT}`;
  let width = ctx.measureText(heading).width;
  lines.forEach((line, i) => {
    ctx.font = `${actions?.[i] === 'select' ? 700 : 500} ${META_SIZE}px ${FONT}`;
    width = Math.max(width, ctx.measureText(line).width);
  });
  width = Math.max(minWidth, Math.min(width + PAD * 2, maxWidth));
  const rowHeight = INFO_CARD_METRICS.row + (actions ? 6 : 0);
  const height = PAD * 2 + LINE + lines.length * rowHeight;

  canvas.width = Math.ceil(width * SCALE);
  canvas.height = Math.ceil(height * SCALE);
  ctx.scale(SCALE, SCALE);
  ctx.textBaseline = 'alphabetic';

  ctx.fillStyle = BACKING;
  roundRect(ctx, 0, 0, width, height, 12);
  ctx.fill();
  ctx.strokeStyle = 'rgba(197, 232, 220, 0.22)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#c5e8dc';
  ctx.font = `600 ${TITLE_SIZE - 4}px ${FONT}`;
  ctx.fillText(heading, PAD, PAD + TITLE_SIZE - 6);

  ctx.font = `500 ${META_SIZE}px ${FONT}`;
  ctx.fillStyle = MUTED;
  const rows: CardRow[] = [];
  lines.forEach((line, i) => {
    const top = PAD + LINE + i * rowHeight;
    const y = top + rowHeight / 2 + META_SIZE * 0.33;
    const action = actions?.[i];
    const memory = action === 'select';
    const dot = memory ? line.lastIndexOf(' · ') : -1;
    const suffix = dot >= 0 ? line.slice(dot + 3) : '';
    let space = width - PAD * 2;
    if (action) {
      if (memory) {
        ctx.fillStyle = '#232d3b';
        roundRect(ctx, PAD - 7, top + 1, width - PAD * 2 + 14, rowHeight - 2, 5);
        ctx.fill();
      }
      const note = suffix || (action === 'none' || memory ? '' : '›');
      ctx.fillStyle = '#c5e8dc';
      ctx.font = `600 ${META_SIZE - 2}px ${FONT}`;
      const noteWidth = ctx.measureText(note).width;
      ctx.fillText(note, width - PAD - noteWidth, y);
      if (note) space -= noteWidth + 12;
      ctx.fillStyle = memory ? INK : MUTED;
      ctx.font = `${memory ? 700 : 500} ${META_SIZE}px ${FONT}`;
    }
    if (dot >= 0) line = line.slice(0, dot);
    let text = line;
    if (ctx.measureText(line).width > space) {
      while (text.length > 1 && ctx.measureText(text + '…').width > space) text = text.slice(0, -1);
    }
    ctx.fillText(text === line ? text : `${text}…`, PAD, y);
    rows.push({ top: top / height, bottom: (top + rowHeight) / height });
  });

  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.minFilter = LinearFilter;
  texture.anisotropy = 4;
  return { texture, aspect: width / height, height, rows };
}

/**
 * Which row of an info card a point lands on, in card coordinates: `u` across
 * from the left, `y` down from the top, both 0–1. -1 for a miss.
 *
 * Down from the top, not up from the bottom, because that is the order the rows
 * were drawn in; a caller holding a three.js `uv` passes `1 - uv.y`.
 */
export function rowAtPoint(rows: readonly CardRow[] | undefined, u: number, y: number): number {
  if (!rows || u < 0 || u > 1 || y < 0 || y > 1) return -1;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    if (y >= row.top && y < row.bottom) return i;
  }
  return -1;
}

/**
 * Resolves once Manrope is actually available to the 2D context.
 *
 * `document.fonts` only has the face after the CSS has loaded it, and a canvas
 * silently falls back to the platform sans instead of waiting — so a card drawn
 * too early is permanently wrong, in a way that looks like a design mistake
 * rather than a race.
 */
export function labelFontReady(): Promise<void> {
  const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
  if (!fonts) return Promise.resolve();
  return Promise.all([
    fonts.load(`600 ${TITLE_SIZE}px Manrope`),
    fonts.load(`500 ${META_SIZE}px Manrope`),
  ])
    .then(() => undefined)
    .catch(() => undefined);
}
