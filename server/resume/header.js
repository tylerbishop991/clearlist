// Your name and contact lines, read from the top of your résumé on your computer (onboarding spec,
// step 2): no model sees this step. It is deliberately cautious: it only fills in anything when the
// top of the file is plainly a contact header (a name line, then an email or phone), it stops at the
// first line that isn't one, and it takes only pieces that are plainly contact details. You check
// and correct them under Your details.

const EMAIL = /^[\w.+-]+@[\w-]+(?:\.[\w-]+)+$/;
const PHONE = /^(?:\+\d{1,3}[\s.-]?)?(?:\(?\d{2,4}\)?[\s.-]?){2,4}\d{2,4}$/;
const WEB = /^(?:https?:\/\/)?(?:www\.)?(?:linkedin\.com|github\.com|[\w-]+\.(?:com|io|dev|me|net|org))(?:\/\S*)?$/i;
// "Austin, TX", "Dallas, Texas", "Toronto, Canada", "Remote", "Dallas, TX (open to remote)".
const PLACE = /^(?:remote|[\p{Lu}][\p{L}.'-]*(?:\s[\p{Lu}][\p{L}.'-]*){0,3},\s*(?:[A-Z]{2}|[\p{Lu}][\p{L}]+(?:\s[\p{Lu}][\p{L}]+)?)(?:\s*\([^)]{0,30}\))?)$/u;
// A name: two to five words of letters; an all-caps name is fine.
const NAME = /^[\p{L}][\p{L}'.-]*(?:\s+[\p{L}][\p{L}'.-]*){1,4}$/u;
// Words that make a first line a title or a label, not a name.
const NOT_NAME = /\b(résumé|resume|curriculum|vitae|cv|contact|information|skills|summary|profile|objective|experience|education|dear|hiring|manager|analyst|engineer|developer|specialist|technician|administrator|consultant|senior|junior|lead|intern|support|qa|it|sre|devops|director|associate|coordinator|representative|cover|letter|references?|corp|corporation|inc|llc|ltd|company|group|solutions|technologies)\b/i;
// A headline that may sit between the name and the contact lines: a short title in title case that
// names a job ("QA Analyst | Backend integration testing"), before any separator. Not a label
// ("References:"), a greeting or a sentence.
const JOB_WORD = /\b(manager|analyst|engineer|developer|specialist|technician|administrator|consultant|tester|lead|intern|support|qa|sre|devops|director|associate|coordinator|representative|architect|scientist)\b/i;
const isHeadline = (line) => {
  const head = line.split(/\s*(?:\||•|·|\t|\s{3,}| - | – )\s*/)[0].trim();
  return !/[:@\d]/.test(line) && !/^dear\b/i.test(head) && JOB_WORD.test(head)
    && /^(?:[\p{Lu}][\p{L}/&-]*|of|and|&)(?:\s+(?:[\p{Lu}][\p{L}/&-]*|of|and|&)){0,4}$/u.test(head) && line.length <= 120;
};
// A credential after the name: "Jane Doe, PMP", "Jordan Rivera, CPA, MBA".
const CREDENTIAL = /(?:,\s*[A-Z]{2,6}\.?)+$/;

const pieces = (line) => line.split(/\s*(?:\||•|·|\t|\s{3,})\s*/).map((p) => p.trim()).filter(Boolean);
// A place's second half must be a state or a country, and its first half no job word: "Software
// Engineer, Google" is not a place.
const REGION = /,\s*(?:[A-Z]{2}\b|(?:alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new \w+|north \w+|ohio|oklahoma|oregon|pennsylvania|rhode island|south \w+|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming|usa|united states|canada|mexico|united kingdom|ireland|india|germany|france|poland|australia)\b)/i;
const isPlace = (p) => /^remote\b/i.test(p) || (PLACE.test(p) && REGION.test(p) && !NOT_NAME.test(p.split(',')[0]));
const isContact = (p) => EMAIL.test(p) || (PHONE.test(p) && p.replace(/\D/g, '').length >= 10) || WEB.test(p) || isPlace(p);

/** @returns {{ name: string, contact: string[] }} empty values when the top is not plainly a contact header */
export function headerOf(text) {
  const lines = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/\*\*|__|`|^#+\s*/g, '').trim();
    if (line) lines.push(line);
    if (lines.length >= 6) break;
  }
  if (!lines.length) return { name: '', contact: [] };
  const first = pieces(lines[0]);
  const nameText = (first[0] || '').replace(CREDENTIAL, '').trim();
  if (!NAME.test(nameText) || nameText.length > 60 || NOT_NAME.test(nameText)) return { name: '', contact: [] };
  const contact = [];
  // The rest of the first line ("Jordan Rivera | Austin, TX | j@x.com"), then each line while it is all contact.
  const rest = first.slice(1);
  if (rest.length && rest.every(isContact)) contact.push(rest.join(' · '));
  else if (rest.length) return { name: '', contact: [] };
  let headlineSkipped = false;
  for (const line of lines.slice(1)) {
    const ps = pieces(line);
    if (ps.length && ps.every(isContact)) { contact.push(line.replace(/\s+/g, ' ')); continue; }
    // One headline line may sit between the name and the contact lines ("QA Analyst | Backend testing"):
    // it names a job, holds no contact detail, and is stepped over, never taken.
    if (!contact.length && !headlineSkipped && ps.length && line.trim().split(/\s+/).length >= 2 && !ps.some(isContact) && isHeadline(line)) { headlineSkipped = true; continue; }
    break;
  }
  // A real contact header has an email or a phone near the name; without one, nothing is taken.
  const reachable = contact.some((c) => pieces(c).some((p) => EMAIL.test(p) || (PHONE.test(p) && p.replace(/\D/g, '').length >= 10)));
  return reachable ? { name: nameText, contact: contact.slice(0, 4) } : { name: '', contact: [] };
}
