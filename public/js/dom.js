export const $ = (id) => document.getElementById(id);

/** Kleiner Element-Baukasten; Text landet immer als Textknoten, nie als HTML. */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'html') el.innerHTML = value;
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

export const fmt = (n) => n.toLocaleString('de-DE');

export const calm = matchMedia('(prefers-reduced-motion: reduce)');
