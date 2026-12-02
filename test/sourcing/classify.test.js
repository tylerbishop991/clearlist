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

test('a DFW city name in another state is not DFW', () => {
  const cases = {
    'Arlington, VA': 'us_other',
    'Arlington VA': 'us_other',
    'Arlington, Virginia': 'us_other',
    'Mansfield, OH': 'us_other',
    'Plano, IL': 'us_other',
    'Garland, Utah': 'us_other',
    'Remote - Arlington, VA': 'remote_us',
    'Arlington, TX': 'dfw',
    'Arlington, Texas': 'dfw',
    'Plano': 'dfw',
    'Dallas, TX; Arlington, VA': 'dfw',
    'Arlington, VA; Irving, TX': 'dfw',
    'Irving, TX, US': 'dfw',
  };
  for (const [loc, want] of Object.entries(cases)) assert.equal(classifyLocation(loc), want, loc);
});

test('locations the live store left as unknown', () => {
  const cases = {
    // US places written without a comma-separated state, or with no state at all.
    'McLean VA': 'us_other',
    'Riverwoods IL': 'us_other',
    'Richmond VA': 'us_other',
    'NC, Raleigh': 'us_other',
    'San Francisco': 'us_other',
    'San Francisco - SF9': 'us_other',
    'Palo Alto': 'us_other',
    'STORE SUPPORT CENTER, ATLANTA - 9090': 'us_other',
    'Seattle': 'us_other',
    'New York City': 'us_other',
    // Places outside the US the patterns did not know.
    'Perai, Penang, Malaysia': 'non_us',
    'Jarfalla, Sweden': 'non_us',
    'Uppsala': 'non_us',
    'Nottingham, England': 'non_us',
    'Greece': 'non_us',
    'Thailand': 'non_us',
    'Sofia, Bulgaria': 'non_us',
    'Sofia, Sofia City Province,BG, BG': 'non_us',
    'PL-Warsaw-Lixa C': 'non_us',
    'North Ryde, NSW,AU, AU': 'non_us',
    'Ho Chi Minh, Vietnam, Vietnam': 'non_us',
    'Quận 10, VN': 'non_us',
    'Budapest, HU': 'non_us',
    'Amsterdam': 'non_us',
    'Tel Aviv-Yafo Municipality, ISR': 'non_us',
    'Taipei,Taiwan': 'non_us',
    'Taikoo Shing, 12 Taikoo Wan Road, Hong Kong': 'non_us',
    'São Paulo': 'non_us',
    'Switzerland': 'non_us',
    'Seoul, Korea, Korea, Republic of': 'non_us',
    'Saudi Arabia': 'non_us',
    'Bucharest, Bucharest,RO, RO': 'non_us',
    'Johannesburg, GP,ZA, ZA': 'non_us',
    'Remote - Poland': 'remote_other',
    // Still unknown: nothing says where.
    Hybrid: 'unknown',
    'In-Office': 'unknown',
    'King Abdullah Economic City, 02': 'unknown',
  };
  for (const [loc, want] of Object.entries(cases)) assert.equal(classifyLocation(loc), want, loc);
});

test('state codes that are also country codes stay US', () => {
  for (const loc of ['Denver, CO', 'Wilmington, DE', 'Boise, ID', 'Chicago, IL', 'Indianapolis, IN', 'Atlanta, GA', 'Little Rock, AR', 'Pittsburgh, PA']) {
    assert.equal(classifyLocation(loc), 'us_other', loc);
  }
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
