// The résumé agent's only connection to Claude. Each call: a shared first block (the fact bank,
// cached), then the step's own skill, then the step's input; the answer must match a JSON schema.
// A spending cap per run stops the agent before a call that could take it over the cap.
import Anthropic from '@anthropic-ai/sdk';

export const MODEL = 'claude-opus-5-5';
// $ per million tokens for Claude Opus 5.5: input, output, cache read, cache write (5-minute TTL).
export const PRICE = { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 };

export function costOf(u = {}) {
  // A response served after a fallback lists every attempt in `iterations`; all of them are billed.
  const parts = Array.isArray(u.iterations) && u.iterations.length ? u.iterations : [u];
  return parts.reduce((sum, p) => sum + ((p.input_tokens || 0) * PRICE.input + (p.output_tokens || 0) * PRICE.output
    + (p.cache_read_input_tokens || 0) * PRICE.cacheRead + (p.cache_creation_input_tokens || 0) * PRICE.cacheWrite) / 1e6, 0);
}

export class BudgetError extends Error {}

/**
 * @param {{ apiKey?: string, client?: object, model?: string, capUsd?: number }} opts
 * `client` is injectable for tests; otherwise the SDK reads ANTHROPIC_API_KEY (or a saved `ant` login).
 */
export function createClaude({ apiKey, client, model = MODEL, capUsd = 2.5 } = {}) {
  if (!(Number.isFinite(capUsd) && capUsd > 0)) throw new Error(`the spending cap must be a positive number of dollars, not ${capUsd}`);
  const api = client || new Anthropic(apiKey ? { apiKey } : {});
  let spent = 0;
  return {
    get spent() { return spent; },
    async call(step, { skill, bank, user, schema, effort = 'high', maxTokens = 16000 }) {
      // The most a call can cost is roughly its full output allowance plus its input.
      const reserve = (maxTokens * PRICE.output + 30000 * PRICE.input) / 1e6;
      if (spent + reserve > capUsd) throw new BudgetError(`stopped before "${step}": this run has used $${spent.toFixed(2)} of its $${capUsd.toFixed(2)} cap and the next step could cost up to $${reserve.toFixed(2)}`);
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
      // After a mid-answer fallback, only the text after the last fallback block is the answer.
      const blocks = res.content || [];
      const from = blocks.map((b) => b.type).lastIndexOf('fallback') + 1;
      const text = blocks.slice(from).filter((b) => b.type === 'text').map((b) => b.text).join('');
      let value;
      try { value = JSON.parse(text); } catch { throw new Error(`the "${step}" answer was not valid JSON`); }
      return { value, usage };
    },
  };
}
