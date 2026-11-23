// The parts of a résumé that code writes, never a model: name and contact, the header line,
// employers, titles and dates, the skills line, certifications and the years of experience.
import { usable, yearsOfExperience, excludedTools, confirmedRoles } from './facts.js';
import { BROADER } from './vocab.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const monthYear = (d) => { const [y, m] = d.split('-').map(Number); return m ? `${MONTHS.at(m - 1)} ${y}` : String(y); };
export const dateRange = (r) => `${monthYear(r.start)} – ${r.end ? monthYear(r.end) : 'Present'}`;
export const PROJECTS = 'projects';

/** A pseudo-fact for the years line, so a summary that says "4 years" is checked like any number. Summary only. */
export function yearsFact(bank, now) {
  const years = yearsOfExperience(bank, now);
  return { id: 'YEARS', status: 'confirmed', kind: 'work', roleId: null, claim: `${years} years of professional experience`, verbCeiling: 1,
    numbers: [{ value: years, unit: 'years', estimate: false, atLeast: false }], tools: [], forbid: [], variants: [], source: { file: 'dates', quote: '' } };
}

/** The facts the agent may cite: confirmed facts plus YEARS. */
export function citable(bank, now) {
  const m = usable(bank);
  m.set('YEARS', yearsFact(bank, now));
  return m;
}

/**
 * Skills line: tools from confirmed facts, never an excluded one, in the plan's order first. A
 * planned broader name ("Kubernetes" for EKS work, "SQL" for Oracle SQL) is shown as planned.
 */
export function skillsLine(bank, order = [], max = 14) {
  const ex = excludedTools(bank);
  const have = new Set([...usable(bank).values()].filter((f) => f.kind !== 'exclusion').flatMap((f) => f.tools || []).filter((t) => !ex.has(t)));
  const broader = new Set([...have].flatMap((t) => BROADER[t] || []).filter((t) => !ex.has(t)));
  const out = [];
  for (const t of order) if ((have.has(t) || broader.has(t)) && !out.includes(t)) out.push(t);
  for (const t of [...have].sort()) if (!out.includes(t) && !out.some((o) => (BROADER[t] || []).includes(o) && order.includes(o))) out.push(t);
  return out.slice(0, max);
}

/**
 * Assembles the page: header from the bank, confirmed jobs newest first with their checked bullets,
 * projects, education, certifications, skills. `lines` = { summary: [{text, factIds}], bullets: [{roleId, text, factIds}] }.
 */
export function compose(bank, plan, lines, now = new Date()) {
  const frame = (bank.frames || []).find((f) => f.id === plan?.frameId);
  const roles = confirmedRoles(bank);
  const jobs = roles.filter((r) => r.kind !== 'education').sort((a, b) => (b.end || '9999').localeCompare(a.end || '9999') || b.start.localeCompare(a.start));
  const nowYm = now.toISOString().slice(0, 7);
  const facts = usable(bank);
  return {
    header: { name: bank.identity?.name || '', headline: frame?.headline || bank.identity?.headlineDefault || '', contact: bank.identity?.contact || [] },
    summary: lines.summary || [],
    roles: jobs.map((r) => ({ roleId: r.id, employer: r.employer, title: r.title, location: r.location || '', dates: dateRange(r),
      bullets: (lines.bullets || []).filter((b) => b.roleId === r.id) })).filter((r) => r.bullets.length),
    projects: (lines.bullets || []).filter((b) => b.roleId === PROJECTS),
    education: roles.filter((r) => r.kind === 'education').map((r) => ({ roleId: r.id, school: r.employer, credential: r.title,
      dates: r.end ? `${r.end > nowYm ? 'Expected ' : ''}${monthYear(r.end)}` : '' })),
    certifications: [...facts.values()].filter((f) => f.kind === 'certification').map((f) => f.claim),
    skills: skillsLine(bank, plan?.skillsOrder),
  };
}

/** Plain text of every line on the page (for keyword checks and plain-text parse-back). */
export function pageText(model) {
  return [model.header.name, model.header.headline, ...model.summary.map((s) => s.text),
    ...model.roles.flatMap((r) => [r.title, r.employer, ...r.bullets.map((b) => b.text)]), ...model.projects.map((b) => b.text),
    ...model.certifications, model.skills.join(', ')].join('\n');
}

/** Markdown version of the page, for preview and plain-text export. */
export function toMarkdown(model) {
  const out = [`# ${model.header.name}`, model.header.headline, model.header.contact.join(' · '), ''];
  if (model.summary.length) out.push('## Summary', model.summary.map((s) => s.text).join(' '), '');
  if (model.roles.length) {
    out.push('## Experience');
    for (const r of model.roles) out.push(`### ${r.title}, ${r.employer}`, `${r.location ? `${r.location} · ` : ''}${r.dates}`, ...r.bullets.map((b) => `- ${b.text}`), '');
  }
  if (model.projects.length) out.push('## Projects', ...model.projects.map((b) => `- ${b.text}`), '');
  if (model.education.length) out.push('## Education', ...model.education.map((e) => `${e.credential}, ${e.school}${e.dates ? ` (${e.dates})` : ''}`), '');
  if (model.certifications.length) out.push('## Certifications', ...model.certifications.map((c) => `- ${c}`), '');
  if (model.skills.length) out.push('## Skills', model.skills.join(', '));
  return out.join('\n').trim() + '\n';
}
