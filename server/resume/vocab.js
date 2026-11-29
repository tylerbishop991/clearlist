// The résumé agent's fixed vocabulary: tool aliases, what a tool may be generalised to, verb
// strength, and phrasings that are never allowed. Plain data, so the checks can't be argued with.

/** Surface forms that name the same tool. The key is the canonical name. Matching ignores case. */
export const ALIASES = {
  Kubernetes: ['Kubernetes', 'K8s'],
  'AWS EKS': ['AWS EKS', 'EKS', 'Amazon EKS', 'Elastic Kubernetes Service'],
  AWS: ['AWS', 'Amazon Web Services'],
  EC2: ['EC2'],
  S3: ['S3'],
  CloudWatch: ['CloudWatch'],
  'Azure AD': ['Azure AD', 'Azure Active Directory', 'Entra ID', 'Microsoft Entra ID'],
  Azure: ['Azure'],
  'Azure DevOps': ['Azure DevOps'],
  'CI/CD': ['CI/CD', 'CI / CD', 'continuous integration'],
  Jenkins: ['Jenkins'],
  'GitHub Actions': ['GitHub Actions'],
  GitHub: ['GitHub'],
  GitLab: ['GitLab'],
  Git: ['Git'],
  Helm: ['Helm'],
  Python: ['Python'],
  Java: ['Java'],
  'Spring Boot': ['Spring Boot'],
  '.NET': ['.NET'],
  PowerShell: ['PowerShell'],
  Bash: ['Bash', 'shell scripting'],
  SQL: ['SQL'],
  'SQL Server': ['SQL Server', 'MSSQL'],
  'T-SQL': ['T-SQL'],
  'Oracle SQL': ['Oracle SQL', 'Oracle'],
  'SQL Developer': ['SQL Developer'],
  ClickHouse: ['ClickHouse'],
  MySQL: ['MySQL'],
  PostgreSQL: ['PostgreSQL', 'Postgres'],
  MongoDB: ['MongoDB'],
  Splunk: ['Splunk'],
  Kibana: ['Kibana'],
  Elasticsearch: ['Elasticsearch', 'ELK'],
  Grafana: ['Grafana'],
  Prometheus: ['Prometheus'],
  Datadog: ['Datadog'],
  Jira: ['Jira'],
  ServiceNow: ['ServiceNow'],
  Confluence: ['Confluence'],
  Linux: ['Linux'],
  SSH: ['SSH'],
  Windows: ['Windows'],
  'Windows Server': ['Windows Server'],
  Docker: ['Docker'],
  Terraform: ['Terraform'],
  Ansible: ['Ansible'],
  Playwright: ['Playwright'],
  Selenium: ['Selenium'],
  Cypress: ['Cypress'],
  Postman: ['Postman'],
  'REST Assured': ['REST Assured', 'RestAssured'],
  XML: ['XML'],
  'C#': ['C#'],
  JavaScript: ['JavaScript'],
  TypeScript: ['TypeScript'],
  Golang: ['Golang'],
};

/**
 * What a tool may be described as more generally. Generalising up is honest (EKS work is AWS and
 * Kubernetes work); going down or sideways is not (SQL never becomes MySQL, AWS never becomes EC2).
 */
export const BROADER = {
  'AWS EKS': ['Kubernetes', 'AWS'],
  EC2: ['AWS'],
  S3: ['AWS'],
  CloudWatch: ['AWS'],
  'Azure AD': ['Azure'],
  'Azure DevOps': ['Azure', 'CI/CD'],
  'Oracle SQL': ['SQL'],
  'SQL Developer': ['SQL'],
  'SQL Server': ['SQL'],
  'T-SQL': ['SQL'],
  ClickHouse: ['SQL'],
  MySQL: ['SQL'],
  PostgreSQL: ['SQL'],
  Jenkins: ['CI/CD'],
  'GitHub Actions': ['CI/CD', 'GitHub', 'Git'],
  GitLab: ['CI/CD', 'Git'],
  GitHub: ['Git'],
  'Spring Boot': ['Java'],
  Helm: ['Kubernetes'], // Helm charts deploy to Kubernetes
};

/** Verbs by how much ownership they claim: 1 did the work, 2 made something, 3 owned or led it. Any tense. */
export const VERBS = {
  1: ['used', 'ran', 'supported', 'assisted', 'tested', 'validated', 'verified', 'monitored', 'executed', 'maintained', 'triaged',
    'investigated', 'documented', 'troubleshot', 'reviewed', 'analyzed', 'analysed', 'tracked', 'resolved', 'performed', 'operated',
    'collected', 'compared', 'checked', 'logged', 'reported', 'escalated', 'coordinated', 'handled', 'provided', 'participated', 'worked',
    'administered', 'configured', 'diagnosed', 'traced', 'covered', 'learned', 'completed', 'earned', 'studied', 'restarted', 'read',
    'partnered', 'collaborated', 'identified', 'confirmed', 'updated', 'prepared', 'trained', 'answered', 'helped', 'kept',
    'parsed', 'triggered', 'distinguished', 'processed', 'scheduled', 'reconciled', 'inspected', 'served', 'taught'],
  2: ['drafted', 'compiled', 'wrote', 'automated', 'scripted', 'built', 'developed', 'implemented', 'created', 'improved', 'reduced', 'cut', 'streamlined',
    'standardized', 'standardised', 'optimized', 'optimised', 'migrated', 'deployed', 'integrated', 'engineered', 'authored', 'produced',
    'introduced', 'delivered', 'refactored', 'chained', 'converted'],
  3: ['designed', 'owned', 'led', 'architected', 'approved', 'managed', 'spearheaded', 'drove', 'established', 'directed', 'founded',
    'launched', 'headed', 'pioneered', 'oversaw', 'championed', 'orchestrated', 'supervised', 'mentored', 'governed', 'signed off',
    'redesigned', 'overhauled', 'revamped', 'transformed', 'reengineered', 'rearchitected', 'modernized', 'modernised', 'instituted', 'initiated',
    'guided', 'steered', 'chaired', 'commanded', 'masterminded', 'invented', 'conceived', 'authorized', 'authorised'],
};
// Other forms of the same verbs (present tense, -ing, irregulars), mapped to the listed form.
const IRREGULAR = { lead: 'led', leads: 'led', leading: 'led', run: 'ran', runs: 'ran', running: 'ran', write: 'wrote', writes: 'wrote', writing: 'wrote',
  build: 'built', builds: 'built', building: 'built', drive: 'drove', drives: 'drove', driving: 'drove', oversee: 'oversaw', oversees: 'oversaw', overseeing: 'oversaw',
  cut: 'cut', cuts: 'cut', cutting: 'cut', keep: 'kept', keeps: 'kept', keeping: 'kept', read: 'read', reads: 'read', reading: 'read', troubleshoot: 'troubleshot', troubleshooting: 'troubleshot' };
export const VERB_LEVEL = Object.fromEntries(Object.entries(VERBS).flatMap(([lvl, vs]) => vs.map((v) => [v, Number(lvl)])));

const IRREGULAR_FORMS = new Set(Object.values(IRREGULAR));
/** A verb's dictionary-ish form, so "cutting", "cuts" and "cut" compare equal ("leading" and "led" too). */
export function lemma(word) {
  const w = String(word).toLowerCase().replace(/[^a-z]/g, '');
  if (IRREGULAR[w]) return IRREGULAR[w];
  if (IRREGULAR_FORMS.has(w)) return w;
  return w.replace(/(ing|ed|es|s)$/, '').replace(/([^aeiou])\1$/, '$1').replace(/e$/, '');
}

/** The level of a word used as a verb (any tense), or undefined. "re-architected" counts as "architected". */
export function verbLevel(word) {
  const w = String(word).toLowerCase().replace(/^re-/, '').replace(/[^a-z]/g, '');
  if (!w) return undefined;
  const base = IRREGULAR[w] || w;
  if (VERB_LEVEL[base] != null) return VERB_LEVEL[base];
  // Words that are more often nouns or adjectives in a bullet ("their own scripts", "test design").
  if (['own', 'design', 'direct', 'head', 'set'].includes(w)) return undefined;
  for (const form of [`${w}d`, `${w}ed`, w.replace(/ing$/, 'ed'), w.replace(/ing$/, 'ed').replace(/eed$/, 'ed'), w.replace(/es$/, 'ed'), w.replace(/s$/, 'ed'), w.replace(/ies$/, 'ied'), w.replace(/ing$/, '') + 'ed']) {
    if (form !== w && VERB_LEVEL[form] != null && VERB_LEVEL[form] >= 2) return VERB_LEVEL[form];
  }
  return undefined;
}

/** Phrases that read as AI-written or overclaim; never allowed anywhere on the page. */
export const BANNED = [
  'results-driven', 'results driven', 'detail-oriented', 'team player', 'go-getter', 'synergy', 'leverage', 'leveraged', 'leveraging',
  'spearhead', 'passionate about', 'proven track record', 'dynamic professional', 'seamlessly', 'cutting-edge',
  "in today's fast-paced", 'wheelhouse', 'hit the ground running', 'think outside the box', 'self-starter', 'value-add',
  'best-in-class', 'world-class', 'utilize', 'utilise', 'tasked with', 'responsible for a variety of', 'plethora', 'from scratch',
];

/** Words that add no information; allowed, but the auditor is told about them. */
export const INTENSIFIERS = ['complex', 'advanced', 'extensive', 'robust', 'innovative', 'cutting edge', 'highly', 'deep', 'expert'];

/** Hedge words that keep an estimated number honest. */
export const HEDGES = ['~', 'roughly', 'about', 'approximately', 'approx', 'around', 'nearly', 'almost', 'some', 'an estimated', 'est', 'close to'];

/** Number words, for matching "four stages" to a fact that says 4. "one" is left out: it is rarely a count ("one-on-one"). */
export const NUMBER_WORDS = {
  two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50,
  sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, dozen: 12, thousand: 1000, million: 1000000, billion: 1000000000,
};

/** Size words that state a quantity without a number: allowed only when a cited fact says the same word. */
export const MAGNITUDE_WORDS = ['half', 'doubled', 'double', 'tripled', 'triple', 'tenfold', 'dozens', 'hundreds', 'thousands', 'millions', 'billions', 'zero', 'every single', 'numerous', 'countless', 'scores of', 'a great many', 'tons of', 'hundredfold'];

/** Tool names that are also everyday words: matched only in their usual capitalisation. */
export const CASE_SENSITIVE_TOOLS = new Set(['Helm', 'Bash', 'Windows', 'Cypress', 'Prometheus', 'Confluence', 'Oracle', 'Postman']);
/**
 * Surface forms that name a vendor with many products. In your own notes "Oracle" is your database
 * work, but in a posting it may be any Oracle product (Fusion ERP, NetSuite), so job matching and the
 * tuner never count the bare vendor name as the tool.
 */
export const VENDOR_ONLY = new Set(['oracle']);
/** Single surface forms that are ordinary words in another case ("Elk Grove" is not the ELK stack). */
export const CASE_SENSITIVE_SURFACES = new Set(['ELK', 'S3', 'Go']);

/** Capitalised words a line may use without a fact naming them (they are not tools or employers). */
export const COMMON_CAPS = new Set(['QA', 'API', 'APIs', 'UI', 'UX', 'CI', 'CD', 'IT', 'US', 'U.S.', 'I', 'SLA', 'SLAs', 'KPI', 'KPIs', 'E2E', 'REST', 'JSON', 'CSV', 'HTML', 'CSS', 'HTTP', 'HTTPS', 'URL', 'UAT', 'SIT', 'SDLC', 'Agile', 'Scrum', 'Kanban', 'B.S.', 'M.S.', 'English', 'Spanish']);

/**
 * The vocabulary for one user: the shared tool names plus the user's own additions
 * (bank.vocab = { aliases: { Canon: [forms] }, broader: { Canon: [Broader] }, caseSensitive: [Canon] }).
 * A user can add tools the shared list lacks; nothing a user adds can loosen a shared rule.
 */
export function vocabFor(bank) {
  const own = bank?.vocab || {};
  const aliases = { ...ALIASES };
  const shared = new Set(Object.values(ALIASES).flat().map((f) => f.toLowerCase()));
  const sharedCanon = new Set(Object.keys(ALIASES));
  const added = new Set();
  // New tools only, under names no shared tool already uses ("SQL" can't be made to mean MySQL).
  for (const [canon, forms] of Object.entries(own.aliases || {})) {
    if (sharedCanon.has(canon)) continue;
    const ok = [canon, ...(forms || [])].filter((x) => typeof x === 'string' && x.trim() && !shared.has(x.toLowerCase()));
    if (ok.length) { aliases[canon] = [...new Set(ok)]; added.add(canon); }
  }
  // A new tool may generalise to a plain category, never to a specific shared tool.
  const broader = { ...BROADER };
  for (const [canon, up] of Object.entries(own.broader || {})) {
    if (!added.has(canon)) continue;
    broader[canon] = [...new Set((up || []).filter((x) => typeof x === 'string' && !sharedCanon.has(x)))];
  }
  return { aliases, broader, caseSensitive: new Set([...CASE_SENSITIVE_TOOLS, ...(own.caseSensitive || []).filter((c) => added.has(c))]) };
}
export const DEFAULT_VOCAB = vocabFor(null);
