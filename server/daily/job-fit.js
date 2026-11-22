// Summarize the saved match for the job detail view. Scoring stays with the matching engine.
import { findSkills } from '../matching/skills.js';
import { SKILL_NAMES } from '../matching/summary.js';

const APPLICATION_AREAS = /\b(web|mobile)(?:\s*(?:and|&)\s*(web|mobile))?[- ](?:applications?|apps?|testing)\b/gi;
// Direct objects of a testing verb, optionally following other tested surfaces in a list.
// An API *for* a mobile app is not evidence of testing the mobile app itself.
const TESTED_DIRECTLY = /\b(?:tested|testing|validated|validating)\s+(?:(?:(?:REST(?:ful)?\s+)?APIs?|(?:web|mobile)(?:[- ](?:applications?|apps?))?)\s*(?:,\s*(?:and\s*)?|(?:and|&)\s+))*(?:an?\s+|the\s+)?$/i;

function applicationAreas(text, evidenceOnly = false) {
  const areas = new Set();
  for (const hit of text.matchAll(APPLICATION_AREAS)) {
    if (evidenceOnly) {
      const lead = text.slice(0, hit.index).split(/[.;\n]/).at(-1);
      const after = text.slice(hit.index + hit[0].length);
      const testing = TESTED_DIRECTLY.test(lead) || /\btesting$/i.test(hit[0]) || /^\s+(?:testing|validation)\b/i.test(after);
      if (!testing || /\b(?:no|not|never|without)\b/i.test(lead)) continue;
    }
    areas.add(hit[1].toLowerCase());
    if (hit[2]) areas.add(hit[2].toLowerCase());
  }
  return areas;
}

export function jobFit(match, profile) {
  if (!match) return { strengths: [], checks: [] };
  const strings = (values) => Array.isArray(values) && values.every((item) => typeof item === 'string');
  const warnings = strings(match.watch_out) ? match.watch_out : [];
  if (!strings(match.credited_skills) || !strings(match.shown_because) || (match.engine_version != null && !(Number(match.engine_version) >= 3))) {
    return { strengths: [], checks: [...new Set([...warnings, 'Match evidence needs re-checking.'])] };
  }
  const credited = new Set(match.credited_skills);
  const facts = new Map();
  const checks = new Set();
  const separator = ': you have ';
  for (const line of match.shown_because) {
    const index = line.indexOf(separator);
    if (index < 1 || !credited.size) continue;
    const ask = line.slice(0, index).trim();
    const evidence = line.slice(index + separator.length).trim();
    if (!ask || !evidence) continue;
    const key = evidence.replace(/\s+/g, ' ').toLowerCase();
    const strength = facts.get(key) || { evidence, skills: new Set(), asks: new Set() };
    const supported = findSkills(ask).filter((id) => credited.has(id));
    // Credits belong to the whole posting. With more than one possible ID, retain the
    // verified text without guessing which one this particular fact supports.
    if (supported.length === 1) strength.skills.add(SKILL_NAMES[supported[0]]);
    if (supported.length === 1 && supported[0] === 'api-testing' && !/\b(?:or|either|one of|such as|optional|not|without)\b/i.test(ask)) {
      const confirmed = applicationAreas(evidence, true);
      const remaining = [...applicationAreas(ask)].filter((area) => !confirmed.has(area));
      if (remaining.length) checks.add('The employer also asks for ' + remaining.join(' and ') + ' application testing. Your saved example supports the API portion.');
    }
    strength.asks.add(ask);
    facts.set(key, strength);
  }
  const strengths = [...facts.values()].map(({ evidence, skills, asks }) => ({ evidence, skills: [...skills], asks: [...asks] }));
  for (const warning of warnings) {
    const simpleDegree = /^Partial:\s*(?:a\s+)?bachelor['’]?s degree(?:\s+(?:is\s+)?required)?[.!]?$/i.test(warning);
    checks.add(simpleDegree && profile?.hasDegree === false
      ? "The employer requires a bachelor's degree. Your profile does not list a completed degree."
      : warning);
  }
  return { strengths, checks: [...checks] };
}
