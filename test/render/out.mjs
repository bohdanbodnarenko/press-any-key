// Where a measuring script may write. The page under test is chosen with PAK_PAGE, never by an argument, and a result goes only
// where `--out` says: a .json or .log file. Everything else ends the script with code 2 before it does anything.
import { existsSync, writeFileSync } from 'node:fs';

function refuse(line) {
  console.error(line);
  process.exit(2);
}

/** The path after `--out`, or null. Refuses any other argument, unless `rest` allows them. */
function outPath(rest) {
  const args = process.argv.slice(2);
  const at = args.indexOf('--out');
  const path = at < 0 ? null : args.splice(at, 2)[1];
  if (at >= 0 && !path) refuse('--out needs a path');
  if (!rest && args.length) refuse(`unknown argument ${args[0]}: choose the page with PAK_PAGE=<page>, the output with --out <file>`);
  if (path && /\.html?$/i.test(path)) refuse(`will not write to a page: ${path}`);
  return [path, args];
}

/** For numbers: `--out file.json`. Returns a function that writes them, or does nothing without --out. */
export function jsonOut() {
  const [path] = outPath(false);
  if (path && !/\.(json|log)$/i.test(path)) refuse(existsSync(path) ? `already exists and is not a .json or .log file: ${path}` : `--out must end in .json or .log: ${path}`);
  return (value) => { if (path) writeFileSync(path, JSON.stringify(value, null, 1)); };
}

/** For pictures: `--out prefix` becomes prefix-name.png. Returns [name => path, or null without --out; the other arguments]. */
export function pictureOut(rest = false) {
  const [prefix, args] = outPath(rest);
  if (prefix && existsSync(prefix)) refuse(`already exists: ${prefix} (give the first part of the pictures' names)`);
  return [prefix ? (name) => `${prefix}-${name}.png` : null, args];
}
