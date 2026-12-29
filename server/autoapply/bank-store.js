// The answer bank on disk: <data>/answer-bank.json, written whole through a temp file with the
// last ten versions kept beside it (answer-bank.json.bak-<time>), like wants.json. A missing file
// is a fresh bank; a damaged one is an error, never quietly replaced. Export and import go through
// the same validation; an import never carries consent (consent.js keeps its own records).
import fs from 'node:fs';
import path from 'node:path';
import { defaultBank, validateBank } from './answer-bank.js';

const KEEP = 10;
const NAME = 'answer-bank.json';

export function bankStore({ dir, confirmedSkills = () => new Set() }) {
  const file = path.join(dir, NAME);
  const skills = () => (typeof confirmedSkills === 'function' ? confirmedSkills() : confirmedSkills);

  function readJson(f) {
    try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, '')); } catch (err) {
      if (err.code === 'ENOENT') throw err;
      throw new Error(`${f} is not valid JSON`);
    }
  }

  /**
   * The bank (a fresh one when none is saved) and the skills whose years were left out because the
   * résumé bank no longer confirms them. Throws on a damaged file.
   */
  function loadWithNotes() {
    if (!fs.existsSync(file)) return { bank: defaultBank(), droppedYears: [] };
    const droppedYears = [];
    try {
      return { bank: validateBank(readJson(file), { confirmedSkills: skills(), droppedYears }), droppedYears };
    } catch (err) { throw new Error(`${file}: ${err.message}`); }
  }

  /** The bank, without years for skills no longer confirmed. */
  function load() { return loadWithNotes().bank; }

  /** Check and save the bank. Returns what was saved. */
  function save(raw, { at = new Date().toISOString() } = {}) {
    const bank = validateBank(raw, { confirmedSkills: skills() });
    fs.mkdirSync(dir, { recursive: true });
    if (fs.existsSync(file)) {
      const bak = `${file}.bak-${at.replace(/[:.]/g, '-')}`;
      if (!fs.existsSync(bak)) fs.copyFileSync(file, bak);
      const old = fs.readdirSync(dir).filter((n) => n.startsWith(`${NAME}.bak-`)).sort();
      for (const n of old.slice(0, Math.max(0, old.length - KEEP))) fs.rmSync(path.join(dir, n));
    }
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(bank, null, 2)}\n`);
    fs.renameSync(tmp, file);
    return bank;
  }

  /** Write the bank to `dest` (refuses to overwrite). Returns the path. */
  function exportTo(dest) {
    const bank = load();
    fs.writeFileSync(dest, `${JSON.stringify({ kind: 'clearlist-answer-bank', ...bank }, null, 2)}\n`, { flag: 'wx' });
    return dest;
  }

  /**
   * Read a bank from `src`, check it, and save it (the old one is kept as a backup). Returns the
   * bank and what it carried in already approved, so the caller can say so.
   */
  function importFrom(src, { at } = {}) {
    let raw;
    try { raw = readJson(src); } catch (err) { throw new Error(err.code === 'ENOENT' ? `${src} does not exist` : err.message); }
    if (!raw || typeof raw !== 'object' || raw.kind !== 'clearlist-answer-bank') throw new Error(`${src} is not an answer-bank export`);
    const { kind, ...bank } = raw;
    const saved = save(bank, at ? { at } : {});
    const carried = {
      approvedFreeText: Object.values(saved.freeText).filter((e) => e.approvedAt).length,
      confirmedKnockouts: saved.knockouts.filter((k) => k.status === 'confirmed').length,
    };
    return { bank: saved, carried };
  }

  return { load, loadWithNotes, save, exportTo, importFrom, path: file };
}
