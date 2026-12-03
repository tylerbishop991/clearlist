// Approved résumés, content-addressed (auto-apply plan E condition 5, "Packet hash"): each file
// is copied to <data>/resumes/approved/<sha256>.<ext> and listed in index.json. A résumé is used
// only if its bytes still hash to its name, checked again immediately before upload, so a file
// swapped or edited on disk is caught (resume_changed). Tailored résumés are never added here
// without Tyler's approval; adding is his act through the terminal tool. index.json is written
// whole through a temp file; approvals are one person's terminal act, so there is no lock.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { FAMILIES } from '../profile-store.js';

const SHA_RE = /^[a-f0-9]{64}$/;
const EXTS = new Set(['pdf', 'docx']);
const MAX_BYTES = 10 * 1024 * 1024;

export const sha256File = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

export function resumeStore({ dir }) {
  const folder = path.join(dir, 'resumes', 'approved');
  const indexFile = path.join(folder, 'index.json');

  function list() {
    if (!fs.existsSync(indexFile)) return [];
    let raw;
    try { raw = JSON.parse(fs.readFileSync(indexFile, 'utf8')); } catch { throw new Error(`${indexFile} is not valid JSON`); }
    if (!Array.isArray(raw) || !raw.every((r) => r && SHA_RE.test(r.sha) && EXTS.has(r.ext) && Array.isArray(r.families))) {
      throw new Error(`${indexFile} is not a résumé index`);
    }
    return raw;
  }

  function writeIndex(rows) {
    const tmp = `${indexFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(rows, null, 2)}\n`);
    fs.renameSync(tmp, indexFile);
  }

  /** The stored file for a hash. Throws on anything that is not a hash in the index. */
  function pathFor(sha) {
    if (!SHA_RE.test(String(sha))) throw new Error('not a résumé hash');
    const row = list().find((r) => r.sha === sha);
    if (!row) throw new Error(`no approved résumé ${sha.slice(0, 12)}`);
    return path.join(folder, `${sha}.${row.ext}`);
  }

  /** Copy an approved résumé in. Returns its index row. Approving the same bytes again updates families and label. */
  function approve(src, { families, label, now = new Date() }) {
    const ext = path.extname(src).slice(1).toLowerCase();
    if (!EXTS.has(ext)) throw new Error('a résumé must be a .pdf or .docx file');
    if (!Array.isArray(families) || !families.length || !families.every((f) => FAMILIES.includes(f))) {
      throw new Error(`families must be some of ${FAMILIES.join(', ')}`);
    }
    const st = fs.statSync(src);
    if (!st.isFile() || st.size === 0 || st.size > MAX_BYTES) throw new Error('the résumé file is empty, too big, or not a file');
    const bytes = fs.readFileSync(src);
    const sha = createHash('sha256').update(bytes).digest('hex');
    fs.mkdirSync(folder, { recursive: true });
    const dest = path.join(folder, `${sha}.${ext}`);
    // Re-approving the same bytes also repairs a stored copy that was changed on disk.
    if (!fs.existsSync(dest)) fs.writeFileSync(dest, bytes, { flag: 'wx' });
    else if (sha256File(dest) !== sha) {
      const tmp = `${dest}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, bytes);
      fs.renameSync(tmp, dest);
    }
    const row = { sha, ext, families: [...new Set(families)].sort(), label: String(label || path.basename(src)).slice(0, 120), approvedAt: now.toISOString() };
    writeIndex([...list().filter((r) => r.sha !== sha), row]);
    return row;
  }

  /**
   * Re-hash right before upload. Returns the very bytes that were hashed, with a readable file
   * name, so the upload sends them rather than re-reading a file that could change in between:
   * { ok, buffer, name, mimeType } or { ok: false, status: 'resume_changed', reason }.
   */
  function verifyBeforeUpload(sha) {
    let file;
    let row;
    try { file = pathFor(sha); row = list().find((r) => r.sha === sha); } catch (err) { return { ok: false, status: 'resume_changed', reason: err.message }; }
    let buffer;
    try { buffer = fs.readFileSync(file); } catch { return { ok: false, status: 'resume_changed', reason: 'the approved file is missing' }; }
    if (createHash('sha256').update(buffer).digest('hex') !== sha) return { ok: false, status: 'resume_changed', reason: 'the file no longer matches the approved résumé' };
    const base = String(row.label || 'Resume').replace(/[^\p{L}\p{N} ._()-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Resume';
    const name = base.toLowerCase().endsWith(`.${row.ext}`) ? base : `${base}.${row.ext}`;
    const mimeType = row.ext === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    return { ok: true, buffer, name, mimeType };
  }

  return { list, approve, pathFor, verifyBeforeUpload, folder };
}
