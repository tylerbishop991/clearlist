// Universal multi-provider LLM router for Clearlist's résumé agent.
// Supports signed-in subscription CLIs (Claude Code, OpenAI Codex CLI, Google Gemini CLI),
// native cloud REST APIs (Anthropic, OpenAI, Google Gemini, OpenRouter, Groq, DeepSeek, xAI),
// local zero-cost GPU servers (Ollama, llama.cpp / LM Studio / vLLM), custom OpenAI-compatible
// endpoints, and `auto` failover across whichever provider is signed in or configured.

import { createClaude, SetupError } from './claude.js';
import { createClaudeCode, findClaudeExe } from './claude-code.js';
import { createCodexCli, findCodexLauncher } from './codex-cli.js';
import { createGeminiCli, findGeminiLauncher } from './gemini-cli.js';
import { createOpenAiApi, OPENAI_PRESETS } from './openai-api.js';
import { createGeminiApi } from './gemini-api.js';

export const PROVIDERS = Object.freeze([
  { id: 'auto', label: 'Auto-Detect (Any Signed-In Plan CLI or API Key)', kind: 'auto' },
  { id: 'codex', label: 'OpenAI Codex CLI (ChatGPT Plan)', kind: 'plan' },
  { id: 'claude-code', label: 'Claude Code CLI (Claude Plan)', kind: 'plan' },
  { id: 'gemini-cli', label: 'Google Gemini CLI (Google Plan)', kind: 'plan' },
  { id: 'openai', label: 'OpenAI API (OPENAI_API_KEY)', kind: 'api' },
  { id: 'gemini', label: 'Google Gemini API (GEMINI_API_KEY)', kind: 'api' },
  { id: 'anthropic', label: 'Anthropic Claude API (ANTHROPIC_API_KEY)', kind: 'api' },
  { id: 'openrouter', label: 'OpenRouter API (OPENROUTER_API_KEY)', kind: 'api' },
  { id: 'groq', label: 'Groq API (GROQ_API_KEY)', kind: 'api' },
  { id: 'deepseek', label: 'DeepSeek API (DEEPSEEK_API_KEY)', kind: 'api' },
  { id: 'xai', label: 'xAI Grok API (XAI_API_KEY)', kind: 'api' },
  { id: 'ollama', label: 'Ollama Local Server (127.0.0.1:11434)', kind: 'local' },
  { id: 'llamacpp', label: 'llama.cpp / Local GGUF Server (127.0.0.1:8080)', kind: 'local' },
  { id: 'custom', label: 'Custom OpenAI-Compatible URL', kind: 'api' },
]);

const PLAN_IDS = new Set(['plan', 'claude-code', 'codex', 'codex-cli', 'gemini-cli']);
const LOCAL_IDS = new Set(['ollama', 'llamacpp', 'local']);
const API_IDS = new Set(['api', 'anthropic', 'openai', 'gemini', 'google', 'openrouter', 'groq', 'deepseek', 'xai', 'custom']);

export function normalizeProviderId(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return 'plan';
  if (s === 'codex-cli') return 'codex';
  if (s === 'google') return 'gemini';
  if (s === 'local') return 'llamacpp';
  if (PLAN_IDS.has(s) || LOCAL_IDS.has(s) || API_IDS.has(s) || s === 'auto') return s;
  return 'plan';
}

/** Billing category ('plan' | 'api' | 'local') used by UI confirm dialogs; preserves legacy aiMode({}) === 'plan' and CLEARLIST_AI=API === 'api'. */
export function aiMode(env = process.env, settingsAi = null) {
  const id = normalizeProviderId(env?.CLEARLIST_AI || settingsAi?.provider || '');
  if (LOCAL_IDS.has(id)) return 'local';
  if (API_IDS.has(id)) return 'api';
  return 'plan';
}

/** Confirm-box description of one AI step (no quotes, safe inside a JS string). */
export function aiCallText(env = process.env, settingsAi = null) {
  const m = aiMode(env, settingsAi);
  if (m === 'local') return 'a local model run ($0.00)';
  if (m === 'api') return 'a paid AI call (at most $2.50)';
  return 'one run of the résumé agent on your signed-in AI plan';
}

/** Builds a failover chain that tries each configured/installed provider until one is signed in. */
function createAutoChain({ candidates, capUsd = 2.5, model, baseUrl, apiKey, env = process.env }) {
  const buildDefaultCandidates = () => {
    const list = [];
    const common = { capUsd, model, env };
    if (findClaudeExe(env)) list.push(createClaudeCode({ ...common }));
    if (findCodexLauncher(env)) list.push(createCodexCli({ ...common }));
    if (findGeminiLauncher(env)) list.push(createGeminiCli({ ...common }));
    if (env.OPENAI_API_KEY) list.push(createOpenAiApi({ ...common, provider: 'openai' }));
    if (env.GEMINI_API_KEY || env.GOOGLE_API_KEY) list.push(createGeminiApi({ ...common }));
    if (env.ANTHROPIC_API_KEY) list.push(createClaude({ capUsd, ...(model ? { model } : {}) }));
    if (env.OPENROUTER_API_KEY) list.push(createOpenAiApi({ ...common, provider: 'openrouter' }));
    if (env.GROQ_API_KEY) list.push(createOpenAiApi({ ...common, provider: 'groq' }));
    if (env.DEEPSEEK_API_KEY) list.push(createOpenAiApi({ ...common, provider: 'deepseek' }));
    if (env.XAI_API_KEY) list.push(createOpenAiApi({ ...common, provider: 'xai' }));
    if (baseUrl || env.CLEARLIST_AI_BASE_URL) {
      list.push(createOpenAiApi({ ...common, provider: 'custom', baseUrl, apiKey }));
    }
    return list;
  };

  let active = null;
  const pool = () => (Array.isArray(candidates) ? candidates : buildDefaultCandidates());

  return {
    get billing() { return active ? (active.billing || 'api') : 'plan'; },
    get spent() { return active ? active.spent : 0; },
    async call(step, payload) {
      if (active) return active.call(step, payload);
      const tries = pool();
      const setupReasons = [];
      for (const candidate of tries) {
        try {
          const out = await candidate.call(step, payload);
          active = candidate;
          return out;
        } catch (err) {
          if (err instanceof SetupError) {
            setupReasons.push(err.message);
            continue;
          }
          throw err;
        }
      }
      throw new SetupError(
        setupReasons[0] ||
          'No AI provider is signed in or configured yet. Sign in to `codex login`, `claude auth login`, or `gemini`, or add an API key / local server URL in Settings, then try again. Nothing was used.'
      );
    },
  };
}

export function createLlm(opts = {}, env = process.env) {
  const { provider: optProvider, candidates, baseUrl, apiKey, model, capUsd = 2.5, ...rest } = opts;
  const rawChoice = env?.CLEARLIST_AI || optProvider || '';
  const id = normalizeProviderId(rawChoice);

  if (id === 'api' || id === 'anthropic') {
    return createClaude({ capUsd, ...(apiKey ? { apiKey } : {}), ...(model ? { model } : {}), ...rest });
  }
  if (id === 'claude-code') {
    return createClaudeCode({ capUsd, ...(model ? { model } : {}), env, ...rest });
  }
  if (id === 'plan') {
    // Preserve exact pinned-exe behavior for unit tests (`CLEARLIST_CLAUDE_EXE`), while auto-falling over
    // across signed-in CLIs / configured APIs in normal unpinned operation so a logged-out CLI never dead-ends.
    if (env?.CLEARLIST_CLAUDE_EXE || rest.exe !== undefined || rest.run !== undefined) {
      return createClaudeCode({ capUsd, ...(model ? { model } : {}), env, ...rest });
    }
    return createAutoChain({ candidates, capUsd, model, baseUrl, apiKey, env });
  }
  if (id === 'auto') {
    return createAutoChain({ candidates, capUsd, model, baseUrl, apiKey, env });
  }
  if (id === 'codex') {
    return createCodexCli({ ...(model ? { model } : {}), env, ...rest });
  }
  if (id === 'gemini-cli') {
    return createGeminiCli({ ...(model ? { model } : {}), env, ...rest });
  }
  if (id === 'gemini') {
    return createGeminiApi({ capUsd, apiKey, baseUrl, model, env, ...rest });
  }
  if (Object.hasOwn(OPENAI_PRESETS, id)) {
    return createOpenAiApi({ provider: id, capUsd, apiKey, baseUrl, model, env, ...rest });
  }
  return createAutoChain({ candidates, capUsd, model, baseUrl, apiKey, env });
}
