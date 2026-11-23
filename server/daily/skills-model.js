// Your skills against what open postings ask for (owner, Nov 23: "what to push and what to get better at").
// Pure: takes postings already summarised (skills named, annual pay or null) and the profile, and
// returns one row per skill with demand, pay, today's jobs and employers asking, your level, and a zone:
//   push  asked a lot, and you are solid or strong in it    -> lead with it
//   grow  asked a lot, and you are basic in it or lack it   -> worth building evidence
//   keep  asked less, and you are solid or strong in it
//   skip  asked less, and you are basic in it or lack it
import { SKILL_NAMES } from '../matching/summary.js';

export const LEVEL = { basic: 1, intermediate: 2, advanced: 3 };
export const STRONG = 2; // solid (intermediate) or better counts as strong
export const PAY_BINS = { lo: 40000, hi: 260000, n: 22 };
const MIN_ASKED = 5; // a skill nobody asks for and you don't have is noise

export const slug = (name) => String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'skill';
const median = (xs) => { if (!xs.length) return null; const s = xs.slice().sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
export function payBins(pays) {
  const { lo, hi, n } = PAY_BINS; const w = (hi - lo) / n;
  const out = new Array(n).fill(0);
  for (const p of pays) { if (!(p >= lo)) continue; out[Math.min(n - 1, Math.floor((p - lo) / w))] += 1; }
  return out;
}

/**
 * @param {{ postings: { key: string, company: string, skills: string[], pay: number|null }[], todayKeys: Set<string>, profile: object|null }} input
 */
export function skillsModel({ postings, todayKeys = new Set(), profile = null }) {
  const mine = new Map();
  for (const [id, v] of Object.entries(profile?.skills && typeof profile.skills === 'object' ? profile.skills : {})) {
    const name = String(SKILL_NAMES[id] || id);
    mine.set(name.toLowerCase(), { name, level: LEVEL[v?.level] ? v.level : 'basic', years: Number.isFinite(Number(v?.years)) && v?.years !== '' && v?.years != null ? Number(v.years) : null, evidence: typeof v?.evidence === 'string' && v.evidence.trim() ? v.evidence.trim() : null });
  }
  const per = new Map();
  const at = (name) => {
    const k = name.toLowerCase();
    if (!per.has(k)) per.set(k, { name, n: 0, pay: [], today: 0, cos: new Map() });
    return per.get(k);
  };
  const allPay = [];
  for (const p of postings) {
    if (p.pay) allPay.push(p.pay);
    for (const name of new Set(p.skills)) {
      const s = at(name);
      s.n += 1;
      if (p.pay) s.pay.push(p.pay);
      if (todayKeys.has(p.key)) s.today += 1;
      if (p.company) s.cos.set(p.company, (s.cos.get(p.company) || 0) + 1);
    }
  }
  for (const m of mine.values()) at(m.name);
  const rows = [...per.entries()].map(([k, s]) => {
    const m = mine.get(k) || null;
    return {
      name: m ? m.name : s.name, slug: slug(m ? m.name : s.name), n: s.n, pay: median(s.pay), payN: s.pay.length, bins: payBins(s.pay), today: s.today,
      cos: [...s.cos.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 4).map(([c]) => c),
      level: m?.level || null, years: m?.years ?? null, evidence: m?.evidence || null,
    };
  }).filter((r) => r.n >= MIN_ASKED || r.level)
    .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  // "Asked a lot" is the upper half of the skills employers name at all (the median count).
  const demandSplit = median(rows.filter((r) => r.n > 0).map((r) => r.n)) ?? 1;
  for (const r of rows) {
    const strong = (LEVEL[r.level] || 0) >= STRONG;
    r.zone = r.n >= demandSplit && r.n > 0 ? (strong ? 'push' : 'grow') : (strong ? 'keep' : 'skip');
  }
  const top = rows.filter((r) => r.n > 0).slice(0, 20);
  return { total: postings.length, today: todayKeys.size, payMedian: median(allPay), payN: allPay.length, bins: payBins(allPay), demandSplit, rows, covered: top.filter((r) => r.level).length, topN: top.length };
}
