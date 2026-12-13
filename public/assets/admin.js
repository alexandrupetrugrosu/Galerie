// Galerie-Verwaltung: Galerien anlegen, einstellen, Bilder hochladen, E-Mails ansehen
(() => {
  const $ = (s) => document.querySelector(s);
  const view = $('#view');
  const store = {
    get() { try { return localStorage.getItem('galerieAdmin') || ''; } catch { return ''; } },
    set(v) { try { v ? localStorage.setItem('galerieAdmin', v) : localStorage.removeItem('galerieAdmin'); } catch {} },
  };
  let token = store.get();

  const el = (tag, attrs = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'on') for (const [ev, fn] of Object.entries(v)) e.addEventListener(ev, fn);
      else if (k === 'text') e.textContent = v;
      else if (k === 'value') e.value = v;
      else if (k === 'checked') e.checked = !!v;
      else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
    }
    e.append(...kids.filter(Boolean));
    return e;
  };
  const fmt = (iso) => iso ? iso.split('-').reverse().join('.') : 'ohne Datum';

  async function api(path, opts = {}) {
    const r = await fetch(`/api/admin/${path}`, {
      ...opts,
      headers: { authorization: `Bearer ${token}`, ...(opts.json ? { 'content-type': 'application/json' } : {}), ...(opts.headers || {}) },
      body: opts.json ? JSON.stringify(opts.json) : opts.body,
    });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) { token = ''; store.set(''); showLogin('Bitte neu anmelden.'); throw new Error('401'); }
    if (!r.ok) throw new Error(j.error || `Fehler ${r.status}`);
    return j;
  }

  // ---------- Anmelden ----------
  function showLogin(msg) {
    view.replaceChildren();
    $('#login').hidden = false; $('#logout').hidden = true;
    const e = $('#loginErr'); e.hidden = !msg; e.textContent = msg || '';
    $('#tok').focus();
  }
  $('#login').addEventListener('submit', async (e) => {
    e.preventDefault();
    token = $('#tok').value.trim();
    try { await api('galleries'); store.set(token); $('#login').hidden = true; route(); }
    catch (x) { if (x.message !== '401') showLogin(x.message); }
  });
  $('#logout').addEventListener('click', () => { token = ''; store.set(''); showLogin(); });

  // ---------- Seiten ----------
  async function route() {
    if (!token) return showLogin();
    $('#login').hidden = true; $('#logout').hidden = false;
    const h = location.hash.slice(1);
    try {
      if (h.startsWith('/g/')) await editPage(decodeURIComponent(h.slice(3)));
      else if (h === '/neu') newPage();
      else if (h === '/emails') await leadsPage();
      else await listPage();
    } catch (x) { if (x.message !== '401') view.replaceChildren(el('p', { class: 'err', text: x.message })); }
  }
  window.addEventListener('hashchange', route);

  async function listPage() {
    const gs = await api('galleries');
    const today = new Date().toISOString().slice(0, 10);
    view.replaceChildren(
      el('div', { class: 'adm-row' }, el('h1', { text: 'Galerien' })),
      el('div', { class: 'adm-row' },
        el('a', { class: 'btn', href: '#/neu', text: 'Neue Galerie' }),
        el('a', { class: 'btn btn-ghost', href: '#/emails', text: 'E-Mail-Adressen' })),
      gs.length ? el('ul', { class: 'list' }, ...gs.map((g) => el('li', {}, el('a', { href: `#/g/${encodeURIComponent(g.slug)}` },
        el('span', { class: 'd', text: fmt(g.date) }), el('span', { class: 't', text: g.title || g.slug }),
        el('span', { class: 'tags' },
          g.hidden ? el('span', { class: 'tag', text: 'versteckt' }) : el('span', { class: 'tag', text: 'öffentlich' }),
          g.locked && el('span', { class: 'tag', text: 'Passwort' }),
          g.external && el('span', { class: 'tag', text: 'extern' }),
          g.reduced && el('span', { class: 'tag', text: 'Webgröße' }),
          g.expires && el('span', { class: `tag${g.expires <= today ? ' warn' : ''}`, text: `löscht sich ${fmt(g.expires)}` }))))))
        : el('p', { text: 'Noch keine Galerie. Leg die erste an.' }));
  }

  function newPage() {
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
        const g = await api('galleries', { method: 'POST', json: { title: title.value, date: date.value, venue: venue.value, hidden: true } });
        location.hash = `#/g/${encodeURIComponent(g.slug)}`;
      } catch (x) { err.textContent = x.message; err.hidden = false; }
    });
    view.replaceChildren(el('a', { class: 'back', href: '#/', text: '‹ Alle Galerien' }), form);
    title.focus();
  }

  async function editPage(slug) {
    const g = await api(`g/${encodeURIComponent(slug)}`);
    const link = `${location.origin}/${g.slug}/`;
    const f = {
      title: el('input', { type: 'text', value: g.title || '' }),
      date: el('input', { type: 'date', value: g.date || '' }),
      venue: el('input', { type: 'text', value: g.venue || '' }),
      note: el('textarea', { value: g.note || '', placeholder: 'Optional, z. B. „Mannschaftsfoto kommt morgen“' }),
      hidden: el('input', { type: 'checkbox', checked: g.hidden }),
      password: el('input', { type: 'text', value: g.password || '', placeholder: 'leer = kein Passwort', autocomplete: 'off' }),
      gateView: el('input', { type: 'checkbox', checked: g.gateView }),
      gateDownload: el('input', { type: 'checkbox', checked: g.gateDownload }),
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
      f.downloadCode.value = String(crypto.getRandomValues(new Uint32Array(1))[0] % 10000).padStart(4, '0');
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
        await api(`g/${encodeURIComponent(slug)}`, { method: 'PATCH', json: {
          title: f.title.value, date: f.date.value, venue: f.venue.value, note: f.note.value, hidden: f.hidden.checked,
          password: f.password.value, gateView: f.gateView.checked, gateDownload: f.gateDownload.checked, downloadCode: f.downloadCode.value,
          external: f.external.value, expires: f.expires.value,
        } });
        saved.textContent = 'Gespeichert.'; saved.hidden = false;
      } catch (x) { err.textContent = x.message; err.hidden = false; }
    });

    const copy = el('button', { class: 'btn btn-ghost', type: 'button', text: 'Link kopieren', on: { click: async () => {
      try { await navigator.clipboard.writeText(link); copy.textContent = 'Kopiert ✓'; } catch { prompt('Link:', link); }
    } } });
    // Fertige Nachricht fürs Team: Link und PIN in einem
    const teamText = () => `Eure Bilder sind online: ${link}${f.downloadCode.value.trim() ? `\nDownload-PIN: ${f.downloadCode.value.trim()}` : ''}`;
    const copyTeam = el('button', { class: 'btn btn-ghost', type: 'button', text: 'Link + PIN kopieren', on: { click: async () => {
      try { await navigator.clipboard.writeText(teamText()); copyTeam.textContent = 'Kopiert ✓'; } catch { prompt('Nachricht:', teamText()); }
    } } });
    const share = navigator.share && el('button', { class: 'btn btn-ghost', type: 'button', text: 'Link + PIN teilen', on: { click: () => navigator.share({ text: teamText(), title: g.title }).catch(() => {}) } });
    const head = el('div', { class: 'adm-card' },
      el('h1', { text: g.title || g.slug }),
      el('p', { class: 'hint', text: link }),
      el('div', { class: 'adm-row' }, el('a', { class: 'btn', href: link, target: '_blank', text: 'Galerie öffnen' }), copy, copyTeam, share));

    // Bilder
    const thumbs = el('div', { class: 'thumbs' });
    const counter = el('p', { class: 'hint' });
    let images = g.images, coverName = g.cover;
    let coverPos = g.coverPos || '50 50';
    // Titelbild + Bildmitte wählen
    const cvImg = el('img', { alt: '' });
    const cvDot = el('span', { class: 'cv-dot' });
    const cvPick = el('div', { class: 'cv-pick' }, cvImg, cvDot);
    const cvPrev = el('img', { class: 'cv-prev', alt: '' });
    const cvMsg = el('p', { class: 'hint' });
    const coverCard = el('div', { class: 'adm-card' },
      el('h2', { text: 'Titelbild' }),
      el('p', { class: 'hint', text: 'Bild unten mit „Als Titelbild“ wählen. Dann hier auf die Stelle tippen, die in der Übersicht sichtbar bleiben soll (z. B. das Gesicht).' }),
      el('div', { class: 'cv-wrap' }, cvPick, el('div', {}, el('p', { class: 'hint', text: 'So sieht die Karte aus:' }), cvPrev)), cvMsg);
    function drawCover() {
      coverCard.hidden = !coverName;
      if (!coverName) return;
      const src = `/i/${encodeURIComponent(slug)}/m/${encodeURIComponent(coverName)}`;
      if (cvImg.getAttribute('src') !== src) { cvImg.src = src; cvPrev.src = `/i/${encodeURIComponent(slug)}/t/${encodeURIComponent(coverName)}`; }
      const [x, y] = coverPos.split(' ');
      cvDot.style.left = `${x}%`; cvDot.style.top = `${y}%`;
      cvPrev.style.objectPosition = `${x}% ${y}%`;
    }
    cvPick.addEventListener('click', async (e) => {
      const r = cvImg.getBoundingClientRect();
      const x = Math.round(Math.min(100, Math.max(0, (e.clientX - r.left) / r.width * 100)));
      const y = Math.round(Math.min(100, Math.max(0, (e.clientY - r.top) / r.height * 100)));
      coverPos = `${x} ${y}`; drawCover();
      try { await api(`g/${encodeURIComponent(slug)}`, { method: 'PATCH', json: { coverPos } }); cvMsg.textContent = 'Bildmitte gespeichert.'; }
      catch (x2) { cvMsg.textContent = x2.message; }
    });
    let drawThumbs = function () {
      counter.textContent = `${images.length} Bilder, ${(images.reduce((s, i) => s + i.s, 0) / 1e9).toFixed(2).replace('.', ',')} GB${images.some((i) => !i.c) ? ' – Achtung: einige ohne Prüfsumme (ZIP geht dann nicht)' : ''}`;
      thumbs.replaceChildren(...images.map((im) => {
        const fig = el('figure', { class: im.n === coverName ? 'is-cover' : '' },
          el('img', { src: `/i/${encodeURIComponent(slug)}/t/${encodeURIComponent(im.n)}`, alt: '', loading: 'lazy' }),
          el('figcaption', {}, el('span', { text: im.n }),
            el('button', { type: 'button', text: im.n === coverName ? 'Titelbild' : 'Als Titelbild', on: { click: async () => {
              await api(`g/${encodeURIComponent(slug)}`, { method: 'PATCH', json: { cover: im.n, coverPos: '50 50' } }); coverName = im.n; coverPos = '50 50'; drawThumbs();
            } } }),
            el('button', { type: 'button', text: 'Löschen', on: { click: async () => {
              if (!confirm(`${im.n} löschen?`)) return;
              await api(`g/${encodeURIComponent(slug)}/img/${encodeURIComponent(im.n)}`, { method: 'DELETE' });
              images = images.filter((x) => x.n !== im.n); if (coverName === im.n) coverName = ''; drawThumbs();
            } } })));
        return fig;
      }));
    };
    drawThumbs();
    const _draw = drawThumbs;
    drawThumbs = () => { _draw(); drawCover(); };
    drawCover();
    const status = el('div', { class: 'up-status', 'aria-live': 'polite' });
    const input = el('input', { type: 'file', accept: 'image/jpeg', multiple: true, id: 'files', class: 'sr' });
    const drop = el('div', { class: 'drop' },
      el('p', {}, 'JPGs aus Lightroom hierher ziehen oder '),
      el('label', { for: 'files', class: 'btn' }, 'Bilder auswählen'), input,
      el('p', { class: 'hint', text: 'Gleicher Dateiname = Bild wird ersetzt. Vorschaubilder werden hier im Browser erzeugt.' }));
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); startUpload([...e.dataTransfer.files]); });
    input.addEventListener('change', () => { startUpload([...input.files]); input.value = ''; });

    async function startUpload(files) {
      files = files.filter((f) => /\.jpe?g$/i.test(f.name) || f.type === 'image/jpeg');
      if (!files.length) return;
      const prog = el('progress', { max: files.length, value: 0 });
      const line = el('p', { text: `0 von ${files.length} hochgeladen` });
      const errs = el('div');
      status.replaceChildren(line, prog, errs);
      let done = 0, next = 0;
      window.onbeforeunload = () => 'Upload läuft noch';
      const worker = async () => {
        while (next < files.length) {
          const file = files[next++];
          try { await uploadOne(slug, file); }
          catch (x) { errs.append(el('p', { class: 'err', text: `${file.name}: ${x.message}` })); }
          prog.value = ++done; line.textContent = `${done} von ${files.length} hochgeladen`;
        }
      };
      await Promise.all([worker(), worker(), worker()]);
      window.onbeforeunload = null;
      const fresh = await api(`g/${encodeURIComponent(slug)}`);
      images = fresh.images;
      if (!coverName && images.length) {
        coverName = images[0].n;
        await api(`g/${encodeURIComponent(slug)}`, { method: 'PATCH', json: { cover: coverName } });
      }
      line.textContent = `Fertig: ${done} von ${files.length}.`;
      drawThumbs();
    }

    const del = el('button', { class: 'btn btn-danger', type: 'button', text: 'Galerie komplett löschen', on: { click: async () => {
      if (prompt(`Zum Löschen den Titel eintippen:\n${g.title}`) !== g.title) return;
      await api(`g/${encodeURIComponent(slug)}`, { method: 'DELETE' });
      location.hash = '#/';
    } } });

    view.replaceChildren(el('a', { class: 'back', href: '#/', text: '‹ Alle Galerien' }), head, settings, coverCard,
      el('div', { class: 'adm-card' }, el('h2', { text: 'Bilder' }), counter, drop, status), thumbs,
      el('div', { class: 'adm-card' }, el('h2', { text: 'Gefahrenzone' }), del));
  }

  // ---------- Upload eines Bildes ----------
  const cleanName = (n) => {
    let s = n.normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, '_').replace(/[^A-Za-z0-9._-]/g, '');
    s = s.replace(/\.jpeg$/i, '.jpg');
    if (!/\.jpg$/i.test(s)) s += '.jpg';
    if (!/^[A-Za-z0-9]/.test(s)) s = `B${s}`;
    return s.slice(-150);
  };
  async function uploadOne(slug, file) {
    const name = cleanName(file.name);
    const buf = await file.arrayBuffer();
    const crc = crc32(new Uint8Array(buf)).toString(16).padStart(8, '0');
    const bmp = await createImageBitmap(file);
    const w = bmp.width, h = bmp.height;
    const t = await resize(bmp, 800, 0.8);
    const m = await resize(bmp, 2048, 0.86);
    bmp.close?.();
    const base = `g/${encodeURIComponent(slug)}/img`;
    await api(`${base}/o/${encodeURIComponent(name)}`, { method: 'PUT', body: buf, headers: { 'content-type': 'image/jpeg', 'x-crc32': crc, 'x-width': w, 'x-height': h } });
    await api(`${base}/m/${encodeURIComponent(name)}`, { method: 'PUT', body: m, headers: { 'content-type': 'image/jpeg' } });
    await api(`${base}/t/${encodeURIComponent(name)}`, { method: 'PUT', body: t, headers: { 'content-type': 'image/jpeg' } });
  }
  function resize(bmp, max, q) {
    const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0, c.width, c.height);
    return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Vorschau fehlgeschlagen'))), 'image/jpeg', q));
  }
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  function crc32(u8) {
    let c = 0xffffffff;
    for (let i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  // ---------- E-Mails ----------
  async function leadsPage() {
    const ls = await api('leads');
    const csv = ['Datum;Galerie;Art;E-Mail', ...ls.map((l) => [l.when, l.gallery, l.kind, l.email].join(';'))].join('\n');
    const dl = el('a', { class: 'btn btn-ghost', download: 'galerie-emails.csv', href: URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' })), text: 'Als CSV (Excel)' });
    view.replaceChildren(el('a', { class: 'back', href: '#/', text: '‹ Alle Galerien' }), el('h1', { text: 'E-Mail-Adressen' }), el('div', { class: 'adm-row' }, dl),
      ls.length ? el('table', {}, el('thead', {}, el('tr', {}, ...['Datum', 'Galerie', 'Art', 'E-Mail'].map((t) => el('th', { text: t })))),
        el('tbody', {}, ...ls.map((l) => el('tr', {}, el('td', { text: new Date(l.when).toLocaleString('de-DE') }), el('td', { text: l.gallery }), el('td', { text: l.kind }), el('td', { text: l.email })))))
        : el('p', { text: 'Noch keine Einträge.' }));
  }

  route();
})();
