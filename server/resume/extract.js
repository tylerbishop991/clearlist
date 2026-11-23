// Proposes facts and roles from your own notes. One model call reads the source files and returns
// atomic facts with exact quotes; code drops any fact whose quote isn't in its file word for word,
// adds the rest as "proposed" to what you already have, and never touches what you decided.
import { skill } from './agent.js';
import { ALIASES } from './vocab.js';
import { KINDS, quoteProblems, roleProblem, factProblem, squash } from './facts.js';

const str = { type: 'string' };
const nul = (t) => ({ anyOf: [t, { type: 'null' }] });
const obj = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });

export const EXTRACT_SCHEMA = obj({
  roles: { type: 'array', items: obj({ id: str, employer: str, title: str, start: str, end: nul(str), location: str, kind: { type: 'string', enum: ['job', 'education'] } }) },
  facts: { type: 'array', items: obj({
    file: str, quote: str, roleId: nul(str), claim: str, kind: { type: 'string', enum: KINDS }, verbCeiling: { type: 'integer', enum: [1, 2, 3] },
    numbers: { type: 'array', items: obj({ value: { type: 'number' }, unit: str, estimate: { type: 'boolean' }, atLeast: { type: 'boolean' } }) },
    tools: { type: 'array', items: { type: 'string', enum: Object.keys(ALIASES) } },
    forbid: { type: 'array', items: str }, variants: { type: 'array', items: str },
  }) },
  headlines: { type: 'array', items: str },
  conflicts: { type: 'array', items: str },
});

/**
 * @param {{ sources: Record<string,string>, llm: object, previous: object }} p  sources = { fileName: text }
 * @returns {{ bank, added: number, dropped: {quote, problem}[], conflicts: string[], headlines: string[], usage }}
 */
export async function proposeFacts({ sources, llm, previous }) {
  const bank = structuredClone(previous);
  const files = Object.entries(sources).map(([name, text]) => `=== FILE: ${name} ===\n${text}`).join('\n\n');
  const known = bank.roles.map(({ id, employer, title, start, end, kind }) => ({ id, employer, title, start, end, kind }));
  const user = `ROLES ALREADY KNOWN (reuse these ids)\n${JSON.stringify(known)}\n\nALLOWED TOOL NAMES\n${Object.keys(ALIASES).join(', ')}\n\nSOURCE FILES\n${files}`;
  const { value, usage } = await llm.call('extract', { skill: skill('extractor'), bank: 'You are building the fact bank; there is no bank yet.', user, schema: EXTRACT_SCHEMA, effort: 'high', maxTokens: 64000 });
  const dropped = [];
  // New roles join as proposed; a role you already have is never changed by a re-run.
  for (const r of value.roles || []) {
    if (bank.roles.some((x) => x.id === r.id)) continue;
    const p = roleProblem(r);
    if (p) { dropped.push({ quote: `role ${r.employer || r.id}`, problem: p }); continue; }
    bank.roles.push({ ...r, status: 'proposed' });
  }
  const roleIds = new Set(bank.roles.map((r) => r.id));
  const have = new Set(bank.facts.map((f) => `${String(f.source?.file).toLowerCase()}\u0000${squash(f.source?.quote)}`));
  let n = Math.max(0, ...bank.facts.map((f) => Number(String(f.id).slice(1)) || 0));
  let added = 0;
  for (const f of value.facts || []) {
    const key = `${String(f.file).toLowerCase()}\u0000${squash(f.quote)}`;
    if (have.has(key)) continue; // already in the bank, decided or not: left as it is
    const fact = { id: `F${n + 1}`, status: 'proposed', kind: f.kind, roleId: roleIds.has(f.roleId) ? f.roleId : null, claim: f.claim, verbCeiling: f.verbCeiling,
      numbers: f.numbers || [], tools: f.tools || [], forbid: f.forbid || [], variants: f.variants || [], source: { file: f.file, quote: f.quote } };
    const problem = factProblem(fact, roleIds) || quoteProblems({ facts: [fact] }, sources)[0]?.problem;
    if (problem) { dropped.push({ quote: f.quote, problem }); continue; }
    n++;
    have.add(key);
    bank.facts.push(fact);
    added++;
  }
  return { bank, added, dropped, conflicts: value.conflicts || [], headlines: value.headlines || [], usage };
}
