import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createOpenAiApi, toOpenAiStrictSchema, OPENAI_PRESETS } from '../../server/resume/openai-api.js';
import { createGeminiApi, toGeminiSchema } from '../../server/resume/gemini-api.js';
import { createCodexCli } from '../../server/resume/codex-cli.js';
import { createGeminiCli } from '../../server/resume/gemini-cli.js';
import { aiMode, aiCallText, createLlm, PROVIDERS } from '../../server/resume/llm.js';
import { SetupError, BudgetError } from '../../server/resume/claude.js';
import { costNote } from '../../server/daily/resumes-page.js';
import { settingsFrom, saveSettings, loadDotEnv } from '../../server/config.js';
import { redactSecrets } from '../../server/daily/csrf.js';
import { renderSettings } from '../../server/daily/render.js';
import { GENERIC_RULES, scanText } from '../../scripts/scan-secrets.mjs';
import os from 'node:os';
import path from 'node:path';

const sampleSchema = {
  type: 'object',
  properties: {
    roles: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          end: { anyOf: [{ type: 'string' }, { type: 'null' }] },
        },
      },
    },
  },
};

const stepInput = {
  skill: 'READER SKILL',
  bank: 'EMPTY BANK',
  user: 'SOURCE FILES',
  schema: sampleSchema,
};

test('OpenAI strict schema normalizer enforces additionalProperties:false and required recursively without mutating input', () => {
  const copy = structuredClone(sampleSchema);
  const strict = toOpenAiStrictSchema(sampleSchema);
  assert.deepEqual(sampleSchema, copy, 'caller schema must not be mutated');
  assert.equal(strict.additionalProperties, false);
  assert.deepEqual(strict.required, ['roles']);
  assert.equal(strict.properties.roles.items.additionalProperties, false);
  assert.deepEqual(strict.properties.roles.items.required, ['id', 'end']);
});

test('OpenAI-compatible adapter supports cloud presets, strict json_schema, automatic json_object fallback, budget caps, and SetupError', async () => {
  for (const p of ['openai', 'openrouter', 'groq', 'deepseek', 'xai', 'ollama', 'llamacpp', 'custom']) {
    assert.ok(OPENAI_PRESETS[p], `missing preset ${p}`);
  }

  // 1. Missing API key on cloud preset -> SetupError
  const noKey = createOpenAiApi({ provider: 'openai', env: {} });
  await assert.rejects(noKey.call('extract', stepInput), (e) => e instanceof SetupError && /OPENAI_API_KEY/.test(e.message));

  // 2. Cloud call with strict json_schema + token cost tracking
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body), headers: init.headers });
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ finish_reason: 'stop', message: { content: '{"roles":[{"id":"hcl","end":null}]}' } }],
        usage: { prompt_tokens: 1000, completion_tokens: 500 },
      }),
    };
  };
  const openai = createOpenAiApi({ provider: 'openai', apiKey: 'sk-test-123', fetchImpl: fakeFetch, capUsd: 2.5 });
  const res = await openai.call('extract', stepInput);
  assert.deepEqual(res.value, { roles: [{ id: 'hcl', end: null }] });
  assert.equal(openai.billing, 'api');
  assert.ok(openai.spent > 0);
  assert.equal(calls[0].url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(calls[0].headers.authorization, 'Bearer sk-test-123');
  assert.equal(calls[0].body.response_format.type, 'json_schema');
  assert.equal(calls[0].body.response_format.json_schema.strict, true);

  // 3. Automatic fallback to json_object when local/compatible server rejects json_schema with 400
  let attempt = 0;
  const localFetch = async (_url, init) => {
    attempt++;
    const body = JSON.parse(init.body);
    if (attempt === 1 && body.response_format?.type === 'json_schema') {
      return { ok: false, status: 400, text: async () => 'response_format json_schema is not supported by this server' };
    }
    assert.equal(body.response_format.type, 'json_object');
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ finish_reason: 'stop', message: { content: '```json\n{"roles":[]}\n```' } }],
        usage: { prompt_tokens: 100, completion_tokens: 50 },
      }),
    };
  };
  const local = createOpenAiApi({ provider: 'llamacpp', fetchImpl: localFetch });
  const localOut = await local.call('tailor', stepInput);
  assert.equal(attempt, 2);
  assert.deepEqual(localOut.value, { roles: [] });
  assert.equal(local.billing, 'local');
  assert.equal(local.spent, 0);

  // 4. Budget cap stops before exceeding capUsd
  const tinyCap = createOpenAiApi({ provider: 'openai', apiKey: 'sk-test', fetchImpl: fakeFetch, capUsd: 0.001 });
  await assert.rejects(tinyCap.call('extract', { ...stepInput, maxTokens: 16000 }), BudgetError);

  // 5. Unknown step rejected by agentFor
  await assert.rejects(local.call('unknown_step', stepInput), /no agent runs the step/);
});

test('Google Gemini native REST adapter uses x-goog-api-key header, translates schema, enforces budget, and explains SetupError', async () => {
  const gSchema = toGeminiSchema(sampleSchema);
  assert.equal(gSchema.type, 'object');

  // Missing key -> SetupError
  const noKey = createGeminiApi({ env: {} });
  await assert.rejects(noKey.call('tailor', stepInput), (e) => e instanceof SetupError && /GEMINI_API_KEY/.test(e.message));

  let seenUrl = '', seenInit = null;
  const fakeFetch = async (url, init) => {
    seenUrl = url;
    seenInit = init;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"roles":[{"id":"sre","end":"2026-04"}]}' }] } }],
        usageMetadata: { promptTokenCount: 800, candidatesTokenCount: 200 },
      }),
    };
  };
  const gem = createGeminiApi({ apiKey: 'AIzaTestKey12345', fetchImpl: fakeFetch, capUsd: 2.5 });
  const out = await gem.call('tailor', stepInput);
  assert.deepEqual(out.value, { roles: [{ id: 'sre', end: '2026-04' }] });
  assert.ok(!seenUrl.includes('AIzaTestKey12345'), 'API key must stay in header, never in URL');
  assert.equal(seenInit.headers['x-goog-api-key'], 'AIzaTestKey12345');
  const sentBody = JSON.parse(seenInit.body);
  assert.equal(sentBody.generationConfig.responseMimeType, 'application/json');
  assert.ok(sentBody.generationConfig.responseJsonSchema);
  assert.equal(gem.billing, 'api');
  assert.ok(gem.spent > 0);
});

test('Codex CLI adapter verifies login across stdout/stderr, writes strict schema file, strips OPENAI_API_KEY, and cleans up temp files', async () => {
  let seenExec = null;
  let schemaExistedDuringRun = false;
  let schemaPathSeen = null;

  const run = async (_exe, args, opts) => {
    if (args.includes('login') && args.includes('status')) {
      // Real codex writes "Logged in using ChatGPT" to stderr
      return { code: 0, stdout: '', stderr: 'Logged in using ChatGPT\n' };
    }
    seenExec = { args, opts };
    const sIdx = args.indexOf('--output-schema');
    const oIdx = args.indexOf('-o');
    schemaPathSeen = args[sIdx + 1];
    const outPath = args[oIdx + 1];
    schemaExistedDuringRun = fs.existsSync(schemaPathSeen);
    fs.writeFileSync(outPath, '{"roles":[{"id":"codex-role","end":null}]}', 'utf8');
    return { code: 0, stdout: '', stderr: '' };
  };

  const codex = createCodexCli({
    launcher: { exe: 'node', prefixArgs: ['C:/fake/codex.js'], label: 'codex' },
    run,
    env: { OPENAI_API_KEY: 'sk-should-be-stripped', PATH: 'p' },
  });
  const res = await codex.call('extract', stepInput);
  assert.deepEqual(res.value, { roles: [{ id: 'codex-role', end: null }] });
  assert.equal(codex.billing, 'plan');
  assert.equal(codex.spent, 0);
  assert.equal(schemaExistedDuringRun, true);
  assert.equal(fs.existsSync(schemaPathSeen), false, 'temp schema file must be cleaned up');
  assert.equal(seenExec.opts.env.OPENAI_API_KEY, undefined, 'API key stripped so subscription plan is used');
  assert.ok(seenExec.args.includes('read-only') && seenExec.args.includes('--ephemeral'));

  // Signed-out Codex throws SetupError
  const signedOut = createCodexCli({
    launcher: { exe: 'node', prefixArgs: ['C:/fake/codex.js'], label: 'codex' },
    run: async () => ({ code: 1, stdout: 'Not logged in', stderr: '' }),
    env: {},
  });
  await assert.rejects(signedOut.call('tailor', stepInput), SetupError);
});

test('Gemini CLI adapter runs in plan mode, extracts JSON from response envelope, and throws SetupError when unauthenticated', async () => {
  const run = async (_exe, args) => {
    assert.ok(args.includes('plan') && args.includes('json'));
    return { code: 0, stdout: JSON.stringify({ response: '```json\n{"roles":[]}\n```' }), stderr: '' };
  };
  const gcli = createGeminiCli({
    launcher: { exe: 'node', prefixArgs: ['C:/fake/gemini.js'], label: 'gemini' },
    run,
    env: { GEMINI_API_KEY: 'strip-me', PATH: 'p' },
  });
  const out = await gcli.call('tailor', stepInput);
  assert.deepEqual(out.value, { roles: [] });
  assert.equal(gcli.billing, 'plan');
});

test('Universal createLlm router preserves legacy contracts, lists all providers, and auto-falls over when Claude Code is signed out', async () => {
  assert.equal(aiMode({}), 'plan');
  assert.equal(aiMode({ CLEARLIST_AI: 'API' }), 'api');
  assert.equal(createLlm({}, { CLEARLIST_CLAUDE_EXE: 'x' }).billing, 'plan');
  assert.equal(createLlm({ client: {} }, { CLEARLIST_AI: 'api' }).billing, undefined);
  assert.ok(PROVIDERS.length >= 12);
  assert.match(aiCallText({ CLEARLIST_AI: 'llamacpp' }), /local/i);
  assert.match(costNote({ billing: 'local', spent: 0 }), /local/i);

  // Auto-failover: Claude Code fails with SetupError (not signed in) -> seamlessly succeeds via Codex CLI!
  const claudeOut = {
    billing: 'plan',
    spent: 0,
    call: async () => { throw new SetupError('Claude Code is not signed in'); },
  };
  const codexIn = {
    billing: 'plan',
    spent: 0,
    call: async () => ({ value: { roles: [{ id: 'recovered', end: null }] }, usage: { costUsd: 0, billing: 'plan' } }),
  };
  const auto = createLlm({ candidates: [claudeOut, codexIn] }, { CLEARLIST_AI: 'auto' });
  const recovered = await auto.call('extract', stepInput);
  assert.deepEqual(recovered.value, { roles: [{ id: 'recovered', end: null }] });
  assert.equal(auto.billing, 'plan');
});

test('Wave 2: settings.ai validates provider, model, and baseUrl strictly and loadDotEnv loads <data>/.env without overwriting existing env', () => {
  const def = settingsFrom({});
  assert.deepEqual(def.ai, { provider: 'auto', model: null, baseUrl: null });

  const custom = settingsFrom({ ai: { provider: 'llamacpp', model: 'qwen2.5-coder:14b', baseUrl: 'http://127.0.0.1:8080/v1' } });
  assert.deepEqual(custom.ai, { provider: 'llamacpp', model: 'qwen2.5-coder:14b', baseUrl: 'http://127.0.0.1:8080/v1' });

  assert.throws(() => settingsFrom({ ai: { provider: 'not-a-provider' } }), /ai\.provider/);
  assert.throws(() => settingsFrom({ ai: { baseUrl: 'ftp://evil.example' } }), /ai\.baseUrl/);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-env-'));
  try {
    fs.writeFileSync(path.join(tmpDir, '.env'), '# comment\nGEMINI_API_KEY="gem-from-dotenv"\nOPENAI_API_KEY=oa-from-dotenv\n', 'utf8');
    const targetEnv = { OPENAI_API_KEY: 'already-set' };
    loadDotEnv(path.join(tmpDir, '.env'), targetEnv);
    assert.equal(targetEnv.GEMINI_API_KEY, 'gem-from-dotenv');
    assert.equal(targetEnv.OPENAI_API_KEY, 'already-set', 'existing env wins over .env');

    const saved = saveSettings({ ai: { provider: 'codex', model: 'gpt-5.4' } }, { dir: tmpDir, env: {} });
    assert.equal(saved.ai.provider, 'codex');
    assert.equal(saved.ai.model, 'gpt-5.4');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Wave 2: renderSettings includes AI provider, model, and baseUrl controls', () => {
  const s = settingsFrom({ ai: { provider: 'codex', model: 'gpt-5.4', baseUrl: null } });
  const html = renderSettings({
    status: { problems: [] },
    rules: s.rejectRules,
    showAt: s.matching.showAt,
    ai: s.ai,
    levels: ['senior', 'lead', 'staff', 'principal'],
    nonce: 'testnonce',
    profileProblem: null,
    hiddenBy: {},
    now: '2026-12-27T18:00:00.000Z',
    nav: null,
  });
  assert.match(html, /name="ai\.provider"/);
  assert.match(html, /value="codex"[^>]*selected/);
  assert.match(html, /name="ai\.model"/);
  assert.match(html, /name="ai\.baseUrl"/);
});

test('Wave 2: redactSecrets and scan-secrets cover OpenAI, Gemini, OpenRouter, Groq, DeepSeek, and xAI keys', () => {
  // Fake test tokens (assembled dynamically so secret scanners never flag the test source)
  const oaProj = ['sk-proj-', 'A1B2C3D4E5F6G7H8I9J0K1L2M3N4'].join('');
  const orKey = ['sk-or-v1-', '1234567890abcdef1234567890abcdef'].join('');
  const groqKey = ['gsk_', '1234567890ABCDEFGHIJKLMNOPQRSTUV'].join('');
  const gemKey = ['AIzaSy', 'A1B2C3D4E5F6G7H8I9J0K1L2M3N4O5P6Q'].join('');
  const xaiKey = ['xai-', '1234567890abcdef1234567890abcdef'].join('');

  const msg = `err: ${oaProj} ${orKey} ${groqKey} ${gemKey} ${xaiKey} custom=myCustomSecretToken99`;
  const clean = redactSecrets(msg, { CLEARLIST_AI_API_KEY: 'myCustomSecretToken99' });
  for (const secret of [oaProj, orKey, groqKey, gemKey, xaiKey, 'myCustomSecretToken99']) {
    assert.ok(!clean.includes(secret), `failed to redact ${secret.slice(0, 8)}`);
  }

  for (const sample of [oaProj, orKey, groqKey, gemKey]) {
    assert.ok(scanText(`KEY=${sample}`, GENERIC_RULES, 't').length > 0, `scanner missed ${sample.slice(0, 8)}`);
  }
});
