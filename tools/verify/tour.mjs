import { inspectHooks, open, standalone, viewports, waitCameraRest, withPage, writeJson } from './common.mjs';

const testKey = 'A';
const keyCode = testKey.charCodeAt(0);
const addi = 0xfe050293;
const kinds = ['keyboard', 'register', 'fetch', 'decode', 'execute', 'adder', 'gate', 'transistors', 'store', 'latch', 'pixel'];
const isBit = value => value === 0 || value === 1;
const isWord = value => Number.isInteger(value) && value >= -0x80000000 && value <= 0xffffffff;
const eqWord = (actual, expected) => isWord(actual) && isWord(expected) && (actual >>> 0) === (expected >>> 0);

function expectedCarries(a, b) {
  const carries = [0];
  for (let bit = 0; bit < 32; bit++) {
    const inputs = ((a >>> bit) & 1) + ((b >>> bit) & 1);
    carries.push(Number(inputs + carries[bit] >= 2));
  }
  return carries;
}

function gateOutput(type, inputs) {
  const widths = { INV: 1, NAND2: 2, NAND3: 3, NAND4: 4, NOR2: 2, NOR3: 3, NOR4: 4, AOI21: 3, AOI22: 4, OAI21: 3, OAI22: 4 };
  if (!Array.isArray(inputs) || !Object.hasOwn(widths, type) || inputs.length !== widths[type] || !inputs.every(isBit)) return null;
  const [a, b, c, d] = inputs;
  if (type === 'INV') return 1 - a;
  if (type.startsWith('NAND')) return Number(inputs.includes(0));
  if (type.startsWith('NOR')) return Number(!inputs.includes(1));
  const pullDown = { AOI21: (a & b) | c, AOI22: (a & b) | (c & d), OAI21: (a | b) & c, OAI22: (a | b) & (c | d) };
  return 1 - pullDown[type];
}

function checkClaim(kind, proof, earlier) {
  const gate = () => isBit(proof.out) && proof.out === gateOutput(proof.type, proof.inputs);
  const operands = () => eqWord(proof.a, keyCode) && eqWord(proof.b, -32);
  switch (kind) {
    case 'keyboard': return [['The held key reaches the keyboard port', proof.code === keyCode]];
    case 'register': return [['The keyboard read leaves the key code in a0', proof.index === 10 && eqWord(proof.value, keyCode)]];
    case 'fetch': return [
      ['The aligned program counter addresses the ROM fetch', Number.isInteger(proof.pc) && proof.pc >= 0 && proof.pc < 0x10000 && proof.pc % 4 === 0 && proof.address === proof.pc],
      ['The fetched and ROM words encode addi t0, a0, -32', eqWord(proof.word, addi) && eqWord(proof.romWord, addi)]
    ];
    case 'decode': return [['The fetched word decodes to an add-immediate with the expected registers and signed immediate',
      eqWord(proof.word, earlier.fetch?.word) && proof.rs1 === 10 && proof.rd === 5 && proof.immediate === -32 && proof.alu === 'add']];
    case 'execute': return [
      ['The datapath receives the key code and the sign-extended immediate', operands()],
      ['The index equals key code minus 32', eqWord(proof.result, keyCode - 32)]
    ];
    case 'adder': {
      const expected = expectedCarries(keyCode, -32);
      return [
        ['The ripple adder has the expected operands and sum', operands() && eqWord(proof.sum, keyCode - 32)],
        ['Carry-in and all 32 carry-outs match the ripple recurrence', Array.isArray(proof.carries) && proof.carries.length === 33 && expected.every((bit, i) => proof.carries[i] === bit)]
      ];
    }
    case 'gate': return [['The selected gate has a stable ID and its output matches its live inputs', typeof proof.gateId === 'string' && !!proof.gateId && gate()]];
    case 'transistors': return [
      ['The transistor network is the selected gate and matches its truth function', proof.gateId === earlier.gate?.gateId && proof.type === earlier.gate?.type && gate()],
      ['Exactly the appropriate supply rail has a conducting path', proof.nmosPath === (proof.out === 0) && proof.pmosPath === (proof.out === 1)]
    ];
    case 'store': return [
      ['An effective byte address derived from base plus offset selects VRAM', isWord(proof.base) && Number.isInteger(proof.offset) &&
        proof.offset >= -2048 && proof.offset <= 2047 && Number.isInteger(proof.address) && proof.address >= 0x20000 && proof.address < 0x20400 && eqWord(proof.address, (proof.base + proof.offset) >>> 0)],
      ['An active byte write carries at least one lit bit', proof.wrote === true && Number.isInteger(proof.data) && proof.data >= 1 && proof.data <= 255]
    ];
    case 'latch': return [['A bit written by that store changes its live latch from 0 to 1',
      !!earlier.store && proof.address === earlier.store.address && Number.isInteger(proof.bit) && proof.bit >= 0 && proof.bit < 8 &&
      ((earlier.store.data >>> proof.bit) & 1) === 1 && proof.before === 0 && proof.value === 1]];
    case 'pixel': {
      const latch = earlier.latch;
      const address = latch?.address - 0x20000;
      return [['The addressed VRAM latch lights the corresponding screen pixel', !!latch && latch.value === 1 && proof.value === 1 &&
        proof.x === (address & 15) * 8 + 7 - latch.bit && proof.y === (address >>> 4)]];
    }
    default: return [['The stop declares a supported claim kind', false]];
  }
}

export async function tourStops(page) {
  return page.evaluate(() => globalThis.pressAnyKeyVerify?.tour?.stops ?? null);
}

export async function waitTourStop(page, id) {
  await page.waitForFunction(id => globalThis.pressAnyKeyVerify.tour.read()?.id === id, id);
  const cameraRest = await waitCameraRest(page);
  if (cameraRest && !cameraRest.atRest) throw new Error(`Camera was still moving 3 s after the tour reached ${id}`);
  const stop = await page.evaluate(() => globalThis.pressAnyKeyVerify.tour.read());
  return { ...stop, cameraRest };
}

export async function nextTourStop(page) {
  await page.evaluate(async () => {
    let timeout;
    try {
      await Promise.race([
        globalThis.pressAnyKeyVerify.tour.next(),
        new Promise((_resolve, reject) => { timeout = setTimeout(() => reject(new Error('Tour did not settle')), 5_000); })
      ]);
    } finally {
      clearTimeout(timeout);
    }
  });
}

export async function tour(options) {
  const runs = [];
  for (const viewport of viewports) {
    runs.push(await withPage(options, viewport, async page => {
      await open(page, options.url);
      await inspectHooks(page);
      const metadata = await tourStops(page);
      if (!metadata) return { viewport, status: 'unavailable', note: 'No tour proof hooks were exposed.' };
      if (!Array.isArray(metadata) || metadata.some(stop => typeof stop?.id !== 'string') || new Set(metadata.map(stop => stop.id)).size !== metadata.length) {
        throw new Error('tour.stops must contain distinct string IDs');
      }
      const orderMatches = metadata.length === kinds.length && kinds.every((kind, index) => metadata[index].kind === kind);
      if (!metadata.length) return { viewport, status: 'fail', orderMatches, stops: [] };
      const earlier = {};
      const stops = [];
      await page.keyboard.down(testKey);
      try {
        // Read the port while the browser still holds the key down.
        const first = await waitTourStop(page, metadata[0].id);
        earlier[metadata[0].kind] = first.proof;
        stops.push({ ...metadata[0], proof: first.proof, cameraRest: first.cameraRest, checks: checkClaim(metadata[0].kind, first.proof ?? {}, earlier) });
      } finally {
        await page.keyboard.up(testKey);
      }
      for (const stop of metadata.slice(1)) {
        await nextTourStop(page);
        const { proof, cameraRest } = await waitTourStop(page, stop.id);
        stops.push({ ...stop, proof, cameraRest, checks: checkClaim(stop.kind, proof ?? {}, earlier) });
        if (kinds.includes(stop.kind)) earlier[stop.kind] = proof;
      }
      const pass = orderMatches && stops.every(stop => stop.checks.every(([, passed]) => passed));
      return { viewport, status: pass ? 'pass' : 'fail', orderMatches, stops };
    }));
  }
  const result = await writeJson(options.out, 'tour', { testKey, runs });
  return { ...result, incomplete: runs.some(run => run.status === 'fail') };
}

await standalone(import.meta.url, 'tour', tour);
