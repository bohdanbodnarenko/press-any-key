// "Send your program" without a browser: text -> address -> text, byte for byte; a damaged address is refused.
// node test/panels/send.test.mjs
import assert from 'node:assert/strict';
import { assemble } from '../../src/asm.js';
import { pack, unpack, isCut, linkTo, LINK_BYTES } from '../../src/panels/send.js';
import { example, EXAMPLES, LANGUAGES, prepare } from '../../src/panels/source.js';
import { PANEL_TEXT } from '../../src/panels/text.js';
import { readLink } from '../../src/ui/link.js';
import { programSource } from '../../programs/load.mjs';

globalThis.location = { href: 'https://example.test/press-any-key/index.html#12.5,7,2;p=boot;c=4' };
const boot = assemble(programSource('boot')), font = boot.bytes.slice(boot.labels.font, boot.labels.font + 96 * 8);
const bytes = (s) => [...new TextEncoder().encode(s)];
const open = (link) => { const { w, p } = readLink(link.slice(link.indexOf('#'))).extra; return p === 'own' && w ? unpack(w) : null; };

const texts = [];
for (const language of LANGUAGES) for (const id of EXAMPLES[language]) for (const lang of ['en', 'uk']) texts.push([`${id} ${lang}`, language, example(language, id, (key) => PANEL_TEXT[lang][key])]);
texts.push(['a name in Ukrainian, blank lines at the end', 'lantern', '// Для Олени: «з днем народження» — 100 % + & = ; #\nsay(1, 2, "ОЛЕНА");\n\n']);
texts.push(['tabs, signs of an address, four-byte letters', 'assembly', 'start:\taddi a0, zero, 1 # a+b/c=d?e&f;g#h \u{1F56F}\n\tjal zero, start']);
const long = 'say(0, 0, "A"); // '; texts.push([`exactly ${LINK_BYTES} bytes`, 'lantern', long + 'x'.repeat(LINK_BYTES - long.length)]);

let cuts = 0, still = 0, longest = 0;
for (const [name, language, source] of texts) {
  const { packed, bytes: size } = pack(language, source);
  if (size > LINK_BYTES) { assert.equal(packed, null); console.log(`    ${name}: ${size} bytes, too long for a link, and said so`); continue; }
  const link = linkTo(packed), got = open(link);
  assert.match(link, /^https:\/\/example\.test\/press-any-key\/index\.html#;p=own;w=[A-Za-z0-9_-]+$/);
  assert.deepEqual([got.language, bytes(got.source)], [language, bytes(source)], name);
  assert.equal(prepare(got.source, language, font).problem, undefined, name + ' compiles where it arrives');
  longest = Math.max(longest, link.length);
  // Every way to lose the end of it, and every letter changed for another.
  for (let n = 1; n < packed.length; n++) { assert.equal(open(link.slice(0, -n)), null, `${name}, ${n} short`); assert.ok(isCut(packed.slice(0, -n)), 'and said to be incomplete'); cuts++; }
  assert.ok(!isCut(packed));
  const less = new TextDecoder().decode(new Uint8Array(bytes(source).slice(0, -1)));
  if (!prepare(less, language, font).problem) still++;
  for (let i = 0; i < packed.length; i++) {
    const other = open(link.slice(0, link.length - packed.length) + packed.slice(0, i) + (packed[i] === 'B' ? 'C' : 'B') + packed.slice(i + 1));
    assert.ok(!other || (other.language === language && other.source === source), `${name}: letter ${i} changed`); // the last letter has bits that carry nothing
  }
}
assert.equal(pack('lantern', long + 'x'.repeat(LINK_BYTES - long.length + 1)).packed, null);
for (const junk of ['w', 'a', 'x', 'wAAAA', '%', 'w'.repeat(9), 'w' + 'A'.repeat(1e5)]) assert.equal(unpack(junk), null, junk.slice(0, 20));
for (const other of ['x123', '%', 'w%', 'w' + 'A'.repeat(1e5)]) assert.ok(!isCut(other), 'never a link of ours: ' + other.slice(0, 20));
console.log(`SEND OK: ${texts.length} texts there and back, byte for byte; longest address ${longest} characters; ${cuts} shortened links refused (${still} of the texts would still compile without their last byte)`);
