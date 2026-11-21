// Requirement extraction from a job description, without AI. Each requirement keeps its raw text,
// whether it is required or preferred, the canonical skills it names, years asked, and whether any
// one of its skills is enough ("Python, Java or similar").
// The AI extractor planned for phase D returns the same shape, so the engine does not care which ran.
import { findSkills } from './skills.js';
import { decodeEntities } from '../sourcing/normalize.js';

const REQUIRED_HEADING = /\b(requirements?|required|qualifications?|must[- ]haves?|what you('ll)? (need|bring)|you have|minimum|basic qualifications)\b/i;
const PREFERRED_HEADING = /\b(preferred|nice[- ]to[- ]haves?|bonus|desired|pluses|a plus|good to have)\b/i;
const ANY_OF = /\b(or|similar|such as|e\.g\.|like|equivalent|one of)\b|\//i;
const YEARS = /(\d{1,2})\s*\+?\s*(?:-|to)?\s*(?:\d{1,2}\s*)?\+?\s*years?/i;
const EDUCATION = /\b(bachelor'?s?|associate'?s?|master'?s?|degree|b\.?s\.?|diploma)\b/i;
// How much of a skill is asked for: "deep expertise" is not met by basic exposure.
const ADVANCED = /\b(expert(ise)?|deep|extensive|advanced|mastery)\b/i;
const INTERMEDIATE = /\b(strong|proficien(t|cy)|solid|in-depth|hands-on)\b/i;
const REQUIREMENT_CUE =/\b(experience|knowledge|familiar(ity)?|proficien(t|cy)|ability|able to|years?|degree|understanding|skills?|comfortable|must|required|requires|expertise|background in|hands-on|working with)\b/i;
const CLEARANCE =/\b(security clearance|secret clearance|top secret|ts\/sci|public trust)\b/i;

/**
 * @param {string} description plain text, one bullet or sentence per line (normalize.stripHtml output)
 * @returns {{ text: string, required: boolean, type: 'skill'|'years'|'education'|'clearance', skills: string[], years: number|null, anyOf: boolean }[]}
 */
export function extractRequirements(description) {
  const out = [];
  let required = true;
  for (const raw of decodeEntities(description).split(/\n+/)) {
    const bulleted = /^[\s]*[•*·\-–]/.test(raw);
    const line = raw.replace(/^[\s•*·\-–]+/, '').trim();
    if (!line) continue;
    // A short line that is only a heading switches the section.
    if (line.length < 60 && PREFERRED_HEADING.test(line)) { required = false; continue; }
    if (line.length < 60 && REQUIRED_HEADING.test(line)) { required = true; continue; }
    if (line.length < 8 || line.length > 400) continue;
    // Prose about the team or benefits often names skills too; only bullets or lines that read
    // like an ask ("experience with", "3+ years", "must") count as requirements.
    if (!bulleted && !REQUIREMENT_CUE.test(line)) continue;

    const skills = findSkills(line);
    const years = Number(line.match(YEARS)?.[1]) || null;
    const lineRequired = required && !PREFERRED_HEADING.test(line);
    let type = null;
    if (CLEARANCE.test(line)) type = 'clearance';
    else if (EDUCATION.test(line) && !skills.length) type = 'education';
    else if (skills.length) type = 'skill';
    else if (years) type = 'years';
    if (!type) continue; // not readable as a requirement: never counted, never a gap
    const level = ADVANCED.test(line) ? 'advanced' : INTERMEDIATE.test(line) ? 'intermediate' : null;
    out.push({ text: line, required: lineRequired, type, skills, years, level, anyOf: skills.length > 1 && ANY_OF.test(line) });
  }
  return out;
}
