import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tailorInput, tailorAsk, applyPlan, tailorForJob } from '../../server/tune/tailor.js';
import { bankWithFinalTrack } from './sample-tracks.js';

const NOW = new Date('2026-11-21T14:00:00Z');
const job = { title: 'QA Analyst', company: 'Acme', description: 'Requirements\n- Jira defect tracking\n- Jenkins regression runs' };

test('tailoring may only reorder approved lines within their job and section; anything else keeps the page', () => {
  const bank = bankWithFinalTrack(NOW);
  const input = tailorInput(bank, 'qa');
  const ids = input.bullets.map((l) => l.id);
  const sum = input.summary.map((l) => l.id);
  assert.ok(ids.length >= 2, 'the sample page has bullets to order');
  assert.deepEqual(ids, ['L3', 'L4', 'L5'], 'two job bullets and one section bullet');
  const swapped = applyPlan(bank, input, { summary: sum, bullets: ['L4', 'L3', 'L5'], changes: ['Jira first'] }, NOW);
  assert.deepEqual(swapped.bulletIds, ['L4', 'L3', 'L5'], 'reordering within the job is accepted');
  assert.equal(swapped.moved, 2);
  assert.equal(applyPlan(bank, input, { summary: sum, bullets: ['L5', 'L3', 'L4'], changes: [] }, NOW)?.bulletIds?.join(), 'L5,L3,L4', 'order across slots is only display order; counts per section still match');
  assert.equal(applyPlan(bank, input, { summary: sum, bullets: [...ids, 'L999'].slice(1), changes: [] }, NOW), null, 'an unknown id');
  assert.equal(applyPlan(bank, input, { summary: sum, bullets: ids.slice(1), changes: [] }, NOW), null, 'a shorter page');
  assert.equal(applyPlan(bank, input, { summary: sum, bullets: [ids[0], ...ids], changes: [] }, NOW), null, 'a duplicate');
  const unapproved = (bank.lines || []).find((l) => l.status !== 'approved' && l.kind === 'bullet');
  if (unapproved) assert.equal(applyPlan(bank, input, { summary: sum, bullets: [unapproved.id, ...ids.slice(1)], changes: [] }, NOW), null, 'a line you did not approve');
  assert.match(tailorAsk(input, job), /The posting text|Job posting: QA Analyst at Acme[\s\S]*Bullets on the page now/);
});

test('the model call is the small one, writes nothing, and a broken plan leaves the page as it was', async () => {
  const bank = bankWithFinalTrack(NOW);
  let asked = null;
  const llm = { call: async (step, req) => { asked = { step, ...req }; return { value: { summary: [], bullets: ['nope'], changes: ['x'] }, usage: {} }; } };
  const r = await tailorForJob({ bank, trackId: 'qa', job, llm, now: NOW });
  assert.equal(asked.step, 'tailor');
  assert.match(asked.skill, /You do not write/);
  assert.equal(r.plan, null); assert.equal(r.kept, true);
});
