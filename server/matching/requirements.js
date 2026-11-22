// Requirement extraction from a job description, without AI. Each requirement keeps its raw text,
// whether it is required or preferred, the canonical skills it names, years asked, and whether any
// one of its skills is enough ("Python, Java or similar").
// The AI extractor planned for phase D returns the same shape, so the engine does not care which ran.
import { findSkills } from './skills.js';
import { decodeEntities } from '../sourcing/normalize.js';

const REQUIRED_HEADING = /\b(requirements?|required|qualifications?|must[- ]haves?|what you('ll| will)? (need|bring|have)|you bring|you have|minimum|basic qualifications|(what|who) we('re| are) looking for|who you are|ideal candidate|skills|certifications|experience|education)\b/i;
const PREFERRED_HEADING = /\b(preferred|nice[- ]to[- ]haves?|bonus|desired|pluses|a plus|good to have|ideally)\b/i;
// Duties, not asks: bullets under these headings are skipped until the next requirement heading.
const DUTIES_HEADING = /^about\b|\b(responsibilit(y|ies|es)|accountabilities|essential functions|what you('ll| will)( be)? (do|doing)|won'?t be doing|duties|day[- ]to[- ]day|the role|overview|how we work|we are|who we are|things we care about|benefits|perks|what we offer)\b/i;
const ASK_START = /^(\d|experience (with|in|using)|knowledge|familiar|proficien|ability|able|strong|solid|deep|excellent|working|hands-on|must|bachelor|associate|master|degree|certified|\w+ (skills|experience) (required|preferred))/i;
const BOILERPLATE = /\b(sponsor\w*|equal opportunity|eeo|accommodat\w*|privacy|disabilit\w*|benefits?|salary|compensation|trademark|fortune 500|#li-)\b|®/i;
const ALTERNATIVE = /\bor\b|\//i;
const EXAMPLES = /\b(?:one of|such as|like)\b|\be\.g\./i;
const YEARS = /(\d{1,2})\s*\+?\s*(?:-|to)?\s*(?:\d{1,2}\s*)?\+?\s*years?/i;
const EDUCATION = /\b(bachelor'?s?|associate'?s?|master'?s?|degree|b\.?s\.?|diploma)\b/i;
// How much of a skill is asked for: "deep expertise" is not met by basic exposure.
const ADVANCED = /\b(expert(ise)?|deep|extensive|advanced|mastery)\b/i;
const INTERMEDIATE = /\b(strong|proficien(t|cy)|solid|in-depth|hands-on)\b/i;
const REQUIREMENT_CUE =/\b(experience|knowledge|familiar(ity)?|proficien(t|cy)|ability|able to|years?|degree|understanding|skills?|comfortable|must|required|requires|expertise|background in|hands-on|working with)\b/i;
const CLEARANCE =/\b(security clearance|secret clearance|top secret|ts\/sci|public trust)\b/i;

// Each clause is required. One complete choice within each clause suffices, e.g.
// "Jira or ServiceNow ticketing" can be satisfied by Jira or by ServiceNow ticketing.
function skillClauses(text, skills) {
  const line = text.replace(/\b(?:ci\/cd|pl\/sql|tcp\/ip|ts\/sci)\b/gi, (name) => name.replace('/', ''))
    .replace(/\band\/or\b/gi, 'or');
  if (skills.length < 2 || (!ALTERNATIVE.test(line) && !EXAMPLES.test(line))) return [ [skills] ];
  const clauses = [];
  for (const clause of line.split(/\b(?:and|with|using|via|including|plus)\b/i)) {
    const hasChoices = ALTERNATIVE.test(clause) || EXAMPLES.test(clause);
    const parts = hasChoices ? clause.split(/,|\bor\b|\//i) : [clause];
    const choices = parts.map(findSkills).filter((ids) => ids.length);
    if (choices.length) clauses.push(choices);
  }
  // A compound skill phrase can span a boundary. Retain every original ask.
  const assigned = new Set(clauses.flat(2));
  const other = skills.filter((id) => !assigned.has(id));
  if (other.length) clauses.push([other]);
  return clauses;
}

/**
 * @param {string} description plain text, one bullet or sentence per line (normalize.stripHtml output)
 * @returns {{ text: string, required: boolean, type: 'skill'|'years'|'education'|'clearance', skills: string[], skillClauses: string[][][], years: number|null, anyOf: boolean }[]}
 */
export function extractRequirements(description, { keepOther = false } = {}) {
  const out = [];
  let required = true;
  let duties = false;
  let inSection = false;
  // Curly apostrophes are normalized so "What you’ll bring" matches the heading patterns.
  for (const raw of decodeEntities(description).replace(/[‘’]/g, "'").split(/\n+/)) {
    const bulleted = /^[\s]*[•*·\-–]/.test(raw);
    const line = raw.replace(/^[\s•*·\-–]+/, '').trim();
    if (!line) continue;
    // A heading switches the section: a short unbulleted line ending in ":" or of a few words
    // that does not read like an ask ("Strong SQL skills required" is a requirement, not a heading).
    const heading = !bulleted && line.length < 60 && !/[.!]$/.test(line)
      && (/:$/.test(line) || (line.split(/\s+/).length <= 6 && !ASK_START.test(line)));
    if (heading && PREFERRED_HEADING.test(line)) { required = false; duties = false; inSection = true; continue; }
    if (heading && REQUIRED_HEADING.test(line)) { required = true; duties = false; inSection = true; continue; }
    if (heading && DUTIES_HEADING.test(line)) { duties = true; continue; }
    if (duties) continue;
    if (line.length > 400) continue;
    const skills = findSkills(line);
    if (line.length < 8 && !(skills.length && (bulleted || inSection))) continue;
    // Prose about the team or benefits often names skills too; only bullets or lines that read
    // like an ask ("experience with", "3+ years", "must") count as requirements. A summary also
    // keeps short lines under a requirements heading ("Clear, concise writing").
    const shortSkill = skills.length > 0 && line.split(/\s+/).length <= 8 && !/^(?:we|our|the team)\b/i.test(line);
    const shortInSection = inSection && line.length <= 160 && (keepOther || shortSkill);
    if (!bulleted && !REQUIREMENT_CUE.test(line) && !shortInSection) continue;

    const years = Number(line.match(YEARS)?.[1]) || null;
    const lineRequired = required && !PREFERRED_HEADING.test(line);
    let type = null;
    if (CLEARANCE.test(line)) type = 'clearance';
    else if (EDUCATION.test(line) && !skills.length) type = 'education';
    else if (skills.length) type = 'skill';
    else if (years) type = 'years';
    // Not readable as a requirement: never counted or judged, but a summary may still list it.
    if (BOILERPLATE.test(line) && type !== 'clearance') continue;
    if (!type && keepOther) type = 'other';
    if (!type) continue;
    const level = ADVANCED.test(line) ? 'advanced' : INTERMEDIATE.test(line) ? 'intermediate' : null;
    // inRequiredSection: under a requirements heading even if the line itself says "a plus" for
    // part of it ("8+ years in QA; ISTQB is a plus"), so a rule can judge the clause.
    const clauses = skillClauses(line, skills);
    out.push({ text: line, required: lineRequired, inRequiredSection: required, type, skills, skillClauses: clauses, years, level, anyOf: clauses.length === 1 && clauses[0].length > 1 });
  }
  return out;
}
