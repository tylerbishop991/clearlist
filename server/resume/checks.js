// Deterministic checks on every line the résumé agent writes. Plain code: a model can't talk its
// way past them. Each check returns errors (the line is rejected) and flags (sent to the auditor).
// Where a list can't be complete (verbs, names), the rule is an allowlist: a strong word or a name
// is accepted only when a cited fact itself uses it.
import { VERBS, verbLevel, lemma, BANNED, INTENSIFIERS, HEDGES, NUMBER_WORDS, MAGNITUDE_WORDS, COMMON_CAPS, DEFAULT_VOCAB, CASE_SENSITIVE_SURFACES } from './vocab.js';

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Tools a fact's own words name (its claim and quote), skipping a mention in a negated clause ("had not adopted Jenkins"). */
export function namedTools(f, vocab) {
  const out = [];
  for (const part of [f.claim || '', f.source?.quote || f.quote || '']) {
    for (const t of findTools(part, vocab)) {
      const clause = part.slice(0, t.at).split(/[.;:!?]|,\s*(?:but|yet)\b/).pop();
      if (/\b(?:not|never|no|without|hadn't|haven't|hasn't|didn't|wasn't|weren't|isn't|aren't|don't|doesn't|won't|can't|cannot)\b/i.test(clause)) continue;
      out.push(t.canon);
    }
  }
  return out;
}
/**
 * Whether a ruled-out phrase is in a line. It must start a word (so "production SRE" is not inside
 * "Preproduction SRE", "pre-production SRE" or "non-production SRE"), but may run on at the end
 * ("production SREs", "managed", "C++17" all still count). Spacing, case and punctuation are ignored;
 * a phrase that is only punctuation is matched as written.
 */
export function phraseIn(text, phrase) {
  const p = String(phrase ?? '').trim();
  if (!p) return false;
  const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9#+]+/g, ' ').trim();
  const needle = norm(p);
  if (!needle) return String(text).includes(p);
  // # and + stand alone, so "#SRE" and "SRE+DevOps" still name SRE, and "C#" and "C++" still match.
  const split = (v) => v.replace(/[#+]/g, (c) => ` ${c} `).replace(/\s+/g, ' ').trim();
  const hay = ` ${split(norm(text))} `;
  const want = split(needle);
  let at = hay.indexOf(` ${want}`);
  while (at >= 0) {
    // "pre production" / "non production": the safe forms, not the ruled-out phrase.
    const before = hay.slice(0, at).trim().split(' ').pop();
    if (!/^(pre|non)$/.test(before) || /^(pre|non)\b/.test(want)) return true;
    at = hay.indexOf(` ${want}`, at + 1);
  }
  return false;
}
const words = (s) => String(s).trim().split(/\s+/).filter(Boolean);
const bare = (w) => String(w).toLowerCase().replace(/[^a-z0-9#+-]/g, '');
const flat = (s) => String(s).toLowerCase().replace(/[^a-z0-9#+]/g, '');

// Every surface form, longest first, so "Oracle SQL" wins over "SQL" and "SQL Server" over "SQL". One list per vocabulary.
const surfaceCache = new WeakMap();
const surfaces = (vocab) => {
  if (!surfaceCache.has(vocab)) surfaceCache.set(vocab, Object.entries(vocab.aliases).flatMap(([canon, forms]) => forms.map((f) => {
    const cs = vocab.caseSensitive.has(canon) || CASE_SENSITIVE_SURFACES.has(f);
    return { canon, f, low: f.toLowerCase(), cs, re: new RegExp(`(?<![\\w#+.])${esc(f)}(?![\\w#+])`, cs ? 'g' : 'gi') };
  })).sort((a, b) => b.f.length - a.f.length));
  return surfaceCache.get(vocab);
};

/** Tools named in a line, as canonical names; any case (except tool names that are everyday words), and inside slash lists. */
export function findTools(text, vocab = DEFAULT_VOCAB) {
  const t = String(text);
  const taken = new Array(t.length).fill(false);
  const found = [];
  const low = t.toLowerCase();
  // A form that isn't in the text at all can't match: skip its regex (most lines name few tools).
  for (const { canon, f, low: fl, cs, re } of surfaces(vocab)) {
    if (cs ? !t.includes(f) : !low.includes(fl)) continue;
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
const hedgedBefore = (lead) => HEDGES.some((h) => (h === '~' ? /~\s*$/.test(lead) : new RegExp(`\\b${esc(h)}\\.?\\s*(?:a\\s+)?$`).test(lead)));
// The words that name what a number counts stop at the first of these ("3 teams on EKS clusters" counts teams).
const STOP_UNIT = new Set(['on', 'in', 'of', 'across', 'for', 'with', 'from', 'to', 'at', 'by', 'and', 'or', 'into', 'per', 'over', 'under', 'using', 'via', 'through', 'while', 'that', 'which']);

/**
 * Numbers in a line with what surrounds them: value, percent, "at least", hedged, position, and the
 * words after (what it counts). Units glued to digits ("12hrs", "200GB") are split off first.
 * Version numbers inside names, "K8s" and "24/7" are skipped.
 */
export function findNumbers(text) {
  const t = String(text).replace(/\b24\s?\/\s?7\b/g, '    ').replace(/(?<![A-Za-z\d.,])(\d[\d,]*(?:\.\d+)?)(?=[A-Za-z]{2,})/g, '$1 ');
  const out = [];
  const before = (i, n = 28) => t.slice(Math.max(0, i - n), i).toLowerCase();
  const after = (i) => {
    const ws = t.slice(i).replace(/^[\s-]+/, '').split(/[\s,.;:()]+/).map((w) => w.toLowerCase());
    const cut = ws.findIndex((w) => STOP_UNIT.has(w));
    return ws.slice(0, cut < 0 ? 4 : Math.min(cut, 4));
  };
  for (const m of t.matchAll(NUM_RE)) {
    const prev = t.slice(0, m.index);
    const word = (prev.match(/([A-Za-z#+]+)[\s-]?$/) || [])[1];
    const raw = m[2];
    const value0 = Number(raw.replace(/,/g, ''));
    if (word && NAME_WORDS.has(word.toLowerCase()) && !raw.includes(',') && (value0 < 100 || word.toLowerCase() === 'iso')) continue;
    if (/\d\/$/.test(prev)) continue; // the "10" in "Windows 7/10"
    const suffix = (m[3] || '').toLowerCase();
    if (suffix === 's') { out.push({ raw: m[0].trim(), value: value0, magnitude: true, at: m.index, unitWords: after(m.index + m[0].length) }); continue; }
    const value = value0 * (suffix === 'k' ? 1e3 : suffix === 'm' ? 1e6 : 1);
    const lead = before(m.index);
    out.push({ raw: m[0].trim(), value, at: m.index, percent: Boolean(m[4]), times: suffix === 'x', atLeast: Boolean(m[5]) || AT_LEAST.test(lead),
      hedged: Boolean(m[1]) || hedgedBefore(lead), unitWords: after(m.index + m[0].length) });
  }
  for (const m of t.matchAll(WORD_RE)) {
    const value = m[1] ? NUMBER_WORDS[m[1].toLowerCase()] + ({ one: 1, ...NUMBER_WORDS })[m[2].toLowerCase()] : NUMBER_WORDS[m[3].toLowerCase()];
    const lead = before(m.index);
    const tail = t.slice(m.index + m[0].length);
    out.push({ raw: m[0], value, at: m.index, percent: /^\s?(%|percent\b)/i.test(tail), atLeast: AT_LEAST.test(lead), hedged: hedgedBefore(lead), word: true, unitWords: after(m.index + m[0].length) });
  }
  return out;
}

const stem = (w) => String(w).toLowerCase().replace(/[^a-z]/g, '').replace(/ies$/, 'y').replace(/(?<!s)s$/, '').slice(0, 4);
/** Whether the line's ", which <verb> …" clause is, word for word to its end, the same clause in the fact's claim or quote. */
function resultClauseOf(line, verb, fact) {
  const clause = (t) => { const m = String(t).match(new RegExp(`,\\s*which\\s+${esc(verb)}\\b([^,;.]*(?:\\.\\d[^,;.]*)?)`, 'i')); return m ? m[1].toLowerCase().replace(/[^a-z0-9%]+/g, ' ').trim() : null; };
  const mine = clause(line);
  if (!mine) return false;
  return [fact?.claim, fact?.source?.quote].some((t) => clause(t || '') === mine);
}

const PERCENT_UNITS = new Set(['percent', '%', 'percentage']);
// Direction and joining words inside a described percent unit ("% reduction in …", "% of …").
const UNIT_DIRECTION = /^(redu|incr|decr|fewe|less|gain|loss|savi|chan|grow|rise|fall|down|into|with|unde)/;
/** Does the number count what the fact's number counts? The unit must be one of the words right after it. */
function sameUnit(num, own, line = '') {
  const unit = String(own.unit || '').toLowerCase();
  // The reader may describe a percent fully ("% reduction in repeat defects"): still a percent, and
  // every word of that description (besides direction words like reduction) must be around the line's
  // number: "repeat defects", not "open defects" or "defect closure rate". Percentage points are not percent.
  const described = !PERCENT_UNITS.has(unit) && /^(?:%|percent\b)/.test(unit) && !/percentage points?/.test(unit);
  const pct = PERCENT_UNITS.has(unit) || described;
  if (pct || num.percent) {
    if (!(pct && num.percent)) return false;
    if (!described) return true;
    const want = words(unit.replace(/^(?:%|percent)\s*/, '')).map(stem).filter((w) => w.length >= 4 && !DIRECTION.test(w) && !UNIT_DIRECTION.test(w));
    const have = near(line, num.at);
    return want.every((w) => have.has(w));
  }
  if (num.times || unit === 'times' || unit === 'x') return Boolean(num.times) === (unit === 'times' || unit === 'x');
  const u = stem(unit.split(/\s+/).at(-1));
  if (!u) return true;
  // "from 8+ hours to about 3": nothing follows the number, so its unit is the one the line already named.
  if (!num.unitWords.some(Boolean)) return words(line).some((w) => stem(w) === u);
  return num.unitWords.some((w) => stem(w) === u || stem(w.split('-').at(-1)) === u);
}

// A percent or a multiple must measure the same thing as in the fact: the words around it must share
// a content word with the words around the fact's number ("repeat defects", not "test coverage").
const DIRECTION = /^(cut|cutt|redu|rais|incr|impr|lowe|boos|decr|drop|grow|grew|roug|abou|appr|near|almo|arou|perc|time|more|than|over|with|from|that|this|whic)/;
// The clause the number sits in (between commas, semicolons or full stops).
const clauseAt = (text, at) => { const t = String(text); const b = Math.max(t.lastIndexOf(', ', at), t.lastIndexOf(';', at), t.lastIndexOf('. ', at)); const ends = [', ', ';', '. '].map((c) => t.indexOf(c, at)).filter((i) => i >= 0); return t.slice(b + 1, ends.length ? Math.min(...ends) : t.length); };
const near = (text, at) => new Set(words(clauseAt(text, at)).map(stem).filter((w) => w.length >= 4 && !DIRECTION.test(w)));
function sameMeasure(num, own, line) {
  if (!num.percent && !num.times) return true;
  const claim = String(own.f.claim || '');
  const hit = findNumbers(claim).find((x) => x.value === own.value);
  if (!hit) return true;
  const theirs = near(claim, hit.at);
  return [...near(line, num.at)].some((w) => theirs.has(w));
}

// Production is fine as a stage changes reach ("before changes reached production", "production-like").
// It is not fine as something you ran, supported, released to or kept up.
const PROD_OK = /\b(?:before|prior to|ahead of)\s+(?:\w+\s+){0,3}?(?:to\s+)?production\b|\breach(?:ed|es|ing)?\s+production\b|\bproduction-like\b|\bnon-production\b|\bpre-production\b/gi;
const PROD_BAD = [
  /\b(keep|keeps|keeping|kept|operat\w*|support\w*|own\w*|deploy\w*|releas\w*|promot\w*|push\w*|shipp?\w*|run|runs|running|ran|maintain\w*|manag\w*|monitor\w*|resolv\w*|handl\w*|troubleshoot\w*|provid\w*|administ\w*)\b[^.;]{0,60}?\bproduction\b/i,
  /\bproduction\s+(support|incidents?|issues?|outages?|systems?|clusters?|environments?|operations|servers?|traffic|deployments?|on-?call|workloads?|services?|database|releases?|users?)\b/i,
  /\bprod\b/i, /\bin production\b/i, /\blive\s+(?:[\w-]+\s+){0,2}?(systems?|clusters?|traffic|environments?|services?|sites?|users?|customers?)\b/i,
  /\bcustomer-facing\b/i, /\bon-?call\b/i,
];
const prodClaimIn = (text) => { const t = String(text).replace(PROD_OK, ' '); return PROD_BAD.some((re) => re.test(t)); };
const PIPELINE = /\b(built|build|builds|building|created|creat\w+|designed|design\w*|architected|developed|develop\w*|engineered|set up|stood up|wrote|writ\w+|authored|implemented|implement\w*|configured|configur\w+|automated|own\w*)\b[^.;]{0,40}?\bpipelines?\b/i;

// Where a verb of the line stands: the first word, after . ; : or a comma, after a joining word, or after an -ly adverb.
/** True when the role named at `at` belongs to someone else ("with a team lead"), not the person ("promoted to team lead"). */
function someoneElse(text, at) {
  const before = text.slice(0, at);
  return /\b(?:with|to|for|by|from)\s+$/i.test(before) && !/\b(?:promoted|stepped up|moved up|rose|advanced|appointed|named|elected|became)\s+(?:\w+\s+){0,2}(?:to|as)\s+$/i.test(before);
}
const JOINERS = new Set(['and', 'then', 'or', 'who', 'that', '&', 'also', 'while', 'to', 'by', 'when', 'later', 'before', 'after', 'plus', 'which', 'as']);
// Ownership words that verbLevel reads as nouns ("their own scripts"); in a verb slot they are verbs.
const SLOT_ONLY = { own: 3, owns: 3, design: 3, designs: 3, direct: 3, directs: 3, head: 3, heads: 3 };

/**
 * Checks one line: { text, factIds } against the confirmed facts (Map id -> fact). The first cited
 * fact is the line's main task: its numbers are the only ones a bullet may use (so a metric can't
 * be moved onto other work), and its verb ceiling caps every verb in the line. `primaryId` pins
 * the main fact from the plan, whatever order the writer listed them in. `excludedPhrases` are
 * the words your exclusions rule out anywhere on the page.
 */
export function checkBullet(bullet, facts, { excluded = new Set(), excludedPhrases = [], maxWords = 25, summary = false, primaryId = null, gapTerms = [], vocab = DEFAULT_VOCAB } = {}) {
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
  // Two or three facts in one bullet is normal (one task, its tool, its result); four or more usually means two tasks.
  if (!summary && cited.length > 3) flags.push('rests on four or more facts');
  const factText = (f) => `${f.claim} ${f.source?.quote || ''} ${(f.variants || []).join(' ')}`;
  const factWords = (fs) => new Set(fs.flatMap((f) => words(factText(f)).map(bare)));
  const citedWords = factWords(cited);
  const lemmasOf = (fs) => new Set([...factWords(fs)].map(lemma));
  const citedLemmas = lemmasOf(cited);

  const n = words(text).length;
  if (n > maxWords) errors.push(`${n} words; the limit is ${maxWords}`);

  // Numbers: the main fact's (any cited fact's, in the summary), same unit and measure, never rounded up or loosened.
  const owners = summary ? cited : [primary];
  for (const num of findNumbers(text)) {
    if (num.magnitude) { errors.push(`"${num.raw}" is a size the cited facts don't state as a number`); continue; }
    const own = owners.flatMap((f) => (f.numbers || []).map((x) => ({ ...x, f }))).find((x) => x.value === num.value && sameUnit(num, x, text) && sameMeasure(num, x, text));
    if (!own) {
      const other = cited.find((f) => !owners.includes(f) && (f.numbers || []).some((x) => x.value === num.value));
      const sameValue = owners.flatMap((f) => f.numbers || []).find((x) => x.value === num.value);
      errors.push(other ? `"${num.raw}" belongs to ${other.id}, not to this bullet's main task (${primary.id})`
        : sameValue ? `"${num.raw}" counts or measures something else here; ${primary.id}'s ${num.value} is ${sameValue.unit}` : `"${num.raw}" is not in the cited facts`);
      continue;
    }
    if (num.atLeast && !own.atLeast) errors.push(`"${num.raw}" claims more than ${own.f.id} says (exactly ${own.value})`);
    if (own.estimate && !num.hedged) errors.push(`"${num.raw}" must be hedged (about, roughly, ~): ${own.f.id} is an estimate`);
  }
  const low = text.toLowerCase();
  for (const w of MAGNITUDE_WORDS) {
    if (new RegExp(`\\b${esc(w)}\\b`).test(low) && !cited.some((f) => new RegExp(`\\b${esc(w)}\\b`, 'i').test(f.claim))) errors.push(`"${w}" states a size the cited facts don't`);
  }

  // Tools: named in a cited fact, or a broader term for one; never an excluded tool, in any form.
  const allowed = new Set();
  // A tool the person's own words name counts too ("documented in Excel"), not only the fact's tool tags.
  const named = (f) => [...(f.tools || []), ...namedTools(f, vocab)];
  for (const f of cited) for (const t of named(f)) { allowed.add(t); for (const b of vocab.broader[t] || []) allowed.add(b); }
  const toolAt = new Set();
  for (const t of findTools(text, vocab)) {
    for (let i = t.at; i < t.at + t.surface.length; i++) toolAt.add(i);
    if (excluded.has(t.canon)) errors.push(`${t.surface} is excluded: you don't claim it`);
    else if (!allowed.has(t.canon)) errors.push(`${t.surface} is not in the cited facts`);
  }
  // "Dockerized", "My SQL", "docker-compose": an excluded tool's name inside other words still counts.
  const flatText = flat(text);
  for (const canon of excluded) {
    for (const f of vocab.aliases[canon] || [canon]) {
      if (flat(f).length >= 4 && flatText.includes(flat(f)) && !errors.some((e) => e.includes('excluded'))) errors.push(`"${f}" is excluded: you don't claim it`);
    }
  }
  for (const p of excludedPhrases) {
    if (!p || flat(p).length < 3) continue;
    if (phraseIn(text, p)) errors.push(`uses "${p}", which your exclusions rule out`);
  }
  for (const g of gapTerms) if (new RegExp(`(?<![\\w#+])${esc(g)}(?![\\w#+])`, 'i').test(text)) errors.push(`"${g}" is a gap: no fact backs it`);
  // Names: a capitalised word mid-sentence (a product, a tool, an employer) must come from a cited fact.
  const sentenceStart = (i) => { const before = text.slice(0, i).trimEnd(); return !before || /[.;:!?]$/.test(before); };
  for (const m of text.matchAll(/(?<![\w#+.-])[A-Z][\w#+.-]*[A-Za-z0-9#+]/g)) {
    const w = m[0];
    if (sentenceStart(m.index) || toolAt.has(m.index) || COMMON_CAPS.has(w)) continue;
    if (citedWords.has(bare(w)) || cited.some((f) => factText(f).includes(w))) continue;
    errors.push(`"${w}" is a name the cited facts don't mention`);
  }

  // Verbs, in every slot and tense. A bullet's verbs are capped by its main fact; a summary verb above the
  // lowest cited ceiling must be a word a cited fact with that ceiling uses. Elsewhere in the line a
  // strong word is accepted only if a cited fact uses it ("features migrated from C#").
  const minCeiling = Math.min(...cited.map((f) => f.verbCeiling || 1));
  const ceiling = summary ? minCeiling : primary.verbCeiling;
  const ws = words(text);
  const ROLE = /\b(?:as|the|a|an|sole|primary|team|tech|technical|test|qa|project|shift)\s+(?:[\w-]+\s+){0,3}?(lead|manager|owner|architect|head|point of contact|go-to|champion|approver|gatekeeper)\b/gi;
  const roles = [...text.matchAll(ROLE)].map((m) => ({ w: m[0], end: m.index + m[0].length, other: someoneElse(text, m.index) && !/^\s*(?:role|position|seat|title)\b/i.test(text.slice(m.index + m[0].length)) }));
  const othersEnd = new Set(roles.filter((r) => r.other).map((r) => r.end));
  const levels = ws.map((w, i) => {
    const prevRaw = ws[i - 1] || '';
    const prev = bare(prevRaw);
    const slot = i === 0 || /[,.;:]$/.test(prevRaw) || JOINERS.has(prev) || (/ly$/.test(prev) && (i === 1 || /[,.;:]$/.test(ws[i - 2] || '') || JOINERS.has(bare(ws[i - 2] || ''))));
    const word = w.replace(/[^A-Za-z-]/g, '');
    // "a team lead", "the tech lead": a person, not the verb (claiming the role itself is caught below).
    const noun = /^lead$/i.test(word) && othersEnd.has(text.indexOf(w, ws.slice(0, i).join(' ').length) + word.length);
    const level = noun ? undefined : verbLevel(word) ?? (slot ? SLOT_ONLY[word.toLowerCase()] : undefined);
    return { w: word, slot, level, prev, next: bare(ws[i + 1] || '') };
  });
  const first = levels[0];
  if (!summary && first && first.level == null) flags.push(`starts with "${first.w}", which the verb list doesn't rate: check it claims no more than the fact`);
  const roleClaims = [];
  if (/\bsign(?:ed|s|ing)?[\s-]+off\b/i.test(text)) roleClaims.push({ w: 'signed off', level: 3, slot: true });
  // "reviewed coverage with an SME or team lead": that lead is someone else. "Shift lead", "promoted to team lead": the person's own role.
  for (const r of roles) if (!r.other) roleClaims.push({ w: r.w, level: 3, slot: true });
  for (const v of [...levels, ...roleClaims]) {
    if (v.level == null || v.level <= ceiling) continue;
    const used = citedWords.has(bare(v.w));
    if (!v.slot && used) continue; // a fact's own descriptive word
    // A result clause the fact itself states (", cutting repeat defects by roughly 25%").
    if (v.slot && v !== levels[0] && /ing$/i.test(v.w) && citedLemmas.has(lemma(v.w))) continue;
    // The main fact's own result clause, word for word (", which cut repeat defects by roughly 25%"): the
    // work did it, as the fact says. Only ", which" after the line's own task, only the main fact, only
    // a doing or making verb, and the whole clause must match: never someone else's action or another result.
    if (v.slot && v !== levels[0] && v.prev === 'which' && v.level <= 2 && resultClauseOf(text, v.w, primary)) continue;
    // The word used the way the person's own words use it ("migrated Java systems", "deployed versions").
    if (v.slot && v !== levels[0] && v.level <= 2 && v.next && !STOP_UNIT.has(v.next) && !JOINERS.has(v.next) && !/^(?:a|an|the)$/.test(v.next)
      && (summary ? cited : [primary]).some((f) => new RegExp(`(?<!\\b(?:who|that|which|team|they|we|i)\\s)\\b${esc(v.w)}\\s+${esc(v.next)}(?![\\w#+])`, 'i').test(f.claim || ''))) continue;
    if (summary && v.slot && cited.some((f) => (f.verbCeiling || 1) >= v.level && lemmasOf([f]).has(lemma(v.w)))) continue;
    errors.push(`"${v.w.toLowerCase()}" claims more ownership than ${summary ? 'the cited facts support' : `${primary.id} supports`} (at most "${VERBS[ceiling][0]}"-level verbs)`);
    break;
  }

  // Phrasing: banned words, this fact's forbidden phrasings, production you didn't run, pipelines you didn't build.
  for (const b of BANNED) if (low.includes(b)) errors.push(`uses "${b}"`);
  for (const f of cited) for (const p of f.forbid || []) if (phraseIn(text, p)) errors.push(`uses "${p}", which ${f.id} rules out`);
  if (prodClaimIn(text) && !cited.some((f) => prodClaimIn(f.claim) || prodClaimIn(f.source?.quote || ''))) errors.push('says you ran, released to or supported production; the cited facts don\'t');
  else if (/(?<![\w-])production\b/i.test(text.replace(PROD_OK, ' '))) flags.push('mentions production');
  if (PIPELINE.test(text) && !cited.some((f) => PIPELINE.test(f.claim) || PIPELINE.test(f.source?.quote || ''))) errors.push('claims you built or wrote a pipeline; the cited facts don\'t');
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
