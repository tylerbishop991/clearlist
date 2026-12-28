// A base résumé as a .docx, built from one of the résumé agent's final pages (server/resume/tracks.js).
// Styled in Tyler's executive 1-page Master Resume design: Arial, centered Navy (#1F3864) header,
// Navy uppercase section rules, flush-right locations & project tech stacks, and balanced full-page spacing.
// The same page always gives the same bytes (stored ZIP, fixed dates), so its sha256 names that version of the base.
import { zip, xmlEsc } from './docx.js';

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const NAVY = '1F3864';
const BODY = '222222';
const MUTED = '555555';
const LINE = '254';
// US Letter width (12240 twips) minus left + right margins (576 * 2 = 1152 twips)
const RIGHT_TAB = 11088;

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`;
const RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
const DOC_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:color w:val="${BODY}"/><w:sz w:val="17"/><w:szCs w:val="17"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:before="0" w:after="28" w:line="${LINE}" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="144" w:after="42" w:line="${LINE}" w:lineRule="auto"/><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="2" w:color="${NAVY}"/></w:pBdr><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:b/><w:caps/><w:color w:val="${NAVY}"/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="ListBullet"><w:name w:val="List Bullet"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="0" w:after="32" w:line="${LINE}" w:lineRule="auto"/><w:ind w:left="270" w:hanging="165"/></w:pPr></w:style></w:styles>`;

function run(text, { b = false, i = false, caps = false, sz = null, color = null } = {}) {
  const hasStyle = b || i || caps || sz || color;
  const rpr = hasStyle
    ? [
        '<w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/>',
        b ? '<w:b/>' : '',
        i ? '<w:i/>' : '',
        caps ? '<w:caps/>' : '',
        color ? `<w:color w:val="${color}"/>` : '',
        sz ? `<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/>` : '',
      ].join('')
    : '';
  return `<w:r>${rpr ? `<w:rPr>${rpr}</w:rPr>` : ''}<w:t xml:space="preserve">${xmlEsc(text)}</w:t></w:r>`;
}

function tabRun(rightText, { sz = 17, color = MUTED } = {}) {
  const rpr = `<w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:color w:val="${color}"/><w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/></w:rPr>`;
  return `<w:r>${rpr}<w:t xml:space="preserve"> </w:t></w:r><w:r>${rpr}<w:tab/><w:t xml:space="preserve">${xmlEsc(rightText)}</w:t></w:r>`;
}

function para(runs, { style = null, center = false, before = null, after = null, rightTab = false, borderBottom = false, indentBullet = false, keepNext = false } = {}) {
  const spacingAttrs = [
    before != null ? ` w:before="${before}"` : '',
    after != null ? ` w:after="${after}"` : '',
  ].join('');
  const ppr = [
    style ? `<w:pStyle w:val="${style}"/>` : '',
    keepNext ? '<w:keepNext/>' : '',
    rightTab ? `<w:tabs><w:tab w:val="right" w:pos="${RIGHT_TAB}"/></w:tabs>` : '',
    borderBottom ? `<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="2" w:color="${NAVY}"/></w:pBdr>` : '',
    indentBullet ? '<w:ind w:left="270" w:hanging="165"/>' : '',
    spacingAttrs ? `<w:spacing${spacingAttrs} w:line="${LINE}" w:lineRule="auto"/>` : '',
    center ? '<w:jc w:val="center"/>' : '',
  ].join('');
  return `<w:p>${ppr ? `<w:pPr>${ppr}</w:pPr>` : ''}${runs.join('')}</w:p>`;
}

const heading = (text) =>
  para([run(text, { b: true, caps: true, sz: 20, color: NAVY })], {
    style: 'Heading1',
    before: 144,
    after: 42,
    borderBottom: true,
    keepNext: true,
  });

const bullet = (text) =>
  para([run('•\u00A0'), ...styledRuns(text)], {
    style: 'ListBullet',
    before: 0,
    after: 32,
    indentBullet: true,
  });

/** Bold a leading label ("Testing & QA: ..." or "AWS Certified AI Practitioner — AWS") while keeping tools in their own plain run for tuner.js. */
function styledRuns(text) {
  const s = String(text || '');
  const colon = s.match(/^([^:]{2,36}:)(\s+.+)$/);
  if (colon && colon[1] !== 'Skills:') return [run(colon[1], { b: true }), run(colon[2])];
  const dash = s.match(/^([^—–]{3,75})(\s+[—–]\s+.+)$/);
  if (dash && !/^\w+\s+(?:across|into|using|with|for|on|in)\b/i.test(s)) {
    return [run(dash[1], { b: true }), run(dash[2])];
  }
  return [run(s)];
}

/** The body paragraphs for a composed page (server/resume/compose.js). Section names match the tuner's. */
export function pageParagraphs(model) {
  const out = [
    para([run(model.header.name, { b: true, sz: 36, color: NAVY })], { center: true, before: 0, after: 26 }),
    ...(model.header.headline ? [para([run(model.header.headline, { b: true, sz: 20, color: BODY })], { center: true, before: 0, after: 24 })] : []),
    para([run(model.header.contact.join(' | '), { sz: 17, color: MUTED })], { center: true, before: 0, after: model.header.availability ? 16 : 64 }),
    ...(model.header.availability ? [para([run(model.header.availability, { sz: 17, color: MUTED })], { center: true, before: 0, after: 64 })] : []),
  ];

  if (model.summary.length) out.push(heading('Summary'), para([run(model.summary.join(' '))], { before: 0, after: 32 }));

  if (model.roles.length) {
    out.push(heading('Experience'));
    model.roles.forEach((r, idx) => {
      const titleRuns = [run(`${r.title} — ${r.employer}`, { b: true, sz: 18, color: BODY })];
      if (r.location) titleRuns.push(tabRun(r.location));
      out.push(
        para(titleRuns, { before: idx === 0 ? 28 : 88, after: 10, rightTab: Boolean(r.location), keepNext: true }),
        para([run(r.dates, { i: true, sz: 16, color: MUTED })], { before: 0, after: 26, keepNext: true }),
      );
      out.push(...r.bullets.map(bullet));
      for (const s of r.sections) out.push(para([run(s.label, { b: true, sz: 17 })], { before: 40, after: 14 }), ...s.bullets.map(bullet));
    });
  }

  if (model.projectGroups?.length) {
    out.push(heading('Projects'));
    model.projectGroups.forEach((g, idx) => {
      if (g.title) {
        const pRuns = [run(g.title, { b: true, sz: 18, color: BODY })];
        if (g.stack) pRuns.push(tabRun(g.stack));
        out.push(para(pRuns, { before: idx === 0 ? 28 : 82, after: 22, rightTab: Boolean(g.stack), keepNext: true }));
      }
      out.push(...g.bullets.map(bullet));
    });
  } else if (model.projects.length) {
    out.push(heading('Projects'), ...model.projects.map(bullet));
  }

  if (model.education.length) {
    out.push(
      heading('Education'),
      ...model.education.map((e) =>
        para([run(e.credential, { b: true }), run(`, ${e.school}${e.dates ? ` (${e.dates})` : ''}`)], { before: 18, after: 28 })
      ),
    );
  }

  if (model.certifications.length) out.push(heading('Certifications'), ...model.certifications.map(bullet));

  if (model.skills.length) {
    out.push(
      heading('Skills'),
      ...model.skills.map((s, i) => para(styledRuns(s), { before: 6, after: i === model.skills.length - 1 ? 0 : 32 }))
    );
  }

  return out;
}

export const PAGE_LINES = 60;
export function estimateLines(model) {
  const exec = Boolean(model.projectGroups?.length);
  const bw = exec ? 122 : 100;
  const lw = exec ? 116 : 94;
  const wrap = (s, w) => Math.max(1, Math.ceil(String(s).length / (w * 0.95))) + 0.15;
  let n = 2.2 + wrap(model.header.headline || '', bw) + wrap(model.header.contact.join(' · '), bw) + (model.header.availability ? 1 : 0);
  const head = () => { n += 1.6; };
  if (model.summary.length) { head(); n += wrap(model.summary.join(' '), bw) + 0.3; }
  if (model.roles.length) {
    head();
    for (const r of model.roles) {
      n += 2.3;
      for (const b of r.bullets) n += wrap(b, lw);
      for (const s of r.sections) { n += 1.3; for (const b of s.bullets) n += wrap(b, lw); }
    }
  }
  if (exec) {
    head();
    for (const g of model.projectGroups) {
      if (g.title) n += 1.2;
      for (const b of g.bullets) n += wrap(b, lw);
    }
  } else if (model.projects.length) {
    head();
    for (const b of model.projects) n += wrap(b, lw);
  }
  if (model.education.length) { head(); for (const e of model.education) n += wrap(`${e.credential}, ${e.school} (${e.dates})`, bw) + 0.3; }
  if (model.certifications.length) { head(); for (const c of model.certifications) n += wrap(c, lw); }
  if (model.skills.length) { head(); for (const s of model.skills) n += wrap(s, bw) + 0.3; }
  return Math.ceil(exec ? n * (PAGE_LINES / 81) : n);
}

/** The .docx bytes for a composed page. */
export function buildDocx(model) {
  const body = `${pageParagraphs(model).join('')}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="620" w:right="576" w:bottom="380" w:left="576" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr>`;
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document ${W}><w:body>${body}</w:body></w:document>`;
  return zip([
    { name: '[Content_Types].xml', data: Buffer.from(CONTENT_TYPES) },
    { name: '_rels/.rels', data: Buffer.from(RELS) },
    { name: 'word/document.xml', data: Buffer.from(doc) },
    { name: 'word/_rels/document.xml.rels', data: Buffer.from(DOC_RELS) },
    { name: 'word/styles.xml', data: Buffer.from(STYLES) },
  ]);
}
