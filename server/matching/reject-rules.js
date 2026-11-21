// Instant-reject rules: each hides a job before scoring, with a plain-English reason. They are
// settings, not code: <data>/settings.json "rejectRules" switches each on or off and edits its
// threshold (server/config.js loads and validates them). All are on by default.
// Pure module: callers pass the resolved settings in, so the engine never reads files.
import { extractRequirements } from './requirements.js';

const LEVELS = {
  senior: /\b(senior|sr)\b\.?/i,
  lead: /\blead\b(?!\s+(generation|gen|time|qualification))/i,
  staff: /\bstaff\s+(\w+\s+){0,2}(engineer|sre|sdet|developer|analyst|administrator)\b/i,
  principal: /\bprincipal\b/i,
};
const CHIP_TERMS = /\b(rtl|eda|asic|fpga|vlsi|verilog|systemverilog|uvm|dft|silicon|semiconductor|tape-?out|physical design|design verification|firmware|embedded|hardware (design|engineer|engineering|verification|validation))\b/gi;
// Requirements alone only count design-engineering skills: a support role at a semiconductor
// distributor mentions "semiconductor" and "embedded products" without being chip design.
const CHIP_DESIGN_TERMS = /\b(rtl|asic|fpga|vlsi|verilog|systemverilog|uvm|dft|tape-?out|physical design|design verification)\b/gi;
const SOC = /\bSoC\b/; // case-sensitive: "SOC Analyst" is a security role
const LANG = 'spanish|portuguese|french|mandarin|cantonese|german|japanese|korean|vietnamese|arabic|hindi';
const LANG_TITLE = new RegExp(`\\b(bilingual|${LANG})\\b`, 'i');
const LANG_LINE = new RegExp(`\\b(bilingual|multilingual)\\b|\\b(fluen\\w*|proficien\\w*|speak\\w*|spoken|written|conversational)\\b[^.]{0,40}\\b(${LANG})\\b|\\b(${LANG})\\b[^.]{0,40}\\b(fluen\\w*|proficien\\w*|speak\\w*|spoken|written|conversational|required)\\b`, 'i');
const OPTIONAL = /\b(helpful|not required|an asset|optional|a plus|preferred|nice to have|bonus|advantage\w*|desirable|beneficial)\b/i;
const MAINFRAME = /\b(mainframe|z\/?os|cobol|jcl|cics|as\/?400|iseries)\b/i;
const MAX_SANE_YEARS = 25; // "founded 75 years ago" is not an ask

const quote = (s, n = 90) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return `"${t.length > n ? `${t.slice(0, n - 1)}…` : t}"`;
};

export const REJECT_RULES = [
  {
    id: 'seniority',
    name: 'Seniority',
    defaults: { enabled: true, levels: ['senior', 'lead', 'staff', 'principal'] },
    problems: (c) => (Array.isArray(c.levels) && c.levels.length && c.levels.every((l) => l in LEVELS)
      ? []
      : [`rejectRules.seniority.levels must be a non-empty list drawn from ${Object.keys(LEVELS).join(', ')} (got ${JSON.stringify(c.levels)})`]),
    test: ({ title }, c) => {
      for (const level of c.levels) {
        const m = title.match(LEVELS[level]);
        if (m) return `title says "${m[0].trim()}"`;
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
      const inTitle = title.match(CHIP_TERMS) || title.match(SOC);
      if (inTitle) return `title says "${inTitle[0]}"`;
      const terms = new Set();
      for (const r of requiredLines) {
        for (const m of r.text.matchAll(CHIP_DESIGN_TERMS)) terms.add(m[0].toLowerCase());
      }
      return terms.size >= 2 ? `requirements ask for ${[...terms].slice(0, 3).join(', ')}` : null;
    },
  },
  {
    id: 'yearsAbove',
    name: 'Years asked',
    defaults: { enabled: true, max: 5 },
    problems: (c) => (Number.isInteger(c.max) && c.max >= 0 && c.max <= 40 ? [] : [`rejectRules.yearsAbove.max must be a whole number from 0 to 40 (got ${JSON.stringify(c.max)})`]),
    test: ({ required }, c) => {
      const asked = Math.max(0, ...required.map((r) => r.years || 0).filter((y) => y <= MAX_SANE_YEARS));
      return asked > c.max ? `${asked} years required, your limit is ${c.max}` : null;
    },
  },
  {
    id: 'secondLanguage',
    name: 'Second language',
    defaults: { enabled: true },
    problems: () => [],
    test: ({ title, requiredLines }) => {
      const t = title.match(LANG_TITLE);
      if (t) return `title says "${t[0]}"`;
      const line = requiredLines.find((r) => LANG_LINE.test(r.text) && !OPTIONAL.test(r.text));
      return line ? quote(line.text) : null;
    },
  },
  {
    id: 'mainframe',
    name: 'Mainframe',
    defaults: { enabled: true },
    problems: () => [],
    test: ({ title, requiredLines }) => {
      const t = title.match(MAINFRAME);
      if (t) return `title says "${t[0]}"`;
      const line = requiredLines.find((r) => MAINFRAME.test(r.text) && !OPTIONAL.test(r.text));
      return line ? quote(line.text) : null;
    },
  },
];

const deepFreeze = (o) => Object.freeze(Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'object' && v ? Object.freeze(Array.isArray(v) ? [...v] : { ...v }) : v])));
export const DEFAULT_REJECT_RULES = deepFreeze(Object.fromEntries(REJECT_RULES.map((r) => [r.id, r.defaults])));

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
      if (!(key in rule.defaults)) out.push(`rejectRules.${id}.${key} is not a setting of this rule`);
    }
    if ('enabled' in cfg && typeof cfg.enabled !== 'boolean') out.push(`rejectRules.${id}.enabled must be true or false (got ${JSON.stringify(cfg.enabled)})`);
    out.push(...rule.problems({ ...rule.defaults, ...cfg }));
  }
  return out;
}

/** Defaults with the raw settings merged per rule. Call rejectRuleProblems first. */
export function resolveRejectRules(raw = {}) {
  return Object.fromEntries(REJECT_RULES.map((r) => [r.id, { ...r.defaults, ...(raw?.[r.id] || {}) }]));
}

/**
 * Rules that fire for a job. `requirements` are the ones the engine scores with; language and
 * mainframe asks often name no skill, so required lines are also re-read with keepOther.
 * @returns {{ id: string, reason: string }[]}
 */
export function rejectReasons(job, requirements, rules = DEFAULT_REJECT_RULES) {
  const ctx = {
    title: String(job.title || ''),
    required: requirements.filter((r) => r.required),
    requiredLines: extractRequirements(job.description || '', { keepOther: true }).filter((r) => r.required),
  };
  const out = [];
  for (const rule of REJECT_RULES) {
    const cfg = rules[rule.id];
    if (!cfg?.enabled) continue;
    const detail = rule.test(ctx, cfg);
    if (detail) out.push({ id: rule.id, reason: `${rule.name}: ${detail}` });
  }
  return out;
}
