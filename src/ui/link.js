// The view in the address bar: "#x,y,s;p=boot;c=1234". Pure text in, text out.
//
// What a link holds: the place, the zoom, the program's name, and the moment as a count of cycles, but
// only while no key has been pressed since the start. Until then the machine's future is fixed and the
// moment can be reached again exactly. After a key it depends on which keys and when, and a link that
// opened "the same moment" with other values in the wires would be a lie, so main.js leaves it out.
// "#;p=boot;k=103" is a letter someone sent: the page opens and that key crosses the machine by itself.
// "#;p=boot;k=103;t=5" is the tour of that key at its fifth stop: a page that is loaded again goes on there.
export function readLink(hash) {
  const [view, ...rest] = hash.replace(/^#/, '').split(';');
  const n = view.split(',').map(Number);
  const extra = {};
  for (const part of rest) {
    const cut = part.indexOf('=');
    if (cut < 1) continue;
    try { extra[decodeURIComponent(part.slice(0, cut))] = decodeURIComponent(part.slice(cut + 1)); } catch { /* damaged link */ }
  }
  const ok = n.length === 3 && n.every(Number.isFinite) && n[2] > 0;
  return { view: ok ? { x: n[0], y: n[1], s: n[2] } : null, extra };
}

/** view: {x, y, s} or null for "the whole machine", which needs no numbers. */
export function writeLink(view, extra) {
  let out = '#';
  if (view) {
    const { x, y, s } = view;
    const digits = Math.max(0, Math.ceil(Math.log10(s)) + 1); // a tenth of a pixel
    out += `${+x.toFixed(digits)},${+y.toFixed(digits)},${+s.toPrecision(5)}`;
  }
  for (const k in extra) if (extra[k] != null) out += `;${encodeURIComponent(k)}=${encodeURIComponent(extra[k])}`;
  return out;
}
