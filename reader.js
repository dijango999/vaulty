// Vaulty document reader – looks INSIDE each document, on the phone. Nothing is uploaded.
//  • PDFs with a text layer: text extracted directly (pdf.js)
//  • Scans / photos: on-device OCR (Tesseract) – English, then Malayalam if needed
// Then recognises the document type, country, owner, number and dates from the text.
const TESS = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.esm.min.js';
const LANG = (l) => `https://cdn.jsdelivr.net/npm/@tesseract.js-data/${l}@1.0.0/4.0.0_best_int`;
const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/legacy/build/pdf.min.mjs';
const PDFJS_WORKER = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/legacy/build/pdf.worker.min.mjs';

let T = null, pdfjs = null; const workers = {};
async function worker(lang) {
  if (!T) T = (await import(/* @vite-ignore */ TESS)).default;
  if (!workers[lang]) workers[lang] = T.createWorker(lang, 1, { langPath: LANG(lang), gzip: true });
  return workers[lang];
}
export async function stopReader() { for (const k of Object.keys(workers)) { try { (await workers[k]).terminate(); } catch {} delete workers[k]; } }

async function loadPdf(blob, password) {
  if (!pdfjs) { pdfjs = await import(/* @vite-ignore */ PDFJS); pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER; }
  return pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), password }).promise;
}
async function pageCanvas(doc, n, scale = 2) {
  const page = await doc.getPage(n); const vp = page.getViewport({ scale });
  const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: g, viewport: vp }).promise; return c;
}
async function imageCanvas(blob, max = 2200) {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('Cannot open image')); i.src = url; });
    const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height); return c;
  } finally { URL.revokeObjectURL(url); }
}
async function ocr(canvas, onStatus) {
  onStatus?.('Reading text…');
  const w = await worker('eng');
  let { data } = await w.recognize(canvas);
  let text = data.text || '';
  // Mostly non-Latin (e.g. Malayalam ration card / land tax receipt)? read again in Malayalam.
  if ((text.match(/[a-z]{3,}/gi) || []).length < 12) {
    onStatus?.('Reading Malayalam…');
    const m = await worker('mal'); const r = await m.recognize(canvas); text += '\n' + (r.data.text || '');
  }
  return text;
}

/** Get the text of a document. Returns { text, method } */
export async function readText(blob, name, { password, onStatus } = {}) {
  const isPdf = /pdf/.test(blob.type) || /\.pdf$/i.test(name);
  if (isPdf) {
    onStatus?.('Opening PDF…');
    const doc = await loadPdf(blob, password);
    let text = '';
    for (let p = 1; p <= Math.min(doc.numPages, 3); p++) { const tc = await (await doc.getPage(p)).getTextContent(); text += tc.items.map((i) => i.str).join(' ') + '\n'; }
    if (text.replace(/\s/g, '').length > 40) return { text, method: 'pdf-text' };
    return { text: await ocr(await pageCanvas(doc, 1, 2.2), onStatus), method: 'ocr' }; // scanned PDF
  }
  if (/^image\//.test(blob.type) || /\.(jpe?g|png|webp|gif|heic)$/i.test(name)) return { text: await ocr(await imageCanvas(blob), onStatus), method: 'ocr' };
  return { text: '', method: 'none' };
}

// ---------------------------------------------------------------- understanding the text
const MONTHS = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };
const pad = (n) => String(n).padStart(2, '0');
function toISO(y, m, d) { y = +y; if (y < 100) y += y > 50 ? 1900 : 2000; if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1900 || y > 2100) return ''; return `${y}-${pad(m)}-${pad(d)}`; }
function parseDate(s) {
  s = s.trim().toUpperCase();
  let m = s.match(/(\d{1,2})[\/\-. ](\d{1,2})[\/\-. ](\d{2,4})/); if (m) return toISO(m[3], +m[2], +m[1]);           // DD/MM/YYYY
  m = s.match(/(\d{4})[\/\-. ](\d{1,2})[\/\-. ](\d{1,2})/); if (m) return toISO(m[1], +m[2], +m[3]);                 // YYYY-MM-DD
  m = s.match(/(\d{1,2})[ \-]?([A-Z]{3})[A-Z]*[ \-,]*(\d{4})/); if (m && MONTHS[m[2]]) return toISO(m[3], MONTHS[m[2]], +m[1]); // 20 AUG 2035
  return '';
}
const findDate = (text, labels) => {
  for (const l of labels) {
    const re = new RegExp(l + '[^\\n\\d]{0,25}([0-9]{1,4}[\\/\\-. ][0-9A-Za-z]{1,3}[\\/\\-. ][0-9]{2,4}|[0-9]{1,2} ?[A-Za-z]{3,9},? ?[0-9]{4})', 'i');
    const m = text.match(re); if (m) { const d = parseDate(m[1]); if (d) return d; }
  }
  return '';
};

/** Passport machine-readable zone: P<IND<SURNAME<<GIVEN ... / number, DOB, expiry */
function parseMRZ(text) {
  const lines = text.toUpperCase().replace(/ /g, '').split(/\n/).filter((l) => /<{2,}/.test(l) && l.length >= 30);
  const l1 = lines.find((l) => /^P[<A-Z][A-Z]{3}/.test(l)); const l2 = lines.find((l) => /^[A-Z0-9<]{9}\d[A-Z]{3}\d{6}/.test(l));
  if (!l2) return null;
  const m = l2.match(/^([A-Z0-9<]{9})\d([A-Z]{3})(\d{2})(\d{2})(\d{2})\d([MF<])(\d{2})(\d{2})(\d{2})/);
  if (!m) return null;
  const dob = toISO(+m[3] > 30 ? '19' + m[3] : '20' + m[3], +m[4], +m[5]);
  const exp = toISO('20' + m[7], +m[8], +m[9]);
  const names = l1 ? l1.slice(5).split('<<').map((x) => x.replace(/<+/g, ' ').trim()).filter(Boolean) : [];
  return { number: m[1].replace(/</g, ''), nationality: m[2], dob, expiry: exp, surname: names[0] || '', given: names[1] || '' };
}

const RULES = [
  // [type, country, test(text)]  – order matters
  ['passport', 'IN', (t) => /REPUBLIC OF INDIA|भारत गणराज्य/.test(t) && /PASSPORT|पासपोर्ट/.test(t) || /P<IND/.test(t)],
  ['passport', '', (t) => /^P<[A-Z]{3}/m.test(t) || /\bPASSPORT\s*(NO|NUMBER)/.test(t)],
  ['emirates_id', 'AE', (t) => /UNITED ARAB EMIRATES|الإمارات/.test(t) && /(RESIDENT )?IDENTITY CARD|بطاقة هوية|ID NUMBER|784-?\d{4}/.test(t) || /784-\d{4}-\d{7}-\d/.test(t)],
  ['visa', 'AE', (t) => /(ENTRY PERMIT|RESIDENCE VISA|RESIDENCE PERMIT|ICP|GENERAL DIRECTORATE OF RESIDENCY|GDRFA|E-?VISA|VISIT VISA|اقامة|إقامة)/.test(t) && /(UAE|UNITED ARAB EMIRATES|DUBAI|ABU DHABI)/.test(t)],
  ['visa', 'AZ', (t) => /ASAN VI[ZS]A|AZERBAIJAN/.test(t) && /VISA|VIZA/.test(t)],
  ['visa', 'SA', (t) => /KINGDOM OF SAUDI ARABIA|NUSUK|HAJJ/.test(t) && /VISA/.test(t)],
  ['aadhaar', 'IN', (t) => /UNIQUE IDENTIFICATION AUTHORITY|AADHAAR|आधार|ആധാർ|\b\d{4} \d{4} \d{4}\b.*(MALE|FEMALE|DOB)/s.test(t)],
  ['pan', 'IN', (t) => /INCOME TAX DEPARTMENT|PERMANENT ACCOUNT NUMBER|आयकर विभाग/.test(t) || /\b[A-Z]{5}\d{4}[A-Z]\b/.test(t) && /PAN/.test(t)],
  ['voter_id', 'IN', (t) => /ELECTION COMMISSION OF INDIA|ELECTOR|EPIC|ഇലക്ഷൻ|തിരഞ്ഞെടുപ്പ്|मतदाता/.test(t)],
  ['ration_card', 'IN', (t) => /RATION CARD|റേഷൻ|CIVIL SUPPLIES|RCMS/.test(t)],
  ['driving_license', 'IN', (t) => /DRIVING LICEN[CS]E/.test(t) && /(UNION OF INDIA|KERALA|INDIA|MOTOR VEHICLES DEPARTMENT|TRANSPORT DEPARTMENT|KL\d{2})/.test(t)],
  ['driving_license', 'AE', (t) => /DRIVING LICEN[CS]E|رخصة قيادة/.test(t) && /(UAE|UNITED ARAB EMIRATES|DUBAI|RTA|ROADS AND TRANSPORT|ABU DHABI|SHARJAH)/.test(t)],
  ['vehicle_registration', 'AE', (t) => /(VEHICLE LICEN[CS]E|VEHICLE REGISTRATION|ملكية|MULKIYA|TRAFFIC CODE|PLATE NO)/.test(t) && /(UAE|DUBAI|RTA|POLICE|ABU DHABI|SHARJAH|المرور)/.test(t)],
  ['vehicle_registration', 'IN', (t) => /(CERTIFICATE OF REGISTRATION|REGISTRATION CERTIFICATE|FORM 23|VAHAN|REGISTERING AUTHORITY|RC SMART)/.test(t)],
  ['vehicle_insurance', '', (t) => /(MOTOR|VEHICLE|PRIVATE CAR|TWO WHEELER|COMPREHENSIVE|THIRD PARTY)/.test(t) && /(POLICY|INSURANCE|CERTIFICATE OF INSURANCE)/.test(t) && /(CHASSIS|ENGINE NO|REGISTRATION NO|PLATE|MAKE|MODEL)/.test(t)],
  ['health_insurance', '', (t) => /(HEALTH|MEDICAL|MEDICLAIM|HOSPITAL)/.test(t) && /(POLICY|INSURANCE|MEMBER ID|CARD NO)/.test(t)],
  ['travel_insurance', '', (t) => /TRAVEL/.test(t) && /INSURANCE/.test(t)],
  ['birth_certificate', '', (t) => /BIRTH/.test(t) && /CERTIFICATE|REGISTRATION/.test(t) || /ജനന/.test(t)],
  ['marriage_certificate', '', (t) => /MARRIAGE/.test(t) && /CERTIFICATE|REGISTRATION/.test(t) || /വിവാഹ/.test(t)],
  ['tenancy', 'AE', (t) => /(EJARI|TENANCY CONTRACT|LEASE AGREEMENT|RENT(AL)? AGREEMENT|LANDLORD)/.test(t)],
  ['utility', 'AE', (t) => /(DEWA|DUBAI ELECTRICITY|ETISALAT|\bDU\b|EMPOWER|ELECTRICITY & WATER)/.test(t) && /(BILL|INVOICE|ACCOUNT)/.test(t)],
  ['property_tax', 'IN', (t) => /(BUILDING TAX|PROPERTY TAX|LAND TAX|BASIC TAX|K-?SMART|SANCHAYA|ഭൂനികുതി|കെട്ടിട നികുതി|വസ്തു നികുതി)/.test(t)],
  ['property_deed', 'IN', (t) => /(SALE DEED|ആധാരം|ENCUMBRANCE|OWNERSHIP CERTIFICATE|POSSESSION CERTIFICATE|THANDAPER|SUB REGISTRAR)/.test(t)],
  ['salary_certificate', 'AE', (t) => /SALARY CERTIFICATE|TO WHOM IT MAY CONCERN.*(SALARY|EMPLOY)/s.test(t)],
  ['work', 'AE', (t) => /(EMPLOYMENT CONTRACT|LABOUR CONTRACT|MOHRE|WORK PERMIT|OFFER LETTER|MINISTRY OF HUMAN RESOURCES)/.test(t)],
  ['education', '', (t) => /(SECONDARY SCHOOL LEAVING|SSLC|CBSE|MARK ?LIST|DEGREE|UNIVERSITY|BACHELOR|DIPLOMA|CERTIFICATE OF COMPLETION|PUBLIC SERVICE COMMISSION)/.test(t)],
  ['school', '', (t) => /(SCHOOL|KINDERGARTEN|ACADEMY)/.test(t) && /(REPORT|ADMISSION|FEE|STUDENT|GRADE)/.test(t)],
  ['medical', '', (t) => /(VACCIN|LABORATORY|LAB REPORT|DIAGNOS|PRESCRIPTION|HOSPITAL|CLINIC|ALHOSN|PCR)/.test(t)],
  ['ticket', '', (t) => /(E-?TICKET|ITINERARY|BOOKING REFERENCE|PNR|BOARDING PASS|FLIGHT)/.test(t)],
  ['bank_statement', '', (t) => /(STATEMENT OF ACCOUNT|ACCOUNT STATEMENT|OPENING BALANCE|CLOSING BALANCE)/.test(t)],
  ['loan', '', (t) => /(LOAN AGREEMENT|SANCTION LETTER|EMI|REPAYMENT SCHEDULE)/.test(t)],
  ['gold', '', (t) => /(GOLD|22K|24K|KARAT|JEWELL?ERY|MALABAR GOLD|JOYALUKKAS)/.test(t) && /(INVOICE|BILL|RECEIPT)/.test(t)],
  ['receipt', '', (t) => /(TAX INVOICE|RECEIPT|INVOICE NO|AMOUNT PAID)/.test(t)],
  ['application', '', (t) => /(APPLICATION FORM|ACKNOWLEDG(E)?MENT|APPOINTMENT)/.test(t)],
];

/**
 * Understand a document from its text.
 * people: [{id,name,aliases}] → returns { type, country, personId, number, issueDate, expiryDate, dob, confidence, words }
 */
export function understand(rawText, people = []) {
  const text = (rawText || '').replace(/\r/g, '');
  const T = text.toUpperCase();
  const out = { type: null, country: '', personId: null, number: '', issueDate: '', expiryDate: '', dob: '', confidence: 0 };
  if (T.replace(/\s/g, '').length < 15) return out;
  for (const [type, country, test] of RULES) { try { if (test(T)) { out.type = type; out.country = country; out.confidence = 0.8; break; } } catch {} }
  if (out.type && !out.country) {
    const inS = (T.match(/\bINDIA\b|KERALA|IRDAI?|₹|\bRS\.? ?\d|\bINR\b|\bKL[- ]?\d{2}\b|PANCHAYAT|MUNICIPAL/g) || []).length;
    const aeS = (T.match(/\bUAE\b|UNITED ARAB EMIRATES|DUBAI|ABU DHABI|SHARJAH|\bAED\b|DHS\.?/g) || []).length;
    out.country = inS > aeS ? 'IN' : aeS > inS ? 'AE' : '';
  }
  // Passport MRZ gives the exact facts
  const mrz = parseMRZ(T);
  if (mrz) { out.type = 'passport'; out.country = mrz.nationality === 'IND' ? 'IN' : mrz.nationality === 'ARE' ? 'AE' : out.country; out.number = mrz.number; out.expiryDate = mrz.expiry; out.dob = mrz.dob; out.confidence = 0.95; out.mrzName = `${mrz.given} ${mrz.surname}`.trim(); }
  // numbers
  if (!out.number) {
    const n = out.type === 'emirates_id' ? T.match(/784-?\d{4}-?\d{7}-?\d/) : out.type === 'passport' ? T.match(/\b[A-Z]\d{7}\b/) : out.type === 'pan' ? T.match(/\b[A-Z]{5}\d{4}[A-Z]\b/)
      : out.type === 'voter_id' ? T.match(/\b[A-Z]{3}\d{7}\b/) : out.type === 'aadhaar' ? T.match(/\b\d{4} \d{4} (\d{4})\b/) : out.type === 'driving_license' ? T.match(/\bKL[- ]?\d{2}[- ]?\d{4}[- ]?\d{7}\b|LICEN[CS]E NO\.?\s*[:\-]?\s*([A-Z0-9\-]{5,})/) : null;
    if (n) out.number = out.type === 'aadhaar' ? 'XXXX XXXX ' + n[1] : (n[1] || n[0]).replace(/\s+/g, '');
  }
  // dates
  out.expiryDate ||= findDate(T, ['DATE OF EXPIRY', 'EXPIRY DATE', 'EXPIRY', 'VALID UNTIL', 'VALID UPTO', 'VALID TILL', 'VALIDITY', 'EXPIRES ON', 'POLICY END DATE', 'PERIOD OF INSURANCE.{0,40}TO', 'TO DATE', 'END DATE', 'NON-TRANSPORT.{0,20}TO']);
  out.issueDate = findDate(T, ['PERIOD OF INSURANCE FROM', 'FROM DATE', 'DATE OF ISSUE', 'ISSUE DATE', 'ISSUED ON', 'DATE OF REGISTRATION', 'REGISTRATION DATE', 'POLICY START DATE', 'START DATE', 'DATE']);
  out.dob ||= findDate(T, ['DATE OF BIRTH', 'DOB', 'BIRTH DATE', 'D\\.O\\.B']);
  if (out.issueDate && out.issueDate === out.dob) out.issueDate = '';
  // whose document – family names printed inside
  const norm = (s) => (s || '').toUpperCase().replace(/[^A-Zഀ-ൿ ]/g, ' ').replace(/\s+/g, ' ').trim();
  const NT = ' ' + norm(text) + ' ';
  let best = null, bestScore = 0;
  for (const p of people) {
    const cands = [p.name, ...(p.aliases || [])].map((a) => norm(String(a).split(' (')[0])).filter((a) => a.length >= 4);
    let score = 0;
    for (const c of cands) {
      if (NT.includes(' ' + c + ' ')) score = Math.max(score, c.split(' ').length * 3);
      else for (const w of c.split(' ')) if (w.length >= 5 && NT.includes(' ' + w + ' ')) score = Math.max(score, 1.5);
    }
    if (out.mrzName && cands.some((c) => out.mrzName.includes(c.split(' ')[0]))) score += 5;
    // the name printed right after "Name" / "Holder" weighs more than names elsewhere (e.g. father's name)
    const lead = T.match(/(?:\bNAME|HOLDER|INSURED|TENANT|EMPLOYEE|APPLICANT|STUDENT|PATIENT)\s*[:\-]?\s*([A-Z ]{4,40})/);
    if (lead && cands.some((c) => norm(lead[1]).includes(c.split(' ')[0]))) score += 2;
    if (score > bestScore) { bestScore = score; best = p.id; }
  }
  out.personId = best;
  out.words = (T.match(/[A-Z]{4,}/g) || []).length;
  if (!out.type && out.words < 5) out.confidence = 0;
  return out;
}
