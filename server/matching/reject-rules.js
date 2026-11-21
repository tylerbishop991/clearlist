// Instant-reject rules: each hides a job before scoring, with a plain-English reason. They are
// settings, not code: <data>/settings.json "rejectRules" switches each on or off and edits its
// threshold (server/config.js loads and validates them). All are on by default.
// Pure module: callers pass the settings in, so the engine never reads files.
//
// Titles often carry a location, company or programme after a dash, comma or bracket
// ("IT Support - Senior Living Community", "QA Analyst - Principal Financial Group",
// "Desktop Support - Silicon Valley"), so seniority and chip terms are read from the ROLE part
// of the title only: the text before the first " - ", " | ", "," or "(".
import { extractRequirements } from './requirements.js';

const LEVELS = {
  senior: /\b(senior|sr|snr)\b/i,
  // "Lead" as a role word, not a verb or a programme ("Lead the Way", "Lead Generation").
  lead: /\blead\b(?!\s+(the|a|an|our|generation|gen|time|qualification)\b)/i,
  // "Staff" as a level before a technical role, not "Staff Augmentation" or "Staff Accountant".
  staff: /\bstaff\s+(?!augmentation|accountant|accounting|nurse|physician|pharmacist|schedul)(\w+\s+){0,3}?(engineer|sre|sdet|developer|analyst|administrator|architect)\b/i,
  principal: /\bprincipal\b/i,
};
const LEVEL_WORD = { senior: /\b(senior|sr|snr)\b/i, lead: /\blead\b/i, staff: /\bstaff\b/i, principal: /\bprincipal\b/i };
// A title part after a separator that is ONLY a level ("QA Engineer, Senior", "Support - Lead",
// "Analyst (Senior)", "Support - Senior Analyst") still sets the level; "Senior Living Community" does not.
const ROLE_NOUN = '(analyst|engineer|specialist|technician|developer|administrator|tester|associate|level|role)';
const levelSuffix = (word) => new RegExp(`^\\s*${word}\\s*(${ROLE_NOUN}\\s*)?\\)?\\s*$`, 'i');
const LEVEL_SUFFIX = { senior: levelSuffix('(senior|sr\\.?|snr)'), lead: levelSuffix('lead'), staff: levelSuffix('staff'), principal: levelSuffix('principal') };
// Chip-design work. "Embedded", "firmware" and "EDA" alone are not enough: IT teams, firmware QA
// and EDA-tool support roles use them too.
const CHIP_DESIGN = /\b(rtl|asic|fpga|vlsi|verilog|systemverilog|uvm|dft|tape-?out|physical design|design verification|silicon (design|validation|verification|engineer\w*)|hardware (design|verification) engineer\w*)\b/i;
const CHIP_DESIGN_ALL = new RegExp(CHIP_DESIGN.source, 'gi');
const SOC = /\bSoC\b/; // case-sensitive: "SOC Analyst" is a security role
const LANG = 'spanish|portuguese|french|mandarin|cantonese|german|japanese|korean|vietnamese|arabic|hindi';
// In a title the language must be about speaking it: "Spanish Fork, UT" and "French Polynesia" are
// places. A part that is only the language ("Help Desk (Spanish)", "Support - Japanese") counts,
// as does a role that starts with it ("Mandarin Support Engineer").
const LANG_TITLE = new RegExp(`\\bbilingual\\b|\\b(${LANG})[- ](speaking|speaker|fluency|fluent|language|required)\\b|\\b(fluent|speaking)\\s+(in\\s+)?(${LANG})\\b|^\\s*(${LANG})\\s+(support|help ?desk|service ?desk|technical)\\b`, 'i');
const LANG_ONLY = new RegExp(`^\\s*(${LANG})\\s*\\)?\\s*$`, 'i');
const LANG_LINE = new RegExp(`\\b(bilingual|multilingual)\\b|\\b(fluen\\w*|proficien\\w*|speak\\w*|spoken|written|conversational)\\b[^.]{0,40}\\b(${LANG})\\b|\\b(${LANG})\\b[^.]{0,40}\\b(fluen\\w*|proficien\\w*|speak\\w*|spoken|written|conversational|required)\\b`, 'i');
// Wording that makes an ask optional or welcoming rather than required.
const OPTIONAL = /\b(helpful|not required|an asset|optional|plus|preferred|nice to have|bonus|advantage\w*|desirable|beneficial|encouraged|welcome\w*|valued|ideally)\b/i;
const MAINFRAME = /\b(mainframe|z\/?os|cobol|jcl|cics|as\/?400|iseries)\b/i;
// Moving away from the mainframe is modernisation work, not a mainframe job.
const MAINFRAME_EXIT = /\b(off the mainframe|migrat\w* (off|away from|from) (the )?mainframe|moderni[sz]\w* (of )?(the |our )?mainframe|mainframe (retirement|decommission\w*|sunset\w*))\b/i;
// Years only count when they are an experience ask: "for over 10 years, Acme has ..." and
// "401k after 7 years of service" are not.
const YEARS_NUM = /(\d{1,2})\s*(?:\+|plus)?\s*(?:(?:-|to)\s*\d{1,2}\s*\+?\s*)?(?:years?|yrs?)\b/gi;
const YEARS_NOT_ASK = /^\s*(of service|ago|old|in business|of history|of age)\b/i;
const YEARS_AFTER_ASK = /^\s*(of\s+)?(\S+\s+){0,3}?(required|in|working|supporting|developing|building|managing|with|as|using|administ\w*|testing|support|development|engineering|programming|automation)\b/i;
const YEARS_BEFORE_ASK = /\b(minimum|min\.?|at least)\s*(of\s*)?$/i;
const MAX_SANE_YEARS = 25;

const SEPARATOR = /\s+[-–—|]\s+|,|\(/;
const roleOf = (title) => String(title || '').split(SEPARATOR)[0];
const suffixesOf = (title) => String(title || '').split(SEPARATOR).slice(1);
const quote = (s, n = 90) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return `"${t.length > n ? `${t.slice(0, n - 1)}…` : t}"`;
};

/**
 * Years of experience a line asks for, ignoring asks marked optional in their own clause
 * ("...; ISTQB is a plus" leaves "8+ years" required). Two asks joined by "or" ("7 years ... OR
 * 3 years with a degree") are alternatives, so the lower counts; otherwise the highest.
 */
export function yearsAsked(text) {
  const t = String(text);
  const asks = [];
  for (const m of t.matchAll(YEARS_NUM)) {
    const y = Number(m[1]);
    const end = m.index + m[0].length;
    const after = t.slice(end).split(/[.;,]/)[0];
    const before = t.slice(0, m.index).split(/[.;,]/).at(-1);
    if (y > MAX_SANE_YEARS || YEARS_NOT_ASK.test(after)) continue;
    const isAsk = /\b(experience|exp)\b/i.test(after.slice(0, 70)) || YEARS_BEFORE_ASK.test(before) || YEARS_AFTER_ASK.test(after);
    if (!isAsk || OPTIONAL.test(before) || OPTIONAL.test(after)) continue;
    asks.push({ y, start: m.index, end });
  }
  if (!asks.length) return null;
  for (let i = 1; i < asks.length; i++) {
    if (/^[^.;]{0,80}\bor\b[^.;]{0,20}$/i.test(t.slice(asks[i - 1].end, asks[i].start))) return Math.min(asks[i - 1].y, asks[i].y);
  }
  return Math.max(...asks.map((a) => a.y));
}

export const REJECT_RULES = [
  {
    id: 'seniority',
    name: 'Seniority',
    defaults: { enabled: true, levels: ['senior', 'lead', 'staff', 'principal'] },
    problems: (c) => (Array.isArray(c.levels) && c.levels.length && c.levels.every((l) => Object.hasOwn(LEVELS, l))
      ? []
      : [`rejectRules.seniority.levels must be a non-empty list drawn from ${Object.keys(LEVELS).join(', ')} (got ${JSON.stringify(c.levels)})`]),
    test: ({ role, suffixes }, c) => {
      for (const level of c.levels) {
        if (LEVELS[level].test(role)) return `title says "${role.match(LEVEL_WORD[level])[0]}"`;
        const s = suffixes.find((p) => LEVEL_SUFFIX[level].test(p));
        if (s) return `title says "${s.match(LEVEL_WORD[level])[0]}"`;
      }
      return null;
    },
  },
  {
    id: 'chipHardware',
    name: 'Chip or hardware engineering',
    defaults: { enabled: true },
    problems: () => [],
    test: ({ title, requiredLines }) => {
      // The whole title: chip-design terms are specific enough that a part after a comma counts.
      const inTitle = title.match(CHIP_DESIGN) || title.match(SOC);
      if (inTitle) return `title says "${inTitle[0]}"`;
      const terms = new Set();
      for (const r of requiredLines) {
        for (const m of r.text.matchAll(CHIP_DESIGN_ALL)) terms.add(m[0].toLowerCase());
      }
      return terms.size >= 2 ? `requirements ask for ${[...terms].slice(0, 3).join(', ')}` : null;
    },
  },
  {
    id: 'yearsAbove',
    name: 'Years asked',
    defaults: { enabled: true, max: 5 },
    problems: (c) => (Number.isInteger(c.max) && c.max >= 0 && c.max <= 40 ? [] : [`rejectRules.yearsAbove.max must be a whole number from 0 to 40 (got ${JSON.stringify(c.max)})`]),
    // Lines in a requirements section, judged clause by clause (yearsAsked ignores optional clauses).
    test: ({ required, sectionLines }, c) => {
      const lines = [...required, ...sectionLines];
      let worst = null;
      for (const r of lines) {
        const y = yearsAsked(r.text);
        if (y !== null && (!worst || y > worst.y)) worst = { y, text: r.text };
      }
      return worst && worst.y > c.max ? `${worst.y} years required, your limit is ${c.max}` : null;
    },
  },
  {
    id: 'secondLanguage',
    name: 'Second language',
    defaults: { enabled: true },
    problems: () => [],
    test: ({ title, role, suffixes, requiredLines }) => {
      const t = role.match(LANG_TITLE) || title.match(LANG_TITLE) || suffixes.map((p) => p.match(LANG_ONLY)).find(Boolean);
      if (t) return `title says "${t[0].replace(/[()]/g, '').trim()}"`;
      const line = requiredLines.find((r) => LANG_LINE.test(r.text) && !OPTIONAL.test(r.text));
      return line ? quote(line.text) : null;
    },
  },
  {
    id: 'mainframe',
    name: 'Mainframe',
    defaults: { enabled: true },
    problems: () => [],
    test: ({ role, requiredLines }) => {
      const t = role.match(MAINFRAME);
      if (t) return `title says "${t[0]}"`;
      const line = requiredLines.find((r) => MAINFRAME.test(r.text) && !OPTIONAL.test(r.text) && !MAINFRAME_EXIT.test(r.text));
      return line ? quote(line.text) : null;
    },
  },
];

const freezeRule = (o) => Object.freeze(Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Array.isArray(v) ? Object.freeze([...v]) : v])));
for (const r of REJECT_RULES) r.defaults = freezeRule(r.defaults);
Object.freeze(REJECT_RULES);
export const DEFAULT_REJECT_RULES = Object.freeze(Object.fromEntries(REJECT_RULES.map((r) => [r.id, r.defaults])));

/** Problems with a raw "rejectRules" settings value (undefined means all defaults). */
export function rejectRuleProblems(raw) {
  if (raw === undefined) return [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return ['rejectRules must be an object'];
  const known = new Map(REJECT_RULES.map((r) => [r.id, r]));
  const out = [];
  for (const [id, cfg] of Object.entries(raw)) {
    const rule = known.get(id);
    if (!rule) { out.push(`rejectRules.${id} is not a known rule (known: ${[...known.keys()].join(', ')})`); continue; }
    if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) { out.push(`rejectRules.${id} must be an object`); continue; }
    for (const key of Object.keys(cfg)) {
      if (!Object.hasOwn(rule.defaults, key)) out.push(`rejectRules.${id}.${key} is not a setting of this rule`);
    }
    if (Object.hasOwn(cfg, 'enabled') && typeof cfg.enabled !== 'boolean') out.push(`rejectRules.${id}.enabled must be true or false (got ${JSON.stringify(cfg.enabled)})`);
    out.push(...rule.problems({ ...rule.defaults, ...cfg }));
  }
  return out;
}

/**
 * Defaults with the given settings merged per rule; a rule left out keeps its defaults.
 * Returns fresh objects and arrays, so callers can never change the defaults.
 */
export function resolveRejectRules(raw = {}) {
  return Object.fromEntries(REJECT_RULES.map((r) => {
    const merged = { ...r.defaults, ...(raw?.[r.id] || {}) };
    return [r.id, Object.fromEntries(Object.entries(merged).map(([k, v]) => [k, Array.isArray(v) ? [...v] : v]))];
  }));
}

/**
 * Rules that fire for a job. `requirements` are the ones the engine scores with; language and
 * mainframe asks often name no skill, so required lines are also re-read with keepOther.
 * `rules` may be partial: a rule left out uses its defaults.
 * @returns {{ id: string, reason: string }[]}
 */
export function rejectReasons(job, requirements, rules = DEFAULT_REJECT_RULES) {
  const resolved = resolveRejectRules(rules);
  const title = String(job.title || '');
  let all;
  const ctx = {
    title,
    role: roleOf(title),
    suffixes: suffixesOf(title),
    required: requirements.filter((r) => r.required),
    requiredLines: (all = extractRequirements(job.description || '', { keepOther: true })).filter((r) => r.required),
    sectionLines: all.filter((r) => r.inRequiredSection),
  };
  const out = [];
  for (const rule of REJECT_RULES) {
    const cfg = resolved[rule.id];
    if (!cfg.enabled) continue;
    const detail = rule.test(ctx, cfg);
    if (detail) out.push({ id: rule.id, reason: `${rule.name}: ${detail}` });
  }
  return out;
}
