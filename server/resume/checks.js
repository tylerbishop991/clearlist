// Deterministic checks on every line the résumé agent writes. Plain code: a model can't talk its
// way past them. Each check returns errors (the line is rejected) and flags (the auditor looks).
import { ALIASES, BROADER, VERB_LEVEL, VERBS, BANNED, INTENSIFIERS, HEDGES, NUMBER_WORDS } from './vocab.js';

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const words = (s) => String(s).trim().split(/\s+/).filter(Boolean);

// Every surface form, longest first, so "Oracle SQL" wins over "SQL" and "AWS EKS" over "AWS".
const SURFACES = Object.entries(ALIASES).flatMap(([canon, forms]) => forms.map((f) => ({ canon, f })))
  .sort((a, b) => b.f.length - a.f.length);

/** Tools named in a line, as canonical names (each mention counted once, longest match first). */
export function findTools(text) {
  const t = String(text);
  const taken = new Array(t.length).fill(false);
  const found = [];
  for (const { canon, f } of SURFACES) {
    const re = new RegExp(`(?<![\\w#+/])${esc(f)}(?![\\w#+])`, 'g');
    for (const m of t.matchAll(re)) {
      const s = m.index, e = s + f.length;
      if (taken.slice(s, e).some(Boolean)) continue;
      for (let i = s; i < e; i++) taken[i] = true;
      found.push({ canon, surface: m[0], at: s });
    }
  }
  return found.sort((a, b) => a.at - b.at);
}

// Words that take a version number as part of their name.
const NAME_WORDS = new Set(['windows', 'office', 'iso', 'server', 'version', 'v', 'ipv', 'tls', 'http', 'jdk', 'java', 'python', 'net', 'php', 'ios', 'android', 'ubuntu', 'rhel', 'centos', 'oracle', 'angular', 'node', 'web']);
// A number on its own: not part of a word ("K8s", "S3", "IPv6").
const NUM_RE = /(~\s?)?(?<![A-Za-z\d.,])(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)(?![A-Za-z\d])(\s?%)?(\+)?/g;
const WORD_RE = new RegExp(`\\b(${Object.keys(NUMBER_WORDS).join('|')})\\b`, 'gi');

/**
 * Numbers in a line with what surrounds them: value, percent, "at least" (+, over, more than),
 * hedged (~, roughly, about). Digits that are part of a name ("Windows 7", "Python 3") are skipped.
 */
export function findNumbers(text) {
  const t = String(text);
  const out = [];
  const before = (i, n = 24) => t.slice(Math.max(0, i - n), i).toLowerCase();
  for (const m of t.matchAll(NUM_RE)) {
    const prev = t.slice(0, m.index);
    // "Windows 7", "Java 17", "ISO 27001": a digit right after a product name is part of the name;
    // so is the "10" in "Windows 7/10".
    const word = (prev.match(/([A-Za-z#+]+)[\s-]?$/) || [])[1];
    if (word && NAME_WORDS.has(word.toLowerCase())) continue;
    if (/\d\/$/.test(prev)) continue;
    const value = Number(m[2].replace(/,/g, ''));
    const lead = before(m.index);
    out.push({ raw: m[0].trim(), value, percent: Boolean(m[3]), atLeast: Boolean(m[4]) || /(?:over|more than|at least|upwards of)\s*$/.test(lead),
      hedged: Boolean(m[1]) || HEDGES.some((h) => h !== '~' && new RegExp(`\\b${esc(h)}\\s*$`).test(lead)) });
  }
  for (const m of t.matchAll(WORD_RE)) {
    const lead = before(m.index);
    out.push({ raw: m[0], value: NUMBER_WORDS[m[0].toLowerCase()], percent: false, atLeast: /(?:over|more than|at least)\s*$/.test(lead),
      hedged: HEDGES.some((h) => h !== '~' && new RegExp(`\\b${esc(h)}\\s*$`).test(lead)), word: true });
  }
  return out;
}

const LEVEL_NAME = { 1: 'did the work', 2: 'made something', 3: 'owned or led it' };
const PROD_RE = /\b(keep|keeps|keeping|kept|operat\w*|support\w*|own\w*|deploy\w*|run|runs|running|ran|maintain\w*|manag\w*)\b[^.;]{0,40}?(?<![\w-])production\b/i;

/**
 * Checks one bullet: { text, factIds } against the confirmed facts (Map id -> fact) and the tools a
 * confirmed exclusion forbids. Numbers must belong to the bullet's first cited fact (its main task),
 * so a metric can't be moved onto other work.
 */
export function checkBullet(bullet, facts, { excluded = new Set(), maxWords = 25, summary = false } = {}) {
  const errors = [], flags = [];
  const text = String(bullet?.text || '').trim();
  const ids = Array.isArray(bullet?.factIds) ? bullet.factIds : [];
  if (!text) return { ok: false, errors: ['the line is empty'], flags };
  const cited = ids.map((id) => facts.get(id)).filter(Boolean);
  const missing = ids.filter((id) => !facts.has(id));
  if (!ids.length) errors.push('cites no fact');
  if (missing.length) errors.push(`cites facts that are not confirmed: ${missing.join(', ')}`);
  if (!cited.length) return { ok: false, errors, flags };
  const primary = cited[0];
  if (cited.length > 2) flags.push('rests on three or more facts');

  const n = words(text).length;
  if (!summary && n > maxWords) errors.push(`${n} words; the limit is ${maxWords}`);

  // Numbers: each must be one of the main fact's numbers, never rounded up or loosened.
  for (const num of findNumbers(text)) {
    const own = (primary.numbers || []).find((x) => x.value === num.value);
    if (!own) {
      const other = cited.slice(1).find((f) => (f.numbers || []).some((x) => x.value === num.value));
      errors.push(other ? `"${num.raw}" belongs to ${other.id}, not to this bullet's main task (${primary.id})` : `"${num.raw}" is not in the cited facts`);
      continue;
    }
    if (num.atLeast && !own.atLeast) errors.push(`"${num.raw}" claims more than ${primary.id} says (exactly ${own.value})`);
    if (own.estimate && !num.hedged) errors.push(`"${num.raw}" must be hedged (about, roughly, ~): ${primary.id} is an estimate`);
  }

  // Tools: named in a cited fact, or a broader term for one; never an excluded tool.
  const allowed = new Set();
  for (const f of cited) for (const t of f.tools || []) { allowed.add(t); for (const b of BROADER[t] || []) allowed.add(b); }
  for (const t of findTools(text)) {
    if (excluded.has(t.canon)) errors.push(`${t.surface} is excluded: you don't claim it`);
    else if (!allowed.has(t.canon)) errors.push(`${t.surface} is not in the cited facts`);
  }

  // Verb: no stronger than the main fact allows.
  if (!summary) {
    const verb = (words(text)[0] || '').toLowerCase().replace(/[^a-z]/g, '');
    const level = VERB_LEVEL[verb];
    if (level == null) flags.push(`starts with "${verb}", which the verb list doesn't rate`);
    else if (level > primary.verbCeiling) errors.push(`"${verb}" claims you ${LEVEL_NAME[level]}; ${primary.id} supports at most "${VERBS[primary.verbCeiling][0]}"-level verbs`);
  }

  // Phrasing: banned words, this fact's own forbidden phrasings, production you didn't run.
  const low = text.toLowerCase();
  for (const b of BANNED) if (low.includes(b)) errors.push(`uses "${b}"`);
  for (const f of cited) for (const p of f.forbid || []) if (low.includes(String(p).toLowerCase())) errors.push(`uses "${p}", which ${f.id} rules out`);
  if (PROD_RE.test(text) && !cited.some((f) => /(?<![\w-])production\b/i.test(f.claim))) errors.push('says you kept production running; the cited facts are pre-production');
  else if (/(?<![\w-])production\b/i.test(text)) flags.push('mentions production');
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

/** Lowers a too-strong opening verb to the strongest one the fact allows (a fix the agent can make without a model). */
export function downgradeVerb(text, ceiling) {
  const w = words(text);
  const verb = (w[0] || '').toLowerCase().replace(/[^a-z]/g, '');
  const level = VERB_LEVEL[verb];
  if (level == null || level <= ceiling) return text;
  const swap = { 3: { 2: 'Built', 1: 'Supported' }, 2: { 1: 'Supported' } }[level]?.[ceiling] || 'Supported';
  return [swap, ...w.slice(1)].join(' ');
}
