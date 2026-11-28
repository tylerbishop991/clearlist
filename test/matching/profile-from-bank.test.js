import { test } from 'node:test';
import assert from 'node:assert/strict';
import { profileFromBank, statedLevel } from '../../server/matching/profile-from-bank.js';
import { validateDraft } from '../../server/profile-store.js';

const NOW = new Date('2026-11-27T12:00:00Z');
const fact = (id, roleId, quote, tools = [], extra = {}) => ({ id, status: 'confirmed', kind: 'work', roleId, claim: quote, verbCeiling: 2, tools, source: { file: 'r.txt', quote }, ...extra });
const bank = () => ({
  version: 1,
  roles: [
    { id: 'R1', status: 'confirmed', kind: 'job', employer: 'Northwind', title: 'Support Analyst', start: '2022-06', end: null },
    { id: 'R2', status: 'confirmed', kind: 'job', employer: 'Contoso', title: 'Help Desk Technician', start: '2020-08', end: '2022-05' },
    { id: 'R3', status: 'confirmed', kind: 'education', employer: 'Texas State', title: 'B.S. Information Systems', start: null, end: '2020' },
    { id: 'R4', status: 'proposed', kind: 'job', employer: 'Unconfirmed Co', title: 'Engineer', start: '2019-01', end: '2019-12' },
  ],
  facts: [
    fact('F1', 'R1', 'Wrote SQL queries to find stuck shipments in the Oracle order database'),
    fact('F2', 'R1', 'Resolved about 40 tickets a week in ServiceNow', ['ServiceNow']),
    fact('F3', 'R2', 'Wrote SQL reports for the help desk'),
    fact('F4', null, 'Linux basics', [], { kind: 'skill' }),
    fact('F5', 'R4', 'Built Kubernetes clusters'), // its job is not confirmed: never used
    { ...fact('F6', 'R1', 'Python scripts'), status: 'proposed' }, // not confirmed: never used
    fact('F7', null, 'Never used Selenium', ['Selenium'], { kind: 'exclusion' }),
  ],
  tracks: [{ id: 'app', name: 'App Support', targets: ['Application Support Analyst', 'Production Support Analyst'] }],
});

test('skills come only from confirmed facts under confirmed jobs, with your words as evidence', () => {
  const { profile, skills } = profileFromBank(bank(), { now: NOW });
  assert.deepEqual(Object.keys(profile.skills).sort(), ['customer-support', 'itsm', 'linux', 'sql'], 'help desk counts as customer support');
  assert.equal(profile.skills.sql.evidence, 'Wrote SQL queries to find stuck shipments in the Oracle order database');
  assert.deepEqual(skills.find((s) => s.id === 'sql').factIds, ['F1', 'F3']);
  assert.equal(profile.skills.sql.years, 6, 'SQL across both jobs, counted like total years, never more');
  assert.equal(profile.skills.kubernetes, undefined, 'a fact under an unconfirmed job is not used');
  assert.equal(profile.skills.python, undefined, 'a proposed fact is not used');
});

test('a level comes from your own words, else from the current profile (and is listed), else basic and says so', () => {
  assert.equal(statedLevel('Linux basics'), 'basic');
  assert.equal(statedLevel('Advanced SQL tuning'), 'advanced');
  assert.equal(statedLevel('Wrote SQL reports'), null);
  const fresh = profileFromBank(bank(), { now: NOW });
  assert.equal(fresh.profile.skills.linux.level, 'basic');
  assert.equal(fresh.skills.find((s) => s.id === 'linux').levelFrom, 'your words');
  assert.equal(fresh.skills.find((s) => s.id === 'sql').levelFrom, 'not stated');
  const current = { skills: { sql: { level: 'intermediate', years: 4 }, aws: { level: 'basic' } }, targetFamilies: ['qa_test', 'app_support'], eligibleLocations: ['dfw'], dealBreakers: ['24/7 on-call'], gaps: ['cypress'], hasClearance: false, maxAgeDays: 30 };
  const r = profileFromBank(bank(), { current, now: NOW });
  assert.equal(r.profile.skills.sql.level, 'intermediate');
  assert.ok(r.carried.some((c) => c.field === 'skills.sql.level'));
  assert.deepEqual(r.dropped, [{ id: 'aws', why: 'no confirmed fact says so' }], 'a skill only the old profile has is named with its reason, not kept');
});

test('role types come from version titles in your current order; what only you know is carried and listed', () => {
  const current = { skills: {}, targetFamilies: ['qa_test', 'app_support'], eligibleLocations: ['dfw', 'remote_us'], dealBreakers: ['24/7 on-call'], gaps: ['cypress'], maxAgeDays: 30 };
  const r = profileFromBank(bank(), { current, now: NOW });
  assert.equal(r.profile.targetFamilies[0], 'qa_test', 'your current order first');
  assert.ok(r.profile.targetFamilies.includes('app_support'));
  assert.ok(r.carried.some((c) => c.field === 'targetFamilies' && c.value === 'qa_test'), 'a type no version aims at is carried and listed');
  assert.deepEqual(r.profile.eligibleLocations, ['dfw', 'remote_us']);
  assert.deepEqual(r.profile.dealBreakers, ['24/7 on-call']);
  assert.equal(r.profile.maxAgeDays, 30);
  for (const f of ['eligibleLocations', 'dealBreakers', 'maxAgeDays']) assert.ok(r.carried.some((c) => c.field === f), f);
});

test('never-claim list from your exclusions, years from job dates, degree from a finished school', () => {
  const { profile } = profileFromBank(bank(), { current: { gaps: ['cypress'] }, now: NOW });
  assert.deepEqual(profile.gaps, ['cypress', 'selenium']);
  assert.equal(profile.totalYears, 6);
  assert.equal(profile.hasDegree, true);
  const b = bank(); b.roles[2].end = '2027-05';
  assert.equal(profileFromBank(b, { now: NOW }).profile.hasDegree, false, 'a degree still in progress is not a degree yet');
});

test('the built profile always passes the profile check, even for a brand-new person', () => {
  for (const current of [null, { skills: { sql: { level: 'advanced' } }, targetFamilies: ['app_support'], eligibleLocations: ['dfw'] }]) {
    const { profile } = profileFromBank(bank(), { current, now: NOW });
    assert.doesNotThrow(() => validateDraft(profile));
    assert.ok(Array.isArray(profile.gaps), 'gaps is always a list: matching reads it unguarded');
  }
  const empty = profileFromBank({ version: 1, roles: [], facts: [], tracks: [] }, { now: NOW });
  assert.deepEqual(empty.profile.skills, {});
  assert.deepEqual(empty.profile.gaps, []);
});

test('a skill you deny or contrast away is not claimed; an excluded tool only blocks that exact skill', async () => {
  const { claimedText } = await import('../../server/matching/profile-from-bank.js');
  assert.doesNotMatch(claimedText('Primarily tested XML transactions rather than REST API workflows through Postman.'), /postman|rest/i);
  assert.doesNotMatch(claimedText('Had not used Jenkins. Wrote SQL.'), /jenkins/i);
  assert.match(claimedText('**Professional use:** Oracle SQL'), /^Professional use/);
  const b = bank();
  b.facts.push(fact('F8', 'R1', 'Primarily tested XML transactions rather than REST API workflows through Postman', ['Postman']));
  b.facts.push(fact('F9', null, 'Never used Postman', ['Postman'], { kind: 'exclusion' }));
  const { profile } = profileFromBank(b, { now: NOW });
  assert.equal(profile.skills['api-testing'], undefined, 'a contrast is not a claim');
  assert.ok(!profile.gaps.includes('api-testing'), 'excluding Postman does not mean you never did API testing');
  assert.ok(profile.gaps.includes('selenium'), 'excluding Selenium blocks Selenium');
});

test('a level word counts only for a fact about that one skill', () => {
  const b = bank();
  b.facts.push(fact('F10', null, 'Basic familiarity with SQL and Python', [], { kind: 'skill' }));
  const { skills } = profileFromBank(b, { now: NOW });
  assert.equal(skills.find((s) => s.id === 'sql').levelFrom, 'not stated', 'a level word in a multi-skill line is not taken for each skill');
  assert.equal(skills.find((s) => s.id === 'linux').levelFrom, 'your words');
});

test('denials in every shape claim nothing (review cases)', async () => {
  const { claimedText } = await import('../../server/matching/profile-from-bank.js');
  for (const q of ['Have not used CI tools, e.g. Jenkins', 'Have not worked with ASP.NET or Jenkins pipelines', 'Did not work with Node.js or Docker there',
    'I hadn’t used Jenkins before this role', 'Neither Docker nor Kubernetes was part of this role', 'Unfamiliar with Kubernetes', 'Zero Terraform experience',
    'Yet to use Terraform in production', 'Tested everything except Selenium flows', 'Lacks hands-on AWS', "Couldn't get budget for Datadog"]) {
    assert.doesNotMatch(claimedText(q), /jenkins|docker|kubernetes|terraform|selenium|aws|datadog/i, q);
  }
  assert.doesNotMatch(claimedText('Not used:\nJenkins\nDocker'), /jenkins|docker/i, 'lines under a denied heading');
  assert.match(claimedText('Achieved no-downtime releases on Kubernetes'), /Kubernetes/, '"no-downtime" is not a denial');
});

test('prose words that are not tools claim no tool skill; a level word must be about the skill', () => {
  const b = bank();
  b.facts.push(fact('F11', 'R2', 'Loaded shipping containers and managed sales pipelines'));
  b.facts.push(fact('F12', null, 'Basic SQL; no advanced tuning', [], { kind: 'skill' }));
  const r = profileFromBank(b, { now: NOW });
  assert.equal(r.profile.skills.docker, undefined);
  assert.equal(r.profile.skills['ci-cd'], undefined);
  assert.equal(r.profile.skills.sql.level, 'basic', 'the denied "advanced" does not count');
});

test('a degree needs a degree title; overlapping jobs are not counted twice; gapped skills leave the table', () => {
  const b = bank();
  b.roles[2].title = 'Coursework, no degree';
  assert.equal(profileFromBank(b, { now: NOW }).profile.hasDegree, false);
  const c = profileFromBank(b, { current: { hasDegree: true }, now: NOW });
  assert.equal(c.profile.hasDegree, true);
  assert.ok(c.carried.some((x) => x.field === 'hasDegree'), 'a degree only the old profile has is carried and listed');
  const o = bank(); o.roles[1].start = '2022-06'; o.roles[1].end = '2024-06';
  assert.ok(profileFromBank(o, { now: NOW }).profile.skills.sql.years <= profileFromBank(o, { now: NOW }).profile.totalYears);
  const g = bank(); g.facts.push(fact('F13', 'R1', 'Wrote Selenium tests'));
  const r = profileFromBank(g, { now: NOW });
  assert.ok(!r.skills.some((s) => s.id === 'selenium'), 'a skill on the never-claim list is not a row');
  assert.equal(r.profile.skills.selenium, undefined, 'an excluded tool is never evidence');
});

test('odd banks and profiles do not throw', () => {
  const b = bank(); b.tracks.push(null); b.facts[0].tools = 'SQL'; b.roles[0].start = null;
  assert.doesNotThrow(() => profileFromBank(b, { current: { gaps: {}, targetFamilies: 'qa_test', skills: { sql: { level: 'expert' } } }, now: NOW }));
  const r = profileFromBank(b, { current: { gaps: 'selenium', skills: { sql: { level: 'expert' } } }, now: NOW });
  assert.ok(Number.isFinite(r.profile.totalYears));
  assert.ok(!r.profile.gaps.includes('e'), 'a text gaps value is not split into letters');
  assert.notEqual(r.skills.find((s) => s.id === 'sql')?.levelFrom, 'current profile', 'an unknown old level is not carried');
});

test('a level word must sit beside the skill; degree titles read both ways (re-review cases)', async () => {
  const { levelFor } = await import('../../server/matching/profile-from-bank.js');
  assert.equal(levelFor('Wrote SQL for the Advanced Analytics team', 'sql'), null);
  assert.equal(levelFor('Pulled SQL extracts for the expert review board', 'sql'), null);
  assert.equal(levelFor('SQL (advanced)', 'sql'), 'advanced');
  assert.equal(levelFor('Working knowledge of Python', 'python'), 'intermediate');
  const deg = (title) => { const b = bank(); b.roles[2].title = title; return profileFromBank(b, { now: NOW }).profile.hasDegree; };
  for (const t of ['BBA Finance', 'B.Sc. Computing', 'BSc Computing', 'M.Ed.', 'B.S. Information Systems']) assert.equal(deg(t), true, t);
  for (const t of ['Credits toward B.S. Computer Science', 'Bachelor of Science (did not graduate)', 'BS in CS, withdrew', 'Diploma in MS Office', 'Associate Cloud Practitioner prep course']) assert.equal(deg(t), false, t);
});

test('step-1 gaps: tool-less skills in specific words count, everyday words and excluded tools do not, years stop today', async () => {
  const { claimedText } = await import('../../server/matching/profile-from-bank.js');
  assert.match(claimedText('Wrote SQL, not Python'), /SQL/);
  assert.doesNotMatch(claimedText('Wrote SQL, not Python'), /Python/);
  const b = bank();
  b.facts.push(fact('F20', 'R1', 'Reset passwords in Active Directory'));
  b.facts.push(fact('F21', 'R1', 'Troubleshot DNS and VPN issues'));
  b.facts.push(fact('F22', 'R1', 'Administered RHEL and Ubuntu servers'));
  b.facts.push(fact('F23', 'R1', 'Cleaned windows and loaded containers'));
  b.facts.push(fact('F24', 'R1', 'Ran JMeter scripts'));
  b.facts.push(fact('F25', null, 'Never used JMeter', ['JMeter'], { kind: 'exclusion' }));
  const { profile } = profileFromBank(b, { now: NOW });
  for (const id of ['active-directory', 'networking', 'linux']) assert.ok(profile.skills[id], id);
  for (const id of ['windows', 'docker', 'performance-testing']) assert.equal(profile.skills[id], undefined, id);
  const f = bank(); f.roles[0].end = '2030-12';
  assert.ok(profileFromBank(f, { now: NOW }).profile.totalYears <= 6, 'a job ending in the future is counted only to today');
});

test('prose: tool names stay with the tool path, activities count, exclusions match whole words (review cases)', () => {
  const b = bank();
  b.facts.push(fact('F30', 'R1', 'Maintained a 5-node Elasticsearch cluster'));
  b.facts.push(fact('F31', 'R1', 'Updated records at portal.acme.net'));
  b.facts.push(fact('F32', 'R1', 'Found a remedy for recurring printer faults'));
  b.facts.push(fact('F33', 'R2', 'Supported 200 end users by phone and chat'));
  b.facts.push(fact('F34', 'R1', 'Worked in an Agile team with two-week sprints'));
  b.facts.push(fact('F35', 'R1', 'Reset passwords in Active Directory'));
  b.facts.push(fact('F36', 'R1', 'Deployed services on Google Cloud'));
  b.facts.push(fact('F37', null, 'Never used Azure AD or Go', ['Azure AD', 'Go'], { kind: 'exclusion' }));
  const { profile } = profileFromBank(b, { now: NOW });
  for (const id of ['javascript', 'csharp']) assert.equal(profile.skills[id], undefined, id);
  for (const id of ['customer-support', 'agile', 'active-directory', 'gcp']) assert.ok(profile.skills[id], id);
});

test('tools matching has no name for count as the skill they are; a skill used only a few times adds no years', () => {
  const b = bank();
  b.facts.push(fact('F40', 'R2', 'Queried ClickHouse for order counts', ['ClickHouse']));
  b.facts.push(fact('F41', 'R1', 'Used Terraform to update a test stack (a few times).', ['Terraform']));
  const { profile } = profileFromBank(b, { now: NOW });
  assert.ok(profile.skills.sql, 'ClickHouse counts as SQL');
  assert.ok(profile.skills.terraform, 'you have it');
  assert.equal(profile.skills.terraform.years, undefined, 'but not years of it');
});
