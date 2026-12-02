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

test('review regressions: words that look like states, cities named after states, US towns with foreign names', () => {
  const cases = {
    // Still DFW: "or", "in", "ok", "me" are words; New York and Washington are cities in a list.
    'Dallas or Houston': 'dfw',
    'Dallas or Austin, TX': 'dfw',
    'Plano OR Austin': 'dfw',
    'Dallas, New York': 'dfw',
    'Dallas or New York': 'dfw',
    'Dallas, New York, Chicago': 'dfw',
    'Dallas, Washington, DC': 'dfw',
    'Dallas, Washington DC': 'dfw',
    'Dallas, in-person': 'dfw',
    'Dallas, IN-office': 'dfw',
    'Dallas, Ok to relocate': 'dfw',
    'Dallas OR Remote': 'dfw',
    'Arlington, VA, USA': 'us_other',
    'Arlington, VA 22201': 'us_other',
    'Arlington Heights, IL': 'us_other',
    'Allen Park, MI': 'us_other',
    // US towns with foreign names stay US; remote ones stay eligible.
    'Remote - Athens, GA': 'remote_us',
    'Remote (Vienna, VA)': 'remote_us',
    'Remote - Lima, OH': 'remote_us',
    'Remote, Lisbon ME': 'remote_us',
    'Remote - New England': 'remote_us',
    'Remote - Melbourne, FL': 'remote_us',
    'Athens, GA': 'us_other',
    'Dublin, OH': 'us_other',
    'Paris, TX': 'texas',
    'Albuquerque, New Mexico': 'us_other',
    'Remote, SE': 'remote_us',
    // Foreign places followed by a state-like code and then a country stay foreign.
    'Chennai, TN, IN': 'non_us',
    'Pune, IN': 'non_us',
    'Berlin, DE': 'non_us',
    'Dallas, OK': 'dfw',
    'Hyderabad IN - Block A': 'non_us',
    'Sydney, New South Wales': 'non_us',
    // Work modes are not towns.
    'Hybrid IN': 'unknown',
    'Onsite OR': 'unknown',
    'Office ME': 'unknown',
  };
  for (const [loc, want] of Object.entries(cases)) assert.equal(classifyLocation(loc), want, loc);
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

test('national boards: a remote flag never makes a foreign place US-remote', () => {
  const cases = [
    // Foreign places the list did not know, seen with a remote flag on national boards.
    ['Colombo', true, 'remote_other'],
    ['Espoo', true, 'remote_other'],
    ['European Union', true, 'remote_other'],
    ['Europe (+/- 3 hours)', true, 'remote_other'],
    ['Utrecht', true, 'remote_other'],
    ['Cochabamba, Bolivia', true, 'remote_other'],
    ['Tegucigalpa, Honduras', true, 'remote_other'],
    ['PHL Remote', false, 'remote_other'],
    // PHL with a US word is Philadelphia.
    ['Remote - PHL, United States', false, 'remote_us'],
    ['PHL Remote, PA', false, 'remote_us'],
    // A flag with a place that names no foreign country stays US-remote (Workday site names).
    ['Corporate Headquarters', true, 'remote_us'],
    ['U.S.', true, 'remote_us'],
    ['Nationwide', true, 'remote_us'],
    ['St. Louis', true, 'remote_us'],
    ['Panama City, FL', true, 'remote_us'],
    ['Remote', false, 'remote_us'],
    ['', true, 'remote_us'],
    // The text says hybrid or on-site: the flag does not make it remote.
    ['New York, NY (Hybrid)', true, 'us_other'],
    ['On-site - Austin, TX', true, 'texas'],
    ['Dallas, TX (Hybrid)', true, 'dfw'],
  ];
  for (const [loc, isRemote, want] of cases) assert.equal(classifyLocation(loc, { isRemote }), want, `${loc} (${isRemote})`);
});

test('a DFW or foreign-sounding town followed by another state and "or"/"and" is that state', () => {
  assert.equal(classifyLocation('Arlington, VA or Pensacola, FL'), 'us_other');
  assert.equal(classifyLocation('Arlington, VA OR Pensacola, FL'), 'us_other');
  assert.equal(classifyLocation('Arlington, VA and/or Pensacola, FL'), 'us_other');
  assert.equal(classifyLocation('Plano, IL and Remote'), 'remote_us');
  assert.equal(classifyLocation('Arlington, TX or Remote'), 'dfw');
  assert.equal(classifyLocation('Irving or Plano'), 'dfw');
  assert.equal(classifyLocation('Paris, TX or Remote'), 'remote_us');
  assert.equal(classifyLocation('Vienna, VA or Remote'), 'remote_us');
  assert.equal(classifyLocation('Athens, GA and Atlanta, GA'), 'us_other');
  assert.equal(classifyLocation('Berlin, DE or Remote'), 'remote_other');
});
