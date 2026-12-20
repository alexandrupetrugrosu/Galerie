// Galerie-Übersicht: Bildmitte der Titelbilder setzen (Inline-Styles sind per CSP gesperrt, darum per Skript)
import { keepFocus } from './dom';

document.querySelectorAll<HTMLImageElement>('img[data-pos]').forEach((img) => {
  const m = /^(\d+) (\d+)$/.exec(img.dataset.pos || '');
  if (m) keepFocus(img, Number(m[1]), Number(m[2]));
});
