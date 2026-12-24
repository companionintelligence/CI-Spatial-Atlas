import { describe, expect, it } from 'vitest';
import { dateIn, decodeText, pointAt } from '../src/mapFile.js';

describe('a place in a file', () => {
  it.each([
    [202.14, -157.86], [181, -179], [-181, 179], [359.5, -0.5], [360, 0], [-541, 179],
    // The two sides of a map of the whole world stay apart.
    [180, 180], [-180, -180],
    // Rounding is no other side of the world.
    [180.00000000000014, 180], [-180.00000000000003, -180],
  ])('is at the same longitude when it is written as %d', (written, lon) => {
    expect(pointAt(-17, written)).toEqual({ lat: -17, lon: expect.closeTo(lon, 9) });
  });

  it('is none when the numbers are no degrees', () => {
    expect(pointAt(90.00000000000001, 0)).toEqual({ lat: 90, lon: 0 });
    for (const [lat, lon] of [[5334760.4, 691607.9], [11.5, 1288589.9], [151.2, -33.9], [-91, 0], [NaN, 0], [0, NaN], [0, Infinity]] as const) {
      expect([lat, lon, pointAt(lat, lon)]).toEqual([lat, lon, undefined]);
    }
  });

  it('has the height that is in the file, unless no place has that height', () => {
    for (const height of [0, 8848.86, -430.5, -10935, 408_000, 35_786_000]) expect(pointAt(1, 2, height)).toEqual({ lat: 1, lon: 2, height });
    for (const height of [undefined, NaN, Infinity, -32768, -99999999, 1e25, 1e99, -Number.MAX_VALUE]) {
      expect(pointAt(1, 2, height)).toStrictEqual({ lat: 1, lon: 2 });
    }
  });
});

describe('a date in a file', () => {
  it.each([
    '2024', '2024-05', '2024-05-01', '1066', '0079-08-24', '2024-05-01T10:00:00Z', '2024-05-01T10:00:00.123+02:00',
    '2024-05-01T10:00:00', '1969-12-31T23:59:59Z', '1970-01-01T00:00:00Z', '2024-02-29', '1850-12-31T24:00:00Z',
    // `Date` writes other years with six digits, and so do the KML files of older versions of Atlas.
    '-000043-03-15T00:00:00.000Z', '-000044-03-15', '-012000', '+002024-05-01',
  ])('stays as it is written: %s', (text) => {
    expect(dateIn(text)).toBe(text);
  });

  it.each([
    '0001-01-01', '0001-01-01T00:00:00Z', '0001-01-01T00:00:00', '0001-01-01T01:00:00+01:00', '0000-12-31T16:00:00-08:00',
    '1/1/0001 12:00:00 AM', '01/01/0001 00:00:00', '01.01.0001 00:00:00', '1-1-0001 0:00:00', '01-Jan-0001',
    '0001-01-01 00:00:00', '0001-01-01 00:00:00.0000000+00', '0001/01/01 00:00:00-0800', '1/1/0001 12:00:00 AM +0200',
    'Mon Jan 01 0001 05:53:28 GMT+0553 (India Standard Time)', 'Sun Dec 31 0000 16:07:02 GMT-0752 (Pacific Standard Time)',
    '0000-00-00', '0000-00-00 00:00:00', '0000-01-01T00:00:00Z', '-0001-11-30T00:00:00+00:00', '-0001-11-30', '-0001-11-30 00:00:00',
    '9999-12-31T23:59:59.9999999Z', '12/31/9999 11:59:59 PM', '31.12.9999', '-000001-11-30T00:00:00.000Z', '-000000-01-01',
  ])('is none where a program knows none: %s', (text) => {
    expect(dateIn(text)).toBeUndefined();
  });

  it.each([
    ['2024-05-01 10:00:00+02', '2024-05-01T10:00:00+02:00'],
    ['2024-05-01T10:00:00-0330', '2024-05-01T10:00:00-03:30'],
    ['2024-05-01 10:00:00.123 UTC', '2024-05-01T10:00:00.123Z'],
    ['2024-05-01t10:00:00z', '2024-05-01T10:00:00Z'],
    // Some browsers take this for 1979.
    ['0079-08-24 10:00:00', '0079-08-24T10:00:00'],
  ])('is written as every browser reads it: %s', (text, date) => {
    expect(dateIn(text)).toBe(date);
  });

  it('is a day, and not the hour that a browser adds to it', () => {
    for (const text of ['2024/05/01', '5/1/2024', '5/1/24', '01.05.2024', '1.5.2024', 'May 1, 2024', '1-May-24', '01-MAY-2024']) {
      expect([text, dateIn(text)]).toEqual([text, '2024-05-01']);
    }
    expect(['-0044-03-15', '-0550', '2024-05-01Z', '2024-05-01+09:00'].map(dateIn)).toEqual(['-000044-03-15', '-000550', '2024-05-01', '2024-05-01']);
    for (const text of [
      'Wed, 01 May 2024 10:00:00 GMT', 'Wed, 01 May 24 10:00:00 -0000', 'Wed May 01 05:00:00 -0500 2024',
      'Wed May 01 2024 12:00:00 GMT+0200 (Central European Summer Time)', '2024/05/01 10:00:00+00',
    ]) {
      expect([text, dateIn(text)]).toEqual([text, '2024-05-01T10:00:00.000Z']);
    }
  });

  it('has an hour that the reader\'s own clocks skip in spring', () => {
    process.env.TZ = 'America/Los_Angeles';
    try {
      expect(['3/10/2024 2:30 AM', '10-Mar-2024 02:30:00', '10.03.2024 2:30', 'March 10, 2024 2:30 AM'].map(dateIn))
        .toEqual(Array.from({ length: 4 }, () => '2024-03-10T02:30:00'));
    } finally {
      delete process.env.TZ;
    }
  });

  it('has the hour that is written, wherever it is read', () => {
    for (const text of ['13.05.2024 10:30', '5/13/2024 10:30 AM', '2024/05/13 10:30:00', 'May 13, 2024 10:30']) {
      expect([text, dateIn(text)]).toEqual([text, '2024-05-13T10:30:00']);
    }
    // These name their time zone.
    for (const text of [
      '2024/05/13 10:30 UTC', '5/13/2024 10:30 AM GMT', '2024/05/13 12:30:00 +0200', '2024/05/13 10:30:00Z',
      'Mon, 13 May 2024 06:30:00 EDT', '13 May 2024 03:30 PDT',
    ]) expect([text, dateIn(text)]).toEqual([text, '2024-05-13T10:30:00.000Z']);
  });

  it.each(['0001-26', '1975-00-00', '1975-05-00', '2024-02-30', '2023-02-29', '-0044-02-30', '-000044-02-30', '1850-11-31T10:00:00Z', '2024-05-32', '2024-05-01T10:00:60Z', '2024-05-01T25:00:00Z'])(
    'is none when there is no such day or hour: %s', (text) => {
      // Browsers do not agree on these, and a story must open in all of them.
      expect(dateIn(text)).toBeUndefined();
    });

  it.each(['Pier 39', 'Stop 7', 'B 96', '5', '12345', '10:30', '20240501', '13/05/2024', '2024-13-01', 'soon', '', undefined])(
    'is none in a text that has none: %j', (text) => {
      expect(dateIn(text)).toBeUndefined();
    });
});

describe('the letters of a file', () => {
  const xml = (encoding: string, word = 'München, São João') => `<?xml version="1.0" encoding="${encoding}"?>\n<name>${word}</name>`;
  const swapped = (text: string) => Buffer.from(text, 'utf16le').swap16();

  it.each<[string, Buffer, string]>([
    ['in UTF-8', Buffer.from(xml('UTF-8')), xml('UTF-8')],
    ['in UTF-8 with a byte order mark', Buffer.from(`\ufeff${xml('UTF-8')}`), xml('UTF-8')],
    ['in the encoding that XML names', Buffer.from(xml('ISO-8859-1'), 'latin1'), xml('ISO-8859-1')],
    ['in Cyrillic', Buffer.concat([Buffer.from("<?xml version='1.0' encoding = 'windows-1251'?>"), Buffer.from([0xcc, 0xee, 0xf1, 0xea, 0xe2, 0xe0])]),
      "<?xml version='1.0' encoding = 'windows-1251'?>Москва"],
    ['in UTF-16', Buffer.from(`\ufeff${xml('UTF-16')}`, 'utf16le'), xml('UTF-16')],
    ['in UTF-16 with the other byte first', swapped(`\ufeff${xml('UTF-16')}`), xml('UTF-16')],
    ['in UTF-16 without a mark', Buffer.from(xml('UTF-16'), 'utf16le'), xml('UTF-16')],
    ['in UTF-8 that is called UTF-16', Buffer.from(xml('utf-16')), xml('utf-16')],
    ['in UTF-8 that is called something else', Buffer.from(xml('ISO-8859-1')), xml('ISO-8859-1')],
    ['in an encoding that nobody knows', Buffer.from(xml('x-unknown'), 'latin1'), xml('x-unknown')],
    ['of an old Windows program that names none', Buffer.from('{"name":"München"}', 'latin1'), '{"name":"München"}'],
    // In UTF-8, the two bytes of É and the space behind it are one letter.
    ['of an old Windows program, with two letters that look like UTF-8', Buffer.from('CAFÉ\u00a0: Zürich, São João', 'latin1'), 'CAFÉ\u00a0: Zürich, São João'],
    ['in UTF-8 with a letter cut in two', Buffer.concat([Buffer.from('Zürich K'), Buffer.from([0xc3]), Buffer.from('.')]), 'Zürich K\ufffd.'],
    ['of an empty file', Buffer.alloc(0), ''],
  ])('are read %s', (_, bytes, text) => {
    expect(decodeText(bytes)).toBe(text);
    expect(decodeText(new Uint8Array(bytes).buffer)).toBe(text);
  });
});
