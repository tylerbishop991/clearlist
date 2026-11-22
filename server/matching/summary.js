// A short, neutral summary of a posting: what it asks for and the practical facts (pay, setup,
// on-call). No AI and no judgement against a profile, so it can sit on the blind labelling page.
import { extractRequirements } from './requirements.js';
import { decodeEntities } from '../sourcing/normalize.js';
import { SKILLS } from './skills.js';

export const SKILL_NAMES = {
  sql: 'SQL', 't-sql': 'T-SQL', 'pl-sql': 'PL/SQL', mysql: 'MySQL', postgresql: 'PostgreSQL',
  'oracle-db': 'Oracle Database', 'sql-server': 'SQL Server',
  python: 'Python', java: 'Java', javascript: 'JavaScript', typescript: 'TypeScript', nodejs: 'Node.js',
  csharp: 'C#', dotnet: '.NET', powershell: 'PowerShell', bash: 'Bash', 'shell-scripting': 'Shell scripting',
  linux: 'Linux', unix: 'Unix', rhel: 'Red Hat Enterprise Linux', ubuntu: 'Ubuntu',
  windows: 'Windows', 'windows-server': 'Windows Server', 'active-directory': 'Active Directory', 'entra-id': 'Microsoft Entra ID', networking: 'Networking',
  aws: 'AWS', ec2: 'EC2', cloudwatch: 'CloudWatch', eks: 'EKS', azure: 'Azure', gcp: 'GCP', docker: 'Docker',
  containers: 'Containers', kubernetes: 'Kubernetes', openshift: 'OpenShift', aks: 'AKS', gke: 'GKE', terraform: 'Terraform',
  'infrastructure-as-code': 'Infrastructure as code', 'ci-cd': 'CI/CD', jenkins: 'Jenkins', 'github-actions': 'GitHub Actions',
  'gitlab-ci': 'GitLab CI', 'azure-devops': 'Azure DevOps', git: 'Git', github: 'GitHub', gitlab: 'GitLab', bitbucket: 'Bitbucket',
  monitoring: 'Monitoring', splunk: 'Splunk', datadog: 'Datadog', dynatrace: 'Dynatrace', 'new-relic': 'New Relic',
  grafana: 'Grafana', prometheus: 'Prometheus', elk: 'ELK', kibana: 'Kibana', 'incident-management': 'Incident response', pagerduty: 'PagerDuty',
  itsm: 'ITSM', itil: 'ITIL', servicenow: 'ServiceNow', remedy: 'Remedy', 'jira-service-management': 'Jira Service Management',
  jira: 'Jira', confluence: 'Confluence', 'api-testing': 'API testing', postman: 'Postman', soapui: 'SoapUI', 'rest-assured': 'REST Assured',
  'test-automation': 'Test automation', 'manual-testing': 'Manual testing',
  selenium: 'Selenium', cypress: 'Cypress', playwright: 'Playwright', 'performance-testing': 'Performance testing', jmeter: 'JMeter', k6: 'k6', locust: 'Locust',
  'software-development': 'Software development', agile: 'Agile', 'customer-support': 'Customer support',
};
for (const id of Object.keys(SKILLS)) SKILL_NAMES[id] ??= id;

const MONEY = /\$\s?(\d{2,3}(?:,\d{3})+|\d{2,3}(?:\.\d+)?\s?[kK]|\d{2,3}(?:\.\d{2})?)(?:\s*(?:-|–|—|to)\s*\$?\s?(\d{2,3}(?:,\d{3})+|\d{2,3}(?:\.\d+)?\s?[kK]|\d{2,3}(?:\.\d{2})?))?(\s*(?:\/|per\s+)\s*(?:hour|hr|year|yr|annum))?/i;
const FLAGS = [
  [/\bon[- ]?call\b/i, 'On-call'],
  [/\b24\s?[x/]\s?7\b|\brotating shifts?\b|\bovernight\b|\bnight shift\b|\b(work(ing)?|available|availability)\b[^.\n]{0,20}\bweekends?\b|\bweekend (shifts?|coverage|support|rotation)\b/i, 'Shifts, nights or weekends'],
  [/\btravel\b[^.\n]{0,40}\d{1,2}\s?%|\d{1,2}\s?%[^.\n]{0,20}\btravel\b/i, 'Travel'],
  [/\b(security clearance|secret clearance|top secret|ts\/sci|public trust)\b/i, 'Clearance'],
  [/\b(not|unable to|cannot|will not)\b[^.\n]{0,40}\bsponsor/i, 'No visa sponsorship'],
  [/\bcontract(or)?\b[^.\n]{0,20}\b(role|position|assignment|to hire)\b|\bc2h\b|\bw2 contract\b/i, 'Contract'],
];

function setup(job, text) {
  if (job.is_remote || /\b(fully remote|100% remote|remote[- ]first|work from home)\b/i.test(text)) return 'Remote';
  if (/\bhybrid\b/i.test(text)) return 'Hybrid';
  if (/\b(on[- ]?site|in[- ]office|in the office)\b/i.test(text)) return 'On-site';
  return null;
}

function shorten(line, max = 110) {
  const s = line.replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1).replace(/\s+\S*$/, '')}…` : s;
}

/**
 * @param {{ description?: string, is_remote?: number|boolean }} job
 * @returns {{ setup: string|null, pay: string|null, years: number|null, degree: 'required'|'preferred'|null,
 *   skills: string[], skillIds: string[], mustHave: string[], niceToHave: string[], flags: string[] }}
 */
export function summarize(job) {
  const text = decodeEntities(job.description || '');
  const reqs = extractRequirements(text, { keepOther: true });
  const required = reqs.filter((r) => r.required);
  const years = Math.max(0, ...required.map((r) => r.years || 0)) || null;
  const edu = reqs.find((r) => r.type === 'education');
  const skillIds = [...new Set(required.flatMap((r) => r.skills))];
  const pay = text.match(MONEY)?.[0].replace(/\s+/g, ' ').trim() ?? null;
  return {
    setup: setup(job, text),
    pay,
    years,
    degree: edu ? (edu.required ? 'required' : 'preferred') : null,
    skills: skillIds.map((id) => SKILL_NAMES[id]),
    skillIds,
    mustHave: required.filter((r) => r.type !== 'education').slice(0, 5).map((r) => shorten(r.text)),
    niceToHave: reqs.filter((r) => !r.required).slice(0, 3).map((r) => shorten(r.text)),
    flags: FLAGS.filter(([re]) => re.test(text)).map(([, name]) => name),
  };
}
