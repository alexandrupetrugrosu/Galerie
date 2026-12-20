// Galerie-Ansicht: Raster, Großansicht, Auswahl, Favoriten, ZIP, „In Fotos speichern“
import { formatSize, zipParts, type PageData } from '../shared';
import { byId, el, errText, keepFocus } from './dom';

type Img = PageData['images'][number];

const D: PageData = JSON.parse(byId('data').textContent || '{}');
const app = byId('app');
const imgs = D.images;
const SHARE_BATCH = 10; // so viele Originale auf einmal ans iPhone geben (Speicher)
// „In Fotos/Galerie speichern“ (Teilen-Menü) nur auf Touch-Geräten (iPhone, iPad, Android); am PC wird heruntergeladen.
const canShareFiles = (() => {
  try {
    if (!window.matchMedia('(pointer: coarse)').matches) return false;
    return !!navigator.canShare && navigator.canShare({ files: [new File([''], 'x.jpg', { type: 'image/jpeg' })] });
  } catch { return false; }
})();
const saveTo = /Android/i.test(navigator.userAgent) ? 'Galerie' : 'Fotos';
const src = (size: 't' | 'm' | 'o', n: string) => `/i/${encodeURIComponent(D.slug)}/${size}/${encodeURIComponent(n)}`;

/** Schickt JSON an die Galerie-API und wirft bei Fehlern den Text vom Server. */
async function post(path: 'email' | 'code', body: unknown): Promise<void> {
  const r = await fetch(`/api/g/${encodeURIComponent(D.slug)}/${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const j: { error?: string } = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Hat nicht geklappt.');
}

// ---------- E-Mail-Abfrage ----------
function emailForm(kind: 'ansehen' | 'download', onDone: () => void, inModal = false): HTMLFormElement {
  const input = el('input', { type: 'email', id: 'mail', name: 'email', autocomplete: 'email', required: true, inputmode: 'email' });
  const err = el('p', { class: 'err', role: 'alert', hidden: true });
  const btn = el('button', { class: 'btn', type: 'submit', text: kind === 'download' ? 'Weiter zum Download' : 'Galerie öffnen' });
  const form = el('form', { class: inModal ? '' : 'gate-box', novalidate: true },
    el('label', { for: 'mail', text: 'Deine E-Mail-Adresse' }), input, err,
    el('p', { class: 'small' }, 'Ich speichere die Adresse nur, um zu sehen, wer die Galerie nutzt. Keine Werbung. ',
      el('a', { href: D.privacy, text: 'Datenschutz' })),
    btn);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    btn.disabled = true; err.hidden = true;
    try { await post('email', { email: input.value, kind }); onDone(); }
    catch (x) { err.textContent = errText(x); err.hidden = false; btn.disabled = false; }
  });
  return form;
}

function main(): void {
  if (!D.view) {
    app.append(emailForm('ansehen', () => location.reload()));
    return;
  }
  if (!imgs.length) {
    app.append(el('p', { class: 'g-head', text: 'Die Bilder kommen gleich. Schau in ein paar Minuten nochmal vorbei.' }));
    return;
  }

  // ---------- Dialog ----------
  const modal = el('div', { class: 'modal', hidden: true, role: 'dialog', 'aria-modal': 'true' });
  const box = el('div', { class: 'modal-box' });
  modal.append(box);
  modal.addEventListener('click', (e) => { if (e.target === modal && !modal.dataset.busy) closeModal(); });
  document.body.append(modal);
  function openModal(title: string, ...content: Node[]): void {
    box.replaceChildren(el('h2', { text: title }), ...content);
    modal.hidden = false;
    (box.querySelector<HTMLElement>('input, button:not([data-cancel])') || box).focus();
  }
  function closeModal(): void { modal.hidden = true; delete modal.dataset.busy; }
  const cancelBtn = (label = 'Schließen', onClick: () => void = closeModal) =>
    el('button', { class: 'btn btn-ghost', type: 'button', 'data-cancel': true, text: label, on: { click: onClick } });

  // Download-PIN abfragen
  function codeForm(onDone: () => void): HTMLFormElement {
    const input = el('input', { type: 'text', id: 'code', name: 'code', class: 'pin', inputmode: 'numeric', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', maxlength: '12', required: true });
    const err = el('p', { class: 'err', role: 'alert', hidden: true });
    const btn = el('button', { class: 'btn', type: 'submit', text: 'Weiter zum Download' });
    const form = el('form', { class: 'pin-form', novalidate: true }, el('label', { for: 'code', text: 'Download-PIN' }), input, err, btn);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      btn.disabled = true; err.hidden = true;
      try { await post('code', { code: input.value }); onDone(); }
      catch (x) { err.textContent = errText(x); err.hidden = false; btn.disabled = false; input.select(); }
    });
    return form;
  }

  // Vor jedem Download ggf. E-Mail und Download-PIN abfragen
  function needDownload(then: () => void): void {
    if (D.download) return then();
    if (D.needMail) {
      return openModal('Kurz deine E-Mail', el('p', { text: 'Vor dem Download brauche ich einmal deine E-Mail-Adresse.' }),
        emailForm('download', () => { D.needMail = false; if (!D.needCode) D.download = true; closeModal(); needDownload(then); }, true), cancelBtn('Abbrechen'));
    }
    if (D.needCode) {
      return openModal('Download-PIN', el('p', { text: 'Ansehen ist frei. Zum Herunterladen brauchst du die PIN von deinem Team.' }),
        codeForm(() => { D.needCode = false; D.download = true; closeModal(); then(); }), cancelBtn('Abbrechen'));
    }
    D.download = true; then();
  }

  // ---------- ZIP ----------
  const sizeOf = (list: Img[]) => formatSize(list.reduce((s, x) => s + x.s, 0));
  function zipDialog(list: Img[], all: boolean): void {
    needDownload(() => {
      const parts = zipParts(list, D.zipMaxFiles);
      const q = all ? '' : `n=${encodeURIComponent(list.map((i) => i.n).join(','))}&`;
      const link = (p: Img[], i: number) => el('a', { class: 'btn', href: `/z/${encodeURIComponent(D.slug)}.zip?${q}teil=${i + 1}`, download: true },
        parts.length > 1 ? `Teil ${i + 1}: ${p.length} Bilder, ${sizeOf(p)}` : `ZIP laden (${sizeOf(p)})`);
      if (parts.length === 1) { location.href = link(parts[0]!, 0).href; return; }
      openModal('Download in mehreren Teilen',
        el('p', { text: `Die Bilder sind für den Download in ${parts.length} ZIP-Dateien aufgeteilt (ein ZIP ist ein Ordner mit allen Bildern, den du am PC entpackst). Lade sie nacheinander.` }),
        el('ul', { class: 'parts' }, ...parts.map((p, i) => el('li', {}, link(p, i)))),
        el('div', { class: 'modal-actions' }, cancelBtn()));
    });
  }

  // ---------- In Fotos speichern (iPhone/Android: Teilen-Menü) ----------
  function shareFlow(list: Img[]): void {
    needDownload(async () => {
      const batches: Img[][] = [];
      for (let i = 0; i < list.length; i += SHARE_BATCH) batches.push(list.slice(i, i + SHARE_BATCH));
      for (let b = 0; b < batches.length; b++) {
        if (!(await shareBatch(batches[b]!, b, batches.length))) return;
      }
      closeModal();
    });
  }
  function shareBatch(batch: Img[], b: number, nb: number): Promise<boolean> {
    return new Promise((resolve) => {
      const abort = () => { closeModal(); resolve(false); };
      const prog = el('progress', { max: batch.length, value: 0 });
      const info = el('p', { text: `Bilder werden geladen: 0 von ${batch.length}` });
      const label = nb > 1 ? `Runde ${b + 1} von ${nb}` : `In ${saveTo} speichern`;
      modal.dataset.busy = '1';
      openModal(label, info, prog, el('div', { class: 'modal-actions' }, cancelBtn('Abbrechen', abort)));
      (async () => {
        const files: File[] = [];
        try {
          for (const im of batch) {
            const r = await fetch(src('o', im.n));
            if (!r.ok) throw new Error();
            files.push(new File([await r.blob()], im.n, { type: 'image/jpeg' }));
            prog.value = files.length;
            info.textContent = `Bilder werden geladen: ${files.length} von ${batch.length}`;
          }
        } catch {
          delete modal.dataset.busy;
          openModal('Hat nicht geklappt', el('p', { text: 'Ein Bild konnte nicht geladen werden. Prüf die Verbindung und versuch es nochmal.' }), el('div', { class: 'modal-actions' }, cancelBtn()));
          return resolve(false);
        }
        if (modal.hidden) return; // abgebrochen
        delete modal.dataset.busy;
        // Teilen braucht einen frischen Tipp, deshalb zweiter Knopf
        const go = el('button', { class: 'btn', type: 'button', text: `${batch.length} Bilder in ${saveTo} speichern` });
        go.addEventListener('click', async () => {
          try { await navigator.share({ files }); resolve(true); }
          catch (e) {
            closeModal();
            if (!(e instanceof DOMException && e.name === 'AbortError')) zipDialog(batch, false);
            resolve(false);
          }
        });
        openModal(label, el('p', { text: 'Fertig geladen. Tipp unten im Menü auf „Bilder sichern“.' }),
          el('div', { class: 'modal-actions' }, cancelBtn('Abbrechen', abort), go));
      })();
    });
  }

  function downloadOne(im: Img): void {
    if (canShareFiles) return shareFlow([im]);
    needDownload(() => {
      const a = el('a', { href: `${src('o', im.n)}?dl=1`, download: im.n });
      document.body.append(a); a.click(); a.remove();
    });
  }

  // ---------- Favoriten (nur in diesem Browser gespeichert) ----------
  const favKey = `fav:${D.slug}`;
  const stored: unknown = (() => { try { return JSON.parse(localStorage.getItem(favKey) || '[]'); } catch { return []; } })();
  const favs = new Set((Array.isArray(stored) ? stored : []).filter((n): n is string => imgs.some((i) => i.n === n)));
  const saveFavs = () => { try { localStorage.setItem(favKey, JSON.stringify([...favs])); } catch { /* privates Fenster */ } };
  const num = (i: number) => String(i + 1).padStart(3, '0');

  // ---------- Leiste ----------
  const selected = new Set<string>();
  const count = el('span', { class: 'count', 'aria-live': 'polite' });
  const bar = el('div', { class: 'bar' });
  const grid = el('div', { class: 'grid' });
  let selecting = false;
  let onlyFavs = false;
  const narrow = matchMedia('(max-width: 600px)');
  const shown = () => (onlyFavs ? imgs.filter((i) => favs.has(i.n)) : imgs);

  function tabs(): HTMLElement {
    const tab = (label: string, n: number, on: boolean) => el('button', { class: 'tab', type: 'button', 'aria-pressed': String(onlyFavs === on), on: { click: () => { onlyFavs = on; applyFilter(); renderBar(); } } },
      label, el('span', { class: 'tab-n', text: String(n) }));
    return el('div', { class: 'tabs', role: 'group', 'aria-label': 'Ansicht' }, tab('Alle', imgs.length, false), tab('Favoriten', favs.size, true));
  }

  function renderBar(): void {
    bar.classList.toggle('selecting', selecting);
    grid.classList.toggle('selecting', selecting);
    if (!selecting) {
      const list = shown();
      count.textContent = onlyFavs ? (favs.size ? '' : 'Tipp auf das Herz, um Bilder zu merken') : '';
      bar.replaceChildren(tabs(), count,
        el('button', { class: 'btn btn-ghost', type: 'button', text: 'Bilder auswählen', disabled: !list.length, on: { click: () => { selecting = true; renderBar(); } } }),
        onlyFavs
          ? el('button', { class: 'btn', type: 'button', disabled: !list.length, text: 'Favoriten herunterladen', on: { click: () => (canShareFiles ? shareFlow(list) : zipDialog(list, false)) } })
          : el('button', { class: 'btn bar-dl', type: 'button', text: narrow.matches ? 'Alle laden' : 'Alle herunterladen', 'aria-label': 'Alle herunterladen', on: { click: () => zipDialog(imgs, true) } }));
      return;
    }
    const list = imgs.filter((i) => selected.has(i.n));
    count.textContent = list.length ? `${list.length} ausgewählt` : 'Tippe Bilder an, um sie auszuwählen';
    const vis = shown();
    const allSel = vis.length > 0 && vis.every((i) => selected.has(i.n));
    const buttons: (HTMLElement | false)[] = [count,
      el('button', { class: 'btn btn-ghost btn-small', type: 'button', text: allSel ? 'Alle abwählen' : 'Alle auswählen', on: { click: () => { if (allSel) selected.clear(); else vis.forEach((i) => selected.add(i.n)); syncTiles(); renderBar(); } } }),
      el('button', { class: 'btn btn-ghost btn-small', type: 'button', disabled: !list.length, text: 'Als Favoriten merken', on: { click: () => { list.forEach((i) => favs.add(i.n)); saveFavs(); syncTiles(); renderBar(); } } }),
      canShareFiles && el('button', { class: 'btn btn-small', type: 'button', disabled: !list.length, text: `In ${saveTo} speichern`, on: { click: () => shareFlow(list) } }),
      el('button', { class: canShareFiles ? 'btn btn-ghost btn-small' : 'btn btn-small', type: 'button', disabled: !list.length, text: canShareFiles ? 'Als ZIP-Datei' : 'Auswahl herunterladen (ZIP)', on: { click: () => zipDialog(list, false) } }),
      el('button', { class: 'btn btn-ghost btn-small', type: 'button', text: 'Auswahl beenden', on: { click: () => { selecting = false; selected.clear(); syncTiles(); renderBar(); } } })];
    bar.replaceChildren(...buttons.filter((x): x is HTMLElement => !!x));
  }

  // Herz-Symbol (Umriss bzw. gefüllt per CSS)
  const heart = (): SVGSVGElement => {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', 'M12 20.5s-7.5-4.6-9.4-9.1C1.3 8.2 3.2 4.5 6.9 4.5c2 0 3.6 1.1 5.1 3 1.5-1.9 3.1-3 5.1-3 3.7 0 5.6 3.7 4.3 6.9-1.9 4.5-9.4 9.1-9.4 9.1z');
    svg.append(p);
    return svg;
  };
  function toggleFav(n: string): void {
    if (favs.has(n)) favs.delete(n); else favs.add(n);
    saveFavs(); syncTiles(); if (onlyFavs) applyFilter(); renderBar();
  }

  // ---------- Raster ----------
  interface Tile { box: HTMLDivElement; open: HTMLButtonElement; fav: HTMLButtonElement }
  const tiles: Tile[] = imgs.map((im, i) => {
    const open = el('button', { class: 'tile-open', type: 'button', 'aria-label': `Bild ${num(i)} öffnen`, 'aria-pressed': 'false' },
      el('img', { src: src('t', im.n), alt: '', loading: i < 12 ? 'eager' : 'lazy', decoding: 'async', width: im.w || null, height: im.h || null }),
      el('span', { class: 'check', 'aria-hidden': 'true' }));
    const fav = el('button', { class: 'fav', type: 'button', 'aria-label': `Bild ${num(i)} als Favorit merken`, 'aria-pressed': 'false', on: { click: () => toggleFav(im.n) } }, heart());
    const box = el('div', { class: 'tile' }, open, el('span', { class: 'num', 'aria-hidden': 'true', text: num(i) }), fav);
    box.style.setProperty('--r', im.w && im.h ? (im.w / im.h).toFixed(3) : '1.5');
    open.addEventListener('click', () => {
      if (selecting) {
        if (selected.has(im.n)) selected.delete(im.n); else selected.add(im.n);
        syncTiles(); renderBar();
      } else openLb(i);
    });
    return { box, open, fav };
  });
  function syncTiles(): void {
    tiles.forEach((t, i) => {
      const n = imgs[i]!.n;
      t.open.setAttribute('aria-pressed', String(selected.has(n)));
      t.fav.setAttribute('aria-pressed', String(favs.has(n)));
    });
    if (!lb.hidden) showLb();
  }
  function applyFilter(): void { tiles.forEach((t, i) => { t.box.hidden = onlyFavs && !favs.has(imgs[i]!.n); }); }
  grid.append(...tiles.map((t) => t.box));

  // ---------- Großansicht ----------
  let cur = 0;
  let lastFocus: HTMLElement | null = null;
  const curImg = () => imgs[cur]!;
  const lbImg = el('img', { alt: '' });
  const lbBig = el('img', { alt: '', class: 'lb-big' });
  const lbCount = el('span');
  const lbSel = el('button', { class: 'btn btn-ghost', type: 'button' });
  const lbFav = el('button', { class: 'btn btn-ghost lb-fav', type: 'button', 'aria-pressed': 'false', on: { click: () => toggleFav(curImg().n) } }, heart(), el('span', { text: 'Favorit' }));
  const lb = el('div', { class: 'lb', hidden: true, role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Großansicht' },
    el('div', { class: 'lb-top' }, lbCount, el('button', { class: 'icon-btn', type: 'button', text: 'Schließen ✕', on: { click: closeLb } })),
    el('div', { class: 'lb-stage' }, lbImg, lbBig,
      el('button', { class: 'lb-nav lb-prev', type: 'button', 'aria-label': 'Vorheriges Bild', text: '‹', on: { click: () => step(-1) } }),
      el('button', { class: 'lb-nav lb-next', type: 'button', 'aria-label': 'Nächstes Bild', text: '›', on: { click: () => step(1) } })),
    el('div', { class: 'lb-bottom' },
      el('button', { class: 'btn', type: 'button', text: canShareFiles ? `In ${saveTo} speichern` : 'Herunterladen', on: { click: () => downloadOne(curImg()) } }),
      lbFav, lbSel));
  document.body.append(lb);
  lbSel.addEventListener('click', () => {
    const n = curImg().n;
    if (selected.has(n)) selected.delete(n); else selected.add(n);
    if (selected.size) selecting = true;
    syncTiles(); renderBar(); showLb();
  });
  function showLb(): void {
    const im = curImg();
    // Erst das kleine Vorschaubild (aus der Übersicht schon geladen), das große Bild wird im Hintergrund
    // fertig geladen und entschlüsselt und dann auf einmal eingeblendet – nicht Stück für Stück von oben.
    lbBig.classList.remove('in');
    lbBig.removeAttribute('src');
    lbImg.src = src('t', im.n);
    const big = new Image();
    big.src = src('m', im.n);
    const show = (): void => {
      if (curImg().n !== im.n) return;
      lbBig.src = big.src;
      requestAnimationFrame(() => lbBig.classList.add('in'));
    };
    big.decode().then(show, show);
    lbCount.textContent = `Nr. ${num(cur)}  ·  ${cur + 1} von ${imgs.length}`;
    lbFav.setAttribute('aria-pressed', String(favs.has(im.n)));
    lbSel.textContent = selected.has(im.n) ? 'Ausgewählt ✓' : 'Auswählen';
    for (const d of [1, -1]) { const p = imgs[cur + d]; if (p) new Image().src = src('m', p.n); } // Nachbarn vorladen
  }
  function openLb(i: number): void {
    cur = i;
    lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    lb.hidden = false; document.body.style.overflow = 'hidden'; showLb();
  }
  function closeLb(): void { lb.hidden = true; document.body.style.overflow = ''; lastFocus?.focus(); }
  function step(d: number): void {
    let n = cur + d;
    while (onlyFavs && n >= 0 && n < imgs.length && !favs.has(imgs[n]!.n)) n += d;
    if (n >= 0 && n < imgs.length) { cur = n; showLb(); }
  }
  document.addEventListener('keydown', (e) => {
    if (!modal.hidden && e.key === 'Escape' && !modal.dataset.busy) return closeModal();
    if (lb.hidden || !modal.hidden) return;
    if (e.key === 'ArrowRight') step(1);
    else if (e.key === 'ArrowLeft') step(-1);
    else if (e.key === 'Escape') closeLb();
  });
  // Wischen: links/rechts blättern, nach unten schließen
  let tx: number | null = null, ty = 0;
  lb.addEventListener('touchstart', (e) => { const t = e.touches[0]; if (t) { tx = t.clientX; ty = t.clientY; } }, { passive: true });
  lb.addEventListener('touchend', (e) => {
    const t = e.changedTouches[0];
    if (tx == null || !t) return;
    const dx = t.clientX - tx, dy = t.clientY - ty;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) step(dx < 0 ? 1 : -1);
    else if (dy > 90 && Math.abs(dy) > Math.abs(dx)) closeLb();
    tx = null;
  });

  const heroImg = document.querySelector<HTMLImageElement>('.hero-img');
  const hp = /^(\d+) (\d+)$/.exec(heroImg?.dataset.pos || '');
  if (heroImg && hp) keepFocus(heroImg, Number(hp[1]), Number(hp[2]));
  const heroActions = document.getElementById('hero-actions');
  if (heroActions) {
    heroActions.append(el('button', { class: 'btn btn-big', type: 'button', text: 'Alle herunterladen', on: { click: () => zipDialog(imgs, true) } }));
    // Solange der große Knopf im Titelbild zu sehen ist, braucht die Leiste ihren eigenen nicht
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(([e]) => bar.classList.toggle('hero-visible', !!e?.isIntersecting)).observe(heroActions);
    }
  }
  renderBar();
  syncTiles();
  app.append(bar, grid);
}

main();
