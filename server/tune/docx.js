// Just enough .docx for the wording tuner, with no dependency: read and write the ZIP (node:zlib),
// list the body's paragraphs and text runs, change the text of one run, and tell whether a run is
// visible (not hidden, white or tiny once its styles are resolved).
// shortcut: reads plain one-column documents only (no text boxes, no tables); the bases are built
// by build.js in that shape. Anything else is refused rather than half-read. Upgrade to a real XML
// walk if the tuner ever accepts uploaded Word files.
import zlib from 'node:zlib';

const MAX_UNZIPPED = 20 * 1024 * 1024; // a résumé is a few hundred KB at most

// ---------------------------------------------------------------- ZIP
/** Entries of a ZIP as [{ name, data }] in file order. Stored or deflated; no ZIP64, no encryption. */
export function unzip(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw new Error('not a .docx (too short)');
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i -= 1) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('not a .docx (no ZIP directory)');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = [];
  let total = 0;
  for (let k = 0; k < count; k += 1) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new Error('not a .docx (broken ZIP directory)');
    const flags = buf.readUInt16LE(p + 8), method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28), elen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    p += 46 + nlen + elen + clen;
    if (flags & 1) throw new Error('encrypted .docx files are not supported');
    if (csize === 0xffffffff || usize === 0xffffffff) throw new Error('ZIP64 .docx files are not supported');
    total += usize;
    if (total > MAX_UNZIPPED) throw new Error('the .docx is too large');
    if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) throw new Error('not a .docx (broken ZIP entry)');
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + csize);
    let data;
    if (method === 0) data = Buffer.from(raw);
    else if (method === 8) data = zlib.inflateRawSync(raw, { maxOutputLength: usize + 1 });
    else throw new Error(`unsupported ZIP compression (method ${method})`);
    if (data.length !== usize) throw new Error(`${name}: size does not match the ZIP directory`);
    out.push({ name, data });
  }
  return out;
}

/** A stored (uncompressed) ZIP with fixed timestamps: the same entries always give the same bytes. */
export function zip(entries) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const n = Buffer.from(name, 'utf8');
    const crc = zlib.crc32(data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(0, 8);
    head.writeUInt16LE(0, 10); head.writeUInt16LE(0x21, 12); // 1980-01-01 00:00
    head.writeUInt32LE(crc, 14); head.writeUInt32LE(data.length, 18); head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(n.length, 26); head.writeUInt16LE(0, 28);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(20, 4); dir.writeUInt16LE(20, 6); dir.writeUInt16LE(0x0800, 8); dir.writeUInt16LE(0, 10);
    dir.writeUInt16LE(0, 12); dir.writeUInt16LE(0x21, 14);
    dir.writeUInt32LE(crc, 16); dir.writeUInt32LE(data.length, 20); dir.writeUInt32LE(data.length, 24);
    dir.writeUInt16LE(n.length, 28); dir.writeUInt32LE(offset, 42);
    locals.push(head, n, data);
    central.push(dir, n);
    offset += 30 + n.length + data.length;
  }
  const size = central.reduce((s, b) => s + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(size, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...central, end]);
}

// ---------------------------------------------------------------- XML text
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export const xmlText = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e.toLowerCase()]));
export const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Tags matched by exact name: <w:p> is not <w:pPr>, <w:r> is not <w:rPr>, <w:t> is not <w:tab>.
const P_RE = /<w:p(?=[\s>/])(?:[^>]*\/>|[^>]*>[\s\S]*?<\/w:p>)/g;
const R_RE = /<w:r(?=[\s>/])(?:[^>]*\/>|[^>]*>[\s\S]*?<\/w:r>)/g;
const T_RE = /<w:t(?=[\s>/])([^>]*?)(?:\/>|>([^<]*)<\/w:t>)/g;
const attr = (tag, name) => (tag.match(new RegExp(`\\s${name}="([^"]*)"`)) || [])[1];
const child = (xml, tag) => (xml.match(new RegExp(`<${tag}(?=[\\s>/])(?:[^>]*/>|[^>]*>[\\s\\S]*?</${tag}>)`)) || [])[0] || null;

/** Formatting that decides visibility, from a w:rPr element. */
function rprProps(rpr) {
  const d = {};
  if (!rpr) return d;
  const vanish = child(rpr, 'w:vanish');
  if (vanish) d.vanish = !['0', 'false', 'off'].includes(attr(vanish, 'w:val'));
  if (child(rpr, 'w:specVanish')) d.vanish = true;
  if (child(rpr, 'w:webHidden')) d.webHidden = true;
  const color = child(rpr, 'w:color');
  if (color && attr(color, 'w:val')) d.color = attr(color, 'w:val').toUpperCase();
  const sz = child(rpr, 'w:sz');
  if (sz && attr(sz, 'w:val')) d.sz = Number(attr(sz, 'w:val'));
  const shd = child(rpr, 'w:shd');
  if (shd && attr(shd, 'w:fill')) d.shd = attr(shd, 'w:fill').toUpperCase();
  return d;
}

/** style id -> resolved run properties (through basedOn), plus '__default__' from docDefaults. */
export function styleProps(stylesXml) {
  const out = { __default__: {} };
  if (!stylesXml) return out;
  const defaults = rprProps(child(child(stylesXml, 'w:docDefaults') || '', 'w:rPr'));
  const raw = new Map();
  for (const st of stylesXml.match(/<w:style(?=[\s>])[\s\S]*?<\/w:style>/g) || []) {
    const id = attr(st.slice(0, st.indexOf('>') + 1), 'w:styleId');
    const based = child(st, 'w:basedOn');
    raw.set(id, { parent: based ? attr(based, 'w:val') : null, props: rprProps(child(st, 'w:rPr')) });
  }
  const resolve = (id, depth = 0) => {
    const s = raw.get(id);
    if (!s || depth > 20) return { ...defaults };
    return { ...(s.parent ? resolve(s.parent, depth + 1) : defaults), ...s.props };
  };
  for (const id of raw.keys()) out[id] = resolve(id);
  out.__default__ = defaults;
  return out;
}

const WHITE = new Set(['FFFFFF', 'FFFFFE', 'FEFEFE', 'FDFDFD', 'FCFCFC']);
const TINY_HALF_POINTS = 6; // under 3pt is effectively unreadable
/** Why a run with these resolved properties would not be seen, or [] when it is visible. */
export function invisibility(props) {
  const out = [];
  if (props.vanish) out.push('hidden');
  if (props.webHidden) out.push('web hidden');
  if (WHITE.has(props.color) && (props.shd == null || WHITE.has(props.shd) || props.shd === 'AUTO')) out.push('white');
  if (props.sz != null && props.sz < TINY_HALF_POINTS) out.push('tiny');
  return out;
}

/**
 * The document's body paragraphs: [{ text, runs: [{ text, start, end, hidden }] }], where start/end
 * locate each w:t's text inside the XML (so one run's text can be replaced in place).
 */
export function paragraphs(documentXml, stylesXml) {
  if (/<w:txbxContent[\s>]|<w:tbl[\s>]/.test(documentXml)) throw new Error('this résumé has text boxes or tables; the tuner reads plain one-column documents only');
  const styles = styleProps(stylesXml);
  const normal = styles.Normal || styles.__default__;
  const out = [];
  for (const pm of documentXml.matchAll(P_RE)) {
    const pXml = pm[0];
    const pStyle = child(child(pXml, 'w:pPr') || '', 'w:pStyle');
    const base = { ...normal, ...(pStyle ? styles[attr(pStyle, 'w:val')] || {} : {}) };
    const runs = [];
    for (const rm of pXml.matchAll(R_RE)) {
      const rXml = rm[0];
      const rpr = child(rXml, 'w:rPr');
      const rStyle = rpr ? child(rpr, 'w:rStyle') : null;
      const props = { ...base, ...(rStyle ? styles[attr(rStyle, 'w:val')] || {} : {}), ...rprProps(rpr) };
      const hidden = invisibility(props);
      for (const tm of rXml.matchAll(T_RE)) {
        if (tm[2] === undefined) continue; // <w:t/>
        const start = pm.index + rm.index + tm.index + tm[0].indexOf('>') + 1;
        runs.push({ text: xmlText(tm[2]), start, end: start + tm[2].length, hidden });
      }
    }
    out.push({ text: runs.map((r) => r.text).join(''), runs });
  }
  return out;
}

/** The XML with one run's text replaced (its formatting untouched; spaces kept). */
export function replaceRunText(documentXml, run, text) {
  const open = documentXml.lastIndexOf('<w:t', run.start);
  const tag = documentXml.slice(open, run.start);
  const keep = /xml:space="preserve"/.test(tag) ? tag : `${tag.slice(0, -1)} xml:space="preserve">`;
  return documentXml.slice(0, open) + keep + String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') + documentXml.slice(run.end);
}

/** Every part of a .docx as text, for the read side: { 'word/document.xml': '...', ... } (XML parts only). */
export function partsOf(entries) {
  return Object.fromEntries(entries.filter((e) => /\.(xml|rels)$/i.test(e.name)).map((e) => [e.name, e.data.toString('utf8')]));
}

/** Plain text of the body, one paragraph per line. */
export function docText(entries) {
  const parts = partsOf(entries);
  return paragraphs(parts['word/document.xml'] || '', parts['word/styles.xml']).map((p) => p.text).join('\n');
}

/** The document XML with every run's text blanked: two documents with the same skeleton differ only in their words. */
export function skeleton(documentXml) {
  return documentXml.replace(T_RE, '<w:t/>');
}
