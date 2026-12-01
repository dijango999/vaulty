// Convert a document for sharing: original, PDF, JPG, small JPG (for upload limits) or PNG.
// Everything happens on the phone. PDFs are rendered with Mozilla's pdf.js.
import { pagesToPdf } from './scanner.js';

const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/legacy/build/pdf.min.mjs';
const PDFJS_WORKER = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/legacy/build/pdf.worker.min.mjs';
let pdfjs = null;

export const FORMATS = [
  { id: 'original', label: 'Original', icon: '📄' },
  { id: 'pdf', label: 'PDF', icon: '📕' },
  { id: 'jpg', label: 'JPG', icon: '🖼️' },
  { id: 'jpg-small', label: 'Small JPG', icon: '🪶', hint: 'under 300 KB – for upload limits' },
  { id: 'png', label: 'PNG', icon: '🧩' },
];

const isPdf = (b, n) => /pdf/.test(b.type) || /\.pdf$/i.test(n);
const isImg = (b, n) => /^image\//.test(b.type) || /\.(jpe?g|png|gif|webp|heic|heif)$/i.test(n);
export const canConvert = (blob, name) => isPdf(blob, name) || isImg(blob, name);

async function imageCanvas(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('Cannot read this image')); i.src = url; });
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0);
    return c;
  } finally { URL.revokeObjectURL(url); }
}

async function loadPdfjs() { if (!pdfjs) { pdfjs = await import(/* @vite-ignore */ PDFJS); pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER; } return pdfjs; }

/** True if the PDF bytes contain an encryption dictionary (password-protected). */
export async function isEncryptedPdf(blob) {
  const head = new TextDecoder('latin1').decode(await blob.slice(0, 65536).arrayBuffer());
  const tail = new TextDecoder('latin1').decode(await blob.slice(Math.max(0, blob.size - 131072)).arrayBuffer());
  return /\/Encrypt\s/.test(head) || /\/Encrypt\s/.test(tail);
}

/** Does this password open the PDF? */
export async function tryPdfPassword(blob, password) {
  await loadPdfjs();
  try { const d = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), password }).promise; await d.destroy(); return true; }
  catch (e) { if (e?.name === 'PasswordException') return false; throw e; }
}

export async function pdfCanvases(blob, scale = 2, password, maxPages = 20) {
  await loadPdfjs();
  let doc;
  try { doc = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), password }).promise; }
  catch (e) { if (e?.name === 'PasswordException') { const x = new Error(password ? 'Wrong password for this PDF' : 'This PDF is password-protected'); x.needPassword = true; throw x; } throw e; }
  const out = [];
  for (let p = 1; p <= Math.min(doc.numPages, maxPages); p++) {
    const page = await doc.getPage(p);
    const vp = page.getViewport({ scale });
    const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: g, viewport: vp }).promise;
    out.push(c);
  }
  return out;
}

const toBlob = (c, type, q) => new Promise((r) => c.toBlob(r, type, q));
async function smallJpeg(c, maxKB = 300) {
  let cv = c;
  const maxSide = 2000;
  if (Math.max(c.width, c.height) > maxSide) { const s = maxSide / Math.max(c.width, c.height); cv = document.createElement('canvas'); cv.width = Math.round(c.width * s); cv.height = Math.round(c.height * s); cv.getContext('2d').drawImage(c, 0, 0, cv.width, cv.height); }
  for (let i = 0; i < 8; i++) {
    for (const q of [0.85, 0.7, 0.55, 0.42]) { const b = await toBlob(cv, 'image/jpeg', q); if (b.size <= maxKB * 1024) return b; }
    const n = document.createElement('canvas'); n.width = Math.round(cv.width * 0.8); n.height = Math.round(cv.height * 0.8); n.getContext('2d').drawImage(cv, 0, 0, n.width, n.height); cv = n;
  }
  return toBlob(cv, 'image/jpeg', 0.4);
}

/** Turn any image/PDF into page canvases (used to merge several documents into one PDF). */
export async function toPages(blob, name, password) {
  if (isPdf(blob, name)) return pdfCanvases(blob, 2, password);
  if (isImg(blob, name)) return [await imageCanvas(blob)];
  throw new Error(name + ' cannot be merged (only PDFs and photos)');
}

/**
 * Returns an array of File objects ready to share.
 * PDF → JPG/PNG gives one image per page ("… p1.jpg", "… p2.jpg").
 */
export async function convertForShare(blob, baseName, format, onStatus = () => {}, password) {
  const origExt = (baseName.match(/\.[a-z0-9]+$/i) || [''])[0];
  const stem = baseName.replace(/\.[a-z0-9]+$/i, '');
  if (format === 'original') return [new File([blob], baseName, { type: blob.type || 'application/octet-stream' })];
  if (format === 'pdf' && isPdf(blob, baseName) && !password) return [new File([blob], stem + '.pdf', { type: 'application/pdf' })];
  if (!canConvert(blob, baseName)) throw new Error('This file type can only be shared as the original');
  onStatus(isPdf(blob, baseName) ? 'Opening PDF…' : 'Converting…');
  const pages = isPdf(blob, baseName) ? await pdfCanvases(blob, format === 'jpg-small' ? 1.5 : 2.2, password) : [await imageCanvas(blob)];
  if (format === 'pdf') return [new File([await pagesToPdf(pages)], stem + (password ? ' (unlocked)' : '') + '.pdf', { type: 'application/pdf' })];
  const files = [];
  for (const [i, c] of pages.entries()) {
    onStatus(`Converting page ${i + 1} of ${pages.length}…`);
    const suffix = pages.length > 1 ? ` p${i + 1}` : '';
    if (format === 'png') files.push(new File([await toBlob(c, 'image/png')], `${stem}${suffix}.png`, { type: 'image/png' }));
    else if (format === 'jpg-small') files.push(new File([await smallJpeg(c)], `${stem}${suffix}.jpg`, { type: 'image/jpeg' }));
    else files.push(new File([await toBlob(c, 'image/jpeg', 0.92)], `${stem}${suffix}.jpg`, { type: 'image/jpeg' }));
  }
  void origExt;
  return files;
}
