// A daily page with fixed data and a frozen clock, for the visual gate (test/visual/visual.spec.mjs).
//   node test/visual/fixture-server.mjs [port]     serves http://127.0.0.1:<port> (default 4399)
// Port + 1 serves the same app over an empty store. Nothing here touches the real data folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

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
  store.syncBoardJobs(lakeEmp, 'greenhouse', 'lakeshore-bank', [lakeJob('2')], days(40));
  store.syncBoardJobs(lakeEmp, 'greenhouse', 'lakeshore-bank', [], days(30));
  for (const [i, [company, title, location, age, description]] of JOBS.entries()) {
    const slug = company.toLowerCase().replace(/[^a-z]+/g, '-');
    const emp = store.upsertEmployer({ slug, name: company });
    store.syncBoardJobs(emp, 'greenhouse', slug, [makeJob({ ats: 'greenhouse', boardKey: slug, externalId: String(i + 1), company, title, location,
      isRemote: /remote/i.test(location), url: `https://jobs.example/${slug}/${i + 1}`, postedAt: days(age), description })], NOW);
  }
}

function makeDir(withLogs) {
  // withLogs false: the status banner says no run has finished.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-visual-'));
  fs.writeFileSync(path.join(dir, 'profile.json'), JSON.stringify(PROFILE));
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ profilePath: path.join(dir, 'profile.json'), matching: { showAt: 55 } }));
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

function serve(port, withData, withLogs = withData) {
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
  }
  const app = createApp({ store, dir, port, now: () => NOW, loadProfile: () => PROFILE });
  // Visual runs must not change the fixture: decisions and settings are refused.
  const server = http.createServer((req, res) => {
    if (req.method === 'POST') { res.writeHead(403, { 'content-type': 'text/plain' }); return res.end('read-only fixture'); }
    return app(req, res);
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

const port = Number(process.argv[2] || 4399);
await serve(port, true);
await serve(port + 1, false);
await serve(port + 2, true, false);
console.log(`visual fixture: http://127.0.0.1:${port} (data), :${port + 1} (empty), :${port + 2} (data, no run logs)`);
