// The parts of a résumé that code writes, never a model: name and contact, employers, titles,
// dates, job sections, education and certifications. Everything else on a page is an approved line.
import { usable, yearsOfExperience, confirmedRoles } from './facts.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const monthYear = (d) => { const [y, m] = d.split('-').map(Number); return m ? `${MONTHS.at(m - 1)} ${y}` : String(y); };
export const dateRange = (r) => `${monthYear(r.start)} – ${r.end ? monthYear(r.end) : 'Present'}`;
export const PROJECTS = 'projects';

/** A pseudo-fact for the years of experience, so a summary that says "4 years" is checked like any number. */
export function yearsFact(bank, now) {
  const years = yearsOfExperience(bank, now);
  return { id: 'YEARS', status: 'confirmed', kind: 'work', roleId: null, claim: `${years} years of professional experience`, verbCeiling: 1,
    numbers: [{ value: years, unit: 'years', estimate: false, atLeast: false }], tools: [], forbid: [], variants: [], source: { file: 'dates', quote: '' } };
}

/** The facts a line may cite: confirmed facts plus YEARS. */
export function citable(bank, now) {
  const m = usable(bank);
  m.set('YEARS', yearsFact(bank, now));
  return m;
}

/**
 * Assembles a page. `page` = { headline, summary: [text], bullets: [{ roleId, sectionId, text }], skills: [text] }.
 * Jobs come from the bank, newest first; a job's sections (role.sections = [{ id, label }], labels you
 * wrote) follow its own bullets in the order you listed them.
 */
export function compose(bank, page, now = new Date()) {
  const roles = confirmedRoles(bank);
  const jobs = roles.filter((r) => r.kind !== 'education').sort((a, b) => (b.end || '9999').localeCompare(a.end || '9999') || b.start.localeCompare(a.start));
  const nowYm = now.toISOString().slice(0, 7);
  const bullets = page.bullets || [];
  return {
    header: { name: bank.identity?.name || '', headline: page.headline || bank.identity?.headlineDefault || '', contact: bank.identity?.contact || [], availability: bank.identity?.availability || '' },
    summary: page.summary || [],
    roles: jobs.map((r) => ({
      roleId: r.id, employer: r.employer, title: r.title, location: r.location || '', dates: dateRange(r),
      bullets: bullets.filter((b) => b.roleId === r.id && !b.sectionId).map((b) => b.text),
      // A section with its own dates shows them after its label ("SRE coverage, Apr 2025 – Apr 2026"), unless the label already says them.
      sections: (r.sections || []).map((s) => ({ id: s.id, label: s.start && !/\b(19|20)\d\d\b/.test(s.label) ? `${s.label}, ${dateRange({ start: s.start, end: s.end || r.end })}` : s.label, bullets: bullets.filter((b) => b.roleId === r.id && b.sectionId === s.id).map((b) => b.text) })).filter((s) => s.bullets.length),
    })).filter((r) => r.bullets.length || r.sections.length),
    projects: bullets.filter((b) => b.roleId === PROJECTS).map((b) => b.text),
    projectGroups: Array.isArray(bank.projectSections) && bank.projectSections.length
      ? (() => {
          const pBullets = bullets.filter((b) => b.roleId === PROJECTS).map((b) => b.text);
          const groupFor = (txt) => bank.projectSections.find((s) => (s.match || []).some((m) => txt.includes(m))) || null;
          const seenOrder = [];
          for (const txt of pBullets) {
            const g = groupFor(txt);
            if (g && !seenOrder.includes(g.id)) seenOrder.push(g.id);
          }
          const bySec = new Map(bank.projectSections.map((s) => [s.id, s]));
          const groups = seenOrder
            .map((id) => bySec.get(id))
            .filter(Boolean)
            .map((s) => ({
              id: s.id,
              title: s.title,
              stack: s.stack || '',
              bullets: pBullets.filter((txt) => groupFor(txt)?.id === s.id),
            }))
            .filter((g) => g.bullets.length);
          const ungrouped = pBullets.filter((txt) => !groupFor(txt));
          if (ungrouped.length) groups.push({ id: '_other', title: '', stack: '', bullets: ungrouped });
          return groups;
        })()
      : [],
    education: roles.filter((r) => r.kind === 'education').map((r) => ({ roleId: r.id, school: r.employer, credential: r.title,
      dates: r.start && r.end && r.start.slice(0, 4) !== r.end.slice(0, 4) ? `${r.start.slice(0, 4)} – ${r.end.slice(0, 4)}` : (r.end ? `${r.end > nowYm ? 'Expected ' : ''}${monthYear(r.end)}` : '') })),
    certifications: [...usable(bank).values()].filter((f) => f.kind === 'certification').map((f) => f.claim),
    skills: page.skills || [],
  };
}

/** Plain text of every line on the page. */
export function pageText(model) {
  return [model.header.name, model.header.headline, ...model.summary,
    ...model.roles.flatMap((r) => [r.title, r.employer, ...r.bullets, ...r.sections.flatMap((s) => [s.label, ...s.bullets])]), ...model.projects,
    ...model.certifications, ...model.skills].join('\n');
}

/** Markdown version of the page, for preview and plain-text export. */
export function toMarkdown(model) {
  const out = [`# ${model.header.name}`, model.header.headline, model.header.contact.join(' · '), ...(model.header.availability ? [model.header.availability] : []), ''];
  if (model.summary.length) out.push('## Summary', model.summary.join(' '), '');
  if (model.roles.length) {
    out.push('## Experience');
    for (const r of model.roles) {
      out.push(`### ${r.title}, ${r.employer}`, `${r.location ? `${r.location} · ` : ''}${r.dates}`, ...r.bullets.map((b) => `- ${b}`));
      for (const s of r.sections) out.push('', `**${s.label}**`, ...s.bullets.map((b) => `- ${b}`));
      out.push('');
    }
  }
  if (model.projectGroups?.length) {
    out.push('## Projects');
    for (const g of model.projectGroups) {
      if (g.title) out.push(`### ${g.title}${g.stack ? ` (${g.stack})` : ''}`);
      out.push(...g.bullets.map((b) => `- ${b}`));
    }
    out.push('');
  } else if (model.projects.length) out.push('## Projects', ...model.projects.map((b) => `- ${b}`), '');
  if (model.education.length) out.push('## Education', ...model.education.map((e) => `${e.credential}, ${e.school}${e.dates ? ` (${e.dates})` : ''}`), '');
  if (model.certifications.length) out.push('## Certifications', ...model.certifications.map((c) => `- ${c}`), '');
  if (model.skills.length) out.push('## Skills', ...model.skills.map((s) => `- ${s}`));
  return out.join('\n').trim() + '\n';
}
