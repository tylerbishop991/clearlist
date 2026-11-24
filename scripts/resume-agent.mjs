// The résumé agent from the command line (the review screen in Clearlist comes later).
// Every line on a résumé is one you approved; tracks are your few résumés, each a playlist of lines.
//
//   Facts      propose <notes file> [...]  · facts · confirm F1 role:qa ... · reject F3 ...
//   About you  identity --name "..." --headline "..." --contact a --contact b
//              goals --role "Marketing Coordinator" --role "..." [--notes "..."] [--max-tracks 4]
//              section role:<id> <section id> "<a label you wrote, e.g. Extra duties, 6 months>"
//              swap "<specific words>" "<more general words>"
//              tool "<name>" [--alias "<other name>"] [--broader "<category>"]   (a tool the shared list lacks)
//              facttool F3 "<tool>"   (put that tool on a fact whose quote names it)
//   Tracks     draft [--cap 2.5]   (one paid call: proposes tracks and their lines)
//              lines [--all] · approve L3 L4 [--force] · reject L5 · swapline L3 <swap number>
//              addline bullet|summary|headline|skills "text" [--role <id>] [--section <id>] [--facts F1,F2]   (your own wording)
//              track <id> "<name>" --target "<title>" --use L1,L2,... [--replace]   (build a track; --replace to change its lines)
//              track <id> ["<name>"] --target "<title>"   (rename or retarget; keeps the page approval)
//              tracks · page <track> [--preview] · approve-page <track>
//   Jobs       match --job <dedupe key> | --file <posting.txt> [title words] [--company "..."]   (no model call) · gaps
// propose and draft need ANTHROPIC_API_KEY (or a saved `ant` login); each run stops at its cap.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { parseArgs } from 'node:util';
import { dataDir } from '../server/config.js';
import { loadBank, saveBank, setStatus, conflicts, quoteProblems, metadataProblems, shapeProblems, addFactTool } from '../server/resume/facts.js';
import { proposeFacts } from '../server/resume/extract.js';
import { draftTracks } from '../server/resume/agent.js';
import { setLineStatus, approvalProblem, swapLine, addLine } from '../server/resume/lines.js';
import { trackPage, approvePage, matchJob, recurringGaps } from '../server/resume/tracks.js';
import { createClaude } from '../server/resume/claude.js';
import { isMain } from '../server/is-main.js';

const usd = (n) => `$${n.toFixed(2)}`;
const R = (dir, ...p) => path.join(dir, 'resume', ...p);
const sourcesFile = (dir) => R(dir, 'sources.json');
const lockFile = (dir) => R(dir, 'bank.lock');

/** Quotes are matched by file name, so two notes files may never share one. A moved file replaces its old path. */
function mergeSources(known, added) {
  const byName = new Map();
  for (const f0 of [...known, ...added]) {
    const f = path.resolve(f0), name = path.basename(f).toLowerCase();
    const prev = byName.get(name);
    if (prev && prev.toLowerCase() !== f.toLowerCase()) {
      if (fs.existsSync(prev)) throw new Error(`two notes files are both named ${path.basename(f)} (${prev} and ${f}); rename one`);
      console.log(`note: ${prev} has moved; using ${f}`);
    }
    byName.set(name, f);
  }
  return [...byName.values()];
}
/** The notes files as { name: text }. A file that has moved is reported and skipped, not fatal. */
function readSources(files, warn = true) {
  const out = {};
  for (const f of files) {
    try { out[path.basename(f)] = fs.readFileSync(f, 'utf8'); } catch (err) {
      if (err.code !== 'ENOENT') throw err;
      if (warn) console.log(`note: ${f} is missing; facts quoted from it can't be confirmed until it's back (propose it again from its new place)`);
    }
  }
  return out;
}
const knownSources = (dir) => (fs.existsSync(sourcesFile(dir)) ? JSON.parse(fs.readFileSync(sourcesFile(dir), 'utf8')) : []);

/** True if a process with this pid is running. */
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const LOCK_MAX_MS = 2 * 60 * 60 * 1000; // no paid run takes two hours
/** Commands that change the bank refuse while a paid run holds it; a lock left by a run that died is cleared. */
function assertUnlocked(dir) {
  if (!fs.existsSync(lockFile(dir))) return;
  let lock = {};
  try { lock = JSON.parse(fs.readFileSync(lockFile(dir), 'utf8') || '{}'); } catch { lock = {}; }
  const age = Date.now() - fs.statSync(lockFile(dir)).mtimeMs;
  const held = lock.pid ? alive(lock.pid) && age < LOCK_MAX_MS : age < 10000; // an empty lock is a run that is just starting
  if (held) throw new Error(`a paid run (process ${lock.pid || '?'}, started ${Math.round(age / 1000)} s ago) is updating the bank; wait for it to finish, or if it isn't running, delete ${lockFile(dir)}`);
  fs.rmSync(lockFile(dir), { force: true });
  console.log('note: cleared a lock left by a run that stopped early');
}
async function withLock(dir, fn) {
  assertUnlocked(dir);
  fs.mkdirSync(path.dirname(lockFile(dir)), { recursive: true });
  fs.writeFileSync(lockFile(dir), JSON.stringify({ pid: process.pid, at: new Date().toISOString() }), { flag: 'wx' });
  try { return await fn(); } finally { fs.rmSync(lockFile(dir), { force: true }); }
}
/** Refuse before paying for a call whose result couldn't be saved. */
function assertSavable(bank) {
  const p = shapeProblems(bank);
  if (p.length) throw new Error(`fix the bank first (nothing was sent): ${p[0]}`);
}

/** A draft line with the words its facts don't use marked [like this], so additions stand out. */
function marked(bank, line) {
  const facts = new Map(bank.facts.map((f) => [f.id, f]));
  const key = (w) => w.toLowerCase().replace(/[^a-z0-9#+%]/g, '');
  const known = new Set((line.factIds || []).flatMap((id) => `${facts.get(id)?.claim || ''} ${facts.get(id)?.source?.quote || ''}`.split(/\s+/).map(key)));
  return line.text.split(/(\s+)/).map((w) => { const k = key(w); return !k || known.has(k) || k.length < 4 ? w : `[${w}]`; }).join('');
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    job: { type: 'string' }, file: { type: 'string' }, cap: { type: 'string', default: '2.5' },
    name: { type: 'string' }, headline: { type: 'string' }, contact: { type: 'string', multiple: true },
    role: { type: 'string', multiple: true }, notes: { type: 'string' }, section: { type: 'string' }, facts: { type: 'string' },
    target: { type: 'string', multiple: true }, use: { type: 'string' }, replace: { type: 'boolean', default: false },
    'max-tracks': { type: 'string' }, company: { type: 'string' }, alias: { type: 'string', multiple: true }, broader: { type: 'string', multiple: true },
    force: { type: 'boolean', default: false }, preview: { type: 'boolean', default: false }, all: { type: 'boolean', default: false } } });
  const [cmd, ...rest] = positionals;
  const dir = dataDir();
  const cap = Number(values.cap);
  if ((cmd === 'propose' || cmd === 'draft') && !(Number.isFinite(cap) && cap > 0)) throw new Error(`--cap must be a positive number of dollars, not ${values.cap}`);
  let llm = null;
  const save = (bank) => { saveBank(dir, bank); };
  try {
    if (cmd === 'propose') {
      if (!rest.length) throw new Error('name the notes files to read');
      const files = mergeSources(knownSources(dir), rest);
      const sources = readSources(rest.map((f) => path.resolve(f)), false);
      for (const f of rest) if (sources[path.basename(f)] == null) throw new Error(`can't read ${f}`);
      await withLock(dir, async () => {
        const bank = loadBank(dir);
        assertSavable(bank);
        llm = createClaude({ capUsd: cap });
        const out = await proposeFacts({ sources, llm, previous: bank });
        save(out.bank);
        fs.writeFileSync(sourcesFile(dir), JSON.stringify(files, null, 2));
        console.log(`${out.added} new facts proposed; the bank has ${out.bank.facts.length} facts and ${out.bank.roles.length} roles.`);
        for (const d of out.dropped) console.log(`dropped: ${d.problem}: ${d.quote}`);
        for (const c of out.conflicts) console.log(`for you to decide: ${c}`);
        for (const h of out.headlines) console.log(`suggested header line: ${h}`);
        for (const t of out.unknownTools || []) console.log(`your notes name "${t}", which isn't in the tool list: add it with  tool "${t}"  and propose again`);
      });
      return;
    }
    if (cmd === 'draft') {
      await withLock(dir, async () => {
        const bank = loadBank(dir);
        assertSavable(bank);
        llm = createClaude({ capUsd: cap });
        const out = await draftTracks({ bank, llm, onStep: (s) => console.log(`... ${s}`) });
        save(out.bank);
        console.log(`${out.tracks.length} track(s) drafted (${out.tracks.join(', ') || 'none'}), ${out.added} new line(s) to review: run "lines".`);
        for (const n of out.notes) console.log(`note: ${n}`);
      });
      return;
    }
    const bank = loadBank(dir);
    const change = (fn) => { assertUnlocked(dir); fn(); save(bank); };
    if (cmd === 'facts') {
      const sources = readSources(knownSources(dir));
      const bad = new Map(quoteProblems(bank, sources).map((p) => [p.id, p.problem]));
      console.log(`${bank.identity.name || '(no name set)'} | ${bank.identity.headlineDefault || '(no header line set)'}`);
      console.log(`goals: ${(bank.goals?.targetRoles || []).join(', ') || '(none set: use "goals --role")'}`);
      for (const r of bank.roles) {
        console.log(`role:${r.id} ${r.status || 'proposed'}  ${r.title}, ${r.employer}  ${r.start} to ${r.end || 'now'}  ${r.location || ''}`);
        for (const s of r.sections || []) console.log(`   section ${s.id}: ${s.label}`);
      }
      for (const f of bank.facts) {
        const role = bank.roles.find((r) => r.id === f.roleId);
        const meta = metadataProblems(f);
        const warn = [bad.get(f.id), ...meta.problems, meta.ceiling < f.verbCeiling ? `the quote only supports level ${meta.ceiling} verbs` : null].filter(Boolean);
        console.log(`\n${f.id} ${f.status} ${f.kind}${role ? ` at ${role.employer} (${role.title}, role:${role.id})` : f.roleId ? ` (unknown role ${f.roleId})` : ''}: ${f.claim}`);
        console.log(`   from ${f.source.file}: "${f.source.quote}"${warn.length ? `  [${warn.join('; ')}]` : ''}`);
        console.log(`   strongest verb ${f.verbCeiling}; numbers ${(f.numbers || []).map((x) => `${x.estimate ? '~' : ''}${x.value}${x.atLeast ? '+' : ''} ${x.unit}`).join(', ') || 'none'}; tools ${(f.tools || []).join(', ') || 'none'}${f.forbid?.length ? `; never say ${f.forbid.join(' / ')}` : ''}`);
      }
      for (const c of conflicts(bank)) console.log(`conflict: ${c.problem}`);
      return;
    }
    if (cmd === 'confirm' || cmd === 'reject' || cmd === 'approve') {
      if (!rest.length) throw new Error(`name what to ${cmd}`);
      if (values.force && rest.length > 1) throw new Error('--force approves one line at a time, so you look at each one');
      // Facts (F..) and roles (role:..) are confirmed against your notes; lines (L..) are approved.
      const needsNotes = cmd === 'confirm' || (cmd === 'approve' && rest.some((id) => !/^L\d+$/.test(id)));
      const sources = needsNotes ? readSources(knownSources(dir)) : null;
      change(() => {
        for (const id of rest) {
          if (/^L\d+$/.test(id)) setLineStatus(bank, id, cmd === 'reject' ? 'rejected' : 'approved', { force: values.force });
          else setStatus(bank, id, cmd === 'reject' ? 'rejected' : 'confirmed', sources);
        }
      });
      console.log(`${cmd === 'reject' ? 'rejected' : cmd === 'approve' ? 'approved' : 'confirmed'} ${rest.join(', ')}`);
      return;
    }
    if (cmd === 'identity') {
      if (values.name == null && values.headline == null && !values.contact) throw new Error('give --name, --headline or --contact');
      change(() => {
        if (values.name != null) bank.identity.name = values.name;
        if (values.headline != null) bank.identity.headlineDefault = values.headline;
        if (values.contact) bank.identity.contact = values.contact;
      });
      console.log('saved');
      return;
    }
    if (cmd === 'goals') {
      if (!values.role && values.notes == null && values['max-tracks'] == null) throw new Error('give --role (repeatable), --notes and/or --max-tracks');
      const max = values['max-tracks'] == null ? bank.goals?.maxTracks : Number(values['max-tracks']);
      if (max != null && !(Number.isInteger(max) && max > 0 && max <= 12)) throw new Error('--max-tracks must be a whole number from 1 to 12');
      change(() => { bank.goals = { targetRoles: values.role || bank.goals?.targetRoles || [], notes: values.notes ?? bank.goals?.notes ?? '', ...(max != null ? { maxTracks: max } : {}) }; });
      console.log(`goals: ${bank.goals.targetRoles.join(', ')}`);
      return;
    }
    if (cmd === 'section') {
      const [roleRef, id, label] = rest;
      const role = bank.roles.find((r) => `role:${r.id}` === roleRef || r.id === roleRef);
      if (!role || !id || !label) throw new Error('usage: section role:<id> <section id> "<label you wrote>"');
      change(() => { role.sections = [...(role.sections || []).filter((s) => s.id !== id), { id, label }]; });
      console.log(`role ${role.id} section ${id}: ${label}`);
      return;
    }
    if (cmd === 'swap') {
      const [from, to] = rest;
      if (!from || !to) throw new Error('usage: swap "<from>" "<to>"');
      change(() => { bank.swaps = [...(bank.swaps || []), { from, to }]; });
      console.log(`swap ${bank.swaps.length - 1}: "${from}" -> "${to}"`);
      return;
    }
    if (cmd === 'tool') {
      const [name] = rest;
      if (!name) throw new Error('usage: tool "<name>" [--alias "<other name>"] [--broader "<category>"]');
      const { ALIASES } = await import('../server/resume/vocab.js');
      if (Object.values(ALIASES).flat().some((x) => x.toLowerCase() === name.toLowerCase())) { console.log(`${name} is already in the shared tool list: nothing to add`); return; }
      change(() => {
        bank.vocab ||= {};
        bank.vocab.aliases = { ...(bank.vocab.aliases || {}), [name]: [...new Set([...(bank.vocab.aliases?.[name] || []), ...(values.alias || [])])] };
        if (values.broader) bank.vocab.broader = { ...(bank.vocab.broader || {}), [name]: values.broader };
      });
      const { vocabFor } = await import('../server/resume/vocab.js');
      console.log(vocabFor(bank).aliases[name] ? `added ${name} to your tools` : `${name} (or one of its names) is already a shared tool name: nothing added`);
      return;
    }
    if (cmd === 'facttool') {
      const [id, tool] = rest;
      if (!id || !tool) throw new Error('usage: facttool F3 "<tool>"   (the tool must be named in the fact\'s quote)');
      change(() => { addFactTool(bank, id, tool); });
      console.log(`${id} now names ${tool}; lines citing it need approving again`);
      return;
    }
    if (cmd === 'swapline') {
      let out;
      change(() => { out = swapLine(bank, rest[0], Number(rest[1])); });
      console.log(out.added ? `new line ${out.line.id} to review: ${out.line.text}` : `that wording is already ${out.line.id} (${out.line.status})`);
      return;
    }
    if (cmd === 'addline') {
      const [kind, text] = rest;
      let out;
      change(() => { out = addLine(bank, { kind, text, factIds: (values.facts || '').split(',').map((x) => x.trim()).filter(Boolean), roleId: values.role?.[0] || null, sectionId: values.section || null, origin: 'you' }); });
      console.log(out.added ? `added ${out.line.id} (proposed; approve it when you're happy)` : `that wording is already ${out.line.id} (${out.line.status})`);
      for (const e of out.line.checks?.errors || []) console.log(`   PROBLEM: ${e}`);
      return;
    }
    if (cmd === 'track') {
      // You build or rearrange a track yourself: lines go to their slot by kind, in the order you give them.
      const [id, name] = rest;
      if (!id) throw new Error('usage: track <id> "<name>" --target "<title>" --use L1,L2,... [--replace]');
      const existing = (bank.tracks || []).find((t) => t.id === id);
      if (!values.use) {
        if (!existing) throw new Error(`no track ${id}: give --use L1,L2,... to build it`);
        change(() => { if (name) existing.name = name; if (values.target) existing.targets = values.target; });
        console.log(`track ${id}: ${existing.name}, catches ${existing.targets.join(', ')}`);
        return;
      }
      if (existing && !values.replace) throw new Error(`track ${id} exists; add --replace to change its lines (its page will need approving again)`);
      const ids = values.use.split(',').map((x) => x.trim()).filter(Boolean);
      const byId = new Map((bank.lines || []).map((l) => [l.id, l]));
      for (const x of ids) if (!byId.has(x)) throw new Error(`no line ${x}`);
      const of = (k) => ids.filter((x) => byId.get(x).kind === k);
      change(() => {
        bank.tracks ||= [];
        const old = bank.tracks.find((t) => t.id === id);
        const t = { id, name: name || old?.name || id, why: old?.why || '', status: 'proposed', targets: values.target || old?.targets || [], headlineId: of('headline')[0] || null, summaryIds: of('summary'), bulletIds: of('bullet'), skillsIds: of('skills'), page: null };
        bank.tracks = [...bank.tracks.filter((x) => x.id !== id), t];
      });
      console.log(`track ${id} saved; approve its page once every line is approved`);
      return;
    }
    if (cmd === 'lines') {
      const facts = new Map(bank.facts.map((f) => [f.id, f]));
      const used = new Map();
      for (const t of bank.tracks || []) for (const id of [t.headlineId, ...(t.summaryIds || []), ...(t.bulletIds || []), ...(t.skillsIds || [])].filter(Boolean)) used.set(id, [...(used.get(id) || []), t.id]);
      for (const l of bank.lines || []) {
        if (!values.all && l.status !== 'proposed' && !approvalProblem(bank, l)) continue;
        const stale = l.status === 'approved' ? approvalProblem(bank, l) : null;
        console.log(`\n${l.id} ${stale ? 'needs re-approval' : l.status} ${l.kind}${l.roleId ? ` under ${l.roleId}${l.sectionId ? `/${l.sectionId}` : ''}` : ''}  (tracks: ${(used.get(l.id) || []).join(', ') || 'none'})`);
        console.log(`   ${marked(bank, l)}`);
        for (const id of l.factIds || []) { const f = facts.get(id); if (f) console.log(`   ${id}: "${f.source.quote}"`); }
        for (const e of l.checks?.errors || []) console.log(`   PROBLEM: ${e}`);
        for (const n of l.checks?.flags || []) console.log(`   note: ${n}`);
      }
      console.log('\nWords in [brackets] are not in the cited facts. Approve with "approve L..", reject with "reject L..".');
      return;
    }
    if (cmd === 'tracks') {
      for (const t of bank.tracks || []) {
        const p = trackPage(bank, t.id, { preview: true });
        const todo = [...p.problems, ...(p.pageApproved ? [] : ['approve the page as a whole'])];
        console.log(`${t.id}  ${t.name}  ${p.ok ? 'ready' : `${todo.length} thing(s) to do`}  catches: ${(t.targets || []).join(', ')}`);
        if (!p.ok) for (const x of todo.slice(0, 5)) console.log(`   to do: ${x}`);
        if (t.why) console.log(`   ${t.why}`);
      }
      return;
    }
    if (cmd === 'page') {
      const p = trackPage(bank, rest[0], { preview: values.preview });
      if (!values.preview && !p.ok) throw new Error(`track ${rest[0]} isn't final: ${[...p.problems, ...(p.pageApproved ? [] : ['approve the page as a whole'])].join('; ')} (use --preview to see it with drafts marked)`);
      const out = R(dir, 'out');
      fs.mkdirSync(out, { recursive: true });
      const file = path.join(out, `${rest[0]}${values.preview ? '-preview' : ''}.md`);
      fs.writeFileSync(file, p.markdown);
      console.log(p.markdown);
      for (const x of p.problems) console.log(`to do: ${x}`);
      console.log(`Saved ${file}`);
      return;
    }
    if (cmd === 'approve-page') {
      change(() => { approvePage(bank, rest[0]); });
      console.log(`approved the ${rest[0]} page as a whole`);
      return;
    }
    if (cmd === 'match') {
      let job;
      if (values.file) job = { title: rest.join(' '), company: values.company || '', text: fs.readFileSync(values.file, 'utf8') };
      else if (values.job) {
        const { openStore } = await import('../server/sourcing/store.js');
        const store = openStore(path.join(dir, 'sourcing.db'));
        const j = store.db.prepare('SELECT title, company, description FROM sourced_jobs WHERE dedupe_key = ? ORDER BY (closed_at IS NULL) DESC, id LIMIT 1').get(values.job);
        store.close();
        if (!j) throw new Error(`no job ${values.job}`);
        job = { title: j.title || '', company: j.company || '', text: j.description || '' };
      } else throw new Error('give --job <dedupe key> or --file <posting.txt> [title words]');
      const m = matchJob(bank, job);
      console.log(`${m.verdict.toUpperCase()}${m.best && m.verdict !== 'no track' ? `: ${m.best.name} (${m.best.trackId})` : ''}${m.runnerUp ? `, or ${m.runnerUp.name}` : ''}`);
      for (const r of m.reasons) console.log(`   ${r}`);
      if (m.best) {
        console.log(`   you don't have: ${m.best.dontHave.join(', ') || 'nothing they list'}`);
        console.log(`   you have, not on this page: ${m.best.notOnPage.join(', ') || 'nothing'}`);
      }
      fs.mkdirSync(R(dir), { recursive: true });
      const key = crypto.createHash('sha1').update(`${job.title}|${job.company || ''}|${job.text}`).digest('hex').slice(0, 12);
      fs.appendFileSync(R(dir, 'matches.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), key, job: { title: job.title, company: job.company || '' }, verdict: m.verdict, best: m.best })}\n`);
      return;
    }
    if (cmd === 'gaps') {
      const file = R(dir, 'matches.jsonl');
      const log = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
      const g = recurringGaps(log);
      console.log(g.length ? g.map((x) => `${x.term}: you have it, but ${x.postings} postings asked and the page didn't show it`).join('\n') : `no gap has come up in 5 or more of your ${log.length} matched postings`);
      return;
    }
    throw new Error('commands: propose, facts, confirm, reject, identity, goals, section, swap, tool, facttool, draft, lines, approve, addline, swapline, track, tracks, page, approve-page, match, gaps');
  } finally {
    // Every paid run reports what it spent, even when it failed part-way.
    if (llm) console.log(`Cost ${usd(llm.spent)} of the ${usd(cap)} cap.`);
  }
}


if (isMain(import.meta.url)) main().catch((err) => { console.error(err.message); process.exit(1); });
