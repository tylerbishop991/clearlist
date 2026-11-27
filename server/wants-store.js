// What you want, kept in <data>/wants.json: written whole through a temp file, with the last ten
// versions kept beside it as wants.json.bak-<time>. A missing file means "not said yet"; a damaged
// one is an error, never quietly replaced.
import fs from 'node:fs';
import path from 'node:path';
import { validateWants } from './matching/wants.js';

const KEEP = 10;

export function wantsStore({ dir }) {
  const file = path.join(dir, 'wants.json');

  /** What you want, or null when you haven't said yet. Throws on a damaged file. */
  function load() {
    if (!fs.existsSync(file)) return null;
    let raw;
    try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { throw new Error(`${file} is not valid JSON`); }
    try { return { ...validateWants(raw), confirmedAt: typeof raw.confirmedAt === 'string' ? raw.confirmedAt : null }; } catch (err) { throw new Error(`${file}: ${err.message}`); }
  }

  /** Check and save What you want. Returns what was saved. */
  function save(raw, { at = new Date().toISOString() } = {}) {
    const wants = { ...validateWants(raw), confirmedAt: at };
    fs.mkdirSync(dir, { recursive: true });
    if (fs.existsSync(file)) {
      const bak = `${file}.bak-${at.replace(/[:.]/g, '-')}`;
      if (!fs.existsSync(bak)) fs.copyFileSync(file, bak);
      const old = fs.readdirSync(dir).filter((n) => n.startsWith('wants.json.bak-')).sort();
      for (const n of old.slice(0, Math.max(0, old.length - KEEP))) fs.rmSync(path.join(dir, n));
    }
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(wants, null, 2)}\n`);
    fs.renameSync(tmp, file);
    return wants;
  }

  return { load, save, path: file };
}
