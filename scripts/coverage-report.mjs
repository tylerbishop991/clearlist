// Coverage report from the job store (<data>/sourcing.db): how many seed employers have a readable job source,
// which ATSs block or are unsupported, and what the open jobs look like. Usage: npm run source:report
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from '../server/sourcing/store.js';
import { UNSUPPORTED_REASON } from '../server/sourcing/ats/detect.js';
import { dataPath } from '../server/config.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const store = openStore(dataPath('sourcing.db'));
const db = store.db;
const q = (sql, ...a) => db.prepare(sql).all(...a);

const employers = q('SELECT COUNT(*) n FROM employers')[0].n;
const covered = q(`SELECT COUNT(DISTINCT employer_id) n FROM employer_boards WHERE status = 'ok'`)[0].n;
const withJobs = q(`SELECT COUNT(DISTINCT employer_id) n FROM sourced_jobs WHERE closed_at IS NULL`)[0].n;
const byAts = q(`SELECT ats, COUNT(*) boards, SUM(status='ok') ok, SUM(status='error') err, SUM(status='unsupported') unsup, SUM(status='empty') empty, SUM(COALESCE(last_job_count,0)) jobs
                 FROM employer_boards GROUP BY ats ORDER BY boards DESC`);
const lastDiscovery = q(`SELECT d.status, COUNT(*) n FROM discovery_attempts d
                         JOIN (SELECT employer_id, MAX(id) id FROM discovery_attempts GROUP BY employer_id) m ON m.id = d.id
                         WHERE d.employer_id NOT IN (SELECT employer_id FROM employer_boards WHERE status = 'ok')
                         GROUP BY d.status ORDER BY n DESC`);
const jobs = q(`SELECT role_family, loc_class, COUNT(*) n FROM sourced_jobs WHERE closed_at IS NULL GROUP BY role_family, loc_class`);
const open = store.openJobs({ maxAgeDays: 45, staleDays: 0 }); // every open job, confirmed lately or not
const families = [...new Set(jobs.map((j) => j.role_family))].sort();
const locs = ['dfw', 'remote_us', 'texas', 'us_other', 'remote_other', 'non_us', 'unknown'];
const cell = (f, l) => jobs.find((j) => j.role_family === f && j.loc_class === l)?.n || 0;
const topEmployers = q(`SELECT company, COUNT(*) n FROM sourced_jobs WHERE closed_at IS NULL AND loc_class IN ('dfw','remote_us') GROUP BY company ORDER BY n DESC LIMIT 25`);
const errors = q(`SELECT e.name, b.ats, b.board_key, b.last_error FROM employer_boards b JOIN employers e ON e.id = b.employer_id WHERE b.status = 'error' ORDER BY e.name`);
const lastRun = q('SELECT run_id, started_at, finished_at, stats FROM sourcing_runs ORDER BY started_at DESC LIMIT 1')[0];
const runStats = lastRun ? JSON.parse(lastRun.stats || '{}') : {};

const lines = [
  `# Sourcing coverage report`,
  ``,
  `Generated ${new Date().toISOString()} from ${dataPath('sourcing.db')}. Last run: ${lastRun?.run_id ?? 'none'} (${lastRun?.started_at ?? ''} to ${lastRun?.finished_at ?? ''}).`,
  ``,
  `| Measure | Value |`,
  `| --- | --- |`,
  `| Seed employers | ${employers} |`,
  `| Employers with a readable job source | ${covered} (${employers ? Math.round((covered / employers) * 100) : 0}%) |`,
  `| Employers with at least one open target-role job | ${withJobs} |`,
  `| Open target-role jobs, DFW or US-remote, posted in last 45 days (deduplicated) | ${open.length} |`,
  `| Last run HTTP requests / retries / blocked by robots.txt | ${runStats.http ? `${runStats.http.requests} / ${runStats.http.retries} / ${runStats.http.robotsBlocked}` : 'n/a'} |`,
  ``,
  `## Job sources by ATS`,
  ``,
  `| ATS | Boards | Working | Errors | No job pages | Not readable | Jobs listed | Why not readable |`,
  `| --- | --- | --- | --- | --- | --- | --- | --- |`,
  ...byAts.map((r) => `| ${r.ats} | ${r.boards} | ${r.ok} | ${r.err} | ${r.empty} | ${r.unsup} | ${r.jobs} | ${r.unsup ? UNSUPPORTED_REASON[r.ats] || '' : ''} |`),
  ``,
  `## Employers without a readable source (latest discovery result)`,
  ``,
  `| Result | Employers |`,
  `| --- | --- |`,
  ...lastDiscovery.map((r) => `| ${r.status} | ${r.n} |`),
  ``,
  `## Open target-role jobs by family and location`,
  ``,
  `| Family | ${locs.join(' | ')} |`,
  `| --- | ${locs.map(() => '---').join(' | ')} |`,
  ...families.map((f) => `| ${f} | ${locs.map((l) => cell(f, l)).join(' | ')} |`),
  ``,
  `## Employers with the most eligible jobs`,
  ``,
  ...topEmployers.map((r) => `- ${r.company}: ${r.n}`),
  ``,
  `## Board errors`,
  ``,
  ...(errors.length ? errors.map((e) => `- ${e.name} (${e.ats} ${e.board_key}): ${e.last_error}`) : ['None.']),
  '',
];
const outDir = dataPath('reports');
fs.mkdirSync(outDir, { recursive: true });
const file = path.join(outDir, `coverage-${new Date().toISOString().slice(0, 10)}.md`);
fs.writeFileSync(file, lines.join('\n'));
store.close();
console.log(lines.join('\n'));
console.error(`\nwritten to ${path.relative(root, file)}`);
