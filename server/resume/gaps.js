// Fill the gaps (onboarding plan, step 3): across all your versions, the skills real postings for
// their titles require that none of your confirmed facts shows, ranked by how many postings ask and
// how many versions it would help. Code only: no AI decides what to ask. Questions you answered
// "not really" are never asked again, and cost you nothing in matching (they are not exclusions).

export const MAX_QUESTIONS = 8;

/**
 * @param {{ tracks: Record<string, { gaps: { term: string, postings: number }[] }> }|null} grade gradeVersions output
 * @param {{ id: string, name: string }[]} versions
 * @param {{ dismissed?: string[] }} [opts]
 * @returns {{ term: string, postings: number, versions: string[] }[]} at most MAX_QUESTIONS, most asked first
 */
export function gapQuestions(grade, versions, { dismissed = [] } = {}) {
  const gone = new Set(dismissed.map((d) => String(d).toLowerCase()));
  const byTerm = new Map();
  for (const v of versions || []) {
    for (const g of grade?.tracks?.[v.id]?.gaps || []) {
      const term = String(g.term || '').trim();
      if (!term || gone.has(term.toLowerCase())) continue;
      const row = byTerm.get(term.toLowerCase()) || { term, postings: 0, versions: [] };
      row.postings += Number(g.postings) || 0;
      if (!row.versions.includes(v.name)) row.versions.push(v.name);
      byTerm.set(term.toLowerCase(), row);
    }
  }
  return [...byTerm.values()].sort((a, b) => b.postings * b.versions.length - a.postings * a.versions.length || a.term.localeCompare(b.term)).slice(0, MAX_QUESTIONS);
}
