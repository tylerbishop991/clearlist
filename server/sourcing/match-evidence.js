// Stored text from older engines is not proof that a skill is on the profile.
// Keep history intact on disk, but expose positive claims only with structured evidence.
const array = (value, fallback = []) => {
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    return Array.isArray(parsed) && parsed.every((item) => typeof item === 'string') ? parsed : fallback;
  } catch { return fallback; }
};

export function readMatchEvidence(row) {
  const credited = array(row.credited_skills, null);
  const sameSource = row.content_revision === undefined || (row.content_revision === row.source_revision
    && row.source_fit_ready !== 0 && !row.closed_at
    && (row.presented_job_id === undefined || row.presented_job_id === row.job_id)
    && (row.scored_job_id === undefined || row.scored_job_id === row.job_id));
  const trusted = Number(row.engine_version) >= 3 && credited !== null && sameSource;
  const watchOut = array(row.watch_out);
  return {
    credited_skills: trusted ? credited : null,
    shown_because: trusted ? array(row.shown_because) : [],
    watch_out: trusted ? watchOut : [...new Set([...watchOut, 'Match evidence needs re-checking.'])],
  };
}
