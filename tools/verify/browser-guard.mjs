import { execFile } from 'node:child_process';
import { rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { chromeClones } from './engine.mjs';

const execute = promisify(execFile);

export async function ownedChromeProcesses(profileRoot) {
  const { stdout } = await execute('/bin/ps', ['-axww', '-o', 'pid=,command=']);
  return stdout.split('\n').flatMap(line => {
    const match = /^\s*(\d+)\s+(.+)$/.exec(line);
    if (!match) return [];
    const [, pid, args] = match;
    const profile = args.match(/(?:^| )--user-data-dir=(\S*playwright_chromiumdev_profile-\S+)/)?.[1];
    return profile && /(?:^| )--headless(?: |$)/.test(args) && dirname(profile) === profileRoot ? [{ pid: Number(pid), profile }] : [];
  });
}

export async function auditChrome(out, profileRoot, startedMs) {
  const [clones, left] = await Promise.all([chromeClones(startedMs), ownedChromeProcesses(profileRoot)]);
  await Promise.all([
    writeFile(join(out, 'chrome-clones.json'), `${JSON.stringify(clones, null, 2)}\n`),
    writeFile(join(out, 'chrome-processes.json'), `${JSON.stringify({ profileRoot, left }, null, 2)}\n`)
  ]);
  return { clones, left };
}

function alive(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code !== 'ESRCH'; }
}

export async function cleanupProfileRoot(profileRoot) {
  if (!/^\/private\/tmp\/pkv-[A-Za-z0-9]{6}$/.test(profileRoot)) throw new Error('Refusing to clean an unmanaged Chrome profile path');
  await rm(profileRoot, { recursive: true, force: true });
}

async function guard(parent, profileRoot, out, start) {
  while (alive(parent)) await delay(400);
  await delay(250); // let a launch already in flight reach exec before checking its profile
  for (const [signal, graceMs] of [['SIGTERM', 2_000], ['SIGKILL', 400]]) {
    const left = await ownedChromeProcesses(profileRoot);
    if (left.length === 0) break;
    for (const { pid } of left) {
      try { process.kill(pid, signal); }
      catch (error) { if (error.code !== 'ESRCH') throw error; }
    }
    await delay(graceMs);
  }
  const { left } = await auditChrome(out, profileRoot, Number(start));
  if (!left.length) await cleanupProfileRoot(profileRoot);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url) && process.argv[2] === 'watch') {
  await guard(Number(process.argv[3]), ...process.argv.slice(4));
}
