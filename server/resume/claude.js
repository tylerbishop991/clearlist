// The résumé agent's only connection to Claude. Each call: the fact bank first (cached, shared by
// every step), then the step's own skill, then the step's input; the answer must match a JSON schema.
// A spending cap per run stops the agent before a call that could go over it.
import Anthropic from '@anthropic-ai/sdk';

export const MODEL = 'claude-opus-5-5';
// $ per million tokens for Claude Opus 5.5: input, output, cache read, cache write (5-minute TTL).
export const PRICE = { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 };

export function costOf(u = {}) {
  return ((u.input_tokens || 0) * PRICE.input + (u.output_tokens || 0) * PRICE.output
    + (u.cache_read_input_tokens || 0) * PRICE.cacheRead + (u.cache_creation_input_tokens || 0) * PRICE.cacheWrite) / 1e6;
}

export class BudgetError extends Error {}

/**
 * @param {{ apiKey?: string, client?: object, model?: string, capUsd?: number, perCallReserveUsd?: number }} opts
 * `client` is injectable for tests; otherwise the SDK reads ANTHROPIC_API_KEY (or a saved `ant` login).
 */
export function createClaude({ apiKey, client, model = MODEL, capUsd = 2.5, perCallReserveUsd = 0.4 } = {}) {
  const api = client || new Anthropic(apiKey ? { apiKey } : {});
  let spent = 0;
  return {
    get spent() { return spent; },
    async call(step, { skill, bank, user, schema, effort = 'high', maxTokens = 16000 }) {
      if (spent + perCallReserveUsd > capUsd) throw new BudgetError(`stopped before "${step}": this résumé has used $${spent.toFixed(2)} of its $${capUsd.toFixed(2)} cap`);
      // Long answers (the fact extraction) stream, so the request can't time out.
      const send = (body) => (maxTokens > 16000 ? api.beta.messages.stream(body).finalMessage() : api.beta.messages.create(body));
      const res = await send({
        model,
        max_tokens: maxTokens,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system: [
          { type: 'text', text: bank, cache_control: { type: 'ephemeral' } },
          { type: 'text', text: skill },
        ],
        messages: [{ role: 'user', content: user }],
        output_config: { effort, format: { type: 'json_schema', schema } },
      });
      const usage = { ...res.usage, costUsd: costOf(res.usage) };
      spent += usage.costUsd;
      if (res.stop_reason === 'refusal') throw new Error(`Claude declined the "${step}" step${res.stop_details?.category ? ` (${res.stop_details.category})` : ''}`);
      if (res.stop_reason === 'max_tokens') throw new Error(`the "${step}" answer was cut off at ${maxTokens} tokens`);
      const text = (res.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
      let value;
      try { value = JSON.parse(text); } catch { throw new Error(`the "${step}" answer was not valid JSON`); }
      return { value, usage };
    },
  };
}
