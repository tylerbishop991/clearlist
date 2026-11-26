import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClaudeCode, AGENT, findClaudeExe } from '../../server/resume/claude-code.js';
import { aiMode, createLlm } from '../../server/resume/llm.js';
import { SetupError, BudgetError } from '../../server/resume/claude.js';

const step = { skill: 'SKILL TEXT', bank: 'BANK TEXT', user: 'USER TEXT', schema: { type: 'object' } };
const ok = (extra = {}) => ({ code: 0, stdout: JSON.stringify({ type: 'result', is_error: false, total_cost_usd: 0.4, structured_output: { tracks: [] }, usage: { input_tokens: 10 }, ...extra }), stderr: '' });

test('runs the dedicated agent headless with no tools, no settings and no API key, and returns its JSON', async () => {
  let seen;
  const run = async (exe, args, o) => { if (args[0] === 'auth') return { code: 0, stdout: '{"loggedIn":true,"authMethod":"claude.ai"}', stderr: '' }; seen = { exe, args, o }; return ok(); };
  const c = createClaudeCode({ exe: 'C:/x/claude.exe', run, env: { Anthropic_Api_Key: 'sk-test', ANTHROPIC_BASE_URL: 'http://proxy', CLAUDE_CODE_ENTRYPOINT: 'x', CLAUDE_CODE_OAUTH_TOKEN: 'plan', PATH: 'p' } });
  const out = await c.call('draft', step);
  assert.deepEqual(out.value, { tracks: [] });
  assert.equal(out.usage.billing, 'plan');
  assert.equal(c.billing, 'plan');
  assert.equal(c.spent, 0.4);
  const a = seen.args;
  const val = (flag) => a[a.indexOf(flag) + 1];
  assert.equal(val('--agent'), 'clearlist-writer', 'each step runs as its own named agent');
  assert.equal(val('--tools'), '');
  assert.equal(val('--setting-sources'), '');
  assert.equal(val('--max-budget-usd'), '2.50');
  assert.ok(a.includes('--no-session-persistence') && a.includes('--strict-mcp-config') && a.includes('-p'));
  assert.equal(JSON.parse(val('--json-schema')).type, 'object');
  assert.equal(seen.o.env.Anthropic_Api_Key, undefined, 'an API key (any case) would be billed instead of the plan');
  assert.equal(seen.o.env.ANTHROPIC_BASE_URL, undefined);
  assert.equal(seen.o.env.CLAUDE_CODE_OAUTH_TOKEN, 'plan', 'a plan token is kept');
  assert.equal(seen.o.env.CLAUDE_CODE_ENTRYPOINT, undefined);
  assert.equal(val('--permission-mode'), 'dontAsk');
  assert.match(val('--disallowed-tools'), /Bash.*PowerShell.*Edit.*Write.*WebFetch/);
  assert.equal(seen.o.env.PATH, 'p');
  assert.match(seen.o.input, /BANK TEXT[\s\S]*USER TEXT/);
});

test('the agent prompt is the step skill behind a no-tools guard, with no tools list (that would hide the JSON answer tool)', async () => {
  const fs = await import('node:fs');
  let agentFile;
  const run = async (exe, args) => { if (args[0] !== 'auth') agentFile = JSON.parse(fs.readFileSync(args[args.indexOf('--agents') + 1], 'utf8')); return ok(); };
  await createClaudeCode({ exe: 'x', run, env: {} }).call('s', step);
  assert.match(agentFile[AGENT].prompt, /no tools[\s\S]*SKILL TEXT$/);
  assert.equal(agentFile[AGENT].tools, undefined);
});

test('a signed-out Claude Code says how to sign in, as a SetupError', async () => {
  const run = async () => ({ code: 1, stdout: JSON.stringify({ is_error: true, result: 'Not logged in · Please run /login', total_cost_usd: 0 }), stderr: '' });
  await assert.rejects(createClaudeCode({ exe: 'C:/x/claude.exe', run, env: {} }).call('s', step), (e) => e instanceof SetupError && /auth login/.test(e.message) && /C:\/x\/claude\.exe/.test(e.message));
});

test('no Claude Code found, or a missing exe, is a SetupError', async () => {
  await assert.rejects(createClaudeCode({ exe: null, run: async () => ok(), env: {} }).call('s', step), SetupError);
  const run = async () => { throw Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }); };
  await assert.rejects(createClaudeCode({ exe: 'gone.exe', run, env: {} }).call('s', step), SetupError);
});

test('the usage cap carries across calls and stops the run', async () => {
  const budgets = [];
  const run = async (exe, args) => { if (args[0] !== 'auth') budgets.push(args[args.indexOf('--max-budget-usd') + 1]); return ok({ total_cost_usd: 1.5 }); };
  const c = createClaudeCode({ exe: 'x', run, env: {}, capUsd: 2.5 });
  await c.call('a', step);
  await c.call('b', step);
  await assert.rejects(c.call('c', step), BudgetError);
  assert.deepEqual(budgets, ['2.50', '1.00']);
  const over = async () => ({ code: 1, stdout: JSON.stringify({ is_error: true, subtype: 'error_max_budget_usd', result: '', total_cost_usd: 2.5 }), stderr: '' });
  await assert.rejects(createClaudeCode({ exe: 'x', run: over, env: {} }).call('s', step), BudgetError);
});

test('an answer in text is parsed; garbage and other failures are plain errors', async () => {
  const text = async () => ({ code: 0, stdout: JSON.stringify({ is_error: false, result: '```json\n{"a":1}\n```', total_cost_usd: 0 }), stderr: '' });
  assert.deepEqual((await createClaudeCode({ exe: 'x', run: text, env: {} }).call('s', step)).value, { a: 1 });
  const junk = async () => ({ code: 1, stdout: 'crash', stderr: 'boom' });
  await assert.rejects(createClaudeCode({ exe: 'x', run: junk, env: {} }).call('s', step), /no readable answer.*boom/);
  const limit = async () => ({ code: 1, stdout: JSON.stringify({ is_error: true, result: 'Claude usage limit reached', total_cost_usd: 0 }), stderr: '' });
  await assert.rejects(createClaudeCode({ exe: 'x', run: limit, env: {} }).call('s', step), /usage limit/);
});

test('a Console sign-in is labelled as billed; a signed-out status stops before the run', async () => {
  const console_ = async (exe, args) => (args[0] === 'auth' ? { code: 0, stdout: '{"loggedIn":true,"authMethod":"console"}', stderr: '' } : ok());
  const c = createClaudeCode({ exe: 'x', run: console_, env: {} });
  assert.equal((await c.call('s', step)).usage.billing, 'console');
  assert.equal(c.billing, 'console');
  let ran = false;
  const out = async (exe, args) => { if (args[0] !== 'auth') ran = true; return args[0] === 'auth' ? { code: 1, stdout: '{"loggedIn":false}', stderr: '' } : ok(); };
  await assert.rejects(createClaudeCode({ exe: 'x', run: out, env: {} }).call('s', step), SetupError);
  assert.equal(ran, false);
});

test('CLEARLIST_AI picks the route: the plan by default, the API only when asked', () => {
  assert.equal(aiMode({}), 'plan');
  assert.equal(aiMode({ CLEARLIST_AI: 'API' }), 'api');
  assert.equal(createLlm({}, { CLEARLIST_CLAUDE_EXE: 'x' }).billing, 'plan');
  assert.equal(createLlm({ client: {} }, { CLEARLIST_AI: 'api' }).billing, undefined);
  assert.equal(findClaudeExe({ CLEARLIST_CLAUDE_EXE: 'C:/pinned/claude.exe' }), 'C:/pinned/claude.exe');
});
