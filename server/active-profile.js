// The one place that decides which matching profile is in use (onboarding spec, step 2). Every
// reader (the daily page, the daily run, rescoring) asks here.
//
// settings.profileSource:
//   'file'   (the default) the profile file named by profilePath, as before.
//   'resume' built from your confirmed résumé facts plus What you want. If that can't be built
//            (no bank, What you want not saved, nothing matching knows), the file is used instead
//            and the reason is given, so matching never stops.
// CLEARLIST_PROFILE always means the file it names.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { loadProfile } from './config.js';
import { loadBank } from './resume/facts.js';
import { profileFromBank } from './matching/profile-from-bank.js';
import { applyWants } from './matching/wants.js';
import { wantsStore } from './wants-store.js';
import { validateDraft } from './profile-store.js';

/** The folder holding resume/bank.json: settings.resumeDir, CLEARLIST_RESUME_DIR, the data folder, or clearlist-resume beside it. */
export function bankDir({ dir, settings = {}, env = process.env }) {
  const tries = [settings.resumeDir, env.CLEARLIST_RESUME_DIR, dir, path.join(path.dirname(path.resolve(dir)), 'clearlist-resume')].filter((d) => typeof d === 'string' && d.trim());
  return tries.find((d) => fs.existsSync(path.join(d, 'resume', 'bank.json'))) || null;
}
/** The bank folder the Résumés tab uses: the one that has a bank, else where a new one starts. */
export function bankFolder({ dir, settings = {}, env = process.env }) {
  return bankDir({ dir, settings, env }) || (typeof settings.resumeDir === 'string' && settings.resumeDir.trim() ? settings.resumeDir : dir);
}

const short = (err) => String(err?.message || err).slice(0, 200);

/**
 * Both possible profiles, each built only when asked for.
 * @returns {{ want: 'file'|'resume', forcedBy: string|null, file(): { profile, problem }, resume(): { profile, built, wants, problem } }}
 */
export function profileSources({ dir, settings = {}, env = process.env, now = new Date(), loadFile = loadProfile }) {
  const forced = Boolean(env.CLEARLIST_PROFILE);
  const want = !forced && settings.profileSource === 'resume' ? 'resume' : 'file';
  let file, resume;
  return {
    want,
    forcedBy: forced && settings.profileSource === 'resume' ? 'CLEARLIST_PROFILE' : null,
    file() {
      if (!file) { try { file = { profile: loadFile(settings), problem: null }; } catch (err) { file = { profile: null, problem: short(err) }; } }
      return file;
    },
    resume() {
      if (resume) return resume;
      resume = { profile: null, built: null, wants: null, problem: null };
      try {
        const folder = bankDir({ dir, settings, env });
        if (!folder) { resume.problem = 'no résumé yet: upload and confirm it in Résumés'; return resume; }
        const bank = loadBank(folder);
        resume.wants = wantsStore({ dir }).load();
        if (!resume.wants) { resume.problem = "What you want isn't saved yet"; return resume; }
        resume.built = profileFromBank(bank, { now });
        const profile = applyWants(resume.built.profile, resume.built.skills, resume.wants);
        if (!Object.keys(profile.skills).length) { resume.problem = 'no confirmed résumé fact names a skill job matching knows yet'; return resume; }
        validateDraft(profile); // the same check a saved profile passes
        resume.profile = profile;
      } catch (err) { resume.problem = short(err); }
      return resume;
    },
  };
}

/**
 * The profile in use: { profile, source, fallback: { reason }|null, problem }. profile is null only
 * when neither source works; problem then says why.
 */
export function activeProfile(opts) {
  const s = profileSources(opts);
  if (s.want === 'resume') {
    const r = s.resume();
    if (r.profile) return { profile: r.profile, source: 'resume', fallback: null, problem: null };
    const f = s.file();
    return { profile: f.profile, source: 'file', fallback: { reason: r.problem }, problem: f.profile ? null : `${r.problem}; and the profile file: ${f.problem}` };
  }
  const f = s.file();
  return { profile: f.profile, source: 'file', fallback: s.forcedBy ? { reason: 'CLEARLIST_PROFILE names a profile file' } : null, problem: f.problem };
}

/** A stable fingerprint of a profile, to tell whether a rescore would change anything. */
export function profileHash(profile) {
  const stable = (v) => (Array.isArray(v) ? v.map(stable) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, stable(v[k])])) : v);
  return createHash('sha256').update(JSON.stringify(stable(profile ?? null))).digest('hex');
}
