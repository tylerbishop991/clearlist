// Proposes a fact bank from your own notes. One model call reads the source files and returns
// atomic facts with exact quotes; code then throws out any fact whose quote isn't in its file word
// for word, numbers what's left, and marks everything "proposed" until you confirm it.
import { skill } from './agent.js';
import { ALIASES } from './vocab.js';
import { emptyBank, quoteProblems, KINDS, shapeProblems } from './facts.js';

const str = { type: 'string' };
const nul = (t) => ({ anyOf: [t, { type: 'null' }] });
const obj = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });

export const EXTRACT_SCHEMA = obj({
  identity: obj({ name: str, headlineDefault: str }),
  roles: { type: 'array', items: obj({ id: str, employer: str, title: str, start: str, end: nul(str), location: str, kind: { type: 'string', enum: ['job', 'education'] } }) },
  facts: { type: 'array', items: obj({
    file: str, quote: str, roleId: nul(str), claim: str, kind: { type: 'string', enum: KINDS }, verbCeiling: { type: 'integer', enum: [1, 2, 3] },
    numbers: { type: 'array', items: obj({ value: { type: 'number' }, unit: str, estimate: { type: 'boolean' }, atLeast: { type: 'boolean' } }) },
    tools: { type: 'array', items: { type: 'string', enum: Object.keys(ALIASES) } },
    forbid: { type: 'array', items: str }, variants: { type: 'array', items: str },
  }) },
  conflicts: { type: 'array', items: str },
});

/**
 * @param {{ sources: Record<string,string>, llm: object, previous?: object }} p  sources = { fileName: text }
 * @returns {{ bank, dropped: {quote, problem}[], conflicts: string[], usage }}
 */
export async function proposeFacts({ sources, llm, previous = null }) {
  const files = Object.entries(sources).map(([name, text]) => `=== FILE: ${name} ===\n${text}`).join('\n\n');
  const user = `ALLOWED TOOL NAMES\n${Object.keys(ALIASES).join(', ')}\n\nSOURCE FILES\n${files}`;
  const { value, usage } = await llm.call('extract', { skill: skill('extractor'), bank: 'You are building the fact bank; there is no bank yet.', user, schema: EXTRACT_SCHEMA, effort: 'high', maxTokens: 64000 });
  const bank = emptyBank();
  bank.identity = { ...bank.identity, ...value.identity, contact: previous?.identity?.contact || [] };
  bank.roles = (value.roles || []).filter((r) => /^\d{4}-\d{2}$/.test(r.start) && (r.end == null || /^\d{4}-\d{2}$/.test(r.end)));
  const roleIds = new Set(bank.roles.map((r) => r.id));
  // Keep what you already decided: a fact with the same quote keeps its status and edits.
  const kept = new Map((previous?.facts || []).map((f) => [`${f.source?.file}\u0000${f.source?.quote}`, f]));
  let n = Math.max(0, ...(previous?.facts || []).map((f) => Number(String(f.id).slice(1)) || 0));
  const facts = [];
  const dropped = [];
  // A quote that isn't in its file word for word means the fact can't be traced: drop it and say so.
  const traceable = (f) => { const p = quoteProblems({ facts: [{ id: 'F0', source: { file: f.file, quote: f.quote } }] }, sources)[0]; if (p) dropped.push({ quote: f.quote, problem: p.problem }); return !p; };
  for (const f of value.facts || []) {
    if (!traceable(f)) continue;
    const key = `${f.file}\u0000${f.quote}`;
    if (kept.has(key)) { facts.push(kept.get(key)); kept.delete(key); continue; }
    facts.push({ id: `F${++n}`, status: 'proposed', kind: f.kind, roleId: roleIds.has(f.roleId) ? f.roleId : null, claim: f.claim, verbCeiling: f.verbCeiling,
      numbers: f.numbers || [], tools: f.tools || [], forbid: f.forbid || [], variants: f.variants || [], source: { file: f.file, quote: f.quote } });
  }
  bank.facts = facts;
  bank.frames = previous?.frames || [];
  bank.translations = previous?.translations || [];
  const problems = shapeProblems(bank);
  if (problems.length) throw new Error(`the proposed bank is not usable: ${problems.slice(0, 3).join('; ')}`);
  return { bank, dropped, conflicts: value.conflicts || [], usage };
}
