// The résumé agent from the command line (the review screen in Clearlist comes later).
//   node scripts/resume-agent.mjs propose <notes file> [<notes file> ...]   propose facts from your notes
//   node scripts/resume-agent.mjs facts                                    list facts and their status
//   node scripts/resume-agent.mjs confirm F1 F2 ... | reject F3 ...        decide on proposed facts
//   node scripts/resume-agent.mjs tailor --job <dedupe key> | --file <posting.txt>
// Needs ANTHROPIC_API_KEY (or a saved `ant` login) for propose and tailor; each run stops at its cap.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { dataDir } from '../server/config.js';
import { loadBank, saveBank, setStatus, conflicts } from '../server/resume/facts.js';
import { proposeFacts } from '../server/resume/extract.js';
import { tailor } from '../server/resume/agent.js';
import { createClaude } from '../server/resume/claude.js';
import { isMain } from '../server/is-main.js';

const usd = (n) => `$${n.toFixed(2)}`;

function readSources(files) {
  const out = {};
  for (const f of files) out[path.basename(f)] = fs.readFileSync(f, 'utf8');
  return out;
}
// Where the source files were read from, so confirmations can re-check quotes later.
const sourcesFile = (dir) => path.join(dir, 'resume', 'sources.json');

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { job: { type: 'string' }, file: { type: 'string' }, cap: { type: 'string', default: '2.5' } } });
  const [cmd, ...rest] = positionals;
  const dir = dataDir();
  const bank = loadBank(dir);
  if (cmd === 'propose') {
    if (!rest.length) throw new Error('name the notes files to read');
    const sources = readSources(rest);
    const llm = createClaude({ capUsd: Number(values.cap) });
    const out = await proposeFacts({ sources, llm, previous: bank });
    saveBank(dir, out.bank);
    fs.writeFileSync(sourcesFile(dir), JSON.stringify(rest.map((f) => path.resolve(f)), null, 2));
    console.log(`${out.bank.facts.length} facts (${out.bank.facts.filter((f) => f.status === 'proposed').length} to review), ${out.bank.roles.length} roles. Cost ${usd(llm.spent)}.`);
    for (const d of out.dropped) console.log(`dropped (quote not in your notes): ${d.quote}`);
    for (const c of out.conflicts) console.log(`conflict for you to decide: ${c}`);
    return;
  }
  if (cmd === 'facts') {
    for (const f of bank.facts) console.log(`${f.id.padEnd(4)} ${f.status.padEnd(9)} ${f.kind.padEnd(13)} ${f.claim}`);
    for (const c of conflicts(bank)) console.log(`conflict: ${c.problem}`);
    return;
  }
  if (cmd === 'confirm' || cmd === 'reject') {
    const files = fs.existsSync(sourcesFile(dir)) ? JSON.parse(fs.readFileSync(sourcesFile(dir), 'utf8')) : [];
    const sources = readSources(files);
    for (const id of rest) setStatus(bank, id, cmd === 'confirm' ? 'confirmed' : 'rejected', sources);
    saveBank(dir, bank);
    console.log(`${cmd}ed ${rest.join(', ')}`);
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
      job = { title: j.title, company: j.company, text: j.description };
    } else throw new Error('give --job <dedupe key> or --file <posting.txt>');
    const llm = createClaude({ capUsd: Number(values.cap) });
    const out = await tailor({ job, bank, llm, onStep: (s) => console.log(`... ${s}`) });
    const outDir = path.join(dir, 'resume', 'out');
    fs.mkdirSync(outDir, { recursive: true });
    const name = `${new Date().toISOString().slice(0, 10)}-${String(job.company || 'job').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}`;
    fs.writeFileSync(path.join(outDir, `${name}.md`), out.markdown);
    fs.writeFileSync(path.join(outDir, `${name}.json`), JSON.stringify(out, null, 2));
    console.log(`\n${out.markdown}\nGaps (private): ${out.gaps.map((g) => g.requirement).join('; ') || 'none'}\nCost ${usd(llm.spent)}. Saved ${path.join(outDir, name)}.md and .json`);
    return;
  }
  throw new Error('commands: propose, facts, confirm, reject, tailor');
}

if (isMain(import.meta.url)) main().catch((err) => { console.error(err.message); process.exit(1); });
