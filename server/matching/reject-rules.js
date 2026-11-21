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
  senior: /\b(senior|sr)\b/i,
  // "Lead" as a role word, not a verb or a programme ("Lead the Way", "Lead Generation").
  lead: /\blead\b(?!\s+(the|a|an|our|generation|gen|time|qualification)\b)/i,
  staff: /\bstaff\s+((software|site reliability|data|platform|systems|cloud|security|qa|test|infrastructure)\s+)?(engineer|sre|sdet|developer)\b/i,
  principal: /\bprincipal\b/i,
};
const LEVEL_WORD = { senior: /\b(senior|sr)\b/i, lead: /\blead\b/i, staff: /\bstaff\b/i, principal: /\bprincipal\b/i };
// Chip-design work. "Embedded", "firmware" and "EDA" alone are not enough: IT teams, firmware QA
// and EDA-tool support roles use them too.
const CHIP_DESIGN = /\b(rtl|asic|fpga|vlsi|verilog|systemverilog|uvm|dft|tape-?out|physical design|design verification|silicon (design|validation|verification|engineer\w*)|hardware (design|verification) engineer\w*)\b/i;
const CHIP_DESIGN_ALL = new RegExp(CHIP_DESIGN.source, 'gi');
const SOC = /\bSoC\b/; // case-sensitive: "SOC Analyst" is a security role
const LANG = 'spanish|portuguese|french|mandarin|cantonese|german|japanese|korean|vietnamese|arabic|hindi';
// In a title the language must be about speaking it: "Spanish Fork, UT" and "French Polynesia" are places.
const LANG_TITLE = new RegExp(`\\bbilingual\\b|\\b(${LANG})[- ](speaking|speaker|fluency|fluent|language|required)\\b|\\b(fluent|speaking)\\s+(in\\s+)?(${LANG})\\b`, 'i');
const LANG_LINE = new RegExp(`\\b(bilingual|multilingual)\\b|\\b(fluen\\w*|proficien\\w*|speak\\w*|spoken|written|conversational)\\b[^.]{0,40}\\b(${LANG})\\b|\\b(${LANG})\\b[^.]{0,40}\\b(fluen\\w*|proficien\\w*|speak\\w*|spoken|written|conversational|required)\\b`, 'i');
// Wording that makes an ask optional or welcoming rather than required.
const OPTIONAL = /\b(helpful|not required|an asset|optional|plus|preferred|nice to have|bonus|advantage\w*|desirable|beneficial|encouraged|welcome\w*|valued|ideally)\b/i;
const MAINFRAME = /\b(mainframe|z\/?os|cobol|jcl|cics|as\/?400|iseries)\b/i;
// Moving away from the mainframe is modernisation work, not a mainframe job.
const MAINFRAME_EXIT = /\b(migrat\w*|moderni[sz]\w*|off the mainframe|decommission\w*|retir\w*|sunset\w*|replac\w*)\b/i;
// Years only count when they are years OF EXPERIENCE: "for over 10 years, Acme has ..." and
// "401k after 7 years of service" are not asks.
const YEARS_ASK = /(\d{1,2})\s*\+?\s*(?:(?:-|to)\s*\d{1,2}\s*\+?\s*)?years?(?:'|’)?\s+(?!of service\b|ago\b|old\b)(?:of\s+)?(?:experience|exp|professional|hands-on|relevant|related|progressive|industry|in|working|supporting|developing|building|managing|with|as|using|administering|testing)\b/gi;
const MAX_SANE_YEARS = 25;

const roleOf = (title) => String(title || '').split(/\s+[-–—|]\s+|,|\(/)[0];
const quote = (s, n = 90) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return `"${t.length > n ? `${t.slice(0, n - 1)}…` : t}"`;
};

/** Years of experience a line asks for. "7 years ... OR 3 years ..." asks for the lower. */
export function yearsAsked(text) {
  const found = [...String(text).matchAll(YEARS_ASK)].map((m) => Number(m[1])).filter((y) => y <= MAX_SANE_YEARS);
  if (!found.length) return null;
  return /\bor\b/i.test(text) ? Math.min(...found) : Math.max(...found);
}

export const REJECT_RULES = [
  {
    id: 'seniority',
    name: 'Seniority',
    defaults: { enabled: true, levels: ['senior', 'lead', 'staff', 'principal'] },
    problems: (c) => (Array.isArray(c.levels) && c.levels.length && c.levels.every((l) => Object.hasOwn(LEVELS, l))
      ? []
      : [`rejectRules.seniority.levels must be a non-empty list drawn from ${Object.keys(LEVELS).join(', ')} (got ${JSON.stringify(c.levels)})`]),
    test: ({ role }, c) => {
      for (const level of c.levels) {
        if (LEVELS[level].test(role)) return `title says "${role.match(LEVEL_WORD[level])[0]}"`;
      }
      return null;
    },
  },
  {
    id: 'chipHardware',
    name: 'Chip or hardware engineering',
    defaults: { enabled: true },
    problems: () => [],
    test: ({ role, requiredLines }) => {
      const inTitle = role.match(CHIP_DESIGN) || role.match(SOC);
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
    test: ({ required, requiredLines }, c) => {
      const lines = [...required, ...requiredLines].filter((r) => !OPTIONAL.test(r.text));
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
  const ctx = {
    title,
    role: roleOf(title),
    required: requirements.filter((r) => r.required),
    requiredLines: extractRequirements(job.description || '', { keepOther: true }).filter((r) => r.required),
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
