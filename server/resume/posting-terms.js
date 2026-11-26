// The tools and terms real postings ask for, for a set of target job titles: read from the job store
// (read-only), counted once per posting. The résumé writer uses them to match a posting's spelling
// where a confirmed fact backs a term, and to list the strong ones it can't back as gaps.

import { requirementGroups } from './tracks.js';

const words = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9#+]+/g, ' ').trim();

/** True when a posting title is one of the targets: every word of a target appears in the title. */
export function titleMatches(title, targets) {
  const t = ` ${words(title)} `;
  return targets.some((x) => { const ws = words(x).split(' ').filter(Boolean); return ws.length > 0 && ws.every((w) => t.includes(` ${w} `)); });
}

/**
 * @param {import('node:sqlite').DatabaseSync} db the job store
 * @param {string[]} targets job titles
 * @param {object} vocab tools vocabulary (vocabFor(bank))
 * @returns {{ postings: number, terms: { term: string, postings: number }[] }}
 */
export function postingTerms(db, targets, vocab, { max = 200, min = 3, top = 25 } = {}) {
  const ts = (targets || []).filter((x) => typeof x === 'string' && x.trim());
  if (!db || !ts.length) return { postings: 0, terms: [] };
  // Newest open postings first; titles are matched here, in code, so the query stays simple and safe.
  const rows = db.prepare(`SELECT id, title, company, dedupe_key FROM sourced_jobs
    WHERE closed_at IS NULL AND description IS NOT NULL AND length(description) > 200
    ORDER BY COALESCE(posted_at, first_seen_at) DESC LIMIT 5000`).all();
  const text = db.prepare('SELECT description FROM sourced_jobs WHERE id = ?');
  const count = new Map();
  const seenPosting = new Set();
  let postings = 0;
  for (const r of rows) {
    if (postings >= max) break;
    if (!titleMatches(r.title, ts)) continue;
    // The same posting found on two boards counts once.
    const key = r.dedupe_key || `id:${r.id}`;
    if (seenPosting.has(key)) continue;
    seenPosting.add(key);
    const description = r.description ?? text.get(r.id)?.description ?? '';
    postings++;
    const seen = new Set(requirementGroups(description, vocab, r.company || '').flat());
    for (const term of seen) count.set(term, (count.get(term) || 0) + 1);
  }
  const terms = [...count].filter(([, n]) => n >= Math.min(min, Math.max(1, postings))).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, top).map(([term, n]) => ({ term, postings: n }));
  return { postings, terms };
}
