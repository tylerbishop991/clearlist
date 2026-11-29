// Proposes facts and roles from your own notes. One model call reads the source files and returns
// atomic facts with exact quotes; code drops any fact whose quote isn't in its file word for word,
// adds the rest as "proposed" to what you already have, and never touches what you decided.
import { AGENTS } from '../agents/index.js';
import { vocabFor } from './vocab.js';
import { KINDS, quoteProblems, roleProblem, factProblem, squash, metadataProblems } from './facts.js';

const str = { type: 'string' };
const nul = (t) => ({ anyOf: [t, { type: 'null' }] });
const obj = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });

export const extractSchema = (toolNames) => obj({
  roles: { type: 'array', items: obj({ id: str, employer: str, title: str, start: str, end: nul(str), location: str, kind: { type: 'string', enum: ['job', 'education'] } }) },
  facts: { type: 'array', items: obj({
    file: str, quote: str, roleId: nul(str), claim: str, kind: { type: 'string', enum: KINDS }, verbCeiling: { type: 'integer', enum: [1, 2, 3] },
    numbers: { type: 'array', items: obj({ value: { type: 'number' }, unit: str, estimate: { type: 'boolean' }, atLeast: { type: 'boolean' } }) },
    tools: { type: 'array', items: { type: 'string', enum: toolNames } },
    forbid: { type: 'array', items: str }, variants: { type: 'array', items: str },
  }) },
  headlines: { type: 'array', items: str },
  conflicts: { type: 'array', items: str },
  unknownTools: { type: 'array', items: str },
});

/**
 * @param {{ sources: Record<string,string>, llm: object, previous: object }} p  sources = { fileName: text }
 * @returns {{ bank, added: number, dropped: {quote, problem}[], conflicts: string[], headlines: string[], usage }}
 */
export async function proposeFacts({ sources, llm, previous, context = '', maxTokens = 64000 }) {
  const bank = structuredClone(previous);
  const vocab = vocabFor(bank);
  const toolNames = Object.keys(vocab.aliases);
  const files = Object.entries(sources).map(([name, text]) => `=== FILE: ${name} ===\n${text}`).join('\n\n');
  const known = bank.roles.map(({ id, employer, title, start, end, kind }) => ({ id, employer, title, start, end, kind }));
  // Context (such as the question each answer replies to) sits outside SOURCE FILES: quotes are checked
  // against the files only, so a fact can never quote the question's words as the person's.
  const ctx = context ? `CONTEXT (not the person's words; never quote it)\n${context}\n\n` : '';
  const user = `ROLES ALREADY KNOWN (reuse these ids)\n${JSON.stringify(known)}\n\nALLOWED TOOL NAMES\n${toolNames.join(', ')}\n\n${ctx}SOURCE FILES\n${files}`;
  const { value, usage } = await llm.call('extract', { skill: AGENTS.reader.prompt(), bank: 'You are building the fact bank; there is no bank yet.', user, schema: extractSchema(toolNames), effort: 'high', maxTokens });
  const dropped = [];
  // New roles join as proposed; a role you already have is never changed by a re-run. A new role
  // that reuses an existing id for a different employer gets its own id, and its facts follow it.
  const remap = new Map(), droppedRoles = new Set();
  // An id the model gave to two different jobs can't say which job a fact belongs to.
  const seen = new Map();
  for (const r of value.roles || []) seen.set(r.id, (seen.get(r.id) || 0) + 1);
  const ambiguous = new Set([...seen].filter(([, n]) => n > 1).map(([id]) => id));
  const sameRole = (a, b) => squash(a.employer) === squash(b.employer) && squash(a.title) === squash(b.title);
  for (const r of value.roles || []) {
    const existing = bank.roles.find((x) => x.id === r.id);
    if (existing && sameRole(existing, r)) continue;
    const p = roleProblem({ ...r, start: r.start || null, end: r.end || null });
    if (p) { dropped.push({ quote: `role ${r.employer || r.id}`, problem: p }); droppedRoles.add(r.id); continue; }
    const twin = bank.roles.find((x) => sameRole(x, r));
    if (twin) { remap.set(r.id, twin.id); continue; }
    let id = r.id;
    for (let i = 2; bank.roles.some((x) => x.id === id); i++) id = `${r.id}-${i}`;
    if (id !== r.id) remap.set(r.id, id);
    bank.roles.push({ ...r, id, start: r.start || null, end: r.end || null, status: 'proposed' });
  }
  const roleIds = new Set(bank.roles.map((r) => r.id));
  const keyOf = (file, quote) => `${String(file).toLowerCase()}\u0000${squash(quote)}`;
  const have = new Set(bank.facts.map((f) => keyOf(f.source?.file, f.source?.quote)));
  // A shorter or longer span of a quote already in the bank is the same fact (you may have rejected it).
  const overlaps = (file, quote) => { const q = squash(quote); return bank.facts.some((f) => String(f.source?.file).toLowerCase() === String(file).toLowerCase() && (squash(f.source?.quote).includes(q) || q.includes(squash(f.source?.quote)))); };
  let n = Math.max(0, ...bank.facts.map((f) => Number(String(f.id).slice(1)) || 0));
  let added = 0;
  for (const f of value.facts || []) {
    const key = keyOf(f.file, f.quote);
    if (have.has(key) || overlaps(f.file, f.quote)) continue; // already in the bank, decided or not: left as it is
    if (ambiguous.has(f.roleId)) { dropped.push({ quote: f.quote, problem: `role id ${f.roleId} was given to two jobs` }); continue; }
    if (f.roleId != null && droppedRoles.has(f.roleId)) { dropped.push({ quote: f.quote, problem: `its role ${f.roleId} was not added` }); continue; }
    let roleId = remap.get(f.roleId) ?? f.roleId;
    // Work under a role that doesn't exist is dropped; an exclusion or general skill needs no role.
    if (roleId != null && !roleIds.has(roleId)) {
      if (['exclusion', 'skill'].includes(f.kind)) roleId = null;
      else { dropped.push({ quote: f.quote, problem: `no role ${roleId}` }); continue; }
    }
    const fact = { id: `F${n + 1}`, status: 'proposed', kind: f.kind, roleId, claim: f.claim, verbCeiling: f.verbCeiling,
      numbers: f.numbers || [], tools: f.tools || [], forbid: f.forbid || [], variants: f.variants || [], source: { file: f.file, quote: f.quote } };
    // A tool the quote doesn't name is taken off the fact (the fact itself stays); a number the quote
    // doesn't have still drops the fact, since its claim would rest on it.
    const untold = (fact.tools || []).filter((t) => metadataProblems({ ...fact, numbers: [], tools: [t] }, vocab).problems.length);
    if (untold.length) { fact.tools = fact.tools.filter((t) => !untold.includes(t)); dropped.push({ quote: f.quote, problem: `kept the fact, took off ${untold.join(', ')} (not named in its quote)` }); }
    const meta = metadataProblems(fact, vocab);
    const problem = factProblem(fact, roleIds, vocab) || quoteProblems({ facts: [fact] }, sources)[0]?.problem || meta.problems[0];
    if (problem) { dropped.push({ quote: f.quote, problem }); continue; }
    fact.verbCeiling = meta.ceiling; // never stronger than the quote's own verbs
    n++;
    have.add(key);
    bank.facts.push(fact);
    added++;
  }
  // Tools the notes name that the vocabulary doesn't know yet: the person adds them ("tool" command), never the model.
  const unknownTools = [...new Set((value.unknownTools || []).filter((t) => typeof t === 'string' && t.trim() && !toolNames.includes(t)))];
  return { bank, added, dropped, conflicts: value.conflicts || [], headlines: value.headlines || [], unknownTools, usage };
}
