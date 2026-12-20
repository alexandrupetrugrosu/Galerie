// Liest die Aufnahmezeit aus den EXIF-Daten eines JPEG (ohne Bibliothek).
// Ergebnis im Format, das der Worker als x-taken erwartet: 2026-11-21T14:03:12.45
// Gleiche Logik wie tools/galerie_upload.py: DateTimeOriginal, sonst DateTime, plus Sekundenbruchteile.

const ASCII = 2;
const TAG_DATETIME = 0x0132;
const TAG_EXIF_IFD = 0x8769;
const TAG_ORIGINAL = 0x9003;
const TAG_SUBSEC_ORIGINAL = 0x9291;

export function takenFromJpeg(buf: ArrayBuffer): string {
  try {
    const v = new DataView(buf);
    if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return '';
    let p = 2;
    while (p + 4 <= v.byteLength) {
      const marker = v.getUint16(p);
      if ((marker & 0xff00) !== 0xff00 || marker === 0xffda) return ''; // Bilddaten erreicht: kein EXIF
      const len = v.getUint16(p + 2);
      if (marker === 0xffe1 && p + 10 <= v.byteLength && v.getUint32(p + 4) === 0x45786966) { // "Exif"
        return readTiff(v, p + 10, Math.min(v.byteLength, p + 2 + len));
      }
      p += 2 + len;
    }
  } catch { /* kaputte EXIF-Daten: ohne Zeit hochladen */ }
  return '';
}

function readTiff(v: DataView, start: number, end: number): string {
  const le = v.getUint16(start) === 0x4949; // "II" = little endian
  const u16 = (o: number) => v.getUint16(start + o, le);
  const u32 = (o: number) => v.getUint32(start + o, le);
  const inRange = (o: number, n: number) => o >= 0 && start + o + n <= end;

  function readIfd(off: number): Map<number, string | number> {
    const out = new Map<number, string | number>();
    if (!inRange(off, 2)) return out;
    const n = u16(off);
    for (let i = 0; i < n; i++) {
      const e = off + 2 + i * 12;
      if (!inRange(e, 12)) break;
      const tag = u16(e), type = u16(e + 2), count = u32(e + 4);
      if (type === ASCII) {
        const at = count > 4 ? u32(e + 8) : e + 8;
        if (!inRange(at, count)) continue;
        let s = '';
        for (let k = 0; k < count; k++) {
          const c = v.getUint8(start + at + k);
          if (c === 0) break;
          s += String.fromCharCode(c);
        }
        out.set(tag, s.trim());
      } else if (type === 4) { // LONG
        out.set(tag, u32(e + 8));
      }
    }
    return out;
  }

  const ifd0 = readIfd(u32(4));
  const exifOff = ifd0.get(TAG_EXIF_IFD);
  const exif = typeof exifOff === 'number' ? readIfd(exifOff) : new Map<number, string | number>();
  const raw = String(exif.get(TAG_ORIGINAL) || ifd0.get(TAG_DATETIME) || '');
  const m = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}:\d{2}:\d{2})$/.exec(raw);
  if (!m) return '';
  let t = `${m[1]}-${m[2]}-${m[3]}T${m[4]}`;
  const sub = String(exif.get(TAG_SUBSEC_ORIGINAL) || '');
  if (/^\d+$/.test(sub)) t += `.${sub.slice(0, 3)}`;
  return t;
}
