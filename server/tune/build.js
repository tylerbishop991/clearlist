// A base résumé as a .docx, built from one of the résumé agent's final pages (server/resume/tracks.js).
// The page's words are used exactly as approved; this only lays them out. The same page always
// gives the same bytes (stored ZIP, fixed dates), so its sha256 names that version of the base.
import { zip, xmlEsc } from './docx.js';

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`;
const RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
const DOC_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="21"/><w:szCs w:val="21"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="40" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="200" w:after="60"/><w:pBdr><w:bottom w:val="single" w:sz="4" w:space="1" w:color="808080"/></w:pBdr><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:caps/><w:sz w:val="22"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="ListBullet"><w:name w:val="List Bullet"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="360" w:hanging="240"/></w:pPr></w:style></w:styles>`;

const run = (text, { b = false, sz = null } = {}) => `<w:r>${b || sz ? `<w:rPr>${b ? '<w:b/>' : ''}${sz ? `<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/>` : ''}</w:rPr>` : ''}<w:t xml:space="preserve">${xmlEsc(text)}</w:t></w:r>`;
const para = (runs, { style = null, center = false, after = null } = {}) => {
  const ppr = [style ? `<w:pStyle w:val="${style}"/>` : '', after != null ? `<w:spacing w:after="${after}"/>` : '', center ? '<w:jc w:val="center"/>' : ''].join('');
  return `<w:p>${ppr ? `<w:pPr>${ppr}</w:pPr>` : ''}${runs.join('')}</w:p>`;
};
const heading = (text) => para([run(text)], { style: 'Heading1' });
const bullet = (text) => para([run('• '), run(text)], { style: 'ListBullet' });

/** The body paragraphs for a composed page (server/resume/compose.js). Section names match the tuner's. */
export function pageParagraphs(model) {
  const out = [
    para([run(model.header.name, { b: true, sz: 36 })], { center: true, after: 0 }),
    para([run(model.header.headline)], { center: true, after: 0 }),
    para([run(model.header.contact.join(' · '))], { center: true }),
    ...(model.header.availability ? [para([run(model.header.availability)], { center: true })] : []),
  ];
  if (model.summary.length) out.push(heading('Summary'), para([run(model.summary.join(' '))]));
  if (model.roles.length) {
    out.push(heading('Experience'));
    for (const r of model.roles) {
      out.push(para([run(`${r.title}, ${r.employer}`, { b: true })], { after: 0 }), para([run(`${r.location ? `${r.location} · ` : ''}${r.dates}`)]));
      out.push(...r.bullets.map(bullet));
      for (const s of r.sections) out.push(para([run(s.label, { b: true })]), ...s.bullets.map(bullet));
    }
  }
  if (model.projects.length) out.push(heading('Projects'), ...model.projects.map(bullet));
  if (model.education.length) out.push(heading('Education'), ...model.education.map((e) => para([run(`${e.credential}, ${e.school}${e.dates ? ` (${e.dates})` : ''}`)])));
  if (model.certifications.length) out.push(heading('Certifications'), ...model.certifications.map(bullet));
  if (model.skills.length) out.push(heading('Skills'), ...model.skills.map((s) => para([run(s)])));
  return out;
}

/**
 * About how many lines the page takes when printed (US letter, 0.6 in top and bottom margins, 0.7 in sides,
 * Calibri 10.5): roughly 100 characters to a body line, 94 to a bullet, a heading or a paragraph gap as a
 * fraction of a line. An estimate for "will this fit on one page", not a render. Measured 2026-11-25 against rendered pages: 47 → 7.2-7.6 in, 57 → 9.3 in, 69 → 10.7 in of 9.8 in usable; 60 (about 9.4 in) leaves a margin, since a false "fits" is the costly mistake.
 */
export const PAGE_LINES = 60;
export function estimateLines(model) {
  // Word-wrap loses a few characters a line; every paragraph adds 2 pt after (about 0.15 line).
  const wrap = (s, w) => Math.max(1, Math.ceil(String(s).length / (w * 0.95))) + 0.15;
  let n = 2.2 + wrap(model.header.headline || '', 100) + wrap(model.header.contact.join(' · '), 100) + (model.header.availability ? 1 : 0);
  const head = () => { n += 1.6; };
  if (model.summary.length) { head(); n += wrap(model.summary.join(' '), 100) + 0.3; }
  if (model.roles.length) {
    head();
    for (const r of model.roles) {
      n += 2.3;
      for (const b of r.bullets) n += wrap(b, 94);
      for (const s of r.sections) { n += 1.3; for (const b of s.bullets) n += wrap(b, 94); }
    }
  }
  if (model.projects.length) { head(); for (const b of model.projects) n += wrap(b, 94); }
  if (model.education.length) { head(); for (const e of model.education) n += wrap(`${e.credential}, ${e.school} (${e.dates})`, 100) + 0.3; }
  if (model.certifications.length) { head(); for (const c of model.certifications) n += wrap(c, 94); }
  if (model.skills.length) { head(); for (const s of model.skills) n += wrap(s, 100) + 0.3; }
  return Math.ceil(n);
}

/** The .docx bytes for a composed page. */
export function buildDocx(model) {
  const body = `${pageParagraphs(model).join('')}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="864" w:right="1008" w:bottom="864" w:left="1008" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr>`;
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document ${W}><w:body>${body}</w:body></w:document>`;
  return zip([
    { name: '[Content_Types].xml', data: Buffer.from(CONTENT_TYPES) },
    { name: '_rels/.rels', data: Buffer.from(RELS) },
    { name: 'word/document.xml', data: Buffer.from(doc) },
    { name: 'word/_rels/document.xml.rels', data: Buffer.from(DOC_RELS) },
    { name: 'word/styles.xml', data: Buffer.from(STYLES) },
  ]);
}
