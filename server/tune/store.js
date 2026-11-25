// The tuner's own files in the data folder (<data>/tune), apart from the job store so the daily run
// never sees them:
//   approvals.json      pairings you approved or marked Never use, and skills you said you have
//                       ("I have this": the tuner may add them to a Skills line); starts empty
//   used.jsonl          one record per copy you marked used: job, base name + sha256, swaps, job text
//   bases/<name>.<sha>.docx  each base version a record points at, kept once, so a copy can be rebuilt
//   tmp/<id>.docx|.json      tuned copies: deleted when marked used, or after 7 days
// The tuned file itself is never kept: base + job text + swaps rebuild it exactly.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pairKey } from './tuner.js';

export const KEEP_DAYS = 7;
const ID = /^[a-f0-9]{16}$/;
const PAIR_MAX = 80;
const CLAIM_MAX = 500; // a requirement line, as the posting wrote it

const writeAtomic = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
};
const bad = (msg) => Object.assign(new Error(msg), { status: 400 });
export const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

export function tuneFiles(dir, now = () => new Date().toISOString()) {
  const root = path.join(dir, 'tune');
  const f = (...p) => path.join(root, ...p);

  function approvals() {
    let raw;
    try { raw = JSON.parse(fs.readFileSync(f('approvals.json'), 'utf8')); } catch (err) {
      if (err.code === 'ENOENT') return { approved: [], declined: [], claimed: [] };
      throw new Error(`tune/approvals.json could not be read: ${err.message}`);
    }
    return { approved: Array.isArray(raw?.approved) ? raw.approved : [], declined: Array.isArray(raw?.declined) ? raw.declined : [], claimed: Array.isArray(raw?.claimed) ? raw.claimed : [] };
  }

  /**
   * "I have this" on something a job asks for: kept as you wrote it (a skill, or a requirement line
   * that names one), or taken back. The tuner adds a gap it covers to the Skills line.
   */
  function setClaim(text, have) {
    if (typeof text !== 'string' || !text.trim() || text.length > CLAIM_MAX) throw bad(`what you have must be text up to ${CLAIM_MAX} characters`);
    if (typeof have !== 'boolean') throw bad('have is true or false');
    const s = approvals();
    const k = text.trim().toLowerCase();
    s.claimed = s.claimed.filter((c) => String(c.text).trim().toLowerCase() !== k);
    if (have) s.claimed.push({ text: text.trim(), date: now().slice(0, 10) });
    writeAtomic(f('approvals.json'), `${JSON.stringify(s, null, 1)}
`);
    return s;
  }

  /** Approve a pairing, or mark it Never use ('declined'). Replaces any earlier decision on it. */
  function setPairing(job, mine, decision) {
    if (!['approved', 'declined'].includes(decision)) throw bad('decision is approved or declined');
    for (const [v, what] of [[job, 'the job wording'], [mine, 'your wording']]) {
      if (typeof v !== 'string' || !v.trim() || v.length > PAIR_MAX) throw bad(`${what} must be text up to ${PAIR_MAX} characters`);
    }
    const s = approvals();
    const k = pairKey(job, mine);
    for (const list of ['approved', 'declined']) s[list] = s[list].filter((p) => pairKey(p.job, p.resume) !== k);
    s[decision].push({ job: job.trim(), resume: mine.trim(), date: now().slice(0, 10) });
    writeAtomic(f('approvals.json'), `${JSON.stringify(s, null, 1)}\n`);
    return s;
  }

  /** Delete tuned copies older than KEEP_DAYS. */
  function cleanup(days = KEEP_DAYS) {
    const cutoff = Date.parse(now()) - days * 86400000;
    let names = [];
    try { names = fs.readdirSync(f('tmp')); } catch { return; }
    for (const n of names) {
      const p = f('tmp', n);
      try { if (fs.statSync(p).mtimeMs < cutoff) fs.rmSync(p, { force: true }); } catch { /* gone already */ }
    }
  }

  /** Keep a tuned copy (and the base it came from) for download; returns its id. meta says what it was made from. */
  function saveTemp(bytes, baseBytes, meta) {
    cleanup();
    const id = crypto.randomBytes(8).toString('hex');
    fs.mkdirSync(f('tmp'), { recursive: true });
    fs.writeFileSync(f('tmp', `${id}.json`), JSON.stringify({ ...meta, at: now() }));
    fs.writeFileSync(f('tmp', `${id}.base.docx`), baseBytes);
    fs.writeFileSync(f('tmp', `${id}.docx`), bytes);
    return id;
  }
  function temp(id) {
    if (typeof id !== 'string' || !ID.test(id)) return null;
    try {
      return { bytes: fs.readFileSync(f('tmp', `${id}.docx`)), base: fs.readFileSync(f('tmp', `${id}.base.docx`)), meta: JSON.parse(fs.readFileSync(f('tmp', `${id}.json`), 'utf8')) };
    } catch { return null; }
  }
  const removeTemp = (id) => { if (ID.test(id)) for (const ext of ['docx', 'base.docx', 'json']) fs.rmSync(f('tmp', `${id}.${ext}`), { force: true }); };

  /** Keep one copy of a base version (named by its hash); returns the file name. */
  function keepBase(slug, bytes) {
    const sha = sha256(bytes);
    const name = `${String(slug).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'base'}.${sha.slice(0, 10)}.docx`;
    const p = f('bases', name);
    if (!fs.existsSync(p)) { fs.mkdirSync(f('bases'), { recursive: true }); fs.writeFileSync(p, bytes); }
    return name;
  }
  function base(name) {
    if (typeof name !== 'string' || !/^[a-z0-9-]+\.[a-f0-9]{10}\.docx$/.test(name)) return null;
    try { return fs.readFileSync(f('bases', name)); } catch { return null; }
  }

  function records() {
    let text;
    try { text = fs.readFileSync(f('used.jsonl'), 'utf8'); } catch { return []; }
    return text.split('\n').filter((l) => l.trim()).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  }
  function addRecord(rec) {
    fs.mkdirSync(root, { recursive: true });
    fs.appendFileSync(f('used.jsonl'), `${JSON.stringify(rec)}\n`);
    return rec;
  }
  const record = (id) => records().find((r) => r.id === id) || null;

  return { approvals, setPairing, setClaim, cleanup, saveTemp, temp, removeTemp, keepBase, base, records, addRecord, record, newId: () => crypto.randomBytes(8).toString('hex') };
}
