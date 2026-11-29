// Job description vs résumé, grounded in what the résumé supports (ported from ats-lab lab/jd.py).
// Every term the job names lands in one bucket:
//   matched   the résumé uses the same term
//   reworded  the résumé shows the same skill under another name or abbreviation
//   implied   the résumé shows a specific tool that is an instance of the job's general term
//   missing   nothing in the résumé supports it: never added, listed as a gap
// Same taxonomy, aliases and IMPLIES as the Python lab, so both give the same answers.

import { ALIASES, CASE_SENSITIVE_TOOLS, CASE_SENSITIVE_SURFACES, VENDOR_ONLY } from '../resume/vocab.js';

/** canonical -> aliases, matched case-insensitively on word boundaries */
export const TAXONOMY = {
  Python: ['python', 'python3'],
  Bash: ['bash', 'shell scripting', 'shell scripts', 'shell script', 'sh scripting'],
  PowerShell: ['powershell'],
  SQL: ['sql', 't-sql', 'pl/sql', 'mysql', 'postgresql', 'postgres'],
  Java: ['java'],
  JavaScript: ['javascript', 'js', 'node.js', 'nodejs'],
  TypeScript: ['typescript'],
  Go: ['golang', 'go lang'],
  Linux: ['linux', 'unix', 'rhel', 'red hat enterprise linux', 'ubuntu', 'centos'],
  'Windows Server': ['windows server', 'active directory'],
  AWS: ['aws', 'amazon web services'],
  'AWS EC2': ['ec2', 'elastic compute cloud'],
  'AWS CloudWatch': ['cloudwatch', 'amazon cloudwatch'],
  Azure: ['azure', 'microsoft azure'],
  GCP: ['gcp', 'google cloud', 'google cloud platform'],
  Docker: ['docker', 'containers', 'containerization', 'containerized'],
  Kubernetes: ['kubernetes', 'k8s', 'eks', 'aks', 'gke', 'openshift'],
  Terraform: ['terraform', 'infrastructure as code', 'iac'],
  Ansible: ['ansible'],
  'CI/CD': ['ci/cd', 'cicd', 'continuous integration', 'continuous delivery', 'continuous deployment', 'build pipelines', 'deployment pipelines'],
  Jenkins: ['jenkins'],
  'GitHub Actions': ['github actions'],
  Git: ['git', 'version control'],
  'GitHub / GitLab': ['github', 'gitlab', 'bitbucket'],
  Splunk: ['splunk'],
  Datadog: ['datadog'],
  Prometheus: ['prometheus'],
  Grafana: ['grafana'],
  ELK: ['elk', 'elasticsearch', 'kibana', 'logstash'],
  'Monitoring and observability': ['monitoring', 'observability', 'alerting', 'alerts', 'dashboards', 'telemetry'],
  'Log analysis': ['log analysis', 'logs', 'log review', 'logging', 'log files'],
  'Incident response': ['incident response', 'incident management', 'incidents', 'triage', 'triaging', 'major incident', 'p1'],
  'On-call': ['on-call', 'on call', 'pager', 'pagerduty', 'opsgenie'],
  'Root cause analysis': ['root cause analysis', 'rca', 'root cause', 'postmortem', 'post-mortem', 'post-incident review'],
  Runbooks: ['runbook', 'runbooks', 'playbooks', 'sop', 'standard operating procedures'],
  'SLOs and SLIs': ['slo', 'slos', 'sli', 'slis', 'sla', 'slas', 'error budget', 'error budgets'],
  SRE: ['sre', 'site reliability', 'site reliability engineering', 'reliability engineering'],
  'Production support': ['production support', 'application support', 'prod support', 'l2 support', 'l3 support', 'tier 2', 'tier 3'],
  ITIL: ['itil'],
  ServiceNow: ['servicenow', 'service now'],
  Jira: ['jira'],
  Ticketing: ['ticketing', 'tickets', 'ticket queue', 'help desk', 'helpdesk', 'service desk'],
  'API testing': ['api testing', 'api tests', 'rest api testing', 'backend api testing', 'service testing'],
  'REST APIs': ['restful', 'rest api', 'rest apis', 'http apis', 'json apis'],
  'SOAP / XML': ['soap', 'xml', 'xsd', 'xpath', 'wsdl'],
  JSON: ['json'],
  'Integration testing': ['integration testing', 'integration tests', 'end-to-end testing', 'e2e testing', 'system integration testing'],
  'Regression testing': ['regression testing', 'regression suites', 'regression suite', 'regression tests'],
  'Test automation': ['test automation', 'automated testing', 'automated tests', 'automation framework', 'automation scripts'],
  'Test planning': ['test planning', 'test plans', 'test plan', 'test strategy', 'test cases', 'test case design'],
  'Defect management': ['defect management', 'defect tracking', 'bug tracking', 'defects', 'bugs'],
  Selenium: ['selenium', 'webdriver'],
  Postman: ['postman'],
  Playwright: ['playwright'],
  Pytest: ['pytest'],
  'Performance testing': ['performance testing', 'load testing', 'jmeter', 'locust', 'k6'],
  Agile: ['agile', 'scrum', 'kanban', 'sprint', 'sprints'],
  Telecom: ['telecom', 'telecommunications', 'voip', 'sip', 'ims', 'volte'],
  Networking: ['networking', 'tcp/ip', 'dns', 'dhcp', 'load balancers', 'firewalls'],
  Scripting: ['scripting', 'scripts', 'automation scripts'],
  Documentation: ['documentation', 'technical writing', 'knowledge base', 'kb articles'],
  Communication: ['communication', 'stakeholders', 'cross-functional'],
};

/** specific concept -> general concepts it is evidence for */
export const IMPLIES = {
  Splunk: ['Monitoring and observability', 'Log analysis'],
  Datadog: ['Monitoring and observability'],
  Prometheus: ['Monitoring and observability'],
  Grafana: ['Monitoring and observability'],
  ELK: ['Monitoring and observability', 'Log analysis'],
  'AWS CloudWatch': ['Monitoring and observability', 'AWS'],
  'AWS EC2': ['AWS'],
  Jenkins: ['CI/CD'],
  'GitHub / GitLab': ['Git'],
  'GitHub Actions': ['CI/CD'],
  Python: ['Scripting'],
  Bash: ['Scripting'],
  PowerShell: ['Scripting'],
  Selenium: ['Test automation'],
  Pytest: ['Test automation'],
  Playwright: ['Test automation'],
  'On-call': ['Incident response', 'Production support'],
  Runbooks: ['Documentation'],
  Jira: ['Ticketing', 'Defect management'],
  ServiceNow: ['Ticketing', 'ITIL'],
  'SOAP / XML': ['API testing'],
  'Regression testing': ['Test planning'],
};

const REQ_HEAD = /^\s*(requirements?|required|must[- ]haves?|minimum qualifications|basic qualifications|what you(?:'|’)ll need|you have|qualifications)\b/i;
const PREF_HEAD = /^\s*(preferred|nice[- ]to[- ]haves?|bonus|pluses|preferred qualifications|desired|it(?:'|’)s a plus)\b/i;
const OTHER_HEAD = /^\s*(responsibilities|what you(?:'|’)ll do|about (?:us|the role)|benefits|perks|compensation|who we are)\b/i;
const PREF_INLINE = /\b(preferred|nice to have|a plus|bonus|ideally|desired)\b/i;

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');
/** A whole-word pattern for one form (no letter or digit on either side). */
export const wordPattern = (form, flags = 'i') => new RegExp(`(?<![A-Za-z0-9])${escapeRe(form)}(?![A-Za-z0-9])`, flags);

const AMBIGUOUS = new Set(['go']); // canonical names too common as English words

// One vocabulary: a tool the résumé side knows (server/resume/vocab.js) that this list has no name for
// is recognised as itself, so the tuner sees the same tools the gap questions and match score do. Tools
// that are also everyday words (Helm, Windows, Oracle…) need case to tell them apart, which these
// case-insensitive patterns can't, so they stay out. This goes past the Python lab's list on purpose.
{
  const known = new Set(Object.entries(TAXONOMY).flatMap(([c, al]) => [c, ...al].map((x) => x.toLowerCase())));
  for (const [canon, forms] of Object.entries(ALIASES)) {
    const all = [canon, ...forms];
    if (all.some((f) => known.has(f.toLowerCase()))) continue;
    if (CASE_SENSITIVE_TOOLS.has(canon) || all.some((f) => CASE_SENSITIVE_SURFACES.has(f))) continue;
    TAXONOMY[canon] = [...new Set(all.map((f) => f.toLowerCase()))].filter((f) => !VENDOR_ONLY.has(f));
  }
}
const PATS = Object.entries(TAXONOMY).map(([c, al]) => {
  const forms = [...new Set([...al, ...(AMBIGUOUS.has(c.toLowerCase()) ? [] : [c.toLowerCase()])])].sort((a, b) => b.length - a.length);
  return [c, forms.map((f) => wordPattern(f, 'gi'))];
});
const byLower = (a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : a < b ? -1 : a > b ? 1 : 0);

/** canonical -> the surface forms that appear in text (sorted case-insensitively, as the lab does). */
export function findTerms(text) {
  const found = {};
  for (const [c, pats] of PATS) {
    const hits = new Set();
    for (const p of pats) for (const m of String(text).matchAll(p)) hits.add(m[0]);
    if (hits.size) found[c] = [...hits].sort(byLower);
  }
  return found;
}

/** The job text split into required / preferred / other, by its headings. */
export function splitSections(jd) {
  const sec = { required: [], preferred: [], other: [] };
  let cur = 'other';
  for (const line of String(jd).split(/\r?\n/)) {
    let s = line.trim();
    while (s.endsWith(':')) s = s.slice(0, -1); // not /:+$/: that backtracks quadratically on a long run of colons
    if (!s) continue;
    if (PREF_HEAD.test(s) && s.length < 60) { cur = 'preferred'; continue; }
    if (REQ_HEAD.test(s) && s.length < 60) { cur = 'required'; continue; }
    if (OTHER_HEAD.test(s) && s.length < 60) { cur = 'other'; continue; }
    sec[cur !== 'other' && PREF_INLINE.test(s) ? 'preferred' : cur].push(s);
  }
  // A job with no headings: treat everything as required.
  if (!sec.required.length && !sec.preferred.length) { sec.required = sec.other; sec.other = []; }
  return { required: sec.required.join('\n'), preferred: sec.preferred.join('\n'), other: sec.other.join('\n') };
}

const IMPORTANCE = { required: 0, preferred: 1, mentioned: 2 };
const STATUS = { missing: 0, reworded: 1, implied: 2, matched: 3 };
const squash = (f) => f.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Every term the job names, with its status against the résumé text. */
export function analyze(jd, resume) {
  const sec = splitSections(jd);
  const jdTerms = { required: findTerms(sec.required), preferred: findTerms(sec.preferred), other: findTerms(sec.other) };
  const res = findTerms(resume);
  const items = [];
  const seen = new Set();
  for (const imp of ['required', 'preferred', 'other']) {
    for (const [term, forms] of Object.entries(jdTerms[imp])) {
      if (seen.has(term)) continue;
      seen.add(term);
      const it = { term, importance: imp === 'other' ? 'mentioned' : imp, jdForms: forms, status: 'missing', resumeForms: [] };
      if (res[term]) {
        it.resumeForms = res[term];
        const mine = new Set(res[term].map(squash));
        it.status = forms.some((f) => mine.has(squash(f))) ? 'matched' : 'reworded';
      } else {
        const via = Object.entries(IMPLIES).filter(([s, gens]) => gens.includes(term) && res[s]).map(([s]) => s);
        if (via.length) { it.status = 'implied'; it.resumeForms = via.map((v) => res[v][0]); }
      }
      items.push(it);
    }
  }
  items.sort((a, b) => IMPORTANCE[a.importance] - IMPORTANCE[b.importance] || STATUS[a.status] - STATUS[b.status] || (a.term < b.term ? -1 : a.term > b.term ? 1 : 0));
  return { sections: sec, items };
}
