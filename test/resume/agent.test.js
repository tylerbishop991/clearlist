import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadBank, saveBank, quoteProblems, conflicts, setStatus, yearsOfExperience, shapeProblems } from '../../server/resume/facts.js';
import { createClaude, costOf, BudgetError } from '../../server/resume/claude.js';
import { sampleBank, SOURCES } from './sample-bank.js';

const NOW = new Date('2026-11-23T12:00:00Z');
test('facts: quotes must be word for word; confirmations, conflicts, years and the saved file', () => {
  const bank = sampleBank();
  assert.deepEqual(quoteProblems(bank, SOURCES), []);
  bank.facts[3].source.quote = 'Approved every deployment request.';
  assert.match(quoteProblems(bank, SOURCES)[0].problem, /not in the source word for word/);
  assert.throws(() => setStatus(bank, 'F4', 'confirmed', SOURCES), /can't be confirmed/);
  const b2 = sampleBank();
  b2.facts.push({ ...b2.facts[0], id: 'F9', tools: ['Docker'] });
  assert.match(conflicts(b2)[0].problem, /Docker is claimed by F9 but excluded by F7/);
  assert.equal(yearsOfExperience(sampleBank(), NOW), 4, 'education does not count; Mar 2022 to Apr 2026 is 4 years');
  assert.deepEqual(shapeProblems(sampleBank()), []);
  assert.match(shapeProblems({ facts: [{ id: 'F1', kind: 'work', status: 'confirmed', verbCeiling: 1, tools: ['Kubernetez'], source: { file: 'a', quote: 'b' } }] }).join(), /unknown tool Kubernetez/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-bank-'));
  saveBank(dir, sampleBank());
  assert.equal(loadBank(dir).facts.length, 8);
  assert.throws(() => saveBank(dir, { ...sampleBank(), facts: [{ id: 'X' }] }), /fact bank not saved/);
  assert.equal(loadBank(dir).facts.length, 8, 'a refused save leaves the file as it was');
});

test('the Claude client: bank first and cached, the skill second, a JSON schema, fallbacks, refusals and the spending cap', async () => {
  const sent = [];
  const reply = (over = {}) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: '{"ok":true}' }], usage: { input_tokens: 2000, output_tokens: 1000, cache_read_input_tokens: 10000 }, ...over });
  let next = reply();
  const client = { messages: { stream: (body) => { sent.push(body); const r = next; return { finalMessage: async () => r }; } } };
  const c = createClaude({ client, capUsd: 0.5 });
  assert.throws(() => createClaude({ client, capUsd: NaN }), /positive number/);
  assert.throws(() => createClaude({ client, capUsd: 0 }), /positive number/);
  const r = await c.call('plan', { skill: 'SKILL', bank: 'BANK', user: 'U', schema: { type: 'object' }, effort: 'high' });
  assert.deepEqual(r.value, { ok: true });
  const body = sent[0];
  assert.equal(body.model, 'claude-opus-5-5');
  assert.deepEqual(body.system.map((s) => s.text), ['BANK', 'SKILL']);
  assert.deepEqual(body.system[0].cache_control, { type: 'ephemeral' });
  assert.deepEqual(body.output_config, { effort: 'high', format: { type: 'json_schema', schema: { type: 'object' } } });
  assert.ok(!('fallbacks' in body) && !('betas' in body), 'no fallback attempts billed on top');
  assert.ok(!('thinking' in body) && !('temperature' in body));
  assert.equal(r.usage.costUsd, costOf({ input_tokens: 2000, output_tokens: 1000, cache_read_input_tokens: 10000 }));
  assert.equal(Math.round(r.usage.costUsd * 1e4) / 1e4, 0.03);
  next = reply({ stop_reason: 'refusal', content: [], stop_details: { category: 'cyber' } });
  await assert.rejects(c.call('write', { skill: '', bank: '', user: '', schema: {} }), /declined the "write" step \(cyber\)/);
  next = reply({ content: [{ type: 'text', text: 'not json' }] });
  await assert.rejects(c.call('write', { skill: '', bank: '', user: '', schema: {} }), /not valid JSON/);
  next = reply({ usage: { output_tokens: 20000 } });
  await c.call('audit', { skill: '', bank: '', user: '', schema: {}, maxTokens: 1000 }); // $0.40 spent on this one
  await assert.rejects(c.call('audit', { skill: '', bank: '', user: '', schema: {}, maxTokens: 1000 }), BudgetError);
  assert.equal(costOf({ input_tokens: 1, iterations: [{ input_tokens: 1e6 }, { output_tokens: 1e6 }] }), 24, 'every attempt behind a fallback is billed');
  const c3 = createClaude({ client, capUsd: 2.5 });
  await assert.rejects(c3.call('extract', { skill: '', bank: '', user: 'x'.repeat(1200000), schema: {}, maxTokens: 64000 }), BudgetError, 'a huge input is counted before the call');
});
