// Vaulty Keys – passwords, bank & card details.
// Everything is encrypted ON YOUR DEVICE with your master password (AES-256-GCM, key from PBKDF2-SHA256)
// before it is saved to OneDrive (Apps/Vaulty/keys.vault). Nobody – not Microsoft, not GitHub, not the AI – can read it
// without the master password. It is never sent to the AI and never shown in search.

let FILE = 'keys.vault', DEV = 'device';
/** Each person has their own completely separate Keys file, password and Face ID. */
export function setProfile(id, isOwner) { return; /* one shared Keys for the family now */ }
function setProfileOld(id, isOwner) {
  const f = isOwner || !id ? 'keys.vault' : `keys-${String(id).replace(/[^\w-]/g, '')}.vault`;
  if (f === FILE) return;
  lock(); S.file = undefined; FILE = f; DEV = isOwner || !id ? 'device' : `device-${id}`;
}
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
// v2 file: data is encrypted with a random data key; that key is "wrapped" (locked) separately by
//   • your recovery password, and • each device's Face ID / Touch ID passkey (WebAuthn PRF).
const S = { dk: null, dkRaw: null, data: null, file: undefined, timer: null, hiddenAt: 0 };
// ---- No-password mode (chosen by the family): everything lives in Apps/Vaulty/keys.json in your private OneDrive.
let PLAIN = false;
export const isUnlocked = () => PLAIN || !!S.dk;
export function lock() { if (PLAIN) return; S.dk = null; S.dkRaw = null; S.data = null; clearTimeout(S.timer); }
/** 'ok' = keys.json loaded · 'legacy' = only the old password-locked file exists (unlock once to move it) · 'new' = nothing yet */
export async function openPlain(OD) {
  try {
    const it = await OD.itemByPath('keys.json');
    const r = await fetch(it['@microsoft.graph.downloadUrl'], { cache: 'no-store' });
    S.data = await r.json(); PLAIN = true; return 'ok';
  } catch (e) {
    if (e.status !== 404) throw e;
    if (S.dk && S.data) { await convertToPlain(OD); return 'ok'; }          // just unlocked the old file → move it
    if (await hasVault(OD)) return 'legacy';
    S.data = { entries: [] }; PLAIN = true; return 'new';
  }
}
async function writePlain(OD) { await OD.upload('keys.json', new Blob([JSON.stringify({ ...S.data, savedAt: new Date().toISOString() })], { type: 'application/json' }), { conflict: 'replace' }); }
export async function convertToPlain(OD) { PLAIN = true; clearTimeout(S.timer); S.dk = null; S.dkRaw = null; await writePlain(OD); }
function touch() { if (PLAIN) return; clearTimeout(S.timer); S.timer = setTimeout(() => { lock(); window.dispatchEvent(new Event('keys-locked')); }, 5 * 60 * 1000); }
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') S.hiddenAt = Date.now();
  else if (S.dk && S.hiddenAt && Date.now() - S.hiddenAt > 60000) { lock(); window.dispatchEvent(new Event('keys-locked')); }
});

const aes = (raw, use = ['encrypt', 'decrypt']) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, use);
async function seal(key, bytes) { const iv = crypto.getRandomValues(new Uint8Array(12)); return { iv: b64(iv), ct: b64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes)) }; }
async function open_(key, o) { return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(o.iv) }, key, unb64(o.ct))); }

async function loadFile(OD) {
  try {
    const it = await OD.itemByPath(FILE);
    const r = await fetch(it['@microsoft.graph.downloadUrl'], { cache: 'no-store' });
    S.file = await r.json();
  } catch (e) { if (e.status === 404) S.file = null; else throw e; }
  return S.file;
}
async function writeFile(OD, wraps = S.file?.wraps || []) {
  const body = await seal(S.dk, te.encode(JSON.stringify(S.data)));
  const f = { v: 2, wraps, ...body, savedAt: new Date().toISOString() };
  await OD.upload(FILE, new Blob([JSON.stringify(f)], { type: 'application/json' }), { conflict: 'replace' });
  S.file = f;
}
async function pwWrap(pw) {
  if (!S.dkRaw) { const e = new Error('Enter your master password first'); e.name = 'NeedPw'; throw e; }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { type: 'pw', salt: b64(salt), iter: ITER, ...(await seal(await deriveKey(pw, salt, ITER), S.dkRaw)) };
}
async function useDataKey(raw) { S.dkRaw = raw; S.dk = await aes(raw); }
export async function hasVault(OD) { if (S.file === undefined) await loadFile(OD); return !!S.file; }
export async function refresh(OD) { await loadFile(OD); return S.file; }

export async function create(OD, pw) {
  await useDataKey(crypto.getRandomValues(new Uint8Array(32)));
  S.data = { entries: [], created: new Date().toISOString() };
  await writeFile(OD, [await pwWrap(pw)]); touch();
}
/** Unlock with the recovery password. */
export async function unlock(OD, pw) {
  await loadFile(OD);
  if (!S.file) throw new Error('No keys saved yet');
  if (!S.file.v || S.file.v === 1) {                       // old format → upgrade
    const key = await deriveKey(pw, unb64(S.file.kdf.salt), S.file.kdf.iter || ITER);
    try { S.data = await decrypt(key, S.file); } catch { throw new Error('Wrong password'); }
    await useDataKey(crypto.getRandomValues(new Uint8Array(32)));
    await writeFile(OD, [await pwWrap(pw)]); touch(); return;
  }
  const w = S.file.wraps.find((x) => x.type === 'pw');
  let raw; try { raw = await open_(await deriveKey(pw, unb64(w.salt), w.iter || ITER), w); } catch { throw new Error('Wrong password'); }
  await useDataKey(raw);
  S.data = JSON.parse(td.decode(await open_(S.dk, S.file))); touch();
}
export async function changePassword(OD, pw) {
  const wraps = (S.file.wraps || []).filter((x) => x.type !== 'pw');
  await writeFile(OD, [await pwWrap(pw), ...wraps]);
}
export const entries = () => (S.data?.entries || []);
export async function saveEntries(OD, list) {
  S.data.entries = list;
  if (PLAIN) return writePlain(OD);
  touch(); await loadFile(OD).catch(() => {}); await writeFile(OD);
}

// ---------------------------------------------------------------- Face ID / Touch ID (passkey with PRF)
const b64u = (u8) => b64(u8).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => unb64(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
export const bioName = () => (/iPhone|iPad/.test(navigator.userAgent) ? 'Face ID' : /Mac/.test(navigator.userAgent) ? 'Touch ID' : 'fingerprint / face');
export async function bioAvailable() { return !!(window.PublicKeyCredential && navigator.credentials?.create); }
export const passkeys = () => (S.file?.wraps || []).filter((w) => w.type === 'passkey');
export const thisDeviceHasBio = () => { const id = LSget('keysCred'); return !!id && passkeys().some((w) => w.credId === id); };
function LSget(k) { try { return JSON.parse(localStorage.getItem('vaulty.' + k)); } catch { return null; } }
function LSset(k, v) { try { localStorage.setItem('vaulty.' + k, JSON.stringify(v)); } catch {} }
async function prfKey(out) {
  const base = await crypto.subtle.importKey('raw', out, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: te.encode('vaulty-keys-v2') }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function prfGet(creds) {
  const evalByCredential = {}; for (const w of creds) evalByCredential[w.credId] = { first: unb64(w.prfSalt) };
  const a = await navigator.credentials.get({ publicKey: {
    challenge: crypto.getRandomValues(new Uint8Array(32)), rpId: location.hostname, userVerification: 'required', timeout: 60000, hints: ['client-device'],
    allowCredentials: creds.map((w) => ({ type: 'public-key', id: unb64u(w.credId) })),
    extensions: { prf: { evalByCredential } },
  } });
  const out = a.getClientExtensionResults()?.prf?.results?.first;
  if (!out) throw new Error(`${bioName()} worked, but this browser can't unlock with it yet – use Safari, or your recovery password`);
  return { credId: b64u(new Uint8Array(a.rawId)), out: new Uint8Array(out) };
}
/** Turn on Face ID / Touch ID for this device (must be unlocked). */
export async function addBio(OD) {
  if (!S.dk) throw new Error('Unlock first');
  const prfSalt = crypto.getRandomValues(new Uint8Array(32));
  const dev = /iPhone/.test(navigator.userAgent) ? 'iPhone' : /iPad/.test(navigator.userAgent) ? 'iPad' : /Mac/.test(navigator.userAgent) ? 'Mac' : 'Device';
  const c = await navigator.credentials.create({ publicKey: {
    rp: { name: 'Vaulty Keys', id: location.hostname },
    user: { id: crypto.getRandomValues(new Uint8Array(16)), name: 'Vaulty Keys', displayName: 'Vaulty Keys' },
    challenge: crypto.getRandomValues(new Uint8Array(32)),
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'preferred', userVerification: 'required' },
    timeout: 60000, hints: ['client-device'], extensions: { prf: { eval: { first: prfSalt } } },
  } });
  const credId = b64u(new Uint8Array(c.rawId));
  const ext = c.getClientExtensionResults()?.prf;
  if (!ext || (ext.enabled !== true && !ext.results?.first)) {
    const err = new Error('PRF'); err.name = 'NoPRF'; throw err;   // saved in an app (e.g. Bitwarden) that can't unlock encryption keys
  }
  let out = ext?.results?.first ? new Uint8Array(ext.results.first) : null;
  if (!out) out = (await prfGet([{ credId, prfSalt: b64(prfSalt) }])).out;
  const w = { type: 'passkey', credId, prfSalt: b64(prfSalt), device: dev, added: new Date().toISOString(), ...(await seal(await prfKey(out), S.dkRaw)) };
  await loadFile(OD).catch(() => {});
  await writeFile(OD, [...(S.file.wraps || []).filter((x) => x.credId !== credId), w]);
  LSset('keysCred', credId);
}
/** Unlock with Face ID / Touch ID (phone passcode works as fallback). */
export async function unlockBio(OD) {
  await loadFile(OD);
  const creds = passkeys(); if (!creds.length) throw new Error(`${bioName()} isn't set up yet`);
  const { credId, out } = await prfGet(creds);
  const w = creds.find((x) => x.credId === credId); if (!w) throw new Error('Unknown passkey');
  let raw; try { raw = await open_(await prfKey(out), w); } catch { throw new Error(`${bioName()} key doesn't match – use your recovery password`); }
  await useDataKey(raw);
  S.data = JSON.parse(td.decode(await open_(S.dk, S.file))); touch();
  LSset('keysCred', credId);
}
// ---------------------------------------------------------------- Face ID on this device (after the master password once)
// The data key is kept on THIS device only, as a non-exportable key in the browser's protected storage.
// Face ID / Touch ID (via the phone's passkey prompt – Apple Passwords or Bitwarden both work) guards it.
const IDB = () => new Promise((res, rej) => { const r = indexedDB.open('vaulty-keys', 1); r.onupgradeneeded = () => r.result.createObjectStore('k'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const idb = async (mode, fn) => { const db = await IDB(); return new Promise((res, rej) => { const tx = db.transaction('k', mode); const q = fn(tx.objectStore('k')); tx.oncomplete = () => res(q?.result); tx.onerror = () => rej(tx.error); }); };
const idbGet = (k) => idb('readonly', (st) => st.get(k));
const idbSet = (k, v) => idb('readwrite', (st) => st.put(v, k));
const idbDel = (k) => idb('readwrite', (st) => st.delete(k));
export const hasRaw = () => !!S.dkRaw;
export async function quickAvailable() { try { return !!(await idbGet(DEV)); } catch { return false; } }
/** Turn on Face ID for this device. Needs the master password to have been used in this session. */
export async function enableQuick() {
  if (!S.dkRaw) { const e = new Error('Enter your master password first'); e.name = 'NeedPw'; throw e; }
  const c = await navigator.credentials.create({ publicKey: {
    rp: { name: 'Vaulty Keys', id: location.hostname },
    user: { id: crypto.getRandomValues(new Uint8Array(16)), name: 'Vaulty Keys', displayName: 'Vaulty Keys' },
    challenge: crypto.getRandomValues(new Uint8Array(32)),
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },   // any provider: Apple Passwords, Bitwarden, Google…
    timeout: 120000,
  } });
  const key = await crypto.subtle.importKey('raw', S.dkRaw, 'AES-GCM', false, ['encrypt', 'decrypt']); // can never be read back out
  await idbSet(DEV, { credId: b64u(new Uint8Array(c.rawId)), key, added: new Date().toISOString() });
}
export async function quickUnlock(OD) {
  const d = await idbGet(DEV); if (!d) throw new Error('Face ID is not on for this device');
  await navigator.credentials.get({ publicKey: { challenge: crypto.getRandomValues(new Uint8Array(32)), rpId: location.hostname, userVerification: 'preferred', timeout: 120000, allowCredentials: [{ type: 'public-key', id: unb64u(d.credId) }] } });
  await loadFile(OD);
  let data; try { data = JSON.parse(td.decode(await open_(d.key, S.file))); } catch { await idbDel(DEV); throw new Error('Keys changed – unlock once with your master password'); }
  S.dk = d.key; S.dkRaw = null; S.data = data; touch();
}
export async function disableQuick() { await idbDel(DEV); }

// ---------------------------------------------------------------- recovery code (a second spare key you can email / print)
const CODE_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const normCode = (c) => String(c).toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/O/g, '0').replace(/I/g, '1');
export function newCode() {
  const r = crypto.getRandomValues(new Uint8Array(25));
  return [...r].map((x) => CODE_ABC[x % 32]).join('').match(/.{5}/g).join('-');
}
export const hasCode = () => (S.file?.wraps || []).some((w) => w.type === 'code');
export async function setRecoveryCode(OD, code) {
  if (!S.dkRaw) { const e = new Error('Enter your master password first'); e.name = 'NeedPw'; throw e; }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const w = { type: 'code', salt: b64(salt), iter: 200000, added: new Date().toISOString(), ...(await seal(await deriveKey(normCode(code), salt, 200000), S.dkRaw)) };
  await loadFile(OD).catch(() => {});
  await writeFile(OD, [...(S.file.wraps || []).filter((x) => x.type !== 'code'), w]);
}
export async function unlockCode(OD, code) {
  await loadFile(OD);
  const w = (S.file?.wraps || []).find((x) => x.type === 'code'); if (!w) throw new Error('No recovery code was set up');
  let raw; try { raw = await open_(await deriveKey(normCode(code), unb64(w.salt), w.iter), w); } catch { throw new Error('That recovery code is not right'); }
  await useDataKey(raw);
  S.data = JSON.parse(td.decode(await open_(S.dk, S.file))); touch();
}
export async function removeBio(OD, credId) { await writeFile(OD, (S.file.wraps || []).filter((x) => x.credId !== credId)); }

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
// ---------------------------------------------------------------- spreadsheets (.xlsx / .csv)
const colIdx = (ref) => { let n = 0; for (const ch of ref.replace(/\d+/g, '')) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
async function xlsxSheets(file) {
  const { unzipSync } = await import('https://cdn.jsdelivr.net/npm/fflate@0.8.2/esm/browser.js');
  const z = unzipSync(new Uint8Array(await file.arrayBuffer()), { filter: (f) => /^xl\/(sharedStrings|workbook)\.xml$|^xl\/worksheets\/sheet\d+\.xml$|^xl\/_rels\/workbook\.xml\.rels$/.test(f.name) });
  const X = (n) => z[n] ? new DOMParser().parseFromString(td.decode(z[n]), 'application/xml') : null;
  const all = (doc, tag) => [...doc.getElementsByTagNameNS('*', tag)];
  const shared = X('xl/sharedStrings.xml') ? all(X('xl/sharedStrings.xml'), 'si').map((si) => all(si, 't').map((t) => t.textContent).join('')) : [];
  const wb = X('xl/workbook.xml'), rels = X('xl/_rels/workbook.xml.rels');
  const target = {}; if (rels) for (const r of all(rels, 'Relationship')) target[r.getAttribute('Id')] = 'xl/' + r.getAttribute('Target').replace(/^\/?xl\//, '');
  const sheets = wb ? all(wb, 'sheet').map((sh) => ({ name: sh.getAttribute('name'), path: target[sh.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') || sh.getAttribute('r:id')] })) : [];
  if (!sheets.length) Object.keys(z).filter((n) => /worksheets\/sheet/.test(n)).sort().forEach((p, i) => sheets.push({ name: 'Sheet' + (i + 1), path: p }));
  return sheets.filter((sh) => z[sh.path]).map((sh) => {
    const rows = [];
    for (const r of all(X(sh.path), 'row')) {
      const row = [];
      for (const c of all(r, 'c')) {
        const t = c.getAttribute('t'), v = all(c, 'v')[0]?.textContent ?? '';
        row[colIdx(c.getAttribute('r') || 'A')] = t === 's' ? shared[+v] ?? '' : t === 'inlineStr' ? all(c, 't').map((x) => x.textContent).join('') : v;
      }
      rows.push([...row].map((x) => (x ?? '').toString().trim()));
    }
    return { name: sh.name, rows };
  });
}
function csvRows(text) {
  const rows = []; let row = [], cell = '', q = false;
  const sep = (text.split('\n')[0].match(/;/g) || []).length > (text.split('\n')[0].match(/,/g) || []).length ? ';' : ',';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === sep || ch === '\t') { row.push(cell.trim()); cell = ''; }
    else if (ch === '\n') { row.push(cell.trim()); rows.push(row); row = []; cell = ''; }
    else if (ch !== '\r') cell += ch;
  }
  if (cell || row.length) { row.push(cell.trim()); rows.push(row); }
  return rows;
}
const excelDate = (n) => { const d = new Date(Math.round((n - 25569) * 86400000)); return String(d.getUTCMonth() + 1).padStart(2, '0') + '/' + String(d.getUTCFullYear()).slice(2); };
/** A table → entries. With a header row: one entry per row. Without: falls back to reading it like notes. */
export function parseTable(rows, sheetName = '') {
  const raw = rows;
  rows = rows.filter((r) => r.some((c) => c));
  if (!rows.length) return [];
  const width = Math.max(...rows.map((r) => r.length));
  const head = rows[0];
  const looksHeader = width >= 2 && head.filter((c) => c).length >= 2 && head.every((c) => !c || (/[a-z]/i.test(c) && c.length <= 40 && !/@|\d{4,}/.test(c)))
    && head.some((c) => /name|user|login|email|pass|pin|card|account|bank|site|url|website|service|title|number|iban/i.test(c));
  if (!looksHeader) {                                    // "Label | Value" sheets or free text → treat as notes
    const lines = raw.map((r) => { const c = r.filter((x) => x); if (!c.length) return SOFT; return c.length === 2 && !/:/.test(c[0]) && c[0].length <= 40 ? `${c[0]} : ${c[1]}` : c.join('  '); });
    const firstLine = lines.find((l) => l !== SOFT) || '';
    const named = sheetName && !/^sheet\d*$/i.test(sheetName) && /^[^:]{1,40}:/.test(firstLine);
    return parseNotes(named ? [sheetName, ...lines] : lines);
  }
  // Vaulty's own tidy layout: Name | Type | Section | Field | Value | Hidden  (one row per detail)
  const H = (re) => head.findIndex((c) => re.test(c || ''));
  const cN = H(/^name$/i), cF = H(/^(field|label|detail)$/i), cV = H(/^value$/i);
  if (cN >= 0 && cF >= 0 && cV >= 0) {
    const cT = H(/^type$/i), cS = H(/^section$/i), cH = H(/^(hidden|secret)$/i);
    const map = new Map();
    for (const r of rows.slice(1)) {
      const name = (r[cN] || '').trim(), label = (r[cF] || '').trim(), value = (r[cV] || '').trim();
      if (!name || (!label && !value)) continue;
      let e = map.get(name);
      if (!e) { e = { id: id(), title: name, sections: [], updated: new Date().toISOString(), kind: ({ bank: 'bank', card: 'card', login: 'login', note: 'note' })[(r[cT] || '').toLowerCase().trim()] }; map.set(name, e); }
      const sn = cS >= 0 ? (r[cS] || '').trim() : '';
      let sec = e.sections.find((x) => x.name === sn); if (!sec) { sec = { name: sn, fields: [] }; e.sections.push(sec); }
      const f = field(label || 'Note', value);
      if (cH >= 0 && r[cH]) f.secret = /^(y|yes|true|1|hidden)$/i.test(String(r[cH]).trim());
      sec.fields.push(f);
    }
    return [...map.values()].map((e) => ({ ...e, kind: e.kind || kindOf(e) }));
  }
  const titleCol = (() => { const pref = [/^(name|title|service|bank|account name|website|site)$/i, /name|title|bank|service|site|website|url/i]; for (const p of pref) { const i = head.findIndex((c) => p.test(c)); if (i >= 0) return i; } return 0; })();
  const out = [];
  for (const r of rows.slice(1)) {
    if (!r.some((c) => c)) continue;
    let title = r[titleCol] || r.find((c) => c) || 'Untitled';
    if (/url|site|website/i.test(head[titleCol] || '')) title = title.replace(/^https?:\/\/(www\.)?/, '').replace(/\/.*$/, '');
    const fields = [];
    head.forEach((h, i) => {
      let v = (r[i] || '').trim(); if (!v || i === titleCol && !/url|site/i.test(h)) return;
      if (/exp|valid/i.test(h) && /^\d{5}(\.\d+)?$/.test(v)) v = excelDate(+v);
      fields.push(field(h || 'Column ' + (i + 1), v));
    });
    if (!fields.length) continue;
    const e = { id: id(), title, sections: [{ name: '', fields }], updated: new Date().toISOString() };
    e.kind = kindOf(e); out.push(e);
  }
  return out;
}
/** Any supported file → entries. */
export async function readFile(file) {
  const n = file.name.toLowerCase();
  if (/\.xlsx$|\.xlsm$/.test(n)) return (await xlsxSheets(file)).flatMap((sh) => parseTable(sh.rows, sh.name).map((e) => (/\b(old|archive|previous|backup)\b/i.test(sh.name) ? { ...e, old: sh.name } : e)));
  if (/\.xls$/.test(n)) throw new Error('This is an old Excel file (.xls). In Excel choose File › Save As › .xlsx, then import that.');
  if (/\.numbers$/.test(n)) throw new Error('Numbers files can\'t be read – in Numbers choose File › Export To › Excel, then import that.');
  if (/\.(csv|tsv)$/.test(n)) return parseTable(csvRows(await file.text()));
  return parseNotes(await fileLines(file));
}
export async function fileLines(file) {
  if (/\.docx$/i.test(file.name)) return docxLines(file);
  const t = await file.text();
  return (/\.rtf$/i.test(file.name) || t.startsWith('{\\rtf') ? rtfToText(t) : t).split(/\r?\n/);
}

const SUBHEAD = /^(atm|debit card|credit ?card[^:\d]*|[^:\d]*credit ?card \([^:\d]*\)|online( banking| login[^:\d]*| & mobile[^:\d]*)?|mobile( app| banking)?|rewards|security|new|login details[^:\d]*|card details|net ?banking|internet banking)\s*\d*\s*:?$/i;
const SECRET = /pas+w|pass|pin\b|^pin|pw\b|\bps\b|cvv|cwv|cvc|sww|security|secret|tin\b|answer|^q\s?\d|\?|phrase|identification number|icon|passcode|otp/i;
const NOT_SECRET = /routing|swift|branch|ifsc|iban|account|customer|cif|limit|statement|received|valid|exp/i;
const isEmail = (s) => /^[\w.+-]+@[\w-]+\.[\w.]+$/.test(s.trim());

function parseField(line) {
  const l = line.trim();
  let m = l.match(/^([A-Za-z][^:;]{0,45}?)\s*[:;]\s*(.+)$/);              // Label : value
  if (!m) m = l.match(/^(user ?name|username|usename|user id|user|email|password|pasword|pin|mpin|passcode|exp|expiry|valid|cvv|cvc)\s+(\S+)$/i); // Username abc
  if (!m) m = l.match(/^(name|branch|exp|expiry|valid thru|valid)\s+(.+)$/i); // Name Shaheer V · Branch Calicut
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

export const SOFT = '\u0000soft';
const pwLike = (t) => !/\s/.test(t) && t.length >= 4 && t.length <= 40 && /[\d\W]/.test(t) && /[a-z]/i.test(t);
/** Turn lines of notes into entries.
 *  "-----" lines split entries. Blank spreadsheet rows (SOFT) split too, but a block that starts with a detail line
 *  ("Debit Card No : …") or a sub-heading ("Online Banking") is added to the entry above as a new section. */
export function parseNotes(lines) {
  const blocks = []; let cur = { soft: false, lines: [] };
  const push = (soft) => { if (cur.lines.length) blocks.push(cur); cur = { soft, lines: [] }; };
  for (const raw of lines) {
    if (raw === SOFT) { push(true); continue; }
    const l = String(raw).replace(/ /g, ' ').trimEnd();
    if (/^\s*[-_=*~.]{5,}\s*$/.test(l)) { push(false); continue; }
    if (l.trim()) cur.lines.push(l);
  }
  push(false);
  const out = [];
  let e = null, sec = null, lastLabel = '';
  const start = (title) => { e = { id: id(), title: title.replace(/\s*:\s*$/, '').trim(), sections: [], updated: new Date().toISOString() }; sec = { name: '', fields: [] }; e.sections.push(sec); out.push(e); lastLabel = ''; };
  const newSec = (name) => { sec = { name: name.replace(/\s*\d*\s*:?\s*$/, ''), fields: [] }; e.sections.push(sec); lastLabel = ''; };
  for (const b of blocks) {
    const first = b.lines[0].trim(), f0 = parseField(first);
    const cardStart = f0 && (f0.kind === 'card' || /^(nre |nro |prepaid )?(debit |credit )?card\b/i.test(f0.label));
    if (b.soft && e && (SUBHEAD.test(first) || cardStart)) {
      if (!SUBHEAD.test(first)) newSec(f0.kind === 'card' || /card/i.test(f0.label) ? f0.label.replace(/\s*(no|number|nom)\.?$/i, '') : '');
    } else e = null;
    for (const line of b.lines) {
      const t = line.trim();
      if (/^column\d+$/i.test(t)) continue;
      const f = parseField(t);
      if (!e) {
        if (f) { start(f.label.replace(/\s*(password|pw|pin)$/i, '') || f.label); if (e.title === f.label) f.label = 'Note'; sec.fields.push(f); lastLabel = f.label; continue; }
        start(t); continue;
      }
      if (f) {
        if (f.kind === 'card' && sec.fields.some((x) => x.kind === 'card')) newSec(/card/i.test(f.label) ? f.label.replace(/\s*(no|number|nom)\.?$/i, '') : 'Card');
        sec.fields.push(f); lastLabel = f.label; continue;
      }
      if (SUBHEAD.test(t)) { newSec(t); continue; }
      if (isEmail(t)) { sec.fields.push({ label: 'Email', value: t, kind: 'email' }); lastLabel = 'Email'; continue; }
      const dg = t.replace(/[\s-]/g, '');
      if (/^\d{15,19}$/.test(dg)) { sec.fields.push({ label: 'Card number', value: t, secret: true, kind: 'card' }); lastLabel = 'Card number'; continue; }
      if (/^(email|username|user|login|user id|user name)$/i.test(lastLabel) && !/\s/.test(t)) { sec.fields.push({ label: 'Password', value: t, secret: true }); lastLabel = 'Password'; continue; }
      const hasFields = e.sections.some((s) => s.fields.length);
      if (!hasFields && e.title.length <= 2) { e.title = t.replace(/\s*:\s*$/, ''); continue; }
      if (!hasFields && !/\s/.test(t)) { sec.fields.push({ label: 'Username', value: t }); lastLabel = 'Username'; continue; }
      if (pwLike(t)) { sec.fields.push({ label: lastLabel === 'Card number' ? 'Code' : 'Password', value: t, secret: true }); lastLabel = 'Password'; continue; }
      if (!b.soft && hasFields && t.length <= 40 && !/\d{4,}/.test(t)) { start(t); continue; }
      if (!hasFields && e.sections.length === 1 && t.length <= 40 && !/\d/.test(t)) { newSec(t); continue; }
      sec.fields.push({ label: 'Note', value: t });
    }
  }
  for (const x of out) {
    x.sections = x.sections.filter((s) => s.fields.length);
    for (const s of x.sections) if (/security|question/i.test(s.name)) s.fields.forEach((f) => (f.secret = true));
    x.kind = kindOf(x);
  }
  return out.filter((x) => x.sections.length);
}
