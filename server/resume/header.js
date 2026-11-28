// Your name and contact lines, read from the top of your résumé on your computer (onboarding spec,
// step 2): no model sees this step. Only the first few lines are looked at, and only lines that are
// plainly contact details are taken; you check and correct them under Your details.

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;
const PHONE = /(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/;
const WEB = /\b(?:linkedin\.com|github\.com|https?:\/\/|www\.)\S*/i;
const PLACE = /\b[A-Z][a-zA-Z.\s'-]{1,30},\s*(?:[A-Z]{2}|[A-Z][a-z]+)\b/;
// A name: two to five words of letters (with ' - . allowed), no digits, no @.
const NAME = /^[A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ'.-]*(?:\s+[A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ'.-]*){1,4}$/;
const HEADING = /^(experience|education|skills|summary|profile|objective|work history|projects|certifications)\b/i;

/** @returns {{ name: string, contact: string[] }} empty values when nothing is plainly there */
export function headerOf(text) {
  const top = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/\*\*|__|`|^#+\s*/g, '').replace(/\s+/g, ' ').trim();
    if (!line) continue;
    if (HEADING.test(line)) break;
    top.push(line);
    if (top.length >= 6) break;
  }
  let name = '';
  const contact = [];
  for (const [i, line] of top.entries()) {
    if (i === 0 && NAME.test(line) && line.length <= 60) { name = line; continue; }
    if (line.length <= 160 && (EMAIL.test(line) || PHONE.test(line) || WEB.test(line) || (PLACE.test(line) && line.split(/\s+/).length <= 8))) contact.push(line);
  }
  return { name, contact: contact.slice(0, 4) };
}
