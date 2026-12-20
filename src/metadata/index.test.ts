import { expect, it } from 'vitest';
import { describe, readMetadata } from './index';

it('formats the camera settings and local capture time in plain words', () => {
  expect(describe({
    focalLength: 50, aperture: 2.8, shutter: 1 / 250, iso: 400,
    dateTaken: new Date(2026, 2, 14, 17, 42, 5),
  })).toEqual([
    { label: 'Focal length', value: '50 mm' },
    { label: 'Aperture', value: 'f/2.8' },
    { label: 'Shutter', value: '1/250 s' },
    { label: 'ISO', value: '400' },
    { label: 'Taken', value: '14 March 2026, 17:42' },
  ]);
});

it.each([
  [0.5, '1/2 s'], [0.8, '0.8 s'], [1, '1 s'], [2.5, '2.5 s'],
] as const)('shows %s seconds without rounding to a different exposure', (shutter, value) => {
  expect(describe({ aperture: 8, shutter })).toEqual([
    { label: 'Aperture', value: 'f/8' },
    { label: 'Shutter', value },
  ]);
});

it('omits missing fields but keeps zero coordinates', () => {
  expect(describe({})).toEqual([]);
  expect(describe({ latitude: 0, longitude: -1.5, keywords: [] })).toEqual([
    { label: 'Latitude', value: '0' },
    { label: 'Longitude', value: '-1.5' },
  ]);
});

function ascii(text: string) {
  return [...new TextEncoder().encode(text)];
}

function segment(marker: number, data: number[]) {
  const length = data.length + 2;
  return [0xff, marker, length >> 8, length & 255, ...data];
}

function jpeg(...segments: number[][]) {
  // Insert metadata immediately after the start marker of a 1×1 gray JPEG.
  const pixel = Uint8Array.from(atob(
    '/9j/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/' +
    'wAALCAABAAEBAREA/8QAJgABAAAAAAAAAAAAAAAAAAAAABABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAAPwA//9k=',
  ), char => char.charCodeAt(0));
  return new Uint8Array([...pixel.slice(0, 2), ...segments.flat(), ...pixel.slice(2)]).buffer;
}

it('returns no fields for a photo without metadata', async () => {
  expect(await readMetadata(jpeg())).toStrictEqual({});
});

// Big-endian TIFF. Offsets start at MM and point to directories or out-of-line values.
const word = (value: number) => [value >> 8, value & 255];
const long = (value: number) => [...word(value >>> 16), ...word(value & 65535)];
const entry = (tag: number, type: number, count: number, value: number[]) =>
  [...word(tag), ...word(type), ...long(count), ...value];

function camera(date = '2026:03:14 17:42:05') {
  return segment(0xe1, [
    ...ascii('Exif\0\0MM'), ...word(42), ...long(8),
    ...word(5),
    ...entry(0x010f, 2, 4, ascii('Sky\0')),
    ...entry(0x0110, 2, 3, ascii('X1\0\0')),
    ...entry(0x0112, 3, 1, [0, 6, 0, 0]),
    ...entry(0x8769, 4, 1, long(74)), // EXIF
    ...entry(0x8825, 4, 1, long(152)), // GPS
    ...long(0),
    ...word(6),
    ...entry(0x829a, 5, 1, long(206)),
    ...entry(0x829d, 5, 1, long(214)),
    ...entry(0x8827, 3, 1, [...word(400), 0, 0]),
    ...entry(0x9003, 2, 20, long(222)),
    ...entry(0x920a, 5, 1, long(242)),
    ...entry(0xa434, 2, 4, ascii('Kit\0')),
    ...long(0),
    ...word(4),
    ...entry(1, 2, 2, ascii('S\0\0\0')),
    ...entry(2, 5, 3, long(250)),
    ...entry(3, 2, 2, ascii('E\0\0\0')),
    ...entry(4, 5, 3, long(274)),
    ...long(0),
    ...long(1), ...long(250), ...long(28), ...long(10),
    ...ascii(date + '\0'), ...long(50), ...long(1),
    ...[33, 1, 30, 1, 0, 1, 151, 1, 15, 1, 0, 1].flatMap(long),
  ]);
}

it('reads EXIF settings and decimal GPS coordinates without changing the original JPEG', async () => {
  const bytes = jpeg(camera());
  const original = bytes.slice(0);
  expect(await readMetadata(bytes)).toStrictEqual({
    make: 'Sky', model: 'X1', lens: 'Kit', orientation: 6,
    aperture: 2.8, shutter: 1 / 250, iso: 400, focalLength: 50,
    dateTaken: new Date(2026, 2, 14, 17, 42, 5), latitude: -33.5, longitude: 151.25,
  });
  expect(new Uint8Array(bytes)).toEqual(new Uint8Array(original));
});

it.each(['0000:00:00 00:00:00', '0001:01:01 00:00:00', '1899:12:31 23:59:59'])('omits the EXIF date %s', async date => {
  expect((await readMetadata(jpeg(camera(date)))).dateTaken).toBeUndefined();
});

it.each([['ISOSpeed', 0x8833], ['RecommendedExposureIndex', 0x8832]] as const)(
  'uses %s when the short ISO overflows', async (_, tag) => {
    const exif = segment(0xe1, [
      ...ascii('Exif\0\0MM'), ...word(42), ...long(8),
      ...word(1), ...entry(0x8769, 4, 1, long(26)), ...long(0),
      ...word(2), ...entry(0x8827, 3, 1, [...word(65535), 0, 0]),
      ...entry(tag, 4, 1, long(102400)), ...long(0),
    ]);
    expect((await readMetadata(jpeg(exif))).iso).toBe(102400);
  },
);

function iptc(...keywords: string[]) {
  const record = (tag: number, text: string) => [0x1c, 2, tag, 0, text.length, ...ascii(text)];
  const data = [
    ...record(5, 'Dusk'),
    ...keywords.flatMap(keyword => record(25, keyword)),
    ...record(80, 'Sam'),
    ...record(116, 'Sam 2026'),
  ];
  return photoshop(data);
}

function photoshop(data: number[]) {
  return segment(0xed, [
    ...ascii('Photoshop 3.0\0'), ...ascii('8BIM'), 4, 4, 0, 0, 0, 0, 0, data.length, ...data,
  ]);
}

it('reads IPTC credits, title and a single keyword', async () => {
  expect(await readMetadata(jpeg(iptc('sky')))).toStrictEqual({
    author: 'Sam', title: 'Dusk', copyright: 'Sam 2026', keywords: ['sky'],
  });
});

it.each([
  ['UTF-8 marked by 1:90', [0x1c, 1, 90, 0, 3, 0x1b, 0x25, 0x47], [0xc3, 0xa9]],
  ['unmarked Latin-1', [], [0xe9]],
] as const)('reads IPTC text in %s', async (_, envelope, accent) => {
  const title = [...ascii('Caf'), ...accent];
  const data = photoshop([...envelope, 0x1c, 2, 5, 0, title.length, ...title]);
  expect(await readMetadata(jpeg(data))).toEqual({ title: 'Café' });
});

it('keeps IPTC fields when the EXIF segment is truncated', async () => {
  const broken = segment(0xe1, ascii('Exif\0\0MM'));
  expect((await readMetadata(jpeg(broken, iptc('sky')))).title).toBe('Dusk');
});

it('ignores XMP namespaces that name inherited properties', async () => {
  const xmp = segment(0xe1, ascii('http://ns.adobe.com/xap/1.0/\0' + `
    <rdf:Description xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
                     xmlns:__proto__="urn:test" xmlns:constructor="urn:other">
      <__proto__:polluted>yes</__proto__:polluted>
      <constructor:polluted>yes</constructor:polluted>
    </rdf:Description>`));
  try {
    await readMetadata(jpeg(xmp));
    expect(Reflect.get({}, 'polluted')).toBeUndefined();
    expect(Reflect.get(Object, 'polluted')).toBeUndefined();
  } finally {
    Reflect.deleteProperty(Object.prototype, 'polluted');
    Reflect.deleteProperty(Object, 'polluted');
  }
});
