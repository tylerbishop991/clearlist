// Shared by readers whose feeds give each location a country code (Breezy, Workable, Rippling).
// The location classifier only knows some country names, so a feed's own codes decide: a posting
// whose every location is outside the US is non_us (or remote_other when remote), whatever its
// place text says ("Mansfield", "Arlington" or a remote "Middle East" role must not read as DFW).

/** Overrides job.locClass when every location's country code is known and none is the US. */
export function applyCountries(job, codes) {
  if (!allForeign(codes)) return job;
  job.locClass = job.isRemote ? 'remote_other' : 'non_us';
  return job;
}

/** "City, ST" for US places, "City, Country" otherwise. */
export function placeText({ city, region, country, countryCode }) {
  const us = !countryCode || String(countryCode).toUpperCase() === 'US';
  return [city, us ? region : null, us ? null : country].filter(Boolean).join(', ');
}

/** True when every location has a known country code and none is the US (no point reading the posting). */
export function allForeign(codes) {
  const known = codes.filter(Boolean).map((c) => String(c).toUpperCase());
  return known.length > 0 && known.length === codes.length && !known.includes('US');
}
