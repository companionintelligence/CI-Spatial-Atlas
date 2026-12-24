/**
 * The KML document inside a KMZ, which is a ZIP archive of the document and its pictures. Atlas
 * reads the places. The pictures stay behind, as they do for a KML file that links to them.
 */
import { decodeText } from '@companion-atlas/story';

/** Far more than a map anyone can read, and few enough to hold in memory. A small archive can
 *  unpack to any size, and one may have come from a stranger's message. */
const MAX_KML_BYTES = 128 * 1024 * 1024;

const DIRECTORY_END = 0x06054b50;
const DIRECTORY_ENTRY = 0x02014b50;

/** The KML text of a KMZ. Throws a message for the person who opened it. */
export async function kmlFromKmz(bytes: Uint8Array<ArrayBuffer>, maxBytes = MAX_KML_BYTES): Promise<string> {
  const entry = findKml(bytes);
  if (!entry) throw new Error('This KMZ file is damaged, or it has no map in it.');
  const packed = new Blob([bytes.slice(entry.start, entry.start + entry.size)]).stream();
  if (!entry.deflated) return readText(packed, maxBytes);
  if (typeof DecompressionStream !== 'function') {
    throw new Error('This browser can’t open KMZ files. Unzip the file and import the doc.kml inside.');
  }
  return readText(packed.pipeThrough(new DecompressionStream('deflate-raw')), maxBytes);
}

/** Where the archive keeps its map: the first .kml at the top, which KMZ readers agree on, or
 *  else the first one in a folder. Undefined when the archive can't be read. */
function findKml(bytes: Uint8Array): { start: number; size: number; deflated: boolean } | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);
  try {
    // The directory's own address comes last in a ZIP, before a comment of any length.
    let end = bytes.length - 22;
    while (u32(end) !== DIRECTORY_END) end -= 1;
    let found: { name: string; at: number } | undefined;
    let at = u32(end + 16);
    for (let left = u16(end + 10); left > 0 && u32(at) === DIRECTORY_ENTRY; left -= 1) {
      const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + u16(at + 28)));
      if (/\.kml$/i.test(name) && (!found || (found.name.includes('/') && !name.includes('/')))) found = { name, at };
      at += 46 + u16(at + 28) + u16(at + 30) + u16(at + 32);
    }
    if (!found) return undefined;
    const file = u32(found.at + 42);
    return {
      start: file + 30 + u16(file + 26) + u16(file + 28),
      size: u32(found.at + 20),
      deflated: u16(found.at + 10) !== 0,
    };
  } catch (err) {
    // An address outside the file: the archive was cut short or isn't one.
    if (err instanceof RangeError) return undefined;
    throw err;
  }
}

async function readText(stream: ReadableStream<Uint8Array<ArrayBuffer>>, maxBytes: number): Promise<string> {
  const reader = stream.getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read().catch(() => {
      throw new Error('This KMZ file is damaged. Download it again, then import it.');
    });
    if (done) return decodeText(await new Blob(parts).arrayBuffer());
    size += value.length;
    if (size > maxBytes) {
      await reader.cancel();
      throw new Error('The map in this KMZ file is too large to open.');
    }
    parts.push(value);
  }
}
