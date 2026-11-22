// One deterministic source identity for matching, page reads and decisions.
export function observationTime(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 19) === value.slice(0, 19) ? timestamp : null;
}

export function selectRepresentative(copies, { now = new Date().toISOString(), readyOnly = false, maxAgeDays = 90 } = {}) {
  const at = Date.parse(now);
  const sighting = (row) => {
    const value = observationTime(row.last_seen_at);
    return value !== null && value <= at ? value : -Infinity;
  };
  const open = copies.filter((row) => !row.closed_at && (!readyOnly || row.source_fit_ready !== 0));
  const withinWindow = open.filter((row) => !row.posted_at || Date.parse(row.posted_at) >= at - maxAgeDays * 86400000);
  return [...(withinWindow.length ? withinWindow : open.length ? open : readyOnly ? [] : copies)].sort((a, b) =>
    Number(Boolean(a.closed_at)) - Number(Boolean(b.closed_at)) ||
    Number(a.source_fit_ready === 0) - Number(b.source_fit_ready === 0) ||
    sighting(b) - sighting(a) || Number(a.presented_job_id ?? a.id ?? a.job_id) - Number(b.presented_job_id ?? b.id ?? b.job_id))[0] || null;
}

export function matchingRepresentatives(jobs, options = {}) {
  const groups = new Map();
  for (const job of jobs) {
    if (!groups.has(job.dedupe_key)) groups.set(job.dedupe_key, []);
    groups.get(job.dedupe_key).push(job);
  }
  return [...groups.values()].map((copies) => {
    const ready = copies.filter((copy) => !copy.closed_at && copy.source_fit_ready !== 0);
    const eligible = options.eligible ? ready.filter(options.eligible) : ready;
    return selectRepresentative(eligible.length ? eligible : ready, { ...options, readyOnly: true });
  }).filter(Boolean);
}
