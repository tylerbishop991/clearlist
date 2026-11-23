// The résumé agent's fixed vocabulary: tool aliases, what a tool may be generalised to, verb
// strength, and phrasings that are never allowed. Plain data, so the checks can't be argued with.

/** Surface forms that name the same tool. The key is the canonical name. */
export const ALIASES = {
  Kubernetes: ['Kubernetes', 'K8s'],
  'AWS EKS': ['AWS EKS', 'EKS', 'Amazon EKS', 'Elastic Kubernetes Service'],
  AWS: ['AWS', 'Amazon Web Services'],
  'Azure AD': ['Azure AD', 'Azure Active Directory', 'Entra ID', 'Microsoft Entra ID'],
  'CI/CD': ['CI/CD', 'CI / CD', 'continuous integration'],
  Jenkins: ['Jenkins'],
  GitLab: ['GitLab'],
  Git: ['Git'],
  Python: ['Python'],
  Java: ['Java'],
  PowerShell: ['PowerShell'],
  Bash: ['Bash', 'shell scripting'],
  SQL: ['SQL'],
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
  Jira: ['Jira'],
  ServiceNow: ['ServiceNow'],
  Confluence: ['Confluence'],
  Linux: ['Linux'],
  SSH: ['SSH'],
  Windows: ['Windows'],
  'Windows Server': ['Windows Server'],
  Docker: ['Docker'],
  EC2: ['EC2'],
  CloudWatch: ['CloudWatch'],
  Terraform: ['Terraform'],
  Ansible: ['Ansible'],
  Playwright: ['Playwright'],
  Selenium: ['Selenium'],
  Cypress: ['Cypress'],
  Postman: ['Postman'],
  'REST Assured': ['REST Assured'],
  XML: ['XML'],
  'C#': ['C#'],
  JavaScript: ['JavaScript'],
  TypeScript: ['TypeScript'],
  Go: ['Golang'],
};

/**
 * What a tool may be described as more generally. Generalising up is honest (EKS work is AWS and
 * Kubernetes work); going down or sideways is not (SQL never becomes MySQL, AWS never becomes EC2).
 */
export const BROADER = {
  'AWS EKS': ['Kubernetes', 'AWS'],
  'Oracle SQL': ['SQL'],
  'SQL Developer': ['SQL'],
  ClickHouse: ['SQL'],
  Jenkins: ['CI/CD'],
  GitLab: ['CI/CD', 'Git'],
  Splunk: ['logging'],
  Kibana: ['logging'],
  PowerShell: ['scripting'],
  Python: ['scripting'],
  Bash: ['scripting'],
  'Azure AD': ['identity management'],
};

/** Leading verbs by how much ownership they claim: 1 did the work, 2 made something, 3 owned or led it. */
export const VERBS = {
  1: ['used', 'ran', 'run', 'supported', 'assisted', 'tested', 'validated', 'verified', 'monitored', 'executed', 'maintained', 'triaged',
    'investigated', 'documented', 'troubleshot', 'reviewed', 'analyzed', 'analysed', 'tracked', 'resolved', 'performed', 'operated',
    'collected', 'compared', 'checked', 'logged', 'reported', 'escalated', 'coordinated', 'handled', 'provided', 'participated', 'worked',
    'administered', 'configured', 'diagnosed', 'traced', 'covered', 'learned', 'completed', 'earned', 'studied'],
  2: ['wrote', 'automated', 'scripted', 'built', 'developed', 'implemented', 'created', 'improved', 'reduced', 'cut', 'streamlined',
    'standardized', 'standardised', 'optimized', 'optimised', 'migrated', 'deployed', 'integrated', 'set'],
  3: ['designed', 'owned', 'led', 'architected', 'approved', 'managed', 'spearheaded', 'drove', 'established', 'directed', 'founded',
    'launched', 'headed', 'pioneered', 'oversaw', 'championed'],
};
export const VERB_LEVEL = Object.fromEntries(Object.entries(VERBS).flatMap(([lvl, vs]) => vs.map((v) => [v, Number(lvl)])));

/** Phrases that read as AI-written or overclaim; never allowed anywhere on the page. */
export const BANNED = [
  'results-driven', 'detail-oriented', 'team player', 'go-getter', 'synergy', 'leverage', 'leveraged', 'leveraging',
  'spearheaded', 'passionate about', 'proven track record', 'dynamic professional', 'seamlessly', 'cutting-edge',
  "in today's fast-paced", 'wheelhouse', 'hit the ground running', 'think outside the box', 'self-starter', 'value-add',
  'best-in-class', 'world-class', 'utilize', 'utilized', 'utilizing', 'tasked with', 'responsible for a variety of', 'plethora',
  'from scratch', 'built the pipeline', 'built the ci/cd pipeline',
];

/** Words that add no information; allowed, but the auditor looks at them. */
export const INTENSIFIERS = ['complex', 'advanced', 'extensive', 'robust', 'innovative', 'cutting edge', 'highly', 'deep', 'expert'];

/** Hedge words that keep an estimated number honest. */
export const HEDGES = ['~', 'roughly', 'about', 'approximately', 'around', 'nearly', 'almost', 'some'];

/** Number words up to twenty, for matching "four stages" to a fact that says 4. */
export const NUMBER_WORDS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
};
