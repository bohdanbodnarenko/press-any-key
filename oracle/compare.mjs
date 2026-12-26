import { create as createReference } from "./rv32i-ref.mjs";
import { directedPrograms } from "./tests/directed.mjs";
import { generate } from "./gen-random.mjs";

function trapMatches(actual, expected) {
  return actual === expected || (actual != null && expected != null &&
    Object.keys(actual).length === 2 && actual.cause === expected.cause && actual.tval === expected.tval);
}

export function sameTrace(actual, expected) {
  return actual != null && expected != null && Object.keys(actual).length === Object.keys(expected).length &&
    Object.entries(expected).every(([field, value]) => Object.hasOwn(actual, field) &&
      (field === "trap" ? trapMatches(actual.trap, value) : Object.is(actual[field], value)));
}

function firstDifference(a, b) {
  if (a.length !== b.length) return Math.min(a.length, b.length);
  return a.findIndex((item, index) => item !== b[index]);
}

export function stateDifference(reference, candidate) {
  if (reference.pc !== candidate.pc) return { field: "pc", reference: reference.pc, candidate: candidate.pc };
  for (const field of ["registers", "memory"]) {
    const index = firstDifference(reference[field], candidate[field]);
    if (index !== -1) return { field, index, reference: reference[field][index] ?? null, candidate: candidate[field][index] ?? null };
  }
  return null;
}

export function prepare(program, factory) {
  const requests = [];
  const traps = [];
  const hook = (type) => (...args) => {
    const expected = program.hooks[requests.length];
    requests.push({ type, args });
    return expected?.result;
  };
  const config = {
    memorySize: program.memorySize, rv32e: Boolean(program.rv32e),
    ...(program.hooks ? { onLoad: hook("load"), onStore: hook("store") } : {}),
    onTrap: (trap, trace) => traps.push({ trap, trace }),
  };
  const machine = factory(config);
  machine.reset(program.image.slice(), program.entry);
  if (program.regs) {
    const state = machine.getState();
    for (const [key, word] of Object.entries(program.regs)) state.registers[key] = word;
    machine.setState(state);
  }
  return { machine, requests, traps };
}

function describe(program, step, details) {
  return JSON.stringify({
    program: program.name ?? "random", seed: program.seed, rv32e: Boolean(program.rv32e), step,
    specification: program.specification, ...details, source: program.source,
  }, null, 2);
}

function snapshot(state, record) {
  const start = Math.max(0, Math.min(state.pc, state.memory.length) - 8);
  const address = record?.memAddress ?? record?.trap?.tval;
  return {
    pc: state.pc, registers: [...state.registers], memorySize: state.memory.length,
    instructionBytes: { start, bytes: [...state.memory.slice(start, start + 24)] },
    accessBytes: address == null || address >= state.memory.length ? null :
      { start: address, bytes: [...state.memory.slice(address, address + 4)] },
  };
}

function callbacksMatch(reference, candidate) {
  return reference.requests.length === candidate.requests.length &&
    reference.requests.every((request, index) => {
      const other = candidate.requests[index];
      return request.type === other.type && firstDifference(request.args, other.args) === -1;
    }) &&
    reference.traps.length === candidate.traps.length &&
    reference.traps.every(({ trap, trace }, index) =>
      trapMatches(candidate.traps[index].trap, trap) && sameTrace(candidate.traps[index].trace, trace));
}

export function compareProgram(program, createCandidate) {
  let a;
  let b;
  try {
    a = prepare(program, createReference);
    b = prepare(program, createCandidate);
  } catch (error) {
    throw new Error(describe(program, 0, { phase: "initialization", error: String(error) }), { cause: error });
  }
  let aBefore = a.machine.getState();
  let bBefore = b.machine.getState();
  const initialDifference = stateDifference(aBefore, bBefore);
  if (initialDifference) throw new Error(describe(program, 0, { phase: "initial state", difference: initialDifference }));

  for (let index = 0; index < program.maxSteps; index++) {
    const reference = a.machine.step();
    let candidate;
    let bAfter;
    try {
      candidate = b.machine.step();
      bAfter = b.machine.getState();
    } catch (error) {
      throw new Error(describe(program, index, {
        reference, candidateError: String(error), before: snapshot(bBefore, reference),
      }), { cause: error });
    }
    const aAfter = a.machine.getState();
    const state = stateDifference(aAfter, bAfter);
    if (!sameTrace(candidate, reference) || state || !callbacksMatch(a, b)) {
      throw new Error(describe(program, index, {
        reference, candidate, stateDifference: state, before: snapshot(aBefore, reference),
        candidateAccess: snapshot(bBefore, candidate).accessBytes,
        referenceCallbacks: { requests: a.requests, traps: a.traps },
        candidateCallbacks: { requests: b.requests, traps: b.traps },
      }));
    }
    if (reference.trap) return index + 1;
    aBefore = aAfter;
    bBefore = bAfter;
  }
  if (program.seed !== undefined) throw new Error(describe(program, program.maxSteps, { error: "step bound exceeded" }));
  return program.maxSteps;
}

export function compareSuite(createCandidate, { seedCount = 128 } = {}) {
  const directed = directedPrograms();
  let steps = 0;
  let random = 0;
  for (const program of directed) steps += compareProgram(program, createCandidate);
  for (let seed = 0; seed < seedCount; seed++) {
    // Run both terminal traps in both register configurations.
    for (const rv32e of [false, true]) {
      steps += compareProgram(generate(seed, { rv32e }), createCandidate);
      random++;
    }
  }
  return { directed: directed.length, random, steps };
}

if (import.meta.main) {
  const [modulePath, count = "128"] = process.argv.slice(2);
  if (!modulePath || !/^\d+$/.test(count) || !Number.isSafeInteger(Number(count))) {
    throw new Error("Usage: node compare.mjs ./candidate.mjs [seed-count]");
  }
  const { pathToFileURL } = await import("node:url");
  const { resolve } = await import("node:path");
  const { create } = await import(pathToFileURL(resolve(modulePath)).href);
  if (typeof create !== "function") throw new Error("Candidate must export create(options)");
  console.log(JSON.stringify(compareSuite(create, { seedCount: Number(count) })));
}
