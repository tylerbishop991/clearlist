import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarize } from '../../server/matching/summary.js';

const description = [
  'About us',
  'We build payment software and our team loves Python and Kubernetes.',
  'This is a hybrid role in Plano, TX. Salary range: $85,000 - $110,000 per year.',
  'Requirements',
  '- 3+ years of experience supporting production applications',
  '- Strong SQL skills and experience with Linux',
  '- Experience with ServiceNow or similar ticketing tools',
  "- Bachelor's degree in Computer Science or related field",
  '- Participate in an on-call rotation',
  'Nice to have',
  '- Experience with Splunk or Datadog',
  'We are unable to sponsor visas for this position.',
].join('\n');

test('summarize pulls out setup, pay, years, degree, skills and must-haves', () => {
  const s = summarize({ description });
  assert.equal(s.setup, 'Hybrid');
  assert.equal(s.pay, '$85,000 - $110,000 per year');
  assert.equal(s.years, 3);
  assert.equal(s.degree, 'required');
  assert.ok(s.skills.includes('SQL') && s.skills.includes('Linux') && s.skills.includes('ServiceNow'));
  // Prose about the team does not count as a requirement.
  assert.ok(!s.skills.includes('Python'));
  assert.ok(s.mustHave.some((l) => l.startsWith('3+ years')));
  assert.ok(!s.mustHave.some((l) => /degree/i.test(l)));
  assert.deepEqual(s.niceToHave, ['Experience with Splunk or Datadog']);
  assert.deepEqual(s.flags, ['On-call', 'No visa sponsorship']);
});

test('summarize handles an empty or bare posting without inventing facts', () => {
  const s = summarize({ description: 'Join our team!', is_remote: 1 });
  assert.deepEqual(s, { setup: 'Remote', pay: null, years: null, degree: null, skills: [], skillIds: [], mustHave: [], niceToHave: [], flags: [] });
  assert.equal(summarize({}).setup, null);
});

test('summarize reads hourly pay and does not flag weekends off', () => {
  const s = summarize({ description: 'Pay: $28.50 - $32.00/hr. Weekends off!' });
  assert.equal(s.pay, '$28.50 - $32.00/hr');
  assert.deepEqual(s.flags, []);
});

test('summarize skips duties and company blurbs and reads common heading styles', () => {
  const s = summarize({ description: [
    'About Supabase',
    'We love Python and Docker.',
    "What you'll be doing:",
    '- Write clear design documents with SQL examples',
    "What we're looking for:",
    '- Experience with Linux',
    'Strong SQL skills required',
    'Nice to have:',
    '- Kubernetes',
  ].join('\n') });
  assert.deepEqual(s.mustHave, ['Experience with Linux', 'Strong SQL skills required']);
  assert.deepEqual(s.skills, ['Linux', 'SQL']);
  assert.deepEqual(s.niceToHave, ['Kubernetes']);
});

test('garbled apostrophes are repaired so headings still match', () => {
  const garbled = Buffer.from("Who we’re looking for", 'utf8').toString('latin1');
  const s = summarize({ description: `About us\n- Python everywhere\n${garbled}\n- Experience with Linux` });
  assert.deepEqual(s.mustHave, ['Experience with Linux']);
});

test('a summary lists plain asks under a requirements heading, the engine does not judge them', async () => {
  const description = 'Requirements\nClear, concise writing for customers\nExperience with Linux';
  assert.deepEqual(summarize({ description }).mustHave, ['Clear, concise writing for customers', 'Experience with Linux']);
  const { extractRequirements } = await import('../../server/matching/requirements.js');
  assert.deepEqual(extractRequirements(description).map((r) => r.text), ['Experience with Linux']);
});

test('one real dash does not stop garbled apostrophes elsewhere from being repaired', async () => {
  const { decodeEntities } = await import('../../server/sourcing/normalize.js');
  const garbled = Buffer.from('you’ll', 'utf8').toString('latin1');
  assert.equal(decodeEntities(`Remote — ${garbled} love it, café`), 'Remote — you’ll love it, café');
});

test('summarize shortens long requirement lines', () => {
  const long = `- Experience with SQL ${'and many other relational database platforms '.repeat(5)}`;
  const [line] = summarize({ description: `Requirements\n${long}` }).mustHave;
  assert.ok(line.length <= 110 && line.endsWith('…'));
});
