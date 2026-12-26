import { existsSync, readFileSync } from 'node:fs';

const display = ['clear.inc.s', 'display.inc.s', 'font.inc.s'];
const partsByProgram = {
  boot: ['boot.s', 'typewriter.inc.s', 'loom.inc.s', ...display],
  monitor: ['monitor.s', 'typewriter.inc.s', ...display],
  game: ['game.s', 'loom.inc.s', ...display],
  automaton: ['automaton.s', 'clear.inc.s'],
};

export function programSource(name) {
  const parts = Object.hasOwn(partsByProgram, name) ? partsByProgram[name] : undefined;
  if (!parts) throw new Error(`Unknown program: ${name}`);
  return parts.map((part) => {
    const source = readFileSync(new URL(part, import.meta.url), 'utf8');
    return `# Source: programs/${part}\n${source.trimEnd()}\n`;
  }).join('\n');
}

export async function loadPrograms() {
  const lantern = new URL('../src/asm.js', import.meta.url);
  const location = existsSync(lantern) ? lantern : new URL('../oracle/asm.mjs', import.meta.url);
  const { assemble } = await import(location.href);
  return Object.fromEntries(Object.keys(partsByProgram).map((name) => {
    const source = programSource(name);
    const { bytes, image, labels, lines } = assemble(source);
    const rom = bytes ?? image;
    if (rom.length > 0x10000 || labels.entry !== 0) {
      throw new Error(`${name} must fit Lantern ROM and enter at address zero`);
    }
    return [name, { name, source, bytes: rom, labels, lines: lines ?? [], entry: labels.entry }];
  }));
}
