import { INSTRUCTIONS, regNumber } from '../../src/isa.js';
import { scanLantern } from '../parser.js';
import { buildSoftwareView } from '../softview/index.js';

function scanAssembly(source) {
  const pattern = /\r\n?|\n|[^\S\r\n]+|(?:[#;]|\/\/)[^\r\n]*|"(?:\\[^\r\n]|[^"\\\r\n])*"?|'(?:\\[^\r\n]|[^'\\\r\n])*'?|\d[\w.$]*|[A-Za-z_.$][\w.$]*|<<|>>|[-+*/%&|^~(),:]|./gy;
  const colon = /[^\S\r\n]*:/y;
  const tokens = [];
  let line = 1;
  let lineStart = 0;
  let expectingOperation = true;
  for (const match of source.matchAll(pattern)) {
    const [text] = match;
    const start = match.index;
    const end = start + text.length;
    if (text === '\r' || text === '\n' || text === '\r\n') {
      line++;
      lineStart = end;
      expectingOperation = true;
      continue;
    }
    if (text.trim() === '') continue;

    colon.lastIndex = end;
    const label = /^(?:[0-9]+|[A-Za-z_.$][\w.$]*)$/.test(text) && colon.test(source);
    let kind = 'invalid';
    if (/^(?:[#;]|\/\/)/.test(text)) kind = 'comment';
    else if (label) kind = 'label';
    else if (text.startsWith('"')) kind = 'string';
    else if (text.startsWith("'")) kind = 'number';
    else if (/^[0-9]+[bf]$/.test(text)) kind = 'identifier';
    else if (/^(?:0[xX][\da-fA-F]+|0[bB][01]+|[0-9]+)$/.test(text)) kind = 'number';
    else if (expectingOperation && text.startsWith('.')) kind = 'directive';
    else if (expectingOperation && (Object.hasOwn(INSTRUCTIONS, text.toLowerCase()) || /^[A-Za-z_]/.test(text))) kind = 'mnemonic';
    else if (regNumber(text) >= 0) kind = 'register';
    else if (/^[A-Za-z_.$]/.test(text)) kind = 'identifier';
    else if (/^[(),:]$/.test(text)) kind = 'punctuation';
    else if (/^[-+*/%&|^~<>]+$/.test(text)) kind = 'operator';
    if (kind !== 'label' && text !== ':') expectingOperation = false;
    tokens.push({ text, kind, line, column: start - lineStart + 1, start, end });
  }
  return tokens;
}

export function highlightTokens(source, language = 'lantern') {
  if (language === 'lantern') return scanLantern(source).slice(0, -1);
  if (language === 'assembly') return scanAssembly(source);
  throw new Error(`Unknown language '${language}'`);
}

function diagnostic(error, source, tokens) {
  const match = /^line (\d+)(?:, column (\d+))?: (.*)$/s.exec(error.message);
  const lines = source.split(/\r\n?|\n/);
  const line = match ? Number(match[1]) : 1;
  const text = lines[line - 1] ?? '';
  const exact = match?.[2] !== undefined;
  const column = exact ? Number(match[2]) : 1;
  const token = exact ? tokens.find(token => token.line === line && token.column === column) : null;
  const endColumn = exact ? column + (token?.text.length ?? 0) : text.length + 1;
  return {
    line, column, endColumn, precision: exact ? 'token' : match ? 'line' : 'document',
    message: match ? match[3] : error.message,
  };
}

export function analyzeDocument(source, options = {}) {
  const tokens = highlightTokens(source, options.language);
  try {
    return { tokens, diagnostics: [], view: buildSoftwareView(source, options) };
  } catch (error) {
    return { tokens, diagnostics: [diagnostic(error, source, tokens)], view: null };
  }
}

export function executionHighlight(view, address) {
  const instruction = view?.byAddress.get(address);
  return instruction ? {
    address, sourceLine: instruction.sourceLine, assemblyLine: instruction.assemblyLine,
  } : null;
}
