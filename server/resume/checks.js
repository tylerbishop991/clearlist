// Deterministic checks on every line the résumé agent writes. Plain code: a model can't talk its
// way past them. Each check returns errors (the line is rejected) and flags (sent to the auditor).
import { ALIASES, BROADER, VERBS, verbLevel, BANNED, INTENSIFIERS, HEDGES, NUMBER_WORDS, MAGNITUDE_WORDS } from './vocab.js';

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const words = (s) => String(s).trim().split(/\s+/).filter(Boolean);

// Every surface form, longest first, so "Oracle SQL" wins over "SQL" and "SQL Server" over "SQL".
const SURFACES = Object.entries(ALIASES).flatMap(([canon, forms]) => forms.map((f) => ({ canon, f })))
  .sort((a, b) => b.f.length - a.f.length);

/** Tools named in a line, as canonical names; any case, and inside slash lists ("Playwright/Selenium"). */
export function findTools(text) {
  const t = String(text);
  const taken = new Array(t.length).fill(false);
  const found = [];
  for (const { canon, f } of SURFACES) {
    // Short names only in their usual case ("Git" not "git"); longer ones in any case ("JIRA", "selenium").
    const re = new RegExp(`(?<![\\w#+.])${esc(f)}(?![\\w#+])`, f.length >= 4 ? 'gi' : 'g');
    for (const m of t.matchAll(re)) {
      const s = m.index, e = s + m[0].length;
      if (taken.slice(s, e).some(Boolean)) continue;
      for (let i = s; i < e; i++) taken[i] = true;
      found.push({ canon, surface: m[0], at: s });
    }
  }
  return found.sort((a, b) => a.at - b.at);
}

// A digit right after one of these words is part of a name ("Windows 7", "Java 17", "ISO 27001").
const NAME_WORDS = new Set(['windows', 'office', 'iso', 'server', 'version', 'v', 'ipv', 'tls', 'http', 'jdk', 'java', 'python', 'net', 'php', 'ios', 'android', 'ubuntu', 'rhel', 'centos', 'oracle', 'angular', 'node', 'web', 'ec']);
// A number on its own, with an optional K/M/x suffix and a trailing "+", "-plus" or "%".
const NUM_RE = /(~\s?)?(?<![A-Za-z\d.,])(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)([kKmM]\b|x\b|s\b)?(?![A-Za-z\d])(\s?%|\s?percent\b)?(\+|-plus\b|\s?plus\b)?/g;
const TENS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const WORD_RE = new RegExp(`\\b(${TENS.join('|')})-(two|three|four|five|six|seven|eight|nine|one)\\b|\\b(${Object.keys(NUMBER_WORDS).join('|')})\\b`, 'gi');
const AT_LEAST = /(?:over|more than|at least|upwards of|exceeding|in excess of|north of)\s*$/;
const hedgedBefore = (lead) => HEDGES.some((h) => (h === '~' ? /~\s*$/.test(lead) : new RegExp(`\\b${esc(h)}\\.?\\s*$`).test(lead)));

/**
 * Numbers in a line with what surrounds them: value, percent, "at least", hedged, and the words after
 * (to compare with the fact's unit). Version numbers inside names and "24/7" are skipped.
 */
export function findNumbers(text) {
  const t = String(text).replace(/\b24\s?\/\s?7\b/g, '    ');
  const out = [];
  const before = (i, n = 28) => t.slice(Math.max(0, i - n), i).toLowerCase();
  const after = (i) => t.slice(i).replace(/^[\s-]+/, '').split(/[\s,.;:)]+/).slice(0, 5).map((w) => w.toLowerCase());
  for (const m of t.matchAll(NUM_RE)) {
    const prev = t.slice(0, m.index);
    const word = (prev.match(/([A-Za-z#+]+)[\s-]?$/) || [])[1];
    const raw = m[2];
    const value0 = Number(raw.replace(/,/g, ''));
    if (word && NAME_WORDS.has(word.toLowerCase()) && !raw.includes(',') && (value0 < 100 || word.toLowerCase() === 'iso')) continue;
    if (/\d\/$/.test(prev)) continue; // the "10" in "Windows 7/10"
    const suffix = (m[3] || '').toLowerCase();
    if (suffix === 's') { out.push({ raw: m[0].trim(), value: value0, magnitude: true, unitWords: after(m.index + m[0].length) }); continue; }
    const value = value0 * (suffix === 'k' ? 1e3 : suffix === 'm' ? 1e6 : 1);
    const lead = before(m.index);
    out.push({ raw: m[0].trim(), value, percent: Boolean(m[4]), times: suffix === 'x', atLeast: Boolean(m[5]) || AT_LEAST.test(lead),
      hedged: Boolean(m[1]) || hedgedBefore(lead), unitWords: after(m.index + m[0].length) });
  }
  for (const m of t.matchAll(WORD_RE)) {
    const value = m[1] ? NUMBER_WORDS[m[1].toLowerCase()] + ({ one: 1, ...NUMBER_WORDS })[m[2].toLowerCase()] : NUMBER_WORDS[m[3].toLowerCase()];
    const lead = before(m.index);
    out.push({ raw: m[0], value, percent: false, atLeast: AT_LEAST.test(lead), hedged: hedgedBefore(lead), word: true, unitWords: after(m.index + m[0].length) });
  }
  return out;
}

const stem = (w) => String(w).toLowerCase().replace(/[^a-z]/g, '').replace(/ies$/, 'y').replace(/(?<!s)s$/, '').slice(0, 4);
const PERCENT_UNITS = new Set(['percent', '%', 'percentage']);
/** Does the number's following words name the fact number's unit? ("3 pre-production clusters" counts clusters.) */
function sameUnit(num, own, line = '') {
  const unit = String(own.unit || '').toLowerCase();
  if (PERCENT_UNITS.has(unit) || num.percent) return PERCENT_UNITS.has(unit) && num.percent;
  if (num.times || unit === 'times' || unit === 'x') return Boolean(num.times) === (unit === 'times' || unit === 'x');
  const u = stem(unit.split(/\s+/).at(-1));
  if (!u) return true;
  // "from 8+ hours to about 3": nothing follows the number, so its unit is the one the line already named.
  if (!num.unitWords.some(Boolean)) return words(line).some((w) => stem(w) === u);
  return num.unitWords.some((w) => stem(w) === u || stem(w.split('-').at(-1)) === u);
}

// Production is fine as a destination ("before changes reached production", "production-like");
// it is not fine as something you ran, supported or kept up.
const PROD_OK = /\b(?:before|prior to|reach(?:ed|ing)?|into|to|towards?|ahead of|promoted to|released to)\s+(?:the\s+)?production\b|\bproduction-like\b|\bnon-production\b|\bpre-production\b/gi;
const PROD_BAD = [
  /\b(keep|keeps|keeping|kept|operat\w*|support\w*|own\w*|deploy\w*|run|runs|running|ran|maintain\w*|manag\w*|monitor\w*|resolv\w*|handl\w*|troubleshoot\w*|provid\w*|administ\w*)\b[^.;]{0,60}?\bproduction\b/i,
  /\bproduction\s+(support|incidents?|issues?|outages?|systems?|clusters?|environments?|operations|servers?|traffic|deployments?|on-?call|workloads?|services?|database)\b/i,
  /\bprod\b/i,
];
const prodClaimIn = (text) => { const t = String(text).replace(PROD_OK, ' '); return PROD_BAD.some((re) => re.test(t)); };
const PIPELINE = /\b(built|build|building|created|creating|designed|architected|developed|engineered|set up)\b[^.;]{0,40}?\bpipelines?\b/i;

/**
 * Checks one line: { text, factIds } against the confirmed facts (Map id -> fact). The first cited
 * fact is the line's main task: its numbers are the only ones a bullet may use (so a metric can't
 * be moved onto other work), and its verb ceiling caps every verb in the line. `primaryId` pins
 * the main fact from the plan, whatever order the writer listed them in.
 */
export function checkBullet(bullet, facts, { excluded = new Set(), maxWords = 25, summary = false, primaryId = null, gapTerms = [] } = {}) {
  const errors = [], flags = [];
  const text = String(bullet?.text || '').trim();
  let ids = Array.isArray(bullet?.factIds) ? [...bullet.factIds] : [];
  if (primaryId && ids.includes(primaryId)) ids = [primaryId, ...ids.filter((x) => x !== primaryId)];
  if (!text) return { ok: false, errors: ['the line is empty'], flags };
  const cited = ids.map((id) => facts.get(id)).filter(Boolean);
  const missing = ids.filter((id) => !facts.has(id));
  if (!ids.length) errors.push('cites no fact');
  if (missing.length) errors.push(`cites facts that are not confirmed: ${missing.join(', ')}`);
  if (!cited.length) return { ok: false, errors, flags };
  const primary = cited[0];
  if (!summary && cited.length > 2) flags.push('rests on three or more facts');

  const n = words(text).length;
  if (n > maxWords) errors.push(`${n} words; the limit is ${maxWords}`);

  // Numbers: the main fact's (any cited fact's, in the summary), same unit, never rounded up or loosened.
  const owners = summary ? cited : [primary];
  for (const num of findNumbers(text)) {
    if (num.magnitude) { errors.push(`"${num.raw}" is a size the cited facts don't state as a number`); continue; }
    const own = owners.flatMap((f) => (f.numbers || []).map((x) => ({ ...x, f }))).find((x) => x.value === num.value && sameUnit(num, x, text));
    if (!own) {
      const other = cited.find((f) => !owners.includes(f) && (f.numbers || []).some((x) => x.value === num.value));
      const sameValue = owners.flatMap((f) => f.numbers || []).find((x) => x.value === num.value);
      errors.push(other ? `"${num.raw}" belongs to ${other.id}, not to this bullet's main task (${primary.id})`
        : sameValue ? `"${num.raw}" counts something else here; ${primary.id}'s ${num.value} is ${sameValue.unit}` : `"${num.raw}" is not in the cited facts`);
      continue;
    }
    if (num.atLeast && !own.atLeast) errors.push(`"${num.raw}" claims more than ${own.f.id} says (exactly ${own.value})`);
    if (own.estimate && !num.hedged) errors.push(`"${num.raw}" must be hedged (about, roughly, ~): ${own.f.id} is an estimate`);
  }
  const low = text.toLowerCase();
  for (const w of MAGNITUDE_WORDS) {
    if (new RegExp(`\\b${esc(w)}\\b`).test(low) && !cited.some((f) => new RegExp(`\\b${esc(w)}\\b`, 'i').test(f.claim))) errors.push(`"${w}" states a size the cited facts don't`);
  }

  // Tools: named in a cited fact, or a broader term for one; never an excluded tool.
  const allowed = new Set();
  for (const f of cited) for (const t of f.tools || []) { allowed.add(t); for (const b of BROADER[t] || []) allowed.add(b); }
  for (const t of findTools(text)) {
    if (excluded.has(t.canon)) errors.push(`${t.surface} is excluded: you don't claim it`);
    else if (!allowed.has(t.canon)) errors.push(`${t.surface} is not in the cited facts`);
  }
  for (const g of gapTerms) if (new RegExp(`(?<![\\w#+])${esc(g)}(?![\\w#+])`, 'i').test(text)) errors.push(`"${g}" is a gap: no fact backs it`);

  // Verbs: every verb in the line, in any tense, no stronger than the main fact allows.
  const ceiling = summary ? Math.max(...cited.map((f) => f.verbCeiling || 1)) : primary.verbCeiling;
  // A word counts as a verb of the line where a verb stands: first, after an -ly adverb, or after
  // "and", "then", "or", "who", "that" or a comma ("Reviewed and approved", "Independently designed").
  // "migrated" in "features migrated from C#" describes the features and is not counted.
  const ws = words(text);
  const levels = ws.map((w, i) => {
    const prev = (ws[i - 1] || '').toLowerCase();
    const verbSlot = i === 0 || /,$/.test(ws[i - 1] || '') || ['and', 'then', 'or', 'who', 'that', '&'].includes(prev) || /ly$/.test(prev.replace(/[^a-z]/g, '')) && (i === 1 || /,$/.test(ws[i - 2] || ''));
    return { w: w.replace(/[^A-Za-z-]/g, ''), level: verbSlot ? verbLevel(w) : undefined };
  });
  const firstVerb = levels.find((v) => v.level != null) || levels[0];
  if (!summary && firstVerb && firstVerb.level == null) flags.push(`starts with "${firstVerb.w}", which the verb list doesn't rate`);
  const roleClaims = [];
  if (/\bsign(?:ed|s)?\s+off\b/i.test(text)) roleClaims.push({ w: 'signed off', level: 3 });
  const asRole = text.match(/\b(?:as|the)\s+(?:\w+\s+)?(lead|manager|owner|architect|head)\b/i);
  if (asRole) roleClaims.push({ w: asRole[0], level: 3 });
  // A result clause the cited fact itself uses ("cutting repeat defects by roughly 25%") is the fact's own claim.
  const factWords = new Set(cited.flatMap((f) => words(f.claim).map((w) => w.toLowerCase().replace(/[^a-z-]/g, ''))));
  for (const v of [...levels.filter((x) => !(/ing$/i.test(x.w) && factWords.has(x.w.toLowerCase()))), ...roleClaims]) {
    if (v.level != null && v.level > ceiling) { errors.push(`"${v.w.toLowerCase()}" claims more ownership than ${primary.id} supports (at most "${VERBS[ceiling][0]}"-level verbs)`); break; }
  }

  // Phrasing: banned words, this fact's forbidden phrasings, production you didn't run, pipelines you didn't build.
  for (const b of BANNED) if (low.includes(b)) errors.push(`uses "${b}"`);
  for (const f of cited) for (const p of f.forbid || []) if (low.includes(String(p).toLowerCase())) errors.push(`uses "${p}", which ${f.id} rules out`);
  if (prodClaimIn(text) && !cited.some((f) => prodClaimIn(f.claim))) errors.push('says you ran or supported production; the cited facts are pre-production');
  else if (/(?<![\w-])production\b/i.test(text.replace(PROD_OK, ' '))) flags.push('mentions production');
  if (PIPELINE.test(text) && !cited.some((f) => PIPELINE.test(f.claim))) errors.push('claims you built a pipeline; the cited facts don\'t');
  for (const w of INTENSIFIERS) if (new RegExp(`\\b${esc(w)}\\b`, 'i').test(text)) flags.push(`"${w}" adds no information`);

  return { ok: errors.length === 0, errors, flags };
}

/**
 * Keywords from the posting: each is either backed by a fact (it should appear on the page) or a gap
 * (it must not appear, or the page claims what you don't have).
 */
export function checkKeywords(pageText, keywords) {
  const errors = [], flags = [];
  const has = (term) => new RegExp(`(?<![\\w#+])${esc(term)}(?![\\w#+])`, 'i').test(pageText);
  for (const k of keywords || []) {
    if (k.factId == null && has(k.term)) errors.push(`"${k.term}" is a gap but appears on the page`);
    if (k.factId != null && !has(k.term)) flags.push(`"${k.term}" is backed by ${k.factId} but not on the page`);
  }
  return { ok: errors.length === 0, errors, flags };
}

// Safe replacements for a too-strong opening verb: only swaps that keep the sentence grammatical.
const SWAPS = {
  1: { led: 'Supported', managed: 'Supported', owned: 'Supported', oversaw: 'Supported', directed: 'Supported', headed: 'Supported',
    drove: 'Supported', championed: 'Supported', spearheaded: 'Supported', approved: 'Verified', supervised: 'Supported' },
  2: { led: 'Supported', managed: 'Supported', owned: 'Supported', oversaw: 'Supported', directed: 'Supported', headed: 'Supported',
    drove: 'Supported', approved: 'Verified', designed: 'Built', architected: 'Built', established: 'Set up', engineered: 'Built' },
};
/** Lowers a too-strong opening verb when a safe swap exists; otherwise leaves the line for repair. */
export function downgradeVerb(text, ceiling) {
  const w = words(text);
  const verb = (w[0] || '').toLowerCase().replace(/[^a-z]/g, '');
  const swap = SWAPS[ceiling]?.[verb];
  if (!swap) return text;
  return [swap, ...w.slice(1)].join(' ');
}
