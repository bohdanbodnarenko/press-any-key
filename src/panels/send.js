// "Send your program": the program's text inside the page's own address, after the #. Nothing is sent or stored by the
// page: whoever has the link has the program, and it is compiled again where the link is opened.
//
// pack(language, source) -> { packed, bytes }   packed is null when the text is longer than a link should carry
// unpack(packed) -> { language, source } | null;  isCut(packed) -> true: it was longer or other when it was copied
// linkTo(packed) -> the address;  copyOut(text) -> true when the clipboard took it
import { writeLink } from '../ui/link.js';
import { h } from '../ui/dom.js';

export const LINK_BYTES = 1500; // of text: about 2,000 characters of address, which letters and chats leave whole
const SIGN = { lantern: 'w', assembly: 'a' };
// Letters, digits, - and _ only: a bracket or a quote at the end of a link gets lost on the way.
const letters = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
/** Four letters made from the text. A link that lost its end could otherwise still hold a program: another one. */
function check(bytes) {
  let sum = 0x811c9dc5; // FNV-1a
  for (const b of bytes) sum = Math.imul(sum ^ b, 0x01000193);
  return letters([sum >>> 16 & 255, sum >>> 8 & 255, sum & 255]);
}

export function pack(language, source) {
  const bytes = new TextEncoder().encode(source);
  if (bytes.length > LINK_BYTES) return { packed: null, bytes: bytes.length };
  return { packed: SIGN[language] + check(bytes) + letters(bytes), bytes: bytes.length };
}

export function unpack(packed) {
  const language = Object.keys(SIGN).find((id) => SIGN[id] === packed[0]);
  if (!language || packed.length > LINK_BYTES * 1.4) return null;
  try {
    const bytes = Uint8Array.from(atob(packed.slice(5).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    if (check(bytes) !== packed.slice(1, 5)) return null;
    const source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    return source.trim() ? { language, source } : null;
  } catch { return null; } // cut or changed on the way
}

/** Not a whole one: it begins as ours do, but what follows is not what its four letters were made from. */
export const isCut = (packed) => Object.values(SIGN).includes(packed[0]) && packed.length <= LINK_BYTES * 1.4 && /^[\w-]*$/.test(packed) && !unpack(packed);

export const linkTo = (packed) => location.href.split('#')[0] + writeLink(null, { p: 'own', w: packed });

async function copyOut(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch { /* a page opened from a disk may have no clipboard: the old way below */ }
  const field = h('textarea', { readonly: true, class: 'sr' }), had = document.activeElement;
  field.value = text;
  document.body.append(field);
  field.select();
  let done = false;
  try { done = document.execCommand('copy'); } catch { /* not here either */ }
  field.remove();
  if (had) had.focus({ preventScroll: true });
  return done;
}
export { copyOut };
