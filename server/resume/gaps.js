// Fill the gaps (onboarding plan, step 3): across all your versions, the skills real postings for
// their titles require that none of your confirmed facts shows, ranked by how many postings ask and
// how many versions it would help. Code only: no AI decides what to ask. Questions you answered
// "not really" are never asked again, and cost you nothing in matching (they are not exclusions).
import { usable, excludedTools } from './facts.js';
import { vocabFor } from './vocab.js';

export const MAX_QUESTIONS = 8;

/** One key per requirement however a posting ordered it: "MySQL or Oracle SQL" = "Oracle SQL or MySQL". */
export const gapKey = (term) => String(term || '').toLowerCase().split(/\s+or\s+/).map((s) => s.trim()).filter(Boolean).sort().join(' or ');
const partsOf = (term) => String(term || '').split(/\s+or\s+/i).map((s) => s.trim().toLowerCase()).filter(Boolean);

/** What the bank backs now (tools on confirmed facts and the broader names they stand for) and what it rules out. */
export function bankTools(bank) {
  const vocab = vocabFor(bank);
  const have = new Set();
  for (const f of usable(bank).values()) {
    if (f.kind === 'exclusion') continue;
    for (const t of f.tools || []) for (const n of [t, ...(vocab.broader?.[t] || [])]) have.add(String(n).toLowerCase());
  }
  const excluded = new Set();
  for (const t of excludedTools(bank)) for (const n of [t, ...(vocab.broader?.[t] || [])]) excluded.add(String(n).toLowerCase());
  return { have, excluded };
}

/**
 * @param {{ tracks: Record<string, { gaps: { term: string, postings: number }[] }> }|null} grade gradeVersions output
 * @param {{ id: string, name: string }[]} versions
 * @param {{ dismissed?: string[], have?: Set<string>, excluded?: Set<string> }} [opts] have/excluded from bankTools(bank):
 *   a question you already answered (the grade can lag a moment) or can't answer (an exclusion) is never shown
 * @returns {{ term: string, key: string, postings: number, versions: { id: string, name: string }[] }[]} at most MAX_QUESTIONS
 */
export function gapQuestions(grade, versions, { dismissed = [], have = new Set(), excluded = new Set() } = {}) {
  const gone = new Set(dismissed.map(gapKey));
  const byKey = new Map();
  for (const v of versions || []) {
    for (const g of grade?.tracks?.[v.id]?.gaps || []) {
      const term = String(g.term || '').trim();
      const key = gapKey(term);
      if (!key || gone.has(key)) continue;
      const parts = partsOf(term);
      if (parts.some((p) => have.has(p)) || parts.every((p) => excluded.has(p))) continue;
      const row = byKey.get(key) || { term, key, postings: 0, versions: [] };
      row.postings += Number(g.postings) || 0;
      if (!row.versions.some((x) => x.id === v.id)) row.versions.push({ id: v.id, name: v.name });
      byKey.set(key, row);
    }
  }
  return [...byKey.values()].sort((a, b) => b.postings * b.versions.length - a.postings * a.versions.length || a.term.localeCompare(b.term)).slice(0, MAX_QUESTIONS);
}

/**
 * For each skill your facts back: whether something you did backs it (a work, project or education
 * fact), or only a skills list ("Lists Docker, Kubernetes…"). The match page ticks the first kind and
 * leaves the second for you to tick, so nothing is put on a page just because it was once listed.
 */
export function backingOf(bank) {
  const vocab = vocabFor(bank);
  const out = new Map();
  for (const f of usable(bank).values()) {
    if (f.kind === 'exclusion') continue;
    for (const t of f.tools || []) for (const n of [t, ...(vocab.broader?.[t] || [])]) {
      const k = String(n).toLowerCase();
      out.set(k, out.get(k) === 'did' || f.kind !== 'skill' ? 'did' : 'listed');
    }
  }
  return out;
}

/**
 * A version's left-out skills as the match page offers them: never one your exclusions rule out
 * (every part of an either-or), each marked `did` when something you did backs it (not only a skills list).
 * @param {{ term: string, postings: number }[]} leftOut
 * @param {{ excluded: Set<string> }} tools from bankTools(bank)
 * @param {Map<string, 'did'|'listed'>} backing from backingOf(bank)
 */
export function offerLeftOut(leftOut, tools, backing) {
  return (leftOut || []).filter((x) => !partsOf(x.term).every((p) => tools.excluded.has(p)))
    .map((x) => ({ ...x, did: partsOf(x.term).some((p) => backing.get(p) === 'did') }));
}
