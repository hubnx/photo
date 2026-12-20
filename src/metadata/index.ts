// Read EXIF and IPTC only. XMP waits for a safe reader because exifr resolves inherited namespaces.
import { Exifr, tagRevivers } from 'exifr';

export interface Metadata {
  make?: string;
  model?: string;
  lens?: string;
  focalLength?: number; // millimeters
  aperture?: number; // f-number
  shutter?: number; // seconds
  iso?: number;
  dateTaken?: Date;
  orientation?: number;
  latitude?: number;
  longitude?: number;
  copyright?: string;
  author?: string;
  title?: string;
  keywords?: readonly string[];
}

const readOptions = {
  exif: { reviveValues: false },
  iptc: true,
  xmp: false,
  mergeOutput: false,
  translateValues: false,
  silentErrors: true,
};

// exifr skips the IPTC envelope and returns each text byte as a Latin-1 character.
// Look for dataset 1:90 (ESC % G) before record 2 in the segment exifr isolated.
type Reader = Exifr & { parsers: { iptc?: { chunk: { getString(): string } } } };

function iptcDecoder(reader: Reader) {
  const envelope = reader.parsers.iptc?.chunk.getString().split('\x1c\x02', 1)[0];
  if (envelope?.includes('\x1c\x01\x5a\x00\x03\x1b%G')) return new TextDecoder();
}

function strings(value: unknown, decoder?: TextDecoder): string[] {
  if (value === undefined) return [];
  return (Array.isArray(value) ? value : [value]).map(item => {
    const text = String(item);
    return (decoder ? decoder.decode(Uint8Array.from(text, char => char.charCodeAt(0))) : text).trim();
  }).filter(Boolean);
}

// Check the year before exifr converts it to a Date, which maps years 0–99 to 1900–1999.
function captureDate(value: unknown): Date | undefined {
  if (typeof value !== 'string' || Number(value.slice(0, 4)) < 1900) return;
  const date = tagRevivers.get('exif')?.get(0x9003)?.(value);
  return date instanceof Date && date.getFullYear() >= 1900 ? date : undefined;
}

function measurement(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export async function readMetadata(bytes: ArrayBuffer): Promise<Metadata> {
  const reader = new Exifr(readOptions) as Reader;
  await reader.read(bytes);
  const tags: Record<string, Record<string, unknown>> | undefined = await reader.parse();
  if (!tags) return {};
  if (tags.errors) console.warn('metadata.segment_failed', tags.errors);
  const { ifd0 = {}, exif = {}, gps = {}, iptc = {} } = tags;
  const decoder = iptcDecoder(reader);
  const keywords = new Set(strings(iptc.Keywords, decoder));
  const iso = exif.ISO === 65535
    ? exif.ISOSpeed ?? exif.RecommendedExposureIndex ?? exif.ISO
    : exif.ISO ?? exif.ISOSpeed;

  const fields: Metadata = {
    make: strings(ifd0.Make)[0],
    model: strings(ifd0.Model)[0],
    lens: strings(exif.LensModel)[0],
    focalLength: measurement(exif.FocalLength),
    aperture: measurement(exif.FNumber),
    shutter: measurement(exif.ExposureTime),
    iso: measurement(iso),
    dateTaken: captureDate(exif.DateTimeOriginal ?? exif.CreateDate),
    orientation: measurement(ifd0.Orientation),
    latitude: measurement(gps.latitude),
    longitude: measurement(gps.longitude),
    copyright: strings(iptc.CopyrightNotice, decoder)[0] ?? strings(ifd0.Copyright)[0],
    author: strings(iptc.Byline, decoder).join(', ') || strings(ifd0.Artist)[0],
    title: strings(iptc.ObjectName ?? iptc.Headline, decoder)[0],
    keywords: keywords.size ? [...keywords] : undefined,
  };
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
}

const day = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long' });
const time = new Intl.DateTimeFormat('en-GB', { timeStyle: 'short' });

const orientations: Record<number, string> = {
  1: 'Upright',
  2: 'Mirrored horizontally',
  3: 'Rotated 180°',
  4: 'Mirrored vertically',
  5: 'Mirrored horizontally, then rotated 90° left',
  6: 'Rotated 90° right',
  7: 'Mirrored horizontally, then rotated 90° right',
  8: 'Rotated 90° left',
};

function shutterSpeed(seconds: number): string {
  const denominator = Math.round(1 / seconds);
  // Keep exposures like 0.8 s in seconds instead of rounding them to a different speed.
  return seconds > 0 && seconds < 1 && seconds === 1 / denominator ? `1/${denominator} s` : `${seconds} s`;
}

export function describe(fields: Metadata) {
  const rows: { label: string; value: string }[] = [];
  function add(label: string, value?: string | number) {
    if (value !== undefined && value !== '') rows.push({ label, value: String(value) });
  }

  add('Camera make', fields.make);
  add('Camera model', fields.model);
  add('Lens', fields.lens);
  if (fields.focalLength !== undefined) add('Focal length', `${fields.focalLength} mm`);
  if (fields.aperture !== undefined) add('Aperture', `f/${fields.aperture}`);
  if (fields.shutter !== undefined) add('Shutter', shutterSpeed(fields.shutter));
  add('ISO', fields.iso);
  if (fields.dateTaken) add('Taken', `${day.format(fields.dateTaken)}, ${time.format(fields.dateTaken)}`);
  if (fields.orientation !== undefined) add('Orientation', orientations[fields.orientation]);
  add('Latitude', fields.latitude);
  add('Longitude', fields.longitude);
  add('Copyright', fields.copyright);
  add('Author', fields.author);
  add('Title', fields.title);
  add('Keywords', fields.keywords?.join(', '));
  return rows;
}
