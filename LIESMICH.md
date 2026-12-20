# Galerie alexsportsphotos – Stand 14.12.2026

Eigene Galerie auf Cloudflare (Worker + R2). Kein Shop, nur Auslieferung.

## Was sie kann
- Öffentliche Übersicht aller Spiele (wie bei Pixieset), neueste oben
- Pro Galerie einstellbar: versteckt (nur per Link), Passwort, E-Mail vor dem Ansehen, E-Mail vor dem Download, Download-PIN (Ansehen frei, Herunterladen nur mit PIN; standardmäßig aus, im Admin per „Neue PIN“ einschalten, nach 20 Fehlversuchen ist eine Stunde Pause), Löschdatum
- Galerie-Seite mit großem Titelbild: Teamnamen, Datum, Anzahl Bilder, Größe, Download-Knopf
- Favoriten mit Herz (im Browser gespeichert, ohne Anmeldung), eigene Ansicht und „Favoriten laden“
- Laufende Bildnummern klein in der Ecke, z. B. für „Nr. 047 bitte fürs Mannschaftsfoto“
- Admin: „Link + PIN kopieren/teilen“ als fertige Nachricht fürs Team
- Externer Link statt eigener Galerie (z. B. Pictrs für Spiele ohne Buchung)
- Download: Einzelbild, Auswahl, alle als ZIP in einem Stück (Teile erst ab 900 Bildern oder 3,5 GB)
- iPhone/Android: „In Fotos speichern“ legt bis zu 10 Bilder pro Runde direkt in die Fotos-App
- Verwaltung unter /admin: Galerien anlegen, Einstellungen, Bilder hochladen (auch am iPad in Safari), Titelbild, E-Mail-Liste als CSV
- PC-Skript tools/galerie_upload.py, lädt neue Lightroom-Exporte alle 20 s hoch (während des Spiels)
- Galerien sind für Google gesperrt (noindex), weil Jugendliche drauf sind. Die Übersicht ist auffindbar.

## Änderungen online bringen (über GitHub, auch vom iPad)
Der Code liegt auf GitHub (alexandrupetrugrosu/Galerie). Änderungen kommen als Pull Request, nach dem Mergen in `main` baut Cloudflare die Galerie automatisch neu.

Einmalig verbinden: Cloudflare-Dashboard → Workers & Pages → `galerie` → Einstellungen → Build → Git-Repository verbinden → `alexandrupetrugrosu/Galerie`, Branch `main`. Build-Befehl leer lassen, Deploy-Befehl `npx wrangler deploy`. Die Geheimnisse (ADMIN_TOKEN, COOKIE_SECRET) bleiben in Cloudflare gespeichert und kommen nie ins Repo.

Branches: Nur `main` bleibt dauerhaft. Jede Änderung kommt auf einen eigenen Branch mit Pull Request, nach dem Mergen löscht GitHub den Branch automatisch.

## Aufbau des Codes (TypeScript)
- `src/worker.ts`: der Server (Seiten, Bilder, ZIP, PIN, Admin-API)
- `src/client/galerie.ts`: Galerie im Browser (Raster, Großansicht, Favoriten, Download)
- `src/client/admin.ts`: Verwaltung unter /admin
- `src/shared.ts`: Typen und Hilfen, die beide Seiten nutzen
- `public/`: Design, Schriften, Admin-Seite. `public/assets/galerie.js` und `admin.js` werden beim Deploy aus `src/client/` gebaut (`npm run build`) und liegen nicht im Repo.

Am PC: `npm run check` prüft die Typen, `npm run dev` startet die Galerie lokal (baut die Browser-Skripte automatisch).

## Einrichten (einmalig, am PC, ca. 30 Min.)
1. Node.js LTS installieren (nodejs.org).
2. Ordner entpacken, darin ein Terminal öffnen: `npm install`
3. `npx wrangler login` (öffnet den Browser, mit deinem Cloudflare-Konto bestätigen)
4. Im Cloudflare-Dashboard R2 einmal aktivieren. Cloudflare verlangt dafür eine Zahlungsart, auch wenn du im Gratis-Rahmen bleibst.
5. `npx wrangler r2 bucket create alexsportsphotos-galerie`
6. Zwei lange Zufallswerte (z. B. aus dem Passwortmanager, 32+ Zeichen) setzen:
   `npx wrangler secret put ADMIN_TOKEN` (damit meldest du dich unter /admin an)
   `npx wrangler secret put COOKIE_SECRET` (nur intern, nirgends eintippen)
7. `npx wrangler deploy` → Galerie läuft unter https://galerie.DEINNAME.workers.dev
8. Eigene Adresse galerie.alexsportsphotos.de: geht erst, wenn die Domain bei Cloudflare liegt (DNS-Umzug von IONOS, vorher kontakt@ in Cloudflare Email Routing neu anlegen). Danach: Workers → galerie → Einstellungen → Domains → galerie.alexsportsphotos.de hinzufügen.

## Bilder hochladen (automatisch über iCloud)
Ablauf: iPad Lightroom → JPG exportieren in `iCloud Drive/Galerie-Export/<Datum> <Spiel>` → PC lädt hoch.

**Einmalig am iPad**
- Einstellungen → Mobilfunk → ganz unten „iCloud Drive“ an (sonst kein Upload in der Halle).
- Dateien-App: iCloud Drive → Ordner `Galerie-Export`.
- Lightroom-Export: JPG, volle Größe, Qualität ca. 90, Metadaten mindestens mit Aufnahmedatum.

**Einmalig am PC**
- „iCloud für Windows“ (Microsoft Store), anmelden, iCloud Drive an. Rechtsklick auf `iCloud Drive\Galerie-Export` → „Immer auf diesem Gerät beibehalten“.
- Python 3 (python.org, Haken bei „Add to PATH“), dann im Terminal: `pip install pillow requests`
- Ordner `tools` an einen festen Ort kopieren (z. B. `C:\Galerie\tools`, NICHT in iCloud).
- `galerie_upload.ini.beispiel` kopieren als `galerie_upload.ini`, Adresse und ADMIN_TOKEN eintragen.
- Doppelklick auf `Galerie-Upload starten.bat`. Autostart: Win+R → `shell:startup` → Verknüpfung zur .bat hineinlegen.

**Pro Spiel**
1. Vor dem Spiel in Dateien einen Ordner anlegen: `2026-12-05 TSV Würm mA` (Datum, Leerzeichen, Name). Der PC legt die Galerie sofort versteckt an → in /admin Passwort setzen, Link verschicken.
2. Während des Spiels in Lightroom Bilder auswählen → Exportieren → in diesen Ordner speichern. Fragt iOS wegen gleicher Namen: „Beide behalten“.
3. Nach ca. 1 Minute sind die Bilder in der Galerie (iCloud + 20 s). Neu bearbeitetes Bild nochmal exportieren und „Ersetzen“ → ersetzt die alte Version.

Gut zu wissen
- Ordner, deren Datum älter als 30 Tage ist, ignoriert das Skript (sonst kämen gelöschte Galerien zurück). Ältere nachladen: `.bat` mit `--tage 30` starten.
- Gleicher Dateiname, anderes Bild (Bildzähler-Umbruch bei 9999): wird als `_2` hochgeladen, nichts wird überschrieben.
- Protokoll: `galerie_upload.log` neben dem Skript.
- Notweg ohne PC: am iPad https://…/admin → Galerie → „Bilder auswählen“. Seite offen lassen, bis „Fertig“ steht.
- Neue Galerien sind versteckt. In /admin „Versteckt“ abhaken, wenn sie in die Übersicht soll.
- Der Token in der ini ist dein Admin-Schlüssel: nicht teilen, nicht in iCloud legen.

## Kosten
- R2: 10 GB gratis, danach ca. 1,5 Cent pro GB und Monat. Ein Spiel in voller Qualität ≈ 1–1,5 GB. Nach ca. 7 Spielen bist du über 10 GB; 50 GB kosten ca. 0,60 € im Monat. Mit Löschdatum bleibst du gratis.
- Worker: Gratis-Tarif (100.000 Aufrufe pro Tag) reicht. Workers Paid ist nicht nötig.

## Datenschutzerklärung anpassen (Website)
Abschnitt „Galerien“ ersetzen durch:
> Die Galerien liegen bei Cloudflare (siehe Hosting). Damit Passwort und E-Mail-Abfrage funktionieren, setzt die Galerie ein technisch notwendiges Cookie, das nur speichert, dass ihr freigeschaltet seid (§ 25 Abs. 2 TDDDG). Bei manchen Galerien frage ich vor dem Ansehen oder Herunterladen eure E-Mail-Adresse ab. Ich nutze sie nur, um zu sehen, wer die Galerie nutzt, und um euch bei Fragen zu den Bildern zu erreichen, nicht für Werbung (Art. 6 Abs. 1 lit. f DSGVO). Ich lösche die Adressen spätestens 12 Monate nach dem Spiel.

Und im Abschnitt „Kurz gesagt“ den Satz „Diese Website setzt keine Cookies“ ändern in „Die Website setzt keine Cookies; nur die Galerie nutzt ein technisch notwendiges Cookie“.

## Test zu Hause (versteckte Testgalerie)
1. Einrichten wie oben, /admin aufrufen, mit ADMIN_TOKEN anmelden.
2. Neue Galerie „Test“ anlegen, am iPad in Safari ca. 20 JPGs hochladen. Prüfen: Fortschritt läuft bis „Fertig“, Vorschaubilder erscheinen.
3. PC-Weg: .bat läuft, am iPad Ordner `JJJJ-MM-TT Test` in iCloud Drive/Galerie-Export anlegen, 10 JPGs aus Lightroom hineinexportieren. Prüfen: Galerie erscheint in /admin, 10 Bilder nach ca. 1 Min., Log ohne FEHLER. Einmal mit WLAN aus (nur Mobilfunk) wiederholen.
4. Galerie-Link am iPhone öffnen: Großansicht wischen, „In Fotos speichern“ (1 Bild, dann Auswahl von 12 Bildern = 2 Runden). Prüfen: Bilder in der Fotos-App, volle Auflösung.
5. „Alle herunterladen“ am PC: ZIP öffnen, Anzahl und Qualität prüfen. Wichtigster Test (Cloudflare-Limits).
6. Passwort setzen → in privatem Fenster öffnen → Passwort fragen? E-Mail vor Download einschalten → Download fragt nach E-Mail? Danach unter „E-Mail-Adressen“ sichtbar?
7. „Versteckt“ an/aus: erscheint/verschwindet die Galerie in der Übersicht?
8. Löschdatum auf gestern setzen → am nächsten Tag weg?
9. WhatsApp: Link in einen Chat schicken. Prüfen: Vorschau mit Titelbild.
Fehler mit Screenshot an Alex/Claude.
