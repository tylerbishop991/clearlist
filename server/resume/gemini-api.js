// Native zero-dependency Google Gemini REST adapter (v1beta/models/{model}:generateContent).
// Uses x-goog-api-key header (never query-string secrets) and structured responseJsonSchema.

import { agentFor, agentGuard } from '../agents/index.js';
import { BudgetError, SetupError } from './claude.js';
import { stripJsonFences } from './openai-api.js';

export const GEMINI_HEAVY_MODEL = 'gemini-2.5-pro';
export const GEMINI_LIGHT_MODEL = 'gemini-2.5-flash';
// Conservative $ per million tokens (Gemini 2.5 Pro ceiling) for safe capUsd enforcement.
export const GEMINI_PRICE = { input: 1.25, output: 10 };

/** Cleans a JSON Schema for Gemini's responseJsonSchema while preserving anyOf nullables and enums. */
export function toGeminiSchema(node) {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(toGeminiSchema);
  const out = {};
  for (const [k, v] of Object.entries(node)) {
    if (k === '$schema') continue;
    out[k] = toGeminiSchema(v);
  }
  return out;
}

function pickGeminiModel(agent, override) {
  if (override && !/^claude-/i.test(override)) return override;
  return /haiku/i.test(String(agent?.model || '')) ? GEMINI_LIGHT_MODEL : GEMINI_HEAVY_MODEL;
}

export function createGeminiApi({
  apiKey = undefined,
  baseUrl = undefined,
  model = undefined,
  capUsd = 2.5,
  fetchImpl = globalThis.fetch,
  env = process.env,
} = {}) {
  if (!(Number.isFinite(capUsd) && capUsd > 0)) throw new Error(`the spending cap must be a positive number of dollars, not ${capUsd}`);
  const resolvedKey = apiKey ?? env.GEMINI_API_KEY ?? env.GOOGLE_API_KEY ?? env.CLEARLIST_AI_API_KEY ?? '';
  const rootUrl = String(baseUrl || env.CLEARLIST_GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
  const modelOverride = model || env.CLEARLIST_AI_MODEL || '';
  let spent = 0;

  return {
    get billing() { return 'api'; },
    get spent() { return spent; },
    async call(step, { skill, bank, user, schema, maxTokens = 16000, timeoutMs = undefined, model: pin = undefined }) {
      const agent = agentFor(step);
      if (!resolvedKey) {
        throw new SetupError('No Gemini API key is set for Clearlist. Add GEMINI_API_KEY (or GOOGLE_API_KEY) in Settings or your environment variables, then try again. Nothing was charged.');
      }

      const inputTokens = Math.ceil((String(bank).length + String(skill).length + String(user).length) / 3) + 500;
      const reserve = (Math.min(maxTokens, 32768) * GEMINI_PRICE.output + inputTokens * GEMINI_PRICE.input) / 1e6;
      if (spent + reserve > capUsd) {
        throw new BudgetError(`stopped before "${step}": this run has used $${spent.toFixed(2)} of its $${capUsd.toFixed(2)} cap and the next step could cost up to $${reserve.toFixed(2)}`);
      }

      const useModel = pickGeminiModel(agent, pin || modelOverride);
      const url = `${rootUrl}/models/${encodeURIComponent(useModel)}:generateContent`;
      const payload = {
        systemInstruction: {
          parts: [{ text: `${bank}\n\n---\n\n${agentGuard(agent)}${skill}` }],
        },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: {
          temperature: 0.1,
          maxOutputTokens: Math.min(maxTokens, 65536),
          responseMimeType: 'application/json',
          responseJsonSchema: toGeminiSchema(schema),
        },
      };

      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs || agent.timeoutMs || 10 * 60 * 1000);
      let res;
      try {
        res = await fetchImpl(url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-goog-api-key': resolvedKey,
          },
          body: JSON.stringify(payload),
          signal: ctrl.signal,
        });
      } finally {
        clearTimeout(timer);
      }

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        if (res.status === 401 || res.status === 403 || (res.status === 400 && /API_KEY_INVALID|API key not valid/i.test(errText))) {
          throw new SetupError(`Google Gemini refused the API key (${res.status}). Check GEMINI_API_KEY, then try again. Nothing was charged.`);
        }
        throw new Error(`Gemini API failed on "${step}" (${res.status}): ${errText.slice(0, 240)}`);
      }

      const data = await res.json();
      const u = data?.usageMetadata || {};
      const costUsd = ((u.promptTokenCount || 0) * GEMINI_PRICE.input + (u.candidatesTokenCount || 0) * GEMINI_PRICE.output) / 1e6;
      spent += costUsd;

      const cand = data?.candidates?.[0];
      if (!cand) throw new Error(`Gemini API returned no candidate for "${step}"`);
      if (cand.finishReason === 'SAFETY' || cand.finishReason === 'PROHIBITED_CONTENT' || cand.finishReason === 'BLOCKLIST') {
        throw new Error(`Gemini declined the "${step}" step (${cand.finishReason})`);
      }
      if (cand.finishReason === 'MAX_TOKENS') {
        throw new Error(`the "${step}" answer was cut off at ${maxTokens} tokens`);
      }

      const text = stripJsonFences((cand.content?.parts || []).map((p) => p.text || '').join(''));
      let value;
      try { value = JSON.parse(text); } catch { throw new Error(`the "${step}" answer from Gemini API was not valid JSON`); }
      return {
        value,
        usage: {
          input_tokens: u.promptTokenCount || 0,
          output_tokens: u.candidatesTokenCount || 0,
          costUsd,
          billing: 'api',
        },
      };
    },
  };
}
