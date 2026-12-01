// Vaulty – document classifier.
// Pure functions, no personal data in here: family names/aliases come from the
// private setup stored in your own OneDrive (vault.json → people[]).

export const CATEGORIES = [
  { id: 'identity',  label: 'Identity',            ml: 'തിരിച്ചറിയൽ',   icon: '🪪' },
  { id: 'visa',      label: 'Visa & Residency',    ml: 'വിസ',            icon: '🛂' },
  { id: 'driving',   label: 'Driving Licence',     ml: 'ലൈസൻസ്',         icon: '🚦' },
  { id: 'vehicle',   label: 'Vehicles',            ml: 'വാഹനങ്ങൾ',       icon: '🚗' },
  { id: 'property',  label: 'Property & Home',     ml: 'വീട് / സ്വത്ത്',  icon: '🏡' },
  { id: 'insurance', label: 'Insurance',           ml: 'ഇൻഷുറൻസ്',       icon: '🛡️' },
  { id: 'medical',   label: 'Medical',             ml: 'ആരോഗ്യം',        icon: '🩺' },
  { id: 'education', label: 'Education',           ml: 'വിദ്യാഭ്യാസം',    icon: '🎓' },
  { id: 'work',      label: 'Work & Salary',       ml: 'ജോലി',           icon: '💼' },
  { id: 'family',    label: 'Birth & Marriage',    ml: 'ജനനം / വിവാഹം',  icon: '💍' },
  { id: 'travel',    label: 'Travel & Hajj',       ml: 'യാത്ര',          icon: '✈️' },
  { id: 'finance',   label: 'Bank, Loans & Gold',  ml: 'ബാങ്ക് / സ്വർണം', icon: '💰' },
  { id: 'forms',     label: 'Applications & Forms',ml: 'അപേക്ഷകൾ',       icon: '📝' },
  { id: 'purchases', label: 'Purchases & Bills',   ml: 'ബില്ലുകൾ',        icon: '🧾' },
  { id: 'photos',    label: 'Photos & Signatures', ml: 'ഫോട്ടോ / ഒപ്പ്',  icon: '🖼️' },
  { id: 'other',     label: 'Other',               ml: 'മറ്റുള്ളവ',       icon: '📁' },
];
export const CAT = Object.fromEntries(CATEGORIES.map(c => [c.id, c]));

// Document types → default category + country + human label
export const TYPES = {
  passport:        { cat: 'identity',  country: 'IN', label: 'Passport' },
  emirates_id:     { cat: 'identity',  country: 'AE', label: 'Emirates ID' },
  aadhaar:         { cat: 'identity',  country: 'IN', label: 'Aadhaar' },
  pan:             { cat: 'identity',  country: 'IN', label: 'PAN Card' },
  voter_id:        { cat: 'identity',  country: 'IN', label: 'Voter ID' },
  ration_card:     { cat: 'identity',  country: 'IN', label: 'Ration Card' },
  pravasi_id:      { cat: 'identity',  country: 'IN', label: 'Pravasi / NORKA ID' },
  visa:            { cat: 'visa',      country: 'AE', label: 'Visa / Residence' },
  driving_license: { cat: 'driving',   country: '',   label: 'Driving Licence' },
  birth_certificate:{cat: 'family',    country: '',   label: 'Birth Certificate' },
  marriage_certificate:{cat:'family',  country: 'IN', label: 'Marriage Certificate' },
  vehicle_registration:{cat:'vehicle', country: '',   label: 'Registration (RC / Mulkiya)' },
  vehicle_insurance:{cat: 'vehicle',   country: '',   label: 'Vehicle Insurance' },
  vehicle_loan:    { cat: 'vehicle',   country: '',   label: 'Vehicle Loan' },
  vehicle_doc:     { cat: 'vehicle',   country: '',   label: 'Vehicle Document' },
  vehicle_photo:   { cat: 'vehicle',   country: '',   label: 'Vehicle Photo' },
  health_insurance:{ cat: 'insurance', country: '',   label: 'Health Insurance' },
  travel_insurance:{ cat: 'insurance', country: '',   label: 'Travel Insurance' },
  insurance:       { cat: 'insurance', country: '',   label: 'Insurance' },
  medical:         { cat: 'medical',   country: '',   label: 'Medical / Vaccination' },
  education:       { cat: 'education', country: '',   label: 'Education Certificate' },
  school:          { cat: 'education', country: 'AE', label: 'School Document' },
  work:            { cat: 'work',      country: 'AE', label: 'Work Document' },
  salary_certificate:{cat:'work',      country: 'AE', label: 'Salary Certificate' },
  cv:              { cat: 'work',      country: '',   label: 'CV' },
  tenancy:         { cat: 'property',  country: 'AE', label: 'Tenancy / Ejari' },
  utility:         { cat: 'property',  country: 'AE', label: 'Utility Bill' },
  property_deed:   { cat: 'property',  country: 'IN', label: 'Property Deed' },
  property_tax:    { cat: 'property',  country: 'IN', label: 'Property / Land Tax' },
  property_doc:    { cat: 'property',  country: '',   label: 'Property Document' },
  ticket:          { cat: 'travel',    country: '',   label: 'Ticket / Itinerary' },
  hajj:            { cat: 'travel',    country: 'SA', label: 'Hajj Document' },
  travel:          { cat: 'travel',    country: '',   label: 'Travel Document' },
  bank_statement:  { cat: 'finance',   country: '',   label: 'Bank Statement' },
  loan:            { cat: 'finance',   country: '',   label: 'Loan' },
  gold:            { cat: 'finance',   country: '',   label: 'Gold Bill' },
  receipt:         { cat: 'purchases', country: '',   label: 'Receipt / Invoice' },
  purchase:        { cat: 'purchases', country: '',   label: 'Purchase / Warranty' },
  application:     { cat: 'forms',     country: '',   label: 'Application / Form' },
  photo:           { cat: 'photos',    country: '',   label: 'Passport-size Photo' },
  signature:       { cat: 'photos',    country: '',   label: 'Signature' },
  note:            { cat: 'other',     country: '',   label: 'Note' },
  other:           { cat: 'other',     country: '',   label: 'Document' },
};

const DOC_EXT = /\.(pdf|jpe?g|png|heic|heif|webp|gif|tiff?|docx?|xlsx?|rtf|txt|pages|htm|html)$/i;
const MEDIA_EXT = /\.(mp4|mov|m4a|mp3|wav|aac)$/i;
const DESIGN_EXT = /\.(psd|ai|dwg|indd|sketch)$/i;
const JUNK = /(^|\/)\.ds_store$|\.bin$|\.vcf$|\.json$|\.zip$/i;
export const IMAGE_EXT = /\.(jpe?g|png|heic|heif|webp|gif)$/i;

// Ordered rules: first match wins. Tested against folder path + file name (lower-case).
const RULES = [
  // forms & applications first – they mention the document they apply for
  [/form ?6a?\b|form6|enumer?a?ration|sir_ack|\bsir\b|eroll|e roll|final roll|voter list|state election|blo number|election commission/, 'voter_id', { form: /form|enumer|sir_ack|ack/ }],
  [/appointment|application|apply|foam|request|proposal|submitted form|duplicate request|transfer_member|addition|complaint|enquiry|acknowledg/, 'application'],
  [/hajj|haj_app|ministry of|nusuk/, 'hajj'],
  [/norka|pravasi|velfire|velfare/, 'pravasi_id'],
  [/aadh?aa?ram|adharam|encumbrance|ownership|posession|possession|thandaper|one and same|non ju/, 'property_deed'],
  [/(^|[^a-z])b\d{7} ?\d+/, 'birth_certificate'],
  [/(^|[^a-z])(pp|passport) ?(front|back)|passport(?! photo)|paport|ppc\/|passport copy/, 'passport'],
  [/emirates id|(^|[^a-z])eid([^a-z]|$)|eid_/, 'emirates_id'],
  [/e?visa|eresidence|residen[cs]e|reciden[cs]e|asan_?viza|asan_visa/, 'visa'],
  [/aadh?a?a?r(?!a?a?m)|adhaar(?!am)|eaadhaar/, 'aadhaar'],
  [/pan ?card|pancard/, 'pan'],
  [/voter|e-?epic|epic_/, 'voter_id'],
  [/ration|rashon|rcms_/, 'ration_card'],
  [/teacher license|tazeez|experience certificate/, 'work'],
  [/driving|licen[cs]e|_dr_|(^|[^a-z])dl([^a-z]|$)|dlself/, 'driving_license'],
  [/birth ?certificate|birthcertificate|(^|[^a-z])dbc([^a-z]|$)/, 'birth_certificate'],
  [/marriage/, 'marriage_certificate'],
  [/sslc|cbse|central board|faculty of engineering|mark list|psc/, 'education'],
  [/school|kindergarten|report card|uniform/, 'school'],
  [/salary/, 'salary_certificate'],
  [/(^|[^a-z])cv([^a-z]|$)|cover letter|resume|showreel/, 'cv'],
  [/ejari|ejaari|tenancy|tc_\d|rent|cheque|leasing|makani/, 'tenancy'],
  [/labour|contract(?!.*ejari)|trade lis|job insurance/, 'work'],
  [/vaccin|medical|al noor|alhosn|lab|covid|uhid/, 'medical'],
  [/travel ?insur|travelcard|policy_certificate|ins\.pdf/, 'travel_insurance'],
  [/health|star health|e ?care|policyecard|exclusions|claim|80_d|80 d|senior citizen|network list|nlgi|tob/, 'health_insurance'],
  [/ticket|itinerary|flight|booking|flydubai|air arabia|hotel|cleartrip|lastminute|inboundtrip|trip/, 'ticket'],
  [/dewa|etisalat|elife|airtel|internet|(^|[^a-z])du([^a-z]|$)/, 'utility'],
  [/aadh?aa?ram|adharam|encumbrance|ownership|posession|possession|thandaper|one and same|non ju/, 'property_deed'],
  [/land tax|building tax|property tax|ravenue|revenue|ksmart|edistrict/, 'property_tax'],
  [/statement|transactions_|bank/, 'bank_statement'],
  [/loan/, 'loan'],
  [/gold|malabar|bangle|bracelet|ring/, 'gold'],
  [/invoice|receipt|reciept|payment|order number|\d{3}-\d{7}-\d{7}/, 'receipt'],
  [/signature|(^|[^a-z])sign(\.|_|$)/, 'signature'],
  [/(^|[^a-z])pp([^a-z]|$)|pp_|passport photo|photo lr|(^|[^a-z])photo( \d)?\.(jpe?g|png)$/, 'photo'],
  [/insur|policy/, 'insurance'],
  [/\.rtf$|\.txt$/, 'note'],
];

// Folder-level hints (applied when the file rule is weak)
const FOLDER_HINTS = [
  [/\/(car|bike)\//, 'vehicle'],
  [/(^|\/)house\/|propert|apartment|villa|land tax|building tax/, 'property'],
  [/travel doc|travel_|travel _/, 'travel'],
  [/hajj/, 'travel'],
  [/health insurance|insurence/, 'insurance'],
  [/insur/, 'insurance'],
  [/medical/, 'medical'],
  [/school/, 'education'],
  [/products\/(iphone|watch)|products\/[\d-]+/, 'purchases'],
  [/gold/, 'finance'],
  [/e-statement|bank statement/, 'finance'],
  [/(^|\/)cv\/|showreel|trade licen/, 'work'],
];

const OLD_RE = /(^|\/)(old|old documents|old files|presale documents)(\/|$)/i;

export function normalize(s) {
  return (s || '').toLowerCase().replace(/[_\-]+/g, ' ').replace(/\s+/g, ' ');
}

function prettyTitle(name) {
  let t = name.replace(/\.[a-z0-9]+$/i, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (t === t.toUpperCase()) t = t.toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
  return t;
}

function yearOf(path, modified) {
  const m = path.match(/(?:^|[^\d])(20[1-3]\d)(?:[^\d]|$)/g);
  if (m) {
    const ys = m.map(x => +x.replace(/\D/g, '')).filter(y => y >= 2010 && y <= 2035);
    if (ys.length) return Math.max(...ys);
  }
  return modified ? +modified.slice(0, 4) : null;
}

/** Find person by aliases. people: [{id,name,aliases:[...]}]. Checks file name first, then folders deepest-first. */
export function detectPerson(path, people) {
  const parts = path.split('/');
  const fileName = normalize(parts[parts.length - 1]);
  const folders = parts.slice(0, -1).map(normalize).reverse();
  const all = [];
  for (const p of people || []) for (const a of [p.name, ...(p.aliases || [])]) {
    if (a && a.trim().length >= 3) all.push([normalize(a), p.id]);
  }
  all.sort((a, b) => b[0].length - a[0].length);
  const hit = (txt) => {
    for (const [a, id] of all) {
      const re = new RegExp('(^|[^a-z])' + a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^a-z]|$)');
      if (re.test(txt)) return id;
    }
    return null;
  };
  return hit(fileName) || folders.reduce((acc, f) => acc || hit(f), null);
}

/** Vehicle name from a path like PRODUCTS/CAR/My Car/... */
export function detectVehicle(path) {
  const m = path.match(/\/(CAR|BIKE)\/([^/]+)\//i);
  if (!m) return null;
  const name = m[2];
  if (/accoss|accesso/i.test(name)) return null;
  return { kind: m[1].toLowerCase() === 'car' ? 'car' : 'bike', name: prettyTitle(name.replace(/ \d{4}$/, '')) };
}

/**
 * Classify one file.
 * f = { path: 'Folder/Sub/file.pdf', size, modified:'YYYY-MM-DD' }
 * returns { skip, skipReason, type, category, country, personId, vehicle, title, year, old }
 */
/** extra = private rules from your setup file: { folderHints:[[pattern,category]], typeHints:[[pattern,type]], countryHints:[[pattern,'IN'|'AE']] } */
export function classify(f, people = [], extra = {}) {
  const path = f.path;
  const name = path.split('/').pop();
  const low = '/' + path.toLowerCase();
  const nlow = normalize(name);
  const r = { title: prettyTitle(name), year: yearOf(path, f.modified), old: OLD_RE.test(path) };

  if (JUNK.test(name)) return { ...r, skip: true, skipReason: 'system file' };
  if (MEDIA_EXT.test(name)) return { ...r, skip: true, skipReason: 'audio/video', media: true };
  if (DESIGN_EXT.test(name)) return { ...r, skip: true, skipReason: 'design source file', media: true };
  if (!DOC_EXT.test(name)) return { ...r, skip: true, skipReason: 'unknown file type' };
  if (/\.xlsx?$/i.test(name) && !/insur|tob|network/i.test(low)) { r.spreadsheet = true; }

  let type = null;
  const target = low.split('/').slice(-2).join('/') + ' ' + nlow; // parent folder + file name
  for (const [re, t] of RULES) {
    if (re.test(nlow)) { type = t; break; }
  }
  if (!type) for (const [re, t] of RULES) { if (re.test(target)) { type = t; break; } }

  // folder hints
  for (const [p, t] of extra.typeHints || []) { if (new RegExp(p, 'i').test(low)) { type = t; break; } }
  let folderCat = null;
  for (const [p, c] of extra.folderHints || []) { if (new RegExp(p, 'i').test(low)) { folderCat = c; break; } }
  if (!folderCat) for (const [re, c] of FOLDER_HINTS) { if (re.test(low)) { folderCat = c; break; } }

  const vehicle = detectVehicle(path);
  if (vehicle && /seller|presale/.test(low)) type = 'vehicle_doc';
  if (vehicle && type !== 'vehicle_doc') {
    if (/mulkiya|rc ?book|registration card|rcc\.|vahan|form20|arabic_reg|بيانات|smartcard|ownerdisclaimer|fancy/.test(low.split('/').pop() + ' ' + nlow)) type = 'vehicle_registration';
    else if (/insur|policy|polic|rsa|claimkavach|vas\.pdf|gold cover|tw_|og-23|caringly|bajaj allianz|new india/.test(nlow)) type = 'vehicle_insurance';
    else if (/loan|yesbank|dib/.test(low)) type = type === 'emirates_id' || type === 'passport' || type === 'driving_license' || type === 'salary_certificate' ? type : 'vehicle_loan';
    else if (IMAGE_EXT.test(name) && /photo|img_|main|\/\d\.jpg|image/i.test(name + low)) type = 'vehicle_photo';
    else if (!type || ['receipt', 'other', 'note', 'insurance', 'application', 'ticket', 'medical', 'property_deed', 'property_tax', 'work'].includes(type)) type = 'vehicle_doc';
  }

  if (!type && /health insurance|insurence/.test(low)) type = 'health_insurance';
  if (!type && /uhid|^\d{16}\.pdf$/.test(nlow)) type = 'medical';
  if (!type) type = 'other';
  let category = TYPES[type]?.cat || 'other';
  if (folderCat === 'property' && ['aadhaar', 'ration_card', 'work', 'receipt', 'utility', 'note', 'other', 'application', 'insurance'].includes(type) && /aadh?aa?ram|ration|tax|tile|plan|photo|img|\d{6,}|[0-9a-f]{8}-/i.test(nlow + ' ' + low)) category = 'property';
  else if ((type === 'other' || type === 'note' || type === 'receipt' || type === 'application' || type === 'insurance') && folderCat) {
    if (!(type === 'application' && folderCat === 'travel')) category = folderCat;
  }
  if (type === 'hajj') category = 'travel';
  if (vehicle && !['passport', 'emirates_id', 'driving_license', 'salary_certificate', 'aadhaar', 'pan', 'bank_statement'].includes(type)) category = 'vehicle';

  // Country heuristics
  let country = TYPES[type]?.country || '';
  if (type === 'driving_license') country = /india|dl\b|dl |\/dl|dlself|dl duplicate/i.test(low) ? 'IN' : (/_dr_/.test(low) ? 'AE' : '');
  if (type === 'visa') country = /asan|azer/i.test(low) ? 'AZ' : /ksa|saudi/i.test(low) ? 'SA' : 'AE';
  if (vehicle) country = /kl\d|vahan|india|rc ?book|parivahan|kerala|form20/i.test(low) ? 'IN' : 'AE';
  for (const [p, c] of extra.countryHints || []) if (new RegExp(p, 'i').test(low)) country = c;
  if (category === 'property' && !(extra.countryHints || []).some(([p]) => new RegExp(p, 'i').test(low))) country = /ejari|ejaari|dewa|makani|dubai|uae|tenancy/i.test(low) ? 'AE' : 'IN';
  if (category === 'education' && /sslc|cbse|psc|kerala/i.test(low)) country = 'IN';

  // Spreadsheets & notes that are just personal workings
  if (r.spreadsheet && category === 'other') category = folderCat || 'other';

  let personId = detectPerson(path, people);
  // Household-level documents with no name default to the vault owner
  const owner = (people || []).find(p => p.relation === 'self');
  if (!personId && owner && (type === 'marriage_certificate' || (vehicle && ['emirates_id', 'passport', 'driving_license', 'salary_certificate'].includes(type)))) personId = owner.id;
  r.title = smartTitle(r.title, { type, vehicle, personId, year: r.year }, people);
  return { ...r, type, category, country, personId, vehicle, skip: false };
}

/** Exact-duplicate detection by size + extension. Returns Set of paths to treat as duplicates. */
export function findDuplicates(files) {
  const groups = new Map();
  for (const f of files) {
    if (!f.size) continue;
    const ext = (f.path.match(/\.([a-z0-9]+)$/i) || [, ''])[1].toLowerCase().replace('jpeg', 'jpg');
    const k = f.size + '|' + ext;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(f);
  }
  const dups = new Set();
  const score = (p) => (/voter documents|visa docs|travel_080321|loan application|co applicant|\/loan\//i.test(p) ? 2 : 0) + (/(^|\/)old(\/|$)/i.test(p) ? 1 : 0) + (/ 1\.| \(1\)|copy/i.test(p) ? 1 : 0);
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    g.sort((a, b) => score(a.path) - score(b.path) || (b.modified || '').localeCompare(a.modified || ''));
    g.slice(1).forEach(f => dups.add(f.path));
  }
  return dups;
}

/**
 * Mark which identity-type docs are the latest version per person+type+country.
 * docs: vault docs. Mutates doc.superseded = true for older ones (unless user set status manually).
 */
export function markLatest(docs) {
  const KEY_TYPES = new Set(['passport', 'emirates_id', 'visa', 'driving_license', 'aadhaar', 'pan', 'voter_id', 'ration_card', 'health_insurance']);
  const groups = new Map();
  for (const d of docs) {
    if (!KEY_TYPES.has(d.type) || !d.personId) continue;
    const k = d.personId + '|' + d.type + '|' + (d.country || '');
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(d);
  }
  for (const g of groups.values()) {
    const rank = (d) => (d.expiryDate || '') + '|' + (d.old ? '0' : '1') + '|' + String(d.year || 0) + '|' + (d.modified || '');
    g.sort((a, b) => rank(b).localeCompare(rank(a)));
    const top = rank(g[0]).split('|').slice(0, 3).join('|');
    g.forEach((d) => { d.superseded = rank(d).split('|').slice(0, 3).join('|') !== top; });
  }
  return docs;
}

export function statusOf(d, today = new Date()) {
  if (d.status === 'old' || d.status === 'current') {
    if (d.status === 'old') return 'old';
  } else if (d.old || d.superseded) return 'old';
  if (d.expiryDate) {
    const exp = new Date(d.expiryDate + 'T00:00:00');
    const days = Math.round((exp - today) / 864e5);
    if (days < 0) return 'expired';
    if (days <= 90) return 'expiring';
  }
  return 'current';
}

export function daysLeft(d, today = new Date()) {
  if (!d.expiryDate) return null;
  return Math.round((new Date(d.expiryDate + 'T00:00:00') - today) / 864e5);
}

// Malayalam / Manglish / English synonyms for local (no-AI) search
export const SYNONYMS = {
  passport: ['passport', 'പാസ്പോർട്ട്', 'pasport', 'pp copy'],
  emirates_id: ['emirates id', 'eid', 'എമിറേറ്റ്സ് ഐഡി', 'id card', 'ഐഡി'],
  aadhaar: ['aadhaar', 'aadhar', 'adhar', 'ആധാർ'],
  pan: ['pan', 'പാൻ'],
  voter_id: ['voter', 'election', 'വോട്ടർ', 'തിരഞ്ഞെടുപ്പ്'],
  ration_card: ['ration', 'റേഷൻ'],
  visa: ['visa', 'വിസ', 'residence', 'residency'],
  driving_license: ['license', 'licence', 'driving', 'ലൈസൻസ്', 'dl'],
  birth_certificate: ['birth', 'ജനന'],
  marriage_certificate: ['marriage', 'വിവാഹ', 'kalyanam', 'കല്യാണ'],
  vehicle: ['car', 'bike', 'vehicle', 'വണ്ടി', 'കാർ', 'ബൈക്ക്', 'mulkiya', 'rc', 'വാഹന'],
  property: ['house', 'home', 'veedu', 'വീട്', 'shop', 'കട', 'land', 'ഭൂമി', 'rent', 'വാടക', 'ejari', 'tax', 'നികുതി'],
  insurance: ['insurance', 'ഇൻഷുറൻസ്', 'policy'],
  medical: ['medical', 'vaccine', 'vaccination', 'hospital', 'ആശുപത്രി', 'വാക്സിൻ'],
  education: ['sslc', 'certificate', 'school', 'degree', 'സർട്ടിഫിക്കറ്റ്', 'സ്കൂൾ'],
  work: ['salary', 'labour', 'contract', 'cv', 'ശമ്പള', 'ജോലി'],
  travel: ['ticket', 'flight', 'travel', 'hajj', 'ഹജ്ജ്', 'ടിക്കറ്റ്', 'യാത്ര'],
  finance: ['bank', 'statement', 'loan', 'gold', 'സ്വർണ', 'ബാങ്ക്', 'ലോൺ'],
  photo: ['photo', 'ഫോട്ടോ', 'passport size'],
  signature: ['signature', 'ഒപ്പ്', 'sign'],
};
export const RELATION_WORDS = {
  self: ['me', 'my', 'mine', 'എന്റെ', 'ente', 'njan', 'ഞാൻ'],
  wife: ['wife', 'ഭാര്യ', 'bharya', 'mrs'],
  daughter: ['daughter', 'മകൾ', 'makal', 'mol', 'മോൾ'],
  son: ['son', 'മകൻ', 'makan', 'mon', 'മോൻ'],
  father: ['father', 'dad', 'uppa', 'ഉപ്പ', 'വാപ്പ', 'appa', 'അച്ഛൻ'],
  mother: ['mother', 'mom', 'umma', 'ഉമ്മ', 'amma', 'അമ്മ'],
};

const GENERIC = /^(e?id|e?visa|img|image|photo|scan|download(ed)?( image| policy)?|policy ?copy|policy|report|rcc|no|document|unknown|png image|pdf document|my certificate|receipt|invoice|whatsapp image|screen ?shot|aji)\b/i;
/** Turn file names like "EID_ 1.pdf" or "PolicyCopy.pdf" into "Name – Emirates ID 2024". */
export function smartTitle(raw, { type, vehicle, personId, year }, people = []) {
  const letters = (raw.match(/[a-z]/gi) || []).length;
  const spaced = raw.replace(/([a-z])([A-Z])/g, '$1 $2');
  const generic = GENERIC.test(spaced) || /\d{6,}/.test(raw) || letters < 4 || /^[\w-]{20,}$/.test(raw);
  if (!generic) return raw;
  const label = TYPES[type]?.label || 'Document';
  const p = people.find((x) => x.id === personId);
  const who = vehicle ? (vehicle.name || vehicle) : p ? p.name.split(' ')[0] : '';
  return [who, [label, year].filter(Boolean).join(' ')].filter(Boolean).join(' – ');
}
