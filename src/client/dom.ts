// Kleiner Helfer zum Bauen von HTML-Elementen, von Galerie und Admin genutzt.

type Handlers = { [K in keyof HTMLElementEventMap]?: (e: HTMLElementEventMap[K]) => void };
export type Attrs = { on?: Handlers; text?: string; value?: string | number; checked?: boolean } & Record<string, unknown>;
export type Kid = Node | string | false | null | undefined;

/**
 * el('button', { class: 'btn', text: 'Los', on: { click: … } }, kind1, kind2)
 * true → leeres Attribut, false/null/undefined → Attribut weglassen.
 */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...kids: Kid[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'on') {
      for (const [ev, fn] of Object.entries(v as Handlers)) e.addEventListener(ev, fn as EventListener);
    } else if (k === 'text') e.textContent = String(v);
    else if (k === 'value') (e as HTMLInputElement).value = String(v);
    else if (k === 'checked') (e as HTMLInputElement).checked = !!v;
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : String(v));
  }
  e.append(...kids.filter((x): x is Node | string => !!x));
  return e;
}

/** Fehlertext aus einem abgefangenen Fehler */
export const errText = (x: unknown): string => (x instanceof Error ? x.message : String(x));

/** Holt ein Element per id und bricht ab, wenn es fehlt (Seitenaufbau kaputt). */
export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const e = document.getElementById(id);
  if (!e) throw new Error(`#${id} fehlt`);
  return e as T;
}

/**
 * Setzt object-position so, dass der Fixpunkt (x %, y % des Bildes) im Ausschnitt möglichst
 * mittig liegt. Reines `object-position: x% y%` richtet nur Prozentwerte aneinander aus und
 * trifft den Punkt bei sehr breiten oder sehr hohen Ausschnitten nicht.
 */
export function centerFocus(img: HTMLImageElement, x: number, y: number): void {
  const nw = img.naturalWidth, nh = img.naturalHeight, bw = img.clientWidth, bh = img.clientHeight;
  if (!nw || !nh || !bw || !bh) return;
  const s = Math.max(bw / nw, bh / nh);
  const pos = (f: number, full: number, box: number): number => {
    const over = full - box;
    return over > 0.5 ? Math.min(100, Math.max(0, ((f / 100) * full - box / 2) / over * 100)) : 50;
  };
  img.style.objectPosition = `${pos(x, nw * s, bw)}% ${pos(y, nh * s, bh)}%`;
}

/** Wie centerFocus, und zieht bei Laden und Größenänderung nach. */
export function keepFocus(img: HTMLImageElement, x: number, y: number): void {
  const run = (): void => centerFocus(img, x, y);
  if (img.complete) run();
  img.addEventListener('load', run);
  window.addEventListener('resize', run);
}
