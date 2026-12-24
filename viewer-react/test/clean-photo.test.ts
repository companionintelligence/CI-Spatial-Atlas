/**
 * What leaves this device in an uploaded photo: the picture, and nothing the camera wrote about it.
 */
import { describe, expect, it } from 'vitest';
import { withoutHiddenDetails } from '../src/upload/cleanPhoto.js';

const bytes = (...parts: (string | number | number[])[]) => new Uint8Array(parts.flatMap((part) =>
  typeof part === 'string' ? [...part].map((c) => c.charCodeAt(0)) : part));
const clean = async (data: Uint8Array<ArrayBuffer>, type: string) => {
  const out = await withoutHiddenDetails(new Blob([data], { type }));
  return out && new Uint8Array(await out.arrayBuffer());
};

const segment = (marker: number, ...body: (string | number | number[])[]) => {
  const data = [...bytes(...body)];
  return [0xff, marker, (data.length + 2) >> 8, (data.length + 2) & 0xff, ...data];
};

/** An Exif segment, little-endian as phones write it, with the picture turned and a place in it. */
const exif = (turn: number) => segment(0xe1, 'Exif\0\0', 'II', 42, 0, 8, 0, 0, 0, 2, 0,
  0x25, 0x88, 4, 0, 1, 0, 0, 0, 38, 0, 0, 0,
  0x12, 0x01, 3, 0, 1, 0, 0, 0, turn, 0, 0, 0,
  0, 0, 0, 0, 'GPS 45N 122W');

const SCAN = [...segment(0xda, 1, 1, 0, 0, 63, 0), 1, 2, 0xff, 0, 3, 0xff, 0xd0, 4, 0xff, 0xd7, 5];
const DRAWN = [...segment(0xdb, 'quantise'), ...segment(0xc2, 'frame'), ...segment(0xc4, 'huffman'), ...SCAN,
  ...segment(0xc4, 'second scan'), ...SCAN];
const JFIF = segment(0xe0, 'JFIF\0', 1, 1);
const ICC = segment(0xe2, 'ICC_PROFILE\0', 1, 1, 'Display P3');
const ADOBE = segment(0xee, 'Adobe', 0, 100);

describe('a JPEG', () => {
  it('keeps the picture, its colours and which way up it is, and loses the rest', async () => {
    const photo = bytes([0xff, 0xd8], JFIF, exif(6), segment(0xe1, 'http://ns.adobe.com/xap/1.0/\0GPS'), ICC,
      segment(0xe2, 'MPF\0', 'GPS'), segment(0xed, 'Photoshop 3.0\0', 'GPS'), segment(0xfe, 'GPS'), ADOBE, [0xff], DRAWN,
      [0xff, 0xd9], [0xff, 0xd8], exif(1), 'a clip with its own GPS');
    const upright = segment(0xe1, 'Exif\0\0', 'MM', 0, 42, 0, 0, 0, 8, 0, 1,
      0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0);
    const out = await clean(photo, 'image/jpeg');
    expect(out).toEqual(bytes([0xff, 0xd8], JFIF, upright, ICC, ADOBE, DRAWN, [0xff, 0xd9]));
  });

  it('says nothing about its turn when it has none', async () => {
    expect(await clean(bytes([0xff, 0xd8], exif(1), DRAWN, [0xff, 0xd9]), 'image/jpeg'))
      .toEqual(bytes([0xff, 0xd8], DRAWN, [0xff, 0xd9]));
  });

  it('is judged by its content, not by its name', async () => {
    const photo = bytes([0xff, 0xd8], exif(1), DRAWN, [0xff, 0xd9]);
    expect(await clean(photo, 'image/png')).toEqual(bytes([0xff, 0xd8], DRAWN, [0xff, 0xd9]));
    expect(await clean(photo, '')).toEqual(bytes([0xff, 0xd8], DRAWN, [0xff, 0xd9]));
  });
});

describe('a PNG', () => {
  const chunk = (name: string, ...body: (string | number | number[])[]) => {
    const data = [...bytes(...body)];
    return [0, 0, 0, data.length, ...bytes(name), ...data, 1, 2, 3, 4];
  };
  const SIGNATURE = [0x89, ...bytes('PNG\r\n'), 0x1a, 0x0a];

  it('keeps only what draws it', async () => {
    const photo = bytes(SIGNATURE, chunk('IHDR', 'size'), chunk('iCCP', 'P3'), chunk('eXIf', 'GPS'), chunk('tEXt', 'GPS'),
      chunk('iTXt', 'GPS'), chunk('tIME', 'noon'), chunk('IDAT', 'picture'), chunk('IEND'), 'GPS');
    expect(await clean(photo, 'image/png'))
      .toEqual(bytes(SIGNATURE, chunk('IHDR', 'size'), chunk('iCCP', 'P3'), chunk('IDAT', 'picture'), chunk('IEND')));
  });
});

describe('a WebP', () => {
  const chunk = (name: string, ...body: (string | number | number[])[]) => {
    const data = [...bytes(...body)];
    return [...bytes(name), data.length, 0, 0, 0, ...data, ...(data.length % 2 ? [0] : [])];
  };
  const file = (...chunks: number[][]) => {
    const body = chunks.flat();
    return bytes('RIFF', body.length + 4, 0, 0, 0, 'WEBP', body);
  };

  it('keeps only what draws it, and no longer claims to hold the rest', async () => {
    const photo = file(chunk('VP8X', 0x3c, 0, 0, 0, 1, 2, 3, 4, 5, 6), chunk('ICCP', 'P3'), chunk('VP8 ', 'odd'),
      chunk('EXIF', 'GPS'), chunk('XMP ', 'GPS'));
    expect(await clean(photo, 'image/webp'))
      .toEqual(file(chunk('VP8X', 0x30, 0, 0, 0, 1, 2, 3, 4, 5, 6), chunk('ICCP', 'P3'), chunk('VP8 ', 'odd')));
  });
});

describe('a file that Atlas cannot clean', () => {
  it('is not sent', async () => {
    expect(await clean(bytes(0, 0, 0, 28, 'ftypavif', 'GPS'), 'image/avif')).toBeNull();
    expect(await clean(bytes(0, 0, 0, 28, 'ftypheic', 'GPS'), '')).toBeNull();
    // Cut short in a segment, and a second start where a segment should be.
    expect(await clean(bytes([0xff, 0xd8], exif(1).slice(0, 20)), 'image/jpeg')).toBeNull();
    expect(await clean(bytes([0xff, 0xd8], [0xff, 0xd8], exif(1), DRAWN, [0xff, 0xd9]), 'image/jpeg')).toBeNull();
  });

  it('is sent as it is only when it is a video, or a GIF, which no camera makes', async () => {
    const clip = new Blob(['ftypqt'], { type: 'video/quicktime' });
    expect(await withoutHiddenDetails(clip)).toBe(clip);
    const gif = new Blob(['GIF89a'], { type: 'image/gif' });
    expect(await withoutHiddenDetails(gif)).toBe(gif);
  });
});
