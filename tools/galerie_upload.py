"""Lädt exportierte JPGs automatisch in die Galerie hoch (PC-Weg).

Normalbetrieb (ohne Angaben): beobachtet den Export-Ordner aus der ini-Datei,
z. B. iCloud Drive\\Galerie-Export. Jeder Unterordner ist eine Galerie:
    2026-12-05 TSV Würm mA      ->  Galerie "TSV Würm mA", Datum 05.12.2026
Fehlt die Galerie, wird sie versteckt angelegt. Alle 5 Sekunden wird nach
neuen Bildern geschaut. Ordner, deren Datum älter als 30 Tage ist, werden
ignoriert (sonst kämen abgelaufene Galerien leer zurück).

Einmalig:  pip install pillow requests
Einstellungen in galerie_upload.ini (neben diesem Skript, NICHT in iCloud):
    [galerie]
    url = https://galerie.DEINNAME.workers.dev
    token = DEIN_ADMIN_SCHLUESSEL
    wurzel = %USERPROFILE%\\iCloudDrive\\Galerie-Export

Starten:  python galerie_upload.py            (oder "Galerie-Upload starten.bat")
Weitere Möglichkeiten:
    python galerie_upload.py --tage 14                       (ältere Ordner mitnehmen)
    python galerie_upload.py --galerie SLUG --ordner "E:\\Export\\Wuerm"   (einzelner Ordner, einmal)

Gleiche Dateinamen (z. B. Bildzähler-Umbruch bei 9999) überschreiben nichts:
ein anderes Bild mit gleichem Namen bekommt _2, _3 … angehängt. Ein neu
bearbeitetes Bild (gleiche Datei, gleiche Aufnahmezeit) ersetzt die alte Version.
Protokoll: galerie_upload.log neben dem Skript.

Alte Galerien: Ist das Datum einer Galerie älter als 60 Tage, sichert das
Programm alle Originale als ZIP in ..\\Vollaufloesung (z. B.
E:\\Alx5.jpg\\Galerie\\Vollaufloesung\\2026-10-10 Allach mA.zip) und ersetzt die
Bilder online durch die Webgröße (2048 px). Die Galerie bleibt sichtbar und
zeigt einen Hinweis, dass es volle Qualität auf Anfrage gibt. Geprüft wird
beim Start und dann alle 12 Stunden.
    python galerie_upload.py --verkleinern-nach 90   (andere Frist)
    python galerie_upload.py --verkleinern-nach 0    (ausschalten)
"""
import argparse
import configparser
import io
import json
import os
import re
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
import unicodedata
import zipfile
import zlib
from datetime import date, datetime, timedelta
from pathlib import Path

import requests
from PIL import Image, ImageOps

HERE = Path(__file__).resolve().parent
STATE_FILE = HERE / "galerie_status.json"
LOG_FILE = HERE / "galerie_upload.log"
ORDNER_MUSTER = re.compile(r"^(\d{4}-\d{2}-\d{2})\s+(.+)$")
JPG = (".jpg", ".jpeg")
PAUSE_S = 5  # Sekunden zwischen zwei Durchläufen
PARALLEL = 4  # so viele Bilder werden gleichzeitig gelesen und hochgeladen
VOLL_ORDNER = HERE.parent / "Vollaufloesung"  # ZIPs der Originale vor dem Verkleinern
WEB_SEITE = 2048  # lange Kante nach dem Verkleinern
PRUEF_ABSTAND_S = 12 * 3600


def log(msg: str):
    line = f"{datetime.now():%d.%m. %H:%M:%S}  {msg}"
    print(line, flush=True)
    try:
        with LOG_FILE.open("a", encoding="utf-8") as f:
            f.write(line + "\n")
    except OSError:
        pass


def load_config():
    cfg = configparser.ConfigParser(interpolation=None)
    if not cfg.read(HERE / "galerie_upload.ini", encoding="utf-8-sig"):
        sys.exit("galerie_upload.ini fehlt (siehe Kopf dieser Datei).")
    g = cfg["galerie"]
    wurzel = os.path.expandvars(g.get("wurzel", r"%USERPROFILE%\iCloudDrive\Galerie-Export"))
    return g["url"].rstrip("/"), g["token"].strip(), Path(wurzel)


def slugify(s: str) -> str:  # wie in der Galerie (worker.js)
    s = s.lower().replace("ä", "ae").replace("ö", "oe").replace("ü", "ue").replace("ß", "ss")
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")


def clean_name(n: str) -> str:
    s = unicodedata.normalize("NFKD", n).encode("ascii", "ignore").decode()
    s = re.sub(r"\s+", "_", s)
    s = re.sub(r"[^A-Za-z0-9._-]", "", s)
    s = re.sub(r"\.jpeg$", ".jpg", s, flags=re.I)
    if not s.lower().endswith(".jpg"):
        s += ".jpg"
    if not re.match(r"^[A-Za-z0-9]", s):
        s = "B" + s
    return s[-150:]


def jpeg(img: Image.Image, max_side: int, q: int) -> bytes:
    im = img.copy()
    im.thumbnail((max_side, max_side), Image.LANCZOS)
    out = io.BytesIO()
    im.save(out, "JPEG", quality=q, optimize=True, progressive=True)
    return out.getvalue()


class ApiError(RuntimeError):
    def __init__(self, status, msg):
        super().__init__(msg)
        self.status = status


class Api:
    def __init__(self, url, token):
        self.url, self.token = url, token
        self._lokal = threading.local()  # eine Verbindung pro Upload-Thread

    @property
    def s(self):
        if not hasattr(self._lokal, "s"):
            self._lokal.s = requests.Session()
            self._lokal.s.headers["authorization"] = f"Bearer {self.token}"
        return self._lokal.s

    def bytes(self, path):
        """Lädt eine Datei (Bild) über die Admin-Schnittstelle."""
        fehler = ""
        for versuch in range(4):
            try:
                r = self.s.get(f"{self.url}/api/admin/{path}", timeout=120)
            except requests.RequestException as e:
                fehler = str(e)
            else:
                if r.ok:
                    return r.content
                if r.status_code < 500:
                    raise ApiError(r.status_code, f"Download {r.status_code}")
                fehler = f"Server {r.status_code}"
            time.sleep(2 * (versuch + 1))
        raise ApiError(0, f"keine Verbindung ({fehler})")

    def call(self, method, path, **kw):
        fehler = ""
        for versuch in range(4):
            try:
                r = self.s.request(method, f"{self.url}/api/admin/{path}", timeout=120, **kw)
            except requests.RequestException as e:
                fehler = str(e)
            else:
                if r.status_code < 500:
                    if not r.ok:
                        try:
                            msg = r.json().get("error", r.status_code)
                        except ValueError:
                            msg = r.status_code
                        raise ApiError(r.status_code, str(msg))
                    return r.json()
                fehler = f"Server {r.status_code}"
            time.sleep(2 * (versuch + 1))
        raise ApiError(0, f"keine Verbindung ({fehler})")


def load_state():
    try:
        return json.loads(STATE_FILE.read_text("utf-8"))
    except (OSError, ValueError):
        return {}


def save_state(state):
    tmp = STATE_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, indent=1, ensure_ascii=False), "utf-8")
    tmp.replace(STATE_FILE)


class Galerie:
    """Eine Galerie auf dem Server samt den Namen, die dort schon liegen."""

    def __init__(self, api, slug, meta):
        self.api, self.slug = api, slug
        self.names = {i["n"]: i.get("c", "") for i in meta.get("images", [])}
        self.cover = meta.get("cover", "")

    @classmethod
    def holen(cls, api, slug, titel=None, datum=None):
        try:
            return cls(api, slug, api.call("GET", f"g/{slug}"))
        except ApiError as e:
            if e.status != 404 or not titel:
                raise
        api.call("POST", "galleries", json={"slug": slug, "title": titel, "date": datum, "hidden": True})
        log(f"Neue Galerie (versteckt): {api.url}/{slug}/")
        return cls(api, slug, {})

    def freier_name(self, wunsch, crc):
        """Gleicher Name + anderes Bild -> _2, _3 … ; gleiches Bild -> None (schon da)."""
        stem, ext = wunsch[:-4], wunsch[-4:]
        name, i = wunsch, 2
        while name in self.names:
            if self.names[name] == crc:
                return None, name
            name = f"{stem}_{i}{ext}"
            i += 1
        return name, name

    def hochladen(self, name, raw, crc, w, h, m, t, aufnahme=""):
        base = f"g/{self.slug}/img"
        self.api.call("PUT", f"{base}/o/{name}", data=raw,
                      headers={"content-type": "image/jpeg", "x-crc32": crc, "x-width": str(w), "x-height": str(h),
                               "x-taken": aufnahme})
        self.api.call("PUT", f"{base}/m/{name}", data=m, headers={"content-type": "image/jpeg"})
        self.api.call("PUT", f"{base}/t/{name}", data=t, headers={"content-type": "image/jpeg"})

    def titelbild(self, name):
        if not self.cover:
            self.api.call("PATCH", f"g/{self.slug}", json={"cover": name})
            self.cover = name


def bild_lesen(p: Path, size: int):
    """Liest ein fertig synchronisiertes JPG. None, wenn es noch unvollständig ist."""
    try:
        raw = p.read_bytes()
    except OSError:
        return None  # iCloud lädt noch / Datei gesperrt
    if not raw or len(raw) != size:
        return None
    try:
        with Image.open(io.BytesIO(raw)) as im:
            ex = im.getexif()
            exif_ifd = ex.get_ifd(0x8769)
            aufnahme = str(exif_ifd.get(36867) or ex.get(306) or "").strip()
            sub = str(exif_ifd.get(37521) or "").strip()  # Sekundenbruchteile (Serienbilder)
            if re.match(r"^\d{4}:\d{2}:\d{2} \d{2}:\d{2}:\d{2}$", aufnahme):
                aufnahme = aufnahme[:10].replace(":", "-") + "T" + aufnahme[11:]
                if sub.isdigit():
                    aufnahme += "." + sub[:3]
            im = ImageOps.exif_transpose(im).convert("RGB")  # lädt komplett -> erkennt halbe Dateien
            w, h = im.size
            m, t = jpeg(im, 2048, 86), jpeg(im, 800, 80)
    except Exception:
        return None
    return raw, f"{zlib.crc32(raw) & 0xFFFFFFFF:08x}", str(aufnahme), w, h, m, t


def ordner_abarbeiten(gal: Galerie, folder: Path, fstate: dict, wartend: dict, speichern=lambda: None) -> int:
    """Lädt neue/geänderte Bilder eines Ordners hoch (mehrere gleichzeitig).
    Gibt die Zahl offener Bilder zurück."""
    files = fstate.setdefault("files", {})
    offen = 0
    bereit = []  # (Pfad, Signatur, alter Eintrag)
    for p in sorted(folder.iterdir(), key=lambda x: x.name):
        if not p.is_file() or p.suffix.lower() not in JPG or p.name.startswith((".", "~")):
            continue
        try:
            st = p.stat()
        except OSError:
            continue
        sig = [st.st_size, int(st.st_mtime)]
        rec = files.get(p.name)
        if rec and rec["sig"] == sig:
            continue
        # erst hochladen, wenn die Datei bei zwei Durchläufen gleich aussieht (iCloud fertig)
        if wartend.get(str(p)) != sig:
            wartend[str(p)] = sig
            offen += 1
            continue
        bereit.append((p, sig, rec))
    if not bereit:
        return offen
    # in Paketen arbeiten, damit nicht alle Bilder gleichzeitig im Speicher liegen
    paket = PARALLEL * 3
    for i in range(0, len(bereit), paket):
        offen += _paket(gal, folder, files, wartend, speichern, bereit[i:i + paket])
    return offen


def _paket(gal, folder, files, wartend, speichern, bereit) -> int:
    offen = 0

    def senden(name, gelesen):
        raw, crc, aufnahme, w, h, m, t = gelesen
        gal.hochladen(name, raw, crc, w, h, m, t, aufnahme)
        return name

    with ThreadPoolExecutor(PARALLEL) as lesen, ThreadPoolExecutor(PARALLEL) as hoch:
        # Lesen (iCloud-Download + Vorschaubilder) läuft parallel, Namen werden der Reihe nach vergeben
        gelesen_liste = lesen.map(lambda x: bild_lesen(x[0], x[1][0]), bereit)
        auftraege = []
        for (p, sig, rec), gelesen in zip(bereit, gelesen_liste):
            if not gelesen:
                offen += 1
                continue
            raw, crc, aufnahme, w, h, m, t = gelesen
            if rec and rec.get("crc") == crc:
                rec["sig"] = sig
                continue
            if rec and (not aufnahme or rec.get("aufnahme") in ("", aufnahme)):
                name = rec["name"]  # neu bearbeitet -> alte Version ersetzen
            else:
                name, vorhanden = gal.freier_name(clean_name(p.name), crc)
                if name is None:  # liegt schon identisch in der Galerie
                    files[p.name] = {"sig": sig, "name": vorhanden, "crc": crc, "aufnahme": aufnahme}
                    continue
            gal.names[name] = crc  # Name sofort belegen, damit kein zweites Bild ihn bekommt
            auftraege.append((p, sig, rec, name, crc, aufnahme, hoch.submit(senden, name, gelesen)))
        for p, sig, rec, name, crc, aufnahme, f in auftraege:
            try:
                f.result()
                gal.titelbild(name)
            except ApiError as e:
                log(f"FEHLER {folder.name}/{p.name}: {e}")
                if not rec or rec.get("name") != name:
                    gal.names.pop(name, None)
                offen += 1
                continue
            ersetzt = " (ersetzt)" if rec and rec["name"] == name else ""
            umbenannt = f" als {name}" if name != clean_name(p.name) else ""
            log(f"hochgeladen: {folder.name}/{p.name}{umbenannt}{ersetzt}")
            files[p.name] = {"sig": sig, "name": name, "crc": crc, "aufnahme": aufnahme}
            wartend.pop(str(p), None)
            speichern()
    return offen


def dateiname(s: str) -> str:
    s = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "", s).strip().rstrip(".")
    return s[:120] or "Galerie"


def galerie_verkleinern(api, g: dict) -> bool:
    """Sichert die Originale einer Galerie als ZIP und ersetzt sie online durch die Webgröße."""
    slug = g["slug"]
    info = api.call("GET", f"g/{slug}")
    bilder = info.get("images", [])
    VOLL_ORDNER.mkdir(parents=True, exist_ok=True)
    ziel = VOLL_ORDNER / f"{dateiname((g.get('date') or '') + ' ' + (g.get('title') or slug))}.zip"
    namen = [b["n"] for b in bilder]

    # 1) ZIP mit allen Originalen (falls nicht schon vollständig vorhanden)
    vorhanden = set()
    if ziel.exists():
        try:
            with zipfile.ZipFile(ziel) as z:
                if z.testzip() is None:
                    vorhanden = set(z.namelist())
        except (zipfile.BadZipFile, OSError):
            vorhanden = set()
    if not set(namen) <= vorhanden:
        tmp = ziel.with_suffix(".zip.tmp")
        with zipfile.ZipFile(tmp, "w", zipfile.ZIP_STORED) as z:
            for b in bilder:
                raw = api.bytes(f"g/{slug}/img/o/{b['n']}")
                crc = f"{zlib.crc32(raw) & 0xFFFFFFFF:08x}"
                if b.get("c") and b["c"] != crc:
                    raise ApiError(0, f"Prüfsumme passt nicht bei {b['n']} – nichts verkleinert")
                z.writestr(b["n"], raw)
        with zipfile.ZipFile(tmp) as z:
            if z.testzip() is not None or set(z.namelist()) != set(namen):
                raise ApiError(0, "ZIP unvollständig – nichts verkleinert")
        tmp.replace(ziel)
        log(f"Originale gesichert: {ziel} ({len(namen)} Bilder)")

    # 2) online durch Webgröße ersetzen (Vorschau und Großansicht bleiben)
    def ersetzen(b):
        if max(b.get("w", 0), b.get("h", 0)) and max(b["w"], b["h"]) <= WEB_SEITE:
            return  # schon klein
        with zipfile.ZipFile(ziel) as z:
            raw = z.read(b["n"])
        with Image.open(io.BytesIO(raw)) as im:
            im = ImageOps.exif_transpose(im).convert("RGB")
            klein = jpeg(im, WEB_SEITE, 88)
            with Image.open(io.BytesIO(klein)) as k:
                w, h = k.size
        crc = f"{zlib.crc32(klein) & 0xFFFFFFFF:08x}"
        api.call("PUT", f"g/{slug}/img/o/{b['n']}", data=klein,
                 headers={"content-type": "image/jpeg", "x-crc32": crc, "x-width": str(w), "x-height": str(h),
                          "x-taken": b.get("t", "")})

    with ThreadPoolExecutor(PARALLEL) as ex:
        list(ex.map(ersetzen, bilder))
    api.call("PATCH", f"g/{slug}", json={"reduced": date.today().isoformat()})
    log(f"Verkleinert (Webgröße): {g.get('title') or slug}")
    return True


def alte_verkleinern(api, nach_tagen: int):
    if nach_tagen <= 0:
        return
    grenze = (date.today() - timedelta(days=nach_tagen)).isoformat()
    try:
        alle = api.call("GET", "galleries")
    except ApiError as e:
        log(f"Verkleinern übersprungen: {e}")
        return
    for g in alle:
        if g.get("external") or not g.get("date") or g["date"] >= grenze:
            continue
        try:
            meta = api.call("GET", f"g/{g['slug']}")
            if meta.get("reduced"):
                continue
            galerie_verkleinern(api, {**g, "title": meta.get("title", g.get("title"))})
        except (ApiError, OSError, zipfile.BadZipFile) as e:
            log(f"FEHLER beim Verkleinern {g.get('slug')}: {e}")


def wurzel_modus(api, wurzel: Path, tage: int, verkleinern_nach: int = 60):
    state = load_state()
    galerien, wartend, gemeldet = {}, {}, set()
    log(f"Beobachte {wurzel}  (Ordner der letzten {tage} Tage, Strg+C zum Beenden)")
    naechste_pruefung = 0.0
    while True:
        if verkleinern_nach > 0 and time.time() >= naechste_pruefung:
            naechste_pruefung = time.time() + PRUEF_ABSTAND_S
            alte_verkleinern(api, verkleinern_nach)
        if not wurzel.is_dir():
            if "fehlt" not in gemeldet:
                log(f"Ordner nicht gefunden: {wurzel} – läuft iCloud?")
                gemeldet.add("fehlt")
            time.sleep(PAUSE_S)
            continue
        gemeldet.discard("fehlt")
        grenze = date.today() - timedelta(days=tage)
        for folder in sorted(x for x in wurzel.iterdir() if x.is_dir()):
            m = ORDNER_MUSTER.match(folder.name)
            if not m:
                if folder.name not in gemeldet:
                    log(f"übersprungen: „{folder.name}“ – Name muss mit JJJJ-MM-TT und Leerzeichen beginnen")
                    gemeldet.add(folder.name)
                continue
            try:
                d = date.fromisoformat(m.group(1))
            except ValueError:
                continue
            if d < grenze:
                continue
            key = str(folder)
            fstate = state.setdefault(key, {})
            try:
                if key not in galerien:
                    slug = fstate.get("slug") or slugify(f"{m.group(1)}-{m.group(2)}")[:80].rstrip("-")
                    galerien[key] = Galerie.holen(api, slug, m.group(2).strip(), m.group(1))
                    fstate["slug"] = slug
                ordner_abarbeiten(galerien[key], folder, fstate, wartend, lambda: save_state(state))
            except ApiError as e:
                log(f"FEHLER {folder.name}: {e}")
                galerien.pop(key, None)
            except OSError as e:
                log(f"Ordner nicht lesbar {folder.name}: {e}")
            save_state(state)
        time.sleep(PAUSE_S)


def einzel_modus(api, slug, folder: Path):
    state = load_state()
    fstate = state.setdefault(str(folder), {"slug": slug})
    gal = Galerie.holen(api, slug)
    wartend = {}
    while True:
        offen = ordner_abarbeiten(gal, folder, fstate, wartend, lambda: save_state(state))
        save_state(state)
        if not offen:
            break
        time.sleep(8)
    log(f"Fertig. Galerie: {api.url}/{slug}/")


def main():
    ap = argparse.ArgumentParser(description="Bilder automatisch in die Galerie hochladen")
    ap.add_argument("--tage", type=int, default=30, help="nur Ordner der letzten N Tage beobachten (Standard 30)")
    ap.add_argument("--wurzel", help="anderer Export-Ordner als in der ini-Datei")
    ap.add_argument("--galerie", help="einzelnen Ordner einmal in diese Galerie (Adresse) laden")
    ap.add_argument("--ordner", help="Ordner für --galerie")
    ap.add_argument("--verkleinern-nach", type=int, default=60,
                    help="Galerien älter als N Tage auf Webgröße verkleinern (0 = aus, Standard 60)")
    a = ap.parse_args()

    url, token, wurzel = load_config()
    api = Api(url, token)
    if a.galerie:
        if not a.ordner:
            sys.exit("--ordner fehlt.")
        einzel_modus(api, a.galerie, Path(a.ordner))
    else:
        wurzel_modus(api, Path(a.wurzel) if a.wurzel else wurzel, a.tage, a.verkleinern_nach)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nBeendet.")
    except SystemExit as e:
        if e.code not in (None, 0):
            log(f"ABBRUCH: {e.code}")
        raise
    except Exception:
        import traceback
        log("ABSTURZ:\n" + traceback.format_exc())
        raise
