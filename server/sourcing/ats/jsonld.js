// schema.org JobPosting extraction. Career sites publish this markup for search engines
// (Google for Jobs), including sites that otherwise render their job lists with JavaScript.

function* walk(node) {
  if (Array.isArray(node)) {
    for (const n of node) yield* walk(n);
  } else if (node && typeof node === 'object') {
    yield node;
    if (node['@graph']) yield* walk(node['@graph']);
    if (node.itemListElement) yield* walk(node.itemListElement);
    if (node.item) yield* walk(node.item);
  }
}

const isType = (n, t) => [].concat(n?.['@type'] || []).some((x) => String(x).toLowerCase() === t.toLowerCase());

/** Every JobPosting object in the page's <script type="application/ld+json"> blocks. */
export function extractJobPostings(html) {
  const out = [];
  for (const m of String(html || '').matchAll(/<script[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    let data;
    try {
      data = JSON.parse(m[1].trim().replace(/^<!\[CDATA\[|\]\]>$/g, ''));
    } catch {
      // Some sites put raw newlines inside strings; try once more with them escaped.
      try {
        data = JSON.parse(m[1].trim().replace(/[\n\r\t]+/g, ' '));
      } catch {
        continue;
      }
    }
    for (const n of walk(data)) if (isType(n, 'JobPosting')) out.push(n);
  }
  return out;
}

function placeText(place) {
  const a = place?.address || place;
  if (!a) return '';
  if (typeof a === 'string') return a;
  return [a.addressLocality, a.addressRegion, a.addressCountry?.name || a.addressCountry].filter((x) => x && typeof x === 'string').join(', ');
}

/** Normalize the fields we need from one JobPosting object. */
export function jobPostingFields(p) {
  const locs = [].concat(p.jobLocation || []).map(placeText).filter(Boolean);
  const remote = String(p.jobLocationType || '').toUpperCase().includes('TELECOMMUTE');
  const applicant = [].concat(p.applicantLocationRequirements || []).map((x) => x?.name).filter(Boolean);
  const ident = p.identifier && typeof p.identifier === 'object' ? p.identifier.value ?? p.identifier.name : p.identifier;
  return {
    title: typeof p.title === 'string' ? p.title : p.name,
    description: p.description || '',
    datePosted: p.datePosted || null,
    validThrough: p.validThrough || null,
    location: [...locs, ...(remote ? [`Remote${applicant.length ? ` (${applicant.join(', ')})` : ''}`] : [])].join('; '),
    isRemote: remote,
    identifier: ident != null ? String(ident) : null,
    url: p.url || null,
    company: p.hiringOrganization?.name || null,
    employmentType: [].concat(p.employmentType || []).join(', ') || null,
  };
}
