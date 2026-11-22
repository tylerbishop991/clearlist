// Current controls and saved score time are separate facts. This does not assert
// that the saved results were scored with these settings.
export function screeningModel({ settings, profile, scoredAt, now, changedAt = [], attempt = null }) {
  const rules = settings?.rejectRules;
  const current = Date.parse(now);
  const timestamp = (value) => {
    const n = typeof value === 'number' ? value : Date.parse(value);
    return Number.isFinite(n) && n <= current + 1000 ? n : null;
  };
  const scored = timestamp(scoredAt);
  const attempted = timestamp(attempt?.at);
  let matchState = null;
  let message = null;
  if (attempted !== null && (scored === null || attempted >= scored) && attempt?.state === 'failed') {
    matchState = 'failed';
    message = 'Settings were saved, but results were not re-checked. Earlier results are still shown.';
  } else if (attempted !== null && (scored === null || attempted >= scored) && attempt?.state === 'pending') {
    matchState = 'pending';
    message = 'Settings were saved. Re-check the results in Settings.';
  } else if (scored !== null && changedAt.some((value) => {
    const changed = timestamp(value);
    return changed !== null && changed > scored;
  })) {
    matchState = 'pending';
    message = 'Settings or profile files changed after these results were scored. Re-check them in Settings.';
  }
  return {
    locations: Array.isArray(profile?.eligibleLocations) ? [...profile.eligibleLocations] : null,
    seniority: rules?.seniority ? { enabled: rules.seniority.enabled, levels: [...rules.seniority.levels] } : null,
    years: rules?.yearsAbove ? { enabled: rules.yearsAbove.enabled, max: rules.yearsAbove.max } : null,
    showAt: settings?.matching?.showAt ?? null,
    scoredAt: scored === null ? null : new Date(scored).toISOString(),
    matchState,
    message,
  };
}
