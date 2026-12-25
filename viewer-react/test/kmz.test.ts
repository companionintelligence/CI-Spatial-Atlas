/** KMZ files, made here entry by entry so that a damaged or unusual one can be made too. */
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { importFiles } from '../src/interop/importFile.js';
import { kmlFromKmz } from '../src/interop/kmz.js';

const kml = (name: string) => `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Placemark><name>${name}</name>
<Point><coordinates>18.96,69.65,0</coordinates></Point></Placemark></kml>`;

interface Entry { name: string; content: string | Buffer; stored?: boolean }

function zip(entries: Entry[], comment = ''): Buffer {
  const files: Buffer[] = [];
  const directory: Buffer[] = [];
  let at = 0;
  for (const { name, content, stored } of entries) {
    const raw = typeof content === 'string' ? Buffer.from(content) : content;
    const data = stored ? raw : deflateRawSync(raw);
    const fields = Buffer.alloc(26); // version, flags, method, time, date, crc, sizes, name and extra lengths
    fields.writeUInt16LE(20, 0);
    fields.writeUInt16LE(stored ? 0 : 8, 4);
    fields.writeUInt32LE(data.length, 14);
    fields.writeUInt32LE(raw.length, 18);
    fields.writeUInt16LE(Buffer.byteLength(name), 22);
    files.push(Buffer.from('PK\x03\x04', 'latin1'), fields, Buffer.from(name), data);
    const where = Buffer.alloc(14); // comment length, disk, attributes, address of the file
    where.writeUInt32LE(at, 10);
    directory.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), fields, where, Buffer.from(name));
    at += 30 + Buffer.byteLength(name) + data.length;
  }
  const end = Buffer.alloc(18);
  end.writeUInt16LE(entries.length, 4);
  end.writeUInt16LE(entries.length, 6);
  end.writeUInt32LE(Buffer.concat(directory).length, 8);
  end.writeUInt32LE(at, 12);
  end.writeUInt16LE(comment.length, 16);
  return Buffer.concat([...files, ...directory, Buffer.from('PK\x05\x06', 'latin1'), end, Buffer.from(comment)]);
}

const open = async (name: string, bytes: Buffer) => (await importFiles([new File([new Uint8Array(bytes)], name)])).files[0]!;

describe('a KMZ file', () => {
  it.each(['tour.kmz', 'tour.kml'])('opens as the map inside it when it is called %s', async (name) => {
    const file = await open(name, zip([{ name: 'doc.kml', content: kml('Tromsø') }, { name: 'files/icon.png', content: 'x' }]));
    expect(file.error).toBeUndefined();
    expect(file.items.map((item) => item.title)).toEqual(['Tromsø']);
  });

  it('opens when it isn’t compressed, when it ends with a comment, and when its map begins with one', async () => {
    const content = kml('Stored').replace(/^<\?xml.*?\?>/, '<!-- Made by hand -->');
    expect(content).toMatch(/^<!-- Made/);
    const file = await open('tour.kmz', zip([{ name: 'doc.kml', content, stored: true }], 'made by hand'));
    expect(file).toMatchObject({ format: 'kml', items: [{ title: 'Stored' }] });
  });

  it('opens the map at the top, not one in a folder that comes first', async () => {
    const file = await open('tour.kmz', zip([
      { name: 'layers/other.kml', content: kml('Other') }, { name: 'Tour.KML', content: kml('Main') },
    ]));
    expect(file.items.map((item) => item.title)).toEqual(['Main']);
    const nested = await open('tour.kmz', zip([{ name: 'layers/other.kml', content: kml('Other') }]));
    expect(nested.items.map((item) => item.title)).toEqual(['Other']);
  });

  it('reads the letters of old programs', async () => {
    const content = Buffer.from(kml('São João').replace('UTF-8', 'windows-1252'), 'latin1');
    const file = await open('tour.kmz', zip([{ name: 'doc.kml', content }]));
    expect(file.items.map((item) => item.title)).toEqual(['São João']);
  });

  it('says so when it has no map, was cut short or is corrupt', async () => {
    const whole = zip([{ name: 'doc.kml', content: kml('Tromsø') }]);
    expect((await open('photos.zip', zip([{ name: 'a.jpg', content: 'x' }]))).error).toMatch(/no map in it/);
    expect((await open('tour.kmz', whole.subarray(0, 60))).error).toMatch(/damaged/);
    expect((await open('tour.kmz', Buffer.from('PK\x03\x04', 'latin1'))).error).toMatch(/damaged/);
    const corrupt = Buffer.from(whole);
    corrupt.fill(0xff, 40, 60);
    expect((await open('tour.kmz', corrupt)).error).toMatch(/damaged/);
  });

  it('stops unpacking a map that is far larger than its file', async () => {
    const bomb = new Uint8Array(zip([{ name: 'doc.kml', content: ' '.repeat(300_000) }]));
    expect(bomb.length).toBeLessThan(1000);
    await expect(kmlFromKmz(bomb, 100_000)).rejects.toThrow(/too large/);
    await expect(kmlFromKmz(bomb)).resolves.toHaveLength(300_000);
  });
});
