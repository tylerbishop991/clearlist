// A short, neutral summary of a posting: what it asks for and the practical facts (pay, setup,
// on-call). No AI and no judgement against a profile, so it can sit on the blind labelling page.
import { extractRequirements } from './requirements.js';
import { decodeEntities } from '../sourcing/normalize.js';
import { SKILLS } from './skills.js';

export const SKILL_NAMES = {
  sql: 'SQL', python: 'Python', java: 'Java', javascript: 'JavaScript/TypeScript', csharp: 'C#/.NET', powershell: 'PowerShell',
  bash: 'Bash', linux: 'Linux', windows: 'Windows', 'active-directory': 'Active Directory', networking: 'Networking',
  aws: 'AWS', azure: 'Azure', gcp: 'GCP', docker: 'Docker', kubernetes: 'Kubernetes', terraform: 'Terraform',
  'ci-cd': 'CI/CD', git: 'Git', monitoring: 'Monitoring', 'incident-management': 'Incident response', itsm: 'ITSM/ServiceNow',
  jira: 'Jira', 'api-testing': 'API testing', 'test-automation': 'Test automation', 'manual-testing': 'Manual testing',
  selenium: 'Selenium', cypress: 'Cypress', playwright: 'Playwright', 'performance-testing': 'Performance testing',
  'software-development': 'Software development', agile: 'Agile', 'customer-support': 'Customer support',
};
for (const id of Object.keys(SKILLS)) SKILL_NAMES[id] ??= id;

const MONEY = /\$\s?(\d{2,3}(?:,\d{3})+|\d{2,3}(?:\.\d+)?\s?[kK]|\d{2,3}(?:\.\d{2})?)(?:\s*(?:-|–|—|to)\s*\$?\s?(\d{2,3}(?:,\d{3})+|\d{2,3}(?:\.\d+)?\s?[kK]|\d{2,3}(?:\.\d{2})?))?(\s*(?:\/|per\s+)\s*(?:hour|hr|year|yr|annum))?/i;
const FLAGS = [
  [/\bon[- ]?call\b/i, 'On-call'],
  [/\b24\s?[x/]\s?7\b|\brotating shifts?\b|\bovernight\b|\bnight shift\b|\b(work(ing)?|available|availability)\b[^.\n]{0,20}\bweekends?\b|\bweekend (shifts?|coverage|support|rotation)\b/i, 'Shifts, nights or weekends'],
  [/\btravel\b[^.\n]{0,40}\d{1,2}\s?%|\d{1,2}\s?%[^.\n]{0,20}\btravel\b/i, 'Travel'],
  [/\b(security clearance|secret clearance|top secret|ts\/sci|public trust)\b/i, 'Clearance'],
  [/\b(not|unable to|cannot|will not)\b[^.\n]{0,40}\bsponsor/i, 'No visa sponsorship'],
  [/\bcontract(or)?\b[^.\n]{0,20}\b(role|position|assignment|to hire)\b|\bc2h\b|\bw2 contract\b/i, 'Contract'],
];

function setup(job, text) {
  if (job.is_remote || /\b(fully remote|100% remote|remote[- ]first|work from home)\b/i.test(text)) return 'Remote';
  if (/\bhybrid\b/i.test(text)) return 'Hybrid';
  if (/\b(on[- ]?site|in[- ]office|in the office)\b/i.test(text)) return 'On-site';
  return null;
}

function shorten(line, max = 110) {
  const s = line.replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1).replace(/\s+\S*$/, '')}…` : s;
}

/**
 * @param {{ description?: string, is_remote?: number|boolean }} job
 * @returns {{ setup: string|null, pay: string|null, years: number|null, degree: 'required'|'preferred'|null,
 *   skills: string[], mustHave: string[], niceToHave: string[], flags: string[] }}
 */
/** The pay a posting states, as its own words ("$72,000 - $95,000 a year"), or null. */
export function payText(job) {
  return decodeEntities(job?.description || '').match(MONEY)?.[0].replace(/\s+/g, ' ').trim() ?? null;
}

export function summarize(job) {
  const text = decodeEntities(job.description || '');
  const reqs = extractRequirements(text, { keepOther: true });
  const required = reqs.filter((r) => r.required);
  const years = Math.max(0, ...required.map((r) => r.years || 0)) || null;
  const edu = reqs.find((r) => r.type === 'education');
  const skills = [...new Set(required.flatMap((r) => r.skills))].map((id) => SKILL_NAMES[id]);
  const pay = text.match(MONEY)?.[0].replace(/\s+/g, ' ').trim() ?? null;
  return {
    setup: setup(job, text),
    pay,
    years,
    degree: edu ? (edu.required ? 'required' : 'preferred') : null,
    skills,
    mustHave: required.filter((r) => r.type !== 'education').slice(0, 5).map((r) => shorten(r.text)),
    niceToHave: reqs.filter((r) => !r.required).slice(0, 3).map((r) => shorten(r.text)),
    flags: FLAGS.filter(([re]) => re.test(text)).map(([, name]) => name),
  };
}
