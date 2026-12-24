/**
 * Take the hidden details out of a photo before it leaves this device.
 *
 * A camera writes into the file where and when the picture was taken, and often
 * its own serial number, and whoever can open an uploaded picture can read them.
 * This keeps only the parts of the file that draw the picture. It does not
 * decode the picture, so nothing is lost from it. A photo that cannot be taken
 * apart this way is refused, never sent as it is.
 */

type Bytes = Uint8Array<ArrayBuffer>;

const text = (bytes: Bytes, at: number, length: number) => String.fromCharCode(...bytes.subarray(at, at + length));
const reader = (bytes: Bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** The same file without its hidden details. A video or a GIF comes back as it is, and null means "do not send". */
export async function withoutHiddenDetails(file: Blob): Promise<Blob | null> {
  if (file.type.startsWith('video/')) return file;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (text(bytes, 0, 3) === 'GIF') return file; // No camera makes one.
    const parts = partsThatDraw(bytes);
    return parts && new Blob(parts, { type: file.type });
  } catch {
    return null; // Cut short, damaged or unreadable, so there is no telling what is in it.
  }
}

function partsThatDraw(bytes: Bytes): Bytes[] | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return jpegParts(bytes);
  if (text(bytes, 1, 3) === 'PNG') return pngParts(bytes);
  if (text(bytes, 0, 4) === 'RIFF' && text(bytes, 8, 4) === 'WEBP') return webpParts(bytes);
  return null;
}

function jpegParts(bytes: Bytes): Bytes[] {
  const parts = [bytes.subarray(0, 2)];
  let at = 2;
  while (at < bytes.length) {
    while (bytes[at + 1] === 0xff) at++; // padding
    const marker = bytes[at + 1]!;
    if (bytes[at] !== 0xff || marker < 0xc0 || (marker >= 0xd0 && marker <= 0xd8)) throw new Error('Not a segment');
    if (marker === 0xd9) {
      parts.push(bytes.subarray(at, at + 2));
      break; // After the end come other pictures and clips, with details of their own.
    }
    const body = at + 4;
    let end = at + 2 + reader(bytes).getUint16(at + 2);
    if (end > bytes.length) throw new Error('Cut short');
    const name = text(bytes, body, 4);
    if (marker === 0xda) {
      end = endOfScan(bytes, end);
      parts.push(bytes.subarray(at, end));
    } else if (marker === 0xe1 && name === 'Exif') {
      const turn = orientation(bytes.subarray(body + 6, end));
      if (turn > 1 && turn < 9) parts.push(onlyOrientation(turn));
    } else if (marker < 0xe0 || (marker === 0xe0 && name === 'JFIF') || (marker === 0xe2 && name === 'ICC_') ||
      (marker === 0xee && name === 'Adob')) {
      parts.push(bytes.subarray(at, end));
    }
    at = end;
  }
  return parts;
}

/** Picture data runs to the next marker. FF 00 and the restart markers FF D0 to FF D7 belong to it. */
function endOfScan(bytes: Bytes, from: number): number {
  for (let at = bytes.indexOf(0xff, from); at >= 0; at = bytes.indexOf(0xff, at + 1)) {
    const next = bytes[at + 1];
    if (next !== 0 && !(next! >= 0xd0 && next! <= 0xd7)) return at;
  }
  return bytes.length;
}

/** Which way up the picture is, 1 to 8. Without it a photo taken upright lies on its side. */
function orientation(tiff: Bytes): number {
  try {
    const data = reader(tiff);
    const little = data.getUint16(0) === 0x4949;
    const directory = data.getUint32(4, little);
    for (let i = 0; i < data.getUint16(directory, little); i++) {
      const entry = directory + 2 + i * 12;
      if (data.getUint16(entry, little) === 0x0112) return data.getUint16(entry + 8, little);
    }
  } catch { /* the block is dropped, so damage in it does not matter */ }
  return 1;
}

const onlyOrientation = (turn: number) => new Uint8Array([
  0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, // an Exif segment of 34 bytes
  0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, // with one entry
  0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, turn, 0, 0, 0, 0, 0, 0,
]);

const PNG_KEPT = new Set([
  'IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'cICP', 'sBIT', 'bKGD', 'pHYs', 'acTL', 'fcTL', 'fdAT',
]);

function pngParts(bytes: Bytes): Bytes[] {
  const parts = [bytes.subarray(0, 8)];
  for (let at = 8; ;) {
    const name = text(bytes, at + 4, 4);
    const end = at + 12 + reader(bytes).getUint32(at);
    if (end > bytes.length) throw new Error('Cut short');
    if (PNG_KEPT.has(name)) parts.push(bytes.subarray(at, end));
    if (name === 'IEND') return parts;
    at = end;
  }
}

const WEBP_KEPT = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF', 'ICCP']);

function webpParts(bytes: Bytes): Bytes[] {
  const parts = [bytes.slice(0, 12)];
  const stop = 8 + reader(bytes).getUint32(4, true);
  let size = 4;
  for (let at = 12; at < stop;) {
    const length = reader(bytes).getUint32(at + 4, true);
    if (at + 8 + length > bytes.length) throw new Error('Cut short');
    const end = at + 8 + length + (length % 2);
    if (WEBP_KEPT.has(text(bytes, at, 4))) {
      const part = bytes.slice(at, end);
      if (text(part, 0, 4) === 'VP8X') part[8] = part[8]! & ~0x0c; // It no longer has Exif or XMP.
      parts.push(part);
      size += part.length;
    }
    at = end;
  }
  reader(parts[0]!).setUint32(4, size, true);
  return parts;
}
