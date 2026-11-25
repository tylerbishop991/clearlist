// Which way the résumé agent reaches Claude. CLEARLIST_AI=api uses a paid API key
// (ANTHROPIC_API_KEY); anything else (the default) runs the dedicated agent through Claude Code
// on this PC, on the person's Claude plan.

import { createClaude } from './claude.js';
import { createClaudeCode } from './claude-code.js';

export const aiMode = (env = process.env) => (String(env.CLEARLIST_AI || '').toLowerCase() === 'api' ? 'api' : 'plan');

/** How a page names one AI step, for confirm boxes (no quotes, safe inside a JS string). */
export const aiCallText = (env = process.env) => (aiMode(env) === 'api' ? 'a paid AI call (at most $2.50)' : 'one run of the résumé agent on your Claude plan (no API charge)');

export function createLlm(opts = {}, env = process.env) {
  return aiMode(env) === 'api' ? createClaude(opts) : createClaudeCode({ ...opts, env });
}
