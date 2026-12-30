// Small helpers every part of the shell shares: elements, icons, remembered settings.

// Icons, 20x20, drawn for this page.
const icon = (body, cls = '') => `<svg viewBox="0 0 20 20" ${cls && `class="${cls}" `}aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
export const ICON = {
  play: icon('<path d="M7 4.8v10.4L15.4 10z" fill="currentColor"/>', 'i-play'),
  pause: icon('<path d="M7 5v10M13 5v10" stroke-width="3"/>', 'i-pause'),
  forward: icon('<path d="M5.5 5.5v9l7-4.5z" fill="currentColor"/><path d="M15.5 5.5v9"/>'),
  back: icon('<path d="M14.5 5.5v9l-7-4.5z" fill="currentColor"/><path d="M4.5 5.5v9"/>'),
  chevron: icon('<path d="M5 12.5l5-5 5 5" stroke-width="2"/>', 'chev'),
  close: icon('<path d="M5.5 5.5l9 9M14.5 5.5l-9 9"/>'),
  plus: icon('<path d="M10 4.5v11M4.5 10h11"/>'),
  minus: icon('<path d="M4.5 10h11"/>'),
  home: icon('<path d="M4 7.5V4h3.500M12.500 4H16v3.500M16 12.500V16h-3.500M7.500 16H4v-3.500"/><rect x="7.500" y="7.500" width="5" height="5" rx="1"/>'),
  text: icon('<path d="M4 5.500h12M4 10h12M4 14.500h7"/>'),
  more: icon('<path d="M4.500 10h.01M10 10h.01M15.500 10h.01" stroke-width="2.500"/>'),
  zoom: icon('<circle cx="10" cy="10" r="2"/><path d="M10 2.500v3M10 14.500v3M8.300 4L10 2.500 11.700 4M8.300 16l1.700 1.500 1.700-1.500"/>'),
  pan: icon('<path d="M10 3v14M3 10h14M8 5l2-2 2 2M8 15l2 2 2-2M5 8l-2 2 2 2M15 8l2 2-2 2"/>'),
  arrow: icon('<path d="M3.500 10h13M11 4.500l5.500 5.500-5.500 5.500" stroke-width="2.500"/>', 'i-arrow'),
  down: icon('<path d="M10 3.500v13M4.500 11l5.500 5.500 5.500-5.500" stroke-width="2"/>'),
  send: icon('<path d="M10 12.500v-9M6 7l4-3.500L14 7M4.500 11v5.500h11V11"/>'),
  recenter: icon('<path d="M7 5L3.500 8.500 7 12M3.500 8.500H12a4 4 0 0 1 0 8h-2"/>'),
};

/** Small element builder: h('button', { class: 'btn', onclick }, child, ...). */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const k in attrs) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), attrs[k]);
    else if (k === 'html') el.innerHTML = attrs[k];
    else if (attrs[k] !== false && attrs[k] != null) el.setAttribute(k, attrs[k] === true ? '' : attrs[k]);
  }
  el.append(...children.filter(Boolean));
  return el;
}
export const setText = (el, text) => { if (el.textContent !== text) el.textContent = text; };
export const setAttr = (el, name, value) => { if (el.getAttribute(name) !== value) el.setAttribute(name, value); };
export const flag = (el, name, on) => { if (el.hasAttribute('data-' + name) !== !!on) el.toggleAttribute('data-' + name, !!on); };
// tabindex="0" keeps buttons in Safari's Tab order whatever the system setting says.
export const button = (cls, html, onclick) => h('button', { type: 'button', class: 'btn ' + cls, tabindex: 0, onclick, html });
export const valueOf = (v) => (typeof v === 'function' ? v() : v);

// Storage throws on some file:// pages and in private windows; the page works without it.
export const store = {
  get(key) { try { return localStorage.getItem('press-any-key.' + key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem('press-any-key.' + key, value); } catch { /* not remembered */ } },
  drop(key) { try { localStorage.removeItem('press-any-key.' + key); } catch { /* nothing was kept */ } },
};

/** The reader's languages as the device names them, the dearest first. Some browsers give the first one only. */
export const deviceTags = () => (navigator.languages && navigator.languages.length ? [...navigator.languages] : [navigator.language]);

/** A finger that slides off a key of the machine lets it go, as on a real one. Half a finger beside it still holds. */
export function onSlideOff(b, up) {
  b.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'touch') return;
    const r = b.getBoundingClientRect(), near = Math.min(r.width, r.height) / 2;
    if (e.clientX < r.left - near || e.clientX > r.right + near || e.clientY < r.top - near || e.clientY > r.bottom + near) up();
  });
}
