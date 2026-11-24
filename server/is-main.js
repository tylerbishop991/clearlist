// Whether a module is the script node was started with. Compares real paths: the daily runner
// starts scripts through the releases\current junction, while import.meta.url names the release
// folder it points at, so a plain path comparison is false there and main() silently never ran.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const real = (p) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };

export function isMain(importMetaUrl, argv1 = process.argv[1]) {
  if (!argv1) return false;
  const a = real(path.resolve(argv1));
  const b = real(fileURLToPath(importMetaUrl));
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}
