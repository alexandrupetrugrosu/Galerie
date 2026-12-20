// Galerie-Verwaltung: Galerien anlegen, einstellen, Bilder hochladen, E-Mails ansehen
import type { ImageInfo } from '../shared';
import { byId, el, errText, centerFocus } from './dom';
import { takenFromJpeg } from './exif';

/** Galerie, wie die Admin-API sie liefert */
interface Gallery {
  slug: string;
  title?: string;
  date?: string;
  venue?: string;
  note?: string;
  hidden?: boolean;
  password?: string;
  gateView?: boolean;
  gateDownload?: boolean;
  downloadCode?: string;
  external?: string;
  expires?: string;
  cover?: string;
  coverPos?: string;
  reduced?: string;
  /** nur in der Liste */
  locked?: boolean;
  /** nur bei einer einzelnen Galerie */
  images: ImageInfo[];
}
interface Lead { when: string; gallery: string; kind: string; email: string }

const view = byId('view');
const loginForm = byId<HTMLFormElement>('login');
const logoutBtn = byId<HTMLButtonElement>('logout');
const loginErr = byId('loginErr');
const tokInput = byId<HTMLInputElement>('tok');

const store = {
  get(): string { try { return localStorage.getItem('galerieAdmin') || ''; } catch { return ''; } },
  set(v: string): void { try { if (v) localStorage.setItem('galerieAdmin', v); else localStorage.removeItem('galerieAdmin'); } catch { /* privates Fenster */ } },
};
let token = store.get();

const fmt = (iso?: string) => (iso ? iso.split('-').reverse().join('.') : 'ohne Datum');
const gPath = (slug: string) => `g/${encodeURIComponent(slug)}`;

interface ApiOpts { method?: string; json?: unknown; body?: BodyInit; headers?: Record<string, string> }
async function api<T = { ok: boolean }>(path: string, opts: ApiOpts = {}): Promise<T> {
  const r = await fetch(`/api/admin/${path}`, {
    method: opts.method,
    headers: { authorization: `Bearer ${token}`, ...(opts.json !== undefined ? { 'content-type': 'application/json' } : {}), ...opts.headers },
    body: opts.json !== undefined ? JSON.stringify(opts.json) : opts.body,
  });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) { token = ''; store.set(''); showLogin('Bitte neu anmelden.'); throw new Error('401'); }
  if (!r.ok) throw new Error((j as { error?: string }).error || `Fehler ${r.status}`);
  return j as T;
}

// ---------- Anmelden ----------
function showLogin(msg?: string): void {
  view.replaceChildren();
  loginForm.hidden = false; logoutBtn.hidden = true;
  loginErr.hidden = !msg; loginErr.textContent = msg || '';
  tokInput.focus();
}
loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  token = tokInput.value.trim();
  try { await api('galleries'); store.set(token); loginForm.hidden = true; void route(); }
  catch (x) { if (errText(x) !== '401') showLogin(errText(x)); }
});
logoutBtn.addEventListener('click', () => { token = ''; store.set(''); showLogin(); });

// ---------- Seiten ----------
async function route(): Promise<void> {
  if (!token) return showLogin();
  loginForm.hidden = true; logoutBtn.hidden = false;
  const h = location.hash.slice(1);
  try {
    if (h.startsWith('/g/')) await editPage(decodeURIComponent(h.slice(3)));
    else if (h === '/neu') newPage();
    else await listPage();
  } catch (x) { if (errText(x) !== '401') view.replaceChildren(el('p', { class: 'err', text: errText(x) })); }
}
window.addEventListener('hashchange', () => void route());

async function listPage(): Promise<void> {
  const gs = await api<Gallery[]>('galleries');
  const today = new Date().toISOString().slice(0, 10);
  view.replaceChildren(
    el('div', { class: 'adm-row' }, el('h1', { text: 'Galerien' })),
    el('div', { class: 'adm-row' },
      el('a', { class: 'btn', href: '#/neu', text: 'Neue Galerie' })),
    gs.length ? el('ul', { class: 'list' }, ...gs.map((g) => el('li', {}, el('a', { href: `#/g/${encodeURIComponent(g.slug)}` },
      el('span', { class: 'd', text: fmt(g.date) }), el('span', { class: 't', text: g.title || g.slug }),
      el('span', { class: 'tags' },
        el('span', { class: 'tag', text: g.hidden ? 'versteckt' : 'öffentlich' }),
        g.locked && el('span', { class: 'tag', text: 'Passwort' }),
        g.external && el('span', { class: 'tag', text: 'extern' }),
        g.reduced && el('span', { class: 'tag', text: 'Webgröße' }),
        g.expires && el('span', { class: `tag${g.expires <= today ? ' warn' : ''}`, text: `löscht sich ${fmt(g.expires)}` }))))))
      : el('p', { text: 'Noch keine Galerie. Leg die erste an.' }));
}

function newPage(): void {
  const title = el('input', { type: 'text', id: 'n-title', required: true, placeholder: 'TSV Forstenried wB gegen TSV Kissing' });
  const date = el('input', { type: 'date', id: 'n-date', required: true, value: new Date().toISOString().slice(0, 10) });
  const venue = el('input', { type: 'text', id: 'n-venue', placeholder: 'Paartal-Halle, Kissing' });
  const err = el('p', { class: 'err', hidden: true });
  const form = el('form', { class: 'adm-card' },
    el('h2', { text: 'Neue Galerie' }),
    el('div', { class: 'fields' },
      el('label', {}, 'Titel (Spiel)', title), el('label', {}, 'Datum', date), el('label', {}, 'Halle / Ort', venue)),
    el('p', { class: 'hint', text: 'Die Adresse wird aus Datum und Titel gebaut, z. B. /2026-11-29-tsv-forstenried-wb-gegen-tsv-kissing/. Neue Galerien sind erst einmal versteckt.' }),
    err, el('div', { class: 'adm-row' }, el('button', { class: 'btn', type: 'submit', text: 'Anlegen' }), el('a', { class: 'btn btn-ghost', href: '#/', text: 'Abbrechen' })));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const g = await api<Gallery>('galleries', { method: 'POST', json: { title: title.value, date: date.value, venue: venue.value, hidden: true } });
      location.hash = `#/g/${encodeURIComponent(g.slug)}`;
    } catch (x) { err.textContent = errText(x); err.hidden = false; }
  });
  view.replaceChildren(el('a', { class: 'back', href: '#/', text: '‹ Alle Galerien' }), form);
  title.focus();
}

async function editPage(slug: string): Promise<void> {
  const g = await api<Gallery>(gPath(slug));
  const link = `${location.origin}/${g.slug}/`;
  const f = {
    title: el('input', { type: 'text', value: g.title || '' }),
    date: el('input', { type: 'date', value: g.date || '' }),
    venue: el('input', { type: 'text', value: g.venue || '' }),
    note: el('textarea', { value: g.note || '', placeholder: 'Optional, z. B. „Mannschaftsfoto kommt morgen“' }),
    hidden: el('input', { type: 'checkbox', checked: !!g.hidden }),
    password: el('input', { type: 'text', value: g.password || '', placeholder: 'leer = kein Passwort', autocomplete: 'off' }),
    gateView: el('input', { type: 'checkbox', checked: !!g.gateView }),
    gateDownload: el('input', { type: 'checkbox', checked: !!g.gateDownload }),
    downloadCode: el('input', { type: 'text', value: g.downloadCode || '', placeholder: 'leer = Download frei', autocomplete: 'off', inputmode: 'numeric', maxlength: '12' }),
    external: el('input', { type: 'url', value: g.external || '', placeholder: 'https://… (z. B. Pictrs-Galerie)' }),
    expires: el('input', { type: 'date', value: g.expires || '' }),
  };
  const saved = el('p', { class: 'ok', hidden: true, role: 'status' });
  const err = el('p', { class: 'err', hidden: true });
  const plus60 = el('button', { class: 'btn btn-ghost btn-small', type: 'button', text: 'in 60 Tagen', on: { click: () => {
    const d = new Date(); d.setDate(d.getDate() + 60); f.expires.value = d.toISOString().slice(0, 10);
  } } });
  const newPin = el('button', { class: 'btn btn-ghost btn-small', type: 'button', text: 'Neue PIN', on: { click: () => {
    f.downloadCode.value = String(crypto.getRandomValues(new Uint32Array(1))[0]! % 10000).padStart(4, '0');
  } } });
  const settings = el('form', { class: 'adm-card' },
    el('h2', { text: 'Einstellungen' }),
    el('div', { class: 'fields' },
      el('label', {}, 'Titel', f.title), el('label', {}, 'Datum', f.date), el('label', {}, 'Halle / Ort', f.venue)),
    el('label', {}, 'Hinweis unter dem Titel', f.note),
    el('div', { class: 'checks' },
      el('label', {}, f.hidden, el('span', {}, el('strong', { text: 'Versteckt' }), ' – nicht in der Übersicht, nur mit Link erreichbar')),
      el('label', {}, f.gateView, el('span', {}, el('strong', { text: 'E-Mail vor dem Ansehen' }), ' – Besucher geben erst ihre E-Mail ein')),
      el('label', {}, f.gateDownload, el('span', {}, el('strong', { text: 'E-Mail vor dem Download' }), ' – Ansehen frei, Download erst nach E-Mail'))),
    el('div', { class: 'fields' },
      el('label', {}, 'Passwort', f.password),
      el('label', {}, 'Download-PIN (Ansehen frei, Download nur mit PIN)', f.downloadCode, newPin),
      el('label', {}, 'Löscht sich am', f.expires, plus60)),
    el('label', {}, 'Externer Link statt eigener Galerie', f.external),
    el('p', { class: 'hint', text: 'Mit externem Link führt die Karte in der Übersicht direkt dorthin (z. B. Pictrs für Spiele ohne Buchung).' }),
    err, saved,
    el('div', { class: 'adm-row' }, el('button', { class: 'btn', type: 'submit', text: 'Speichern' })));
  settings.addEventListener('submit', async (e) => {
    e.preventDefault(); err.hidden = true; saved.hidden = true;
    try {
      await api(gPath(slug), { method: 'PATCH', json: {
        title: f.title.value, date: f.date.value, venue: f.venue.value, note: f.note.value, hidden: f.hidden.checked,
        password: f.password.value, gateView: f.gateView.checked, gateDownload: f.gateDownload.checked, downloadCode: f.downloadCode.value,
        external: f.external.value, expires: f.expires.value,
      } });
      saved.textContent = 'Gespeichert.'; saved.hidden = false;
    } catch (x) { err.textContent = errText(x); err.hidden = false; }
  });

  const copy = el('button', { class: 'btn btn-ghost', type: 'button', text: 'Link kopieren', on: { click: async () => {
    try { await navigator.clipboard.writeText(link); copy.textContent = 'Kopiert ✓'; } catch { prompt('Link:', link); }
  } } });
  // Fertige Nachricht fürs Team: Link und PIN in einem
  const teamText = () => `Eure Bilder sind online: ${link}${f.downloadCode.value.trim() ? `\nDownload-PIN: ${f.downloadCode.value.trim()}` : ''}`;
  const copyTeam = el('button', { class: 'btn btn-ghost', type: 'button', text: 'Link + PIN kopieren', on: { click: async () => {
    try { await navigator.clipboard.writeText(teamText()); copyTeam.textContent = 'Kopiert ✓'; } catch { prompt('Nachricht:', teamText()); }
  } } });
  const share = 'share' in navigator && el('button', { class: 'btn btn-ghost', type: 'button', text: 'Link + PIN teilen', on: { click: () => { navigator.share({ text: teamText(), title: g.title }).catch(() => {}); } } });
  const head = el('div', { class: 'adm-card' },
    el('h1', { text: g.title || g.slug }),
    el('p', { class: 'hint', text: link }),
    el('div', { class: 'adm-row' }, el('a', { class: 'btn', href: link, target: '_blank', text: 'Galerie öffnen' }), copy, copyTeam, share));

  // ---------- Bilder ----------
  const thumbs = el('div', { class: 'thumbs' });
  const counter = el('p', { class: 'hint' });
  let images = g.images;
  let coverName = g.cover || '';
  let coverPos = g.coverPos || '50 50';
  const imgSrc = (size: 't' | 'm', n: string) => `/i/${encodeURIComponent(slug)}/${size}/${encodeURIComponent(n)}`;

  // Titelbild + Bildmitte wählen
  const cvImg = el('img', { alt: '' });
  const cvDot = el('span', { class: 'cv-dot' });
  const cvPick = el('div', { class: 'cv-pick' }, cvImg, cvDot);
  const cvPrev = el('img', { class: 'cv-prev', alt: '' });
  const cvHero = el('img', { class: 'cv-hero', alt: '' });
  const cvPhone = el('img', { class: 'cv-phone', alt: '' });
  const cvMsg = el('p', { class: 'hint' });
  const coverCard = el('div', { class: 'adm-card' },
    el('h2', { text: 'Titelbild' }),
    el('p', { class: 'hint', text: 'Bild unten mit „Als Titelbild“ wählen. Dann hier auf die Stelle tippen, die in der Übersicht sichtbar bleiben soll (z. B. das Gesicht).' }),
    el('div', { class: 'cv-wrap' }, cvPick, el('div', {}, el('p', { class: 'hint', text: 'So sieht die Karte aus:' }), cvPrev)),
    el('p', { class: 'hint', text: 'So sieht der Kopf der Galerie aus (am PC und am Handy):' }),
    el('div', { class: 'cv-heroes' }, cvHero, cvPhone), cvMsg);
  function drawCover(): void {
    coverCard.hidden = !coverName;
    if (!coverName) return;
    const big = imgSrc('m', coverName);
    if (cvImg.getAttribute('src') !== big) { cvImg.src = big; cvPrev.src = imgSrc('t', coverName); cvHero.src = big; cvPhone.src = big; }
    const [x, y] = coverPos.split(' ');
    cvDot.style.left = `${x}%`; cvDot.style.top = `${y}%`;
    centerFocus(cvPrev, Number(x), Number(y)); centerFocus(cvHero, Number(x), Number(y)); centerFocus(cvPhone, Number(x), Number(y));
  }
  const redrawHeroes = (): void => { const [x, y] = coverPos.split(' '); centerFocus(cvPrev, Number(x), Number(y)); centerFocus(cvHero, Number(x), Number(y)); centerFocus(cvPhone, Number(x), Number(y)); };
  cvPrev.addEventListener('load', redrawHeroes); cvHero.addEventListener('load', redrawHeroes); cvPhone.addEventListener('load', redrawHeroes);
  window.addEventListener('resize', redrawHeroes);
  cvPick.addEventListener('click', async (e) => {
    const r = cvImg.getBoundingClientRect();
    const x = Math.round(Math.min(100, Math.max(0, (e.clientX - r.left) / r.width * 100)));
    const y = Math.round(Math.min(100, Math.max(0, (e.clientY - r.top) / r.height * 100)));
    coverPos = `${x} ${y}`; drawCover();
    try { await api(gPath(slug), { method: 'PATCH', json: { coverPos } }); cvMsg.textContent = 'Bildmitte gespeichert.'; }
    catch (x2) { cvMsg.textContent = errText(x2); }
  });

  function drawThumbs(): void {
    const gb = (images.reduce((s, i) => s + i.s, 0) / 1e9).toFixed(2).replace('.', ',');
    counter.textContent = `${images.length} Bilder, ${gb} GB${images.some((i) => !i.c) ? ' – Achtung: einige ohne Prüfsumme (ZIP geht dann nicht)' : ''}`;
    thumbs.replaceChildren(...images.map((im) => el('figure', { class: im.n === coverName ? 'is-cover' : '' },
      el('img', { src: imgSrc('t', im.n), alt: '', loading: 'lazy' }),
      el('figcaption', {}, el('span', { text: im.n }),
        el('button', { type: 'button', text: im.n === coverName ? 'Titelbild' : 'Als Titelbild', on: { click: async () => {
          await api(gPath(slug), { method: 'PATCH', json: { cover: im.n, coverPos: '50 50' } });
          coverName = im.n; coverPos = '50 50'; drawThumbs();
        } } }),
        el('button', { type: 'button', text: 'Löschen', on: { click: async () => {
          if (!confirm(`${im.n} löschen?`)) return;
          await api(`${gPath(slug)}/img/${encodeURIComponent(im.n)}`, { method: 'DELETE' });
          images = images.filter((x) => x.n !== im.n); if (coverName === im.n) coverName = ''; drawThumbs();
        } } })))));
    drawCover();
  }
  drawThumbs();

  const status = el('div', { class: 'up-status', 'aria-live': 'polite' });
  const input = el('input', { type: 'file', accept: 'image/jpeg', multiple: true, id: 'files', class: 'sr' });
  const drop = el('div', { class: 'drop' },
    el('p', {}, 'JPGs aus Lightroom hierher ziehen oder '),
    el('label', { for: 'files', class: 'btn' }, 'Bilder auswählen'), input,
    el('p', { class: 'hint', text: 'Gleicher Dateiname = Bild wird ersetzt. Vorschaubilder werden hier im Browser erzeugt.' }));
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); void startUpload([...(e.dataTransfer?.files || [])]); });
  input.addEventListener('change', () => { void startUpload([...(input.files || [])]); input.value = ''; });

  async function startUpload(all: File[]): Promise<void> {
    const files = all.filter((file) => /\.jpe?g$/i.test(file.name) || file.type === 'image/jpeg');
    if (!files.length) return;
    const prog = el('progress', { max: files.length, value: 0 });
    const line = el('p', { text: `0 von ${files.length} hochgeladen` });
    const errs = el('div');
    status.replaceChildren(line, prog, errs);
    let done = 0, next = 0;
    window.onbeforeunload = () => 'Upload läuft noch';
    const worker = async () => {
      while (next < files.length) {
        const file = files[next++]!;
        try { await uploadOne(slug, file); }
        catch (x) { errs.append(el('p', { class: 'err', text: `${file.name}: ${errText(x)}` })); }
        prog.value = ++done; line.textContent = `${done} von ${files.length} hochgeladen`;
      }
    };
    await Promise.all([worker(), worker(), worker()]); // drei Uploads gleichzeitig
    window.onbeforeunload = null;
    images = (await api<Gallery>(gPath(slug))).images;
    const first = images[0];
    if (!coverName && first) {
      coverName = first.n;
      await api(gPath(slug), { method: 'PATCH', json: { cover: coverName } });
    }
    line.textContent = `Fertig: ${done} von ${files.length}.`;
    drawThumbs();
  }

  const del = el('button', { class: 'btn btn-danger', type: 'button', text: 'Galerie komplett löschen', on: { click: async () => {
    if (prompt(`Zum Löschen den Titel eintippen:\n${g.title}`) !== g.title) return;
    await api(gPath(slug), { method: 'DELETE' });
    location.hash = '#/';
  } } });

  view.replaceChildren(el('a', { class: 'back', href: '#/', text: '‹ Alle Galerien' }), head, settings, leadsCard(slug), coverCard,
    el('div', { class: 'adm-card' }, el('h2', { text: 'Bilder' }), counter, drop, status), thumbs,
    el('div', { class: 'adm-card' }, el('h2', { text: 'Gefahrenzone' }), del));
}

// ---------- Upload eines Bildes ----------
function cleanName(n: string): string {
  let s = n.normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, '_').replace(/[^A-Za-z0-9._-]/g, '');
  s = s.replace(/\.jpeg$/i, '.jpg');
  if (!/\.jpg$/i.test(s)) s += '.jpg';
  if (!/^[A-Za-z0-9]/.test(s)) s = `B${s}`;
  return s.slice(-150);
}
async function uploadOne(slug: string, file: File): Promise<void> {
  const name = cleanName(file.name);
  const buf = await file.arrayBuffer();
  const crc = crc32(new Uint8Array(buf)).toString(16).padStart(8, '0');
  const taken = takenFromJpeg(buf); // Aufnahmezeit, damit die Reihenfolge stimmt
  const bmp = await createImageBitmap(file);
  const { width: w, height: h } = bmp;
  const t = await resize(bmp, 800, 0.8);
  const m = await resize(bmp, 2048, 0.86);
  bmp.close();
  const base = `${gPath(slug)}/img`;
  await api(`${base}/o/${encodeURIComponent(name)}`, { method: 'PUT', body: buf, headers: { 'content-type': 'image/jpeg', 'x-crc32': crc, 'x-width': String(w), 'x-height': String(h), 'x-taken': taken } });
  await api(`${base}/m/${encodeURIComponent(name)}`, { method: 'PUT', body: m, headers: { 'content-type': 'image/jpeg' } });
  await api(`${base}/t/${encodeURIComponent(name)}`, { method: 'PUT', body: t, headers: { 'content-type': 'image/jpeg' } });
}
function resize(bmp: ImageBitmap, max: number, q: number): Promise<Blob> {
  const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
  const ctx = c.getContext('2d');
  if (!ctx) return Promise.reject(new Error('Vorschau fehlgeschlagen'));
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Vorschau fehlgeschlagen'))), 'image/jpeg', q));
}
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(u8: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// ---------- E-Mails (pro Galerie) ----------
function leadsCard(slug: string): HTMLElement {
  const card = el('div', { class: 'adm-card' }, el('h2', { text: 'E-Mail-Adressen' }), el('p', { class: 'hint', text: 'Lädt …' }));
  void (async () => {
    try {
      const ls = await api<Lead[]>(`leads?g=${encodeURIComponent(slug)}`);
      if (!ls.length) { card.replaceChildren(el('h2', { text: 'E-Mail-Adressen' }), el('p', { class: 'hint', text: 'Noch niemand hat bei dieser Galerie eine E-Mail eingegeben.' })); return; }
      const unique = [...new Set(ls.map((l) => l.email))];
      const copy = el('button', { class: 'btn btn-ghost btn-small', type: 'button', text: `Alle ${unique.length} kopieren`, on: { click: async () => {
        try { await navigator.clipboard.writeText(unique.join(', ')); copy.textContent = 'Kopiert ✓'; } catch { prompt('E-Mail-Adressen:', unique.join(', ')); }
      } } });
      const csv = ['Datum;Art;E-Mail', ...ls.map((l) => [l.when, l.kind, l.email].join(';'))].join('\n');
      const dl = el('a', { class: 'btn btn-ghost btn-small', download: `emails-${slug}.csv`, href: URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv' })), text: 'Als CSV (Excel)' });
      card.replaceChildren(el('h2', { text: `E-Mail-Adressen (${unique.length})` }), el('div', { class: 'adm-row' }, copy, dl),
        el('table', {}, el('thead', {}, el('tr', {}, ...['Datum', 'Art', 'E-Mail'].map((t) => el('th', { text: t })))),
          el('tbody', {}, ...ls.map((l) => el('tr', {}, el('td', { text: new Date(l.when).toLocaleString('de-DE') }), el('td', { text: l.kind }), el('td', { text: l.email }))))));
    } catch (e) { if (errText(e) !== '401') card.append(el('p', { class: 'err', text: errText(e) })); }
  })();
  return card;
}

void route();
