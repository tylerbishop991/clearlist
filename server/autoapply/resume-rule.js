// The résumé rule (auto-apply plan E condition 5): the job's role family picks exactly one
// approved résumé. No family, two families, or a family with zero or two approved résumés: the
// job goes to the queue. The packet shows the choice and the reason.
import { ROLE_FAMILIES, classifyRole } from '../sourcing/classify.js';

/** Every role family a title belongs to: [] when it is in none (or an excluded title). */
export function familiesOf(title) {
  const c = classifyRole(title);
  if (!c.family) return [];
  const t = String(title);
  return [...new Set([c.family, ...ROLE_FAMILIES.filter(([, re]) => re.test(t)).map(([f]) => f)])];
}

/**
 * Pick the résumé for a job title from the approved index ([{ sha, families, label }]).
 * @returns {{ ok: boolean, sha?: string, family?: string, rule: string, reason: string }}
 */
export function pickResume(index, title) {
  const fams = familiesOf(title);
  if (fams.length === 0) return { ok: false, rule: 'family', reason: 'the job is in no role family' };
  if (fams.length > 1) return { ok: false, rule: 'family', reason: `the job is in two role families (${fams.join(', ')})` };
  const [family] = fams;
  const hits = index.filter((r) => Array.isArray(r.families) && r.families.includes(family));
  if (hits.length === 0) return { ok: false, family, rule: `family:${family}`, reason: `no approved résumé for ${family}` };
  if (hits.length > 1) return { ok: false, family, rule: `family:${family}`, reason: `${hits.length} approved résumés for ${family}` };
  return { ok: true, sha: hits[0].sha, family, rule: `family:${family}`, reason: `${family} → ${hits[0].label}` };
}
