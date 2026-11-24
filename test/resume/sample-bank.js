// SAMPLE fact bank for tests: a made-up candidate shaped like a real one (a QA analyst who also
// covered pre-production SRE work). No real person's facts.
export const SOURCES = {
  'notes.md': [
    '## Telecom activation project',
    'Validated about 1,000 network features migrated from C# to Java using a Jenkins 4-stage differential test run.',
    'Chained four existing Jenkins batch jobs with Python on the Jenkins API, cutting the run from 8+ hours to about 3.',
    'Supported 3 pre-production clusters on AWS EKS; restarted pods and read logs in Kibana and Splunk.',
    'Verified that each deployment request was approved before release.',
    'Logged defects in Jira; tracked them to closure, which cut repeat defects by roughly 25%.',
    'Wrote SQL in Oracle SQL Developer to compare output tables between runs.',
    '## Not claimed',
    'Never used Playwright, Docker or MySQL at work.',
  ].join('\n'),
};

const fact = (id, roleId, claim, quote, extra = {}) => ({ id, status: 'confirmed', kind: 'work', roleId, claim, verbCeiling: 1,
  numbers: [], tools: [], forbid: [], variants: [], source: { file: 'notes.md', quote }, ...extra });

export function sampleBank() {
  return {
    version: 1,
    identity: { name: 'Sam Sample', headlineDefault: 'QA Analyst | Test Automation and Pre-Production Support', contact: ['Dallas, TX', 'sam@example.com'] },
    roles: [
      { id: 'qa', employer: 'Acme Telecom', title: 'QA Analyst', start: '2022-03', end: '2026-04', location: 'Frisco, TX', kind: 'job', status: 'confirmed', sections: [{ id: 'sre', label: 'Pre-production support, about 8 months, alongside QA' }] },
      { id: 'edu', employer: 'Example University', title: 'B.S. Information Technology', start: '2023-01', end: '2026-12', location: '', kind: 'education', status: 'confirmed' },
    ],
    goals: { targetRoles: ['QA Analyst', 'Junior SRE'], notes: '' },
    swaps: [{ from: 'AWS EKS', to: 'Kubernetes (AWS EKS)' }],
    lines: [], tracks: [],
    facts: [
      fact('F1', 'qa', 'Validated about 1,000 network features migrated from C# to Java with a 4-stage differential test run in Jenkins',
        'Validated about 1,000 network features migrated from C# to Java using a Jenkins 4-stage differential test run.',
        { verbCeiling: 1, numbers: [{ value: 1000, unit: 'features', estimate: true, atLeast: false }, { value: 4, unit: 'stages', estimate: false, atLeast: false }],
          tools: ['Jenkins', 'Java', 'C#'], variants: ['Validated about 1,000 network features migrated from C# to Java through a 4-stage Jenkins differential test run.'] }),
      fact('F2', 'qa', 'Chained four existing Jenkins batch jobs with Python on the Jenkins API, cutting the run from 8+ hours to about 3',
        'Chained four existing Jenkins batch jobs with Python on the Jenkins API, cutting the run from 8+ hours to about 3.',
        { verbCeiling: 2, numbers: [{ value: 4, unit: 'jobs', estimate: false, atLeast: false }, { value: 8, unit: 'hours', estimate: false, atLeast: true }, { value: 3, unit: 'hours', estimate: true, atLeast: false }],
          tools: ['Jenkins', 'Python'], forbid: ['built the pipeline', 'from scratch'],
          variants: ['Automated the chaining of four existing Jenkins batch jobs with Python, cutting a run from 8+ hours to about 3.'] }),
      fact('F3', 'qa', 'Supported 3 pre-production clusters on AWS EKS: pod restarts and log reading in Kibana and Splunk',
        'Supported 3 pre-production clusters on AWS EKS; restarted pods and read logs in Kibana and Splunk.',
        { verbCeiling: 1, numbers: [{ value: 3, unit: 'clusters', estimate: false, atLeast: false }], tools: ['AWS EKS', 'Kibana', 'Splunk'],
          variants: ['Supported 3 pre-production AWS EKS clusters, restarting pods and tracing failures in Kibana and Splunk logs.'] }),
      fact('F4', 'qa', 'Verified that each deployment request was approved before release', 'Verified that each deployment request was approved before release.',
        { verbCeiling: 1, variants: ['Verified approval on every deployment request before release.'] }),
      fact('F5', 'qa', 'Logged defects in Jira and tracked them to closure, cutting repeat defects by roughly 25%',
        'Logged defects in Jira; tracked them to closure, which cut repeat defects by roughly 25%.',
        { verbCeiling: 1, numbers: [{ value: 25, unit: 'percent', estimate: true, atLeast: false }], tools: ['Jira'],
          variants: ['Logged defects in Jira and tracked them to closure, cutting repeat defects by roughly 25%.'] }),
      fact('F6', 'qa', 'Wrote SQL in Oracle SQL Developer to compare output tables between runs', 'Wrote SQL in Oracle SQL Developer to compare output tables between runs.',
        { verbCeiling: 2, tools: ['Oracle SQL', 'SQL Developer'], variants: ['Wrote SQL in Oracle SQL Developer to compare output tables between test runs.'] }),
      fact('F7', null, 'Does not claim Playwright, Docker or MySQL', 'Never used Playwright, Docker or MySQL at work.',
        { kind: 'exclusion', tools: ['Playwright', 'Docker', 'MySQL'] }),
      fact('F8', 'qa', 'A proposed fact not yet confirmed', 'Wrote SQL in Oracle SQL Developer to compare output tables between runs.', { status: 'proposed' }),
    ],
  };
}
