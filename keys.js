// Vaulty Keys – passwords, bank & card details.
// Everything is encrypted ON YOUR DEVICE with your master password (AES-256-GCM, key from PBKDF2-SHA256)
// before it is saved to OneDrive (Apps/Vaulty/keys.vault). Nobody – not Microsoft, not GitHub, not the AI – can read it
// without the master password. It is never sent to the AI and never shown in search.

const FILE = 'keys.vault';
const ITER = 600000;
const te = new TextEncoder(), td = new TextDecoder();
const b64 = (u8) => btoa(String.fromCharCode(...new Uint8Array(u8)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function deriveKey(pw, salt, iter = ITER) {
  const base = await crypto.subtle.importKey('raw', te.encode(pw), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function encrypt(key, salt, obj, iter) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, te.encode(JSON.stringify(obj)));
  return { v: 1, kdf: { alg: 'PBKDF2-SHA256', iter, salt: b64(salt) }, iv: b64(iv), ct: b64(ct), savedAt: new Date().toISOString() };
}
async function decrypt(key, file) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(file.iv) }, key, unb64(file.ct));
  return JSON.parse(td.decode(pt));
}

// ---------------------------------------------------------------- session (in memory only)
const S = { key: null, salt: null, iter: ITER, data: null, file: undefined, timer: null, hiddenAt: 0 };
export const isUnlocked = () => !!S.key;
export function lock() { S.key = null; S.data = null; clearTimeout(S.timer); }
function touch() { clearTimeout(S.timer); S.timer = setTimeout(() => { lock(); window.dispatchEvent(new Event('keys-locked')); }, 5 * 60 * 1000); }
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') S.hiddenAt = Date.now();
  else if (S.key && S.hiddenAt && Date.now() - S.hiddenAt > 60000) { lock(); window.dispatchEvent(new Event('keys-locked')); }
});

async function loadFile(OD) {
  try {
    const it = await OD.itemByPath(FILE);
    const r = await fetch(it['@microsoft.graph.downloadUrl'], { cache: 'no-store' });
    S.file = await r.json();
  } catch (e) { if (e.status === 404) S.file = null; else throw e; }
  return S.file;
}
async function writeFile(OD) {
  const f = await encrypt(S.key, S.salt, S.data, S.iter);
  await OD.upload(FILE, new Blob([JSON.stringify(f)], { type: 'application/json' }), { conflict: 'replace' });
  S.file = f;
}
export async function hasVault(OD) { if (S.file === undefined) await loadFile(OD); return !!S.file; }
export async function create(OD, pw) {
  S.salt = crypto.getRandomValues(new Uint8Array(16)); S.iter = ITER;
  S.key = await deriveKey(pw, S.salt, S.iter);
  S.data = { entries: [], created: new Date().toISOString() };
  await writeFile(OD); touch();
}
export async function unlock(OD, pw) {
  await loadFile(OD);
  if (!S.file) throw new Error('No keys saved yet');
  const salt = unb64(S.file.kdf.salt), iter = S.file.kdf.iter || ITER;
  const key = await deriveKey(pw, salt, iter);
  try { S.data = await decrypt(key, S.file); } catch { throw new Error('Wrong master password'); }
  S.key = key; S.salt = salt; S.iter = iter; touch();
}
export async function changePassword(OD, pw) {
  S.salt = crypto.getRandomValues(new Uint8Array(16)); S.iter = ITER;
  S.key = await deriveKey(pw, S.salt, S.iter); await writeFile(OD);
}
export const entries = () => (S.data?.entries || []);
export async function saveEntries(OD, list) { S.data.entries = list; touch(); await writeFile(OD); }

// ---------------------------------------------------------------- reading your existing notes (.docx / .txt / .rtf) on the device
async function docxLines(file) {
  const { unzipSync } = await import('https://cdn.jsdelivr.net/npm/fflate@0.8.2/esm/browser.js');
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()), { filter: (f) => f.name === 'word/document.xml' });
  const xml = new DOMParser().parseFromString(td.decode(files['word/document.xml']), 'application/xml');
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const out = [];
  for (const p of xml.getElementsByTagNameNS(W, 'p')) {
    let t = '';
    for (const n of p.getElementsByTagNameNS(W, '*')) { if (n.localName === 't') t += n.textContent; else if (n.localName === 'tab') t += '  '; else if (n.localName === 'br') t += '\n'; }
    out.push(...t.split('\n'));
  }
  return out;
}
function rtfToText(s) {
  return s.replace(/\\par[d]?/g, '\n').replace(/\{\\\*[^{}]*\}/g, '').replace(/\\'([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\[a-z]+-?\d* ?/gi, '').replace(/[{}]/g, '');
}
export async function fileLines(file) {
  if (/\.docx$/i.test(file.name)) return docxLines(file);
  const t = await file.text();
  return (/\.rtf$/i.test(file.name) || t.startsWith('{\\rtf') ? rtfToText(t) : t).split(/\r?\n/);
}

const SUBHEAD = /^(atm|debit card|credit ?card.*|.*credit ?card \(.*\)|online( banking| login.*| & mobile.*)?|mobile( app| banking)?|rewards|security|new|login details.*|card details|net ?banking|internet banking)\s*\d*\s*:?$/i;
const SECRET = /pas+w|pass|pin\b|^pin|pw\b|\bps\b|cvv|cwv|cvc|sww|security|secret|tin\b|answer|^q\s?\d|\?|phrase|identification number|icon|passcode|otp/i;
const NOT_SECRET = /routing|swift|branch|ifsc|iban|account|customer|cif|limit|statement|received|valid|exp/i;
const isEmail = (s) => /^[\w.+-]+@[\w-]+\.[\w.]+$/.test(s.trim());

function parseField(line) {
  const l = line.trim();
  let m = l.match(/^([A-Za-z][^:;]{0,45}?)\s*[:;]\s*(.+)$/);              // Label : value
  if (!m) m = l.match(/^(user ?name|username|usename|user id|user|email|password|pasword|pin|passcode)\s+(\S+)$/i); // Username abc
  if (!m) m = l.match(/^(Q\s?\d[^?]{0,60}\?)\s*(.+)$/i);                 // Q1 Fav. city?  dubai
  if (!m) m = l.match(/^([A-Za-z][A-Za-z .()/&-]{1,30}?)\s{2,}(\S.*)$/);  // User id      P1234
  if (!m) m = l.match(/^([A-Za-z][A-Za-z ()/&-]{1,30}?)\.\s+(\S.*)$/);   // Aster ID. 1234
  if (!m) m = l.match(/^([A-Za-z][A-Za-z ()/&-]{1,30}?)\s+([\d+][\d\s+-]{2,})$/); // ATM PIN 1234 · Card Number 4111…
  if (!m) return null;
  const label = m[1].replace(/\s+/g, ' ').trim(), value = m[2].trim();
  if (!value) return null;
  return field(label, value);
}
function field(label, value) {
  const digits = value.replace(/\D/g, '');
  const card = /card|no\b|nom|number|^no$/i.test(label) && /^[\d\s-]{15,23}$/.test(value) && digits.length >= 15 && digits.length <= 19;
  const pinLike = /^\d{4,6}$/.test(value) && !/account|number|no\b|limit|year|date|id\b|cif|code|tin/i.test(label);
  const secret = card || pinLike || (SECRET.test(label) && !NOT_SECRET.test(label));
  return { label: niceLabel(label), value, secret, kind: card ? 'card' : isEmail(value) ? 'email' : undefined };
}
function niceLabel(l) {
  if (/^(vld|valid)/i.test(l)) return 'Valid';
  const map = { 'cwv': 'CVV', 'sww code': 'CVV', 'card nom': 'Card number', 'u/p': 'Login', 'login ps': 'Login password', 'txn ps': 'Transaction password', 'ac/no': 'Account number', 'pasword': 'Password', 'usename': 'Username' };
  const k = l.toLowerCase().trim();
  if (map[k]) return map[k];
  return l.length > 3 && l === l.toUpperCase() ? l[0] + l.slice(1).toLowerCase() : l;
}
function kindOf(e) {
  const all = (e.title + ' ' + e.sections.flatMap((s) => [s.name, ...s.fields.map((f) => f.label)]).join(' ')).toLowerCase();
  if (/bank|iban|account number|ac\/no|swift|cif/.test(all)) return 'bank';
  if (e.sections.some((s) => s.fields.some((f) => f.kind === 'card'))) return 'card';
  return 'login';
}
const id = () => Math.random().toString(36).slice(2, 10);

/** Turn lines of notes into entries: blocks split by ----- lines; first line = title; lines like "ATM" = sub-sections. */
export function parseNotes(lines) {
  const blocks = []; let cur = [];
  for (const raw of lines) {
    const l = raw.replace(/ /g, ' ').trimEnd();
    if (/^\s*[-_=*~.]{5,}\s*$/.test(l)) { if (cur.length) blocks.push(cur); cur = []; continue; }
    if (l.trim()) cur.push(l);
  }
  if (cur.length) blocks.push(cur);
  const out = [];
  for (const b of blocks) {
    let e = null, sec = null, lastLabel = '';
    const start = (title) => { e = { id: id(), title: title.replace(/\s*:\s*$/, '').trim(), sections: [], updated: new Date().toISOString() }; sec = { name: '', fields: [] }; e.sections.push(sec); out.push(e); lastLabel = ''; };
    for (const line of b) {
      const t = line.trim();
      const f = parseField(t);
      if (!e) {
        if (f) { start(f.label.replace(/\s*(password|pw|pin)$/i, '') || f.label); sec.fields.push(f); lastLabel = f.label; continue; }
        start(t); continue;
      }
      if (f) { sec.fields.push(f); lastLabel = f.label; continue; }
      if (isEmail(t)) { sec.fields.push({ label: 'Email', value: t, kind: 'email' }); lastLabel = 'Email'; continue; }
      if (SUBHEAD.test(t)) { sec = { name: t.replace(/\s*\d*\s*:?\s*$/, ''), fields: [] }; e.sections.push(sec); lastLabel = ''; continue; }
      if (/^(email|username|user|login|user id)$/i.test(lastLabel) && !/\s/.test(t)) { sec.fields.push({ label: 'Password', value: t, secret: true }); lastLabel = 'Password'; continue; }
      const hasFields = e.sections.some((s) => s.fields.length);
      if (hasFields && t.length <= 40 && !/\d{4,}/.test(t)) { start(t); continue; }   // a new heading = a new entry
      if (!hasFields && e.title.length <= 2) { e.title = t.replace(/\s*:\s*$/, ''); continue; }
      if (!hasFields && e.sections.length === 1 && t.length <= 40) { sec = { name: t, fields: [] }; e.sections.push(sec); continue; }
      sec.fields.push({ label: 'Note', value: t });
    }
  }
  for (const e of out) {
    e.sections = e.sections.filter((s) => s.fields.length);
    for (const s of e.sections) if (/security|question/i.test(s.name)) s.fields.forEach((f) => (f.secret = true));
    e.kind = kindOf(e);
  }
  return out.filter((e) => e.sections.length);
}
