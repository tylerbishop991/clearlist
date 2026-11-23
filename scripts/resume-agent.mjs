// The résumé agent from the command line (the review screen in Clearlist comes later).
//   node scripts/resume-agent.mjs propose <notes file> [...]       propose facts and roles from your notes
//   node scripts/resume-agent.mjs facts                            everything in the bank, with what you'd confirm
//   node scripts/resume-agent.mjs confirm F1 role:qa ... | reject F3 ...
//   node scripts/resume-agent.mjs identity --name "..." --headline "..." --contact "a" --contact "b"
//   node scripts/resume-agent.mjs tailor --job <dedupe key> | --file <posting.txt> [--cap 2.5]
// Needs ANTHROPIC_API_KEY (or a saved `ant` login) for propose and tailor; each run stops at its cap.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { parseArgs } from 'node:util';
import { dataDir } from '../server/config.js';
import { loadBank, saveBank, setStatus, conflicts, quoteProblems, metadataProblems } from '../server/resume/facts.js';
import { proposeFacts } from '../server/resume/extract.js';
import { tailor } from '../server/resume/agent.js';
import { createClaude } from '../server/resume/claude.js';
import { isMain } from '../server/is-main.js';

const usd = (n) => `$${n.toFixed(2)}`;
const sourcesFile = (dir) => path.join(dir, 'resume', 'sources.json');
const lockFile = (dir) => path.join(dir, 'resume', 'propose.lock');

/** Quotes are matched by file name, so two notes files may never share one. */
function clashes(files) {
  const byName = new Map();
  for (const f0 of files) {
    const f = path.resolve(f0);
    const name = path.basename(f).toLowerCase();
    if (byName.has(name) && byName.get(name).toLowerCase() !== f.toLowerCase()) return `two notes files are both named ${path.basename(f)} (${byName.get(name)} and ${f}); rename one`;
    byName.set(name, f);
  }
  return null;
}
/** The notes files as { name: text }. A file that has moved is reported and skipped, not fatal. */
function readSources(files, warn = true) {
  const out = {};
  for (const f of files) {
    try { out[path.basename(f)] = fs.readFileSync(f, 'utf8'); } catch (err) {
      if (err.code !== 'ENOENT') throw err;
      if (warn) console.log(`note: ${f} is missing; facts quoted from it can't be confirmed until it's back`);
    }
  }
  return out;
}
const knownSources = (dir) => (fs.existsSync(sourcesFile(dir)) ? JSON.parse(fs.readFileSync(sourcesFile(dir), 'utf8')) : []);

/** Commands that change the bank wait for no one: they refuse while a propose run holds the bank. */
function assertUnlocked(dir) {
  if (fs.existsSync(lockFile(dir))) throw new Error(`a propose run is updating the bank; wait for it to finish (or, if none is running, delete ${lockFile(dir)})`);
}

/** An output name no earlier run used: time to the second, company, title and a hash of the posting. */
function outputName(outDir, job) {
  const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30);
  const hash = crypto.createHash('sha1').update(String(job.text)).digest('hex').slice(0, 6);
  const base = `${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}-${slug(job.company) || 'job'}-${slug(job.title) || 'posting'}-${hash}`;
  let name = base;
  for (let i = 2; fs.existsSync(path.join(outDir, `${name}.md`)); i++) name = `${base}-${i}`;
  return name;
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    job: { type: 'string' }, file: { type: 'string' }, cap: { type: 'string', default: '2.5' },
    name: { type: 'string' }, headline: { type: 'string' }, contact: { type: 'string', multiple: true } } });
  const [cmd, ...rest] = positionals;
  const dir = dataDir();
  const cap = Number(values.cap);
  if ((cmd === 'propose' || cmd === 'tailor') && !(Number.isFinite(cap) && cap > 0)) throw new Error(`--cap must be a positive number of dollars, not ${values.cap}`);
  let llm = null;
  try {
    if (cmd === 'propose') {
      if (!rest.length) throw new Error('name the notes files to read');
      assertUnlocked(dir);
      const files = [...new Map([...knownSources(dir), ...rest].map((f) => [path.resolve(f).toLowerCase(), path.resolve(f)])).values()];
      const clash = clashes(files);
      if (clash) throw new Error(clash);
      const sources = readSources(rest.map((f) => path.resolve(f)), false);
      for (const f of rest) if (sources[path.basename(f)] == null) throw new Error(`can't read ${f}`);
      fs.mkdirSync(path.dirname(lockFile(dir)), { recursive: true });
      fs.writeFileSync(lockFile(dir), String(process.pid), { flag: 'wx' });
      try {
        const bank = loadBank(dir);
        llm = createClaude({ capUsd: cap });
        const out = await proposeFacts({ sources, llm, previous: bank });
        saveBank(dir, out.bank);
        fs.writeFileSync(sourcesFile(dir), JSON.stringify(files, null, 2));
        console.log(`${out.added} new facts proposed; the bank has ${out.bank.facts.length} facts and ${out.bank.roles.length} roles.`);
        for (const d of out.dropped) console.log(`dropped: ${d.problem}: ${d.quote}`);
        for (const c of out.conflicts) console.log(`for you to decide: ${c}`);
        for (const h of out.headlines) console.log(`suggested header line: ${h}`);
      } finally { fs.rmSync(lockFile(dir), { force: true }); }
      return;
    }
    const bank = loadBank(dir);
    if (cmd === 'facts') {
      const sources = readSources(knownSources(dir));
      const bad = new Map(quoteProblems(bank, sources).map((p) => [p.id, p.problem]));
      console.log(`${bank.identity.name || '(no name set)'} | ${bank.identity.headlineDefault || '(no header line set)'}`);
      for (const r of bank.roles) console.log(`role:${r.id} ${r.status || 'proposed'}  ${r.title}, ${r.employer}  ${r.start} to ${r.end || 'now'}  ${r.location || ''}`);
      for (const f of bank.facts) {
        const role = bank.roles.find((r) => r.id === f.roleId);
        const meta = metadataProblems(f);
        const warn = [bad.get(f.id), ...meta.problems, meta.ceiling < f.verbCeiling ? `the quote only supports level ${meta.ceiling} verbs` : null].filter(Boolean);
        console.log(`\n${f.id} ${f.status} ${f.kind}${role ? ` at ${role.employer} (${role.title}, role:${role.id})` : f.roleId ? ` (unknown role ${f.roleId})` : ''}: ${f.claim}`);
        console.log(`   from ${f.source.file}: "${f.source.quote}"${warn.length ? `  [${warn.join('; ')}]` : ''}`);
        console.log(`   strongest verb ${f.verbCeiling}; numbers ${(f.numbers || []).map((x) => `${x.estimate ? '~' : ''}${x.value}${x.atLeast ? '+' : ''} ${x.unit}`).join(', ') || 'none'}; tools ${(f.tools || []).join(', ') || 'none'}${f.forbid?.length ? `; never say ${f.forbid.join(' / ')}` : ''}`);
        for (const v of f.variants || []) console.log(`   wording: ${v}`);
      }
      for (const c of conflicts(bank)) console.log(`conflict: ${c.problem}`);
      return;
    }
    if (cmd === 'confirm' || cmd === 'reject') {
      assertUnlocked(dir);
      if (!rest.length) throw new Error(`name the facts or roles to ${cmd}`);
      // Only confirming needs the notes (to check each quote); rejecting never does.
      const sources = cmd === 'confirm' ? readSources(knownSources(dir)) : null;
      for (const id of rest) setStatus(bank, id, cmd === 'confirm' ? 'confirmed' : 'rejected', sources);
      saveBank(dir, bank);
      console.log(`${cmd}ed ${rest.join(', ')}`);
      return;
    }
    if (cmd === 'identity') {
      assertUnlocked(dir);
      if (values.name == null && values.headline == null && !values.contact) throw new Error('give --name, --headline or --contact');
      if (values.name != null) bank.identity.name = values.name;
      if (values.headline != null) bank.identity.headlineDefault = values.headline;
      if (values.contact) bank.identity.contact = values.contact;
      saveBank(dir, bank);
      console.log('saved');
      return;
    }
    if (cmd === 'tailor') {
      let job;
      if (values.file) job = { title: '', company: '', text: fs.readFileSync(values.file, 'utf8') };
      else if (values.job) {
        const { openStore } = await import('../server/sourcing/store.js');
        const store = openStore(path.join(dir, 'sourcing.db'));
        const j = store.db.prepare('SELECT title, company, description FROM sourced_jobs WHERE dedupe_key = ? ORDER BY (closed_at IS NULL) DESC, id LIMIT 1').get(values.job);
        store.close();
        if (!j) throw new Error(`no job ${values.job}`);
        job = { title: j.title || '', company: j.company || '', text: j.description || '' };
      } else throw new Error('give --job <dedupe key> or --file <posting.txt>');
      if (String(job.text).trim().length < 200) throw new Error('the posting has no description to tailor to (under 200 characters); use --file with the posting text');
      const outDir = path.join(dir, 'resume', 'out');
      fs.mkdirSync(outDir, { recursive: true });
      llm = createClaude({ capUsd: cap });
      const out = await tailor({ job, bank, llm, onStep: (s) => console.log(`... ${s}`) });
      const name = outputName(outDir, job);
      fs.writeFileSync(path.join(outDir, `${name}.md`), out.markdown);
      fs.writeFileSync(path.join(outDir, `${name}.json`), JSON.stringify(out, null, 2));
      console.log(`\n${out.markdown}`);
      for (const r of out.report) if (r.history.length) console.log(`${r.id}: ${r.history.map((h) => h.step).join(' -> ')}`);
      if (out.removed.length) console.log(`left out (no true wording passed): ${out.removed.join(', ')}`);
      for (const e of out.keywords.errors) console.log(`KEYWORD PROBLEM: ${e}`);
      for (const f of out.keywords.flags) console.log(`keyword note: ${f}`);
      console.log(`Gaps (private): ${out.gaps.map((g) => `${g.requirement} (${g.angle})`).join('; ') || 'none'}`);
      console.log(`Saved ${path.join(outDir, name)}.md and .json`);
      return;
    }
    throw new Error('commands: propose, facts, confirm, reject, identity, tailor');
  } finally {
    // Every paid run reports what it spent, even when it failed part-way.
    if (llm) console.log(`Cost ${usd(llm.spent)} of the ${usd(cap)} cap.`);
  }
}

if (isMain(import.meta.url)) main().catch((err) => { console.error(err.message); process.exit(1); });
