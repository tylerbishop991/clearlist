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
    'Test Infrastructure Engineer': 'qa_test',
    'Test Platform Engineer': 'qa_test',
    'Test Framework Engineer': 'qa_test',
    'Quality Engineer II': 'qa_test',
    'Automation Quality Engineer': 'qa_test',
    'DevSecOps Engineer': 'sre_devops',
    'CI/CD Engineer': 'sre_devops',
    'Deployment Engineer': 'sre_devops',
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
  for (const title of ['QA Intern', 'Director, Site Reliability', 'Quality Inspector', 'Supplier Quality Engineer', 'Manufacturing Quality Engineer', 'Customer Quality Engineer', 'Registered Nurse - Support', 'Accounting Manager', 'Software Engineer']) {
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

test('wider families: implementation, integration and application analysts, IT operations engineers', () => {
  const cases = {
    // Real titles the title filter used to reject (live store, 2026-11-21 to 12-02).
    'Integration Engineer 4 IBM MQ': 'app_support',
    'Integrations Engineer 2': 'app_support',
    'Solutions Integration Engineer III': 'app_support',
    'Sr. Implementation Engineer (MANTL)': 'app_support',
    'Microsoft Applications Administrator': 'app_support',
    'Senior Application Analyst': 'app_support',
    'Technical Implementation Specialist': 'app_support',
    'Technical Operations Engineer': 'sre_devops',
    'Data Center Operations Engineer': 'sre_devops',
    'Product Support Analyst': 'tech_support',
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

test('third review: bare production/operations engineers are plant work; industry words name the customer for engineers', () => {
  const families = {
    'Implementation Engineer - Mortgage Software': 'app_support',
    'Integration Engineer - Banking APIs': 'app_support',
    'Integration Engineer - Claims Platform': 'app_support',
    'Integration Engineer - Workday': 'app_support',
    'Integration Engineer - Identity and Security': 'app_support',
    'Software Implementation Engineer - Utilities': 'app_support',
    'Data Center Operations Engineer - Rack and Stack': 'sre_devops',
    'Cloud Operations Engineer': 'sre_devops',
    'Software Test Engineer - RTL Design Tools': 'qa_test',
    'Product Support Analyst': 'tech_support',
  };
  for (const [title, family] of Object.entries(families)) assert.equal(classifyRole(title).family, family, title);
  for (const title of [
    'Production Engineer II', 'Senior Production Engineer', 'Assembly Production Engineer', 'Production Engineer - PCBA',
    'Wellsite Production Engineer', 'Reservoir Production Engineer', 'Operations Engineer - Distribution Center',
    'Logistics Operations Engineer', 'Mining Operations Engineer', 'Process Operations Engineer', 'Television Production Engineer',
    'Business Operations Engineer', 'Revenue Operations Engineer', 'SOC Operations Engineer', 'Cyber Operations Engineer',
    'Radiant Application Analyst', 'Application Analyst - Cupid', 'Application Analyst - Ambulatory', 'Lab Application Analyst',
    'Application Administrator - UKG', 'Application Analyst - SuccessFactors', 'Application Analyst - PeopleSoft',
    'Applications Analyst - Hyperion', 'Integration Engineer - Medical Devices', 'Operations Support Analyst - Treasury',
    'Product Support Analyst (Fraud)', 'Test Integration Engineer', 'RTL Design Engineer, Networking / NoC',
  ]) assert.equal(classifyRole(title).family, null, title);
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
    // A flag with a place that names no US city or state stays US-remote (Workday site names).
    ['Corporate Headquarters', true, 'remote_us'],
    ['U.S.', true, 'remote_us'],
    ['Nationwide', true, 'remote_us'],
    // A flag next to a named US city is an office job there.
    ['St. Louis', true, 'us_other'],
    ['Panama City, FL', true, 'us_other'],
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

test('a board remote flag does not make a named office remote (0.44.0 regressions)', () => {
  // [location, board remote flag, title, want]
  const cases = [
    // Reported: Amplitude, Cerebras, Brain Co., OpenAI, Meter, Plaud, Exegy, Quindar, D.A. Davidson.
    ['New York City', true, 'Technical Support Engineer', 'us_other'],
    ['Sunnyvale, CA', true, 'Infrastructure Systems Engineer', 'us_other'],
    ['San Francisco Bay Area', true, 'AI Platform Engineer', 'us_other'],
    ['San Francisco', true, 'EDA Cloud & Developer Infrastructure Engineer', 'us_other'],
    ['New York', true, 'Support Engineer (NYC)', 'us_other'],
    ['St. Louis', true, 'Product Support Engineer', 'us_other'],
    ['Denver, CO; Seattle, WA; Washington, DC; San Francisco, CA; Los Angeles, CA', true, 'Platform Engineer', 'us_other'],
    ['Tysons; Greenville', true, 'QA Tester, Data Privacy Platform (DC)', 'us_other'],
    ['San Francisco; Boston, MA', true, 'Community Support Engineer', 'us_other'],
    ['New York; Austin', true, 'Site Reliability Engineer', 'texas'],
    // Reported: Braze, Together, Cloudflare (stored as unknown by 0.43.0).
    ['Bucharest', false, 'Technical Support Engineer', 'non_us'],
    ['São Paulo', false, 'Technical Support Specialist', 'non_us'],
    ['San Francisco', false, 'AI Infrastructure Systems Engineer', 'us_other'],
    ['In-Office', false, 'Technical Support Engineer, Application Services', 'unknown'],
    ['Hybrid', true, 'Network Operations Engineer', 'unknown'],
    ['Tbilisi, Georgia', true, 'IT Operations Specialist', 'remote_other'],
    // A region outside the US in the title, or in brackets after Remote.
    ['Remote', false, 'Technical Support Engineer - APAC', 'remote_other'],
    ['Remote (Caribbean)', true, 'Technical Support Engineer', 'remote_other'],
    ['Remote', false, 'Technical Support Engineer, AMER - East', 'remote_us'],
    ['Remote', false, 'Support Engineer - US & Canada', 'remote_us'],
    // Still US-remote: remote is explicit, or the list names the US as a whole.
    ['Eastern Time zone; Boston; Atlanta; Tampa; Philadelphia', true, 'Support Engineer', 'remote_us'],
    ['Boston', true, 'Support Engineer (DevTools, remote)', 'remote_us'],
    ['San Francisco; Remote, USA', true, 'Voice Support Engineer', 'remote_us'],
    ['Eden Prairie, Minnesota, United States; Remote', false, 'Site Reliability Engineer', 'remote_us'],
    ['NY, SF or Remote', false, 'IT Operations Engineer', 'remote_us'],
    ['Chicago, US; United States', true, 'Staff Site Reliability Engineer', 'remote_us'],
    ['United States; Brazil; Ireland', true, 'Software Engineer - DevOps', 'remote_us'],
    ['Western States or Midwest', true, 'Data Integration Engineer', 'remote_us'],
    // DFW anywhere in the list wins.
    ['San Francisco; Dallas, TX', true, 'Support Engineer', 'dfw'],
  ];
  for (const [loc, isRemote, title, want] of cases) assert.equal(classifyLocation(loc, { isRemote, title }), want, `${loc} (${isRemote}) ${title}`);
});

test('a title says remote only as the job setup, and names a foreign region only when the place is not US', () => {
  const cases = [
    // "Remote" as part of a job name does not make an office job remote.
    ['Chicago, IL', false, 'Remote Monitoring Technician', 'us_other'],
    ['Austin, TX', false, 'Remote Sensing Engineer', 'texas'],
    ['New York, NY', false, 'Engineer, Remote Access Systems', 'us_other'],
    ['Hybrid - New York', false, 'Support Engineer (Remote)', 'us_other'],
    // As the setup it does.
    ['New York Remote Work', false, 'Network Engineer - Eastern Region - US Remote', 'remote_us'],
    ['Boston', false, 'Support Engineer - Remote', 'remote_us'],
    // A US place beats a region named in the title (a team or product name).
    ['Remote - US', false, 'Support Engineer, APAC', 'remote_us'],
    ['Remote, US', false, 'Engineer - Canada', 'remote_us'],
    ['San Francisco, CA', false, 'Software Engineer, India Expansion', 'us_other'],
    // "us" as a word is not the country; more regions.
    ['Remote', false, 'Engineer - India (work with us daily)', 'remote_other'],
    ['Remote', false, 'U.K. Support Engineer', 'remote_other'],
    ['Remote', false, 'Solutions Engineer, Latin America', 'remote_other'],
  ];
  for (const [loc, isRemote, title, want] of cases) assert.equal(classifyLocation(loc, { isRemote, title }), want, `${loc} (${isRemote}) ${title}`);
});
