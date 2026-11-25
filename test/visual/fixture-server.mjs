// A daily page with fixed data and a frozen clock, for the visual gate (test/visual/visual.spec.mjs).
//   node test/visual/fixture-server.mjs [port]     serves http://127.0.0.1:<port> (default 4399)
// Port + 1 serves the same app over an empty store. Nothing here touches the real data folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';

// Freeze time before the app loads: every "now", age and date on the page is the same on every run.
export const FIXED = Date.parse('2026-11-21T14:00:00Z');
const RealDate = Date;
globalThis.Date = class extends RealDate {
  constructor(...a) { super(...(a.length ? a : [FIXED])); }
  static now() { return FIXED; }
};
const NOW = new Date().toISOString();

const { openStore } = await import('../../server/sourcing/store.js');
const { makeJob } = await import('../../server/sourcing/normalize.js');
const { createApp, rematch } = await import('../../server/daily/app.js');
const { loadSettings } = await import('../../server/config.js');
const { writeSampleBank, writeSampleOriginal } = await import('../tune/sample-tracks.js');

const PROFILE = {
  targetFamilies: ['app_support', 'qa_test', 'tech_support'],
  skills: {
    sql: { level: 'intermediate', years: 4, evidence: 'SQL validation at a telecom (Oracle SQL)' },
    linux: { level: 'intermediate', years: 3, evidence: 'Linux/SSH operational use' },
    'test-automation': { level: 'intermediate', years: 3, evidence: 'custom Java, Python and PowerShell test scripts' },
    'api-testing': { level: 'intermediate', years: 2, evidence: 'Postman API testing' },
    jira: { level: 'intermediate', years: 3, evidence: 'Jira daily' },
  },
  gaps: [], totalYears: 4, hasDegree: false, hasClearance: false, eligibleLocations: ['dfw', 'remote_us'], dealBreakers: [], maxAgeDays: 45,
};
const days = (n) => new Date(FIXED - n * 86400000).toISOString();
const ABOUT = 'About the role\nYou will join a small team that keeps customer-facing systems healthy. You will triage incidents, work with developers on fixes, write and run checks, and improve our runbooks. We value clear writing, calm troubleshooting and curiosity. You will have a mentor for your first 90 days and a yearly learning budget.\n\nWhat you will do\n- Investigate and resolve tickets from customers and internal teams\n- Write SQL to find and fix data problems\n- Keep monitoring dashboards and alerts meaningful\n';
const REQ = (lines, short = false) => `${short ? 'About the role\nYou will support production systems.\n' : ABOUT}\nRequirements\n${lines.map((l) => `- ${l}`).join('\n')}`;
const JOBS = [
  ['Northwind Health', 'QA Automation Engineer II', 'Irving, TX', 1, REQ(['3+ years of experience in software quality assurance or testing', 'Experience with test automation frameworks and scripts', 'Experience testing APIs and web applications', 'Bachelor\'s degree required'])],
  ['Lakeshore Bank', 'Application Support Analyst', 'Dallas, TX', 2, REQ(['3+ years supporting production applications with SQL', 'Experience with Linux', 'On-call rotation one week per month']) + '\nPay: $72,000 - $95,000 per year. Hybrid, 3 days in office.'],
  ['Trinity Logistics', 'Technical Support Engineer', 'Remote - US', 0, REQ(['2+ years in technical support', 'SQL query skills', 'Experience with Jira'], true) + '\n$68,000 - $82,000. Fully remote.'],
  // Long, unbroken names: they must ellipsise or wrap, never push the layout sideways.
  ['The Extraordinarily Long-Named Regional Healthcare Cooperative of North Central Texas', 'Application Production Support Analyst II for Scheduling and Customer Portal Systems, Northern Region (Hybrid)', 'Dallas, TX; Fort Worth, TX; Arlington, TX; Plano, TX', 5, REQ(['3+ years supporting production applications with SQL', 'Experience with Linux', 'Experience with Jira or ServiceNow']) + '\n$74,500 - $96,250 per year.'],
  // A weaker match, for the Fair band.
  ['Juniper Civic Tech', 'Technical Support Specialist', 'Denton, TX', 7, REQ(['5+ years of technical support experience', 'Salesforce administration', 'Bilingual preferred', 'SQL a plus'])],
  ['Cedar & Pine Software', 'Software Test Analyst', 'Plano, TX', 4, REQ(['Manual and automated testing across the STLC', 'API testing with Postman', 'Jira and agile ceremonies'])],
  ['Redbud Insurance', 'Production Support Analyst', 'Richardson, TX', 3, REQ(['3+ years supporting production applications', 'Strong SQL troubleshooting', 'Linux command line', 'ServiceNow or Jira']) + '\n$80,000 - $100,000. Hybrid.'],
  ['Pecan Street Media', 'QA Analyst', 'Remote - US', 2, REQ(['2+ years of manual and automated testing', 'API testing experience', 'Jira'])],
  ['Mockingbird Labs', 'Software Test Engineer', 'Addison, TX', 9, REQ(['Test automation in Python or Java', 'SQL', 'Bachelor\'s degree in Computer Science']) + '\nOn-site.'],
  ['Prairie Payments', 'Technical Support Analyst', 'Frisco, TX', 1, REQ(['SQL query skills', 'Customer support for a SaaS product', 'Weekend rotation']) + '\n$25 - $32 per hour.'],
  ['Silverline Credit Union', 'Application Support Specialist', 'Dallas, TX', 15, REQ(['4+ years supporting production applications with SQL', 'Linux', 'Mainframe batch scheduling a plus'])],
  ['Bluebonnet Energy', 'IT Support Specialist', 'Fort Worth, TX', 6, REQ(['2+ years of help desk experience', 'Active Directory', 'Windows and Linux support']) + '\nOn-site. $55,000 - $65,000.'],
  ['Meridian Analytics', 'Data Quality Analyst', 'Remote - US', 12, REQ(['SQL for data validation', '3+ years of experience with data analysis', 'Python a plus'])],
  ['Atlas Freight', 'Senior Application Support Engineer', 'Dallas, TX', 3, REQ(['7+ years of experience'])],
  ['Orchid Retail', 'Help Desk Technician', 'Seattle, WA', 2, REQ(['Help desk experience'])],
  ['Granite Systems', 'QA Engineer', 'Toronto, ON, Canada', 5, REQ(['Testing experience'])],
];

function seed(store, withData) {
  if (!withData) return;
  const lake = JOBS.find(([c]) => c === 'Lakeshore Bank');
  const lakeJob = (id) => makeJob({ ats: 'greenhouse', boardKey: 'lakeshore-bank', externalId: id, company: lake[0], title: lake[1], location: lake[2], url: 'https://jobs.example/lakeshore-bank/2', postedAt: days(lake[3]), description: lake[4] });
  const lakeEmp = store.upsertEmployer({ slug: 'lakeshore-bank', name: lake[0] });
  // Lakeshore's role was posted, taken down and posted again under new IDs twice in 90 days, so
  // Today shows its listing check (a job closes on the second read that misses it).
  store.syncBoardJobs(lakeEmp, 'greenhouse', 'lakeshore-bank', [lakeJob('91')], days(60));
  store.syncBoardJobs(lakeEmp, 'greenhouse', 'lakeshore-bank', [], days(50));
  store.syncBoardJobs(lakeEmp, 'greenhouse', 'lakeshore-bank', [], days(49));
  store.syncBoardJobs(lakeEmp, 'greenhouse', 'lakeshore-bank', [lakeJob('90')], days(40));
  store.syncBoardJobs(lakeEmp, 'greenhouse', 'lakeshore-bank', [], days(30));
  store.syncBoardJobs(lakeEmp, 'greenhouse', 'lakeshore-bank', [], days(29));
  for (const [i, [company, title, location, age, description]] of JOBS.entries()) {
    const slug = company.toLowerCase().replace(/[^a-z]+/g, '-');
    const emp = store.upsertEmployer({ slug, name: company });
    store.syncBoardJobs(emp, 'greenhouse', slug, [makeJob({ ats: 'greenhouse', boardKey: slug, externalId: String(i + 1), company, title, location,
      isRemote: /remote/i.test(location), url: `https://jobs.example/${slug}/${i + 1}`, postedAt: days(age), description })], NOW);
  }
  // This morning's daily run checked every open posting and found it up (scripts/verify-run.mjs).
  for (const { id } of store.db.prepare('SELECT id FROM sourced_jobs WHERE closed_at IS NULL').all()) {
    store.recordCheck(id, { state: 'live', reason: 'The posting page shows the job' }, NOW);
  }
}

// SAMPLE DATA for the Applications page: made-up applications to this fixture's made-up employers,
// covering a branch (take-home beside Round 1), every follow-up colour, the same recruiter on two
// roles, a referral, an offer, a rejection, no reply, a step still waiting for a date, and a very
// long company and title. It exists only in this fixture (the owner has no applications yet).
function sampleApplications(store) {
  const apps = store.applications;
  const keyOf = (title) => { const r = store.db.prepare('SELECT dedupe_key, id FROM sourced_jobs WHERE title = ? ORDER BY id LIMIT 1').get(title); if (!r) throw new Error(`fixture: no job "${title}"`); return r; };
  const on = (ymd, hh = 15) => `${ymd}T${String(hh).padStart(2, '0')}:00:00.000Z`;
  const open = (title, applied, extra = {}) => { const j = keyOf(title); return apps.start({ dedupeKey: j.dedupe_key, jobId: j.id, source: 'manual', appliedAt: on(applied), at: on(applied), ...extra }).id; };
  const manual = (key, title, company, applied) => apps.start({ dedupeKey: key, source: 'manual', title, company, url: `https://jobs.example/${key}`, appliedAt: on(applied), at: on(applied) }).id;
  const step = (id, name, date, more = {}) => apps.addStep(id, { name, date, at: on(date || '2026-11-20'), ...more });

  const lake = open('Application Support Analyst', '2026-11-12');
  step(lake, 'Recruiter screen', '2026-11-17');
  const r1 = step(lake, 'Round 1 · technical', '2026-11-24', { time: '14:00', at: on('2026-11-18') });
  step(lake, 'Take-home', '2026-11-27', { parentId: r1.id, at: on('2026-11-18') });
  apps.setPeople(lake, { recruiter: 'Dana Lee', referral: 'a former telecom colleague', resume: 'Backend QA track', at: on('2026-11-17') });
  apps.setFollowUp(lake, '2026-11-22', { text: 'Prep: SQL troubleshooting story', at: on('2026-11-18') });
  const lake2 = manual('sample-lakeshore-data', 'Data Support Analyst', 'Lakeshore Bank', '2026-11-18');
  apps.setPeople(lake2, { recruiter: 'dana lee', at: on('2026-11-19') });
  apps.setFollowUp(lake2, '2026-11-25', { text: 'Ask Dana about this one too', at: on('2026-11-19') });
  const lake3 = manual('sample-lakeshore-prod', 'Production Support Engineer', 'Lakeshore Bank', '2026-11-02');
  step(lake3, 'Recruiter screen', '2026-11-06');
  apps.setOutcome(lake3, 'rejected', { at: on('2026-11-13') });

  const red = open('Production Support Analyst', '2026-11-03');
  step(red, 'Recruiter screen', '2026-11-06'); step(red, 'Round 1 · technical', '2026-11-10'); step(red, 'Round 2 · panel', '2026-11-14');
  apps.setOutcome(red, 'offer', { at: on('2026-11-19') });
  apps.setFollowUp(red, '2026-11-21', { text: 'Decide on the offer', at: on('2026-11-19') });
  apps.addNote(red, 'Offer is $88k, hybrid. They asked for an answer by Monday.', { at: on('2026-11-19') });

  const prairie = open('Technical Support Analyst', '2026-11-10');
  step(prairie, 'Recruiter screen', '2026-11-14');
  step(prairie, 'Hiring manager', null, { at: on('2026-11-14') });
  apps.setFollowUp(prairie, '2026-11-19', { text: 'Chase interview times with the recruiter', at: on('2026-11-14') });

  const trinity = open('Technical Support Engineer', '2026-11-05');
  apps.setOutcome(trinity, 'no_reply', { at: on('2026-11-20') });

  const long = open('Application Production Support Analyst II for Scheduling and Customer Portal Systems, Northern Region (Hybrid)', '2026-11-12');
  step(long, 'Recruiter screen', '2026-11-18');
  step(long, 'Round 1 · technical', null, { at: on('2026-11-18') });
  apps.addNote(long, 'The recruiter said the team is split between Dallas and Fort Worth and the hiring manager is out until after Thanksgiving, so the first round may slip into December.', { at: on('2026-11-18') });

  const meridian = open('Data Quality Analyst', '2026-11-01');
  apps.setOutcome(meridian, 'rejected', { at: on('2026-11-15') });
}

// SAMPLE decisions for the "Clearlist noticed" card (port + 3 only): Not for me, a day ago, on seven
// more jobs that do not list pay. With this morning's three decisions that is 8 of 10 without pay.
function samplePattern(store, at) {
  for (const title of ['Senior Application Support Engineer', 'Help Desk Technician', 'QA Engineer', 'Data Quality Analyst', 'Application Support Specialist', 'Software Test Engineer', 'Technical Support Specialist']) {
    const r = store.matchResults().find((x) => x.title === title);
    if (!r) throw new Error(`fixture: no job "${title}" for the sample pattern`);
    store.recordAction({ dedupeKey: r.dedupe_key, jobId: r.job_id, action: 'not_for_me', reason: 'pay', at: at(30) });
  }
}

function makeDir(withLogs) {
  // withLogs false: the status banner says no run has finished.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-visual-'));
  fs.writeFileSync(path.join(dir, 'profile.json'), JSON.stringify(PROFILE));
  // SAMPLE Resume Copilot database next to the profile: two applied jobs not yet brought in, one tailored.
  const copilot = new DatabaseSync(path.join(dir, 'copilot.db'));
  copilot.exec("CREATE TABLE jobs (id INTEGER PRIMARY KEY, created_at TEXT, company TEXT, title TEXT, url TEXT, ats_score INTEGER, status TEXT); INSERT INTO jobs VALUES (11, '2026-11-08T16:00:00.000Z', 'Bluebonnet Energy', 'IT Support Specialist', 'https://jobs.example/bluebonnet-energy/12', 70, 'applied'), (12, '2026-11-09T16:00:00.000Z', 'Sample Freight Co', 'Support Analyst', 'https://jobs.example/sample-freight/1', 66, 'applied'), (13, '2026-11-10T16:00:00.000Z', 'Sample Freight Co', 'QA Analyst', null, 61, 'tailored');");
  copilot.close();
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ profilePath: path.join(dir, 'profile.json'), matching: { showAt: 55 } }));
  // SAMPLE résumé bank (one final page) and one approved pairing, for the hidden Tune résumé page.
  writeSampleBank(dir, undefined, { second: true });
  writeSampleOriginal(dir);
  fs.mkdirSync(path.join(dir, 'tune'));
  fs.writeFileSync(path.join(dir, 'tune', 'approvals.json'), JSON.stringify({ approved: [{ job: 'tickets', resume: 'Jira', date: '2026-11-20' }], declined: [] }));
  if (withLogs) {
    fs.mkdirSync(path.join(dir, 'logs'));
    const t = (FIXED - 6 * 3600000) / 1000;
    for (const f of ['sourcing-run-fixture.json', 'match-run-2026-11-21.json']) {
      const p = path.join(dir, 'logs', f);
      fs.writeFileSync(p, '{}');
      fs.utimesSync(p, t, t);
    }
  }
  return dir;
}

function serve(port, withData, withLogs = withData, { learn = false } = {}) {
  const dir = makeDir(withLogs);
  const store = openStore(':memory:');
  seed(store, withData);
  if (withData) {
    rematch({ store, settings: loadSettings({ dir, env: {} }), profile: PROFILE, now: NOW });
    // Two decisions from this morning and one saved job, so Done and the Saved group have content.
    const byTitle = (t) => { const r = store.matchResults().find((x) => x.status === 'shown' && x.title === t); if (!r) throw new Error(`fixture: "${t}" is not shown, so its decision cannot be seeded`); return r; };
    const shown = ['QA Analyst', 'QA Automation Engineer II', 'Software Test Analyst'].map(byTitle);
    const at = (h) => new Date(FIXED - h * 3600000).toISOString();
    if (shown[0]) store.recordAction({ dedupeKey: shown[0].dedupe_key, jobId: shown[0].job_id, action: 'not_for_me', reason: 'pay', at: at(2) });
    if (shown[1]) store.recordAction({ dedupeKey: shown[1].dedupe_key, jobId: shown[1].job_id, action: 'applied', at: at(1) });
    if (shown[2]) store.recordAction({ dedupeKey: shown[2].dedupe_key, jobId: shown[2].job_id, action: 'saved', at: at(1) });
    sampleApplications(store);
    if (learn) samplePattern(store, at);
  }
  const app = createApp({ store, dir, port, now: () => NOW, loadProfile: () => PROFILE });
  // Visual runs must not change the fixture: decisions and settings are refused.
  const server = http.createServer((req, res) => {
    // VISUAL_WRITABLE=1 (owner walk-through videos only) lets the sample be changed in memory.
    // Tuning a résumé for display (Today's hub) writes nothing, so it is allowed.
    const readOnlyPost = req.url === '/api/tune/brief';
    if (req.method === 'POST' && !readOnlyPost && process.env.VISUAL_WRITABLE !== '1') { res.writeHead(403, { 'content-type': 'text/plain' }); return res.end('read-only fixture'); }
    return app(req, res);
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

const port = Number(process.argv[2] || 4399);
await serve(port, true);
await serve(port + 1, false);
await serve(port + 2, true, false);
await serve(port + 3, true, true, { learn: true });
console.log(`visual fixture: http://127.0.0.1:${port} (data), :${port + 1} (empty), :${port + 2} (data, no run logs)`);
