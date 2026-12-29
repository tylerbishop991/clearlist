// Pure classification helpers: role family, seniority and location class for a posting.
// Kept free of I/O so they are cheap to unit test.

// Order matters: the first family whose pattern matches wins.
export const ROLE_FAMILIES = [
  ['app_support', /\b(application|applications|app|production|prod|platform|systems?)\s+support\b|\bl2 support\b|\bsupport engineer\b/i],
  ['sre_devops', /\b(site reliability|sre|devsecops|devops|dev ops|reliability engineer|(?<!test\s+|qa\s+)platform engineer|cloud (engineer|operations)|observability|release engineer|build engineer|ci\/cd engineer|deployment engineer|environment engineer|infrastructure automation)\b/i],
  ['qa_test', /\b(qa|qa\/qe|quality assurance|software quality|quality engineer(ing)?|sdet|software (development )?engineer in test|test (automation |infrastructure |platform |framework |systems? |tooling )?(engineer|analyst|lead|developer)|software tester|tester|testing analyst|automation tester)\b/i],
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
  '\\b(quality (inspector|technician|control inspector|auditor)|inspector|food safety|(supplier|manufacturing|hardware|automotive|aerospace|medical device|mechanical|electrical|design|plant|field|customer|vendor) quality|laborator(y|ies)|lab qa|clinical lab)\\b',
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
// "Eastern Time zone": a time zone in place of a place is a remote job.
const REMOTE_RE = /\b(remote|work from home|wfh|anywhere|telecommute|virtual|time ?zones?)\b/i;
const US_RE = /\b(united states|usa|u\.s\.a?\.?|us|north america)\b/i;
const US_STATE_RE = /,\s*(al|ak|az|ar|ca|co|ct|de|fl|ga|hi|id|il|in|ia|ks|ky|la|me|md|ma|mi|mn|ms|mo|mt|ne|nv|nh|nj|nm|ny|nc|nd|oh|ok|or|pa|ri|sc|sd|tn|ut|vt|va|wa|wv|wi|wy|dc)\b/i;
const STATE_NAMES = 'alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming';
const US_STATE_NAME_RE = new RegExp(`\\b(${STATE_NAMES})\\b`, 'i');
const NON_US_RE = new RegExp(`\\b(${[
  'india|hyderabad|bangalore|bengaluru|pune|chennai|noida|gurgaon|mumbai|delhi|kolkata|ahmedabad',
  'canada|toronto|vancouver|montreal|ottawa|calgary|quebec|mexico|guadalajara|monterrey|brazil|s[aã]o paulo|rio de janeiro',
  'united kingdom|uk|england|scotland|wales|london|manchester|nottingham|edinburgh|glasgow|belfast|ireland|dublin',
  'germany|berlin|munich|hamburg|frankfurt|france|paris|poland|warsaw|krak[oó]w|wroc[lł]aw|netherlands|amsterdam|spain|madrid|barcelona',
  'portugal|lisbon|italy|milan|rome|switzerland|zurich|geneva|austria|vienna|belgium|brussels|luxembourg|denmark|copenhagen',
  'sweden|stockholm|uppsala|j[aä]rf[aä]lla|gothenburg|norway|oslo|finland|helsinki|espoo|tampere|iceland|european union|europe|czech|prague|slovakia|hungary|budapest',
  'romania|bucharest|cluj|bulgaria|sofia|serbia|belgrade|croatia|zagreb|slovenia|greece|athens|cyprus|malta|ukraine|kyiv',
  'lithuania|vilnius|latvia|riga|estonia|tallinn|turkey|istanbul|israel|tel aviv|haifa|jerusalem|saudi arabia|riyadh|uae|dubai|abu dhabi',
  'qatar|doha|egypt|cairo|morocco|nigeria|lagos|kenya|nairobi|south africa|johannesburg|cape town|pakistan|karachi|lahore|bangladesh|dhaka|sri lanka|colombo',
  // Seen on national boards with a remote flag. Panama and Santa Cruz alone are left out: US towns.
  'south america|bolivia|guatemala|el salvador|paraguay|nicaragua|ecuador|honduras|belize|guyana|suriname',
  'tbilisi|utrecht|rotterdam|eindhoven|bratislava|ljubljana|milton keynes|chengdu|pondicherry',
  'philippines|manila|cebu|singapore|malaysia|kuala lumpur|penang|perai|thailand|bangkok|vietnam|ho chi minh|hanoi|indonesia|jakarta',
  'japan|tokyo|osaka|korea|seoul|china|beijing|shanghai|shenzhen|hong kong|taiwan|taipei|australia|sydney|melbourne|brisbane|nsw|new zealand|auckland',
  'caribbean|jamaica|barbados|bahamas|trinidad',
  'emea|apac|latam|costa rica|colombia|bogot[aá]|medell[ií]n|argentina|buenos aires|chile|peru|lima|uruguay|montevideo',
].join('|')})\\b`, 'i');
// ISO country codes written after a comma at the end ("Budapest, HU", "Quận 10, VN"). Codes that are
// also US state codes (CO, DE, IL, IN, GA, AR, ID, PA, CA, MA, ...) are left out on purpose, and so
// are SE and IT ("Remote, SE" is the US Southeast; IT is a department).
const COUNTRY_CODE_RE = /,\s*(AU|BG|HU|RO|VN|NL|FR|ES|PT|PL|CZ|SK|GR|TR|IE|BE|CH|AT|DK|NO|FI|UA|LT|LV|EE|RS|HR|SI|ISR|AE|SA|KR|JP|CN|TW|HK|SG|MY|TH|PH|NZ|ZA|NG|KE|EG|BR|CL|MX|CR|GB|UK)\s*$/;
const STATE_CODES = 'AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|UT|VT|VA|WA|WV|WI|WY|DC';
// "McLean VA", "Riverwoods IL": a capitalised place then a state code in capitals, no comma. Work
// modes ("Hybrid IN", "Onsite OR", "Office ME") are not places.
const CITY_STATE_RE = new RegExp(`\\b(?!(?:[Hh]ybrid|[Oo]n-?[Ss]ite|[Oo]ffice|[Ii]n-[Oo]ffice|[Ff]ield|[Rr]emote|HYBRID|ONSITE|OFFICE|REMOTE)\\b)[A-Z][A-Za-z.'-]+\\s+(${STATE_CODES})\\b(?![a-z-])`);
// What may follow a state for it to end the place: the end, a separator, a ZIP or a country.
const PLACE_END = '(?=\\s*(?:$|[;|/(),]|\\d{5}|-\\s|(?:[Oo][Rr]|[Aa][Nn][Dd])\\b|&))';
// A state right after a place name: case-sensitive codes, so "or", "in", "ok" and "me" are words.
// "New York" and "Washington" are left out of the names: they are also cities in a list of cities.
const STATE_AFTER_CODE_RE = new RegExp(`^\\s*,?\\s*(?:TX|${STATE_CODES})\\b${PLACE_END}`);
// Foreign places that are also US town names ("Athens, GA", "Vienna, VA", "Paris, TX"): only these
// can be cancelled by a state that follows. "Pune, IN" is India, not Indiana.
const US_NAMESAKE_RE = /^(london|paris|berlin|dublin|manchester|nottingham|glasgow|edinburgh|athens|vienna|lima|rome|milan|geneva|lisbon|melbourne|sofia|riga|cairo|warsaw|peru|delhi|mexico|wales|scotland|england|sweden|norway|denmark|belgium|poland|vancouver|amsterdam|hamburg|brussels|china|uk)$/i;
const STATE_AFTER_NAME_RE = new RegExp(`^\\s*,?\\s*(?:${STATE_NAMES.replace(/\|?(new york|washington)/g, '')})\\b${PLACE_END}`, 'i');
const followedByState = (rest) => STATE_AFTER_CODE_RE.test(rest) || STATE_AFTER_NAME_RE.test(rest);
// "NC, Raleigh": the state first.
const STATE_FIRST_RE = new RegExp(`^(${STATE_CODES})\\s*,`);
// Large US places that postings often name without a state.
const US_CITY_RE = /\b(san francisco|sf bay area|bay area|palo alto|mountain view|sunnyvale|san jose|menlo park|redwood city|san mateo|santa clara|cupertino|oakland|seattle|bellevue|redmond|kirkland|new york|nyc|brooklyn|manhattan|boston|chicago|atlanta|denver|boulder|los angeles|san diego|irvine|phoenix|scottsdale|tempe|salt lake city|lehi|miami|tampa|orlando|washington,? d\.?c\.?|philadelphia|pittsburgh|detroit|minneapolis|nashville|charlotte|raleigh|durham|portland|mclean|reston|herndon|columbus|cincinnati|cleveland|indianapolis|kansas city|st\.? louis|baltimore|richmond|las vegas|sacramento|tysons)\b/i;
const DFW_ALL_RE = new RegExp(DFW_RE.source, 'gi');
const NON_US_ALL_RE = new RegExp(NON_US_RE.source, 'gi');
// "PHL Remote", "Remote - PHL": the Philippines, as some boards write it (a bare PHL may be Philadelphia).
const PHL_REMOTE_RE = /\bphl\s*[-,]?\s*remote\b|\bremote\s*[-,]?\s*phl\b/i;
// The text says the job is not remote, whatever the board's remote flag says.
const ONSITE_RE = /\b(hybrid|on-?site|in-?office)\b/i;
// A title that names a region or country outside the US ("Technical Support Engineer - APAC"),
// and no US one, is that region's job whatever the location field says.
const TITLE_NON_US_RE = /\b(apac|emea|latam|latin america|india|europe|uk|united kingdom|ireland|germany|canada|australia|japan|singapore|philippines|brazil|mexico|caribbean)\b|\bu\.k\./i;
// "US" in capitals only: "work with us" is not the country.
const titleNamesUs = (t) => /\b(US|USA|U\.S\.?)(?![A-Za-z])/.test(t) || /\b(united states|amer|north america)\b|(?<!(?:latin|south|central) )\bamericas?\b/i.test(t);
// "Remote" as the job's setup in a title ("(remote)", "- US Remote", "Remote - ..."), not as part of
// a job name ("Remote Sensing Engineer", "Remote Access Systems").
const TITLE_REMOTE_RE = /\bremote\s*(?:$|[)\]\-–—,|/;:])/i;
const TX_AFTER_RE = new RegExp(`^\\s*,?\\s*(?:TX\\b|texas\\b)`, 'i');

/**
 * True when some DFW place in the text is not another state's town: "Arlington, VA", "Plano, IL",
 * "Arlington Heights, IL" and "Allen Park, MI" are not DFW; "Dallas, TX; Arlington, VA" is.
 */
function namesDfw(l) {
  for (const m of l.matchAll(DFW_ALL_RE)) {
    const rest = l.slice(m.index + m[0].length);
    if (/^\s+(heights|park)\b/i.test(rest)) continue;
    // "Dallas, OK" is "remote OK" or "OK to relocate": there is no Dallas, Oklahoma.
    if (!TX_AFTER_RE.test(rest) && !/^\s*,?\s*OK\b/.test(rest) && followedByState(rest)) continue;
    return true;
  }
  return false;
}

/**
 * True when the text names a place outside the US. A foreign-sounding US town ("Athens, GA",
 * "Vienna, VA", "Lima, OH") is followed by its state, and "New England" / "New Mexico" are US.
 * "Chennai, TN, IN" stays foreign: the code after the state is a country.
 */
function namesNonUs(l) {
  if (COUNTRY_CODE_RE.test(l)) return true;
  for (const m of l.matchAll(NON_US_ALL_RE)) {
    // "New England", "New Mexico" (New South Wales stays Australian: "south" comes before "wales").
    if (/^(england|mexico|wales)$/i.test(m[0]) && /\bnew\s+$/i.test(l.slice(0, m.index))) continue;
    const rest = l.slice(m.index + m[0].length);
    // DE after a foreign city is Germany ("Berlin, DE"), not Delaware.
    if (US_NAMESAKE_RE.test(m[0]) && followedByState(rest) && !/^\s*,?\s*DE\b/.test(rest) && !/^\s*,?\s*[A-Z]{2}\s*,\s*[A-Z]{2}\b/.test(rest)) continue;
    return true;
  }
  return false;
}

/** True when the text names a US city or state (not just the country). */
const namesUsPlace = (l) => TEXAS_RE.test(l) || US_STATE_RE.test(l) || US_STATE_NAME_RE.test(l) || CITY_STATE_RE.test(l) || STATE_FIRST_RE.test(l) || US_CITY_RE.test(l);
// One entry of a list that is the US as a whole: "United States", "US", "USA".
const US_COUNTRY_ENTRY_RE = /^\s*(united states( of america)?|usa|us|u\.s\.a?\.?)\s*$/i;

/**
 * Classify a location string. A job is "remote_us" only when remote is explicit and nothing
 * contradicts it:
 * - the text (or the title) says remote, and no place in it is outside the US; or
 * - only the board's remote flag says so, and the text names no specific US place: a site name
 *   ("Corporate Headquarters"), nothing, or the US as a whole. A flag next to a named city
 *   ("New York City", "Sunnyvale, CA") is an office job there.
 * A list of places is DFW when any of them is DFW, and US-remote only through one of the above.
 * A title naming a region outside the US ("- APAC") makes the job that region's.
 * @param {string} location
 * @param {{ isRemote?: boolean, title?: string }} [opts]
 * @returns {'dfw'|'texas'|'remote_us'|'remote_other'|'us_other'|'non_us'|'unknown'}
 */
export function classifyLocation(location, { isRemote = false, title = '' } = {}) {
  const l = String(location || '').trim();
  const t = String(title || '');
  // A remote title counts unless the location text says hybrid or on-site.
  const saysRemote = REMOTE_RE.test(l) || (TITLE_REMOTE_RE.test(t) && !ONSITE_RE.test(l));
  // A board's remote flag counts unless the text says hybrid or on-site.
  const flagged = isRemote && !ONSITE_RE.test(l);
  const remote = saysRemote || flagged;
  if (l && namesDfw(l)) return 'dfw';
  // A non-US region in the title wins only when the location names no US place: "India Expansion"
  // in a San Francisco job is a team name.
  if (TITLE_NON_US_RE.test(t) && !titleNamesUs(t) && !US_RE.test(l) && !namesUsPlace(l)) return remote ? 'remote_other' : 'non_us';
  if (!l) return remote ? 'remote_us' : 'unknown';
  const phl = PHL_REMOTE_RE.test(l) && !US_RE.test(l) && !US_STATE_RE.test(l); // else Philadelphia
  if (phl || (namesNonUs(l) && !US_RE.test(l))) return remote ? 'remote_other' : 'non_us';
  if (saysRemote) return 'remote_us';
  // Only the flag says remote: it holds when the text names no US city or state, or lists the US
  // as a whole ("Chicago, US; United States"). Workday gives site names and drops a US country.
  if (flagged && (!namesUsPlace(l) || l.split(/[;|]/).some((e) => US_COUNTRY_ENTRY_RE.test(e)))) return 'remote_us';
  if (TEXAS_RE.test(l)) return 'texas';
  if (namesUsPlace(l) || US_RE.test(l)) return 'us_other';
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
