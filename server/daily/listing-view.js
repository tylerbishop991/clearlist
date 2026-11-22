// Shared between the wide Jobs pane and the standalone detail route.
import { band, esc, places, plural, recordedTime, recordedTimestamp, reasonText, safeUrl, scoreOf, SVG, NOT_FOR_ME_REASONS } from './render.js';
import { jobFit } from './job-fit.js';

const SOURCE_NAMES = {
  adp: 'ADP', ashby: 'Ashby', eightfold: 'Eightfold', greenhouse: 'Greenhouse',
  jobvite: 'Jobvite', lever: 'Lever', oracle: 'Oracle', sitemap: 'Careers site', workday: 'Workday',
};
const ACTION_LABEL = { applied: 'Applied', saved: 'Saved', not_for_me: 'Passed' };
const NO_SUMMARY = { skills: [], skillIds: [], flags: [] };

export const LISTING_ACTIONS_JS = `(() => {
const pass = document.querySelector('#pass-dialog');
const form = pass?.querySelector('form');
const labels = { applied: 'Applied', saved: 'Saved', not_for_me: 'Passed' };
const confirmations = { applied: 'Application recorded.', saved: 'Saved for review.', not_for_me: 'Passed on this job.', cleared: 'Removed from saved jobs.', undo: 'Decision undone.' };
const attempts = new WeakMap();
let passTrigger, latestGroup;

function message(group, value) {
  const status = group.querySelector('[data-action-message]');
  status.textContent = value; status.hidden = !value;
}
function refresh(group, decision) {
  const action = decision.action, label = labels[action] || '';
  group.dataset.actionId = decision.id ?? '';
  group.dataset.current = action || '';
  group.dataset.reason = decision.reason || ''; group.dataset.note = decision.note || '';
  const save = group.querySelector('.save');
  if (save) { save.dataset.act = action === 'saved' ? 'cleared' : 'saved'; save.textContent = action === 'saved' ? 'Saved' : 'Save'; save.setAttribute('aria-pressed', String(action === 'saved')); }
  const apply = group.querySelector('[data-act="applied"]'); if (apply) apply.setAttribute('aria-pressed', String(action === 'applied'));
  const decline = group.querySelector('[data-act="not_for_me"]'); if (decline) decline.setAttribute('aria-pressed', String(action === 'not_for_me'));
  group.querySelector('[data-act="undo"]').hidden = !decision.id;
  const row = [...document.querySelectorAll('[data-job-key]')].find((item) => item.dataset.jobKey === group.dataset.decision);
  for (const mark of [group.querySelector('[data-decision-label]'), row?.querySelector('[data-tag]')]) {
    if (mark) { mark.textContent = label; mark.hidden = !label; }
  }
}
async function submit(group, action, { reason = null, note = null, focus = null } = {}) {
  if (!group || group.getAttribute('aria-busy') === 'true') return;
  const historical = group.dataset.historical === 'true';
  const body = { key: group.dataset.decision, action, reason, note, expectedActionId: group.dataset.actionId ? Number(group.dataset.actionId) : null };
  if (group.dataset.copy) body.jobId = Number(group.dataset.copy);
  if (group.dataset.copyRevision) body.sourceRevision = Number(group.dataset.copyRevision);
  if (historical && action === 'applied') body.historical = true;
  const signature = JSON.stringify(body);
  let attempt = attempts.get(group);
  if (attempt?.signature !== signature) {
    attempt = { signature, requestId: crypto.randomUUID() };
    attempts.set(group, attempt);
  }
  const buttons = [...group.querySelectorAll('button[data-act]')];
  const inDialog = pass?.open && action === 'not_for_me';
  const dialogButton = inDialog ? form.querySelector('[type="submit"]') : null;
  const error = form?.querySelector('[data-dialog-error]');
  const reload = group.querySelector('[data-action-reload]');
  const dialogReload = inDialog ? form.querySelector('[data-action-reload]') : null;
  if (error) error.hidden = true;
  reload.hidden = true;
  if (dialogReload) dialogReload.hidden = true;
  group.setAttribute('aria-busy', 'true');
  for (const button of buttons) button.disabled = true;
  if (dialogButton) dialogButton.disabled = true;
  message(group, 'Saving decision…');
  try {
    const response = await fetch('/api/action', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, requestId: attempt.requestId }) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.ok === false) {
      if (response.status === 409) {
        attempts.delete(group);
        if (result.decision) refresh(group, result.decision);
        if (!result.decision) {
          reload.hidden = false;
          if (dialogReload) dialogReload.hidden = false;
        }
        throw new Error(result.error || 'This decision changed. Review the latest state and retry.');
      }
      if (response.status < 500) attempts.delete(group);
      throw new Error(result.error || 'The decision could not be recorded. Retry to check its status.');
    }
    if (!result.decision) throw new Error('The saved decision could not be confirmed. Retry to check its status.');
    attempts.delete(group);
    refresh(group, result.decision);
    if (inDialog && pass.open) pass.close();
    message(group, '');
    latestGroup = group;
    const undo = group.querySelector('[data-act="undo"]');
    toast(confirmations[action], action !== 'undo' && !undo.hidden ? { key: body.key } : null);
  } catch (err) {
    const text = err instanceof TypeError ? 'Connection lost. Retry to check whether your decision was recorded.' : err.message;
    message(group, text);
    if (inDialog && error) { error.textContent = text; error.hidden = false; }
  } finally {
    group.removeAttribute('aria-busy');
    for (const button of buttons) button.disabled = false;
    if (dialogButton) dialogButton.disabled = false;
    if (!pass?.open && focus && !focus.hidden) focus.focus();
  }
}
document.addEventListener('click', (event) => {
  if (event.target.closest('[data-action-reload]')) return location.reload();
  const button = event.target.closest('button[data-act]');
  const group = button?.closest('[data-decision]');
  if (!group || button.disabled) return;
  if (button.dataset.act === 'not_for_me' && pass) {
    passTrigger = button; form.reset(); form.querySelector('[data-dialog-error]').hidden = true;
    form.querySelector('[data-action-reload]').hidden = true;
    if (group.dataset.current === 'not_for_me') { form.elements.reason.value = group.dataset.reason; form.elements.note.value = group.dataset.note; }
    pass.showModal(); form.elements.reason.focus();
  } else void submit(group, button.dataset.act, { focus: button });
});
form?.addEventListener('submit', (event) => {
  event.preventDefault();
  void submit(passTrigger?.closest('[data-decision]'), 'not_for_me', { reason: form.elements.reason.value || null, note: form.elements.note.value.trim() || null, focus: passTrigger });
});
pass?.querySelector('[data-dialog-close]')?.addEventListener('click', () => pass.close());
pass?.addEventListener('close', () => { passTrigger?.focus(); });
toastUndo.addEventListener('click', () => {
  if (undoTarget && latestGroup) void submit(latestGroup, 'undo', { focus: latestGroup.querySelector('.save, [data-act="applied"], [data-act="undo"]') });
});
})();`;

// Keep the view and the freshness gate on the same definition of a real positive observation.
export function sightingAge(iso, now) {
  const value = recordedTimestamp(iso, now);
  return value === null ? null : (Date.parse(now) - value) / 3600000;
}

export function sightingLabel(job, now) {
  const age = sightingAge(job.last_seen_at, now);
  if (age === null) return 'Last seen unknown';
  if (age < 1) return 'Seen within an hour';
  return age < 48 ? `Seen ${Math.floor(age)}h ago` : `Seen ${Math.floor(age / 24)}d ago`;
}

export function sourceName(job) {
  return Object.hasOwn(SOURCE_NAMES, job.ats) ? SOURCE_NAMES[job.ats] : 'Employer site';
}

export function laterSourceFailure(job, now) {
  const observed = sightingAge(job.last_seen_at, now);
  const checked = sightingAge(job.board_last_checked_at, now);
  return job.board_status === 'error' && observed !== null && checked !== null && checked < observed;
}

// The authority to call a listing removed is supplied by the observation store.
export function sourceAvailability(job) {
  if (job.removal_attempt_id != null || job.source_status === 'removed') return 'Removed from this board';
  if (job.closed_at) return 'Current availability unknown';
  return '';
}

function sourceDetails(job, now, url) {
  const source = sourceName(job);
  const linkText = source === 'Employer site' || source === 'Careers site' ? source : `${source} employer source`;
  const observed = recordedTime(job.last_seen_at, now) || 'Unavailable';
  const checked = recordedTime(job.board_last_checked_at, now) || 'Unavailable';
  const first = recordedTime(job.first_seen_at, now) || 'Unavailable';
  const content = recordedTime(job.content_observed_at, now);
  const coverage = { complete: 'Complete inventory', partial: 'Partial inventory', unknown: 'Coverage unknown' };
  const failure = laterSourceFailure(job, now);
  return `<div class="listing-observation">
  <div class="listing-observation-top">${url ? `<a href="${url}" target="_blank" rel="noopener noreferrer">${linkText} ↗</a>` : `<span>${source}</span>`}
    <span>${sourceAvailability(job) || (observed === 'Unavailable' ? 'Source date unavailable' : `Last seen on employer site ${observed}`)}</span>
    ${failure ? `<span class="fit-pending">Latest source check failed ${checked}</span>` : ''}</div>
  <details class="listing-disclosure"><summary>Source details</summary><dl>
    ${job.external_id ? `<div><dt>Listing ID</dt><dd>${esc(job.external_id)}</dd></div>` : ''}
    <div><dt>First seen</dt><dd>${first}</dd></div>
    ${content && Date.parse(job.content_observed_at) !== Date.parse(job.last_seen_at) ? `<div><dt>Posting details last read</dt><dd>${content}</dd></div>` : ''}
    <div><dt>Latest source check</dt><dd>${checked}${failure ? ' · Failed' : ''}</dd></div>
    <div><dt>Latest inventory</dt><dd>${Object.hasOwn(coverage, job.board_coverage) ? coverage[job.board_coverage] : coverage.unknown}</dd></div>
    ${sourceAvailability(job) ? `<div><dt>Last seen on employer site</dt><dd>${observed}</dd></div>` : ''}
  </dl></details></div>`;
}

// Preserve the employer's description as escaped plain text with readable sections.
export function postingHtml(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n').map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return '<p class="job-muted">The posting has no description.</p>';
  const isHead = (l) => l.length <= 60 && !/[.!?:;,]$/.test(l) && !/^[-•*·]/.test(l) && l.split(' ').length <= 8;
  const sections = [];
  for (const line of lines) {
    if (isHead(line) || !sections.length) sections.push({ head: isHead(line) ? line : null, lines: isHead(line) ? [] : [line] });
    else sections.at(-1).lines.push(line);
  }
  return sections.map(({ head, lines: ls }) => {
    const items = ls.map((l) => l.replace(/^[-•*·]\s?/, ''));
    const list = ls.length >= 3 && ls.every((l) => l.length <= 260) || ls.some((l) => /^[-•*·]/.test(l));
    const html = !ls.length ? '' : list ? `<ul>${items.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : items.map((l) => `<p>${esc(l)}</p>`).join('');
    return `${head ? `<h3>${esc(head)}</h3>` : ''}${html}`;
  }).join('');
}

// `decision` is the saved state and capability set for this group, independently of score.
function decisions(job, decision, url) {
  const { action, reason, note, canSave, canPass, canApply, canUndo, latestActionId } = decision;
  const posting = url && !sourceAvailability(job) ? `<a class="cb" href="${url}" target="_blank" rel="noopener noreferrer">Open employer posting ↗</a>` : '';
  const save = canSave ? `<button type="button" class="ob save" data-act="${action === 'saved' ? 'cleared' : 'saved'}" aria-pressed="${action === 'saved'}">${action === 'saved' ? 'Saved' : 'Save'}</button>` : '';
  const apply = canApply ? `<button type="button" class="ob" data-act="applied" aria-pressed="${action === 'applied'}">${job.closed_at ? 'Record earlier application' : 'I applied'}</button>` : '';
  const pass = canPass ? `<button type="button" class="ob" data-act="not_for_me" aria-pressed="${action === 'not_for_me'}">Pass</button>` : '';
  if (!posting && !save && !apply && !pass && !canUndo && !ACTION_LABEL[action]) return '';
  const revision = Number.isSafeInteger(job.content_revision) && job.content_revision > 0 ? job.content_revision : '';
  return `<div class="listing-actions" data-decision="${esc(job.dedupe_key)}" data-copy="${esc(job.job_id ?? job.id ?? '')}" data-copy-revision="${revision}" data-action-id="${esc(latestActionId)}" data-current="${esc(action)}" data-reason="${esc(reason)}" data-note="${esc(note)}"${job.closed_at ? ' data-historical="true"' : ''}>
    ${posting}${save}${apply}${pass}<button type="button" class="ob" data-act="undo"${canUndo ? '' : ' hidden'}>Undo</button>
    <span class="listing-decision-label" data-decision-label${ACTION_LABEL[action] ? '' : ' hidden'}>${ACTION_LABEL[action] || ''}</span>
    <p class="listing-action-message" data-action-message role="status" hidden></p>
    <button type="button" class="ob" data-action-reload hidden>Reload job</button>
  </div>`;
}

export function passDialog() {
  return `<dialog class="listing-dialog" id="pass-dialog" aria-labelledby="pass-title"><form id="pass-form">
    <h2 id="pass-title">Pass on this job</h2>
    <label for="pass-reason">Reason (optional)</label><select id="pass-reason" name="reason"><option value="">Choose a reason</option>${NOT_FOR_ME_REASONS.map(([id, text]) => `<option value="${id}">${text}</option>`).join('')}</select>
    <label for="pass-note">Note (optional)</label><textarea id="pass-note" name="note" rows="3" maxlength="500"></textarea>
    <p data-dialog-error role="alert" hidden></p><div class="listing-dialog-actions"><button class="ob" type="button" data-dialog-close>Cancel</button><button class="ob" type="button" data-action-reload hidden>Reload job</button><button class="cb" type="submit">Confirm Pass</button></div>
  </form></dialog>`;
}

export function renderListing({ job, match, profile, summary = NO_SUMMARY, now, fitNeedsRecheck, decision = {}, headingId, standalone = false }) {
  const availability = sourceAvailability(job);
  const current = fitNeedsRecheck || availability ? null : match;
  const filtered = current?.status === 'hidden';
  const { strengths, checks } = jobFit(current, profile);
  const caveats = [...new Set([...checks, ...(summary.flags || [])])];
  const credited = new Set(Array.isArray(current?.credited_skills) ? current.credited_skills : []);
  const score = current == null ? null : scoreOf(current);
  const [, fitWord] = band(score);
  const href = safeUrl(job.url);
  const url = href === '#' ? '' : esc(href);
  const location = places(job.location);
  const company = job.employer_slug ? `<a href="/company/${esc(encodeURIComponent(job.employer_slug))}">${esc(job.company)}</a>` : esc(job.company);
  const h = standalone ? 'h1' : 'h2';
  const sub = standalone ? 'h2' : 'h3';
  const fitLabel = availability || (fitNeedsRecheck ? 'Fit needs re-checking' : filtered ? 'Filtered out' : !current || current.status == null ? 'Not scored' : !strengths.length ? 'Fit evidence unavailable' : `${fitWord} match`);
  const proof = strengths.map(({ evidence, skills, asks }) => {
    const label = esc(skills.join(', '));
    return `<li>${SVG.check}<div>${label ? `<b>${label}</b>` : ''}<p>${esc(evidence)}</p>
    ${asks.length ? `<details class="job-source listing-disclosure"><summary${label ? ` aria-label="Employer wording for ${label}"` : ''}>Employer wording</summary><ul>${asks.map((ask) => `<li><q>${esc(ask)}</q></li>`).join('')}</ul></details>` : ''}</div></li>`;
  }).join('');
  const chips = (summary.skills || []).map((label, i) => {
    const has = credited.has(summary.skillIds?.[i]);
    return `<span class="ch${has ? ' have' : ''}">${has ? '✓ ' : ''}${esc(label)}</span>`;
  }).join('');
  const years = summary.years != null ? `${plural(summary.years, 'year')} required` : '';
  return `<header class="listing-heading"><div><p class="listing-company">${company}</p><${h} class="title" id="${esc(headingId)}" tabindex="-1">${esc(job.title)}</${h}>
    <p class="listing-meta">${[location, summary.setup, summary.pay, years].filter(Boolean).map(esc).join(' · ')}</p></div>
    <p class="listing-fit${availability || fitNeedsRecheck || filtered || !strengths.length ? ' fit-pending' : ''}">${fitLabel}${current && !filtered && strengths.length ? ` · ${score}/100` : ''}</p></header>
  ${sourceDetails(job, now, url)}
  ${filtered ? `<section class="listing-section listing-caveat"><${sub}>Why this job was filtered</${sub}><ul>${(current.reasons || []).map((reason) => `<li>${esc(reasonText(reason))}</li>`).join('')}</ul></section>` : ''}
  ${proof ? `<section class="listing-section"><${sub}>${filtered ? 'Relevant profile evidence' : 'Why it’s worth reviewing'}</${sub}><ul class="job-evidence">${proof}</ul></section>` : ''}
  ${caveats.length ? `<section class="listing-section listing-caveat"><${sub}>Check before applying</${sub}><ul>${caveats.map((check) => `<li>${esc(check)}</li>`).join('')}</ul></section>` : ''}
  ${decisions(job, decision, url)}
  ${chips ? `<details class="listing-disclosure listing-skills"><summary>Skills in the posting</summary><div class="chips2">${chips}</div>${credited.size ? '<p class="tiny">Ticked skills are on your profile.</p>' : ''}</details>` : ''}
  ${standalone || job.description ? `<details class="job-posting"><summary>Employer’s full job description</summary><div class="posting">${postingHtml(job.description)}</div></details>` : ''}`;
}
