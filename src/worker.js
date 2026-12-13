// Galerie für Alexsportsphotos – Cloudflare Worker + R2
// Speicher-Aufbau im Bucket:
//   index.json                      Liste aller Galerien (Kurzfassung)
//   g/<slug>/meta.json              Einstellungen einer Galerie
//   g/<slug>/o/<datei>.jpg          Original (volle Qualität), Metadaten: crc, w, h
//   g/<slug>/m/<datei>.jpg          Großansicht (2048 px)
//   g/<slug>/t/<datei>.jpg          Vorschaubild (800 px)
//   leads/<slug>/<zeit>-<zufall>    eingegebene E-Mail-Adressen (in den Metadaten)

const SIZES = ['t', 'm', 'o'];
const RESERVED = new Set(['api', 'i', 'z', 'c', 'admin', 'assets', 'fonts', 'favicon.svg', 'robots.txt']);
const ZIP_MAX_BYTES = 3.5 * 1024 ** 3; // unter 4 GB bleiben (normales ZIP-Format)

export default {
  async fetch(req, env, ctx) {
    try {
      return await route(req, env, ctx);
    } catch (e) {
      console.error(e);
      return new Response('Da ist etwas schiefgelaufen. Bitte später nochmal versuchen.', { status: 500 });
    }
  },
  async scheduled(_ev, env, ctx) {
    ctx.waitUntil(deleteExpired(env));
  },
};

// ---------- Routing ----------
async function route(req, env, ctx) {
  const url = new URL(req.url);
  const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  const m = req.method;

  if (parts.length === 0) return overview(env, url);
  if (parts[0] === 'admin') return env.ASSETS.fetch(new Request(new URL('/assets/admin.html', url), req));
  if (parts[0] === 'robots.txt') return text('User-agent: *\nDisallow: /i/\nDisallow: /z/\nDisallow: /api/\nDisallow: /admin\n');
  if (parts[0] === 'api' && parts[1] === 'admin') return admin(req, env, parts.slice(2), url);
  if (parts[0] === 'api' && parts[1] === 'g' && parts[3] === 'email' && m === 'POST') return emailGate(req, env, parts[2]);
  if (parts[0] === 'api' && parts[1] === 'g' && parts[3] === 'code' && m === 'POST') return codeGate(req, env, parts[2]);
  if (parts[0] === 'i' && parts.length === 4) return image(req, env, parts[1], parts[2], parts[3], url);
  if (parts[0] === 'c' && parts.length === 2) return cover(env, parts[1].replace(/\.jpg$/, ''));
  if (parts[0] === 'z' && parts.length === 2) return zip(req, env, ctx, parts[1].replace(/\.zip$/, ''), url);
  if (RESERVED.has(parts[0])) return notFound(env);

  const slug = parts[0];
  if (parts.length === 1 && !url.pathname.endsWith('/')) return Response.redirect(`${url.origin}/${encodeURIComponent(slug)}/`, 301);
  if (parts.length === 2 && parts[1] === 'login' && m === 'POST') return login(req, env, slug);
  if (parts.length === 1) return galleryPage(req, env, slug, url);
  return notFound(env);
}

// ---------- Speicher-Helfer ----------
const validSlug = (s) => /^[a-z0-9][a-z0-9-]{0,79}$/.test(s);
const validName = (s) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,150}\.jpe?g$/i.test(s);

async function getJSON(env, key, fallback) {
  const o = await env.BUCKET.get(key);
  return o ? o.json() : fallback;
}
const putJSON = (env, key, v) =>
  env.BUCKET.put(key, JSON.stringify(v), { httpMetadata: { contentType: 'application/json' } });

async function getMeta(env, slug) {
  if (!validSlug(slug)) return null;
  return getJSON(env, `g/${slug}/meta.json`, null);
}

function summary(meta) {
  return {
    slug: meta.slug, title: meta.title, date: meta.date, venue: meta.venue, hidden: !!meta.hidden,
    external: meta.external || '', cover: meta.cover || '', coverPos: meta.coverPos || '', locked: !!meta.password, expires: meta.expires || '', reduced: meta.reduced || '',
  };
}

async function saveMeta(env, meta) {
  meta.updated = new Date().toISOString();
  await putJSON(env, `g/${meta.slug}/meta.json`, meta);
  const idx = (await getJSON(env, 'index.json', [])).filter((g) => g.slug !== meta.slug);
  idx.push(summary(meta));
  await putJSON(env, 'index.json', idx);
}

// Bilderliste: öffentliche Aufrufe lesen eine gespeicherte Liste (günstige Class-B-Leseoperation)
// statt jedes Mal R2 aufzulisten (Class A). Nach Upload/Löschen wird sie verworfen, spätestens nach 60 s neu gebaut.
const LIST_TTL_MS = 60_000;
const listKey = (slug) => `g/${slug}/_list.json`;
async function cachedImages(env, slug) {
  const obj = await env.BUCKET.get(listKey(slug));
  if (obj && Date.now() - new Date(obj.uploaded).getTime() < LIST_TTL_MS) {
    try { return await obj.json(); } catch { /* neu bauen */ }
  }
  const images = await listImages(env, slug);
  await env.BUCKET.put(listKey(slug), JSON.stringify(images), { httpMetadata: { contentType: 'application/json' } });
  return images;
}

async function listImages(env, slug) {
  const out = [];
  let cursor;
  do {
    const r = await env.BUCKET.list({ prefix: `g/${slug}/o/`, cursor, include: ['customMetadata'] });
    for (const o of r.objects) {
      const cm = o.customMetadata || {};
      // Sortierschlüssel: Aufnahmezeit (vom Upload-Programm), sonst Upload-Zeitpunkt
      const k = cm.t || new Date(o.uploaded).toISOString().slice(0, 19);
      out.push({ n: o.key.slice(`g/${slug}/o/`.length), w: +cm.w || 0, h: +cm.h || 0, s: o.size, c: cm.crc || '', t: cm.t || '', k });
    }
    cursor = r.truncated ? r.cursor : undefined;
  } while (cursor);
  // älteste Bilder zuerst; bei gleicher Zeit nach Dateiname
  out.sort((a, b) => a.k.localeCompare(b.k) || a.n.localeCompare(b.n, 'de', { numeric: true }));
  return out.map(({ k, ...rest }) => rest);
}

async function deletePrefix(env, prefix) {
  let cursor;
  do {
    const r = await env.BUCKET.list({ prefix, cursor });
    const keys = r.objects.map((o) => o.key);
    for (let i = 0; i < keys.length; i += 1000) await env.BUCKET.delete(keys.slice(i, i + 1000));
    cursor = r.truncated ? r.cursor : undefined;
  } while (cursor);
}

async function deleteGallery(env, slug) {
  await deletePrefix(env, `g/${slug}/`);
  await deletePrefix(env, `leads/${slug}/`);
  const idx = (await getJSON(env, 'index.json', [])).filter((g) => g.slug !== slug);
  await putJSON(env, 'index.json', idx);
}

async function deleteExpired(env) {
  const today = new Date().toISOString().slice(0, 10);
  const idx = await getJSON(env, 'index.json', []);
  for (const g of idx) if (g.expires && g.expires < today) await deleteGallery(env, g.slug);
  // E-Mail-Adressen spätestens nach 12 Monaten löschen (Schlüssel: leads/<slug>/<ISO-Zeit>-<zufall>)
  const limit = new Date(Date.now() - 365 * 864e5).toISOString();
  let cursor;
  do {
    const r = await env.BUCKET.list({ prefix: 'leads/', cursor });
    const old = r.objects.map((o) => o.key).filter((k) => (k.split('/')[2] || '') < limit);
    for (let i = 0; i < old.length; i += 1000) await env.BUCKET.delete(old.slice(i, i + 1000));
    cursor = r.truncated ? r.cursor : undefined;
  } while (cursor);
}

// ---------- Zugang (Passwort / E-Mail) per signiertem Cookie ----------
let keyCache;
async function hmac(env, msg) {
  if (!env.COOKIE_SECRET) throw new Error('COOKIE_SECRET fehlt');
  keyCache ||= await crypto.subtle.importKey('raw', new TextEncoder().encode(env.COOKIE_SECRET),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', keyCache, new TextEncoder().encode(msg));
  return btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/[+/=]/g, (c) => ({ '+': '-', '/': '_', '=': '' })[c]);
}
const sigInput = (meta, flags) => `${meta.slug}|${flags}|${meta.password || ''}${meta.downloadCode ? '|' + meta.downloadCode : ''}`;

function cookies(req) {
  const out = {};
  for (const p of (req.headers.get('cookie') || '').split(';')) {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = p.slice(i + 1).trim();
  }
  return out;
}

async function access(req, env, meta) {
  const raw = cookies(req)[`a_${meta.slug}`] || '';
  const [flags, sig] = raw.split('.');
  let have = '';
  if (flags && sig && sig === (await hmac(env, sigInput(meta, flags)))) have = flags;
  const pwOk = !meta.password || have.includes('p');
  const mailOk = have.includes('e');
  const codeOk = !meta.downloadCode || have.includes('d');
  const view = pwOk && (!meta.gateView || mailOk);
  return { have, pwOk, mailOk, codeOk, view, download: view && (!meta.gateDownload || mailOk) && codeOk };
}

async function grantCookie(env, meta, have, add) {
  const flags = [...new Set((have + add).split(''))].sort().join('');
  const v = `${flags}.${await hmac(env, sigInput(meta, flags))}`;
  return `a_${meta.slug}=${v}; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=Lax`;
}

async function login(req, env, slug) {
  const meta = await getMeta(env, slug);
  if (!meta) return notFound(env);
  const form = await req.formData();
  const back = `/${slug}/`;
  if (!meta.password || String(form.get('password') || '').trim() !== meta.password) {
    return new Response(null, { status: 303, headers: { location: `${back}?falsch=1` } });
  }
  const a = await access(req, env, meta);
  return new Response(null, { status: 303, headers: { location: back, 'set-cookie': await grantCookie(env, meta, a.have, 'p') } });
}

async function emailGate(req, env, slug) {
  const meta = await getMeta(env, slug);
  if (!meta) return json({ error: 'Galerie nicht gefunden' }, 404);
  const a = await access(req, env, meta);
  if (!a.pwOk) return json({ error: 'Passwort fehlt' }, 403);
  const body = await req.json().catch(() => ({}));
  const email = String(body.email || '').trim().toLowerCase();
  if (!/^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,24}$/i.test(email)) return json({ error: 'Bitte eine gültige E-Mail-Adresse eingeben.' }, 400);
  const when = new Date().toISOString();
  const rand = crypto.randomUUID().slice(0, 8);
  await env.BUCKET.put(`leads/${slug}/${when}-${rand}`, '', {
    customMetadata: { email, gallery: slug, kind: body.kind === 'download' ? 'download' : 'ansehen', when },
  });
  return json({ ok: true }, 200, { 'set-cookie': await grantCookie(env, meta, a.have, 'e') });
}

// Download-PIN: Ansehen frei, Originale und ZIP erst mit der richtigen PIN.
// Nach 20 Fehlversuchen pro Stunde ist die Galerie für weitere Versuche gesperrt.
const PIN_MAX_FAILS = 20;
const PIN_WINDOW_MS = 60 * 60 * 1000;
function newPin() {
  const n = crypto.getRandomValues(new Uint32Array(1))[0] % 10000;
  return String(n).padStart(4, '0');
}
async function codeGate(req, env, slug) {
  const meta = await getMeta(env, slug);
  if (!meta) return json({ error: 'Galerie nicht gefunden' }, 404);
  const a = await access(req, env, meta);
  if (!a.view) return json({ error: 'Kein Zugriff' }, 403);
  if (!meta.downloadCode) return json({ ok: true });
  const failKey = `g/${slug}/_pinfail.json`;
  const fails = await getJSON(env, failKey, { n: 0, since: 0 });
  const now = Date.now();
  if (now - fails.since > PIN_WINDOW_MS) { fails.n = 0; fails.since = now; }
  if (fails.n >= PIN_MAX_FAILS) return json({ error: 'Zu viele falsche Versuche. Probier es in einer Stunde nochmal oder frag bei deinem Team nach.' }, 429);
  const body = await req.json().catch(() => ({}));
  const code = String(body.code || '').replace(/\s+/g, '').toLowerCase();
  if (code !== meta.downloadCode.replace(/\s+/g, '').toLowerCase()) {
    fails.n += 1;
    await putJSON(env, failKey, fails);
    await new Promise((r) => setTimeout(r, 800)); // bremst Durchprobieren
    return json({ error: 'Die PIN stimmt nicht. Frag bei deinem Team nach.' }, 403);
  }
  return json({ ok: true }, 200, { 'set-cookie': await grantCookie(env, meta, a.have, 'd') });
}

// ---------- Bilder ----------
async function image(req, env, slug, size, name, url) {
  if (!SIZES.includes(size) || !validName(name)) return notFound(env);
  const meta = await getMeta(env, slug);
  if (!meta) return notFound(env);
  const a = await access(req, env, meta);
  if (size === 'o' ? !a.download : !a.view) return new Response('Kein Zugriff', { status: 403 });

  let obj = null;
  for (const s of SIZES.slice(SIZES.indexOf(size))) { // fehlt die Vorschau, das nächstgrößere nehmen
    obj = await env.BUCKET.get(`g/${slug}/${s}/${name}`);
    if (obj) break;
  }
  if (!obj) return notFound(env);
  const open = !meta.password && !meta.gateView && !(size === 'o' && (meta.gateDownload || meta.downloadCode));
  const h = new Headers({
    'content-type': 'image/jpeg',
    'cache-control': open ? 'public, max-age=86400' : 'private, max-age=86400',
    'x-robots-tag': 'noindex',
    etag: obj.httpEtag,
  });
  if (size === 'o') h.set('content-length', String(obj.size));
  if (url.searchParams.has('dl')) h.set('content-disposition', `attachment; filename="${name}"`);
  return new Response(obj.body, { headers: h });
}

async function cover(env, slug) {
  const meta = await getMeta(env, slug);
  if (!meta || meta.password || !meta.cover) return notFound(env);
  for (const s of ['m', 'o']) {
    const obj = await env.BUCKET.get(`g/${slug}/${s}/${meta.cover}`);
    if (obj) return new Response(obj.body, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'public, max-age=3600' } });
  }
  return notFound(env);
}

// ---------- ZIP (ohne Komprimierung, Prüfsummen kommen vom Upload) ----------
function zipParts(images, maxFiles) {
  const parts = [];
  let cur = [], bytes = 0;
  for (const im of images) {
    const add = im.s + 30 + 46 + 2 * im.n.length;
    if (cur.length && (cur.length >= maxFiles || bytes + add > ZIP_MAX_BYTES)) { parts.push(cur); cur = []; bytes = 0; }
    cur.push(im); bytes += add;
  }
  if (cur.length) parts.push(cur);
  return parts;
}
const zipMaxFiles = (env) => +env.ZIP_MAX_FILES || 900; // Free-Plan: max. 1000 Zugriffe auf Cloudflare-Dienste (R2) pro Aufruf

async function zip(req, env, ctx, slug, url) {
  const meta = await getMeta(env, slug);
  if (!meta) return notFound(env);
  const a = await access(req, env, meta);
  if (!a.download) return new Response('Kein Zugriff', { status: 403 });

  let images = await cachedImages(env, slug);
  const pick = url.searchParams.get('n');
  if (pick) { const want = new Set(pick.split(',')); images = images.filter((i) => want.has(i.n)); }
  if (images.some((i) => !i.c)) return new Response('Für einige Bilder fehlt die Prüfsumme. Bitte einzeln laden.', { status: 409 });
  const parts = zipParts(images, zipMaxFiles(env));
  const p = Math.min(Math.max(+url.searchParams.get('teil') || 1, 1), parts.length || 1);
  const files = parts[p - 1] || [];
  if (!files.length) return new Response('Keine Bilder', { status: 404 });

  const enc = new TextEncoder();
  const entries = files.map((f) => ({ ...f, nameBytes: enc.encode(f.n), crc: parseInt(f.c, 16) >>> 0 }));
  let offset = 0;
  for (const e of entries) { e.offset = offset; offset += 30 + e.nameBytes.length + e.s; }
  const cdSize = entries.reduce((s, e) => s + 46 + e.nameBytes.length, 0);
  const total = offset + cdSize + 22;

  const { dosTime, dosDate } = dosNow();
  const stream = new FixedLengthStream(total);
  const pump = async () => {
    let w = stream.writable.getWriter();
    try {
      for (const e of entries) {
        await w.write(localHeader(e, dosTime, dosDate));
        const obj = await env.BUCKET.get(`g/${slug}/o/${e.n}`);
        if (!obj || obj.size !== e.s) throw new Error(`Bild fehlt: ${e.n}`);
        w.releaseLock();
        await obj.body.pipeTo(stream.writable, { preventClose: true });
        w = stream.writable.getWriter();
      }
      const cd = new Uint8Array(cdSize + 22);
      let o = 0;
      for (const e of entries) { const h = centralHeader(e, dosTime, dosDate); cd.set(h, o); o += h.length; }
      cd.set(endRecord(entries.length, cdSize, offset), o);
      await w.write(cd);
      await w.close();
    } catch (err) {
      console.error(err);
      await w.abort(err).catch(() => {});
    }
  };
  ctx.waitUntil(pump());
  const suffix = parts.length > 1 ? `_Teil${p}von${parts.length}` : '';
  return new Response(stream.readable, {
    headers: {
      'content-type': 'application/zip',
      'content-disposition': `attachment; filename="${slug}${suffix}.zip"`,
      'content-length': String(total),
      'cache-control': 'private, no-store',
    },
  });
}

function dosNow() {
  const d = new Date();
  return {
    dosTime: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1),
    dosDate: ((d.getUTCFullYear() - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate(),
  };
}
function localHeader(e, t, d) {
  const b = new Uint8Array(30 + e.nameBytes.length), v = new DataView(b.buffer);
  v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(6, 0x0800, true); v.setUint16(8, 0, true);
  v.setUint16(10, t, true); v.setUint16(12, d, true); v.setUint32(14, e.crc, true);
  v.setUint32(18, e.s, true); v.setUint32(22, e.s, true); v.setUint16(26, e.nameBytes.length, true); v.setUint16(28, 0, true);
  b.set(e.nameBytes, 30);
  return b;
}
function centralHeader(e, t, d) {
  const b = new Uint8Array(46 + e.nameBytes.length), v = new DataView(b.buffer);
  v.setUint32(0, 0x02014b50, true); v.setUint16(4, 20, true); v.setUint16(6, 20, true); v.setUint16(8, 0x0800, true);
  v.setUint16(10, 0, true); v.setUint16(12, t, true); v.setUint16(14, d, true); v.setUint32(16, e.crc, true);
  v.setUint32(20, e.s, true); v.setUint32(24, e.s, true); v.setUint16(28, e.nameBytes.length, true);
  v.setUint32(42, e.offset, true);
  b.set(e.nameBytes, 46);
  return b;
}
function endRecord(n, cdSize, cdOffset) {
  const b = new Uint8Array(22), v = new DataView(b.buffer);
  v.setUint32(0, 0x06054b50, true); v.setUint16(8, n, true); v.setUint16(10, n, true);
  v.setUint32(12, cdSize, true); v.setUint32(16, cdOffset, true);
  return b;
}

// ---------- Admin-API (nur mit ADMIN_TOKEN) ----------
async function admin(req, env, p, url) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!env.ADMIN_TOKEN || !(await safeEqual(token, env.ADMIN_TOKEN))) return json({ error: 'Falscher Admin-Schlüssel' }, 401);
  const m = req.method;

  if (p[0] === 'galleries' && m === 'GET') {
    const idx = await getJSON(env, 'index.json', []);
    idx.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    return json(idx);
  }
  if (p[0] === 'galleries' && m === 'POST') {
    const b = await req.json();
    const slug = (b.slug || slugify(`${b.date || ''}-${b.title || ''}`)).slice(0, 80).replace(/-+$/, '');
    if (!validSlug(slug)) return json({ error: 'Ungültige Adresse (nur a-z, 0-9, Bindestrich)' }, 400);
    if (await getMeta(env, slug)) return json({ error: 'Diese Adresse gibt es schon' }, 409);
    const meta = cleanMeta({ slug, created: new Date().toISOString() }, b);
    if (!('downloadCode' in b)) meta.downloadCode = newPin();
    await saveMeta(env, meta);
    return json(meta, 201);
  }
  if (p[0] === 'leads' && m === 'GET') {
    const out = [];
    let cursor;
    do {
      const r = await env.BUCKET.list({ prefix: 'leads/', cursor, include: ['customMetadata'] });
      for (const o of r.objects) out.push(o.customMetadata);
      cursor = r.truncated ? r.cursor : undefined;
    } while (cursor);
    out.sort((a, b) => (b.when || '').localeCompare(a.when || ''));
    return json(out);
  }
  if (p[0] === 'g' && p[1]) {
    const slug = p[1];
    const meta = await getMeta(env, slug);
    if (!meta) return json({ error: 'Galerie nicht gefunden' }, 404);
    if (p.length === 2 && m === 'GET') return json({ ...meta, images: await listImages(env, slug), zipMaxFiles: zipMaxFiles(env) });
    if (p.length === 2 && m === 'PATCH') { const nm = cleanMeta(meta, await req.json()); await saveMeta(env, nm); return json(nm); }
    if (p.length === 2 && m === 'DELETE') { await deleteGallery(env, slug); return json({ ok: true }); }
    if (p[2] === 'img' && p.length === 5 && m === 'PUT') {
      const [, , , size, name] = p;
      if (!SIZES.includes(size) || !validName(name)) return json({ error: 'Ungültiger Dateiname (nur Buchstaben, Zahlen, . _ -, Endung .jpg)' }, 400);
      const cm = {};
      if (size === 'o') {
        cm.crc = (req.headers.get('x-crc32') || '').toLowerCase();
        cm.w = req.headers.get('x-width') || '';
        cm.h = req.headers.get('x-height') || '';
        const t = (req.headers.get('x-taken') || '').trim();  // z. B. 2026-11-21T14:03:12.45
        cm.t = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?$/.test(t) ? t : '';
        if (!/^[0-9a-f]{8}$/.test(cm.crc)) return json({ error: 'x-crc32 fehlt' }, 400);
      }
      const len = +req.headers.get('content-length');
      if (!len) return json({ error: 'Leere Datei' }, 400);
      await env.BUCKET.put(`g/${slug}/${size}/${name}`, req.body, { httpMetadata: { contentType: 'image/jpeg' }, customMetadata: cm });
      if (size === 'o') await env.BUCKET.delete(listKey(slug));
      return json({ ok: true, name, size });
    }
    if (p[2] === 'img' && p.length === 5 && m === 'GET') { // Upload-Programm: Original sichern, bevor verkleinert wird
      const [, , , size, name] = p;
      if (!SIZES.includes(size) || !validName(name)) return json({ error: 'Ungültiger Dateiname' }, 400);
      const obj = await env.BUCKET.get(`g/${slug}/${size}/${name}`);
      if (!obj) return json({ error: 'Bild nicht gefunden' }, 404);
      return new Response(obj.body, { headers: { 'content-type': 'image/jpeg', 'content-length': String(obj.size), 'cache-control': 'no-store' } });
    }
    if (p[2] === 'img' && p.length === 4 && m === 'DELETE') {
      if (!validName(p[3])) return json({ error: 'Ungültiger Dateiname' }, 400);
      await env.BUCKET.delete([...SIZES.map((s) => `g/${slug}/${s}/${p[3]}`), listKey(slug)]);
      if (meta.cover === p[3]) { meta.cover = ''; await saveMeta(env, meta); }
      return json({ ok: true });
    }
  }
  return json({ error: 'Unbekannte Admin-Anfrage' }, 404);
}

function cleanMeta(meta, b) {
  const s = (v, n = 200) => String(v ?? '').trim().slice(0, n);
  const out = { ...meta };
  if ('title' in b) out.title = s(b.title);
  if ('date' in b) out.date = /^\d{4}-\d{2}-\d{2}$/.test(b.date) ? b.date : '';
  if ('venue' in b) out.venue = s(b.venue);
  if ('note' in b) out.note = s(b.note, 500);
  if ('hidden' in b) out.hidden = !!b.hidden;
  if ('password' in b) out.password = s(b.password, 60);
  if ('gateView' in b) out.gateView = !!b.gateView;
  if ('gateDownload' in b) out.gateDownload = !!b.gateDownload;
  if ('downloadCode' in b) out.downloadCode = s(b.downloadCode, 40);
  if ('external' in b) out.external = /^https:\/\//.test(b.external) ? s(b.external, 500) : '';
  if ('expires' in b) out.expires = /^\d{4}-\d{2}-\d{2}$/.test(b.expires) ? b.expires : '';
  if ('cover' in b) out.cover = validName(b.cover || '') ? b.cover : '';
  if ('reduced' in b) out.reduced = /^\d{4}-\d{2}-\d{2}$/.test(b.reduced) ? b.reduced : '';
  if ('coverPos' in b) out.coverPos = /^\d{1,3} \d{1,3}$/.test(b.coverPos || '') ? b.coverPos : '';
  if ('cover' in b && !('coverPos' in b) && b.cover !== meta.cover) out.coverPos = '';
  return out;
}

function coverStyle(pos) {
  const m = /^(\d{1,3}) (\d{1,3})$/.exec(pos || '');
  return m ? ` style="object-position:${Math.min(100, +m[1])}% ${Math.min(100, +m[2])}%"` : '';
}

function slugify(s) {
  return s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

async function safeEqual(a, b) {
  const [x, y] = await Promise.all([a, b].map((v) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(v))));
  const u = new Uint8Array(x), w = new Uint8Array(y);
  let d = 0;
  for (let i = 0; i < u.length; i++) d |= u[i] ^ w[i];
  return d === 0;
}

// ---------- Seiten ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
function fmtDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

function page({ title, desc = '', body, env, url, noindex = false, ogImage = '', cls = '' }) {
  const site = env.SITE_URL || '';
  return new Response(`<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
${desc ? `<meta name="description" content="${esc(desc)}">` : ''}
${noindex ? '<meta name="robots" content="noindex">' : ''}
<meta property="og:type" content="website">
<meta property="og:site_name" content="Alexsportsphotos">
<meta property="og:title" content="${esc(title)}">
${desc ? `<meta property="og:description" content="${esc(desc)}">` : ''}
<meta property="og:url" content="${esc(url.href)}">
${ogImage ? `<meta property="og:image" content="${esc(ogImage)}"><meta name="twitter:card" content="summary_large_image">` : ''}
<meta name="theme-color" content="#14213d">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preload" href="/fonts/bigshoulders-800.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/assets/galerie.css">
</head>
<body class="${cls}">
<header class="top">
  <a class="logo" href="${esc(site)}/">Alexsportsphotos<span class="dot">.</span></a>
  <nav><a class="btn btn-ghost btn-small" href="/">Galerien</a><a class="btn btn-small" href="${esc(site)}/#kontakt">Spiel anfragen</a></nav>
</header>
${body}
<footer class="foot">
  <p>© ${new Date().getUTCFullYear()} Alexsportsphotos. Alle Fotos sind urheberrechtlich geschützt.</p>
  <nav><a href="${esc(site)}/impressum">Impressum</a><a href="${esc(site)}/datenschutz">Datenschutz</a></nav>
</footer>
</body>
</html>`, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'private, no-cache',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'strict-origin-when-cross-origin',
      'x-frame-options': 'DENY',
      'content-security-policy': "default-src 'self'; img-src 'self' blob: data:; style-src 'self'; font-src 'self'; script-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
      ...(noindex ? { 'x-robots-tag': 'noindex' } : {}),
    },
  });
}

async function overview(env, url) {
  const idx = (await getJSON(env, 'index.json', [])).filter((g) => !g.hidden);
  idx.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const cards = idx.map((g) => {
    const href = g.external ? esc(g.external) : `/${esc(g.slug)}/`;
    const img = g.locked || !g.cover
      ? `<div class="card-img card-empty" aria-hidden="true">${g.locked ? 'Mit Passwort' : ''}</div>`
      : `<img class="card-img" src="/i/${esc(g.slug)}/t/${esc(g.cover)}" alt="" loading="lazy" decoding="async"${coverStyle(g.coverPos)}>`;
    return `<li><a class="card" href="${href}"${g.external ? ' rel="noopener"' : ''}>${img}
      <span class="card-title">${esc(g.title)}</span>
      <span class="card-meta">${esc(fmtDate(g.date))}${g.venue ? `<br>${esc(g.venue)}` : ''}</span></a></li>`;
  }).join('');
  const body = `<main class="ov">
  <section class="ov-head"><h1>Galerien</h1>
  <p>Spiele, die ich fotografiert habe. Gebuchte Teams bekommen ihren Link direkt von mir. Hier seht ihr, was ihr bekommt.</p></section>
  ${idx.length ? `<ul class="cards">${cards}</ul>` : '<p class="empty">Gerade ist keine Galerie öffentlich.</p>'}
</main>`;
  return page({ title: 'Galerien | Alexsportsphotos', desc: 'Handball-Galerien von Alexsportsphotos', body, env, url });
}

async function galleryPage(req, env, slug, url) {
  const meta = await getMeta(env, slug);
  if (!meta) return notFound(env);
  if (meta.external) return Response.redirect(meta.external, 302);
  const a = await access(req, env, meta);
  const reducedNote = meta.reduced ? `<p class="g-note g-reduced">Die Bilder dieser Galerie sind inzwischen in Webgröße (2048 px). Ihr braucht sie in voller Qualität? <a href="${esc(env.SITE_URL || '')}/#kontakt">Schreibt mir</a>, dann schicke ich euch alle Bilder des Spiels.</p>` : '';
  const facts = `${esc(fmtDate(meta.date))}${meta.venue ? `, ${esc(meta.venue)}` : ''}`;
  const head = `<section class="g-head"><p class="g-date">${facts}</p><h1>${esc(meta.title)}</h1>
    ${meta.note ? `<p class="g-note">${esc(meta.note)}</p>` : ''}${reducedNote}</section>`;
  const noindex = true; // Galerien zeigen Jugendliche: nicht bei Google
  const og = !meta.password && meta.cover ? `${url.origin}/c/${slug}.jpg` : '';
  const title = `${meta.title} | Alexsportsphotos`;

  if (!a.pwOk) {
    const wrong = url.searchParams.has('falsch');
    const body = `<main class="gate">${head}
      <form class="gate-box" method="post" action="/${esc(slug)}/login">
        <label for="pw">Passwort</label>
        <input id="pw" name="password" type="password" autocomplete="current-password" required autofocus>
        ${wrong ? '<p class="err" role="alert">Das Passwort stimmt nicht. Frag bei deinem Team nach.</p>' : ''}
        <button class="btn" type="submit">Galerie öffnen</button>
      </form></main>`;
    return page({ title, body, env, url, noindex, cls: 'dark' });
  }

  const images = a.view ? await cachedImages(env, slug) : [];
  const bytes = images.reduce((t, i) => t + i.s, 0);
  const size = bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1).replace('.', ',')} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;
  const coverImg = meta.cover && images.some((i) => i.n === meta.cover)
    ? `<img class="hero-img" src="/i/${esc(slug)}/m/${esc(meta.cover)}" alt="" fetchpriority="high" decoding="async"${coverStyle(meta.coverPos)}>` : '';
  const hero = `<section class="hero${coverImg ? '' : ' hero-plain'}">${coverImg}
    <div class="hero-in">
      <p class="g-date">${facts}</p>
      <h1>${esc(meta.title)}</h1>
      ${meta.note ? `<p class="g-note">${esc(meta.note)}</p>` : ''}
      ${images.length ? `<div class="hero-row">
        <dl class="hero-stats"><div><dt>Bilder</dt><dd>${images.length}</dd></div><div><dt>Größe</dt><dd>${size}</dd></div></dl>
        <div id="hero-actions" class="hero-actions"></div>
      </div>` : ''}
      ${reducedNote}
    </div></section>`;
  const data = {
    slug, view: a.view, download: a.download, gateDownload: !!meta.gateDownload,
    needMail: !!meta.gateDownload && !a.mailOk, needCode: !!meta.downloadCode && !a.codeOk,
    images: images.map(({ n, w, h, s }) => ({ n, w, h, s })),
    zipParts: zipParts(images, zipMaxFiles(env)).length,
    zipMaxFiles: zipMaxFiles(env),
    privacy: `${env.SITE_URL || ''}/datenschutz`,
  };
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  const body = `<main class="gal">${a.view ? hero : head}
    <div id="app" class="app"></div>
    <script id="data" type="application/json">${json}</script>
    <script src="/assets/galerie.js" defer></script></main>`;
  return page({ title, desc: `${images.length ? `${images.length} Bilder. ` : ''}${fmtDate(meta.date)}`, body, env, url, noindex, ogImage: og, cls: 'dark' });
}

async function notFound(env) {
  const r = await env.ASSETS.fetch('https://x/assets/404.html');
  return new Response(r.body, { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' } });
}
const json = (v, status = 200, extra = {}) =>
  new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra } });
const text = (t) => new Response(t, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
