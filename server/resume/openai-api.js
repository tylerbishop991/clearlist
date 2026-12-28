// Native zero-dependency OpenAI & OpenAI-compatible HTTP adapter (/v1/chat/completions).
// Supports OpenAI, OpenRouter, Groq, DeepSeek, xAI, Ollama, llama.cpp / LM Studio / vLLM,
// and any custom OpenAI-compatible endpoint via CLEARLIST_AI_BASE_URL.

import { agentFor, agentGuard } from '../agents/index.js';
import { BudgetError, SetupError } from './claude.js';

export const OPENAI_PRESETS = Object.freeze({
  openai: {
    label: 'OpenAI API',
    baseUrl: 'https://api.openai.com/v1',
    keyEnv: 'OPENAI_API_KEY',
    heavyModel: 'gpt-4.1',
    lightModel: 'gpt-4.1-mini',
    price: { input: 2, output: 8 },
    billing: 'api',
    schemaMode: 'strict',
  },
  openrouter: {
    label: 'OpenRouter API',
    baseUrl: 'https://openrouter.ai/api/v1',
    keyEnv: 'OPENROUTER_API_KEY',
    heavyModel: 'openai/gpt-4.1',
    lightModel: 'openai/gpt-4.1-mini',
    price: { input: 2, output: 8 },
    billing: 'api',
    schemaMode: 'strict',
  },
  groq: {
    label: 'Groq API',
    baseUrl: 'https://api.groq.com/openai/v1',
    keyEnv: 'GROQ_API_KEY',
    heavyModel: 'moonshotai/kimi-k2-instruct',
    lightModel: 'llama-3.3-70b-versatile',
    price: { input: 0.6, output: 2.5 },
    billing: 'api',
    schemaMode: 'json_object',
  },
  deepseek: {
    label: 'DeepSeek API',
    baseUrl: 'https://api.deepseek.com/v1',
    keyEnv: 'DEEPSEEK_API_KEY',
    heavyModel: 'deepseek-chat',
    lightModel: 'deepseek-chat',
    price: { input: 0.27, output: 1.1 },
    billing: 'api',
    schemaMode: 'json_object',
  },
  xai: {
    label: 'xAI (Grok) API',
    baseUrl: 'https://api.x.ai/v1',
    keyEnv: 'XAI_API_KEY',
    heavyModel: 'grok-3',
    lightModel: 'grok-3-mini',
    price: { input: 3, output: 15 },
    billing: 'api',
    schemaMode: 'strict',
  },
  ollama: {
    label: 'Ollama (Local)',
    baseUrl: 'http://127.0.0.1:11434/v1',
    keyEnv: null,
    heavyModel: 'qwen2.5:14b',
    lightModel: 'qwen2.5:7b',
    price: { input: 0, output: 0 },
    billing: 'local',
    schemaMode: 'strict',
  },
  llamacpp: {
    label: 'llama.cpp / Local GGUF Server',
    baseUrl: 'http://127.0.0.1:8080/v1',
    keyEnv: null,
    heavyModel: 'local-model',
    lightModel: 'local-model',
    price: { input: 0, output: 0 },
    billing: 'local',
    schemaMode: 'strict',
  },
  custom: {
    label: 'Custom OpenAI-Compatible Endpoint',
    baseUrl: '',
    keyEnv: 'CLEARLIST_AI_API_KEY',
    heavyModel: 'default',
    lightModel: 'default',
    price: { input: 0, output: 0 },
    billing: 'api',
    schemaMode: 'strict',
  },
});

/** Recursively normalizes a JSON Schema so every object node satisfies OpenAI strict structured outputs. */
export function toOpenAiStrictSchema(node) {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(toOpenAiStrictSchema);
  const out = {};
  for (const [k, v] of Object.entries(node)) {
    if (k === 'properties' && v && typeof v === 'object' && !Array.isArray(v)) {
      const props = {};
      for (const [pk, pv] of Object.entries(v)) props[pk] = toOpenAiStrictSchema(pv);
      out.properties = props;
    } else {
      out[k] = toOpenAiStrictSchema(v);
    }
  }
  if (out.type === 'object' && out.properties && typeof out.properties === 'object') {
    out.additionalProperties = false;
    out.required = Object.keys(out.properties);
  }
  return out;
}

export const stripJsonFences = (s) => String(s || '').trim().replace(/^```(?:json)?\s*|\s*```$/gi, '').trim();

function pickModel(preset, agent, override) {
  if (override && !/^claude-/i.test(override)) return override;
  const isLight = /haiku/i.test(String(agent?.model || ''));
  return isLight ? preset.lightModel : preset.heavyModel;
}

export function createOpenAiApi({
  provider = 'openai',
  apiKey = undefined,
  baseUrl = undefined,
  model = undefined,
  capUsd = 2.5,
  fetchImpl = globalThis.fetch,
  env = process.env,
} = {}) {
  if (!(Number.isFinite(capUsd) && capUsd > 0)) throw new Error(`the spending cap must be a positive number of dollars, not ${capUsd}`);
  const preset = OPENAI_PRESETS[provider] || OPENAI_PRESETS.custom;
  const resolvedBase = String(baseUrl || env.CLEARLIST_AI_BASE_URL || preset.baseUrl || '').replace(/\/+$/, '');
  const resolvedKey = apiKey ?? (preset.keyEnv ? env[preset.keyEnv] : undefined) ?? env.CLEARLIST_AI_API_KEY ?? '';
  const modelOverride = model || env.CLEARLIST_AI_MODEL || '';
  const billing = preset.billing;
  let spent = 0;

  return {
    get billing() { return billing; },
    get spent() { return spent; },
    async call(step, { skill, bank, user, schema, maxTokens = 16000, timeoutMs = undefined, model: pin = undefined }) {
      const agent = agentFor(step);
      if (!resolvedBase) {
        throw new SetupError(`No base URL is configured for ${preset.label}. Set CLEARLIST_AI_BASE_URL (for example http://127.0.0.1:8080/v1) or choose a preset in Settings, then try again. Nothing was charged.`);
      }
      if (preset.keyEnv && provider !== 'custom' && !resolvedKey) {
        throw new SetupError(`No API key is set for ${preset.label}. Add ${preset.keyEnv} in Settings or your environment variables, then try again. Nothing was charged.`);
      }

      const inputTokens = Math.ceil((String(bank).length + String(skill).length + String(user).length) / 3) + 500;
      if (preset.price.output > 0 || preset.price.input > 0) {
        const reserve = (maxTokens * preset.price.output + inputTokens * preset.price.input) / 1e6;
        if (spent + reserve > capUsd) {
          throw new BudgetError(`stopped before "${step}": this run has used $${spent.toFixed(2)} of its $${capUsd.toFixed(2)} cap and the next step could cost up to $${reserve.toFixed(2)}`);
        }
      }

      const useModel = pickModel(preset, agent, pin || modelOverride);
      const strictSchema = toOpenAiStrictSchema(schema);
      const baseSystem = `${bank}\n\n---\n\n${agentGuard(agent)}${skill}`;
      const endpoint = `${resolvedBase}/chat/completions`;
      const headers = { 'content-type': 'application/json' };
      if (resolvedKey) headers.authorization = `Bearer ${resolvedKey}`;

      const sendRequest = async (mode) => {
        const sys = mode === 'strict'
          ? baseSystem
          : `${baseSystem}\n\nCRITICAL: Respond ONLY with a valid JSON object strictly conforming to this JSON Schema:\n${JSON.stringify(strictSchema)}`;
        const response_format = mode === 'strict'
          ? { type: 'json_schema', json_schema: { name: `clearlist_${step}`, strict: true, schema: strictSchema } }
          : { type: 'json_object' };
        const body = JSON.stringify({
          model: useModel,
          messages: [
            { role: 'system', content: sys },
            { role: 'user', content: user },
          ],
          max_tokens: Math.min(maxTokens, 32768),
          temperature: 0.1,
          response_format,
        });
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), timeoutMs || agent.timeoutMs || 10 * 60 * 1000);
        try {
          return await fetchImpl(endpoint, { method: 'POST', headers, body, signal: ctrl.signal });
        } catch (err) {
          if (billing === 'local' || /ECONNREFUSED|fetch failed/i.test(String(err?.message || err?.cause?.code || ''))) {
            throw new SetupError(`Could not connect to ${preset.label} at ${resolvedBase}. Start your local server (or pick another AI provider in Settings) and try again. Nothing was charged.`);
          }
          throw err;
        } finally {
          clearTimeout(timer);
        }
      };

      const initialMode = preset.schemaMode === 'strict' ? 'strict' : 'json_object';
      let res = await sendRequest(initialMode);
      if (!res.ok && res.status === 400 && initialMode === 'strict') {
        const errText = await res.text().catch(() => '');
        if (/response_format|json_schema|schema|unsupported/i.test(errText)) {
          res = await sendRequest('json_object');
        } else {
          throw new Error(`${preset.label} rejected "${step}" (400): ${errText.slice(0, 240)}`);
        }
      }

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        if (res.status === 401 || res.status === 403) {
          throw new SetupError(`${preset.label} refused the API key (${res.status}). Check ${preset.keyEnv || 'CLEARLIST_AI_API_KEY'}, then try again. Nothing was charged.`);
        }
        throw new Error(`${preset.label} failed on "${step}" (${res.status}): ${errText.slice(0, 240)}`);
      }

      const data = await res.json();
      const u = data?.usage || {};
      const costUsd = ((u.prompt_tokens || 0) * preset.price.input + (u.completion_tokens || 0) * preset.price.output) / 1e6;
      spent += costUsd;

      const choice = data?.choices?.[0];
      if (!choice) throw new Error(`${preset.label} returned no completion choice for "${step}"`);
      if (choice.finish_reason === 'content_filter' || choice.message?.refusal) {
        throw new Error(`${preset.label} declined the "${step}" step`);
      }
      if (choice.finish_reason === 'length') {
        throw new Error(`the "${step}" answer was cut off at ${maxTokens} tokens`);
      }

      const raw = stripJsonFences(choice.message?.content || '');
      let value;
      try { value = JSON.parse(raw); } catch { throw new Error(`the "${step}" answer from ${preset.label} was not valid JSON`); }
      return {
        value,
        usage: {
          input_tokens: u.prompt_tokens || 0,
          output_tokens: u.completion_tokens || 0,
          costUsd,
          billing,
        },
      };
    },
  };
}
