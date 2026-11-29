// Setting up (onboarding spec, step 3): where a person stands, worked out from what exists, so it
// is right for a brand-new install and for someone whose data skipped onboarding alike. Today shows
// the next unfinished step until setup is done; Jobs, Companies and the daily collection are never
// blocked.
import { esc } from './render.js';
import { usable } from '../resume/facts.js';

/**
 * @param {{ bank: object|null, bankProblem?: string|null, wants: object|null, active: { profile: object|null, source: string, fallback: object|null }, want?: string, finalVersions: number }} s
 * @returns {{ steps: { id: string, title: string, text: string, href: string, done: boolean, optional?: boolean }[], done: boolean, next: object|null }}
 */
export function setupState({ bank, bankProblem = null, wants, active, want = 'file', finalVersions = 0 }) {
  // Usable = confirmed facts under confirmed jobs: what the profile is actually built from.
  let usableFacts = 0;
  try { usableFacts = bank ? [...usable(bank).values()].filter((f) => f.kind !== 'exclusion').length : 0; } catch { usableFacts = 0; }
  const roles = (bank?.roles || []).filter((r) => r?.status === 'confirmed');
  // In résumé mode, matching on the file fallback is not "on": say why instead.
  const onFallback = want === 'resume' && Boolean(active?.fallback);
  const anyRead = Boolean(bank?.original?.file) || (bank?.facts || []).length > 0;
  // Someone already matching on their own profile file has said what they want there.
  const fileInUse = Boolean(active?.profile) && active.source === 'file' && !active.fallback;
  const steps = [
    { id: 'resume', title: bankProblem ? 'Fix your résumé file' : 'Upload your résumé', text: bankProblem ? `Your résumé facts could not be read: ${bankProblem}` : 'Paste it or drop a Word file. Clearlist reads it into facts, each quoting your words.', href: '/resumes', done: !bankProblem && anyRead },
    { id: 'confirm', title: 'Confirm what was read', text: 'Your jobs and the facts under them. Only what you confirm is ever used.', href: '/resumes/original', done: roles.length > 0 && usableFacts > 0 },
    { id: 'wants', title: 'Say what you want', text: 'Role types, places, pay floor and limits: what only you know.', href: '/profile/wants', done: Boolean(wants) || fileInUse },
    { id: 'profile', title: 'Turn on job matching', text: onFallback ? `Your résumé's profile isn't in use yet: ${active.fallback.reason}. Your profile file is used meanwhile.` : 'Check the profile built from your résumé and use it. Today fills from it.', href: '/profile/from-resume', done: Boolean(active?.profile) && !onFallback },
    { id: 'version', title: 'Make your first version', text: 'A résumé for the roles you want, written from your facts, approved line by line.', href: '/resumes', done: finalVersions > 0, optional: true },
  ];
  const required = steps.filter((s) => !s.optional);
  const done = required.every((s) => s.done);
  return { steps, done, next: steps.find((s) => !s.done) || null };
}

/** The setup card for the top of Today, or '' once setup is done. */
export function setupCard(state) {
  if (!state) return '';
  if (state.done) {
    // Set up, but no final version yet: one line keeps the way to the résumé side in view (it never blocks Today).
    const v = state.steps.find((s) => s.id === 'version');
    if (!v || v.done) return '';
    return `<section class="setup" aria-labelledby="su-h"><h2 id="su-h">Next: make your first version</h2><p>Job matching is on. A version is a résumé for the roles you want, written from your confirmed facts and approved by you line by line; Clearlist can suggest which ones to make.</p><a class="cb" href="/resumes">Make your first version</a></section>`;
  }
  const items = state.steps.map((s) => `<li class="su${s.done ? ' done' : ''}${s === state.next ? ' next' : ''}"><span class="sun" aria-hidden="true">${s.done ? '✓' : ''}</span><div><b>${esc(s.title)}</b>${s.optional ? ' <small>(optional)</small>' : ''}${s === state.next ? `<p>${esc(s.text)}</p><a class="cb" href="${esc(s.href)}">${esc(s.title)}</a>` : ''}</div>${s.done ? '<span class="vh">done</span>' : ''}</li>`).join('');
  return `<section class="setup" aria-labelledby="su-h"><h2 id="su-h">Finish setting up</h2><p>A few steps, all in Résumés and Profile. Jobs and Companies work already.</p><ol>${items}</ol></section>`;
}

export const SETUP_CSS = `
.setup { background:#FFFFFF; border:1px solid #E4E6EB; border-radius:14px; padding:16px 18px; margin:0 0 16px; color:#101114; }
.setup h2 { margin:0 0 4px; font:700 20px/1.25 var(--sans); text-wrap:balance; }
.setup > p { margin:0 0 10px; color:#4A4F5C; font-size:14px; text-wrap:pretty; }
.setup ol { list-style:none; margin:0; padding:0; display:grid; gap:6px; }
.setup .su { display:flex; gap:10px; align-items:flex-start; padding:8px 10px; border-radius:10px; font-size:14px; }
.setup .su.next { background:#F4F5F7; }
.setup .su.done b { color:#5A5F6B; text-decoration:line-through; text-decoration-color:#B8BCC6; }
.setup .sun { flex:none; width:22px; height:22px; border-radius:999px; border:1.5px solid #B8BCC6; display:inline-flex; align-items:center; justify-content:center; font-size:12px; color:#FFFFFF; }
.setup .su.done .sun { background:#0F6B47; border-color:#0F6B47; }
.setup .su.next .sun { border-color:#101114; }
.setup .su p { margin:4px 0 8px; color:#4A4F5C; text-wrap:pretty; }
.setup .su small { color:#5A5F6B; }
`;
