// Pure classification helpers: role family, seniority and location class for a posting.
// Kept free of I/O so they are cheap to unit test.

// Order matters: the first family whose pattern matches wins.
export const ROLE_FAMILIES = [
  ['app_support', /\b(application|applications|app|production|prod|platform|systems?)\s+support\b|\bl2 support\b|\bsupport engineer\b/i],
  ['sre_devops', /\b(site reliability|sre|devops|dev ops|reliability engineer|platform engineer|cloud (engineer|operations)|observability|release engineer|build engineer)\b/i],
  ['qa_test', /\b(qa|quality assurance|software quality|sdet|software (development )?engineer in test|test (automation )?(engineer|analyst|lead)|software tester|tester|testing analyst|automation tester)\b/i],
  // A bare "Support Specialist" is too often billing, sales or admin support: require an IT qualifier.
  ['tech_support', /\b(technical support|tech support|it support|help ?desk|service ?desk|desktop support|end[- ]user (support|computing|services)|(it|computer|software|systems?|network|technology) support (analyst|specialist|technician|engineer|representative|associate)|it technician|deskside|it specialist|it analyst|field (it|technology) technician)\b/i],
  // A bare "Systems Engineer" is usually aerospace/defense systems engineering in DFW: require an IT qualifier.
  ['it_ops', /\b(systems? administrator|sysadmin|it operations|noc|network operations|operations center|systems? analyst|(it|windows|linux|unix|cloud|network|infrastructure|server|storage|vmware|citrix|microsoft|m365|o365|endpoint|desktop|identity|iam|active directory) (systems? )?engineer|infrastructure (analyst|engineer)|(windows|linux|unix)( server)? (administrator|engineer)|server administrator|monitoring analyst|it operations analyst)\b/i],
];

// Titles that are the target work under another name. Tried only after every core family, so
// "IT Operations Engineer" stays it_ops and "QA Integration Engineer" stays qa_test. Each phrase has
// its own look-alikes: for engineers the industry word usually names the customer ("Implementation
// Engineer - Mortgage Software" is the target work), so only physical engineering is left out; for
// analysts and administrators it names the system they run (Epic, PeopleSoft, payroll), so domain
// systems are left out. A bare "Production/Operations Engineer" is mostly plant, oil-field or
// logistics work, a bare "Implementation Consultant/Specialist" is often sales-side onboarding, and
// a bare or "Operations" "Support Analyst" is often back-office support, so all need a qualifier.
const PHYSICAL_ENGINEERING = /\b(plant|power plant|power systems|grid|utility|water|wastewater|refinery|petroleum|oil|gas|upstream|drilling|well(site)?|reservoir|completions|mining|broadcast|audio|television|tv|av|live events?|flight|rail|airline|satellite|spacecraft|mission|wind|solar|molding|plastics|pharma|stationary|vehicle|payload|weapons?|robotics|controls|packaging|powertrain|ran|5g|lte|optical|firmware|yield|semiconductor|ev|adas|hv|battery|silicon|photonics?|propulsion|asic|fpga|rtl|pcba?|composites|assembly|process integration|module integration|device integration|medical devices?|systems integration|test integration|field|automotive|aerospace|defen[cs]e|manufacturing|distribution center|fulfillment|logistics)\b/i;
const DOMAIN_SYSTEMS = /\b(epic|cerner|meditech|ehr|emr|pacs|beaker|radiant|cupid|ambulatory|inpatient|optime|willow|beacon|health information|clinical|imaging|lab|laboratory|radiology|revenue cycle|hcm|hris|payroll|kronos|ukg|workday|successfactors|peoplesoft|hyperion|sap fico|finance|financials?|accounting|treasury|benefits|fraud|mortgage|loan|credit|banking|claims?)\b/i;
const WIDE_FAMILIES = [
  ['app_support', /\b(implementation|integrations?) engineer\b|\btechnical implementation (specialist|consultant|analyst|engineer)\b/i, PHYSICAL_ENGINEERING],
  ['app_support', /\bapplications? (analyst|administrator)\b/i, DOMAIN_SYSTEMS],
  ['sre_devops', /\b(technical|tech|saas|cloud|platform|infrastructure|data ?center|it|site|systems?|software|biztech|ai|ml) operations engineer\b/i, PHYSICAL_ENGINEERING],
  ['tech_support', /\b(production|product|technical|application) support analyst\b/i, DOMAIN_SYSTEMS],
];

// Titles that look like a family match but are out of scope for this candidate.
const EXCLUDE_TITLE = new RegExp([
  '\\b(intern|internship|co-op|student|apprentice|fellow(ship)?)\\b',
  '\\b(director|vice president|vp|head of|chief|manager|principal|distinguished|architect|supervisor|managing director|superintendent)\\b',
  '^md\\b',
  // Engineering disciplines and trades whose titles reuse "support engineer", "systems", "test".
  '\\b(construction|mechanical|electrical|civil|structural|chemical|manufacturing|maintenance technician|facilities|hvac|welding|welder|environmental|biomedical|avionics|aircraft|flight test|test pilot|hardware test|rf test|pcb|semiconductor process|process engineer|field service|rtl design engineer|asic design|fpga design|silicon (design|validation))\\b',
  // Business-system analyst roles that need domain expertise (HR, payroll, finance, clinical).
  '\\b(hr|hris|human resources|payroll|finance|financial|accounting|benefits|tax|treasury|procurement|supply chain|clinical|ehr|epic|revenue cycle|actuarial)\\b[^,]*\\b(analyst|specialist|engineer|administrator)\\b',
  '\\b(sales|account executive|recruit(er|ing)|marketing|legal|attorney|paralegal)\\b',
  '\\b(nurse|rn|clinical|patient|pharmac\\w*|physician|therapist|medical assistant)\\b',
  '\\b(driver|mechanic|warehouse|forklift|janitor|custodian|cook|bartender|expeditor|dishwasher|busser|restaurant)\\b',
  '\\b(customer service|call center|collections|billing|administrative support|admin support|sales support|order support)\\b',
  // Manufacturing / physical quality roles, not software QA.
  '\\b(quality (inspector|technician|control inspector|auditor)|inspector|food safety|supplier quality|laborator(y|ies)|lab qa|clinical lab)\\b',
].join('|'), 'i');

export function classifyRole(title) {
  const t = String(title || '');
  if (!t.trim()) return { family: null, excluded: true, reason: 'empty title' };
  const ex = t.match(EXCLUDE_TITLE);
  if (ex) return { family: null, excluded: true, reason: `excluded title term "${ex[0]}"` };
  for (const [family, re] of ROLE_FAMILIES) {
    if (re.test(t)) return { family, excluded: false, reason: null };
  }
  for (const [family, re, lookalike] of WIDE_FAMILIES) {
    if (re.test(t) && !lookalike.test(t)) return { family, excluded: false, reason: null };
  }
  return { family: null, excluded: true, reason: 'no target role family' };
}

export function seniorityOf(title) {
  const t = String(title || '').toLowerCase();
  if (/\b(staff|lead|sr\.?|senior|iii|iv|level 3|level 4)\b/.test(t)) return 'senior';
  if (/\b(junior|jr\.?|entry|associate|i\b|level 1|graduate|early career)\b/.test(t)) return 'junior';
  return 'mid';
}

const DFW_RE = /\b(dallas|fort worth|ft\.? worth|frisco|plano|the colony|southlake|irving|arlington|carrollton|lewisville|richardson|garland|mckinney|denton|grapevine|addison|allen|grand prairie|coppell|colleyville|flower mound|euless|bedford|hurst|westlake|little elm|midlothian|roanoke|farmers branch|prosper|celina|murphy|sachse|wylie|forney|mansfield|north richland hills|keller|trophy club|university park|highland park|rowlett|rockwall|las colinas|dfw)\b/i;
const TEXAS_RE = /\b(tx|texas|austin|houston|san antonio|el paso)\b/i;
const REMOTE_RE = /\b(remote|work from home|wfh|anywhere|telecommute|virtual)\b/i;
const US_RE = /\b(united states|usa|u\.s\.a?\.?|us|north america)\b/i;
const US_STATE_RE = /,\s*(al|ak|az|ar|ca|co|ct|de|fl|ga|hi|id|il|in|ia|ks|ky|la|me|md|ma|mi|mn|ms|mo|mt|ne|nv|nh|nj|nm|ny|nc|nd|oh|ok|or|pa|ri|sc|sd|tn|ut|vt|va|wa|wv|wi|wy|dc)\b/i;
const US_STATE_NAME_RE = /\b(alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming)\b/i;
const NON_US_RE = /\b(india|hyderabad|bangalore|bengaluru|pune|chennai|noida|gurgaon|mumbai|canada|toronto|vancouver|mexico|brazil|united kingdom|uk|london|ireland|dublin|germany|berlin|france|paris|poland|netherlands|spain|portugal|philippines|manila|singapore|japan|tokyo|china|australia|emea|apac|latam|costa rica|colombia|argentina)\b/i;

/**
 * Classify a location string. Remote postings are only "remote_us" when nothing
 * in the text points outside the US.
 * @returns {'dfw'|'texas'|'remote_us'|'remote_other'|'us_other'|'non_us'|'unknown'}
 */
export function classifyLocation(location, { isRemote = false } = {}) {
  const l = String(location || '').trim();
  const remote = isRemote || REMOTE_RE.test(l);
  if (!l) return remote ? 'remote_us' : 'unknown';
  if (DFW_RE.test(l)) return 'dfw';
  if (NON_US_RE.test(l) && !US_RE.test(l)) return remote ? 'remote_other' : 'non_us';
  if (remote) return 'remote_us';
  if (TEXAS_RE.test(l)) return 'texas';
  if (US_STATE_RE.test(l) || US_STATE_NAME_RE.test(l) || US_RE.test(l)) return 'us_other';
  return 'unknown';
}

/** Location classes this candidate can take: DFW on-site/hybrid, or US remote. */
export const ELIGIBLE_LOCATIONS = new Set(['dfw', 'remote_us']);

/**
 * Cheap pre-check before an adapter spends a request on a job's detail page:
 * false only when the location is clearly somewhere the candidate cannot work.
 */
export function mightBeEligible(location, opts) {
  return !['us_other', 'non_us', 'texas'].includes(classifyLocation(location, opts));
}

// Words that put a rejected title close to the target roles. Near-misses are kept in full and
// sampled for evaluation, because that is where a filter wrongly hides a good job.
const NEAR_MISS = /\b(support|qa|quality|test(er|ing)?|systems?|it|devops|reliability|sre|network|help ?desk|service ?desk|analyst|administrator|operations|infrastructure|platform|cloud|technician)\b/i;

/** Why a title was rejected, and whether it is a near-miss worth keeping for review. */
export function rejectionFor(title) {
  const { reason } = classifyRole(title);
  return { reason, nearMiss: NEAR_MISS.test(String(title || '')) };
}
