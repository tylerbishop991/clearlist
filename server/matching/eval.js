// Evaluation helpers: pick a blind sample of postings for a person to label, and compare the
// engine's decisions with those labels. Pure functions, so the sample and the numbers are testable.

export const LABELS = ['apply', 'maybe', 'no'];

/** Deterministic pseudo-random generator (mulberry32), so a seed gives the same sample every time. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(list, rand) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Pick a sample spread across what the engine thinks, so the labels test every part of it:
 * a third shown, a third just below the line, a third clearly hidden. Short bands are topped up
 * from the others. The result is shuffled so the order gives nothing away.
 * @param {{ key: string, score: number, status: string }[]} scored
 */
export function pickSample(scored, { size = 60, seed = 1, showAt = 60, borderline = 20 } = {}) {
  const rand = rng(seed);
  const bands = [
    scored.filter((s) => s.status === 'shown'),
    scored.filter((s) => s.status !== 'shown' && s.score >= showAt - borderline),
    scored.filter((s) => s.status !== 'shown' && s.score < showAt - borderline),
  ].map((band) => shuffle(band, rand));
  const picked = [];
  const want = Math.floor(size / bands.length);
  for (const band of bands) picked.push(...band.splice(0, want));
  // Top up from whatever is left, largest band first.
  for (const band of [...bands].sort((a, b) => b.length - a.length)) {
    while (picked.length < size && band.length) picked.push(band.shift());
  }
  return shuffle(picked, rand).map((s) => s.key);
}

/**
 * Compare engine decisions with labels. "apply" and "maybe" both count as worth showing; the
 * engine is judged on whether it showed them and hid the "no"s.
 * @param {Record<string, { label: string }>} labels keyed like `results`
 * @param {{ key: string, score: number, status: string, title: string }[]} results
 */
export function compare(labels, results) {
  const rows = results.filter((r) => LABELS.includes(labels[r.key]?.label));
  const wanted = (r) => labels[r.key].label !== 'no';
  const shown = rows.filter((r) => r.status === 'shown');
  const truePos = shown.filter(wanted).length;
  const allWanted = rows.filter(wanted).length;
  const ratio = (a, b) => (b ? Math.round((100 * a) / b) : null);
  const meanScore = (label) => {
    const s = rows.filter((r) => labels[r.key].label === label).map((r) => r.score);
    return s.length ? Math.round(s.reduce((x, y) => x + y, 0) / s.length) : null;
  };
  return {
    labelled: rows.length,
    counts: Object.fromEntries(LABELS.map((l) => [l, rows.filter((r) => labels[r.key].label === l).length])),
    // Of the jobs shown, how many were worth showing.
    precision: ratio(truePos, shown.length),
    // Of the jobs worth showing, how many were shown.
    recall: ratio(truePos, allWanted),
    meanScore: Object.fromEntries(LABELS.map((l) => [l, meanScore(l)])),
    missed: rows.filter((r) => wanted(r) && r.status !== 'shown').sort((a, b) => b.score - a.score),
    wrongShown: rows.filter((r) => !wanted(r) && r.status === 'shown').sort((a, b) => b.score - a.score),
  };
}
