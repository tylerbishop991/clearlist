// Résumés › Posting wording: how postings name what you already show ("ITSM" for your "ServiceNow"),
// most common first. Use writes the posting's wording beside yours, visibly, on every tailored copy
// ("ITSM (ServiceNow)"); Never use stops it for good. Decide once here instead of job by job.
import { esc, pageLayout as layout, plural } from './render.js';

const CSS = `
.pw { max-width:760px; margin:0 auto; padding:24px 20px 64px; }
.pw h1 { margin:0 0 4px; font:700 30px/1.2 var(--sans); text-wrap:balance; }
.pw p.lede { margin:0 0 16px; color:#393D47; font-size:15px; font-weight:400; text-wrap:pretty; }
.pw table { width:100%; border-collapse:collapse; background:#FFFFFF; border:1px solid #E4E6EB; border-radius:14px; overflow:hidden; font-size:14px; }
.pw th { text-align:left; font:600 12px var(--sans); color:#5A5F6B; padding:8px 10px; border-bottom:1px solid #E4E6EB; }
.pw td { padding:10px; border-bottom:1px solid #F0F1F4; vertical-align:middle; }
.pw td.n { font-variant-numeric:tabular-nums; white-space:nowrap; color:#393D47; }
.pw .eg { display:block; color:#5A5F6B; font-size:12px; margin-top:2px; }
.pw .btns { display:flex; gap:6px; flex-wrap:wrap; }
.pw .note { color:#5A5F6B; font-size:13px; margin:12px 0 0; text-wrap:pretty; }
@media (max-width:600px) { .pw td.v { display:none; } }
`;

/** The words around the change, so a long line shows the part that changes. */
function around(text, mark) {
  const s = String(text || ''), i = s.indexOf(mark);
  if (i < 0 || s.length <= 120) return s.slice(0, 120);
  const a = Math.max(0, i - 60), b = Math.min(s.length, i + mark.length + 40);
  return `${a ? '…' : ''}${s.slice(a, b)}${b < s.length ? '…' : ''}`;
}

export function renderWording({ status, nav, now, nonce, model }) {
  const { rows, postings, problem, more = 0 } = model;
  const KIND = { reworded: 'the posting\'s name for it', implied: 'a broader term for it' };
  const table = rows.length ? `<table><thead><tr><th>Postings say</th><th>You say</th><th>Postings</th><th class="v">Versions</th><th>Decide</th></tr></thead><tbody>${rows.map((r) => `<tr><td><b>${esc(r.jobSays)}</b> <small>${esc(KIND[r.kind] || '')}</small><span class="eg">on your page: “${esc(around(r.preview, `(${r.youSay})`))}”</span></td><td>${esc(r.youSay)}</td><td class="n">${r.postings}</td><td class="v">${esc(r.versions.join(', '))}</td><td><div class="btns"><button type="button" class="cb sm" data-pair="approved" data-job="${esc(r.jobSays)}" data-resume="${esc(r.youSay)}">Use</button><button type="button" class="ob sm" data-pair="declined" data-job="${esc(r.jobSays)}" data-resume="${esc(r.youSay)}">Never use</button></div></td></tr>`).join('')}</tbody></table>`
    : `<p class="lede">${problem ? esc(problem) : 'Nothing to decide: every posting wording that fits what you show has a decision already.'}</p>`;
  const body = `<div class="pw"><h1>Posting wording</h1>
<p class="lede">How job postings name things you already show. <b>Use</b> writes their wording beside yours on every tailored copy, in plain sight, like "ITSM (ServiceNow)". Only plain words, categories and broader names for what you show are offered here, never a different product. <b>Never use</b> stops a wording for good.</p>
${table}${more ? `<p class="note">${more} more after these: reload when you've decided these.</p>` : ''}<p class="note">From the ${plural(postings || 0, 'newest open posting')} in your job list, read against your final versions. You can still decide on a job's page too.</p></div>`;
  return layout({ title: 'Posting wording', active: '/resumes', status, nav, now, body: `<style nonce="${nonce}">${CSS}</style>${body}`, nonce, theme: 'clean', script: JS });
}

const JS = `document.addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-pair]'); if (!b) return;
  const row = b.closest('tr'); for (const x of row.querySelectorAll('button')) x.disabled = true;
  try { await post('/api/tune/pairing', { job: b.dataset.job, resume: b.dataset.resume, decision: b.dataset.pair }); }
  catch (err) { toast('Not saved: ' + err.message); for (const x of row.querySelectorAll('button')) x.disabled = false; return; }
  toast(b.dataset.pair === 'approved' ? 'Used from now on' : 'Never used');
  row.remove();
});`;
