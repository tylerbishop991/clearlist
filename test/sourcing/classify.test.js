import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyRole, classifyLocation, seniorityOf } from '../../server/sourcing/classify.js';

test('role families for target titles', () => {
  const cases = {
    'Application Support Analyst': 'app_support',
    'Production Support Engineer': 'app_support',
    'Site Reliability Engineer II': 'sre_devops',
    'Senior DevOps Engineer': 'sre_devops',
    'QA Analyst': 'qa_test',
    'Software Development Engineer in Test': 'qa_test',
    'IT Service Desk Analyst': 'tech_support',
    'Desktop Support Technician': 'tech_support',
    'Systems Administrator': 'it_ops',
    'NOC Analyst': 'it_ops',
    'Windows Server Administrator': 'it_ops',
  };
  for (const [title, family] of Object.entries(cases)) {
    assert.equal(classifyRole(title).family, family, title);
  }
});

test('excluded and out-of-scope titles carry a reason', () => {
  for (const title of ['QA Intern', 'Director, Site Reliability', 'Quality Inspector', 'Registered Nurse - Support', 'Accounting Manager', 'Software Engineer']) {
    const r = classifyRole(title);
    assert.equal(r.family, null, title);
    assert.ok(r.reason, title);
  }
});

test('seniority', () => {
  assert.equal(seniorityOf('Sr. QA Engineer'), 'senior');
  assert.equal(seniorityOf('Staff Platform Engineer'), 'senior');
  assert.equal(seniorityOf('Support Analyst I'), 'junior');
  assert.equal(seniorityOf('Support Analyst II'), 'mid');
  assert.equal(seniorityOf('IT Support Specialist'), 'mid');
});

test('location classes', () => {
  assert.equal(classifyLocation('Dallas, TX - Headquarters'), 'dfw');
  assert.equal(classifyLocation('Las Colinas, Irving'), 'dfw');
  assert.equal(classifyLocation('Austin, TX'), 'texas');
  assert.equal(classifyLocation('US Remote'), 'remote_us');
  assert.equal(classifyLocation('Remote - Canada'), 'remote_other');
  assert.equal(classifyLocation('Plano', { isRemote: true }), 'dfw');
  assert.equal(classifyLocation('', { isRemote: true }), 'remote_us');
  assert.equal(classifyLocation('New York, New York'), 'us_other');
  assert.equal(classifyLocation('Chicago, IL'), 'us_other');
  assert.equal(classifyLocation('IN Hyderabad'), 'non_us');
  assert.equal(classifyLocation('Atlantis'), 'unknown');
});

test('tightened filter: false positives seen in live runs are rejected', () => {
  for (const title of [
    'MD Network Operations - HDQ',
    'HR Process & Systems Analyst',
    'Senior Construction Support Engineer',
    'BluCar Support Specialist',
    'Systems Engineer',
    'Customer Support Representative (Dallas, Texas)',
    'Billing Support Specialist',
    'Flight Test Engineer',
    'Payroll Systems Analyst',
    'Supervisor, IT Service Desk',
    'Field Service Technician',
  ]) {
    assert.equal(classifyRole(title).family, null, title);
  }
});

test('tightened filter: IT-qualified titles still pass', () => {
  for (const title of ['IT Systems Engineer', 'Windows Systems Engineer', 'Software Support Analyst', 'Service Desk Analyst II', 'Security Operations Center Analyst', 'IAM IT Operations Analyst III', 'Support Engineer']) {
    assert.ok(classifyRole(title).family, title);
  }
});

test('rejection reasons and near-misses', async () => {
  const { rejectionFor } = await import('../../server/sourcing/classify.js');
  assert.deepEqual(rejectionFor('Accounting Manager'), { reason: 'excluded title term "Manager"', nearMiss: false });
  assert.equal(rejectionFor('Customer Support Representative').nearMiss, true);
  assert.equal(rejectionFor('Pastry Chef').reason, 'no target role family');
});

test('wider families: implementation, integration, application analyst, production and operations engineers', () => {
  const cases = {
    // Real titles the title filter used to reject (live store, 2026-11-21 to 12-02).
    'Integration Engineer 4 IBM MQ': 'app_support',
    'Integrations Engineer 2': 'app_support',
    'Solutions Integration Engineer III': 'app_support',
    'Sr. Implementation Engineer (MANTL)': 'app_support',
    'Microsoft Applications Administrator': 'app_support',
    'Senior Application Analyst': 'app_support',
    'Technical Implementation Specialist': 'app_support',
    'Operations Engineer, BizTech': 'sre_devops',
    'Technical Operations Engineer': 'sre_devops',
    'Data Center Operations Engineer': 'sre_devops',
    'Senior Production Engineer - Realtime Products': 'sre_devops',
    'Product Support Analyst': 'tech_support',
    'Operations Support Analyst 2': 'tech_support',
    'Production Support Analyst': 'app_support',
    // Already matched before; kept as a guard.
    'Integration Test Engineer': 'qa_test',
    'NOC Engineer': 'it_ops',
    'Network Operations Center Technician': 'it_ops',
  };
  for (const [title, family] of Object.entries(cases)) assert.equal(classifyRole(title).family, family, title);
});

test('wider families leave out look-alikes', () => {
  for (const title of [
    // Sales-side onboarding and non-IT support analysts.
    'Implementation Consultant',
    'Implementation Specialist - Enterprise',
    'Credit Support Analyst (LSCS05)',
    'Banking Support Analyst',
    'Statistical & Claim Data Support Analyst',
    // Semiconductor and hardware integration.
    'PIC Process Integration Engineer',
    'Hybrid C2C - BEOL Module Integration Engineer',
    'Staff Device Integration Engineer',
    'HV Battery Integration Engineer II',
    'RTL Design Engineer, Networking / NoC',
    // Still out of scope.
    'Implementation Manager',
    'Software Engineer, Build Platform',
    'Business Analyst',
  ]) {
    assert.equal(classifyRole(title).family, null, title);
  }
});

test('wide phrases never take a title from a core family, and skip plant, hardware and domain-system work', () => {
  const families = {
    'IT Operations Engineer': 'it_ops',
    'Network Operations Engineer': 'it_ops',
    'IT Support / Operations Engineer': 'tech_support',
    'QA Integration Engineer': 'qa_test',
    'SDET - Integrations Engineer': 'qa_test',
    'Silicon Valley Bank Support Engineer': 'app_support',
    'QA Engineer, Battery Management Software': 'qa_test',
    'DevOps Engineer - FPGA tooling': 'sre_devops',
    'Production Support Engineer, RTL Services': 'app_support',
  };
  for (const [title, family] of Object.entries(families)) assert.equal(classifyRole(title).family, family, title);
  for (const title of [
    'Application Analyst - Epic Beaker',
    'Application Analyst II (EHR)',
    'Application Administrator - Cerner',
    'Workday Integration Engineer 3 Finance',
    'Application Analyst - Oracle Financials',
    'Global AV Events and Production Engineer',
    'Production Engineer, AD / ADAS',
    'Hardware Operations Engineer',
    'Plant Operations Engineer',
    'Power Plant Production Engineer',
    'Vehicle Integration Engineer',
    'Systems Integration Engineer',
    'Sr./Staff Optical Firmware Integration Engineer',
    'Operations Support Analyst - Mortgage',
    'RTL Design Engineer, Networking / NoC',
  ]) assert.equal(classifyRole(title).family, null, title);
});

test('re-review regressions: domain words only bar the wide pass, and the wide exclusions are phrases', () => {
  const families = {
    // A team or industry word after a core title does not make it a domain-analyst job.
    'Site Reliability Engineer, Finance Platform': 'sre_devops',
    'DevOps Engineer - Finance Technology': 'sre_devops',
    'Cloud Engineer, Financial Services': 'sre_devops',
    'QA Engineer - Payroll': 'qa_test',
    'Help Desk Analyst - Payroll Systems': 'tech_support',
    'IT Support Specialist, Finance Department': 'tech_support',
    'Production Support Analyst - Finance Technology': 'app_support',
    'Application Support Engineer - Workday': 'app_support',
    'Systems Administrator - Radiology': 'it_ops',
    'Linux Systems Engineer - Finance': 'it_ops',
    'Sr. Systems Analyst, Finance, Enterprise Apps': 'it_ops',
    // IT integration titles the old bare words blocked.
    'Power Platform Integration Engineer': 'app_support',
    'AD Integration Engineer (Active Directory)': 'app_support',
    'Device Management Integration Engineer': 'app_support',
    'Event Platform Integration Engineer': 'app_support',
  };
  for (const [title, family] of Object.entries(families)) assert.equal(classifyRole(title).family, family, title);
  for (const title of [
    // Clinical systems named before the role word.
    'PACS Application Administrator',
    'Radiology Applications Analyst',
    'Application Analyst - Imaging',
    'Application Analyst - Lab Systems',
    // Security operations is SOC work, not SRE.
    'Senior Security Operations Engineer, Incident Response',
    'Security Operations Engineer I',
    // Field, automotive and defense engineering.
    'Field Operations Engineer',
    'Integration Engineer - Automotive',
    'Integration Engineer (Aerospace)',
    'Defense Systems Integration Engineer',
  ]) assert.equal(classifyRole(title).family, null, title);
});
