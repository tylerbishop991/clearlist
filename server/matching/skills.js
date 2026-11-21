// Canonical skill vocabulary. Requirements and profile facts are both mapped to these IDs, so
// "REST API testing" in a posting and "API testing" in a profile meet on `api-testing`.
// shortcut: a hand-kept list covering support, QA, operations and SRE postings; grow it from
// the requirements the evaluation shows were missed.

export const SKILLS = {
  sql: /\bsql\b|\bt-?sql\b|\bpl\/?sql\b|\bmysql\b|\bpostgres(ql)?\b|\boracle (db|database)\b|\bsql server\b/i,
  python: /\bpython\b/i,
  java: /\bjava\b(?!script)/i,
  javascript: /\bjavascript\b|\btypescript\b|\bnode(\.js)?\b/i,
  csharp: /\bc#|\.net\b/i,
  powershell: /\bpowershell\b/i,
  bash: /\bbash\b|\bshell script/i,
  linux: /\blinux\b|\bunix\b|\brhel\b|\bred hat\b|\bubuntu\b/i,
  windows: /\bwindows( server)?\b/i,
  'active-directory': /\bactive directory\b|\bentra( id)?\b|\bazure ad\b/i,
  networking: /\btcp\/?ip\b|\bdns\b|\bdhcp\b|\bnetworking\b|\bvpn\b|\bfirewall/i,
  aws: /\baws\b|\bamazon web services\b|\bec2\b|\beks\b/i,
  azure: /\bazure\b(?! ad)/i,
  gcp: /\bgcp\b|\bgoogle cloud\b/i,
  docker: /\bdocker\b|\bcontainers?\b/i,
  kubernetes: /\bkubernetes\b|\bk8s\b|\bopenshift\b|\beks\b|\baks\b|\bgke\b/i,
  terraform: /\bterraform\b|\binfrastructure as code\b|\biac\b/i,
  'ci-cd': /\bci\/?cd\b|\bjenkins\b|\bgithub actions\b|\bgitlab ci\b|\bazure devops\b|\bpipelines?\b/i,
  git: /\bgit\b|\bgithub\b|\bgitlab\b|\bbitbucket\b/i,
  monitoring: /\bmonitoring\b|\bobservability\b|\bsplunk\b|\bdatadog\b|\bdynatrace\b|\bnew relic\b|\bgrafana\b|\bprometheus\b|\belk\b|\bkibana\b/i,
  'incident-management': /\bincident (management|response)\b|\bon-?call\b|\bpagerduty\b|\broot cause\b|\brca\b|\bproduction support\b/i,
  itsm: /\bservicenow\b|\bitsm\b|\bitil\b|\bticketing\b|\bremedy\b|\bjira service/i,
  jira: /\bjira\b|\bconfluence\b/i,
  'api-testing': /\b(rest(ful)? )?api (testing|validation)\b|\btesting (rest(ful)? )?apis?\b|\bpostman\b|\bsoap ?ui\b|\brest assured\b/i,
  'test-automation': /\btest automation\b|\bautomated test(s|ing)?\b|\bautomation framework\b/i,
  'manual-testing': /\bmanual test(s|ing)?\b|\btest cases?\b|\btest plans?\b|\bregression test/i,
  selenium: /\bselenium\b|\bwebdriver\b/i,
  cypress: /\bcypress\b/i,
  playwright: /\bplaywright\b/i,
  'performance-testing': /\bperformance test|\bload test|\bjmeter\b|\bk6\b|\blocust\b/i,
  // Writing production software as the main job, as opposed to scripting or testing it.
  'software-development': /\b(software (development|engineering) experience|years of (professional )?(coding|programming|software development)|experience (coding|programming) in|full[- ]stack|backend development|frontend development|building (web )?applications)\b/i,
  agile:/\bagile\b|\bscrum\b|\bkanban\b/i,
  'customer-support': /\bcustomer[- ]facing\b|\bend[- ]users?\b|\bcustomer support\b|\bhelp ?desk\b|\bservice desk\b/i,
};

/** Every skill ID mentioned in a piece of text. */
export function findSkills(text) {
  const t = String(text || '');
  return Object.keys(SKILLS).filter((id) => SKILLS[id].test(t));
}
