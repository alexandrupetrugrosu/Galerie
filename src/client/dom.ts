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
