import { assemble } from '../../src/asm.js';
import { compile } from '../compiler.js';
import { explainInstruction } from './word.js';

export { explainInstruction };

function listing(text) {
  return text.split(/\r\n?|\n/).map((text, index) => ({
    line: index + 1, text, addresses: [],
  }));
}

export function buildSoftwareView(source, { language = 'lantern', base = 0, codeWords = [] } = {}) {
  if (language !== 'lantern' && language !== 'assembly') throw new Error(`Unknown language '${language}'`);
  if (language === 'lantern' && base !== 0) throw new Error('Lantern source starts at address zero');
  const compiled = language === 'lantern' ? compile(source) : null;
  const assembly = compiled?.assembly ?? source;
  const { bytes, labels, lines } = assemble(assembly, { base });
  const sourceLines = listing(source).map(row => ({ ...row, assemblyLines: [] }));
  const assemblyLines = listing(assembly).map(row => ({
    ...row, sourceLine: compiled ? null : row.line, data: [],
  }));
  const instructions = [];
  const byAddress = new Map();
  const usesByField = new Map();
  const words = new Set(codeWords);
  if (!compiled) sourceLines.forEach(row => row.assemblyLines.push(row.line));
  for (const record of lines) {
    const { addr, lineNo, size } = record;
    const row = assemblyLines[lineNo - 1];
    const chunk = Array.from(bytes.subarray(addr - base, addr - base + size));
    const explicitWord = words.delete(addr);
    if (explicitWord && (size !== 4 || addr % 4 !== 0)) {
      throw new Error(`Expected a four-byte aligned record at address ${addr}`);
    }
    if (record.word === undefined && !explicitWord) {
      row.data.push({ address: addr, bytes: chunk });
      continue;
    }

    const word = record.word ?? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(addr - base, true);
    const sourceLine = compiled ? compiled.sourceMap.addressToLine[addr] : lineNo;
    const instruction = { ...explainInstruction(word, addr), bytes: chunk, assemblyLine: lineNo, sourceLine };
    instructions.push(instruction);
    byAddress.set(addr, instruction);
    row.addresses.push(addr);
    row.sourceLine = sourceLine;
    if (sourceLine !== null) {
      const sourceRow = sourceLines[sourceLine - 1];
      sourceRow.addresses.push(addr);
      if (compiled && sourceRow.assemblyLines.at(-1) !== lineNo) sourceRow.assemblyLines.push(lineNo);
    }
    for (const field of instruction.fields) {
      const keys = field.id === field.name ? [field.name] : [field.name, field.id];
      for (const key of keys) {
        if (!usesByField.has(key)) usesByField.set(key, []);
        usesByField.get(key).push({ address: addr, fieldId: field.id });
      }
    }
  }
  if (words.size) throw new Error(`No assembly record at address ${words.values().next().value}`);
  return {
    language, sourceLines, assemblyLines, instructions, byAddress, usesByField, bytes, labels,
    entry: compiled?.entry ?? labels.entry ?? base,
    halt: compiled?.halt ?? null,
  };
}
