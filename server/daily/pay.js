// Pay text as one annual figure, or null when it cannot be read with confidence.
//   "$25 - $32 per hour" -> 59,280   "$72,000 - $95,000" -> 83,500   "$65-85k" -> 75,000
// Only an explicit hour (or month) unit annualises; a bare small amount is dropped, never guessed.
const NUM = String.raw`(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)`;
const RANGE = new RegExp(String.raw`\$\s?${NUM}\s?([kK])?(?:\s*(?:-|–|—|to)\s*\$?\s?${NUM}\s?([kK])?)?`);

export function annualPay(text) {
  if (!text) return null;
  const s = String(text);
  const m = s.match(RANGE);
  if (!m) return null;
  const n = (v) => Number(v.replace(/,/g, ''));
  let lo = n(m[1]);
  let hi = m[3] ? n(m[3]) : lo;
  // A "k" on either bound applies to a bare bound under 1,000: "$100-$120k", "$65-85k".
  if (m[2] || m[4]) {
    if (m[2] || lo < 1000) lo *= 1000;
    if (m[4] || hi < 1000) hi *= 1000;
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo <= 0) return null;
  let mid = (Math.min(lo, hi) + Math.max(lo, hi)) / 2;
  if (/\b(?:per\s+hour|hourly|an\s+hour|hour|hr)\b|\/\s?h(?:ou)?r\b/i.test(s)) mid *= 2080;
  else if (/\b(?:per\s+month|monthly|month|mo)\b|\/\s?mo(?:nth)?\b/i.test(s)) mid *= 12;
  return mid >= 20000 && mid <= 400000 ? Math.round(mid) : null;
}
