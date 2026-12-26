import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

export const loadLimit = 12;

export function hostLoad() {
  const text = execFileSync('/usr/sbin/sysctl', ['-n', 'vm.loadavg'], { encoding: 'utf8' });
  const load = Number(text.trim().match(/^\{?\s*(\d+(?:\.\d+)?)/)?.[1]);
  if (!Number.isFinite(load)) throw new Error('Could not read the one-minute vm.loadavg');
  return load;
}

export async function waitForCalm() {
  const deadline = Date.now() + 180_000;
  let load = hostLoad();
  while (load > loadLimit && Date.now() < deadline) {
    await delay(Math.min(5_000, Math.max(0, deadline - Date.now())));
    load = hostLoad();
  }
  return load;
}

export function loadRow(before, after = hostLoad()) {
  return { before, after, underLoad: Math.max(before, after) > loadLimit };
}

export const loadLabel = row => row ? `${row.before.toFixed(2)} → ${row.after.toFixed(2)}${row.underLoad ? ' · taken under load' : ''}` : '—';
