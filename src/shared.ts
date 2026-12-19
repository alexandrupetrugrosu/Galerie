// Typen und Hilfen, die Worker und Browser-Skripte gemeinsam nutzen.

/** Ein Bild der Galerie, wie es in der Bilderliste steht. */
export interface ImageInfo {
  /** Dateiname, z. B. DSC03700.jpg */
  n: string;
  /** Breite und Höhe des Originals in Pixeln (0 = unbekannt) */
  w: number;
  h: number;
  /** Größe des Originals in Bytes */
  s: number;
  /** CRC32 als Hex (für das ZIP), leer = fehlt */
  c: string;
  /** Aufnahmezeit, leer = unbekannt */
  t: string;
}

/** Was die Galerie-Seite dem Browser-Skript mitgibt (im <script id="data">). */
export interface PageData {
  slug: string;
  view: boolean;
  download: boolean;
  gateDownload: boolean;
  needMail: boolean;
  needCode: boolean;
  images: Pick<ImageInfo, 'n' | 'w' | 'h' | 's'>[];
  zipParts: number;
  zipMaxFiles: number;
  privacy: string;
}

/** Unter 4 GB bleiben (normales ZIP-Format ohne ZIP64). */
export const ZIP_MAX_BYTES = 3.5 * 1024 ** 3;

/** Teilt die Bilder in ZIP-Teile auf: höchstens maxFiles Bilder und ZIP_MAX_BYTES je Teil. */
export function zipParts<T extends { n: string; s: number }>(images: T[], maxFiles: number): T[][] {
  const parts: T[][] = [];
  let cur: T[] = [];
  let bytes = 0;
  for (const im of images) {
    const add = im.s + 30 + 46 + 2 * im.n.length; // Datei + lokaler und zentraler Kopf
    if (cur.length && (cur.length >= maxFiles || bytes + add > ZIP_MAX_BYTES)) {
      parts.push(cur);
      cur = [];
      bytes = 0;
    }
    cur.push(im);
    bytes += add;
  }
  if (cur.length) parts.push(cur);
  return parts;
}

/** 1234567 → "2 MB", 2_300_000_000 → "2,3 GB" */
export const formatSize = (b: number): string =>
  b >= 1e9 ? `${(b / 1e9).toFixed(1).replace('.', ',')} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`;
