// Can index.html ask anyone for anything? node test/verify/self-contained.mjs [page.html]
// Reads the file as text. Exit 1 if it holds an address, a loader or an outside file. test/verify/offline.mjs
// checks the same thing by running the page.
import { readFileSync } from 'node:fs';

const file = process.argv[2] || 'index.html';
const html = readFileSync(file, 'utf8');
const lineOf = (i) => html.slice(0, i).split('\n').length;
const RULES = [
  ['an address', /\b(?:https?|wss?|ftp):\/\/[^\s'"`)<>]*/gi],
  ['an address without a scheme', /(?:src|href|action|poster|data)\s*=\s*["']?\/\/[^\s'">]+|url\(\s*["']?\/\//gi],
  // A call, or the function taken from the window. "Fetch" is also a step of the machine, so the word alone is not one,
  // and neither is a method of that name: fetch() { ... }.
  ['fetch', /(?<![.\w'-])fetch\((?![^()]*\)\s*\{)|\b(?:window|globalThis|self|top)\s*(?:\?\.|\.)\s*fetch\b|\[\s*['"`]fetch['"`]\s*\]/g],
  ['XMLHttpRequest', /\bXMLHttpRequest\b/g],
  ['WebSocket', /\bWebSocket\w*\b/g],
  ['WebTransport or WebRTC', /\bWebTransport\b|\bRTCPeerConnection\b/g],
  ['EventSource', /\bEventSource\b/g],
  ['sendBeacon', /\bsendBeacon\b/g],
  ['a module or script from elsewhere', /\bimport\s*\(|^\s*import\s+[\w{*'"]|\bimportScripts\b|<script\b[^>]*\bsrc\b/gm],
  ['a worker', /\bnew\s+(?:Shared)?Worker\b|\bserviceWorker\b|\bWorklet\b/g],
  // The one link the page has is its own tab icon, a picture written out in the page itself.
  ['a style sheet, font or icon from elsewhere', /<link\b(?! rel="icon" href="data:image\/png;base64,[A-Za-z0-9+\/=]+">)[^>]*>|@import\b|@font-face\b|\bnew\s+FontFace\b/gi],
  ['a file in a style', /url\(\s*(?!["']?(?:data:|blob:|#))[^)]*\)/gi],
  ['an image, frame, sound or object', /<(?:img|iframe|video|audio|source|object|embed|base)\b[^>]*>|\bnew\s+(?:Image|Audio)\b/gi],
  ['a form that sends', /<form\b[^>]*\baction\b/gi],
  ['a page that leaves', /\bwindow\.open\s*\(|\blocation\s*=[^=]|\blocation\.(?:assign|replace)\s*\(/g],
];
let bad = 0;
console.log(`${file}: ${html.length} characters`);
for (const [what, rule] of RULES) {
  const hits = [...html.matchAll(rule)];
  bad += hits.length;
  console.log(`${hits.length ? 'FOUND' : 'none '}  ${what}${hits.slice(0, 5).map((m) => `\n         line ${lineOf(m.index)}: ${m[0].trim().slice(0, 100)}`).join('')}`);
}
const policy = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1] || '';
const closed = /default-src 'none'/.test(policy) && !/connect-src|\*|https?:/.test(policy);
console.log(`${closed ? 'closed' : 'OPEN  '} content policy: ${policy || 'none'}`);
process.exitCode = bad || !closed ? 1 : 0;
