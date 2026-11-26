import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClaudeCode, findClaudeExe, LOCKDOWN_ENV } from '../../server/resume/claude-code.js';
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
  assert.equal(val('--model'), 'claude-opus-5-5', 'the writer runs on its own model');
  for (const [k, v] of Object.entries(LOCKDOWN_ENV)) assert.equal(seen.o.env[k], v, k);
  assert.equal(val('--tools'), 'Skill');
  assert.equal(val('--setting-sources'), 'project');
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

test('each task runs as its own Claude Code agent, in the agents\' folder, with that agent\'s model and tools', async () => {
  const { AGENT_HOME } = await import('../../server/agents/index.js');
  const seen = [];
  const run = async (exe, args, o) => { if (args[0] !== 'auth') seen.push({ args, cwd: o.cwd }); return ok(); };
  const c = createClaudeCode({ exe: 'x', run, env: {}, model: 'claude-opus-5-5' });
  await c.call('tailor', step);
  await c.call('draft', step);
  const val = (a, flag) => a[a.indexOf(flag) + 1];
  assert.equal(val(seen[0].args, '--agent'), 'clearlist-tailor');
  assert.equal(val(seen[0].args, '--model'), 'claude-haiku-5-5', 'the tailor runs on Haiku whatever the caller asked for');
  assert.equal(val(seen[0].args, '--tools'), '', 'the tailor has no tools');
  assert.equal(val(seen[1].args, '--agent'), 'clearlist-writer');
  assert.equal(val(seen[1].args, '--tools'), 'Skill', 'the writer may load its own skills, nothing else');
  assert.equal(val(seen[1].args, '--setting-sources'), 'project', 'only the agents\' own folder settings');
  assert.equal(seen[0].cwd, AGENT_HOME);
  assert.ok(!seen[0].args.includes('--system-prompt-file'), 'the agent file holds its instructions');
  await assert.rejects(createClaudeCode({ exe: 'x', run, env: {} }).call('chat', step), /no agent runs the step "chat"/);
});

test('a signed-out Claude Code says how to sign in, as a SetupError', async () => {
  const run = async () => ({ code: 1, stdout: JSON.stringify({ is_error: true, result: 'Not logged in · Please run /login', total_cost_usd: 0 }), stderr: '' });
  await assert.rejects(createClaudeCode({ exe: 'C:/x/claude.exe', run, env: {} }).call('tailor', step), (e) => e instanceof SetupError && /auth login/.test(e.message) && /C:\/x\/claude\.exe/.test(e.message));
});

test('no Claude Code found, or a missing exe, is a SetupError', async () => {
  await assert.rejects(createClaudeCode({ exe: null, run: async () => ok(), env: {} }).call('tailor', step), SetupError);
  const run = async () => { throw Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }); };
  await assert.rejects(createClaudeCode({ exe: 'gone.exe', run, env: {} }).call('tailor', step), SetupError);
});

test('the usage cap carries across calls and stops the run', async () => {
  const budgets = [];
  const run = async (exe, args) => { if (args[0] !== 'auth') budgets.push(args[args.indexOf('--max-budget-usd') + 1]); return ok({ total_cost_usd: 1.5 }); };
  const c = createClaudeCode({ exe: 'x', run, env: {}, capUsd: 2.5 });
  await c.call('tailor', step);
  await c.call('tailor', step);
  await assert.rejects(c.call('tailor', step), BudgetError);
  assert.deepEqual(budgets, ['2.50', '1.00']);
  const over = async () => ({ code: 1, stdout: JSON.stringify({ is_error: true, subtype: 'error_max_budget_usd', result: '', total_cost_usd: 2.5 }), stderr: '' });
  await assert.rejects(createClaudeCode({ exe: 'x', run: over, env: {} }).call('tailor', step), BudgetError);
});

test('an answer in text is parsed; garbage and other failures are plain errors', async () => {
  const text = async () => ({ code: 0, stdout: JSON.stringify({ is_error: false, result: '```json\n{"a":1}\n```', total_cost_usd: 0 }), stderr: '' });
  assert.deepEqual((await createClaudeCode({ exe: 'x', run: text, env: {} }).call('tailor', step)).value, { a: 1 });
  const junk = async () => ({ code: 1, stdout: 'crash', stderr: 'boom' });
  await assert.rejects(createClaudeCode({ exe: 'x', run: junk, env: {} }).call('tailor', step), /no readable answer.*boom/);
  const limit = async () => ({ code: 1, stdout: JSON.stringify({ is_error: true, result: 'Claude usage limit reached', total_cost_usd: 0 }), stderr: '' });
  await assert.rejects(createClaudeCode({ exe: 'x', run: limit, env: {} }).call('tailor', step), /usage limit/);
});

test('a Console sign-in is labelled as billed; a signed-out status stops before the run', async () => {
  const console_ = async (exe, args) => (args[0] === 'auth' ? { code: 0, stdout: '{"loggedIn":true,"authMethod":"console"}', stderr: '' } : ok());
  const c = createClaudeCode({ exe: 'x', run: console_, env: {} });
  assert.equal((await c.call('tailor', step)).usage.billing, 'console');
  assert.equal(c.billing, 'console');
  let ran = false;
  const out = async (exe, args) => { if (args[0] !== 'auth') ran = true; return args[0] === 'auth' ? { code: 1, stdout: '{"loggedIn":false}', stderr: '' } : ok(); };
  await assert.rejects(createClaudeCode({ exe: 'x', run: out, env: {} }).call('tailor', step), SetupError);
  assert.equal(ran, false);
});

test('CLEARLIST_AI picks the route: the plan by default, the API only when asked', () => {
  assert.equal(aiMode({}), 'plan');
  assert.equal(aiMode({ CLEARLIST_AI: 'API' }), 'api');
  assert.equal(createLlm({}, { CLEARLIST_CLAUDE_EXE: 'x' }).billing, 'plan');
  assert.equal(createLlm({ client: {} }, { CLEARLIST_AI: 'api' }).billing, undefined);
  assert.equal(findClaudeExe({ CLEARLIST_CLAUDE_EXE: 'C:/pinned/claude.exe' }), 'C:/pinned/claude.exe');
});
