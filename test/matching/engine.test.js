import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findSkills } from '../../server/matching/skills.js';
import { extractRequirements } from '../../server/matching/requirements.js';
import { matchJob, judgeRequirement, hardFilterReasons, SHOW_AT } from '../../server/matching/engine.js';
import { runMatching } from '../../server/matching/run.js';
import { summarize } from '../../server/matching/summary.js';

// A fictional candidate: four years of SQL-heavy QA and production support.
const profile = {
  targetFamilies: ['app_support', 'qa_test', 'tech_support', 'it_ops', 'sre_devops'],
  skills: {
    sql: { level: 'intermediate', years: 4, evidence: 'SQL test-data validation, 4 years' },
    linux: { level: 'intermediate', years: 3, evidence: 'Linux batch support, 3 years' },
    'incident-management': { level: 'intermediate', years: 2, evidence: 'owned pre-production incidents' },
    'api-testing': { level: 'intermediate', years: 3, evidence: 'API test cases for a telecom platform' },
    jira: { level: 'advanced', years: 4, evidence: 'Jira daily' },
    python: { level: 'basic', years: 1, evidence: 'Python scripts' },
  },
  gaps: ['selenium', 'cypress'],
  totalYears: 4,
  hasDegree: true,
  hasClearance: false,
  eligibleLocations: ['dfw', 'remote_us'],
  seniorityCeiling: 'senior',
  dealBreakers: ['24/7 on-call'],
  maxAgeDays: 45,
};

const NOW = '2026-11-21T12:00:00.000Z';
const job = (over = {}) => ({
  title: 'Application Support Analyst',
  company: 'Example Corp',
  location: 'Irving, TX',
  loc_class: 'dfw',
  role_family: 'app_support',
  seniority: 'mid',
  posted_at: '2026-11-18T00:00:00.000Z',
  description: [
    'About the role',
    'You will support our billing platform for internal users and partners across the business.',
    'Requirements',
    '- 3+ years supporting production applications with SQL',
    '- Experience with Linux and incident management',
    '- Comfortable with Jira or ServiceNow ticketing',
    'Preferred',
    '- Python or PowerShell scripting',
    '- API testing with Postman',
    'We offer a hybrid schedule, health benefits, a 401(k) match and paid time off from day one, plus a',
    'learning budget and a team that values clear runbooks, calm incident reviews and steady improvement.',
    'Our support team works closely with engineering and operations to keep customer-facing systems healthy every day.',
  ].join('\n'),
  ...over,
});

test('skills: canonical IDs from free text', () => {
  assert.deepEqual(findSkills('REST API testing in Postman against PostgreSQL').sort(), ['api-testing', 'postgresql', 'postman']);
  assert.deepEqual(findSkills('JavaScript and Java'), ['java', 'javascript']);
  assert.deepEqual(findSkills('Build scalable APIs'), [], 'building APIs is not API testing');
});

test('general API testing does not satisfy a named tool requirement', () => {
  const m = matchJob(job({ description: 'Requirements\n- Postman required\n- REST API testing required' }), profile, { now: NOW });
  assert.deepEqual(m.requirements.map((r) => [r.outcome, r.facts.map((f) => f.skill)]), [
    ['gap', []],
    ['matched', ['api-testing']],
  ]);
});

test('a posting names the cloud service or container skill it actually requires', () => {
  const p = { ...profile, skills: { aws: { evidence: 'Managed cloud billing' }, docker: { evidence: 'Built Docker images' }, monitoring: { evidence: 'Monitored application metrics' } } };
  const description = ['Requirements', '- AWS EC2 required', '- AWS CloudWatch required', '- Experience with containers', '- Experience with Docker containers', '- Experience with AWS'].join('\n');
  const { requirements } = matchJob(job({ description }), p, { now: NOW });
  assert.deepEqual(requirements.map((r) => [r.skills, r.outcome]), [
    [['ec2'], 'gap'], [['cloudwatch'], 'gap'], [['containers'], 'gap'], [['docker'], 'matched'], [['aws'], 'matched'],
  ]);
});

test('named products are checked against their own profile entry, including explicit exclusions', () => {
  const cases = [
    ['itsm', 'ITSM', 'servicenow', 'ServiceNow', 'Worked an IT ticket queue'],
    ['javascript', 'JavaScript', 'typescript', 'TypeScript', 'Maintained browser scripts'],
    ['monitoring', 'Monitoring', 'splunk', 'Splunk', 'Created system alerts'],
    ['sql', 'SQL', 'postgresql', 'PostgreSQL', 'Wrote data queries'],
    ['ci-cd', 'CI/CD', 'jenkins', 'Jenkins', 'Maintained deployment pipelines'],
  ];
  for (const [broadId, broadName, toolId, toolName, evidence] of cases) {
    const p = { ...profile, skills: { [broadId]: { evidence } }, gaps: [toolId] };
    const j = job({ description: 'Requirements\n- ' + toolName + ' required\n- Experience with ' + broadName });
    const m = matchJob(j, p, { now: NOW });
    assert.deepEqual(m.requirements.map((r) => [r.outcome, r.honestGap]), [['gap', true], ['matched', false]], toolName);
    assert.deepEqual(m.creditedSkills, [broadId]);
    assert.deepEqual(summarize(j).skills, [toolName, broadName]);
    const exact = matchJob(j, { ...p, gaps: [], skills: { [toolId]: { evidence: 'Maintained the deployment' } } }, { now: NOW });
    assert.deepEqual(exact.creditedSkills, [toolId]);
  }
});

test('a saved run credits every supported skill independently of the three explanation lines', () => {
  const j = job({ description: 'Requirements\n- Linux or Docker experience\n- Strong SQL skills\n- Experience with Jira\n- Python and Playwright experience' });
  const [row] = runMatching([j], profile, { now: NOW }).rows;
  assert.equal(row.shownBecause.length, 3);
  assert.deepEqual(row.creditedSkills, ['linux', 'sql', 'jira', 'python']);
  assert.deepEqual(summarize(j).skillIds, ['linux', 'docker', 'sql', 'jira', 'python', 'playwright']);
  assert.equal(row.engineVersion, 3);
});

test('explicit gaps and learning notes do not become positive profile evidence', () => {
  const p = {
    ...profile, gaps: ['playwright'],
    skills: {
      'api-testing': { evidence: 'Validated XML service responses (Postman still developing)' },
      playwright: { evidence: 'Listed in a project', years: 2 },
      docker: { evidence: 'No hands-on experience with Docker', level: 'basic' },
      cloudwatch: { evidence: 'CloudWatch (still learning)' },
      ec2: {}, postman: null,
    },
  };
  const description = ['Requirements', '- API testing required', '- Experience with Playwright', '- Experience with Docker', '- Experience with CloudWatch', '- Experience with EC2'].join('\n');
  const m = matchJob(job({ description }), p, { now: NOW });
  assert.deepEqual(m.creditedSkills, ['api-testing']);
  assert.deepEqual(m.shownBecause, ['API testing required: you have Validated XML service responses']);
  assert.equal(m.requirements.find((r) => r.skills.includes('playwright')).honestGap, true);
});

test('alternatives apply to the listed tools and a slash inside CI/CD is not a choice', () => {
  const description = 'Requirements\n- API testing with Postman or SoapUI\n- CI/CD and Linux experience\n- SQL and (Linux or Docker) experience';
  const m = matchJob(job({ description }), profile, { now: NOW });
  assert.deepEqual(m.requirements.map((r) => r.outcome), ['partial', 'partial', 'matched']);
  const withTool = { ...profile, skills: { ...profile.skills, soapui: { evidence: 'Created request suites' } } };
  const [req] = matchJob(job({ description }), withTool, { now: NOW }).requirements;
  assert.equal(req.outcome, 'matched');
  assert.deepEqual(req.facts.map((f) => f.skill), ['api-testing', 'soapui']);
});

test('short named skills in a requirements section receive the same checks as bullets', () => {
  const j = job({ description: 'Requirements:\nPython scripting\nSQL queries\n- Experience with Linux\nClear, concise writing for customers' });
  const m = matchJob(j, profile, { now: NOW });
  assert.deepEqual(m.creditedSkills, ['python', 'sql', 'linux']);
  assert.deepEqual(m.creditedSkills, summarize(j).skillIds);
  assert.equal(m.requirements.length, 3);
});

test('general ticketing evidence cannot satisfy either of two named tool alternatives', () => {
  const p = { ...profile, skills: { itsm: { evidence: 'Handled tickets in Remedy' } }, gaps: ['servicenow'] };
  const m = matchJob(job({ description: 'Requirements\n- Experience with Jira or ServiceNow ticketing' }), p, { now: NOW });
  assert.equal(m.requirements[0].outcome, 'partial');
  assert.deepEqual(m.creditedSkills, ['itsm']);
  assert.deepEqual(m.shownBecause, []);
});

test('requirements: sections, years, alternatives, unreadable lines skipped', () => {
  const reqs = extractRequirements(job().description);
  assert.deepEqual(reqs.map((r) => [r.required, r.type, r.skills.join('+'), r.years, r.anyOf]), [
    [true, 'skill', 'sql', 3, false],
    [true, 'skill', 'linux+incident-management', null, false],
    [true, 'skill', 'itsm+servicenow+jira', null, true],
    [false, 'skill', 'python+powershell', null, true],
    [false, 'skill', 'api-testing+postman', null, false],
  ]);
});

test('judging: matched, partial, gap, honest gap, years shortfall', () => {
  const r = (skills, anyOf = false, years = null) => ({ type: 'skill', skills, anyOf, years, required: true });
  assert.equal(judgeRequirement(r(['sql']), profile).outcome, 'matched');
  assert.equal(judgeRequirement(r(['sql', 'aws']), profile).outcome, 'partial');
  assert.equal(judgeRequirement(r(['aws', 'python'], true), profile).outcome, 'matched');
  const sel = judgeRequirement(r(['selenium']), profile);
  assert.deepEqual([sel.outcome, sel.honestGap], ['gap', true]);
  assert.equal(judgeRequirement(r(['python'], false, 3), profile).outcome, 'partial', 'has Python but not 3 years');
  assert.equal(judgeRequirement({ type: 'clearance', skills: [] }, profile).outcome, 'gap');
});

test('a well-matched job is shown with reasons tied to profile facts', () => {
  const m = matchJob(job(), profile, { now: NOW });
  assert.equal(m.status, 'shown');
  assert.ok(m.score >= SHOW_AT, `score ${m.score}`);
  assert.equal(m.confidence, 'normal');
  assert.match(m.shownBecause[0], /SQL.*you have SQL test-data validation/);
});

test('hard filters hide with plain reasons', () => {
  const far = matchJob(job({ loc_class: 'us_other', location: 'Boston, MA' }), profile, { now: NOW });
  assert.deepEqual([far.status, far.reasons[0]], ['hidden', 'location: Boston, MA (us_other)']);
  const agency = hardFilterReasons(job({ company: 'Robert Half' }), profile, NOW);
  assert.deepEqual(agency, ['Robert Half is a staffing agency']);
  const oncall = hardFilterReasons(job({ description: 'Must join the 24/7 on-call rotation' }), profile, NOW);
  assert.match(oncall[0], /deal-breakers/);
  const old = hardFilterReasons(job({ posted_at: '2026-09-01T00:00:00.000Z' }), profile, NOW);
  assert.match(old[0], /posted 82 days ago/);
});

test('a required skill on the never-claim list sinks the score and is named', () => {
  const m = matchJob(job({ description: job().description.replace('Comfortable with Jira or ServiceNow ticketing', 'Selenium WebDriver automation') }), profile, { now: NOW });
  assert.equal(m.status, 'hidden');
  assert.ok(m.watchOut.some((w) => /never-claim list.*Selenium/.test(w)));
});

test('short postings get limited confidence instead of a confident score', () => {
  const m = matchJob(job({ description: 'Requirements\n- SQL' }), profile, { now: NOW });
  assert.equal(m.confidence, 'limited');
  assert.ok(m.watchOut.includes('Limited details in the posting, so this score is less certain'));
});

test('two easy requirements do not outrank a fuller match', () => {
  const tiny = matchJob(job({ description: 'Requirements\n- SQL\n- Linux' }), profile, { now: NOW });
  const full = matchJob(job(), profile, { now: NOW });
  assert.ok(full.score > tiny.score, `full ${full.score} vs tiny ${tiny.score}`);
});

test('skill level: deep expertise is not met by basic exposure', () => {
  const p = { ...profile, skills: { ...profile.skills, aws: { level: 'basic', years: 1, evidence: 'EKS console' } } };
  const r = (text) => extractRequirements(`Requirements\n- ${text}`)[0];
  assert.equal(r('Deep expertise with AWS').level, 'advanced');
  assert.equal(judgeRequirement(r('Deep expertise with AWS'), p).outcome, 'gap');
  assert.equal(judgeRequirement(r('Strong AWS skills'), p).outcome, 'partial');
  assert.equal(judgeRequirement(r('Experience with AWS'), p).outcome, 'matched');
});

test('HTML-coded plus signs still read as years', () => {
  assert.equal(extractRequirements('Requirements\n- 7&#43; years of experience coding in Java')[0].years, 7);
});
