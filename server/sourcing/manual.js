// Employers the pipeline cannot read (robots.txt forbids it, the site blocks bots, or the ATS has
// no reader yet), with the best careers link found, so a person can check them by hand.
import { openStore } from './store.js';
import { UNSUPPORTED_REASON } from './ats/detect.js';

const CAREERS_HINT = /career|jobs|join|work-with|opportunit/i;

export function bestCareersLink(visited, domain) {
  const pages = (visited || []).map((v) => v.finalUrl || v.url).filter(Boolean);
  return pages.find((u) => CAREERS_HINT.test(u)) || (domain ? `https://${domain}/` : pages[0] || null);
}

function reasonFor(boards, discoveryStatus) {
  const unreadable = boards.find((b) => !b.supported && b.ats !== 'phenom');
  if (unreadable) return `${unreadable.ats}: ${UNSUPPORTED_REASON[unreadable.ats] || 'no reader yet'}`;
  if (discoveryStatus === 'blocked') return 'careers site blocks automated visitors';
  if (discoveryStatus === 'sitemap_fallback') return 'careers site publishes no job sitemap';
  return 'no job system found in the careers pages';
}

/** @returns {{ name: string, url: string|null, reason: string, employees: number|null }[]} largest employers first */
export function manualCheckList(dbFile) {
  const store = openStore(dbFile);
  try {
    const db = store.db;
    const rows = db.prepare(`
      SELECT e.id, e.name, e.domain, e.provenance FROM employers e
      WHERE e.domain IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM employer_boards b WHERE b.employer_id = e.id AND b.status = 'ok')
      ORDER BY e.name COLLATE NOCASE
    `).all();
    const lastAttempt = db.prepare('SELECT status, detail FROM discovery_attempts WHERE employer_id = ? ORDER BY id DESC LIMIT 1');
    const boards = db.prepare('SELECT ats, supported FROM employer_boards WHERE employer_id = ?');
    return rows.map((r) => {
      const a = lastAttempt.get(r.id);
      const detail = a ? JSON.parse(a.detail || '{}') : {};
      const prov = [].concat(JSON.parse(r.provenance || '[]'));
      const employees = Math.max(0, ...prov.map((x) => x?.dfwEmployees || x?.employees || 0)) || null;
      return { name: r.name, url: bestCareersLink(detail.visited, r.domain), reason: reasonFor(boards.all(r.id), a?.status), employees };
    }).sort((x, y) => (y.employees || 0) - (x.employees || 0) || x.name.localeCompare(y.name));
  } finally {
    store.close();
  }
}
