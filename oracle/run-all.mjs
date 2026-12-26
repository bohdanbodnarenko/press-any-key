import { create as createCheck } from "./rv32i-check.mjs";
import { compareSuite } from "./compare.mjs";
import { checkAssembler, checkDirected, checkMachineInterface } from "./tests/checks.mjs";
import { crossCheck } from "./tests/cross-check.mjs";

export function runAll() {
  return {
    directed: checkDirected(),
    assembler: checkAssembler(),
    machineApi: checkMachineInterface(),
    lockstep: compareSuite(createCheck),
    crossCheck: crossCheck(),
  };
}

if (import.meta.main) console.log(JSON.stringify(runAll(), null, 2));
