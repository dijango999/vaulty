import { CONFIG } from './config.js';
import * as OD from './onedrive.js';
import { LS } from './onedrive.js';
import * as AI from './ai.js';
import * as PH from './photo.js';
import { openScanner } from './scanner.js';
import { FORMATS, convertForShare, canConvert, toPages, isEncryptedPdf, tryPdfPassword, pdfCanvases } from './convert.js';
import { pagesToPdf } from './scanner.js';
import { readText, understand, stopReader } from './reader.js';
import * as K from './keys.js';
import { startIcons } from './icons.js';
import { CATEGORIES, CAT, TYPES, classify, findDuplicates, markLatest, statusOf, daysLeft, SYNONYMS, RELATION_WORDS, normalize, niceTitle, numberSeries, propertyOf, duplicateGroups, detectPerson, detectCountry, COUNTRIES, COUNTRY_SEARCH } from './classify.js';

// ---------------------------------------------------------------- helpers
const $ = (s, el = document) => el.querySelector(s);
const app = $('#app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const fmtDate = (d) => d ? new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
const COUNTRY = new Proxy({}, { get: (_, k) => (k && COUNTRIES[k] ? `${COUNTRIES[k].flag} ${COUNTRIES[k].name}` : k ? '🌍 ' + String(k) : '') });
const flagOf = (c) => COUNTRIES[c]?.flag || (c ? '🌍' : '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function toast(msg, ms = 2600) { const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), ms); }
const safeName = (s) => String(s).replace(/[\\/:*?"<>|#%]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'file';
const docIcon = (d) => CAT[d.category]?.icon || '📄';
const isImg = (n) => /\.(jpe?g|png|gif|webp|heic|heif)$/i.test(n || '');
const isPdf = (n) => /\.pdf$/i.test(n || '');

const APP_BUILD = 63;
let vault = null;           // { version, people, docs, deleted, settings }
let saving = null;
const state = { browseMode: LS.get('browseMode', 'people'), showOld: false, chat: [], photo: null };

/** Category / group names you renamed yourself. */
const catLabel = (id) => vault?.settings?.labels?.[id] || CAT[id]?.label || 'Other';
const groupLabel = (name) => (name && vault?.settings?.groupNames?.[name]) || name;
function person(id) { return vault?.people.find((p) => p.id === id); }
function initials(n) { return (n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase(); }
/** The passport photo shown as a member's picture: chosen one, else the newest passport-size photo. */
function photoDocOf(p) {
  if (!p || !vault) return null;
  if (p.photoDocId) { const d = vault.docs.find((x) => x.id === p.photoDocId); if (d) return d; }
  return vault.docs.filter((d) => d.personId === p.id && d.type === 'photo' && isImg(d.name) && !/sign/i.test(d.name + d.title))
    .sort((x, y) => String(y.year || '').localeCompare(String(x.year || '')) || (y.modified || '').localeCompare(x.modified || ''))[0] || null;
}
function avatar(p, sm) {
  const ph = photoDocOf(p);
  return `<div class="av${sm ? ' sm' : ''}" style="background:${esc(p?.color || '#94a3b8')}"${ph?.itemId ? ` data-avatar="${esc(ph.itemId)}"` : ''}>${esc(initials(p?.name || 'Family'))}</div>`;
}
const avatarCache = new Map();
function hydrateAvatars(root = document) {
  root.querySelectorAll('[data-avatar]').forEach(async (el) => {
    const id = el.dataset.avatar; el.removeAttribute('data-avatar');
    if (!avatarCache.has(id)) avatarCache.set(id, OD.thumbnail(id));
    const u = await avatarCache.get(id);
    if (u) { el.style.backgroundImage = `url("${u}")`; el.style.backgroundSize = 'cover'; el.style.backgroundPosition = 'center 20%'; el.textContent = ''; }
  });
}
const self = () => vault?.people.find((p) => p.relation === 'self');

function stat(d) { return statusOf(d); }
function badge(d) {
  const s = stat(d), n = daysLeft(d);
  if (soldOf(d)) return `<span class="badge b-old">Sold</span>`;
  if (d.noRemind && (s === 'expired' || s === 'expiring')) return `<span class="badge b-old">🔕</span>`;
  if (s === 'expired') return `<span class="badge b-exp">Expired</span>`;
  if (s === 'expiring') return `<span class="badge b-soon">${n} days left</span>`;
  if (s === 'old') return `<span class="badge b-old">Archived</span>`;
  return d.private ? `<span class="badge b-old">🔒</span>` : '';
}

async function save(msg) {
  const wasOld = new Set(vault.docs.filter((d) => stat(d) === 'old').map((d) => d.id));
  vault.docs.forEach((d) => { delete d.superseded; });
  markLatest(vault.docs);
  const nowOld = vault.docs.filter((d) => stat(d) === 'old' && !wasOld.has(d.id) && d.itemId && !/\/Old\//.test(d.path || ''));
  if (nowOld.length && wasOld.size + nowOld.length < vault.docs.length) archiveFiles(nowOld, true);
  LS.set('vaultCache', vault);
  if (saving) await saving.catch(() => {});
  saving = OD.saveVault(vault).then(() => msg && toast(msg)).catch((e) => toast('Saved on this phone – will sync later (' + e.message + ')'));
  return saving;
}


/** Move archived documents into the "Old" sub-folder of their category (keeps OneDrive tidy). */
async function archiveFiles(docs, auto) {
  docs = docs.filter((d) => !d.keepPath);   // your own folders are never re-arranged
  let n = 0;
  for (const d of docs) {
    try {
      const folder = folderFor({ ...d, vehicle: d.vehicle ? { name: d.vehicle } : null, property: d.property, old: true }, d.personId);
      const it = await OD.relocate(d.itemId, folder);
      d.path = `${folder}/${it.name || d.name}`; n++;
    } catch (e) { console.warn('archive move', e); }
  }
  if (n) { LS.set('vaultCache', vault); OD.saveVault(vault).catch(() => {}); if (auto) toast(`🗄️ ${n} older cop${n > 1 ? 'ies' : 'y'} archived`, 3500); }
}
async function restoreFile(d) {
  try { const folder = folderFor({ ...d, vehicle: d.vehicle ? { name: d.vehicle } : null, property: d.property, old: false }, d.personId); const it = await OD.relocate(d.itemId, folder); d.path = `${folder}/${it.name || d.name}`; } catch (e) { console.warn(e); }
}

// ---------------------------------------------------------------- router
const routes = {};
const route = (r, fn) => (routes[r] = fn);
async function render() {
  if (!vault) return;
  const h = location.hash.replace(/^#\/?/, '') || '';
  const [name, ...rest] = h.split('/');
  document.querySelectorAll('.sheet-bg').forEach((el) => el.close ? el.close() : el.remove());
  if (name !== 'keys') { document.getElementById('kselbar')?.remove(); keysSel.on = false; keysSel.ids.clear(); }
  document.querySelectorAll('nav.tabs a').forEach((a) => a.classList.toggle('on', a.dataset.t === (name || 'home')));
  $('#tabs').hidden = false;
  window.scrollTo(0, 0);
  const fn = routes[name || 'home'] || routes.home;
  await fn(...rest.map(decodeURIComponent));
  drawBagBar(); hydrateAvatars();
}
addEventListener('hashchange', render);

// ---------------------------------------------------------------- document list item
/** "PDF", "JPG", "PNG"… from the file name. */
const fmtOf = (d) => { const e = (extOf(d.name || '') || '').slice(1).toUpperCase(); return e === 'JPEG' ? 'JPG' : e; };
const fmtTag = (d) => fmtOf(d) ? `<span class="fmt fmt-${fmtOf(d) === 'PDF' ? 'pdf' : /JPG|PNG|HEIC|WEBP|GIF/.test(fmtOf(d)) ? 'img' : 'doc'}">${fmtOf(d)}</span>` : '';
function docRow(d, opts = {}) {
  const p = person(d.personId);
  const sub = [fmtOf(d), flagOf(d.country) + (p?.name ? ' ' + p.name.split(' ')[0] : ''), TYPES[d.type]?.label, d.vehicle, d.expiryDate ? 'exp ' + fmtDate(d.expiryDate) : d.year].filter((x) => x && String(x).trim()).join(' · ');
  return `<div class="doc" data-doc="${esc(d.id)}">
    <div class="thumb${bag.has(d.id) ? ' picked' : ''}" data-pick="${esc(d.id)}" data-thumb="${esc(d.itemId || '')}" data-name="${esc(d.name)}" title="Add to share bag">${docIcon(d)}</div>
    <div class="grow"><div class="t">${esc(d.title)}${badge(d)}</div><div class="s">${esc(sub)}</div></div>
    ${opts.noShare ? '' : `<button class="share" data-share="${esc(d.id)}" aria-label="Share">⤴︎</button>`}
  </div>`;
}
function wireDocs(root = app) {
  root.querySelectorAll('[data-pick]').forEach((el) => el.addEventListener('click', (e) => { e.stopPropagation(); togglePick(el.dataset.pick); }));
  root.querySelectorAll('[data-doc]').forEach((el) => el.addEventListener('click', (e) => {
    if (e.target.closest('[data-share],[data-pick]')) return;
    openDoc(el.dataset.doc);
  }));
  root.querySelectorAll('[data-share]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); shareDoc(vault.docs.find((d) => d.id === b.dataset.share)); }));
  lazyThumbs(root);
}
const thumbCache = new Map();
const io = 'IntersectionObserver' in window ? new IntersectionObserver((ents) => ents.forEach((en) => { if (en.isIntersecting) { io.unobserve(en.target); loadThumb(en.target); } }), { rootMargin: '200px' }) : null;
function lazyThumbs(root) { root.querySelectorAll('[data-thumb]').forEach((el) => { if (!el.dataset.thumb) return; if (!(isImg(el.dataset.name) || isPdf(el.dataset.name))) return; io ? io.observe(el) : loadThumb(el); }); }
async function loadThumb(el) {
  const id = el.dataset.thumb;
  if (!thumbCache.has(id)) thumbCache.set(id, el.closest('.tile') ? OD.largeImageUrl(id).then((u) => u || OD.thumbnail(id)) : OD.thumbnail(id));
  const url = await thumbCache.get(id);
  if (url) { const keep = [...el.querySelectorAll('.tile-pick,.fmt')]; el.innerHTML = `<img src="${esc(url)}" alt="" loading="lazy">`; keep.forEach((k) => el.appendChild(k)); }
}

// ---------------------------------------------------------------- sharing / download
const prefetch = (d) => d?.itemId && OD.getBlob(d.itemId).catch(() => {});
async function fileFor(d) {
  const blob = await OD.getBlob(d.itemId);
  const ext = (d.name.match(/\.[a-z0-9]+$/i) || [''])[0];
  const name = safeName(d.title) + ext;
  return new File([blob], name, { type: blob.type || (isPdf(name) ? 'application/pdf' : 'image/jpeg') });
}
async function shareDoc(d) {
  if (!d) return;
  prefetch(d);
  const ext = extOf(d.name);
  const convertible = /\.(pdf|jpe?g|png|heic|heif|webp|gif)$/i.test(d.name);
  const last = LS.get('shareFmt', 'original');
  const s = sheet(`<b style="font-size:19px">Share ${esc(d.title)}</b><p class="small muted" style="margin:4px 0 10px">Choose the format you need</p>
    <div class="addgrid" style="grid-template-columns:repeat(${convertible ? 3 : 1},1fr)">${(convertible ? FORMATS : FORMATS.slice(0, 1)).map((f) => `<button class="addopt ${f.id === last ? 'on' : ''}" data-f="${f.id}" style="${f.id === last ? 'box-shadow:0 0 0 3px var(--pri)' : ''}"><i>${f.icon}</i>${f.label}<small>${f.id === 'original' ? ext.slice(1).toUpperCase() + (d.locked ? ' · 🔒 locked' : '') : f.id === 'pdf' && d.locked ? '🔓 no password' : f.hint || ''}</small></button>`).join('')}</div>
    <div id="sh_out"></div>`);
  const out = s.querySelector('#sh_out');
  const prepare = async (fmt) => {
    LS.set('shareFmt', fmt);
    s.querySelectorAll('[data-f]').forEach((b) => (b.style.boxShadow = b.dataset.f === fmt ? '0 0 0 3px var(--pri)' : ''));
    out.innerHTML = '<p class="small muted"><span class="spin"></span> Preparing…</p>';
    try {
      const blob = await OD.getBlob(d.itemId);
      if (d.locked && !d.pdfPassword && fmt !== 'original') throw new Error('This PDF is locked. Open it and tap “Enter password” first, or share the Original.');
      const files = await convertForShare(blob, safeName(d.title) + ext, fmt, (m) => (out.innerHTML = `<p class="small muted"><span class="spin"></span> ${esc(m)}</p>`), d.pdfPassword);
      const kb = files.reduce((n, f) => n + f.size, 0) / 1024;
      out.innerHTML = `<div class="list" style="margin-bottom:10px">${files.slice(0, 4).map((f) => `<div class="doc"><div class="thumb">${/pdf/.test(f.type) ? '📕' : '🖼️'}</div><div class="grow"><div class="t">${esc(f.name)}</div><div class="s">${f.size > 1048576 ? (f.size / 1048576).toFixed(1) + ' MB' : Math.round(f.size / 1024) + ' KB'}</div></div></div>`).join('')}${files.length > 4 ? `<p class="small muted">+ ${files.length - 4} more pages</p>` : ''}</div>
        <div class="btns"><button class="btn grow" id="sh_go">⤴︎ Share${files.length > 1 ? ' ' + files.length + ' files' : ''}</button><button class="btn ghost" id="sh_dl">⬇︎ Save</button></div>`;
      out.querySelector('#sh_go').onclick = async () => {
        if (navigator.canShare && navigator.canShare({ files })) {
          try { await navigator.share({ files, title: d.title }); s.close(); } catch (e) { if (e.name !== 'AbortError') toast('Could not share: ' + e.message); }
        } else { files.forEach(downloadFile); toast('Saved – sharing not supported in this browser'); }
      };
      out.querySelector('#sh_dl').onclick = () => files.forEach(downloadFile);
      void kb;
    } catch (e) { out.innerHTML = `<div class="note">${esc(e.message)}</div>`; }
  };
  s.querySelectorAll('[data-f]').forEach((b) => (b.onclick = () => prepare(b.dataset.f)));
  prepare(convertible ? last : 'original');
}
function downloadFile(f) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
}



// ---------------------------------------------------------------- PASSWORD-PROTECTED PDFs
// Passwords you enter are remembered in your private vault (OneDrive › Apps › Vaulty › vault.json, next to the
// documents themselves) so the app never asks again. They are shown only after your app PIN (if set).
function requirePin() {
  return new Promise((resolve) => {
    const h = LS.get('pin'); if (!h) return resolve(true);
    const el = pinPad('Enter PIN to see password', async (v) => { const ok = (await hash(v)) === h; if (ok) resolve(true); return ok; });
    const x = document.createElement('button'); x.textContent = 'Cancel'; x.className = 'btn light'; x.onclick = () => { el.remove(); resolve(false); }; el.appendChild(x);
  });
}
async function detectLock(d, blob) {
  if (!isPdf(d.name)) return false;
  try {
    if (blob) d.locked = await isEncryptedPdf(blob);
    else { const parts = await OD.headTail(d.itemId, d.size); d.locked = parts.some((p) => /\/Encrypt\s/.test(new TextDecoder('latin1').decode(p))); }
  } catch { /* ignore */ }
  return d.locked;
}
/** Try every password you've saved before on this document. */
async function autoUnlock(d) {
  if (!d.locked || d.pdfPassword) return !!d.pdfPassword;
  const blob = await OD.getBlob(d.itemId);
  for (const p of vault.passwords || []) { if (await tryPdfPassword(blob, p).catch(() => false)) { d.pdfPassword = p; d.updated = new Date().toISOString(); return true; } }
  return false;
}
function rememberPassword(p) { vault.passwords ||= []; if (!vault.passwords.includes(p)) vault.passwords.push(p); }

/** Sheet listing locked documents with a password box each. */
async function unlockSheet(docs) {
  docs = docs.filter((d) => d.locked && !d.pdfPassword);
  if (!docs.length) return toast('No locked documents need a password 🔓');
  const s = sheet(`<b style="font-size:19px">🔒 ${docs.length} password-protected PDF${docs.length > 1 ? 's' : ''}</b>
    <p class="small muted">Enter a password once – Vaulty remembers it and also tries it on the other locked files. Tip: e-Aadhaar passwords are usually the first 4 letters of the name in CAPITALS + birth year (e.g. ABCD1990).</p>
    <div class="list" id="ul">${docs.map((d) => `<div class="card" data-u="${esc(d.id)}"><b class="small">${esc(d.title)}</b><div class="row" style="margin-top:8px"><input type="password" class="grow" placeholder="Password" autocomplete="off" style="border:1px solid var(--line);background:var(--card);border-radius:12px;padding:10px;font-size:16px;min-width:0"><button class="btn ghost">Unlock</button></div><div class="tiny muted" data-st></div></div>`).join('')}</div>
    <div style="height:10px"></div><button class="btn light block" id="ul_skip">Later</button>`);
  s.querySelector('#ul_skip').onclick = () => s.close();
  s.querySelectorAll('[data-u]').forEach((card) => {
    const d = vault.docs.find((x) => x.id === card.dataset.u);
    const inp = card.querySelector('input'), btn = card.querySelector('button'), st = card.querySelector('[data-st]');
    const go = async () => {
      const p = inp.value; if (!p) return;
      btn.disabled = true; st.textContent = 'Checking…';
      try {
        if (await tryPdfPassword(await OD.getBlob(d.itemId), p)) {
          d.pdfPassword = p; rememberPassword(p); d.updated = new Date().toISOString();
          card.innerHTML = `<b class="small">${esc(d.title)}</b><div class="small" style="color:var(--pri)">🔓 Unlocked – remembered</div>`;
          // try this password on the rest
          for (const other of docs) {
            if (other.pdfPassword) continue;
            if (await tryPdfPassword(await OD.getBlob(other.itemId), p).catch(() => false)) {
              other.pdfPassword = p; other.updated = new Date().toISOString();
              const oc = s.querySelector(`[data-u="${CSS.escape(other.id)}"]`); if (oc) oc.innerHTML = `<b class="small">${esc(other.title)}</b><div class="small" style="color:var(--pri)">🔓 Unlocked with the same password</div>`;
            }
          }
          await save('Password saved 🔑');
        } else { st.textContent = 'Wrong password – try again'; btn.disabled = false; }
      } catch (e) { st.textContent = e.message; btn.disabled = false; }
    };
    btn.onclick = go; inp.onkeydown = (e) => { if (e.key === 'Enter') go(); };
  });
}

/** Scan the vault for locked PDFs (for documents imported before this feature, or added later). */
async function findLockedPdfs() {
  const pdfs = vault.docs.filter((d) => isPdf(d.name) && d.locked === undefined);
  const s = sheet(`<b style="font-size:19px">Checking PDFs for passwords…</b><div class="progress" style="margin:14px 0"><i id="lk_b" style="width:0"></i></div><p class="small muted" id="lk_t"></p>`);
  let n = 0;
  const queue = [...pdfs];
  const worker = async () => { while (queue.length) { const d = queue.shift(); await detectLock(d); if (d.locked) await autoUnlock(d).catch(() => {}); n++; s.querySelector('#lk_b').style.width = Math.round(n / pdfs.length * 100) + '%'; s.querySelector('#lk_t').textContent = `${n} / ${pdfs.length}`; } };
  await Promise.all([worker(), worker(), worker()]);
  await save(); s.close();
  unlockSheet(vault.docs.filter((d) => d.locked));
}


// ---------------------------------------------------------------- SORTING HELP (confusing documents)
const CAT_TYPE = { identity: 'other', visa: 'visa', driving: 'driving_license', vehicle: 'vehicle_doc', property: 'property_doc', insurance: 'insurance', medical: 'medical', education: 'education', work: 'work', family: 'other', travel: 'travel', finance: 'receipt', forms: 'application', purchases: 'purchase', photos: 'photo', other: 'other' };
const typeForCategory = (type, cat) => (TYPES[type]?.cat === cat ? type : CAT_TYPE[cat] || 'other');
const PERSONAL_CATS = new Set(['identity', 'visa', 'driving', 'education', 'medical', 'work', 'family', 'photos']);
const isUnsure = (c) => c.type === 'other' || c.type === 'note' || (!c.personId && PERSONAL_CATS.has(c.category)) || (c.typeFromFolder && ['passport', 'emirates_id', 'visa', 'aadhaar', 'pan', 'driving_license', 'birth_certificate'].includes(c.type));

/**
 * rows: [{ id, title, sub, thumb: () => Promise<url>, personId, category, skip }]
 * Lets you set person + category (or skip) for each; calls onDone(rows) when finished.
 */
function sortHelper(rows, { title, canSkip, onDone }) {
  let page = 0; const PER = 15;
  const s = sheet('<div id="sh_body"></div>');
  const body = s.querySelector('#sh_body');
  const draw = () => {
    const slice = rows.slice(page * PER, page * PER + PER);
    body.innerHTML = `<b style="font-size:19px">${esc(title)}</b><p class="small muted">${rows.length} files · page ${page + 1} of ${Math.ceil(rows.length / PER)}. Pick who it belongs to and where it goes.</p>
      <div class="list">${slice.map((r) => `<div class="card" data-r="${esc(r.id)}" style="${r.skip ? 'opacity:.45' : ''}">
        <div class="row"><div class="thumb" data-th="${esc(r.id)}">📄</div><div class="grow"><b class="small" style="word-break:break-word">${esc(r.title)}</b><div class="tiny muted" style="word-break:break-all">${esc(r.sub)}</div></div></div>
        <div class="row" style="margin-top:8px;gap:6px">
          <select data-k="personId" style="flex:1;min-width:0;padding:9px;border-radius:11px;border:1px solid var(--line);background:var(--card)"><option value="">🏠 Household</option>${vault.people.map((p) => `<option value="${esc(p.id)}" ${p.id === r.personId ? 'selected' : ''}>${esc(p.name.split(' (')[0])}</option>`).join('')}</select>
          <select data-k="category" style="flex:1;min-width:0;padding:9px;border-radius:11px;border:1px solid var(--line);background:var(--card)">${CATEGORIES.map((c) => `<option value="${c.id}" ${c.id === r.category ? 'selected' : ''}>${c.icon} ${esc(catLabel(c.id))}</option>`).join('')}</select>
          ${canSkip ? `<button class="chip ${r.skip ? 'on' : ''}" data-skip>${r.skip ? 'Skipped' : 'Skip'}</button>` : ''}
        </div></div>`).join('')}</div>
      <div class="btns" style="margin-top:12px">${page > 0 ? '<button class="btn light" id="sh_prev">‹ Back</button>' : ''}${(page + 1) * PER < rows.length ? '<button class="btn grow" id="sh_next">Next ›</button>' : '<button class="btn grow" id="sh_done">Done ✓</button>'}</div>`;
    body.querySelectorAll('[data-r]').forEach((card) => {
      const r = rows.find((x) => x.id === card.dataset.r);
      card.querySelectorAll('select').forEach((sel) => (sel.onchange = () => { r[sel.dataset.k] = sel.value || null; r.touched = true; }));
      const sk = card.querySelector('[data-skip]'); if (sk) sk.onclick = () => { r.skip = !r.skip; draw(); };
      const th = card.querySelector('[data-th]'); r.thumb?.().then((u) => { if (u) th.innerHTML = `<img src="${esc(u)}" alt="">`; });
      th.onclick = async () => { const u = await r.thumb?.(); if (u) sheet(`<img src="${esc(u.replace(/\/thumbnails\/.*$/, '') && u)}" style="width:100%;border-radius:14px">`); };
    });
    const pv = body.querySelector('#sh_prev'); if (pv) pv.onclick = () => { page--; draw(); };
    const nx = body.querySelector('#sh_next'); if (nx) nx.onclick = () => { page++; draw(); s.scrollTop = 0; };
    const dn = body.querySelector('#sh_done'); if (dn) dn.onclick = () => { s.close(); onDone(rows); };
  };
  draw();
}

/** After import: documents that still look unsure. */
route('review', async () => {
  const docs = vault.docs.filter((d) => d.unsure);
  if (!docs.length) { app.innerHTML = `<div class="top"><button class="iconbtn" onclick="history.back()">‹</button><h1 class="grow">Needs sorting</h1></div><div class="empty"><div class="e">🎉</div>Everything is sorted.</div>`; return; }
  app.innerHTML = `<div class="top"><button class="iconbtn" onclick="history.back()">‹</button><h1 class="grow">Needs sorting</h1></div>
    <p class="small muted">${docs.length} documents Vaulty wasn't sure about. Fix them here – the file is moved to the right folder and renamed.</p>
    <button class="btn block" id="rv_go">Start sorting</button>
    ${AI.aiReadEnabled() ? '<button class="btn ghost block" id="rv_ai" style="margin-top:8px">✨ Let AI suggest first</button>' : ''}
    <div class="list" style="margin-top:12px">${docs.slice(0, 50).map((d) => docRow(d)).join('')}</div>`;
  wireDocs();
  $('#rv_go').onclick = () => sortHelper(docs.map((d) => ({ id: d.id, title: d.title, sub: d.source?.path || d.path, thumb: () => (thumbCache.has(d.itemId) ? thumbCache.get(d.itemId) : (thumbCache.set(d.itemId, OD.thumbnail(d.itemId)), thumbCache.get(d.itemId))), personId: d.personId, category: d.category })), {
    title: 'Sort these documents', canSkip: false,
    onDone: async (rows) => {
      let n = 0;
      for (const r of rows) {
        const d = vault.docs.find((x) => x.id === r.id);
        const changed = r.touched && (r.personId !== d.personId || r.category !== d.category);
        if (changed) {
          d.personId = r.personId; d.category = r.category; d.personLocked = true;
          d.type = typeForCategory(d.type, d.category);
          try { await OD.moveInVault(d.itemId, folderFor({ ...d, vehicle: d.vehicle ? { name: d.vehicle } : null }, d.personId)); if (!d.titleLocked) { d.title = titleFor(d.source?.path || d.name, { ...d, vehicle: d.vehicle }, d.personId); await renameFile(d, d.title); } } catch (e) { console.warn(e); }
          n++;
        }
        if (r.touched) { d.unsure = false; d.updated = new Date().toISOString(); }
      }
      await save(n ? `${n} documents moved ✔︎` : 'Saved'); render();
    },
  });
  const ai = $('#rv_ai');
  if (ai) ai.onclick = async () => {
    ai.disabled = true;
    for (const [i, d] of docs.filter((x) => isImg(x.name) || isPdf(x.name)).entries()) {
      ai.textContent = `Reading ${i + 1}…`;
      try { await aiReadDoc(d, true); d.unsure = false; } catch (e) { if (/limit/i.test(e.message)) { toast(e.message); break; } }
      await sleep(4500);
    }
    await save('AI sorted what it could ✨'); render();
  };
});


// ---------------------------------------------------------------- DUPLICATES (same document, different names)
const DUP_TYPES = new Set(['passport', 'emirates_id', 'visa', 'aadhaar', 'pan', 'voter_id', 'driving_license', 'birth_certificate', 'marriage_certificate', 'ration_card', 'vehicle_registration', 'vehicle_insurance', 'health_insurance', 'tenancy', 'property_tax']);
function dupGroups() {
  const dismissed = new Set(vault.dupDismissed || []);
  const groups = []; const seen = new Set();
  const add = (kind, docs, why) => {
    const key = kind + ':' + docs.map((d) => d.id).sort().join(',');
    if (docs.length < 2 || dismissed.has(key) || seen.has(key)) return;
    seen.add(key); groups.push({ key, kind, why, docs });
  };
  const by = (fn) => { const m = new Map(); for (const d of vault.docs) { const k = fn(d); if (!k) continue; if (!m.has(k)) m.set(k, []); m.get(k).push(d); } return [...m.values()]; };
  for (const g of by((d) => d.hash && 'h' + d.hash)) add('exact', g, 'Exactly the same file');
  for (const g of by((d) => d.number && d.number.replace(/\W/g, '').length >= 5 && (d.type + '|' + d.number.replace(/\W/g, '').toUpperCase()))) add('number', g, 'Same document number');
  for (const g of by((d) => DUP_TYPES.has(d.type) && d.personId && stat(d) !== 'old' && [d.personId, d.type, d.country, d.vehicle, d.property, d.expiryDate || d.year].join('|'))) add('maybe', g, 'Same person, type and year');
  return groups;
}

route('dupes', async () => {
  const gs = dupGroups();
  const label = { exact: '🟥 Exact copy', number: '🟧 Same number', maybe: '🟨 Possible repeat' };
  app.innerHTML = `<div class="top"><button class="iconbtn" onclick="history.back()">‹</button><div class="grow"><b style="font-size:20px">Possible duplicates</b><div class="small muted">${gs.length} group${gs.length === 1 ? '' : 's'} to check</div></div></div>
    ${gs.length ? '' : '<div class="empty"><div class="e">✨</div>No duplicates found.</div>'}
    <div class="list">${gs.map((g, gi) => `<div class="card" data-g="${gi}"><div class="row"><b class="grow">${label[g.kind]}</b><span class="tiny muted">${esc(g.why)}</span></div>
      <div class="list" style="margin:8px 0">${g.docs.map((d) => `<div class="doc" data-doc="${esc(d.id)}"><div class="thumb" data-thumb="${esc(d.itemId || '')}" data-name="${esc(d.name)}">${docIcon(d)}</div><div class="grow"><div class="t">${esc(d.title)}</div><div class="s">${esc(extOf(d.name).slice(1).toUpperCase())} · ${d.size ? Math.round(d.size / 1024) + ' KB' : ''} · ${esc((d.source?.path || d.path || '').split('/').slice(-2).join('/'))}</div></div><button class="share" data-del="${esc(d.id)}" title="Remove this copy">🗑</button></div>`).join('')}</div>
      <div class="btns"><button class="btn light grow" data-keep="${gi}">Keep all – not duplicates</button>${g.docs.every((d) => isImg(d.name) || isPdf(d.name)) ? `<button class="btn ghost grow" data-merge="${gi}">📚 Merge into one PDF</button>` : ''}</div></div>`).join('')}</div>`;
  app.querySelectorAll('[data-doc]').forEach((el) => (el.onclick = (e) => { if (!e.target.closest('[data-del]')) openDoc(el.dataset.doc); }));
  lazyThumbs(app);
  app.querySelectorAll('[data-keep]').forEach((b) => (b.onclick = async () => { (vault.dupDismissed ||= []).push(gs[+b.dataset.keep].key); await save('Marked as not duplicates'); render(); }));
  app.querySelectorAll('[data-del]').forEach((b) => (b.onclick = async (e) => {
    e.stopPropagation();
    const d = vault.docs.find((x) => x.id === b.dataset.del);
    if (!confirm(`Remove "${d.title}" from Vaulty?\n\nOnly this copy in Apps › Vaulty goes to the OneDrive recycle bin. Your original folder is not touched.`)) return;
    try { if (d.itemId) await OD.deleteItem(d.itemId); } catch (err) { if (err.status !== 404) return toast(err.message); }
    vault.docs = vault.docs.filter((x) => x !== d); (vault.deleted ||= []).push(d.id); bag.delete(d.id);
    await save('Removed'); render();
  }));
  app.querySelectorAll('[data-merge]').forEach((b) => (b.onclick = async () => {
    const g = gs[+b.dataset.merge];
    const docs = [...g.docs].sort((x, y) => (/front|_a\b| a\./i.test(y.name) ? 1 : 0) - (/front|_a\b| a\./i.test(x.name) ? 1 : 0) || x.name.localeCompare(y.name));
    if (docs.some((d) => d.locked && !d.pdfPassword)) return toast('Unlock the password-protected PDF first');
    b.disabled = true; b.textContent = 'Merging…';
    try {
      const pages = [];
      for (const d of docs) pages.push(...(await toPages(await OD.getBlob(d.itemId), d.name, d.pdfPassword)));
      const base = docs[0];
      const pdf = new File([await pagesToPdf(pages)], safeName(base.title.replace(/ \((front|back|\d+ of \d+)\)/ig, '')) + '.pdf', { type: 'application/pdf' });
      const folder = (base.path || '').split('/').slice(0, -1).join('/') || folderFor({ ...base, vehicle: base.vehicle ? { name: base.vehicle } : null }, base.personId);
      const it = await OD.upload(`${folder}/${pdf.name}`, pdf);
      const nd = { ...base, id: uid(), itemId: it.id, name: it.name, path: `${folder}/${it.name}`, size: pdf.size, hash: it.file?.hashes?.quickXorHash || '', title: pdf.name.replace(/\.pdf$/, ''), locked: false, pdfPassword: undefined, added: new Date().toISOString(), updated: new Date().toISOString() };
      vault.docs.push(nd);
      if (confirm(`Merged into "${nd.title}" (${pages.length} pages).\n\nRemove the ${docs.length} separate copies from Vaulty now?`)) {
        for (const d of docs) { try { await OD.deleteItem(d.itemId); } catch {} vault.docs = vault.docs.filter((x) => x !== d); (vault.deleted ||= []).push(d.id); }
      } else (vault.dupDismissed ||= []).push(g.key);
      await save('Merged 📚'); render();
    } catch (err) { toast(err.message); b.disabled = false; b.textContent = '📚 Merge into one PDF'; }
  }));
});


// ---------------------------------------------------------------- MATCH DOCUMENTS TO PEOPLE
/** Merge a family setup file into the current members (keeps members you created, matched by first name). */
function mergeSetup(setup) {
  const first = (n) => normalize((n || '').split(' (')[0]).split(' ')[0];
  for (const sp of setup.people || []) {
    const ex = vault.people.find((p) => p.id === sp.id || first(p.name) === first(sp.name) || (sp.relation === 'self' && p.relation === 'self'));
    if (ex) { ex.aliases = [...new Set([...(ex.aliases || []), ...(sp.aliases || [])])]; ex.relation ||= sp.relation; if (!ex.color || ex.color === '#94a3b8') ex.color = sp.color; if (ex.name === 'Me' || ex.name.split(' ').length < sp.name.split(' ').length) ex.name = sp.name; }
    else vault.people.push({ ...sp });
  }
  vault.settings ||= {};
  if (setup.rules) vault.settings.rules = { ...(vault.settings.rules || {}), ...setup.rules };
  if (setup.sourceFolder) { vault.settings.sourceFolder = setup.sourceFolder; LS.set('sourceFolder', setup.sourceFolder); }
}

/** Re-read every document's original file & folder name and put it with the right person (moves the file too). */
async function rematchPeople() {
  const changes = [];
  for (const d of vault.docs) {
    if (d.personLocked) continue;
    const path = d.source?.path || d.path || d.name;
    const pid = detectPerson(path, vault.people) || null;
    const personal = !['vehicle', 'property', 'purchases', 'travel', 'finance'].includes(d.category) || ['passport', 'emirates_id', 'visa', 'driving_license', 'aadhaar', 'pan', 'bank_statement', 'salary_certificate'].includes(d.type);
    const want = pid && personal ? pid : d.category === 'vehicle' || d.category === 'property' ? (pid && personal ? pid : null) : pid;
    if ((want || null) !== (d.personId || null)) changes.push({ d, pid: want });
  }
  if (!changes.length) return toast('Everyone already has their documents ✔︎');
  const counts = {};
  changes.forEach((c) => { const n = person(c.pid)?.name || 'Household'; counts[n] = (counts[n] || 0) + 1; });
  const s = sheet(`<b style="font-size:19px">Match documents to people</b><p class="small muted">${changes.length} documents will move to their owner's folder (and get clearer names):</p>
    <table class="mini">${Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${v}</td></tr>`).join('')}</table>
    <div class="progress" style="margin:12px 0;display:none" id="rm_p"><i style="width:0"></i></div>
    <button class="btn block" id="rm_go">Move ${changes.length} documents</button>`);
  s.querySelector('#rm_go').onclick = async (e) => {
    e.target.disabled = true; s.querySelector('#rm_p').style.display = 'block';
    let n = 0; const q = [...changes];
    const work = async () => {
      while (q.length) {
        const { d, pid } = q.shift();
        d.personId = pid; d.updated = new Date().toISOString(); d.unsure = d.unsure && !pid ? d.unsure : false;
        if (!d.titleLocked) d.title = titleFor(d.source?.path || d.name, { ...d, vehicle: d.vehicle }, pid);
        try {
          const it = await OD.relocate(d.itemId, folderFor({ ...d, vehicle: d.vehicle ? { name: d.vehicle } : null, old: stat(d) === 'old' || d.old }, pid), d.titleLocked ? undefined : safeName(d.title) + extOf(d.name));
          d.name = it.name;
        } catch (err) { console.warn(err); }
        n++; s.querySelector('#rm_p i').style.width = Math.round(n / changes.length * 100) + '%'; e.target.textContent = `Moving ${n} / ${changes.length}…`;
        if (n % 40 === 0) await save();
      }
    };
    await Promise.all([work(), work(), work(), work()]);
    await save('Documents matched to people 👨‍👩‍👧‍👦'); s.close(); render();
  };
}


/** Delete documents from Vaulty (copies go to the OneDrive recycle bin; your original folder is untouched). */
async function deleteDocs(docs) {
  if (!docs.length) return false;
  const msg = docs.length === 1 ? `Delete "${docs[0].title}"?` : `Delete ${docs.length} documents?`;
  if (!confirm(`${msg}\n\nThey go to your OneDrive recycle bin (you can restore them from there for a while). Your original OneDrive folder is not touched.`)) return false;
  let n = 0;
  for (const d of docs) {
    try { if (d.itemId) await OD.deleteItem(d.itemId); } catch (e) { if (e.status !== 404) { toast(`Could not delete ${d.title}: ${e.message}`); continue; } }
    vault.docs = vault.docs.filter((x) => x.id !== d.id); (vault.deleted ||= []).push(d.id); bag.delete(d.id); n++;
  }
  LS.set('bag', [...bag]);
  await save(`${n} deleted 🗑`); render();
  return true;
}




// ---------------------------------------------------------------- READ DOCUMENT CONTENTS (on the phone)
/** Read one document's contents and update what Vaulty knows about it. Returns true if something changed. */
async function readContent(d, onStatus) {
  if (!d.itemId || !(isImg(d.name) || isPdf(d.name)) || (d.size || 0) > 30 * 1048576) return false;
  if (d.locked && !d.pdfPassword) return false;
  const blob = await OD.getBlob(d.itemId);
  const { text, method } = await readText(blob, d.name, { password: d.pdfPassword, onStatus });
  const u = understand(text, vault.people);
  const before = JSON.stringify([d.type, d.category, d.personId, d.country, d.title, d.expiryDate]);
  if (u.type && !d.typeLocked) { d.type = u.type; d.category = TYPES[u.type]?.cat || d.category; }
  if (u.country && !d.countryLocked) d.country = u.country;
  if (u.personId && !d.personLocked && !['vehicle', 'property'].includes(d.category)) d.personId = u.personId;
  if (u.number && !d.number) d.number = u.number;
  if (u.expiryDate && !d.expiryLocked) d.expiryDate = u.expiryDate;
  if (u.issueDate && !d.issueDate) { d.issueDate = u.issueDate; d.year = +u.issueDate.slice(0, 4); }
  d.text = text.replace(/\s+/g, ' ').slice(0, 1500); // kept in your vault so search can find words inside documents
  d.content = { method, at: new Date().toISOString(), found: !!u.type, conf: u.confidence };
  if (u.type || u.personId) d.unsure = false;
  if (!d.titleLocked && (u.type || u.personId)) d.title = titleFor(d.source?.path || d.name, { ...d, vehicle: d.vehicle }, d.personId);
  d.updated = new Date().toISOString();
  return before !== JSON.stringify([d.type, d.category, d.personId, d.country, d.title, d.expiryDate]);
}

// ---------------------------------------------------------------- KEEP SCREEN ON
const awake = { n: 0, lock: null, video: null };
async function grabLock() { try { if (document.visibilityState === 'visible' && navigator.wakeLock && !awake.lock) { awake.lock = await navigator.wakeLock.request('screen'); awake.lock.addEventListener?.('release', () => { awake.lock = null; }); } } catch { awake.lock = null; } }
/** Keep the screen from switching off while long work runs (Wake Lock + silent-video fallback for iPhone). */
function keepAwake() {
  if (awake.n++ > 0) return;
  if (!awake.video) { const v = document.createElement('video'); v.src = 'keepawake.mp4'; v.muted = true; v.loop = true; v.playsInline = true; v.setAttribute('playsinline', ''); v.setAttribute('muted', ''); v.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0.01;pointer-events:none;bottom:0;left:0'; document.body.appendChild(v); awake.video = v; }
  awake.video.play().catch(() => {});
  grabLock();
}
function letSleep() {
  if (--awake.n > 0) return; awake.n = 0;
  try { awake.lock?.release(); } catch {} awake.lock = null;
  try { awake.video?.pause(); } catch {}
}
document.addEventListener('visibilitychange', () => { if (awake.n > 0 && document.visibilityState === 'visible') { grabLock(); awake.video?.play().catch(() => {}); } });

// ---------------------------------------------------------------- READ CONTENTS (runs behind, while you use the app)
const reading = { on: false, stop: false, n: 0, total: 0, changed: 0, current: '', t0: 0 };
function readBar() {
  let el = document.getElementById('readbar');
  if (!reading.on) { el?.remove(); return; }
  if (!el) { el = document.createElement('div'); el.id = 'readbar'; el.className = 'readbar'; document.body.appendChild(el); }
  el.classList.toggle('mini', !!LS.get('readbarMini'));
  const eta = reading.n ? Math.round(((Date.now() - reading.t0) / reading.n) * (reading.total - reading.n) / 60000) : null;
  el.innerHTML = `<div class="rb-ring" style="--p:${Math.round(reading.n / Math.max(1, reading.total) * 100)}"><span>📖</span></div>
    <div class="grow" style="min-width:0"><b>Reading ${reading.n} / ${reading.total}</b><div class="tiny" style="opacity:.75;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${reading.stop ? 'Pausing…' : `${reading.changed} improved${eta ? ' · ~' + eta + ' min left' : ''} · screen stays on`}</div></div>
    <button class="bag-clear" id="rb_min" title="Minimise">⌄</button><button class="bag-clear" id="rb_stop" title="Pause">⏸</button>`;
  el.querySelector('#rb_min').onclick = (e) => { e.stopPropagation(); LS.set('readbarMini', true); readBar(); };
  el.querySelector('.rb-ring').onclick = () => { if (LS.get('readbarMini')) { LS.set('readbarMini', false); readBar(); } };
  el.querySelector('#rb_stop').onclick = () => { reading.stop = true; LS.set('readingActive', false); readBar(); };
}
/** Read every document's contents (resumable, runs in the background of the app). Renames/moves files whose owner or type changed. */
async function readAllContents(onlyUnclear, quiet) {
  if (reading.on) return toast('Already reading – see the bar at the bottom');
  const todo = vault.docs.filter((d) => !d.content && d.itemId && (isImg(d.name) || isPdf(d.name)) && (!onlyUnclear || d.unsure || GENERIC_TITLE.test(d.title)) && d.type !== 'vehicle_photo' && d.type !== 'photo');
  if (!todo.length) { LS.set('readingActive', false); if (!quiet) toast('All documents have been read ✔︎'); return; }
  todo.sort((a, b) => (isPdf(b.name) - isPdf(a.name)) || (a.size || 0) - (b.size || 0)); // easy first
  Object.assign(reading, { on: true, stop: false, n: 0, total: todo.length, changed: 0, t0: Date.now() });
  LS.set('readingActive', true);
  keepAwake();
  if (!quiet) toast('📖 Reading in the background – keep using Vaulty. The screen will stay on.');
  readBar();
  try {
    for (const d of todo) {
      if (reading.stop) break;
      if (d.content) { reading.n++; continue; }
      const beforeFolder = folderFor({ ...d, vehicle: d.vehicle ? { name: d.vehicle } : null, old: stat(d) === 'old' }, d.personId), beforeName = d.name;
      reading.current = d.title;
      try {
        if (await readContent(d, () => {})) {
          reading.changed++;
          const folder = folderFor({ ...d, vehicle: d.vehicle ? { name: d.vehicle } : null, old: stat(d) === 'old' }, d.personId);
          const want = d.titleLocked ? undefined : safeName(d.title) + extOf(d.name);
          if (folder !== beforeFolder || (want && want !== beforeName)) { const it = await OD.relocate(d.itemId, folder, want).catch(() => null); if (it) { d.name = it.name || d.name; d.path = `${folder}/${d.name}`; } }
        }
      } catch (e) { d.content = { method: 'error', at: new Date().toISOString(), error: e.message }; }
      reading.n++; readBar();
      if (reading.n % 10 === 0) await save().catch(() => {});
    }
  } finally {
    const done = !reading.stop;
    reading.on = false; readBar(); letSleep(); stopReader();
    if (done) LS.set('readingActive', false);
    await save(`📖 Read ${reading.n} documents – ${reading.changed} improved${done ? '' : ' (paused – tap “Read documents” to continue)'}`).catch(() => {});
    if (!document.querySelector('.sheet-bg')) render();
  }
}

// ---------------------------------------------------------------- RE-SCAN EVERYTHING
const GENERIC_TITLE = /(^|– )(Document|Note|Receipt \/ Invoice|Application \/ Form)( – \d{4}.*)?$|^Family – /;
/** Re-read every document's original file/folder name with today's family, rules and names; fix owner, type, country, name and folder. */
async function rescanAll() {
  const rules = vault.settings?.rules || {};
  const plan = [];
  for (const d of vault.docs) {
    const path = d.source?.path || d.path || d.name;
    const c = classify({ path, size: d.size, modified: d.modified }, vault.people, rules);
    if (c.skip) continue;
    const n = { ...d };
    const fromContent = d.content?.found || d.ai?.at;
    if (!d.typeLocked && !fromContent) { n.type = c.type; n.category = c.category; }
    if (!d.personLocked && !(fromContent && d.personId)) n.personId = c.personId || d.personId || null;
    if (!d.countryLocked && !fromContent) n.country = c.country || d.country || '';
    n.vehicle = c.vehicle?.name || d.vehicle || null;
    n.property = n.category === 'property' ? propName(path) || d.property : d.property;
    n.year = d.issueDate ? +d.issueDate.slice(0, 4) : c.year || d.year;
    n.old = c.old;
    plan.push({ d, n, title: d.titleLocked ? d.title : (d.ai?.title_fixed && d.ai?.at ? d.title : titleFor(path, { ...n, vehicle: n.vehicle }, n.personId)), sortKey: (n.issueDate || n.expiryDate || n.year || '') + (d.modified || '') + path });
  }
  numberSeries(plan.filter((p) => !p.d.titleLocked));
  const changes = plan.filter((p) => p.title !== p.d.title || p.n.personId !== p.d.personId || p.n.category !== p.d.category || p.n.country !== p.d.country || p.n.type !== p.d.type || p.n.property !== p.d.property);
  const unclear = plan.filter((p) => GENERIC_TITLE.test(p.title) && (isImg(p.d.name) || isPdf(p.d.name)) && !p.d.private);
  const moved = changes.filter((p) => p.n.personId !== p.d.personId || p.n.category !== p.d.category || p.n.property !== p.d.property).length;
  const s = sheet(`<b style="font-size:19px">🔍 Re-scan all documents</b>
    <p class="small muted">Using your family members, nicknames and rules as they are now.</p>
    <table class="mini"><tr><td>Documents checked</td><td>${plan.length}</td></tr><tr><td>Get a better name</td><td>${changes.filter((p) => p.title !== p.d.title).length}</td></tr><tr><td>Move to the right person / folder</td><td>${moved}</td></tr><tr><td>Still unclear from the file name</td><td>${unclear.length}</td></tr></table>
    ${changes.length ? `<details class="card" style="margin-top:10px"><summary>Preview changes</summary><div class="list" style="margin-top:8px">${changes.slice(0, 40).map((p) => `<div class="small"><span class="muted">${esc(p.d.title)}</span><br>→ <b>${esc(p.title)}</b>${p.n.personId !== p.d.personId ? ` <span class="badge b-ok">${esc(person(p.n.personId)?.name.split(' ')[0] || 'Household')}</span>` : ''}</div>`).join('')}${changes.length > 40 ? `<p class="small muted">…and ${changes.length - 40} more</p>` : ''}</div></details>` : ''}
    <div class="progress" style="margin:12px 0;display:none" id="rs_p"><i style="width:0"></i></div>
    ${changes.length ? `<button class="btn block" id="rs_go">Apply ${changes.length} changes</button>` : '<p class="small">✔︎ Names and folders already match.</p>'}
    ${unclear.length ? `<div class="note" style="margin-top:10px">🤔 <b>${unclear.length} documents</b> have names like “20251113065506.pdf” – the file name says nothing. Vaulty can look <b>inside</b> them to see what they are.</div>
      <button class="btn block" id="rs_read" style="margin-top:6px">📖 Read them on this device (private)</button>
      ${AI.aiEnabled() ? `<button class="btn ghost block" id="rs_ai" style="margin-top:6px">✨ Or read with AI</button>` : ''}` : ''}
    <button class="btn ghost block" id="rs_all" style="margin-top:10px">📖 Read ALL documents' contents</button>`);
  const rr = s.querySelector('#rs_read'); if (rr) rr.onclick = () => { s.close(); readAllContents(true); };
  s.querySelector('#rs_all').onclick = () => { s.close(); readAllContents(false); };
  const go = s.querySelector('#rs_go');
  if (go) go.onclick = async () => {
    go.disabled = true; s.querySelector('#rs_p').style.display = 'block';
    let n = 0; const q = [...changes];
    const work = async () => {
      while (q.length) {
        const p = q.shift(); const d = p.d;
        const moveFolder = p.n.personId !== d.personId || p.n.category !== d.category || p.n.property !== d.property || p.n.vehicle !== d.vehicle;
        Object.assign(d, { type: p.n.type, category: p.n.category, personId: p.n.personId, country: p.n.country, vehicle: p.n.vehicle, property: p.n.property, year: p.n.year, title: p.title, updated: new Date().toISOString() });
        d.unsure = isUnsure({ ...d, typeFromFolder: false }) && !d.personLocked;
        try {
          const wantName = safeName(d.title) + extOf(d.name);
          if (moveFolder || wantName !== d.name) {
            const folder = folderFor({ ...d, vehicle: d.vehicle ? { name: d.vehicle } : null, old: stat(d) === 'old' || d.old }, d.personId);
            const it = await OD.relocate(d.itemId, folder, wantName !== d.name ? wantName : undefined);
            d.name = it.name || d.name; d.path = `${folder}/${d.name}`;
          }
        } catch (err) { console.warn('rescan move', err); }
        n++; s.querySelector('#rs_p i').style.width = Math.round(n / changes.length * 100) + '%'; go.textContent = `Fixing ${n} / ${changes.length}…`;
        if (n % 40 === 0) await save();
      }
    };
    await Promise.all([work(), work(), work(), work()]);
    await save(`✨ ${n} documents fixed`); s.close(); render();
  };
  const ai = s.querySelector('#rs_ai');
  if (ai) ai.onclick = async () => {
    if (!LS.get('aiRead', false)) { if (!confirm('Reading documents sends each unclear file to the connected AI to read (with free Gemini, Google may use it to improve its products). Documents marked 🔒 Private are skipped. Continue?')) return; LS.set('aiRead', true); }
    ai.disabled = true; let n = 0;
    for (const p of unclear) {
      ai.textContent = `Reading ${++n} / ${unclear.length}… (keep the app open)`;
      try {
        const before = { personId: p.d.personId, category: p.d.category };
        await aiReadDoc(p.d, true);
        p.d.unsure = false;
        if (before.personId !== p.d.personId || before.category !== p.d.category) await OD.relocate(p.d.itemId, folderFor({ ...p.d, vehicle: p.d.vehicle ? { name: p.d.vehicle } : null }, p.d.personId)).catch(() => {});
      } catch (e) { if (/limit/i.test(e.message)) { toast('Free AI limit reached – waiting a minute…'); await sleep(60000); } }
      if (n % 10 === 0) await save();
      await sleep(4200);
    }
    await save('✨ Unclear documents named by AI'); s.close(); render();
  };
}

// ---------------------------------------------------------------- RENAME categories, properties, vehicles
/** Rename every vault folder called `oldName` (any depth under files/) to `newName`. */
async function renameFolders(oldName, newName, onTick = () => {}) {
  let n = 0;
  const walk = async (itemId, depth) => {
    const kids = await OD.listChildren(itemId);
    for (const k of kids) {
      if (!k.folder) continue;
      if (k.name.toLowerCase() === safeName(oldName).toLowerCase()) {
        try { await OD.patchItem(k.id, { name: safeName(newName) }); n++; onTick(n); } catch (e) { if (e.status === 409) toast(`A folder called ${newName} already exists in one place – left it as is`); }
      } else if (depth < 4) await walk(k.id, depth + 1);
    }
  };
  try { const files = await OD.itemByPath('files'); await walk(files.id, 0); } catch (e) { if (e.status !== 404) throw e; }
  return n;
}

async function renameCategory(cid) {
  const old = catLabel(cid);
  const nw = prompt(`Rename category "${old}" to:`, old);
  if (!nw || nw.trim() === old) return;
  const t = toastLoading(`Renaming folders to “${nw.trim()}”…`);
  try {
    const n = await renameFolders(old, nw.trim());
    vault.settings ||= {}; (vault.settings.labels ||= {})[cid] = nw.trim();
    for (const d of vault.docs) if (d.category === cid && d.path) d.path = d.path.replace('/' + safeName(old) + '/', '/' + safeName(nw.trim()) + '/');
    await save(`Renamed – ${n} folder${n === 1 ? '' : 's'} updated ✔︎`);
  } catch (e) { toast(e.message); }
  t.remove(); render();
}

/** Rename a property (e.g. "Kozhikode Shop") or a vehicle – updates its folder and the document names. */
async function renameGroup(kind, old) {
  const nw = (prompt(`Rename "${old}" to:`, old) || '').trim();
  if (!nw || nw === old) return null;
  const docs = vault.docs.filter((d) => (kind === 'vehicle' ? d.vehicle : d.property) === old);
  const t = toastLoading(`Renaming ${docs.length} documents…`);
  try {
    await renameFolders(old, nw);
    for (const d of docs) {
      if (kind === 'vehicle') d.vehicle = nw; else d.property = nw;
      if (d.path) d.path = d.path.replace('/' + safeName(old) + '/', '/' + safeName(nw) + '/');
      if (!d.titleLocked && d.title.startsWith(old)) { d.title = nw + d.title.slice(old.length); await renameFile(d, d.title).catch(() => {}); }
      d.updated = new Date().toISOString();
    }
    if (kind === 'property') { vault.settings ||= {}; vault.settings.rules ||= {}; vault.settings.rules.propertyNames ||= {}; for (const [k, v] of Object.entries(vault.settings.rules.propertyNames)) if (v === old) vault.settings.rules.propertyNames[k] = nw; }
    for (const r of vault.reminders || []) if (r.title.includes(old)) r.title = r.title.replace(old, nw);
    await save(`Renamed to ${nw} ✔︎`);
  } catch (e) { toast(e.message); }
  t.remove(); render();
  return nw;
}
function toastLoading(msg) { const t = document.createElement('div'); t.className = 'toast'; t.innerHTML = `<span class="spin"></span> ${esc(msg)}`; document.body.appendChild(t); return t; }

// ---------------------------------------------------------------- SHARE BAG (pick documents from anywhere, share together)
const bag = new Set(LS.get('bag', []));
function togglePick(id) {
  bag.has(id) ? bag.delete(id) : bag.add(id);
  LS.set('bag', [...bag]);
  document.querySelectorAll(`[data-pick="${CSS.escape(id)}"]`).forEach((el) => el.classList.toggle('picked', bag.has(id)));
  const d = vault.docs.find((x) => x.id === id); if (bag.has(id)) prefetch(d);
  drawBagBar();
}
function drawBagBar() {
  let bar = document.getElementById('bagbar');
  const ids = [...bag].filter((id) => vault?.docs.some((d) => d.id === id));
  if (!ids.length) { bar?.remove(); return; }
  if (!bar) { bar = document.createElement('div'); bar.id = 'bagbar'; bar.className = 'bagbar'; document.body.appendChild(bar); }
  bar.style.bottom = location.hash.startsWith('#/ask') ? 'calc(140px + var(--safe-b))' : '';
  bar.innerHTML = `<button class="bag-clear" title="Clear">✕</button><div class="grow"><b>🧺 ${ids.length} selected</b><div class="tiny">Tap icons to add more from any category</div></div><button class="btn" id="bagGo">Share / Delete</button>`;
  bar.querySelector('#bagGo').onclick = shareBag;
  bar.querySelector('.bag-clear').onclick = () => { bag.clear(); LS.set('bag', []); document.querySelectorAll('.picked').forEach((e) => e.classList.remove('picked')); drawBagBar(); };
}
async function shareBag() {
  const docs = [...bag].map((id) => vault.docs.find((d) => d.id === id)).filter(Boolean);
  docs.forEach(prefetch);
  const last = LS.get('bagFmt', 'original');
  const opts = [['original', '📄', 'Originals', 'as they are'], ['merge', '📚', 'One PDF', 'all merged'], ['pdf', '📕', 'Each as PDF', ''], ['jpg', '🖼️', 'Each as JPG', ''], ['jpg-small', '🪶', 'Small JPGs', 'for uploads'], ['png', '🧩', 'PNG', '']];
  const s = sheet(`<div class="row"><b style="font-size:19px" class="grow">Selected · ${docs.length}</b><button class="btn danger" id="bg_del">🗑 Delete</button><button class="btn light" id="bg_clear">Clear</button></div>
    <div class="list" style="margin:10px 0">${docs.map((d) => `<div class="doc"><div class="thumb">${docIcon(d)}</div><div class="grow"><div class="t">${esc(d.title)}</div><div class="s">${esc(person(d.personId)?.name || 'Household')} · ${extOf(d.name).slice(1).toUpperCase()}</div></div><button class="share" data-rm="${esc(d.id)}">✕</button></div>`).join('')}</div>
    <div class="addgrid" style="grid-template-columns:repeat(3,1fr)">${opts.map(([id, ic, l, h]) => `<button class="addopt" data-bf="${id}" style="${id === last ? 'box-shadow:0 0 0 3px var(--pri)' : ''}"><i>${ic}</i>${l}<small>${h}</small></button>`).join('')}</div>
    <div id="bg_out"></div>`);
  s.querySelectorAll('[data-rm]').forEach((b) => (b.onclick = () => { togglePick(b.dataset.rm); s.close(); if (bag.size) shareBag(); }));
  s.querySelector('#bg_del').onclick = async () => { if (await deleteDocs(docs)) { s.close(); drawBagBar(); } };
  s.querySelector('#bg_clear').onclick = () => { bag.clear(); LS.set('bag', []); drawBagBar(); s.close(); render(); };
  const out = s.querySelector('#bg_out');
  const prepare = async (fmt) => {
    LS.set('bagFmt', fmt);
    s.querySelectorAll('[data-bf]').forEach((b) => (b.style.boxShadow = b.dataset.bf === fmt ? '0 0 0 3px var(--pri)' : ''));
    const status = (m) => (out.innerHTML = `<p class="small muted"><span class="spin"></span> ${esc(m)}</p>`);
    try {
      let files = [];
      if (fmt === 'merge') {
        const pages = [];
        for (const [i, d] of docs.entries()) { status(`Adding ${i + 1} of ${docs.length}: ${d.title}`); pages.push(...(await toPages(await OD.getBlob(d.itemId), d.name, d.pdfPassword))); }
        status('Building PDF…');
        const names = [...new Set(docs.map((d) => firstName(d.personId)).filter(Boolean))].join(' & ');
        files = [new File([await pagesToPdf(pages)], safeName(`${names || 'Documents'} – ${docs.length} documents – ${todayStr()}`) + '.pdf', { type: 'application/pdf' })];
      } else {
        for (const [i, d] of docs.entries()) {
          status(`Preparing ${i + 1} of ${docs.length}: ${d.title}`);
          const blob = await OD.getBlob(d.itemId);
          const f = canConvert(blob, d.name) || fmt === 'original' ? fmt : 'original';
          files.push(...(await convertForShare(blob, safeName(d.title) + extOf(d.name), d.locked && !d.pdfPassword ? 'original' : f, undefined, d.pdfPassword)));
        }
      }
      const mb = files.reduce((n, f) => n + f.size, 0) / 1048576;
      out.innerHTML = `<p class="small muted">${files.length} file${files.length > 1 ? 's' : ''} · ${mb.toFixed(1)} MB ready</p><div class="btns"><button class="btn grow" id="bg_go">⤴︎ Share all</button><button class="btn ghost" id="bg_dl">⬇︎ Save</button></div>`;
      out.querySelector('#bg_go').onclick = async () => {
        if (navigator.canShare?.({ files })) { try { await navigator.share({ files }); s.close(); } catch (e) { if (e.name !== 'AbortError') toast(e.message); } }
        else { files.forEach(downloadFile); }
      };
      out.querySelector('#bg_dl').onclick = () => files.forEach(downloadFile);
    } catch (e) { out.innerHTML = `<div class="note">${esc(e.message)}</div>`; }
  };
  s.querySelectorAll('[data-bf]').forEach((b) => (b.onclick = () => prepare(b.dataset.bf)));
  prepare(last);
}

// ---------------------------------------------------------------- HOME
const CARD_GRAD = { passport: 'g1', emirates_id: 'g2', visa: 'g3', driving_license: 'g4', aadhaar: 'g6', pan: 'g5' };
function vcard(d) {
  const s = stat(d), n = daysLeft(d);
  const no = d.number && !d.private ? '•••• ' + esc(d.number.replace(/\W/g, '').slice(-4)) : '';
  const st = s === 'expired' ? 'Expired' : s === 'expiring' ? (n != null ? n + ' days left' : 'Expiring') : '';
  return `<button class="vcard ${CARD_GRAD[d.type] || 'g1'}" data-doc="${esc(d.id)}">${st ? `<span class="st">${st}</span>` : ''}
    <span class="ty">${esc(TYPES[d.type]?.label || 'Document')}</span>
    <span class="nm">${d.expiryDate ? 'Exp ' + esc(fmtDate(d.expiryDate)) : esc(d.year || d.title)}</span>
    <span class="ft"><span class="no">${no || esc((person(d.personId)?.name || '').split(' ')[0])}</span><span class="fl">${flagOf(d.country) || ''}</span></span></button>`;
}
route('home', async () => {
  const me = self();
  const hr = new Date().getHours();
  const greet = hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
  const live = vault.docs.filter((d) => stat(d) !== 'old');
  const KEY = ['passport', 'emirates_id', 'visa', 'driving_license', 'health_insurance', 'vehicle_registration', 'vehicle_insurance', 'tenancy'];
  const attention = live.filter((d) => KEY.includes(d.type) && ['expired', 'expiring'].includes(stat(d)))
    .sort((a, b) => (a.expiryDate || '').localeCompare(b.expiryDate || ''));
  const noExpiry = live.filter((d) => ['passport', 'emirates_id', 'visa', 'driving_license'].includes(d.type) && !d.expiryDate && !d.superseded && !muted(d)).length;
  const quick = me ? ['passport', 'emirates_id', 'visa', 'driving_license', 'aadhaar', 'pan']
    .map((t) => vault.docs.filter((d) => d.personId === me.id && d.type === t && stat(d) !== 'old').sort((a, b) => (b.expiryDate || b.year || '').toString().localeCompare((a.expiryDate || a.year || '').toString()))[0]).filter(Boolean) : [];
  const counts = Object.fromEntries(CATEGORIES.map((c) => [c.id, vault.docs.filter((d) => d.category === c.id).length]));
  const recent = [...vault.docs].sort((a, b) => (b.added || '').localeCompare(a.added || '')).slice(0, 5);

  app.innerHTML = `
  <div class="hello">${me ? `<button class="person" style="width:auto" onclick="location.hash='#/browse/person/${esc(me.id)}'">${avatar(me)}</button>` : '<div class="logo">V</div>'}<div class="grow"><div class="w">${greet},</div><b>${me ? esc(me.name.split(' (')[0]) : 'Vaulty'}</b></div>
    <button class="iconbtn" id="refBtn" title="Refresh"><svg viewBox="0 0 24 24" class="ico"><path d="M21 12a9 9 0 1 1-2.6-6.4L21 8"/><path d="M21 3v5h-5"/></svg></button>
    <button class="iconbtn" onclick="location.hash='#/reminders'" title="Reminders" style="position:relative"><svg viewBox="0 0 24 24" class="ico"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/></svg>${upcoming(30).length ? `<span style="position:absolute;top:2px;right:2px;background:var(--red);color:#fff;border-radius:9px;font-size:10.5px;padding:0 5px;font-weight:800;line-height:16px">${upcoming(30).length}</span>` : ''}</button></div>
  <div class="home-top"><div class="balance"><div><div class="k">Your vault</div><div class="v">${vault.docs.filter((d) => stat(d) !== 'old').length.toLocaleString()}<span style="font-size:17px;font-weight:600;color:var(--muted);letter-spacing:0"> documents</span></div><div class="k" style="margin-top:2px">${attention.length ? `<span style="color:var(--amber)">● ${attention.length} need attention</span>` : '<span style="color:#34c759">●</span> All up to date'}</div></div>
    <button class="addm" id="addBtn"><i>+</i>Add document</button></div>
  <div class="search"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input id="q" placeholder="Search… passport, ആധാർ, car insurance" enterkeyhint="search"></div></div>
  <div id="sres"></div>
  ${quick.length ? `<h2>Your cards <button class="pill" onclick="location.hash='#/browse/person/${esc(me.id)}'">All mine ›</button></h2><div class="vcards">${quick.map(vcard).join('')}</div>` : ''}
  <h2>Family</h2>
  <div class="people"><button class="person add" onclick="location.hash='#/more/family'"><div class="av">+</div><span>Add</span></button>${vault.people.map((p) => `<button class="person" onclick="location.hash='#/browse/person/${esc(p.id)}'">${avatar(p)}<span>${esc(p.name.split(' (')[0].split(' ')[0])}</span></button>`).join('')}
    <button class="person" onclick="location.hash='#/browse/person/_none'"><div class="av" style="background:#94a3b8">🏠</div><span>Household</span></button></div>
  <div class="chips"><button class="chip" data-quick="scan">📄 Scan</button><button class="chip" data-quick="upload">📎 Upload</button><button class="chip" data-quick="paste">📋 Paste</button></div>
  ${vault.docs.length === 0 ? `<div class="card" style="margin-top:14px"><b>Let's fill your vault 📥</b><p class="small muted">Copy your existing OneDrive documents into Vaulty. Your original folder stays exactly as it is.</p><a class="btn" href="#/import">Import my documents</a></div>` : ''}
  ${(() => { const up = upcoming(60); return up.length || noExpiry ? `<h2>Coming up <small onclick="location.hash='#/reminders'">All reminders ›</small></h2><div class="list">${up.slice(0, 5).map(upRow).join('')}</div>
    ${noExpiry ? `<button class="alert teal" style="width:100%;margin-top:8px" onclick="location.hash='#/browse/expiry'"><b>${noExpiry} key documents have no expiry date</b><span class="small">Add them so Vaulty can remind you</span></button>` : ''}` : `<h2>Coming up <small onclick="location.hash='#/reminders'">Reminders ›</small></h2><p class="small muted">No expiries or taxes due in the next 60 days 🎉</p>`; })()}
  <h2>Categories</h2>
  <div class="grid">${CATEGORIES.filter((c) => counts[c.id]).map((c) => `<button class="cat" onclick="location.hash='#/browse/cat/${c.id}'"><span class="ic">${c.icon}</span><b>${esc(catLabel(c.id))}</b><span class="ml">${esc(c.ml)}</span><span class="n">${counts[c.id]} files</span></button>`).join('')}</div>
  ${recent.length ? `<h2>Recently added</h2><div class="list">${recent.map((d) => docRow(d)).join('')}</div>` : ''}
  <p class="tiny muted" style="text-align:center;margin-top:26px">${vault.docs.length} documents · stored in your OneDrive › Apps › Vaulty${vault._offline ? ' · offline copy' : ''}</p>`;
  wireDocs(); wireUp();
  quick.slice(0, 3).forEach(prefetch);
  $('#addBtn').onclick = () => addDocument();
  const hrs = $('#homeRescan'); if (hrs) hrs.onclick = rescanAll;
  const hrd = $('#homeRead'); if (hrd) hrd.onclick = () => readAllContents(false);
  $('#refBtn').onclick = (e) => refreshVault(e.currentTarget);
  app.querySelectorAll('[data-quick]').forEach((b) => (b.onclick = async () => {
    if (b.dataset.quick === 'scan') { const f = await openScanner(); if (f) addDocument([f]); }
    else if (b.dataset.quick === 'paste') { const f = await pasteFiles(); if (f.length) addDocument(f); }
    else addDocument();
  }));
  const q = $('#q');
  q.oninput = () => {
    const v = q.value.trim();
    const box = $('#sres');
    if (!v) { box.innerHTML = ''; return; }
    const all = localSearch(v); const res = all.slice(0, 25);
    if (all.askRelation && !q.dataset.asked) { q.dataset.asked = '1'; askWho(all.askRelation).then(() => q.oninput()); }
    box.innerHTML = res.length ? `<div class="list">${res.map((d) => docRow(d)).join('')}</div>` : `<p class="muted small">Nothing found. Try <a href="#/ask">Ask ✨</a>.</p>`;
    wireDocs(box);
  };
});

// ---------------------------------------------------------------- local search (no AI)
function lev(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 9;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length][b.length];
}
const near = (w, x) => w === x || (w.length > 3 && x.startsWith(w)) || (w.length >= 5 && x.length >= 5 && lev(w, x) <= (w.length >= 8 ? 2 : 1));

/** Search without AI. Understands "wife's", plurals, small typos, Malayalam words. Returns docs; sets .askRelation when e.g. no one is marked as wife. */
function localSearch(q, { includeOld = false } = {}) {
  const words = normalize(q).replace(/['’`]s\b/g, '').replace(/['’`]/g, '').split(/[\s,.?!]+/).filter((w) => w.length > 1)
    .map((w) => (w.length > 4 && w.endsWith('s') && !/ss$/.test(w) ? [w, w.slice(0, -1)] : [w])).flat();
  const out = []; out.askRelation = null;
  if (!words.length) return out;
  let personIds = new Set(), types = new Set(), cats = new Set(), countries = new Set();
  const synWords = Object.entries(SYNONYMS).map(([t, ws]) => [t, ws.flatMap((x) => normalize(x).split(' ').length > 1 ? [normalize(x), ...normalize(x).split(' ').filter((p) => p.length > 3)] : [normalize(x)])]);
  for (const w of words) {
    for (const [rel, ws] of Object.entries(RELATION_WORDS)) if (ws.some((x) => x === w)) {
      const ps = vault.people.filter((p) => p.relation === rel);
      if (ps.length) ps.forEach((p) => personIds.add(p.id)); else out.askRelation = rel;
    }
    for (const [cc, ws] of Object.entries(COUNTRY_SEARCH)) if (ws.some((x) => near(w, normalize(x)))) countries.add(cc);
    if (/^(kids?|children|child|makkal|മക്കൾ|pillers?|kuttikal|കുട്ടികൾ)$/.test(w)) { const ks = vault.people.filter((p) => ['daughter', 'son'].includes(p.relation)); if (ks.length) ks.forEach((p) => personIds.add(p.id)); else out.askRelation = 'kids'; }
    for (const p of vault.people) if ([p.name, ...(p.aliases || [])].some((a) => normalize(a).split(' ').some((x) => x.length > 2 && near(w, x)))) personIds.add(p.id);
    for (const [t, ws] of synWords) if (ws.some((x) => near(w, x))) { if (TYPES[t]) types.add(t); else cats.add(t); }
  }
  // "my wife's…" – "my" is just possessive when a relative is named
  const selfIds = vault.people.filter((p) => p.relation === 'self').map((p) => p.id);
  if (personIds.size > 1 && [...personIds].some((id) => !selfIds.includes(id)) && !words.some((w) => near(w, normalize(self()?.name || '').split(' ')[0] || '~'))) selfIds.forEach((id) => personIds.delete(id));
  out.personFilter = personIds.size === 1 ? [...personIds][0] : null;
  if (types.has('emirates_id') && types.has('visa') && !words.some((w) => near(w, 'visa'))) types.delete('visa');
  const scored = vault.docs.map((d) => {
    const p = person(d.personId);
    const hay = normalize([d.title, d.name, TYPES[d.type]?.label, catLabel(d.category), d.vehicle, d.property, d.number, p?.name, d.year, d.ai?.summary_en, d.ai?.summary_ml, d.notes, d.text].join(' '));
    let s = 0;
    for (const w of words) if (hay.includes(w)) s += 2;
    if (personIds.size) s += personIds.has(d.personId) ? 4 : -3;
    if (types.size && types.has(d.type)) s += 5;
    if (cats.size && cats.has(d.category)) s += 3;
    if (!includeOld && stat(d) === 'old') s -= 2.5;
    if (stat(d) === 'expired') s -= 1;
    return [s, d];
  }).filter(([s]) => s >= 2);
  let strict = scored.filter(([, d]) => (!types.size || types.has(d.type) || cats.has(d.category)) && (!personIds.size || personIds.has(d.personId)) && (!countries.size || countries.has(d.country)));
  if (countries.size && !types.size && !cats.size) strict = vault.docs.filter((d) => countries.has(d.country) && (!personIds.size || personIds.has(d.personId))).map((d) => [5, d]);
  // asked about one person's document type → show only current copies unless they asked for old ones
  if (!includeOld && !words.some((w) => /^(old|archive|archived|previous|pazhaya)$/.test(w))) { const cur = strict.filter(([, d]) => stat(d) !== 'old'); if (cur.length) strict = cur; }
  const final = (strict.length ? strict : out.askRelation ? [] : scored).sort((a, b) => b[0] - a[0] || String(b[1].expiryDate || b[1].year || '').localeCompare(String(a[1].expiryDate || a[1].year || '')));
  out.push(...final.map(([, d]) => d));
  return out;
}

/** Ask once who "wife"/"daughter"/… is, and remember it. */
function askWho(rel) {
  if (rel === 'kids') return new Promise((resolve) => {
    const s = sheet(`<b style="font-size:19px">Who are your children?</b><p class="small muted">Tap Daughter or Son for each – Vaulty remembers it.</p>
      <div class="list">${vault.people.filter((p) => p.relation !== 'self').map((p) => `<div class="folder">${avatar(p)}<div class="grow"><b>${esc(p.name)}</b></div><button class="chip" data-kid="${esc(p.id)}" data-r="daughter">Daughter</button><button class="chip" data-kid="${esc(p.id)}" data-r="son">Son</button></div>`).join('')}</div>
      <button class="btn block" id="kid_ok" style="margin-top:10px">Done</button>`);
    const pick = {};
    s.querySelectorAll('[data-kid]').forEach((b) => (b.onclick = () => { pick[b.dataset.kid] = pick[b.dataset.kid] === b.dataset.r ? null : b.dataset.r; s.querySelectorAll(`[data-kid="${CSS.escape(b.dataset.kid)}"]`).forEach((x) => x.classList.toggle('on', pick[b.dataset.kid] === x.dataset.r)); }));
    s.querySelector('#kid_ok').onclick = async () => { let n = 0; for (const [id, r] of Object.entries(pick)) if (r) { person(id).relation = r; n++; } await save('Remembered ✔︎'); s.close(); resolve(n > 0); };
  });
  return new Promise((resolve) => {
    const label = { self: 'you', wife: 'your wife', husband: 'your husband', daughter: 'your daughter', son: 'your son', father: 'your father (Uppa)', mother: 'your mother (Umma)' }[rel] || rel;
    const multi = ['daughter', 'son'].includes(rel);
    const s = sheet(`<b style="font-size:19px">Who is ${esc(label)}?</b><p class="small muted">Tap ${multi ? 'everyone who is' : 'the person'} – Vaulty remembers it.</p>
      <div class="list">${vault.people.map((p) => `<button class="folder" data-who="${esc(p.id)}">${avatar(p)}<div class="grow"><b>${esc(p.name)}</b><div class="small muted">${esc(p.relation || '')}</div></div><span data-tick></span></button>`).join('')}</div>
      ${multi ? '<button class="btn block" id="who_ok" style="margin-top:10px">Done</button>' : ''}`);
    const chosen = new Set();
    const finish = async () => { vault.people.forEach((p) => { if (chosen.has(p.id)) p.relation = rel; }); await save('Remembered ✔︎'); s.close(); resolve(chosen.size > 0); };
    s.querySelectorAll('[data-who]').forEach((b) => (b.onclick = () => { if (multi) { chosen.has(b.dataset.who) ? chosen.delete(b.dataset.who) : chosen.add(b.dataset.who); b.querySelector('[data-tick]').textContent = chosen.has(b.dataset.who) ? '✓' : ''; } else { chosen.add(b.dataset.who); finish(); } }));
    const ok = s.querySelector('#who_ok'); if (ok) ok.onclick = finish;
  });
}

// ---------------------------------------------------------------- BROWSE
route('browse', async (kind, arg, arg2) => {
  if (kind === 'person') return browsePerson(arg, arg2);
  if (kind === 'cat') return browseCat(arg, arg2);
  if (kind === 'folder') return browseFolder(arg);
  if (kind === 'expiry') return browseExpiry();
  if (kind === 'archive') return browseArchive(arg, arg2);
  if (kind === 'country') return browseCountry(arg, arg2);
  const m = state.browseMode;
  app.innerHTML = `<div class="top"><h1 class="grow">Browse</h1><button class="iconbtn" id="refB">🔄</button></div>
   <div class="seg"><button data-m="people" class="${m === 'people' ? 'on' : ''}">👨‍👩‍👧‍👦 People</button><button data-m="cats" class="${m === 'cats' ? 'on' : ''}">🗂️ Categories</button><button data-m="countries" class="${m === 'countries' ? 'on' : ''}">🌍 Countries</button><button data-m="folders" class="${m === 'folders' ? 'on' : ''}">📁 Folders</button></div>
   <div id="bb"></div>
   ${vault.docs.some((d) => stat(d) === 'old') ? `<button class="folder" style="margin-top:14px" onclick="location.hash='#/browse/archive'"><span style="font-size:24px">🗄️</span><div class="grow"><b>Archive</b><div class="small muted">${vault.docs.filter((d) => stat(d) === 'old').length} older copies, kept out of the way</div></div>›</button>` : ''}`;
  app.querySelectorAll('.seg button').forEach((b) => (b.onclick = () => { state.browseMode = b.dataset.m; LS.set('browseMode', b.dataset.m); render(); }));
  $('#refB').onclick = (e) => refreshVault(e.currentTarget);
  const bb = $('#bb');
  if (m === 'people') {
    bb.innerHTML = `<div class="list">${[...vault.people, { id: '_none', name: 'Household / shared', color: '#94a3b8', relation: 'house, cars, bills' }].map((p) => {
      const n = vault.docs.filter((d) => (d.personId || '_none') === p.id).length;
      return `<button class="folder" onclick="location.hash='#/browse/person/${esc(p.id)}'">${avatar(p)}<div class="grow"><b>${esc(p.name)}</b><div class="small muted">${esc(p.relation || '')} · ${n} files</div></div>›</button>`;
    }).join('')}</div>`;
  } else if (m === 'cats') {
    bb.innerHTML = `<div class="list">${CATEGORIES.map((c) => { const n = vault.docs.filter((d) => d.category === c.id).length; return n ? `<button class="folder" onclick="location.hash='#/browse/cat/${c.id}'"><span style="font-size:26px">${c.icon}</span><div class="grow"><b>${esc(catLabel(c.id))}</b><div class="small muted">${esc(c.ml)} · ${n} files</div></div><span class="chip" data-rencat="${c.id}" style="padding:5px 9px">✎</span></button>` : ''; }).join('')}</div>`;
    bb.querySelectorAll('[data-rencat]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); renameCategory(b.dataset.rencat); }));
  } else if (m === 'countries') {
    const by = {}; vault.docs.forEach((d) => { const k = d.country || '?'; by[k] = (by[k] || 0) + 1; });
    const order = ['IN', 'AE', ...Object.keys(by).filter((k) => !['IN', 'AE', '?'].includes(k)), '?'];
    bb.innerHTML = `<div class="list">${order.filter((k) => by[k]).map((k) => `<button class="folder" onclick="location.hash='#/browse/country/${k}'"><span style="font-size:28px">${k === '?' ? '❔' : flagOf(k)}</span><div class="grow"><b>${k === '?' ? 'Country not known' : esc(COUNTRIES[k]?.name || k)}</b><div class="small muted">${by[k]} files</div></div>›</button>`).join('')}</div>`;
  } else {
    browseFolder('', bb);
  }
});

const viewMode = () => LS.get('viewMode', 'list');
function docTile(d) {
  return `<div class="tile" data-doc="${esc(d.id)}"><div class="tile-img thumb${bag.has(d.id) ? ' picked' : ''}" data-thumb="${esc(d.itemId || '')}" data-name="${esc(d.name)}"><span class="tile-ic">${docIcon(d)}</span>${fmtTag(d)}<button class="tile-pick" data-pick="${esc(d.id)}" aria-label="Select">✓</button></div><div class="tile-t">${esc(d.title)}</div><div class="tile-s">${fmtOf(d) ? `<b style="color:${fmtOf(d) === 'PDF' ? '#ff6b6b' : '#6ea8ff'}">${fmtOf(d)}</b> · ` : ''}${badge(d) || esc(String(d.year || ''))}</div></div>`;
}
function docLine(d) {
  return `<div class="line" data-doc="${esc(d.id)}"><span class="thumb line-ic${bag.has(d.id) ? ' picked' : ''}" data-pick="${esc(d.id)}">${docIcon(d)}</span><span class="grow line-t">${esc(d.title)}</span>${fmtTag(d)}${badge(d)}<button class="share" data-share="${esc(d.id)}" style="width:32px;height:32px;font-size:15px">⤴︎</button></div>`;
}
function docsHtml(ds) {
  const m = viewMode();
  if (m === 'grid') return `<div class="tiles">${ds.map(docTile).join('')}</div>`;
  if (m === 'compact') return `<div class="lines">${ds.map(docLine).join('')}</div>`;
  return `<div class="list">${ds.map((d) => docRow(d)).join('')}</div>`;
}
function groupHtml(docs, by) {
  const groups = new Map();
  for (const d of docs) { const k = by(d); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(d); }
  return [...groups.entries()].map(([k, ds]) => `<h2>${k}</h2>${docsHtml(ds)}`).join('');
}
const viewChips = () => `<button class="chip" id="viewT">${({ list: '☰ List', grid: '▦ Grid', compact: '≡ Compact' })[viewMode()]}</button>`;
const dateKey = (d) => d.issueDate || (d.year ? String(d.year) + '-' + (d.modified || '').slice(5, 10) : '') || d.modified || '';
function sortDocs(ds) {
  const m = LS.get('sortMode', 'new');
  if (m === 'az') return ds.sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }));
  const dir = m === 'old' ? 1 : -1;
  return ds.sort((a, b) => (m === 'new' ? (stat(a) === 'old') - (stat(b) === 'old') : 0) || dir * dateKey(a).localeCompare(dateKey(b)) || a.title.localeCompare(b.title, undefined, { numeric: true }));
}
const sortChips = () => viewChips() + `<button class="chip" id="sortT">↕︎ ${({ new: 'Newest first', old: 'Oldest first', az: 'A–Z' })[LS.get('sortMode', 'new')]}</button>`;
function wireSort() { const v = $('#viewT'); if (v) v.onclick = () => { const o = ['list', 'grid', 'compact']; LS.set('viewMode', o[(o.indexOf(viewMode()) + 1) % 3]); render(); };
  const b = $('#sortT'); if (b) b.onclick = () => { const order = ['new', 'old', 'az']; LS.set('sortMode', order[(order.indexOf(LS.get('sortMode', 'new')) + 1) % 3]); render(); }; }
function oldToggle(all) {
  const n = all.filter((d) => stat(d) === 'old').length;
  return n ? `<button class="chip ${state.showOld ? 'on' : ''}" id="oldT">🗄️ ${state.showOld ? 'Hide' : 'Show'} ${n} archived</button>` : '';
}

function browsePerson(pid, cat) {
  const p = pid === '_none' ? { id: '_none', name: 'Household / shared', color: '#94a3b8' } : person(pid);
  if (!p) return (location.hash = '#/browse');
  const mine = vault.docs.filter((d) => (d.personId || '_none') === pid);
  const cf = state.countryFilter || '';
  const inCountry = cf ? mine.filter((d) => (d.country || '?') === cf) : mine;
  const countryChips = (() => { const cs = [...new Set(mine.map((d) => d.country || '?'))]; return cs.length > 1 ? `<div class="chips"><button class="chip ${!cf ? 'on' : ''}" data-cf="">All countries</button>${cs.sort().map((c) => `<button class="chip ${cf === c ? 'on' : ''}" data-cf="${c}">${c === '?' ? '❔ Unknown' : flagOf(c) + ' ' + esc(COUNTRIES[c]?.name || c)}</button>`).join('')}</div>` : ''; })();
  const header = (sub) => `<div class="top"><button class="iconbtn" onclick="history.back()">‹</button>${avatar(p)}<div class="grow"><b style="font-size:19px">${esc(p.name)}</b><div class="small muted">${sub}</div></div></div>`;
  const wire = () => {
    app.querySelectorAll('[data-cf]').forEach((b) => (b.onclick = () => { state.countryFilter = b.dataset.cf; render(); }));
    const t = $('#oldT'); if (t) t.onclick = () => { state.showOld = !state.showOld; render(); };
    wireSort(); wireDocs();
  };
  if (!cat) {
    // folders view: one tile per category
    const live = inCountry.filter((d) => state.showOld || stat(d) !== 'old');
    const counts = {}; live.forEach((d) => (counts[d.category] = (counts[d.category] || 0) + 1));
    const attention = live.filter((d) => ['expired', 'expiring'].includes(stat(d)) && !muted(d));
    app.innerHTML = header(`${mine.length} files`) + countryChips + `
      ${attention.length ? `<div class="list" style="margin-bottom:10px">${attention.slice(0, 3).map((d) => docRow(d)).join('')}</div>` : ''}
      <div class="grid">${CATEGORIES.filter((c) => counts[c.id]).map((c) => `<button class="cat" data-pc="${c.id}"><span class="ic">${c.icon}</span><b>${esc(catLabel(c.id))}</b><span class="ml">${esc(c.ml)}</span><span class="n">${counts[c.id]} file${counts[c.id] > 1 ? 's' : ''}</span></button>`).join('') || '<div class="empty"><div class="e">🫙</div>No documents yet</div>'}${(() => { const n = vault.docs.filter((d) => d.personId === pid && stat(d) === 'old').length; return n ? `<button class="cat" data-arch="1"><span class="ic">🗄️</span><b>Archive</b><span class="ml">പഴയവ</span><span class="n">${n} file${n > 1 ? 's' : ''}</span></button>` : ''; })()}</div>
      <div class="chips" style="margin-top:12px"><button class="chip" data-pc="_all">📄 All documents</button></div>`;
    app.querySelectorAll('[data-pc]').forEach((b) => (b.onclick = () => (location.hash = `#/browse/person/${encodeURIComponent(pid)}/${b.dataset.pc}`)));
    const ab = app.querySelector('[data-arch]'); if (ab) ab.onclick = () => (location.hash = `#/browse/archive/${encodeURIComponent('p:' + pid)}`);
    return wire();
  }
  const all = cat === '_all' ? inCountry : inCountry.filter((d) => d.category === cat);
  const shown = sortDocs(all.filter((d) => state.showOld || stat(d) !== 'old'));
  const c = CAT[cat];
  app.innerHTML = header(cat === '_all' ? `All documents · ${all.length}` : `${c?.icon || ''} ${esc(catLabel(cat))} · ${all.length} file${all.length === 1 ? '' : 's'}`) + countryChips + `
   <div class="chips">${sortChips()}${oldToggle(all)}</div>
   ${shown.length ? (cat === '_all' ? groupHtml(shown, (d) => `${CAT[d.category]?.icon} ${catLabel(d.category)}`) : groupHtml(shown, (d) => esc(TYPES[d.type]?.label || 'Other'))) : '<div class="empty"><div class="e">🫙</div>Nothing here</div>'}`;
  wire();
}

function browseCat(cid, sub) {
  const c = CAT[cid]; if (!c) return (location.hash = '#/browse');
  const all = vault.docs.filter((d) => d.category === cid);
  const shown = sortDocs(all.filter((d) => state.showOld || stat(d) !== 'old'));
  let body;
  if (cid === 'vehicle') {
    // Vehicle history timeline – newest first
    const vs = new Map();
    for (const d of all) { const k = d.vehicle || 'Other'; if (!vs.has(k)) vs.set(k, []); vs.get(k).push(d); }
    const rows = [...vs.entries()].map(([name, ds]) => {
      const years = ds.map((d) => +d.year).filter(Boolean);
      const reg = ds.find((d) => d.type === 'vehicle_registration');
      return { name, ds, from: Math.min(...years), to: Math.max(...years), country: ds[0].country, reg, ins: ds.filter((d) => d.type === 'vehicle_insurance').sort((a, b) => (b.expiryDate || b.year || '').toString().localeCompare((a.expiryDate || a.year || '').toString()))[0] };
    }).sort((a, b) => b.to - a.to || b.from - a.from);
    if (sub) {
      const v = rows.find((r) => r.name === sub);
      const vs = v ? v.ds.filter((d) => state.showOld || stat(d) !== 'old') : [];
      body = v ? groupHtml(sortDocs(vs), (d) => TYPES[d.type]?.label || 'Other') : '';
      const sold = vault.settings?.sold?.['v:' + sub];
      app.innerHTML = `<div class="top"><button class="iconbtn" onclick="history.back()">‹</button><h1 class="grow">${esc(sub)}</h1><button class="iconbtn" id="renV" title="Rename">✎</button></div>
        <div class="row" style="margin:4px 0 10px"><span class="grow small muted">${sold ? `Sold / not ours since ${fmtDate(sold)} – no reminders` : 'Reminders on for its insurance & registration'}</span><button class="btn ${sold ? 'ghost' : 'light'}" id="soldV">${sold ? '↺ Still ours' : '🏷️ Mark as sold'}</button></div>
        <div class="chips">${sortChips()}${v ? oldToggle(v.ds) : ''}</div>${body}`;
      $('#soldV').onclick = () => markSold('v', sub, !sold);
      const ot = $('#oldT'); if (ot) ot.onclick = () => { state.showOld = !state.showOld; render(); };
      $('#renV').onclick = async () => { const nv = await renameGroup('vehicle', sub); if (nv) location.hash = '#/browse/cat/vehicle/' + encodeURIComponent(nv); };
      wireSort(); return wireDocs();
    }
    body = `<p class="muted small">${rows.filter((r) => r.name !== 'Other').length} vehicles in your history. Tap one for its papers.</p><div class="timeline">${rows.map((r) => `<div class="tl"><button class="folder" onclick="location.hash='#/browse/cat/vehicle/${encodeURIComponent(r.name)}'"><span style="font-size:26px">${/\/bike\//i.test(r.ds[0].source?.path || '') || /bike|motor|bmw|pulsar|honda (cb|nx|cbr)|yamaha|royal enfield|ktm|ducati|activa|aviator/i.test(r.name) ? '🏍️' : '🚗'}</span><div class="grow"><b>${esc(r.name)}</b>${vault.settings?.sold?.['v:' + r.name] ? ' <span class="badge b-old">Sold</span>' : ''}<div class="small muted">${COUNTRY[r.country] || ''} · ${isFinite(r.from) ? (r.from === r.to ? r.from : r.from + '–' + r.to) : ''} · ${r.ds.length} files${r.ins?.expiryDate ? ' · insurance to ' + fmtDate(r.ins.expiryDate) : ''}</div></div>›</button></div>`).join('')}</div>`;
  } else if (cid === 'property') {
    body = shown.length ? groupHtml(shown, (d) => { const p = d.property || propName(d.source?.path || '') || ''; return (d.country === 'AE' ? '🏙️ ' : '🏡 ') + esc(p || 'Other property papers') + (p ? ` <small data-rengrp="${esc(p)}" data-kind="property">✎ Rename</small> <small data-soldp="${esc(p)}">${vault.settings?.sold?.['p:' + p] ? '↺ Still ours' : '🏷️ No longer ours'}</small>` : ''); }) : '<div class="empty"><div class="e">🫙</div>Nothing here yet</div>';
  } else {
    body = shown.length ? groupHtml(shown, (d) => person(d.personId)?.name || '🏠 Household') : '<div class="empty"><div class="e">🫙</div>Nothing here yet</div>';
  }
  app.innerHTML = `<div class="top"><button class="iconbtn" onclick="history.back()">‹</button><span style="font-size:30px">${c.icon}</span><div class="grow"><b style="font-size:19px">${esc(catLabel(c.id))}</b><div class="small muted">${esc(c.ml)} · ${all.length} files</div></div><button class="iconbtn" id="renCat" title="Rename">✎</button></div>
   <div class="chips">${sortChips()}${cid !== 'vehicle' ? oldToggle(all) : ''}</div>${body}`;
  const t = $('#oldT'); if (t) t.onclick = () => { state.showOld = !state.showOld; render(); };
  const rc = $('#renCat'); if (rc) rc.onclick = () => renameCategory(cid);
  app.querySelectorAll('[data-rengrp]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); renameGroup(b.dataset.kind, b.dataset.rengrp); }));
  app.querySelectorAll('[data-soldp]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); markSold('p', b.dataset.soldp, !vault.settings?.sold?.['p:' + b.dataset.soldp]); }));
  wireSort(); wireDocs();
}

function browseCountry(cc, pid) {
  const all = vault.docs.filter((d) => (d.country || '?') === cc && (!pid || (d.personId || '_none') === pid));
  const shown = sortDocs(all.filter((d) => state.showOld || stat(d) !== 'old'));
  const title = cc === '?' ? '❔ Country not known' : `${flagOf(cc)} ${COUNTRIES[cc]?.name || cc}`;
  const ppl = [...new Set(vault.docs.filter((d) => (d.country || '?') === cc).map((d) => d.personId || '_none'))];
  app.innerHTML = `<div class="top"><button class="iconbtn" onclick="history.back()">‹</button><div class="grow"><b style="font-size:20px">${title}</b><div class="small muted">${all.length} files${cc === '?' ? ' – open one and set the country in Edit' : ''}</div></div></div>
   <div class="chips"><button class="chip ${!pid ? 'on' : ''}" data-cp="">Everyone</button>${ppl.map((p) => `<button class="chip ${pid === p ? 'on' : ''}" data-cp="${esc(p)}">${esc(p === '_none' ? '🏠 Household' : (person(p)?.name || '').split(' ')[0])}</button>`).join('')}</div>
   <div class="chips">${sortChips()}${oldToggle(all)}</div>
   ${shown.length ? groupHtml(shown, (d) => pid ? `${CAT[d.category]?.icon || ''} ${esc(catLabel(d.category))}` : esc(person(d.personId)?.name || '🏠 Household')) : '<div class="empty">Nothing here</div>'}`;
  app.querySelectorAll('[data-cp]').forEach((b) => (b.onclick = () => (location.hash = `#/browse/country/${cc}${b.dataset.cp ? '/' + b.dataset.cp : ''}`)));
  const t = $('#oldT'); if (t) t.onclick = () => { state.showOld = !state.showOld; render(); };
  wireSort(); wireDocs();
}

/** Archive, organised like the rest: owner folders › category folders › documents. */
function browseArchive(ownerKey, cat) {
  const old = vault.docs.filter((d) => stat(d) === 'old');
  const keyOf = (d) => (d.vehicle ? 'v:' + d.vehicle : d.property ? 'r:' + d.property : d.personId ? 'p:' + d.personId : 'h');
  const nameOf = (k) => k.startsWith('p:') ? (person(k.slice(2))?.name || 'Someone') : k.startsWith('v:') ? groupLabel(k.slice(2)) : k.startsWith('r:') ? groupLabel(k.slice(2)) : 'Household';
  const iconOf = (k) => k.startsWith('v:') ? '🚗' : k.startsWith('r:') ? '🏠' : k === 'h' ? '👪' : '';
  const back = `<button class="iconbtn" onclick="history.back()">‹</button>`;
  if (!old.length) { app.innerHTML = `<div class="top">${back}<h1 class="grow">Archive</h1></div><div class="empty"><div class="e">🗄️</div>Nothing archived</div>`; return; }
  if (!ownerKey) {
    const groups = new Map(); old.forEach((d) => { const k = keyOf(d); groups.set(k, (groups.get(k) || 0) + 1); });
    const order = [...groups.keys()].sort((x, y) => (x[0] === 'p' ? 0 : x[0] === 'h' ? 2 : 1) - (y[0] === 'p' ? 0 : y[0] === 'h' ? 2 : 1) || nameOf(x).localeCompare(nameOf(y)));
    app.innerHTML = `<div class="top">${back}<div class="grow"><h1 style="margin:0">🗄️ Archive</h1><div class="small muted">${old.length} older or expired documents – kept safe, out of the way</div></div></div>
      <div class="grid">${order.map((k) => { const p = k.startsWith('p:') ? person(k.slice(2)) : null; return `<button class="cat" data-ak="${esc(k)}">${p ? `<span class="ic">${avatar(p, true)}</span>` : `<span class="ic">${iconOf(k)}</span>`}<b>${esc(nameOf(k))}</b><span class="n">${groups.get(k)} file${groups.get(k) > 1 ? 's' : ''}</span></button>`; }).join('')}</div>`;
    app.querySelectorAll('[data-ak]').forEach((b) => (b.onclick = () => (location.hash = `#/browse/archive/${encodeURIComponent(b.dataset.ak)}`)));
    hydrateAvatars(app); return;
  }
  const mine = old.filter((d) => keyOf(d) === ownerKey);
  if (!cat) {
    const counts = {}; mine.forEach((d) => (counts[d.category || 'other'] = (counts[d.category || 'other'] || 0) + 1));
    const cats = CATEGORIES.filter((c) => counts[c.id]);
    if (cats.length === 1) return browseArchive(ownerKey, cats[0].id);
    app.innerHTML = `<div class="top">${back}<div class="grow"><b style="font-size:20px">${esc(nameOf(ownerKey))}</b><div class="small muted">🗄️ Archive · ${mine.length} files</div></div></div>
      <div class="grid">${cats.map((c) => `<button class="cat" data-ac="${c.id}"><span class="ic">${c.icon}</span><b>${esc(catLabel(c.id))}</b><span class="ml">${esc(c.ml)}</span><span class="n">${counts[c.id]} file${counts[c.id] > 1 ? 's' : ''}</span></button>`).join('')}</div>
      <div class="chips" style="margin-top:12px"><button class="chip" data-ac="_all">📄 All ${mine.length} archived</button></div>`;
    app.querySelectorAll('[data-ac]').forEach((b) => (b.onclick = () => (location.hash = `#/browse/archive/${encodeURIComponent(ownerKey)}/${b.dataset.ac}`)));
    return;
  }
  const ds = sortDocs(cat === '_all' ? mine : mine.filter((d) => (d.category || 'other') === cat));
  app.innerHTML = `<div class="top">${back}<div class="grow"><b style="font-size:20px">${esc(nameOf(ownerKey))}</b><div class="small muted">🗄️ Archive · ${cat === '_all' ? 'All' : `${CAT[cat]?.icon || ''} ${esc(catLabel(cat))}`} · ${ds.length} file${ds.length === 1 ? '' : 's'}</div></div></div>
   <div class="chips">${sortChips()}</div>
   ${cat === '_all' ? groupHtml(ds, (d) => `${CAT[d.category]?.icon || ''} ${catLabel(d.category)}`) : groupHtml(ds, (d) => esc(TYPES[d.type]?.label || 'Other'))}`;
  wireSort(); wireDocs();
}

function browseExpiry() {
  const ds = vault.docs.filter((d) => ['passport', 'emirates_id', 'visa', 'driving_license', 'health_insurance', 'vehicle_insurance', 'vehicle_registration', 'tenancy'].includes(d.type) && stat(d) !== 'old' && !muted(d));
  ds.sort((a, b) => (a.expiryDate || '9999').localeCompare(b.expiryDate || '9999'));
  app.innerHTML = `<div class="top"><button class="iconbtn" onclick="history.back()">‹</button><h1 class="grow">Expiry dates</h1></div>
  <p class="muted small">Open a document and tap <b>Edit</b> to add its expiry date${AI.aiReadEnabled() ? ', or <b>Read with AI</b> to fill it automatically' : ''}.</p>
  ${AI.aiReadEnabled() ? `<button class="btn ghost block" id="aiAll">✨ Read all ${ds.filter((d) => !d.expiryDate).length} missing dates with AI</button>` : ''}
  <div class="list" style="margin-top:12px">${ds.map((d) => docRow(d)).join('')}</div>`;
  wireDocs();
  const b = $('#aiAll');
  if (b) b.onclick = async () => {
    const todo = ds.filter((d) => !d.expiryDate && (isImg(d.name) || isPdf(d.name)));
    for (let i = 0; i < todo.length; i++) {
      b.textContent = `Reading ${i + 1} / ${todo.length}…`; b.disabled = true;
      try { await aiReadDoc(todo[i], true); } catch (e) { toast(e.message); if (/limit/i.test(e.message)) await sleep(30000); }
      await sleep(4500); // stay within free-tier rate limits
    }
    await save('Expiry dates updated ✨'); render();
  };
}

async function browseFolder(itemId, into) {
  const box = into || app;
  if (!into) app.innerHTML = `<div class="top"><button class="iconbtn" onclick="history.back()">‹</button><h1 class="grow">Folders</h1></div><div id="fb"></div>`;
  const target = into || $('#fb');
  target.innerHTML = '<div class="empty"><span class="spin"></span></div>';
  try {
    const kids = await OD.listChildren(itemId || null);
    kids.sort((a, b) => (!!b.folder - !!a.folder) || a.name.localeCompare(b.name));
    const byItem = new Map(vault.docs.map((d) => [d.itemId, d]));
    target.innerHTML = `<p class="small muted">📁 OneDrive › Apps › Vaulty${itemId ? ' › …' : ''}</p><div class="list">${kids.filter((k) => k.name !== 'vault.json').map((k) => {
      if (k.folder) return `<button class="folder" onclick="location.hash='#/browse/folder/${esc(k.id)}'"><span style="font-size:24px">📁</span><div class="grow"><b>${esc(k.name)}</b><div class="small muted">${k.folder.childCount} items</div></div><span class="chip" data-renf="${esc(k.id)}" data-n="${esc(k.name)}" style="padding:5px 9px">✎</span></button>`;
      const d = byItem.get(k.id);
      if (d) return docRow(d);
      return `<div class="doc" data-raw="${esc(k.id)}"><div class="thumb">📄</div><div class="grow"><div class="t">${esc(k.name)}</div><div class="s">Not in index · tap to add</div></div></div>`;
    }).join('') || '<div class="empty">Empty folder</div>'}</div>`;
    wireDocs(target);
    target.querySelectorAll('[data-renf]').forEach((b) => (b.onclick = async (e) => {
      e.stopPropagation(); e.preventDefault();
      const old = b.dataset.n; const nw = (prompt(`Rename folder "${old}" to:`, old) || '').trim(); if (!nw || nw === old) return;
      const cat = CATEGORIES.find((c) => catLabel(c.id) === old);
      if (cat) return renameCategory(cat.id);
      const isVeh = vault.docs.some((d) => d.vehicle === old), isProp = vault.docs.some((d) => d.property === old);
      try { await OD.patchItem(b.dataset.renf, { name: safeName(nw) }); for (const d of vault.docs) { if (d.path?.includes('/' + old + '/')) d.path = d.path.replace('/' + old + '/', '/' + safeName(nw) + '/'); if (isVeh && d.vehicle === old) d.vehicle = nw; if (isProp && d.property === old) d.property = nw; } await save('Folder renamed ✔︎'); render(); } catch (err) { toast(err.message); }
    }));
    target.querySelectorAll('[data-raw]').forEach((el) => (el.onclick = async () => {
      const k = kids.find((x) => x.id === el.dataset.raw);
      const c = classify({ path: k.name, size: k.size, modified: (k.lastModifiedDateTime || '').slice(0, 10) }, vault.people);
      const d = newDoc({ itemId: k.id, name: k.name, path: '', size: k.size, modified: (k.lastModifiedDateTime || '').slice(0, 10) }, c);
      vault.docs.push(d); await save('Added to index'); openDoc(d.id);
    }));
  } catch (e) { target.innerHTML = `<div class="note">Could not open folder: ${esc(e.message)}</div>`; }
}

// ---------------------------------------------------------------- DOCUMENT SHEET
function sheet(html) {
  const bg = document.createElement('div'); bg.className = 'sheet-bg';
  bg.innerHTML = `<div class="sheet"><div class="grab"></div>${html}</div>`;
  bg.addEventListener('click', (e) => { if (e.target === bg) close(); });
  document.body.appendChild(bg); document.body.style.overflow = 'hidden';
  setTimeout(() => hydrateAvatars(bg), 0);
  const close = () => { bg.remove(); document.body.style.overflow = ''; };
  bg.close = close;
  const esc_ = (e) => { if (e.key === 'Escape') { close(); removeEventListener('keydown', esc_); } };
  addEventListener('keydown', esc_);
  return bg;
}

/** The documents shown on screen, in order – swiping moves through these. */
function docNavFromScreen(id) {
  const ids = [...new Set([...document.querySelectorAll('#app [data-doc]')].map((e) => e.dataset.doc))].filter((x) => vault.docs.some((d) => d.id === x));
  return ids.includes(id) ? ids : [id];
}
/** Swipe left/right (and ←/→ keys) to the next/previous document. */
function addDocSwipe(el, nav, id, open, close, canSwipe = () => true) {
  const i = nav.indexOf(id);
  const go = (step) => { const j = i + step; if (j < 0 || j >= nav.length) return toast(step > 0 ? 'Last document' : 'First document', 1200); close(); open(nav[j], step); };
  let sx = 0, sy = 0, t0 = 0, multi = false;
  el.addEventListener('touchstart', (e) => { multi = e.touches.length > 1; if (multi) return; sx = e.touches[0].clientX; sy = e.touches[0].clientY; t0 = Date.now(); }, { passive: true });
  el.addEventListener('touchend', (e) => {
    if (multi || !canSwipe() || e.target.closest('input,textarea,select,.btns,.chips')) return;
    const t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5 && Date.now() - t0 < 800) go(dx < 0 ? 1 : -1);
  }, { passive: true });
  const onKey = (e) => { if (!document.body.contains(el)) return removeEventListener('keydown', onKey); if (e.target.closest?.('input,textarea') || (document.querySelector('.viewer') && !el.classList.contains('viewer'))) return; if (e.key === 'ArrowRight') go(1); else if (e.key === 'ArrowLeft') go(-1); };
  addEventListener('keydown', onKey);
  return go;
}

function openDoc(id, nav, dir) {
  const d = vault.docs.find((x) => x.id === id); if (!d) return;
  nav = nav || docNavFromScreen(id);
  const pos = nav.indexOf(id);
  prefetch(d);
  [nav[pos + 1], nav[pos - 1]].forEach((x) => x && prefetch(vault.docs.find((y) => y.id === x)));
  const p = person(d.personId);
  const s = sheet(`
    ${nav.length > 1 ? `<div class="docnav"><button class="pill" data-nav="-1" ${pos === 0 ? 'disabled' : ''}>‹</button><span class="small muted">${pos + 1} of ${nav.length} · swipe for next</span><button class="pill" data-nav="1" ${pos === nav.length - 1 ? 'disabled' : ''}>›</button></div>` : ''}
    <div class="row" style="margin-bottom:10px"><div class="grow"><b style="font-size:19px">${esc(d.title)}</b>${badge(d)}<div class="small muted">${esc(p?.name || 'Household')} · ${esc(TYPES[d.type]?.label || '')}</div></div><button class="iconbtn" data-x>✕</button></div>
    <div class="preview" id="pv"><span class="spin"></span></div>
    <div class="btns" style="margin-bottom:12px"><button class="btn grow" id="shareB">⤴︎ Share</button><button class="btn ghost" id="dlB">⬇︎ Save</button><button class="btn ghost" id="edB">✎ Edit</button></div>
    <dl class="kv">
      ${d.number ? `<dt>Number</dt><dd>${esc(d.number)}</dd>` : ''}
      ${d.issueDate ? `<dt>Issued</dt><dd>${fmtDate(d.issueDate)}</dd>` : ''}
      <dt>Expiry</dt><dd>${d.expiryDate ? fmtDate(d.expiryDate) + (daysLeft(d) != null ? ` <span class="muted small">(${daysLeft(d) < 0 ? 'expired ' + -daysLeft(d) + ' days ago' : daysLeft(d) + ' days left'})</span>` : '') : '<span class="muted">not recorded</span>'}</dd>
      ${d.country ? `<dt>Country</dt><dd>${COUNTRY[d.country] || esc(d.country)}</dd>` : ''}
      ${d.vehicle ? `<dt>Vehicle</dt><dd>${esc(d.vehicle)}</dd>` : ''}
      <dt>Category</dt><dd>${CAT[d.category]?.icon} ${esc(catLabel(d.category))}</dd>
      ${d.ai?.summary_en ? `<dt>Summary</dt><dd style="font-weight:500">${esc(d.ai.summary_en)}${d.ai.summary_ml ? `<br><span class="muted">${esc(d.ai.summary_ml)}</span>` : ''}</dd>` : ''}
      ${d.notes ? `<dt>Notes</dt><dd style="font-weight:500">${esc(d.notes)}</dd>` : ''}
      ${d.locked ? `<dt>Password</dt><dd>${d.pdfPassword ? `<span id="pwv">••••••••</span> <button class="chip" id="pwShow">👁 Show</button> <button class="chip" id="pwCopy">Copy</button>` : `<button class="chip" id="pwSet">🔒 Enter password</button>`}</dd>` : ''}
      <dt>File</dt><dd class="small" style="font-weight:500;word-break:break-all">${esc(d.name)}</dd>
      ${d.source?.path ? `<dt>Copied from</dt><dd class="small muted" style="font-weight:500;word-break:break-all">${esc(d.source.path)}</dd>` : ''}
    </dl>
    <div class="btns">
      ${isImg(d.name) || isPdf(d.name) ? `<button class="btn light" id="rdB">📖 ${d.content ? 'Read again' : 'Read contents'}</button>` : ''}
      ${AI.aiReadEnabled() && (isImg(d.name) || isPdf(d.name)) ? `<button class="btn light" id="aiB">✨ Read with AI</button>` : ''}
      ${d.expiryDate ? `<button class="btn light" id="calB">📅 Reminder</button>` : ''}
      <button class="btn light" id="oldB">${stat(d) === 'old' ? '↺ Restore (make current)' : '🗄️ Archive'}</button>
      <button class="btn light" id="bagB">${bag.has(d.id) ? '✓ In share bag' : '🧺 Add to share bag'}</button>
      <button class="btn light" id="linkB">🔗 Copy link</button>
      ${d.expiryDate || EXPIRY_TYPES.includes(d.type) ? `<button class="btn light" id="remB">${d.noRemind ? '🔔 Remind me again' : '🔕 Don\'t remind me'}</button>` : ''}
      <button class="btn danger" id="delB">🗑 Delete</button>
    </div>`);
  s.querySelector('[data-x]').onclick = s.close;
  if (dir) s.querySelector('.sheet').classList.add(dir > 0 ? 'slide-l' : 'slide-r');
  if (nav.length > 1) {
    const go = addDocSwipe(s.querySelector('.sheet'), nav, id, (nid, step) => openDoc(nid, nav, step), () => s.close());
    s.querySelectorAll('[data-nav]').forEach((b) => (b.onclick = () => go(+b.dataset.nav)));
  }
  (async () => {
    const pv = s.querySelector('#pv');
    pv.onclick = () => openViewer(d, nav);
    const hint = '<span class="zoomhint">⤢ Tap to enlarge</span>';
    try {
      if (isImg(d.name)) {
        let src = null;
        try { src = URL.createObjectURL(await OD.getBlob(d.itemId)); } catch { src = await OD.largeImageUrl(d.itemId); }
        if (!src) throw new Error('Could not load this image');
        pv.innerHTML = `<img src="${esc(src)}" alt="">${hint}`;
      } else if (isPdf(d.name)) {
        const blob = await OD.getBlob(d.itemId);
        if (d.locked === undefined) { await detectLock(d, blob); if (d.locked) { await autoUnlock(d).catch(() => {}); save(); } }
        if (d.locked && !d.pdfPassword) { pv.onclick = null; pv.innerHTML = `<div class="empty"><div class="e">🔒</div>Password-protected PDF<br><button class="btn" style="margin-top:10px" id="pvUnlock">Enter password</button></div>`; pv.querySelector('#pvUnlock').onclick = () => { s.close(); unlockSheet([d]); }; return; }
        const [c] = await pdfCanvases(blob, 1.6, d.pdfPassword, 1);
        c.style.cssText = 'width:100%;display:block;background:#fff'; pv.innerHTML = ''; pv.appendChild(c); pv.insertAdjacentHTML('beforeend', hint);
      } else { pv.onclick = null; pv.innerHTML = `<div class="empty"><div class="e">${docIcon(d)}</div>Preview not available – use Share or Save</div>`; }
    } catch (e) {
      const big = await OD.largeImageUrl(d.itemId).catch(() => null); // OneDrive can still render a picture of most files
      if (big) pv.innerHTML = `<img src="${esc(big)}" alt="">${hint}`;
      else { pv.onclick = null; pv.innerHTML = `<div class="empty">Could not load preview<br><span class="small">${esc(e.message)}</span></div>`; }
    }
  })();
  s.querySelector('#shareB').onclick = () => shareDoc(d);
  const pws = s.querySelector('#pwShow'); if (pws) pws.onclick = async () => { if (await requirePin()) s.querySelector('#pwv').textContent = d.pdfPassword; };
  const pwc = s.querySelector('#pwCopy'); if (pwc) pwc.onclick = async () => { if (await requirePin()) { await navigator.clipboard.writeText(d.pdfPassword).catch(() => {}); toast('Password copied'); } };
  const pwe = s.querySelector('#pwSet'); if (pwe) pwe.onclick = () => { s.close(); unlockSheet([d]); };
  s.querySelector('#dlB').onclick = async () => downloadFile(await fileFor(d));
  s.querySelector('#edB').onclick = () => { s.close(); editDoc(d); };
  const rb = s.querySelector('#remB'); if (rb) rb.onclick = async () => { if (d.noRemind) { d.noRemind = false; await save('🔔 Reminders on'); } else { s.close(); return muteDoc(d); } s.close(); render(); };
  s.querySelector('#delB').onclick = async () => { if (await deleteDocs([d])) s.close(); };
  s.querySelector('#bagB').onclick = (e) => { togglePick(d.id); e.target.textContent = bag.has(d.id) ? '✓ In share bag' : '🧺 Add to share bag'; };
  s.querySelector('#oldB').onclick = async () => {
    const restoring = stat(d) === 'old';
    d.status = restoring ? 'current' : 'old'; d.updated = new Date().toISOString(); s.close();
    if (restoring) await restoreFile(d); else await archiveFiles([d]);
    await save(restoring ? 'Restored ↺' : 'Archived 🗄️'); render();
  };
  s.querySelector('#linkB').onclick = async () => {
    if (!confirm('Create a view-only link? Anyone you send the link to can open this document.')) return;
    try { const u = await OD.createShareLink(d.itemId); await navigator.clipboard.writeText(u).catch(() => {}); toast('Link copied 🔗'); } catch (e) { toast(e.message); }
  };
  const ai = s.querySelector('#aiB');
  if (ai) ai.onclick = async () => { ai.innerHTML = '<span class="spin"></span> Reading…'; try { await aiReadDoc(d); await save('Details filled by AI ✨'); s.close(); openDoc(d.id); } catch (e) { toast(e.message); ai.textContent = '✨ Read with AI'; } };
  const rdb = s.querySelector('#rdB');
  if (rdb) rdb.onclick = async () => {
    rdb.innerHTML = '<span class="spin"></span> Reading…'; rdb.disabled = true;
    try {
      const bf = folderFor({ ...d, vehicle: d.vehicle ? { name: d.vehicle } : null }, d.personId), bn = d.name;
      const ch = await readContent(d, (m) => (rdb.innerHTML = `<span class="spin"></span> ${esc(m)}`));
      if (ch) { const f = folderFor({ ...d, vehicle: d.vehicle ? { name: d.vehicle } : null, old: stat(d) === 'old' }, d.personId); const w = d.titleLocked ? undefined : safeName(d.title) + extOf(d.name); if (f !== bf || (w && w !== bn)) { const it = await OD.relocate(d.itemId, f, w).catch(() => null); if (it) { d.name = it.name || d.name; d.path = `${f}/${d.name}`; } } }
      await save(ch ? '📖 Updated from the document' : d.content?.found ? 'Read – nothing new' : 'Could not recognise this one – try ✨ AI or Edit');
      s.close(); openDoc(d.id);
    } catch (e) { toast(e.message); rdb.disabled = false; rdb.textContent = '📖 Read contents'; }
  };
  const cal = s.querySelector('#calB');
  if (cal) cal.onclick = () => reminderIcs(d);
}


/** Rename the copy inside Apps/Vaulty to match its title (originals are never touched). */
async function renameFile(d, title) {
  if (!d.itemId || d.keepPath) return;   // your own file names are kept exactly
  const want = safeName(title) + extOf(d.name);
  if (want === d.name) return;
  const it = await OD.patchItem(d.itemId, { name: want }).catch(async (e) => {
    if (e.status === 409) return OD.patchItem(d.itemId, { name: safeName(title) + ' ' + d.id.slice(0, 4) + extOf(d.name) });
    throw e;
  });
  d.name = it.name; d.path = (d.path || '').replace(/[^/]*$/, it.name);
}

async function tidyNames() {
  const items = vault.docs.filter((d) => !d.titleLocked).map((d) => {
    const c = { type: d.type, country: d.country, vehicle: d.vehicle, year: d.year, personId: d.personId };
    const base = d.ai?.title_fixed || titleFor(d.source?.path || d.path || d.name, c, d.personId);
    return { d, title: base, sortKey: (d.issueDate || d.expiryDate || d.year || '') + (d.modified || '') };
  });
  numberSeries(items);
  const changes = items.filter((x) => x.title !== x.d.title || safeName(x.title) + extOf(x.d.name) !== x.d.name);
  if (!changes.length) return toast('All names already look good ✔︎');
  const s = sheet(`<b style="font-size:19px">Tidy up names</b><p class="small muted">${changes.length} files in Apps › Vaulty will get clear names. Your original OneDrive folder is not touched.</p>
    <div class="list">${changes.slice(0, 12).map((x) => `<div class="card small"><span class="muted">${esc(x.d.name)}</span><br>→ <b>${esc(x.title)}</b></div>`).join('')}</div>
    ${changes.length > 12 ? `<p class="small muted">…and ${changes.length - 12} more</p>` : ''}
    <div class="progress" style="margin:12px 0;display:none" id="tp"><i style="width:0"></i></div>
    <button class="btn block" id="tgo">Rename ${changes.length} files</button>`);
  s.querySelector('#tgo').onclick = async (e) => {
    e.target.disabled = true; const bar = s.querySelector('#tp'); bar.style.display = 'block';
    let n = 0;
    for (const x of changes) {
      try { await renameFile(x.d, x.title); x.d.title = x.title; x.d.updated = new Date().toISOString(); } catch (err) { console.warn(err); }
      n++; bar.firstElementChild.style.width = Math.round(n / changes.length * 100) + '%'; e.target.textContent = `Renaming ${n} / ${changes.length}…`;
      if (n % 25 === 0) await save();
    }
    await save('Names tidied ✨'); s.close(); render();
  };
}

async function aiReadDoc(d, quiet) {
  let blob = await OD.getBlob(d.itemId);
  if (d.locked) { if (!d.pdfPassword) throw new Error('Unlock this PDF first (Enter password)'); blob = await pagesToPdf(await pdfCanvases(blob, 1.5, d.pdfPassword, 3)); }
  const r = await AI.readDocument(blob, vault.people.map((p) => p.name), Object.keys(TYPES));
  if (r.type && TYPES[r.type]) { d.type = r.type; d.category = TYPES[r.type].cat; }
  if (r.title && !d.titleLocked) { d.title = r.title; d.ai_title = r.title; }
  if (r.country) d.country = r.country;
  if (r.number) d.number = r.number;
  if (/^\d{4}-\d{2}-\d{2}$/.test(r.issue_date || '')) d.issueDate = r.issue_date;
  if (/^\d{4}-\d{2}-\d{2}$/.test(r.expiry_date || '')) d.expiryDate = r.expiry_date;
  if (d.issueDate) d.year = +d.issueDate.slice(0, 4);
  if (r.vehicle && d.category === 'vehicle' && !d.vehicle) d.vehicle = r.vehicle;
  if (r.person_name) {
    const n = normalize(r.person_name);
    const hit = vault.people.find((p) => [p.name, ...(p.aliases || [])].some((a) => n.includes(normalize(a).split(' ')[0])));
    if (hit && !d.personLocked) d.personId = hit.id;
  }
  d.ai = { summary_en: r.summary_en || '', summary_ml: r.summary_ml || '', language: r.language || '', at: new Date().toISOString(), title_fixed: d.titleLocked ? null : d.title };
  if (!d.titleLocked) await renameFile(d, d.title).catch(() => {});
  d.updated = new Date().toISOString();
  if (!quiet) toast('Done ✨');
}


// ---------------------------------------------------------------- FULL-SCREEN VIEWER (pinch / double-tap / wheel zoom)
async function openViewer(d, nav) {
  const el = document.createElement('div'); el.className = 'viewer';
  el.innerHTML = `<div class="vw-top"><button class="vw-btn" data-x>✕</button><b>${esc(d.title)}</b><button class="vw-btn" data-zo>－</button><button class="vw-btn" data-zi>＋</button><button class="vw-btn" data-sh>⤴︎</button></div>
    <div class="vw-scroll"><div class="vw-inner"><div class="empty" style="color:#cfd8d6"><span class="spin"></span></div></div></div><div class="vw-hint">Pinch or double-tap to zoom</div>`;
  document.body.appendChild(el); document.body.style.overflow = 'hidden';
  const close = () => { el.remove(); document.body.style.overflow = ''; removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  addEventListener('keydown', onKey);
  el.querySelector('[data-x]').onclick = close;
  el.querySelector('[data-sh]').onclick = () => shareDoc(d);
  setTimeout(() => el.querySelector('.vw-hint')?.remove(), 2500);
  const scroller = el.querySelector('.vw-scroll'), inner = el.querySelector('.vw-inner');
  const baseW = () => Math.min(scroller.clientWidth, 900);
  let scale = 1;
  const setScale = (s, cx = scroller.clientWidth / 2, cy = scroller.clientHeight / 2) => {
    s = Math.max(1, Math.min(6, s));
    const ox = (scroller.scrollLeft + cx) / scale, oy = (scroller.scrollTop + cy) / scale;
    scale = s; inner.style.width = baseW() * s + 'px';
    scroller.scrollLeft = ox * s - cx; scroller.scrollTop = oy * s - cy;
  };
  inner.style.width = baseW() + 'px';
  if (nav && nav.length > 1) addDocSwipe(el, nav, d.id, (nid) => { const nd = vault.docs.find((x) => x.id === nid); if (nd) openViewer(nd, nav); }, () => close(), () => scale <= 1.05);
  el.querySelector('[data-zi]').onclick = () => setScale(scale * 1.5);
  el.querySelector('[data-zo]').onclick = () => setScale(scale / 1.5);
  // pinch
  const pts = new Map(); let pinch = null;
  scroller.addEventListener('pointerdown', (e) => { pts.set(e.pointerId, e); if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), s: scale }; } });
  scroller.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return; pts.set(e.pointerId, e);
    if (pinch && pts.size === 2) { const [a, b] = [...pts.values()]; const r = scroller.getBoundingClientRect(); setScale(pinch.s * Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) / pinch.d, (a.clientX + b.clientX) / 2 - r.left, (a.clientY + b.clientY) / 2 - r.top); e.preventDefault(); }
  });
  const up = (e) => { pts.delete(e.pointerId); if (pts.size < 2) pinch = null; };
  scroller.addEventListener('pointerup', up); scroller.addEventListener('pointercancel', up);
  // iOS Safari gesture events (pinch) – also stop the whole page zooming
  let gs = 1; el.addEventListener('gesturestart', (e) => { e.preventDefault(); gs = scale; });
  el.addEventListener('gesturechange', (e) => { e.preventDefault(); const r = scroller.getBoundingClientRect(); setScale(gs * e.scale, e.clientX - r.left, e.clientY - r.top); });
  // double tap / double click
  let lastTap = 0;
  scroller.addEventListener('pointerup', (e) => { const now = Date.now(); if (now - lastTap < 300) { const r = scroller.getBoundingClientRect(); setScale(scale > 1.2 ? 1 : 2.5, e.clientX - r.left, e.clientY - r.top); lastTap = 0; } else lastTap = now; });
  scroller.addEventListener('wheel', (e) => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); const r = scroller.getBoundingClientRect(); setScale(scale * (e.deltaY < 0 ? 1.15 : 0.87), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  // content
  try {
    if (isPdf(d.name)) {
      if (d.locked && !d.pdfPassword) throw new Error('This PDF is password-protected – enter the password on the document page first.');
      const blob = await OD.getBlob(d.itemId);
      const pages = await pdfCanvases(blob, Math.min(4, (window.devicePixelRatio || 2) * 1.6), d.pdfPassword, 40);
      inner.innerHTML = ''; pages.forEach((c) => inner.appendChild(c));
      if (pages.length > 1) { const hint = document.createElement('div'); hint.className = 'vw-hint'; hint.textContent = `${pages.length} pages – scroll down`; el.appendChild(hint); setTimeout(() => hint.remove(), 2500); }
    } else if (isImg(d.name)) {
      let src;
      try { src = URL.createObjectURL(await OD.getBlob(d.itemId)); } catch { src = await OD.largeImageUrl(d.itemId); }
      if (!src) throw new Error('Could not load this image');
      inner.innerHTML = `<img src="${esc(src)}" alt="" draggable="false">`;
      const img = inner.querySelector('img');
      img.onerror = async () => { const u = await OD.largeImageUrl(d.itemId); if (u && img.src !== u) img.src = u; };
    } else {
      inner.innerHTML = `<div class="empty" style="color:#cfd8d6"><div class="e">${docIcon(d)}</div>No preview for this file type – use Share or Save.</div>`;
    }
  } catch (e) { inner.innerHTML = `<div class="empty" style="color:#cfd8d6">${esc(e.message)}</div>`; }
}

function reminderIcs(d) {
  const dt = new Date(d.expiryDate + 'T09:00:00'); dt.setDate(dt.getDate() - 45);
  const f = (x) => x.toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  const ics = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Vaulty//EN\r\nBEGIN:VEVENT\r\nUID:${d.id}@vaulty\r\nDTSTAMP:${f(new Date())}\r\nDTSTART:${f(dt)}\r\nDURATION:PT30M\r\nSUMMARY:Renew: ${d.title} (expires ${fmtDate(d.expiryDate)})\r\nBEGIN:VALARM\r\nTRIGGER:-PT0M\r\nACTION:DISPLAY\r\nDESCRIPTION:Renew ${d.title}\r\nEND:VALARM\r\nEND:VEVENT\r\nEND:VCALENDAR`;
  downloadFile(new File([ics], 'Renew ' + safeName(d.title) + '.ics', { type: 'text/calendar' }));
}

function editDoc(d) {
  const s = sheet(`<b style="font-size:19px">Edit details</b>
   <div style="height:12px"></div>
   <div class="field"><label>Title</label><input id="e_title" value="${esc(d.title)}"></div>
   <div class="field"><label>Belongs to</label><select id="e_person"><option value="">🏠 Household / shared</option>${vault.people.map((p) => `<option value="${esc(p.id)}" ${p.id === d.personId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
   <div class="field"><label>Document type</label><select id="e_type">${Object.entries(TYPES).map(([k, t]) => `<option value="${k}" ${k === d.type ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}</select></div>
   <div class="field"><label>Category</label><select id="e_cat">${CATEGORIES.map((c) => `<option value="${c.id}" ${c.id === d.category ? 'selected' : ''}>${c.icon} ${esc(catLabel(c.id))}</option>`).join('')}</select></div>
   <div class="row"><div class="field grow"><label>Issue date</label><input type="date" id="e_issue" value="${esc(d.issueDate || '')}"></div><div class="field grow"><label>Expiry date</label><input type="date" id="e_exp" value="${esc(d.expiryDate || '')}"></div></div>
   <div class="row"><div class="field grow"><label>Document number</label><input id="e_num" value="${esc(d.number || '')}" autocomplete="off"></div><div class="field" style="width:150px"><label>Country</label><select id="e_cty">${['', ...Object.keys(COUNTRIES)].map((c) => `<option ${c === d.country ? 'selected' : ''} value="${c}">${c ? COUNTRIES[c].flag + ' ' + COUNTRIES[c].name : '—'}</option>`).join('')}</select></div></div>
   ${d.category === 'vehicle' ? `<div class="field"><label>Vehicle</label><input id="e_veh" value="${esc(d.vehicle || '')}"></div>` : ''}
   <div class="field"><label>Status</label><select id="e_status"><option value="">Automatic</option><option value="current" ${d.status === 'current' ? 'selected' : ''}>Current</option><option value="old" ${d.status === 'old' ? 'selected' : ''}>Old / replaced</option></select></div>
   <div class="field"><label>Notes</label><textarea id="e_notes" rows="2">${esc(d.notes || '')}</textarea></div>
   <label class="row small" style="margin:6px 0 16px"><input type="checkbox" id="e_priv" ${d.private ? 'checked' : ''}> 🔒 Private – never send to AI, hide from chat</label>
   <div class="btns"><button class="btn grow" id="e_save">Save</button><button class="btn danger" id="e_del">Remove</button></div>`);
  s.querySelector('#e_type').onchange = (e) => { s.querySelector('#e_cat').value = TYPES[e.target.value].cat; };
  s.querySelector('#e_save').onclick = async () => {
    const before = { personId: d.personId, category: d.category };
    const v = (id) => s.querySelector('#' + id)?.value ?? '';
    if (v('e_person') !== (d.personId || '')) d.personLocked = true;
    const newTitle = v('e_title').trim() || d.title;
    if (newTitle !== d.title) { d.titleLocked = true; renameFile(d, newTitle).catch(() => {}); }
    if (v('e_cty') !== (d.country || '')) d.countryLocked = true;
    if (v('e_type') !== d.type || v('e_cat') !== d.category) d.typeLocked = true;
    if (v('e_exp') !== (d.expiryDate || '')) d.expiryLocked = true;
    Object.assign(d, { title: newTitle, personId: v('e_person') || null, type: v('e_type'), category: v('e_cat'), issueDate: v('e_issue'), expiryDate: v('e_exp'), number: v('e_num').trim(), country: v('e_cty'), status: v('e_status'), notes: v('e_notes').trim(), private: s.querySelector('#e_priv').checked, updated: new Date().toISOString() });
    if (s.querySelector('#e_veh')) d.vehicle = v('e_veh').trim();
    d.unsure = false;
    if (d.itemId && (before.personId !== d.personId || before.category !== d.category)) OD.moveInVault(d.itemId, folderFor({ ...d, vehicle: d.vehicle ? { name: d.vehicle } : null, old: stat(d) === 'old' }, d.personId)).catch(() => {});
    if (d.issueDate) d.year = +d.issueDate.slice(0, 4);
    s.close(); await save('Saved ✔︎'); render(); openDoc(d.id);
  };
  s.querySelector('#e_del').onclick = async () => { if (await deleteDocs([d])) s.close(); };
}

// ---------------------------------------------------------------- ADD NEW DOCUMENT

/** Which property a document belongs to, using your own names from the setup file (e.g. "Kozhikode (Calicut) Shop"). */
function propName(path) {
  const raw = propertyOf(path || '');
  if (!raw) return '';
  const map = vault?.settings?.rules?.propertyNames || {};
  const hit = Object.entries(map).find(([k]) => raw.toLowerCase() === k || raw.toLowerCase().includes(k));
  const nice = hit ? hit[1] : raw.toLowerCase().replace(/\b\w/g, (ch) => ch.toUpperCase());
  return nice;
}
const firstName = (pid) => person(pid)?.name.split(' (')[0].split(' ')[0];
/** Recognisable title for a document, e.g. "Shaheer – Passport – 2025" or "Al Shahir – Building Tax – 2025-26". */
function titleFor(path, c, pid) {
  const familyWords = (vault?.people || []).flatMap((p) => normalize(p.name.split(' (')[0]).split(' ')).filter((w) => w.length > 2);
  return niceTitle({ path, type: c.type, country: c.country, familyWords, personName: firstName(pid ?? c.personId), vehicle: c.vehicle?.name || c.vehicle, property: c.property || (c.category === 'property' || /tax|deed|tenancy|utility/.test(c.type) ? propName(path) : ''), year: c.year });
}
const extOf = (n, type = '') => (n.match(/\.[a-z0-9]+$/i) || [/pdf/.test(type) ? '.pdf' : '.jpg'])[0].toLowerCase().replace('.jpeg', '.jpg');

function newDoc(f, c) {
  const now = new Date().toISOString();
  const priv = /credential|credit card|user id|login|password|statement|transactions_/i.test(f.path || f.name);
  return {
    id: uid(), itemId: f.itemId, name: f.name, path: f.vaultPath || '', title: c.title, personId: c.personId || null,
    type: c.type, category: c.category, country: c.country || '', vehicle: c.vehicle?.name || (typeof c.vehicle === 'string' ? c.vehicle : null), property: c.property || null, year: c.year,
    old: !!c.old, size: f.size, modified: f.modified, added: now, updated: now, private: priv, hash: f.hash || '',
    source: f.source || null,
  };
}
function folderFor(c, personId) {
  if (c.keepPath && c.path) return c.path.split('/').slice(0, -1).join('/');   // your own folders: never moved
  const p = person(personId);
  const who = p ? safeName(p.name) : 'Household';
  const cat = safeName(catLabel(c.category) || 'Other');
  const veh = c.category === 'vehicle' && c.vehicle ? '/' + safeName(c.vehicle.name || c.vehicle) : c.category === 'property' && c.property ? '/' + safeName(c.property) : '';
  return `files/${who}/${cat}${veh}${c.old ? '/Old' : ''}`;
}

async function pasteFiles() {
  try {
    const items = await navigator.clipboard.read();
    const files = [];
    for (const it of items) {
      const t = it.types.find((x) => /^image\/|application\/pdf/.test(x));
      if (t) { const b = await it.getType(t); files.push(new File([b], `Pasted ${new Date().toISOString().slice(0, 10)}.${t.includes('pdf') ? 'pdf' : t.split('/')[1].replace('jpeg', 'jpg')}`, { type: t })); }
    }
    if (!files.length) toast('Nothing to paste – copy a photo or document first');
    return files;
  } catch (e) { toast('Paste not allowed here – long-press the screen and choose Paste, or use Upload'); return []; }
}

function addDocument(initial) {
  const s = sheet(`<b style="font-size:19px">Add a document</b><p class="small muted" style="margin:4px 0 0">Saved in OneDrive › Apps › Vaulty</p>
   <div id="a_pick"><div class="addgrid">
     <button class="addopt" id="a_scan"><i>📄</i>Scan<small>Camera · auto-crop · PDF</small></button>
     <label class="addopt"><i>📷</i>Photo<small>Take a picture</small><input type="file" accept="image/*" capture="environment" hidden id="a_cam"></label>
     <label class="addopt"><i>📎</i>Upload<small>Files, PDFs, photos</small><input type="file" multiple accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx,.txt" hidden id="a_files"></label>
     <button class="addopt" id="a_paste"><i>📋</i>Paste<small>From clipboard</small></button>
   </div></div>
   <div id="a_form"></div>`);
  const go = async (files) => {
    if (!files?.length) return;
    s.querySelector('#a_pick').innerHTML = `<div class="list" style="margin-top:10px">${files.map((f) => `<div class="doc"><div class="thumb">${/pdf/.test(f.type) ? '📄' : '🖼️'}</div><div class="grow"><div class="t">${esc(f.name)}</div><div class="s">${(f.size / 1024).toFixed(0)} KB</div></div></div>`).join('')}</div>`;
    const f0 = files[0];
    const c = classify({ path: f0.name, size: f0.size, modified: new Date().toISOString().slice(0, 10) }, vault.people, vault.settings?.rules || {});
    const generic = /^(scan|pasted|img|image|photo|whatsapp|screenshot|document)/i.test(f0.name);
    s.querySelector('#a_form').innerHTML = `<div style="height:12px"></div>
     <div class="field"><label>Title</label><input id="a_title" value="${esc(generic ? '' : titleFor(f0.name, c, c.personId))}" placeholder="Leave empty for an automatic clear name"></div>
     <div class="field"><label>Belongs to</label><select id="a_person"><option value="">🏠 Household / shared</option>${vault.people.map((p) => `<option value="${esc(p.id)}" ${p.id === (c.personId || self()?.id) ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
     <div class="field"><label>Type</label><select id="a_type">${Object.entries(TYPES).map(([k, t]) => `<option value="${k}" ${k === c.type ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}</select></div>
     <div class="row"><div class="field grow"><label>Expiry date (optional)</label><input type="date" id="a_exp"></div><div class="field" style="width:120px"><label>Country</label><select id="a_cty">${['', ...Object.keys(COUNTRIES)].map((x) => `<option value="${x}" ${x === (c.country || '') ? 'selected' : ''}>${x ? COUNTRY[x] : '—'}</option>`).join('')}</select></div></div>
     <p class="tiny muted" style="margin:-4px 0 10px">If this replaces an older copy (e.g. a new licence), the old one is archived automatically.</p>
     ${AI.aiReadEnabled() ? '<label class="row small" style="margin-bottom:12px"><input type="checkbox" id="a_ai" checked> ✨ Let AI read it and fill the details</label>' : ''}
     <button class="btn block" id="a_save">Save to Vaulty</button>`;
    s.querySelector('#a_save').onclick = async (e) => {
      e.target.disabled = true; e.target.innerHTML = '<span class="spin"></span> Uploading…';
      const pid = s.querySelector('#a_person').value || null, type = s.querySelector('#a_type').value;
      const typedTitle = s.querySelector('#a_title').value.trim();
      try {
        let last;
        for (const [i, f] of files.entries()) {
          const cc = { ...c, type, category: TYPES[type].cat, personId: pid, old: false, country: s.querySelector('#a_cty').value || c.country || TYPES[type].country || '' };
          const ext = (f.name.match(/\.[^.]+$/) || [/pdf/.test(f.type) ? '.pdf' : '.jpg'])[0];
          const base = typedTitle ? safeName(typedTitle) + (files.length > 1 ? ' ' + (i + 1) : '') : safeName(f.name.replace(/\.[^.]+$/, ''));
          const folder = folderFor(cc, pid);
          const it = await OD.upload(`${folder}/${base}${ext}`, f);
          const d = newDoc({ itemId: it.id, name: it.name, vaultPath: `${folder}/${it.name}`, size: f.size, modified: new Date().toISOString().slice(0, 10) }, cc);
          d.title = typedTitle ? typedTitle + (files.length > 1 ? ' ' + (i + 1) : '') : titleFor(f.name, { ...cc, year: new Date().getFullYear() }, pid) + (files.length > 1 ? ` (${i + 1} of ${files.length})` : '');
          if (typedTitle) d.titleLocked = true;
          if (!typedTitle) await renameFile(d, d.title).catch(() => {});
          d.expiryDate = s.querySelector('#a_exp').value; d.personLocked = !!pid; d.year = new Date().getFullYear();
          d.hash = it.file?.hashes?.quickXorHash || it.file?.hashes?.sha1Hash || '';
          const twin = d.hash && vault.docs.find((x) => x.hash === d.hash);
          if (twin) toast(`📑 This is the same file as “${twin.title}” – see Duplicates`, 5000);
          vault.docs.push(d); last = d;
          if (isPdf(d.name) && await isEncryptedPdf(f).catch(() => false)) { d.locked = true; await autoUnlock(d).catch(() => {}); }
          if (!typedTitle && !s.querySelector('#a_ai')?.checked) { try { if (await readContent(d)) { const f = folderFor({ ...d, vehicle: d.vehicle ? { name: d.vehicle } : null }, d.personId); const it = await OD.relocate(d.itemId, f, safeName(d.title) + extOf(d.name)).catch(() => null); if (it) { d.name = it.name; d.path = `${f}/${d.name}`; } } } catch {} }
          if (s.querySelector('#a_ai')?.checked && !d.private) { try { await aiReadDoc(d, true); if (typedTitle) d.title = typedTitle; } catch (err) { toast(err.message); } }
        }
        await save('Saved to Vaulty ✔︎'); s.close(); render();
        const lk = vault.docs.filter((x) => x.locked && !x.pdfPassword && files.length && x.added >= last?.added);
        if (lk.length) unlockSheet(lk); else if (last) openDoc(last.id);
      } catch (err) { toast('Upload failed: ' + err.message); e.target.disabled = false; e.target.textContent = 'Save to Vaulty'; }
    };
  };
  s.querySelector('#a_scan').onclick = async () => { const f = await openScanner(); if (f) go([f]); };
  s.querySelector('#a_cam').onchange = (e) => go([...e.target.files]);
  s.querySelector('#a_files').onchange = (e) => go([...e.target.files]);
  s.querySelector('#a_paste').onclick = async () => go(await pasteFiles());
  if (initial?.length) go(initial);
}

// Paste (⌘V / long-press → Paste) and drag & drop anywhere in the app
addEventListener('paste', (e) => {
  if (!vault || e.target.closest?.('input,textarea')) return;
  const files = [...(e.clipboardData?.files || [])];
  if (files.length) { e.preventDefault(); document.querySelectorAll('.sheet-bg').forEach((x) => x.close?.()); addDocument(files); }
});
let dz = null;
addEventListener('dragover', (e) => { if (!vault || !e.dataTransfer?.types?.includes('Files')) return; e.preventDefault(); if (!dz) { dz = document.createElement('div'); dz.className = 'dropzone'; dz.textContent = 'Drop to add to Vaulty 📥'; document.body.appendChild(dz); } });
addEventListener('dragleave', (e) => { if (e.relatedTarget == null && dz) { dz.remove(); dz = null; } });
addEventListener('drop', (e) => { if (!vault) return; e.preventDefault(); dz?.remove(); dz = null; const f = [...(e.dataTransfer?.files || [])]; if (f.length) addDocument(f); });

// Files shared into Vaulty from other apps (Android "Share → Vaulty")
async function checkSharedInbox() {
  if (!('caches' in window)) return;
  const c = await caches.open('vaulty-inbox'); const keys = await c.keys(); if (!keys.length) return;
  const files = [];
  for (const k of keys) { const r = await c.match(k); const b = await r.blob(); files.push(new File([b], decodeURIComponent(r.headers.get('x-name') || 'Shared file'), { type: b.type })); await c.delete(k); }
  if (files.length) addDocument(files);
}

// ---------------------------------------------------------------- REMINDERS (expiries, taxes, bills)
const REPEAT = { none: 'One time', monthly: 'Every month', quarterly: 'Every 3 months', half: 'Every 6 months', yearly: 'Every year' };
const RKIND = { tax: '🏛️ Tax', bill: '🧾 Bill / rent', renewal: '🔁 Renewal', other: '📌 Other' };
const ymd = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
const todayStr = () => ymd(new Date());
const addMonths = (d, m) => { const x = new Date(d + 'T12:00:00'); const day = x.getDate(); x.setDate(1); x.setMonth(x.getMonth() + m); x.setDate(Math.min(day, new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate())); return ymd(x); };
const STEP = { monthly: 1, quarterly: 3, half: 6, yearly: 12 };
const daysTo = (d) => Math.round((new Date(d + 'T00:00:00') - new Date(todayStr() + 'T00:00:00')) / 864e5);
const EXPIRY_TYPES = ['passport', 'emirates_id', 'visa', 'driving_license', 'health_insurance', 'vehicle_insurance', 'vehicle_registration', 'tenancy', 'insurance', 'travel_insurance'];

/** Everything coming up: document expiries + your tax/bill reminders, sorted by date. */
const soldOf = (d) => (d.vehicle && vault.settings?.sold?.['v:' + d.vehicle]) || (d.property && vault.settings?.sold?.['p:' + d.property]) || null;
const muted = (d) => d.noRemind || !!soldOf(d);
function upcoming(windowDays = 60) {
  const out = [];
  for (const d of vault.docs) {
    if (!d.expiryDate || !EXPIRY_TYPES.includes(d.type) || stat(d) === 'old' || muted(d)) continue;
    const n = daysTo(d.expiryDate);
    if (n <= windowDays) out.push({ kind: 'expiry', id: d.id, title: d.title, date: d.expiryDate, days: n, icon: CAT[d.category]?.icon || '📄', who: person(d.personId)?.name });
  }
  for (const r of vault.reminders || []) {
    if (r.done || !r.due) continue;
    const n = daysTo(r.due);
    if (n <= windowDays) out.push({ kind: 'rem', id: r.id, title: r.title, date: r.due, days: n, icon: RKIND[r.category]?.split(' ')[0] || '📌', who: person(r.personId)?.name, amount: r.amount ? `${r.currency || ''} ${r.amount}`.trim() : '' });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
function dueLabel(n) { return n < 0 ? `${-n} day${n === -1 ? '' : 's'} overdue` : n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`; }
function upRow(u) {
  const cls = u.days < 0 ? 'b-exp' : u.days <= 30 ? 'b-soon' : 'b-ok';
  return `<div class="doc" data-up="${u.kind}:${esc(u.id)}"><div class="thumb">${u.icon}</div><div class="grow"><div class="t">${esc(u.title)}</div><div class="s">${u.kind === 'expiry' ? 'Expires' : 'Due'} ${fmtDate(u.date)}${u.who ? ' · ' + esc(u.who.split(' ')[0]) : ''}${u.amount ? ' · ' + esc(u.amount) : ''}</div></div><span class="badge ${cls}">${dueLabel(u.days)}</span>${u.kind === 'expiry' ? `<button class="share" data-mute="${esc(u.id)}" title="Don't remind me" style="width:34px;height:34px;font-size:15px">🔕</button>` : ''}</div>`;
}
function wireUp(root = app) {
  root.querySelectorAll('[data-mute]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); muteDoc(vault.docs.find((d) => d.id === b.dataset.mute)); }));
  root.querySelectorAll('[data-up]').forEach((b) => (b.onclick = (e) => { if (e.target.closest('[data-mute]')) return; const [k, id] = b.dataset.up.split(':'); k === 'expiry' ? openDoc(id) : editReminder(vault.reminders.find((r) => r.id === id)); }));
}

/** Suggest tax / renewal reminders from the documents already in the vault. */
function suggestions() {
  const have = new Set((vault.reminders || []).map((r) => r.key).filter(Boolean));
  const sug = [];
  const y = new Date().getFullYear(), m = new Date().getMonth() + 1;
  const nextDate = (mm, dd) => { let yy = y; const d = `${yy}-${String(mm).padStart(2, '0')}-${dd}`; if (d < todayStr()) yy++; return `${yy}-${String(mm).padStart(2, '0')}-${dd}`; };
  const halfDue = () => (m >= 4 && m <= 9 ? `${y}-09-30` : m >= 10 ? `${y + 1}-03-31` : `${y}-03-31`);
  // Kerala property: group property-tax / deed docs by their property folder
  const props = new Map();
  for (const d of vault.docs) {
    if (d.category !== 'property' || d.country !== 'IN') continue;
    const name = d.property || propName(d.source?.path || '') || 'My property';
    if (!props.has(name)) props.set(name, new Set());
    props.get(name).add(/land/i.test(d.path + d.title + (d.source?.path || '')) ? 'land' : d.type === 'property_tax' ? 'building' : 'deed');
  }
  for (const [name, kinds] of props) {
    const k1 = 'btax:' + name, k2 = 'ltax:' + name;
    if (!have.has(k1)) sug.push({ key: k1, title: `Building tax – ${name}`, category: 'tax', repeat: 'half', due: halfDue(), currency: 'INR', note: 'Kerala building (property) tax: two half-yearly instalments – 30 Sep and 31 Mar. Pay on K-SMART.', link: 'https://ksmart.lsgkerala.gov.in/' });
    if (!have.has(k2)) sug.push({ key: k2, title: `Land tax – ${name}`, category: 'tax', repeat: 'yearly', due: nextDate(3, 31), currency: 'INR', note: 'Kerala land (basic) tax for the financial year – pay by 31 Mar on ReLIS / revenue portal.', link: 'https://revenue.kerala.gov.in/' });
  }
  // UAE rent / Ejari
  const ten = vault.docs.filter((d) => d.type === 'tenancy').sort((a, b) => (b.expiryDate || b.year || '').toString().localeCompare((a.expiryDate || a.year || '').toString()))[0];
  if (ten && !have.has('rent')) sug.push({ key: 'rent', title: 'Rent contract & Ejari renewal', category: 'renewal', repeat: 'yearly', due: ten.expiryDate || '', currency: 'AED', note: 'Renew tenancy contract and Ejari before it ends.' });
  // Vehicles still owned (papers in the last 2 years)
  const veh = new Map();
  for (const d of vault.docs) if (d.category === 'vehicle' && d.vehicle) veh.set(d.vehicle, Math.max(veh.get(d.vehicle) || 0, +d.year || 0));
  for (const [v, yr] of veh) {
    if (yr < y - 1 || vault.settings?.sold?.['v:' + v]) continue;
    const reg = vault.docs.filter((d) => d.vehicle === v && d.type === 'vehicle_registration' && d.expiryDate).sort((a, b) => b.expiryDate.localeCompare(a.expiryDate))[0];
    const ins = vault.docs.filter((d) => d.vehicle === v && d.type === 'vehicle_insurance' && d.expiryDate).sort((a, b) => b.expiryDate.localeCompare(a.expiryDate))[0];
    if (!reg && !have.has('reg:' + v)) sug.push({ key: 'reg:' + v, title: `${v} – registration / Mulkiya renewal`, category: 'renewal', repeat: 'yearly', due: '', note: 'Add the expiry date from the registration card.' });
    if (!ins && !have.has('ins:' + v)) sug.push({ key: 'ins:' + v, title: `${v} – insurance renewal`, category: 'renewal', repeat: 'yearly', due: '', note: 'Add the policy end date.' });
  }
  if (vault.docs.some((d) => d.type === 'health_insurance') && !have.has('health')) sug.push({ key: 'health', title: 'Health insurance renewal', category: 'renewal', repeat: 'yearly', due: '', note: 'Add the policy end date.' });
  return sug;
}

route('reminders', async () => {
  vault.reminders ||= [];
  const up = upcoming(3650);
  const mine = vault.reminders.filter((r) => !r.done).sort((a, b) => (a.due || '9').localeCompare(b.due || '9'));
  const sug = suggestions();
  app.innerHTML = `<div class="top"><button class="iconbtn" onclick="history.back()">‹</button><div class="grow"><b style="font-size:20px">Reminders</b><div class="small muted">Expiring documents · taxes · bills</div></div><button class="iconbtn" id="r_add">＋</button></div>
   <div class="btns"><button class="btn grow" id="r_cal">📅 Add all to my phone's calendar</button></div>
   <p class="tiny muted">Your phone's calendar then alerts you before each date, even when Vaulty is closed.</p>
   <h2>Coming up</h2>${up.length ? `<div class="list">${up.slice(0, 40).map(upRow).join('')}</div>` : '<p class="muted small">Nothing with a date yet. Add expiry dates to documents, or add a tax/bill below.</p>'}
   ${mine.length ? `<h2>Taxes, bills & renewals</h2><div class="list">${mine.map((r) => `<div class="doc" data-rem="${esc(r.id)}"><div class="thumb">${RKIND[r.category]?.split(' ')[0] || '📌'}</div><div class="grow"><div class="t">${esc(r.title)}</div><div class="s">${r.due ? fmtDate(r.due) + ' · ' + dueLabel(daysTo(r.due)) : 'no date yet'} · ${REPEAT[r.repeat || 'none']}${r.amount ? ' · ' + esc((r.currency || '') + ' ' + r.amount) : ''}</div></div>${r.due ? `<button class="share" data-paid="${esc(r.id)}" title="Mark paid">✓</button>` : ''}</div>`).join('')}</div>` : ''}
   ${sug.length ? `<h2>Suggested from your documents</h2><div class="list">${sug.map((s, i) => `<div class="doc"><div class="thumb">${RKIND[s.category].split(' ')[0]}</div><div class="grow"><div class="t">${esc(s.title)}</div><div class="s">${s.due ? 'Next: ' + fmtDate(s.due) + ' · ' : ''}${REPEAT[s.repeat]}</div></div><button class="share" data-sug="${i}">＋</button></div>`).join('')}</div>` : ''}`;
  wireUp();
  app.querySelectorAll('[data-rem]').forEach((el) => (el.onclick = (e) => { if (e.target.closest('[data-paid]')) return; editReminder(vault.reminders.find((r) => r.id === el.dataset.rem)); }));
  app.querySelectorAll('[data-paid]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); markPaid(vault.reminders.find((r) => r.id === b.dataset.paid)); }));
  app.querySelectorAll('[data-sug]').forEach((b) => (b.onclick = () => editReminder({ ...sug[+b.dataset.sug] }, true)));
  $('#r_add').onclick = () => editReminder({ category: 'tax', repeat: 'yearly', currency: 'INR' }, true);
  $('#r_cal').onclick = () => calendarExport();
});

function editReminder(r, isNew) {
  if (!r) return;
  const s = sheet(`<b style="font-size:19px">${isNew ? 'New reminder' : 'Reminder'}</b><div style="height:12px"></div>
   <div class="field"><label>What</label><input id="m_title" value="${esc(r.title || '')}" placeholder="e.g. Building tax – Al Shahir"></div>
   <div class="row"><div class="field grow"><label>Type</label><select id="m_cat">${Object.entries(RKIND).map(([k, v]) => `<option value="${k}" ${k === r.category ? 'selected' : ''}>${v}</option>`).join('')}</select></div><div class="field grow"><label>Repeats</label><select id="m_rep">${Object.entries(REPEAT).map(([k, v]) => `<option value="${k}" ${k === (r.repeat || 'none') ? 'selected' : ''}>${v}</option>`).join('')}</select></div></div>
   <div class="row"><div class="field grow"><label>Due date</label><input type="date" id="m_due" value="${esc(r.due || '')}"></div><div class="field" style="width:120px"><label>Amount</label><input id="m_amt" inputmode="decimal" value="${esc(r.amount || '')}"></div><div class="field" style="width:84px"><label>Currency</label><select id="m_cur">${['INR', 'AED', 'SAR', 'USD'].map((c) => `<option ${c === (r.currency || 'AED') ? 'selected' : ''}>${c}</option>`).join('')}</select></div></div>
   <div class="field"><label>For</label><select id="m_p"><option value="">🏠 Household</option>${vault.people.map((p) => `<option value="${esc(p.id)}" ${p.id === r.personId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
   <div class="field"><label>Notes</label><textarea id="m_note" rows="2">${esc(r.note || '')}</textarea></div>
   ${r.link ? `<p class="small"><a href="${esc(r.link)}" target="_blank" rel="noopener">Open payment website ↗</a></p>` : ''}
   ${r.history?.length ? `<details class="card" style="margin-bottom:12px"><summary>Payment history (${r.history.length})</summary><table class="mini">${r.history.slice().reverse().map((h) => `<tr><td>${fmtDate(h.date)}</td><td>${esc(h.amount || '')}</td></tr>`).join('')}</table></details>` : ''}
   <div class="btns"><button class="btn grow" id="m_save">Save</button>${!isNew && r.due ? '<button class="btn ghost" id="m_paid">✓ Paid</button>' : ''}${!isNew ? '<button class="btn danger" id="m_del">Delete</button>' : ''}</div>`);
  s.querySelector('#m_save').onclick = async () => {
    const v = (id) => s.querySelector('#' + id).value.trim();
    if (!v('m_title')) return toast('Give it a name');
    Object.assign(r, { title: v('m_title'), category: v('m_cat'), repeat: v('m_rep'), due: v('m_due'), amount: v('m_amt'), currency: v('m_cur'), personId: v('m_p') || null, note: v('m_note'), updated: new Date().toISOString() });
    if (isNew) { r.id = uid(); (vault.reminders ||= []).push(r); }
    s.close(); await save('Reminder saved 🔔'); render();
  };
  const pd = s.querySelector('#m_paid'); if (pd) pd.onclick = () => { s.close(); markPaid(r); };
  const dl = s.querySelector('#m_del'); if (dl) dl.onclick = async () => { if (!confirm('Delete this reminder?')) return; vault.reminders = vault.reminders.filter((x) => x !== r); s.close(); await save('Deleted'); render(); };
}

async function markPaid(r) {
  const amt = prompt(`Mark "${r.title}" as paid.\nAmount paid (optional):`, r.amount || '');
  if (amt === null) return;
  (r.history ||= []).push({ date: todayStr(), amount: amt ? `${r.currency || ''} ${amt}`.trim() : '', due: r.due });
  r.lastPaid = todayStr();
  if (STEP[r.repeat]) { let n = addMonths(r.due, STEP[r.repeat]); while (n < todayStr()) n = addMonths(n, STEP[r.repeat]); r.due = n; } else r.done = true;
  r.updated = new Date().toISOString();
  await save(STEP[r.repeat] ? `Paid ✓ Next due ${fmtDate(r.due)}` : 'Paid ✓');
  render();
  if (confirm('Add the payment receipt to Vaulty now?')) addDocument();
}


/** Stop reminders for one document – asks if the whole car/property was sold. */
async function muteDoc(d) {
  if (!d) return;
  if (d.vehicle && confirm(`Was the ${d.vehicle} sold / no longer yours?\n\nOK = mark the whole vehicle as sold (no reminders for any of its papers)\nCancel = just stop reminding about this one document`)) return markSold('v', d.vehicle, true);
  if (d.property && d.category === 'property' && confirm(`Is ${d.property} no longer yours (sold / moved out)?\n\nOK = no reminders for any of its papers\nCancel = just this document`)) return markSold('p', d.property, true);
  d.noRemind = true; d.updated = new Date().toISOString();
  await save('🔕 No more reminders for this one'); render();
}
async function markSold(kind, name, on) {
  vault.settings ||= {}; vault.settings.sold ||= {};
  if (on) vault.settings.sold[kind + ':' + name] = new Date().toISOString().slice(0, 10); else delete vault.settings.sold[kind + ':' + name];
  await save(on ? `${name} marked as ${kind === 'v' ? 'sold' : 'no longer owned'} – reminders off` : `${name} is active again`); render();
}

function calendarExport() {
  const f = (d) => d.replace(/-/g, '');
  const ev = [];
  const esc2 = (t) => String(t).replace(/[,;\\]/g, (c) => '\\' + c).replace(/\n/g, '\\n');
  const alarm = (days) => days.map((n) => `BEGIN:VALARM\r\nTRIGGER:-P${n}D\r\nACTION:DISPLAY\r\nDESCRIPTION:Reminder\r\nEND:VALARM`).join('\r\n');
  for (const d of vault.docs) {
    if (!d.expiryDate || !EXPIRY_TYPES.includes(d.type) || stat(d) === 'old' || muted(d) || daysTo(d.expiryDate) < -1) continue;
    ev.push(`BEGIN:VEVENT\r\nUID:exp-${d.id}@vaulty\r\nDTSTAMP:${f(todayStr())}T000000Z\r\nDTSTART;VALUE=DATE:${f(d.expiryDate)}\r\nSUMMARY:${esc2('⚠️ Expires: ' + d.title)}\r\nDESCRIPTION:${esc2('Renew in time. Open Vaulty to share the current copy.')}\r\n${alarm([60, 30, 7])}\r\nEND:VEVENT`);
  }
  for (const r of vault.reminders || []) {
    if (r.done || !r.due) continue;
    const rule = { monthly: 'FREQ=MONTHLY', quarterly: 'FREQ=MONTHLY;INTERVAL=3', half: 'FREQ=MONTHLY;INTERVAL=6', yearly: 'FREQ=YEARLY' }[r.repeat];
    ev.push(`BEGIN:VEVENT\r\nUID:rem-${r.id}@vaulty\r\nDTSTAMP:${f(todayStr())}T000000Z\r\nDTSTART;VALUE=DATE:${f(r.due)}\r\n${rule ? 'RRULE:' + rule + '\r\n' : ''}SUMMARY:${esc2('💰 ' + r.title + (r.amount ? ' (' + (r.currency || '') + ' ' + r.amount + ')' : ''))}\r\nDESCRIPTION:${esc2((r.note || '') + (r.link ? ' ' + r.link : ''))}\r\n${alarm([14, 3, 0])}\r\nEND:VEVENT`);
  }
  if (!ev.length) return toast('Nothing with a date yet');
  const ics = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Vaulty//EN\r\nX-WR-CALNAME:Vaulty reminders\r\n${ev.join('\r\n')}\r\nEND:VCALENDAR\r\n`;
  downloadFile(new File([ics], 'Vaulty reminders.ics', { type: 'text/calendar' }));
  toast(`${ev.length} reminders – tap “Add All” in Calendar`, 4000);
}

/** Pull the latest index from OneDrive (e.g. documents your wife added). */
async function refreshVault(btn) {
  if (btn) btn.classList.add('spinning');
  try {
    const v = await OD.loadVault();
    if (v) { v.people ||= []; v.docs ||= []; v.deleted ||= []; v.reminders ||= []; vault = v; markLatest(vault.docs); }
    if ((vault.pending || []).length) await finishPending(() => {}, 1);
    thumbCache.clear();
    toast(vault._offline ? 'Offline – showing saved copy' : `Up to date · ${vault.docs.length} documents`);
    render();
  } catch (e) { toast('Could not refresh: ' + e.message); }
  if (btn) btn.classList.remove('spinning');
}

/** On open: app-icon badge + a once-a-day heads-up for anything due within a week. */
function remindOnOpen() {
  const soon = upcoming(30).filter((u) => u.days <= 30);
  const urgent = soon.filter((u) => u.days <= 7);
  try { if (navigator.setAppBadge) soon.length ? navigator.setAppBadge(soon.length) : navigator.clearAppBadge(); } catch {}
  if (!urgent.length || LS.get('remindedOn') === todayStr()) return;
  LS.set('remindedOn', todayStr());
  const s = sheet(`<b style="font-size:19px">🔔 Heads-up</b><p class="small muted">Due or expiring within a week</p><div class="list">${urgent.map(upRow).join('')}</div><div style="height:12px"></div><a class="btn block" href="#/reminders">See all reminders</a>`);
  wireUp(s);
}

// ---------------------------------------------------------------- ASK (chat)
/** Find saved bank / card / password entries for a question like "show me adcb card details" (never sent to the AI). */
async function keysSearch(text) {
  try { if (!K.entries().length) await K.openPlain(OD); } catch { return []; }
  if (!K.isUnlocked()) return [];
  const q = normalize(text);
  const stop = new Set('show me my the a an of for and details detail card cards credit debit number numbers no password passwords pass pin cvv account accounts bank banks login logins info information give tell what is whats where please kaanikku ente ende id user username'.split(' '));
  const words = q.split(/\s+/).filter((w) => w.length >= 3 && !stop.has(w));
  const intent = /card|password|pass\b|pin|cvv|account|iban|login|bank|user ?name|swift|ifsc/.test(q);
  if (!words.length) return [];
  let hits = K.entries().filter((e) => { const t = normalize(e.title); return words.some((w) => t.includes(w) || (w.length >= 4 && t.split(' ').some((x) => x.length >= 4 && (x.startsWith(w) || w.startsWith(x))))); });
  if (!hits.length && intent) hits = K.entries().filter((e) => words.some((w) => normalize(e.sections.map((s) => s.name + ' ' + s.fields.map((f) => f.label).join(' ')).join(' ')).includes(w)));
  // whose? "wife's", "uppa", a name … else everyone
  const pre = localSearch(text); const whoId = pre.personFilter || null;
  if (whoId) { const own = hits.filter((e) => (e.owner || self()?.id) === whoId); if (own.length) hits = own; }
  return hits.filter((e) => !entryArchived(e)).slice(0, 6);
}

route('ask', async () => {
  const suggestions = ['My passport', 'Wife\'s Emirates ID', 'എന്റെ ലൈസൻസ്', 'Kids\' birth certificates', 'How many cars have I owned?', 'What expires soon?', 'Car insurance', 'Uppa ude Aadhaar'];
  app.innerHTML = `<div class="top"><div class="logo">✨</div><div class="grow"><b style="font-size:19px">Ask Vaulty</b><div class="small muted">${AI.aiEnabled() ? 'English · മലയാളം · Manglish' : 'Quick search · add free AI in More'}</div></div>${state.chat.length ? '<button class="iconbtn" id="clr">🧹</button>' : ''}</div>
   <div class="chat" id="chat"></div>
   <div class="composer"><div class="in"><button id="mic" title="Speak">🎙️</button><input id="msg" placeholder="Ask for any document…" enterkeyhint="send" autocomplete="off"><button class="send" id="send">➤</button></div></div>`;
  const chat = $('#chat');
  const draw = () => {
    chat.innerHTML = state.chat.length ? state.chat.map((m) => m.role === 'user' ? `<div class="bub me">${esc(m.text)}</div>` :
      `<div class="bub ai">${esc(m.text)}</div>${m.keys?.length ? `<div class="list">${m.keys.map((id) => K.entries().find((e) => e.id === id)).filter(Boolean).map((e) => `<button class="folder" data-kopen="${esc(e.id)}"><span style="font-size:24px">${KICON[e.kind] || '🔐'}</span><div class="grow"><b>${esc(e.title)}</b><div class="small muted">${esc(person(e.owner || self()?.id)?.name || '')} · tap to see & copy</div></div>›</button>`).join('')}</div>` : ''}${m.docs?.length ? `<div class="list">${m.docs.map((id) => vault.docs.find((d) => d.id === id)).filter(Boolean).map((d) => docRow(d)).join('')}</div>` : ''}`).join('')
      : `<div class="empty"><div class="e">💬</div>Ask in English or Malayalam.<br>I'll find it and you can share it right away.</div><div class="chips" style="flex-wrap:wrap;justify-content:center">${suggestions.map((s) => `<button class="chip" data-sug="${esc(s)}">${esc(s)}</button>`).join('')}</div>`;
    wireDocs(chat);
    chat.querySelectorAll('[data-sug]').forEach((b) => (b.onclick = () => send(b.dataset.sug)));
    chat.querySelectorAll('[data-kopen]').forEach((b) => (b.onclick = () => openKey(b.dataset.kopen)));
    window.scrollTo(0, document.body.scrollHeight);
  };
  const send = async (text) => {
    text = (text || '').trim(); if (!text) return;
    $('#msg').value = '';
    state.chat.push({ role: 'user', text });
    state.chat.push({ role: 'model', text: '…' }); draw();
    const slot = state.chat[state.chat.length - 1];
    const keyHits = await keysSearch(text);
    if (keyHits.length) {
      slot.text = keyHits.length === 1 ? `Here are the ${keyHits[0].title} details:` : `Found ${keyHits.length} saved:`;
      slot.keys = keyHits.map((e) => e.id);
      const docs = localSearch(text).slice(0, 3); if (docs.length && !/card|password|pin|cvv/i.test(text)) slot.docs = docs.map((d) => d.id);
      draw(); return;
    }
    try {
      const pre = localSearch(text);
      if (pre.askRelation) await askWho(pre.askRelation);
      if (AI.aiEnabled()) {
        const visible = vault.docs.filter((d) => !d.private);
        const lines = visible.map((d) => [d.id, d.title, person(d.personId)?.name || 'Household', d.type, d.category, d.country, d.expiryDate || '', stat(d), d.vehicle || '', d.year || ''].join(' | ')).join('\n');
        const pl = vault.people.map((p) => [p.id, p.name, p.relation, (p.aliases || []).slice(0, 4).join('/')].join(' | ')).join('\n');
        const hist = state.chat.slice(0, -2).map((m) => ({ role: m.role, text: m.role === 'model' ? JSON.stringify({ answer: m.text, doc_ids: m.docs || [] }) : m.text }));
        const r = await AI.ask(text, lines, pl, hist);
        slot.text = r.answer || 'Here you go:';
        slot.docs = r.doc_ids.filter((id) => visible.some((d) => d.id === id));
      } else {
        let res = localSearch(text);
        if (res.askRelation) { slot.text = '…'; draw(); if (await askWho(res.askRelation)) res = localSearch(text); }
        res = res.slice(0, 6);
        slot.text = res.length ? (res.length === 1 ? 'Here it is:' : `Found ${res.length}:`) : 'I couldn\'t find that. Try different words, or connect free AI in More for smarter answers.';
        slot.docs = res.map((d) => d.id);
      }
    } catch (e) {
      const res = localSearch(text).slice(0, 6);
      slot.text = res.length ? (res.length === 1 ? 'Here it is:' : `Found ${res.length}:`) : 'I couldn\'t find that – try other words.';
      slot.docs = res.map((d) => d.id);
    }
    draw();
    (slot.docs || []).slice(0, 2).forEach((id) => prefetch(vault.docs.find((d) => d.id === id)));
  };
  draw();
  $('#send').onclick = () => send($('#msg').value);
  $('#msg').onkeydown = (e) => { if (e.key === 'Enter') send(e.target.value); };
  const c = $('#clr'); if (c) c.onclick = () => { state.chat = []; render(); };
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const mic = $('#mic');
  let recState = null;
  // record with the microphone and let the AI write it down (works in the iPhone home-screen app)
  const recordVoice = async () => {
    if (recState) { recState.stop(); return; }
    if (!AI.aiEnabled()) return toast('Voice needs AI – connect it in More, or use the 🎤 on your keyboard', 4500);
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { return toast('Allow the microphone for Vaulty (Settings › Safari › Microphone), or use the 🎤 on your keyboard', 5000); }
    const type = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg'].find((t) => window.MediaRecorder?.isTypeSupported?.(t)) || '';
    const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined); const parts = [];
    rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
    const timer = setTimeout(() => rec.state === 'recording' && rec.stop(), 30000);
    rec.onstop = async () => {
      clearTimeout(timer); stream.getTracks().forEach((t) => t.stop()); recState = null; mic.classList.remove('rec');
      const blob = new Blob(parts, { type: rec.mimeType || type || 'audio/mp4' });
      if (blob.size < 1500) return toast('Didn\'t hear anything – tap the mic and speak');
      toast('Writing what you said…', 2500);
      try { const text = await AI.transcribe(blob); if (text) send(text); else toast('Couldn\'t understand – try again'); }
      catch (e) { toast(e.message, 4000); }
    };
    rec.start(); recState = rec; mic.classList.add('rec');
    toast('Recording… tap the mic again when you finish', 3000);
  };
  mic.onclick = () => {
    if (recState) return recState.stop();
    const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
    if (!SR || LS.get('voiceRec') || (standalone && /iPhone|iPad/.test(navigator.userAgent))) return recordVoice();
    const rec = new SR(); rec.lang = LS.get('voiceLang', 'ml-IN'); rec.interimResults = false;
    toast(rec.lang === 'ml-IN' ? 'Listening… (Malayalam)' : 'Listening…', 2000);
    rec.onresult = (e) => send(e.results[0][0].transcript);
    rec.onerror = (e) => { if (/not-allowed|service-not-allowed|audio-capture|network/.test(e.error)) { LS.set('voiceRec', true); recordVoice(); } else if (e.error !== 'no-speech' && e.error !== 'aborted') toast('Voice: ' + e.error); };
    try { rec.start(); } catch { LS.set('voiceRec', true); recordVoice(); }
  };
});

// ---------------------------------------------------------------- PHOTO
route('photo', async () => {
  const st = state.photo ||= { preset: PH.PRESETS[0], bg: PH.PRESETS[0].bg, adj: { headScale: 1, dx: 0, dy: 0, brightness: 1 } };
  const P = st.preset;
  app.innerHTML = `<div class="top"><div class="logo">📸</div><div class="grow"><b style="font-size:19px">Passport photo maker</b><div class="small muted">Background removed on your phone · nothing uploaded</div></div></div>
   <div class="search"><span>🎯</span><input id="purpose" placeholder="What is it for? e.g. Indian passport, UAE visa…" value="${esc(st.purpose || '')}" enterkeyhint="go"></div>
   <div class="chips">${PH.PRESETS.map((p) => `<button class="chip ${p.id === P.id ? 'on' : ''}" data-p="${p.id}">${p.flag} ${esc(p.name)}</button>`).join('')}</div>
   <div class="note teal small"><b>${P.flag} ${esc(P.name)}</b> – ${esc(P.notes)}${P.custom ? ' <i>(AI-suggested; double-check the official site)</i>' : ''}</div>
   ${st.proc ? `
     <div class="row" style="margin-bottom:10px"><span class="grow small muted">Adjust, then share or save</span><button class="btn light" id="pdiscard">✕ Cancel</button></div>
     <div class="ph-wrap" id="phw"><canvas id="pc"></canvas><svg class="ph-guide" id="guide" viewBox="0 0 100 100" preserveAspectRatio="none"></svg></div>
     <h2>Background</h2>
     <div class="swatches">${['#ffffff', '#f2f2f2', '#dfe7ef', '#cfe3ff', '#3b82f6', '#1e3a8a', '#dc2626'].map((c) => `<button class="sw ${st.bg === c ? 'on' : ''}" data-bg="${c}" style="background:${c}"></button>`).join('')}<label class="sw" style="display:grid;place-items:center;background:conic-gradient(red,yellow,lime,cyan,blue,magenta,red)"><input type="color" id="bgc" value="${esc(st.bg)}" style="opacity:0;width:1px;height:1px"></label></div>
     <h2>Adjust</h2>
     <div class="slider"><span>Head size</span><input type="range" min="0.8" max="1.2" step="0.01" id="hs" value="${st.adj.headScale}"></div>
     <div class="slider"><span>Up / down</span><input type="range" min="-0.15" max="0.15" step="0.005" id="dy" value="${st.adj.dy}"></div>
     <div class="slider"><span>Left / right</span><input type="range" min="-0.15" max="0.15" step="0.005" id="dx" value="${st.adj.dx}"></div>
     <div class="slider"><span>Brightness</span><input type="range" min="0.8" max="1.3" step="0.01" id="br" value="${st.adj.brightness}"></div>
     <label class="row small" style="margin:8px 0"><input type="checkbox" id="gd" ${st.guide !== false ? 'checked' : ''}> Show face guide</label>
     <div class="field"><label>Save for</label><select id="pp">${vault.people.map((p) => `<option value="${esc(p.id)}" ${p.id === (st.personId || self()?.id) ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
     <div class="btns"><button class="btn grow" id="psh">⤴︎ Share</button><button class="btn ghost" id="pdl">⬇︎ Save JPG</button></div>
     <div class="btns" style="margin-top:8px"><button class="btn light grow" id="pv">☁︎ Save to Vaulty</button><button class="btn light grow" id="pprint">🖨️ 4×6 print sheet</button></div>
     <div class="btns" style="margin-top:8px"><label class="btn light block">🔄 Use another photo<input type="file" accept="image/*" hidden id="pf2"></label></div>
     <p class="tiny muted" id="pinfo"></p>
     <div class="note small">Tips: face the camera, neutral expression, no glasses, ears visible, even light. Some offices (ICP) don't accept photos edited by software, so for official submissions a plain white wall gives the safest result.</div>`
    : `<div class="card" style="text-align:center;padding:26px 16px"><div style="font-size:52px">🧑‍💼</div><p class="muted">Take a photo against any background. Vaulty removes it and sizes the photo for <b>${esc(P.name)}</b>.</p>
       <div class="btns" style="justify-content:center"><label class="btn">📷 Take photo<input type="file" accept="image/*" capture="user" hidden id="pf"></label><label class="btn ghost">🖼️ Choose photo<input type="file" accept="image/*" hidden id="pf3"></label></div>
       <p id="pst" class="small muted" style="margin-top:14px"></p></div>`}`;
  app.querySelector('.chip.on')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  app.querySelectorAll('[data-p]').forEach((b) => (b.onclick = () => { st.preset = PH.PRESETS.find((p) => p.id === b.dataset.p); st.bg = st.preset.bg; render(); }));
  const pin = $('#purpose');
  pin.onkeydown = async (e) => {
    if (e.key !== 'Enter') return;
    st.purpose = pin.value;
    const m = PH.matchPreset(pin.value);
    if (m) { st.preset = m; st.bg = m.bg; return render(); }
    if (!AI.aiEnabled()) return toast('Pick one of the presets, or add free AI in More to look up any country.');
    toast('Looking up the official size…');
    try {
      const sp = await AI.photoSpec(pin.value);
      const dpi = 600, w = sp.width_px || Math.round(sp.width_mm / 25.4 * dpi), h = sp.height_px || Math.round(sp.height_mm / 25.4 * dpi);
      st.preset = { id: 'custom', custom: true, name: sp.name || pin.value, flag: '🌍', w, h, bg: sp.background || '#ffffff', head: Math.min(0.85, Math.max(0.5, sp.head_ratio || 0.72)), maxKB: sp.max_kb || null, print: sp.width_mm ? [sp.width_mm, sp.height_mm] : null, notes: `${sp.width_mm || ''}×${sp.height_mm || ''} mm ${sp.notes || ''}` };
      st.bg = st.preset.bg; render();
    } catch (err) { toast(err.message); }
  };
  const start = async (file) => {
    if (!file) return;
    const s = $('#pst') || $('#pinfo');
    const job = {}; st.job = job;
    const cancelBtn = '<button class="btn light" id="pcancel" style="margin-top:10px">✕ Cancel</button>';
    const status = (m) => { if (s && st.job === job) { s.innerHTML = `<span class="spin"></span> ${esc(m)}<br>${cancelBtn}`; const c = $('#pcancel'); if (c) c.onclick = () => { st.job = null; toast('Cancelled'); render(); }; } };
    status('Starting…');
    try {
      const proc = await PH.processPhoto(file, status);
      if (st.job !== job) return; // cancelled while working
      st.job = null; st.proc = proc; st.adj = { headScale: 1, dx: 0, dy: 0, brightness: 1 }; render();
    } catch (e) { if (st.job === job && s) s.textContent = 'Sorry: ' + e.message; st.job = null; }
  };
  ['#pf', '#pf2', '#pf3'].forEach((id) => { const el = $(id); if (el) el.onchange = (e) => start(e.target.files[0]); });
  if (!st.proc) return;
  $('#pdiscard').onclick = () => { if (!confirm('Discard this photo and start over?')) return; st.proc = null; st.job = null; render(); };

  const canvas = $('#pc');
  const draw = () => {
    PH.renderPhoto(st.proc, st.preset, st.bg, st.adj, canvas);
    const g = $('#guide'), H = st.preset.h, hp = st.preset.head * st.adj.headScale;
    const top = (1 - hp) * 0.42 * 100;
    g.innerHTML = st.guide === false ? '' : `<ellipse cx="50" cy="${top + hp * 50}" rx="${hp * 50 * 0.68 * H / st.preset.w}" ry="${hp * 50}" fill="none" stroke="#22C55E" stroke-width="0.6" stroke-dasharray="2 1.5" vector-effect="non-scaling-stroke"/>`;
    $('#pinfo').textContent = `${st.preset.w}×${st.preset.h} px${st.preset.print ? ` · ${st.preset.print[0]}×${st.preset.print[1]} mm` : ''}${st.preset.maxKB ? ` · JPG under ${st.preset.maxKB} KB` : ''}${st.proc.face.guessed ? ' · face not detected – adjust with sliders' : ''}`;
  };
  draw();
  app.querySelectorAll('[data-bg]').forEach((b) => (b.onclick = () => { st.bg = b.dataset.bg; app.querySelectorAll('[data-bg]').forEach((x) => x.classList.toggle('on', x === b)); draw(); }));
  $('#bgc').oninput = (e) => { st.bg = e.target.value; draw(); };
  [['hs', 'headScale'], ['dy', 'dy'], ['dx', 'dx'], ['br', 'brightness']].forEach(([id, k]) => ($('#' + id).oninput = (e) => { st.adj[k] = +e.target.value; draw(); }));
  $('#gd').onchange = (e) => { st.guide = e.target.checked; draw(); };
  $('#pp').onchange = (e) => (st.personId = e.target.value);
  const fname = () => `${(person($('#pp').value)?.name || 'Photo').split(' ')[0]} ${st.preset.name.replace(/[^\w ]+/g, '')} ${new Date().toISOString().slice(0, 10)}.jpg`;
  const jpg = async () => new File([await PH.toJpeg(canvas, st.preset.maxKB)], fname(), { type: 'image/jpeg' });
  $('#pdl').onclick = async () => downloadFile(await jpg());
  $('#psh').onclick = async () => { const f = await jpg(); if (navigator.canShare?.({ files: [f] })) navigator.share({ files: [f] }).catch(() => {}); else downloadFile(f); };
  $('#pprint').onclick = async () => { const { blob, copies } = await PH.printSheet(canvas, st.preset); toast(`${copies} photos on a 4×6 in sheet`); downloadFile(new File([blob], fname().replace('.jpg', ' 4x6 sheet.jpg'), { type: 'image/jpeg' })); };
  $('#pv').onclick = async (e) => {
    e.target.disabled = true;
    try {
      const f = await jpg(); const pid = $('#pp').value;
      const folder = `files/${safeName(person(pid)?.name || 'Household')}/Photos & Signatures`;
      const it = await OD.upload(`${folder}/${f.name}`, f);
      const d = newDoc({ itemId: it.id, name: it.name, vaultPath: `${folder}/${it.name}`, size: f.size, modified: new Date().toISOString().slice(0, 10) }, { title: f.name.replace('.jpg', ''), type: 'photo', category: 'photos', personId: pid, year: new Date().getFullYear() });
      vault.docs.push(d); await save('Photo saved to Vaulty ✔︎');
    } catch (err) { toast(err.message); }
    e.target.disabled = false;
  };
});

// ---- "Keep my names & folders": for an already-organised folder (e.g. with 00_Document_Index.csv)
function personFromSeg(seg) {
  const s = normalize(String(seg).replace(/^\d+\s*/, '').replace(/\(.*?\)/g, ' ')).trim();
  if (!s || /\b(family|vehicles?|property|home|finance|travel|hajj|archive|other|files?|work|brothers)\b/.test(s)) return null;
  for (const p of vault.people) {
    const names = [p.name, ...(p.aliases || [])].map((x) => normalize(x)).filter(Boolean);
    if (names.some((n) => s === n || s.startsWith(n + ' ') || n.startsWith(s + ' ') || s.split(' ')[0] === n.split(' ')[0])) return p.id;
  }
  return null;
}
function parseIndexCsv(text) {
  const map = new Map();
  for (const line of text.split(/\r?\n/).slice(1)) {
    const cells = []; let cur = '', q = false;
    for (const ch of line) { if (ch === '"') q = !q; else if (ch === ',' && !q) { cells.push(cur); cur = ''; } else cur += ch; }
    cells.push(cur);
    if (cells.length >= 3) map.set(cells[2].trim(), cells[1].trim().toLowerCase());
  }
  return map;
}
/** Classify without renaming or re-sorting: owner from your top folders, archived from "Archive" folders / the index, expiry from "exp 2027-05-16" in the name. */
function keepClassify(f, statusMap) {
  const rel = f.rel || f.path;
  const c = classify({ ...f, path: rel }, vault.people, vault.settings?.rules || {});
  const segs = rel.split('/');
  const name = segs[segs.length - 1];
  const dirs = segs.slice(0, -1);
  const st = statusMap?.get(rel);
  const archived = st ? st === 'archived' : dirs.some((s) => /(^|\s)archive(\s|$)|expired & old|^old$/i.test(s));
  const top = dirs.filter((s) => !/archive|expired & old/i.test(s));
  let pid = null;
  if (top.length) { pid = personFromSeg(top[0]); if (!pid) for (const s of top.slice(1)) { pid = personFromSeg(s); if (pid) break; } }
  const m = name.match(/\b(?:exp|expiry|expires|valid to|valid till|valid until)\s*(\d{4}-\d{2}(?:-\d{2})?)/i);
  let exp = '';
  if (m) { exp = m[1]; if (exp.length === 7) { const [y, mo] = exp.split('-').map(Number); exp = `${exp}-${String(new Date(y, mo, 0).getDate()).padStart(2, '0')}`; } }
  return { ...c, personId: pid, old: archived, keep: true, title: name.replace(/\.[^.]+$/, ''), expiryDate: exp, reviewed: true };
}

/** Show what was found, let the user tick options / help sort, then run the copy. */
function reviewFiles(files, box, run, { statusMap = null, keepDefault = false } = {}) {
  const dups = findDuplicates(files);
  const already = new Set([...vault.docs.map((d) => d.source?.id), ...(vault.pending || []).map((p) => p.src?.id)].filter(Boolean));
  const opts = { media: false, dups: keepDefault, keep: keepDefault };
  const sortC = files.map((f) => classify(f, vault.people, vault.settings?.rules || {}));
  const keepC = files.map((f) => keepClassify(f, statusMap));
  let items = [];
  const build = () => { items = files.map((f, i) => ({ f, c: opts.keep ? keepC[i] : sortC[i] })); };
  build();
  const pick = () => items.filter(({ f, c }) => !already.has(f.id) && (!c.skip || (opts.media && c.media)) && (opts.dups || !dups.has(f.path)));
  const sum = () => {
    const list = pick(); const byCat = {}; const byP = {};
    list.forEach(({ c }) => { byCat[c.category || 'other'] = (byCat[c.category || 'other'] || 0) + 1; const pn = person(c.personId)?.name || 'Household'; byP[pn] = (byP[pn] || 0) + 1; });
    const mb = (list.reduce((a, x) => a + (x.f.size || 0), 0) / 1048576).toFixed(0);
    box.innerHTML = `<div class="card"><b>${files.length} files found</b> · ${already.size ? already.size + ' already in Vaulty · ' : ''}${dups.size ? `<a href="#" id="seeDup">${dups.size} duplicate copies</a>` : '0 duplicates'} · ${items.filter((x) => x.c.skip).length} videos/audio/system files
      <div class="seg" style="margin:12px 0 6px"><button id="o_keep1" class="${opts.keep ? 'on' : ''}">Keep my names & folders</button><button id="o_keep0" class="${opts.keep ? '' : 'on'}">Let Vaulty sort & rename</button></div>
      <p class="tiny muted" style="margin:0 0 8px">${opts.keep ? `Copied <b>exactly</b> as they are – same file names, same folders${statusMap ? ', Active / Archived from your index' : ', anything in an “Archive” folder stays archived'}. Vaulty only reads owner, type and “exp” dates for search & reminders. e.g. <i>${esc((list[0]?.f.rel || list[0]?.f.path || '').slice(0, 90))}</i>` : 'Vaulty renames files clearly and puts them into its own Person › Category folders.'}</p>
      <label class="row small" style="margin-top:10px"><input type="checkbox" id="o_d" ${opts.dups ? 'checked' : ''}> Include duplicate copies</label>
      <label class="row small"><input type="checkbox" id="o_m" ${opts.media ? 'checked' : ''}> Include videos, audio & design files</label>
      <h2>Will copy ${list.length} files (${mb} MB)</h2>
      <table class="mini">${CATEGORIES.filter((c) => byCat[c.id]).map((c) => `<tr><td>${c.icon} ${esc(catLabel(c.id))}</td><td>${byCat[c.id]}</td></tr>`).join('')}</table>
      <h2>By person</h2><table class="mini">${Object.entries(byP).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${v}</td></tr>`).join('')}</table>
      ${(() => { const u = list.filter(({ c }) => isUnsure(c) && !c.reviewed); return u.length ? `<div class="note" style="margin-top:14px">🤔 <b>${u.length} files are unclear</b> – no name in the file or unknown type.<br><button class="btn" id="helpSort" style="margin-top:8px">Help sort them (2 min)</button> <span class="small muted">or copy now and sort later</span></div>` : ''; })()}
      <div style="height:14px"></div><button class="btn block" id="go">📥 Copy ${list.length} files into Vaulty</button>
      <p class="tiny muted">You can leave this screen open; if it stops, tap Scan again and it continues where it left off.</p></div>`;
    $('#o_d').onchange = (e) => { opts.dups = e.target.checked; sum(); };
    $('#o_keep1').onclick = () => { opts.keep = true; opts.dups = true; build(); sum(); };
    $('#o_keep0').onclick = () => { opts.keep = false; opts.dups = false; build(); sum(); };
    const sd = $('#seeDup'); if (sd) sd.onclick = (e) => { e.preventDefault(); const gs = duplicateGroups(files); sheet(`<b style="font-size:19px">📑 ${dups.size} duplicate copies</b><p class="small muted">Same file saved under different names or in different folders. Only the first one is copied (tick “Include duplicate copies” to keep them all).</p><div class="list">${gs.slice(0, 80).map((g) => `<div class="card small"><b>✓ ${esc(g.keep.path)}</b>${g.copies.map((c) => `<div class="muted" style="word-break:break-all">＝ ${esc(c.path)}</div>`).join('')}</div>`).join('')}</div>`); };
    $('#o_m').onchange = (e) => { opts.media = e.target.checked; sum(); };
    $('#go').onclick = () => run(list, box);
    const hs = $('#helpSort');
    if (hs) hs.onclick = () => {
      const u = list.filter(({ c }) => isUnsure(c) && !c.reviewed);
      sortHelper(u.map(({ f, c }) => ({ id: f.id, title: f.path.split('/').pop(), sub: f.path, thumb: () => OD.sourceThumb(f), personId: c.personId, category: c.category, ref: c })), {
    title: 'Help sort unclear files', canSkip: true,
    onDone: (rows) => {
      for (const r of rows) {
        const c = r.ref; c.reviewed = true;
        if (r.skip) { const it = items.find((x) => x.c === c); if (it) { it.c.skip = true; it.c.skipReason = 'skipped by you'; } continue; }
        if (r.touched) { c.personId = r.personId; c.category = r.category; c.type = typeForCategory(c.type, r.category); c.typeFromFolder = false; }
      }
      toast('Thanks – sorted ✔︎'); sum();
    },
      });
    };
  };
  sum();
}

// ---------------------------------------------------------------- IMPORT (copy from existing OneDrive folder – read only)
route('import', async () => {
  const src = LS.get('sourceFolder', vault.settings?.sourceFolder || CONFIG.defaultSourceFolder);
  app.innerHTML = `<div class="top"><button class="iconbtn" onclick="history.back()">‹</button><h1 class="grow">Import documents</h1></div>
   ${vault.docs.length ? `<div class="note">You have ${vault.docs.length} documents. Add more any time – from the same folder (only new files are copied) or a different one. For single documents, use <b>＋ Add document</b> on Home.</div>` : ''}
   <div class="note teal">Vaulty <b>copies</b> your files into <b>OneDrive › Apps › Vaulty</b>, sorted by person and category. Your existing folder is only read – nothing in it is moved, renamed or changed.</div>
   ${mode() === 'member' ? '<div class="note">Import is done by the vault owner. You are using a shared vault.</div>' : `
   <div class="field"><label>Folder in your OneDrive to copy from</label>
     <button class="folder" id="pickF"><span style="font-size:26px">📁</span><div class="grow"><b id="srcName">${esc(src.split('/').pop() || 'OneDrive')}</b><div class="small muted" id="srcPath">${esc(src ? 'OneDrive › ' + src.split('/').join(' › ') : 'Tap to choose')}</div></div><span class="small" style="color:var(--pri);font-weight:700">Change ›</span></button>
     <input id="srcF" type="hidden" value="${esc(src)}"></div>
   <button class="btn block" id="scan">🔍 Scan OneDrive folder</button>
   <div class="orline"><span>or</span></div>
   <label class="folder" style="cursor:pointer"><span style="font-size:26px">💻</span><div class="grow"><b>A folder on this ${/iPhone|iPad|Android/.test(navigator.userAgent) ? 'phone' : 'computer'}</b><div class="small muted">${/iPhone|iPad|Android/.test(navigator.userAgent) ? 'Pick files from the Files app (select all inside a folder)' : 'e.g. a folder on your MacBook – all sub-folders included'}</div></div><span class="small" style="color:var(--pri);font-weight:700">Choose ›</span>
     <input type="file" id="localF" multiple ${/iPhone|iPad|Android/.test(navigator.userAgent) ? '' : 'webkitdirectory directory'} hidden></label>
   <div id="imp" style="margin-top:14px"></div>`}`;
  const lf = $('#localF');
  if (lf) lf.onchange = () => {
    const box = $('#imp');
    const ymd = (t) => new Date(t).toISOString().slice(0, 10);
    const all = [...lf.files].filter((f) => !/^\.|\/\./.test(f.webkitRelativePath || f.name) && !/\.(ds_store|ini|tmp|lnk)$/i.test(f.name));
    const idxFile = all.find((f) => /^00[_ ]?document[_ ]?index\.csv$/i.test(f.name));
    const files = all.filter((f) => f !== idxFile).map((file) => {
      const path = file.webkitRelativePath || file.name;
      const rel = path.includes('/') ? path.split('/').slice(1).join('/') : path;   // inside the folder you picked
      return { id: `local:${path}:${file.size}`, path, rel, size: file.size, modified: ymd(file.lastModified || Date.now()), hash: '', local: file };
    });
    if (!files.length) return (box.innerHTML = '<div class="note">No files found in that folder.</div>');
    box.scrollIntoView({ behavior: 'smooth' });
    (async () => {
      // same size → compare contents, so only true copies count as duplicates
      const bySize = new Map(); files.forEach((f) => { const k = f.size + '|' + extOf(f.path).toLowerCase(); bySize.set(k, [...(bySize.get(k) || []), f]); });
      const check = [...bySize.values()].filter((g) => g.length > 1).flat();
      for (const [i, f] of check.entries()) {
        box.innerHTML = `<span class="spin"></span> Checking for duplicates… ${i + 1}/${check.length}`;
        try { const h = await crypto.subtle.digest('SHA-256', await f.local.arrayBuffer()); f.hash = 'sha:' + [...new Uint8Array(h)].slice(0, 16).map((x) => x.toString(16).padStart(2, '0')).join(''); } catch {}
      }
      files.forEach((f) => { if (!f.hash) f.hash = 'u:' + f.id; });   // unique size → can't be a copy
      const statusMap = idxFile ? parseIndexCsv(await idxFile.text()) : null;
      const organised = !!statusMap || files.filter((f) => /^\d{2}\s/.test(f.rel)).length > files.length * 0.6;
      reviewFiles(files, box, runLocalImport, { statusMap, keepDefault: organised });
    })();
  };
  const b = $('#scan'); if (!b) return;
  const showSrc = (p) => { $('#srcF').value = p; $('#srcName').textContent = p.split('/').pop() || 'OneDrive'; $('#srcPath').textContent = 'OneDrive › ' + (p ? p.split('/').join(' › ') : '(everything)'); };
  $('#pickF').onclick = () => pickFolder($('#srcF').value.trim(), (p) => { showSrc(p); LS.set('sourceFolder', p); $('#imp').innerHTML = ''; });
  b.onclick = async () => {
    const box = $('#imp'); b.disabled = true;
    let path = $('#srcF').value.trim().replace(/^\/+|\/+$/g, '');
    try {
      box.innerHTML = '<span class="spin"></span> Finding folder…';
      path = await OD.resolveSourcePath(path); showSrc(path); LS.set('sourceFolder', path);
      const files = await OD.scanSource(path, (n) => (box.innerHTML = `<span class="spin"></span> Found ${n} files…`));
      const organised = files.filter((f) => /^\d{2}\s/.test(f.path)).length > files.length * 0.6;
      reviewFiles(files.filter((f) => !/(^|\/)00[_ ]?document[_ ]?index\.csv$/i.test(f.path)), box, runImport, { keepDefault: organised });
      sum();
    } catch (e) { box.innerHTML = `<div class="note">Could not open that folder: ${esc(e.message)}<br>Tap the folder above to choose it.</div>`; if (e.status === 404) pickFolder('', (p) => { showSrc(p); LS.set('sourceFolder', p); box.innerHTML = ''; }); }
    b.disabled = false;
  };
});


/** Tap-through folder picker for your existing OneDrive (read only). */
function pickFolder(start, onPick) {
  let cur = '';
  const s = sheet(`<b style="font-size:19px">Choose a folder</b><div class="crumbs" id="pf_c"></div><div class="list" id="pf_l"></div><div style="height:12px"></div><button class="btn block" id="pf_ok">Use this folder</button>`);
  const show = async (path) => {
    cur = path;
    const parts = path ? path.split('/') : [];
    s.querySelector('#pf_c').innerHTML = `<a data-p="">OneDrive</a>${parts.map((p, i) => ` › <a data-p="${esc(parts.slice(0, i + 1).join('/'))}">${esc(p)}</a>`).join('')}`;
    s.querySelectorAll('[data-p]').forEach((x) => (x.onclick = () => show(x.dataset.p)));
    const l = s.querySelector('#pf_l'); l.innerHTML = '<div class="empty"><span class="spin"></span></div>';
    try {
      const fs = await OD.listMyFolders(path);
      l.innerHTML = fs.map((f) => `<button class="folder" data-f="${esc(f.name)}"><span style="font-size:22px">📁</span><div class="grow"><b>${esc(f.name)}</b><div class="small muted">${f.count} items</div></div>›</button>`).join('') || '<p class="small muted">No sub-folders here.</p>';
      l.querySelectorAll('[data-f]').forEach((x) => (x.onclick = () => show((path ? path + '/' : '') + x.dataset.f)));
    } catch (e) { l.innerHTML = `<div class="note">${esc(e.message)}</div>`; }
    s.querySelector('#pf_ok').textContent = path ? `Use “${parts[parts.length - 1]}”` : 'Use whole OneDrive';
  };
  s.querySelector('#pf_ok').onclick = () => { onPick(cur); s.close(); };
  OD.resolveSourcePath(start).then(show, () => show(''));
}

async function runImport(list, box) {
  const t0 = Date.now();
  // clear names, numbered in date order when several share a name
  const sorting = list.filter((x) => !x.c.keep);
  sorting.forEach((x) => { if (x.c.category === 'property') x.c.property = propName(x.f.path); });
  const named = sorting.map((x) => ({ x, title: titleFor(x.f.path, x.c), sortKey: (x.c.year || '') + (x.f.modified || '') + x.f.path }));
  numberSeries(named);
  named.forEach((n) => { n.x.c.title = n.title; });
  const used = new Set((vault.pending || []).map((p) => (p.folder + '/' + p.name).toLowerCase()));
  vault.pending ||= [];
  keepAwake();
  box.innerHTML = `<div class="card"><b id="ip">Sending to OneDrive…</b><div class="progress" style="margin:12px 0"><i id="ib" style="width:0"></i></div><div class="small muted" id="il"></div>
    <p class="tiny muted">OneDrive copies the files on its own servers. Keep Vaulty open for this first step (about ${Math.max(1, Math.round(list.length / 250))} min) – after that it continues even if your phone locks.</p><button class="btn light block" id="stop" style="margin-top:8px">Pause</button></div>`;
  let stop = false; $('#stop').onclick = () => { stop = true; $('#stop').textContent = 'Pausing…'; };
  let sent = 0, viaPhone = 0, failed = 0;
  const queue = [...list];
  const worker = async () => {
    while (queue.length && !stop) {
      const { f, c } = queue.shift();
      const ext = extOf(f.path);
      let folder, name;
      if (c.keep) { const r = (f.rel || f.path).split('/'); name = r.pop().replace(/[\\:*?"<>|]/g, '-'); folder = ['files', ...r.map((s) => s.replace(/[\\:*?"<>|]/g, '-'))].join('/'); }
      else {
        folder = folderFor(c, c.personId); name = safeName(c.title) + ext;
        for (let k = 2; used.has((folder + '/' + name).toLowerCase()); k++) name = safeName(c.title) + ` (${k})` + ext;
      }
      used.add((folder + '/' + name).toLowerCase());
      const meta = { name, folder, hash: f.hash, src: { id: f.id, driveId: f.driveId, path: f.path }, size: f.size, modified: f.modified, c: { ...c, vehicle: c.vehicle?.name || c.vehicle || null } };
      try {
        const folderId = await OD.requestCopy(f, folder, name).catch(() => false);
        if (folderId) { vault.pending.push({ ...meta, folderId }); }
        else { const it = await OD.copyViaPhone(f, folder, name); addImported(meta, it); viaPhone++; }
      } catch (e) { failed++; console.warn('import failed', f.path, e); }
      sent++;
      $('#ib').style.width = Math.round((sent / list.length) * 100) + '%';
      $('#ip').textContent = `Sent ${sent} of ${list.length} to OneDrive${failed ? ` · ${failed} failed` : ''}`;
      const eta = Math.round(((Date.now() - t0) / sent) * (list.length - sent) / 60000);
      $('#il').textContent = `${f.path.split('/').pop()}${eta > 0 ? ' · about ' + eta + ' min left' : ''}`;
      if (sent % 40 === 0) await save();
    }
  };
  await Promise.all([worker(), worker(), worker(), worker(), worker(), worker()]);
  await save();
  if (!stop) {
    $('#ip').textContent = 'OneDrive is copying… checking which files are done';
    await finishPending((done, left) => { $('#il').textContent = `${done} ready · ${left} still copying`; });
  }
  letSleep();
  const left = (vault.pending || []).length;
  if (!stop && !left) { vault.settings ||= {}; vault.settings.importedAt = new Date().toISOString(); await save(); }
  markLatest(vault.docs);
  const toArchive = vault.docs.filter((d) => !d.keepPath && stat(d) === 'old' && d.itemId && !/\/Old\//.test(d.path || ''));
  if (toArchive.length) { $('#ip') && ($('#ip').textContent = `Archiving ${toArchive.length} older copies…`); await archiveFiles(toArchive); }
  box.innerHTML = `<div class="card" style="text-align:center"><div style="font-size:48px">${stop ? '⏸️' : left ? '⏳' : '🎉'}</div><b>${stop ? 'Paused' : left ? 'Almost done' : 'All done!'}</b>
    <p class="muted">${stop ? 'Tap Scan again any time to continue.' : left ? `${left} files are still being copied by OneDrive – Vaulty adds them automatically next time you open it.` : 'Your documents are in Apps › Vaulty.'} Your original folder is unchanged.${viaPhone ? ` (${viaPhone} copied through the phone.)` : ''}${failed ? ` ${failed} failed – tap Scan again to retry.` : ''}</p>
    ${vault.docs.some((d) => d.unsure) ? `<a class="btn ghost" href="#/review" style="margin-bottom:8px">🤔 Sort ${vault.docs.filter((d) => d.unsure).length} unclear files</a><br>` : ''}
    <button class="btn ghost" id="chkLocks" style="margin-bottom:8px">🔑 Check for password-protected PDFs</button><br>
    <a class="btn" href="#/">Open my vault</a></div>`;
  $('#chkLocks').onclick = findLockedPdfs;
}

/** Copy files picked from this computer / phone into Apps/Vaulty (sorted, clearly named). Originals untouched. */
async function runLocalImport(list, box) {
  const t0 = Date.now();
  const sorting = list.filter((x) => !x.c.keep);
  sorting.forEach((x) => { if (x.c.category === 'property') x.c.property = propName(x.f.path); });
  const named = sorting.map((x) => ({ x, title: titleFor(x.f.path, x.c), sortKey: (x.c.year || '') + (x.f.modified || '') + x.f.path }));
  numberSeries(named);
  named.forEach((n) => { n.x.c.title = n.title; });
  const used = new Set(vault.docs.map((d) => (d.path || '').toLowerCase()));
  keepAwake();
  const mb = (list.reduce((s, x) => s + (x.f.size || 0), 0) / 1048576).toFixed(0);
  box.innerHTML = `<div class="card"><b id="ip">Uploading to OneDrive…</b><div class="progress" style="margin:12px 0"><i id="ib" style="width:0"></i></div><div class="small muted" id="il"></div>
    <p class="tiny muted">${list.length} files · ${mb} MB. Keep Vaulty open until this finishes – the screen stays on. You can pause and continue later; nothing is uploaded twice.</p><button class="btn light block" id="stop" style="margin-top:8px">Pause</button></div>`;
  let stop = false; $('#stop').onclick = () => { stop = true; $('#stop').textContent = 'Pausing…'; };
  let sent = 0, failed = 0, bytes = 0;
  const total = list.reduce((s, x) => s + (x.f.size || 0), 0) || 1;
  const queue = [...list];
  const worker = async () => {
    while (queue.length && !stop) {
      const { f, c } = queue.shift();
      const ext = extOf(f.path);
      let folder, name;
      if (c.keep) { const r = (f.rel || f.path).split('/'); name = r.pop().replace(/[\\:*?"<>|]/g, '-'); folder = ['files', ...r.map((s) => s.replace(/[\\:*?"<>|]/g, '-'))].join('/'); }
      else {
        folder = folderFor(c, c.personId); name = safeName(c.title) + ext;
        for (let k = 2; used.has((folder + '/' + name).toLowerCase()); k++) name = safeName(c.title) + ` (${k})` + ext;
      }
      used.add((folder + '/' + name).toLowerCase());
      const meta = { name, folder, hash: '', src: { id: f.id, path: f.path }, size: f.size, modified: f.modified, c: { ...c, vehicle: c.vehicle?.name || c.vehicle || null } };
      try {
        const it = await OD.upload(`${folder}/${name}`, f.local, { conflict: c.keep ? 'replace' : 'rename' });
        const d = addImported(meta, it); d.source = { id: f.id, path: 'This computer › ' + f.path };
      } catch (e) { failed++; console.warn('upload failed', f.path, e); }
      sent++; bytes += f.size || 0;
      $('#ib').style.width = Math.round((bytes / total) * 100) + '%';
      $('#ip').textContent = `Uploaded ${sent} of ${list.length}${failed ? ` · ${failed} failed` : ''}`;
      const eta = Math.round(((Date.now() - t0) / bytes) * (total - bytes) / 60000);
      $('#il').textContent = `${f.path.split('/').pop()}${eta > 0 ? ' · about ' + eta + ' min left' : ''}`;
      if (sent % 25 === 0) await save();
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  await save();
  letSleep();
  if (!stop && !failed) { vault.settings ||= {}; vault.settings.importedAt = new Date().toISOString(); await save(); }
  markLatest(vault.docs);
  const toArchive = vault.docs.filter((d) => !d.keepPath && stat(d) === 'old' && d.itemId && !/\/Old\//.test(d.path || ''));
  if (toArchive.length) { $('#ip').textContent = `Archiving ${toArchive.length} older copies…`; await archiveFiles(toArchive); }
  box.innerHTML = `<div class="card" style="text-align:center"><div style="font-size:48px">${stop ? '⏸️' : '🎉'}</div><b>${stop ? 'Paused' : 'All done!'}</b>
    <p class="muted">${stop ? 'Choose the same folder again any time – files already uploaded are skipped.' : `${sent - failed} documents are in Apps › Vaulty, sorted by person and category.`} Your folder on this ${/iPhone|iPad|Android/.test(navigator.userAgent) ? 'phone' : 'computer'} is unchanged.${failed ? ` ${failed} failed – choose the folder again to retry them.` : ''}</p>
    ${vault.docs.some((d) => d.unsure) ? `<a class="btn ghost" href="#/review" style="margin-bottom:8px">🤔 Sort ${vault.docs.filter((d) => d.unsure).length} unclear files</a><br>` : ''}
    <button class="btn ghost" id="chkLocks" style="margin-bottom:8px">🔑 Check for password-protected PDFs</button><br>
    <button class="btn ghost" id="readNow" style="margin-bottom:8px">📖 Read inside the documents now</button><br>
    <a class="btn" href="#/">Open my vault</a></div>`;
  $('#chkLocks').onclick = findLockedPdfs;
  $('#readNow').onclick = () => readAllContents();
}

function addImported(meta, it) {
  const nd = newDoc({ itemId: it.id, name: it.name || meta.name, vaultPath: `${meta.folder}/${it.name || meta.name}`, size: meta.size, modified: meta.modified, hash: meta.hash || it.file?.hashes?.quickXorHash || it.file?.hashes?.sha1Hash || '', path: meta.src.path, source: { id: meta.src.id, path: meta.src.path } }, meta.c);
  if (isUnsure(meta.c) && !meta.c.reviewed) nd.unsure = true;
  if (meta.c.keep) {   // your own organised folder: names, folders and Active/Archived are yours
    Object.assign(nd, { keepPath: true, titleLocked: true, personLocked: true, typeLocked: false, status: meta.c.old ? 'old' : 'current', old: !!meta.c.old });
    if (meta.c.expiryDate) { nd.expiryDate = meta.c.expiryDate; nd.expiryLocked = true; }
  }
  vault.docs.push(nd);
  return nd;
}

/** Match OneDrive's finished copies to the index (also runs automatically when the app opens). */
async function finishPending(onTick = () => {}, rounds = 12) {
  for (let round = 0; round < rounds && (vault.pending || []).length; round++) {
    const byFolder = new Map();
    for (const p of vault.pending) { if (!byFolder.has(p.folderId)) byFolder.set(p.folderId, []); byFolder.get(p.folderId).push(p); }
    const known = new Set(vault.docs.map((d) => d.itemId));
    const stillWaiting = [];
    for (const [fid, ps] of byFolder) {
      let files = [];
      try { files = await OD.folderFiles(fid); } catch { stillWaiting.push(...ps); continue; }
      const byName = new Map(files.map((x) => [x.name.toLowerCase(), x]));
      for (const p of ps) {
        const it = byName.get(p.name.toLowerCase());
        if (it && !known.has(it.id)) { addImported(p, it); known.add(it.id); }
        else if (!it) { p.tries = (p.tries || 0) + 1; if (p.tries < 60) stillWaiting.push(p); }
      }
    }
    vault.pending = stillWaiting;
    onTick(vault.docs.length, stillWaiting.length);
    await save();
    if (stillWaiting.length) await sleep(round < 3 ? 3000 : 8000);
  }
}

const mode = () => OD.mode();

// ---------------------------------------------------------------- MORE / SETTINGS
route('more', async (sub) => {
  if (sub === 'family') return familyEditor();
  const meInfo = LS.get('me') || {};
  const root = LS.get('root') || {};
  app.innerHTML = `<div class="top"><h1 class="grow">More</h1></div>
   <div class="card row">${avatar({ name: meInfo.displayName, color: '#16A34A' })}<div class="grow"><b>${esc(meInfo.displayName || '')}</b><div class="small muted">${esc(meInfo.mail || meInfo.userPrincipalName || '')} · ${mode() === 'member' ? 'Family member' : 'Vault owner'}</div></div></div>
   <h2>Vault</h2><div class="list">
     <button class="folder" onclick="location.hash='#/import'"><span style="font-size:24px">📥</span><div class="grow"><b>Import documents</b><div class="small muted">From OneDrive or a folder on this computer – add more any time; nothing is copied twice</div></div>›</button>
     <button class="folder" onclick="location.hash='#/reminders'"><span style="font-size:24px">🔔</span><div class="grow"><b>Reminders</b><div class="small muted">Expiries, taxes, bills – add to calendar</div></div>›</button>
     <button class="folder" onclick="location.hash='#/more/family'"><span style="font-size:24px">👨‍👩‍👧‍👦</span><div class="grow"><b>Family members</b><div class="small muted">${vault.people.length} people · names, relations, nicknames</div></div>›</button>
     <button class="folder" id="shareV"><span style="font-size:24px">🤝</span><div class="grow"><b>Share with my wife / family</b><div class="small muted">Use Vaulty on another phone</div></div>›</button>
     ${root.webUrl ? `<a class="folder" href="${esc(root.webUrl)}" target="_blank" rel="noopener" style="text-decoration:none;color:inherit"><span style="font-size:24px">☁️</span><div class="grow"><b>Open vault folder in OneDrive</b><div class="small muted">Apps › Vaulty</div></div>›</a>` : ''}
     <button class="folder" onclick="location.hash='#/review'"><span style="font-size:24px">🤔</span><div class="grow"><b>Needs sorting</b><div class="small muted">${vault.docs.filter((d) => d.unsure).length} unclear documents</div></div>›</button>
     <button class="folder" id="rematch"><span style="font-size:24px">🧩</span><div class="grow"><b>Match documents to people</b><div class="small muted">Move each person's files into their own folder</div></div>›</button>
     <button class="folder" onclick="location.hash='#/dupes'"><span style="font-size:24px">📑</span><div class="grow"><b>Duplicates</b><div class="small muted">${dupGroups().length ? dupGroups().length + ' possible · ' : ''}Same document with different names</div></div>›</button>
     <button class="folder" id="locks"><span style="font-size:24px">🔑</span><div class="grow"><b>Password-protected PDFs</b><div class="small muted">${vault.docs.filter((d) => d.locked).length ? vault.docs.filter((d) => d.locked && !d.pdfPassword).length + ' still locked · ' + vault.docs.filter((d) => d.pdfPassword).length + ' unlocked' : 'Find locked PDFs and save their passwords'}</div></div>›</button>
     <button class="folder" id="tidy"><span style="font-size:24px">🏷️</span><div class="grow"><b>Tidy up names</b><div class="small muted">Clear names like “Shaheer – Passport – 2025”, numbered in date order</div></div>›</button>
     <button class="folder" id="exp"><span style="font-size:24px">📊</span><div class="grow"><b>Export list (CSV)</b><div class="small muted">All documents with expiry dates</div></div>›</button>
   </div>
   <h2>AI</h2>
   <div class="card">
     ${AI.aiEnabled() ? `<div class="row"><span style="font-size:26px">✅</span><div class="grow"><b>${esc(AI.providerName())} connected</b><div class="small muted">${esc(AI.aiModel())} · key kept in your OneDrive › Apps › Vaulty – works on every device using this vault</div></div></div>${mode() === 'owner' ? '<button class="pill" id="aiConnect" style="margin-top:10px">Change key (from clipboard)</button>' : ''}`
       : mode() === 'owner' ? `<div class="row"><span style="font-size:26px">🔌</span><div class="grow"><b>AI not connected</b><div class="small muted">Copy a key – <b>free</b> Google Gemini (aistudio.google.com › API key) or Claude (needs credit) – then tap Connect. Saved once in OneDrive for all your devices.</div></div></div><button class="btn block" id="aiConnect" style="margin-top:10px">Connect AI from clipboard</button>`
       : `<div class="row"><span style="font-size:26px">🔌</span><div class="grow"><b>AI not connected yet</b><div class="small muted">The vault owner connects it once – then it works here too</div></div></div>`}
     <label class="row small" style="margin:12px 0 6px"><input type="checkbox" id="ar" ${LS.get('aiRead', false) ? 'checked' : ''}> Allow “Read with AI” on documents</label>
     <div class="note small">Chat only sends the <b>list</b> of document names – never the files. “Read with AI” sends the one document you choose to the AI. ${AI.provider() === 'gemini' ? 'On the free Gemini plan Google may use requests to improve its products – leave it off for sensitive papers.' : 'Anthropic does not use API data to train its models.'} Cards & passwords and documents marked 🔒 Private are never sent.</div>
     <div class="field"><label>Voice input language</label><select id="vl"><option value="ml-IN" ${LS.get('voiceLang', 'ml-IN') === 'ml-IN' ? 'selected' : ''}>മലയാളം</option><option value="en-IN" ${LS.get('voiceLang') === 'en-IN' ? 'selected' : ''}>English</option></select></div>
   </div>
   <h2>Appearance</h2><div class="seg" id="themeSeg"><button data-th="dark" class="${LS.get('theme', 'dark') === 'dark' ? 'on' : ''}">🌙 Dark</button><button data-th="light" class="${LS.get('theme') === 'light' ? 'on' : ''}">☀️ Light</button></div>
   <h2>Security</h2><div class="list">
     <button class="folder" id="pinB"><span style="font-size:24px">🔐</span><div class="grow"><b>${LS.get('pin') ? 'Change / remove PIN' : 'Set an app PIN'}</b><div class="small muted">Lock Vaulty when you leave it</div></div>›</button>
     <button class="folder" id="upd"><span style="font-size:24px">⬆️</span><div class="grow"><b>Update the app</b><div class="small muted">Load the newest version · this is build ${APP_BUILD}</div></div>›</button>
     <button class="folder" id="out"><span style="font-size:24px">🚪</span><div class="grow"><b>Sign out</b></div>›</button>
     <button class="folder" id="empty"><span style="font-size:24px">🧹</span><div class="grow"><b style="color:var(--red)">Empty Vaulty (start over)</b><div class="small muted">Delete everything in Apps › Vaulty – originals stay safe</div></div>›</button>
   </div>
   <p class="tiny muted" style="text-align:center;margin-top:24px">Vaulty · your files stay in your own OneDrive</p>`;
  $('#ar').onchange = (e) => { LS.set('aiRead', e.target.checked); toast('Saved ✔︎'); };
  $('#vl').onchange = (e) => { LS.set('voiceLang', e.target.value); toast('Saved ✔︎'); };
  const aic = $('#aiConnect'); if (aic) aic.onclick = async () => {
    let key = '';
    try { key = (await navigator.clipboard.readText()).trim(); } catch { return toast('Allow Vaulty to read the clipboard, then try again'); }
    const kind = AI.keyKind(key);
    if (!kind || key.length < 30) return toast('No AI key on the clipboard – copy a Gemini key (AIza…) or a Claude key (sk-ant-…) first');
    aic.disabled = true; aic.textContent = 'Connecting…';
    try {
      const { pick } = await AI.findModel(key);
      await OD.saveAiConfig({ provider: kind, key, model: pick });
      LS.del('claudeKey'); LS.del('geminiKey');
      if (kind === 'claude') { LS.set('claudeKey', key); LS.set('claudeModel', pick); } else { LS.set('geminiKey', key); LS.set('geminiModel', pick); }
      toast(`✨ ${AI.providerName()} connected on all your devices`); render();
    } catch (e) { toast('Could not connect: ' + e.message); aic.disabled = false; aic.textContent = 'Connect AI from clipboard'; }
  };
  app.querySelectorAll('#themeSeg [data-th]').forEach((b) => (b.onclick = () => { LS.set('theme', b.dataset.th); document.documentElement.classList.toggle('light', b.dataset.th === 'light'); app.querySelectorAll('#themeSeg button').forEach((x) => x.classList.toggle('on', x === b)); }));
  $('#out').onclick = () => { if (confirm('Sign out of Vaulty on this device?')) OD.signOut(); };
  $('#exp').onclick = () => {
    const rows = [['Title', 'Person', 'Type', 'Category', 'Country', 'Number', 'Issued', 'Expiry', 'Status', 'Vehicle', 'File']].concat(vault.docs.map((d) => [d.title, person(d.personId)?.name || 'Household', TYPES[d.type]?.label, catLabel(d.category), d.country, d.private ? '' : d.number, d.issueDate, d.expiryDate, stat(d), d.vehicle, d.path]));
    downloadFile(new File(['﻿' + rows.map((r) => r.map((x) => `"${String(x ?? '').replace(/"/g, '""')}"`).join(',')).join('\n')], 'Vaulty documents.csv', { type: 'text/csv' }));
  };
  $('#pinB').onclick = setPin;
  $('#empty').onclick = emptyVault;
  $('#upd').onclick = async () => { try { for (const r of await navigator.serviceWorker?.getRegistrations?.() || []) await r.update(); for (const k of await caches.keys()) if (k.startsWith('vaulty-v')) await caches.delete(k); } catch {} location.reload(); };
  $('#tidy').onclick = tidyNames;
  if ($('#rescan')) $('#rescan').onclick = rescanAll;
  if ($('#readall')) $('#readall').onclick = () => readAllContents(false);
  $('#rematch').onclick = rematchPeople;
  $('#locks').onclick = () => (vault.docs.some((d) => isPdf(d.name) && d.locked === undefined) ? findLockedPdfs() : unlockSheet(vault.docs.filter((d) => d.locked)));
  $('#shareV').onclick = () => {
    if (mode() === 'member') return sheet(`<b style="font-size:19px">Shared vault</b><p class="muted">You're using a vault shared by the owner.</p>`);
    const url = location.origin + location.pathname;
    sheet(`<b style="font-size:19px">Share Vaulty with your wife</b>
     <p><b>Option A – easiest:</b> on her phone open <a href="${esc(url)}">${esc(url)}</a>, tap <b>Add to Home Screen</b>, and sign in with <b>your</b> Microsoft account. Same vault, same documents.</p>
     <p><b>Option B – her own account:</b></p>
     <ol class="small" style="line-height:1.6"><li>Open <b>OneDrive › Apps › Vaulty</b> (button on the More screen) and <b>Share</b> it with her email, with <b>Can edit</b>.</li><li>Copy that sharing link.</li><li>On her phone open Vaulty, choose <b>“Join a family vault”</b> and paste the link.</li></ol>
     <p class="small muted">Either way the documents live only in your OneDrive.</p>`);
  };
});

function familyEditor() {
  app.innerHTML = `<div class="top"><button class="iconbtn" onclick="history.back()">‹</button><h1 class="grow">Family</h1></div>
   <p class="small muted">Nicknames help search and AI, e.g. “uppa”, “mol”, or how a name is spelled in file names.</p>
   <div class="list" id="fl">${vault.people.map((p, i) => `<div class="card">
     <div class="row">${avatar(p)}<div class="grow"><div class="field" style="margin:0"><input data-i="${i}" data-k="name" value="${esc(p.name)}"></div></div><input type="color" data-i="${i}" data-k="color" value="${esc(p.color || '#94a3b8')}" style="width:40px;height:40px;border:0;background:none"></div>
     <div class="row" style="margin-top:8px"><select data-i="${i}" data-k="relation" style="flex:1;padding:10px;border-radius:12px;border:1px solid var(--line);background:var(--card)">${['self', 'wife', 'husband', 'daughter', 'son', 'father', 'mother', 'brother', 'sister', 'family'].map((r) => `<option ${r === p.relation ? 'selected' : ''}>${r}</option>`).join('')}</select></div>
     <div class="field" style="margin:8px 0 0"><input data-i="${i}" data-k="aliases" value="${esc((p.aliases || []).join(', '))}" placeholder="nicknames, comma separated"></div>
     <button class="chip" data-photo="${i}" style="margin-top:8px">🖼️ ${photoDocOf(p) ? 'Change picture' : 'Choose picture'}</button></div>`).join('')}</div>
   <div class="btns" style="margin-top:12px"><button class="btn ghost grow" id="addP">＋ Add person</button><button class="btn grow" id="saveP">Save & find their documents</button></div>
   <div class="btns" style="margin-top:8px"><label class="btn light grow">📄 Load family setup file<input type="file" accept=".json,application/json" hidden id="ldS"></label></div>`;
  app.querySelectorAll('[data-i]').forEach((el) => (el.onchange = () => { const p = vault.people[+el.dataset.i]; p[el.dataset.k] = el.dataset.k === 'aliases' ? el.value.split(',').map((s) => s.trim()).filter(Boolean) : el.value; }));
  app.querySelectorAll('[data-photo]').forEach((b) => (b.onclick = () => choosePhoto(vault.people[+b.dataset.photo])));
  $('#addP').onclick = () => { const n = prompt('Full name (as it appears in file names, e.g. Aslaha Shaheer)'); if (!n) return; const rel = prompt('Relation – wife, daughter, son, father, mother, brother, sister or family', 'family') || 'family'; vault.people.push({ id: uid(), name: n.trim(), relation: rel.trim().toLowerCase(), color: '#' + (0x300000 + Math.floor(Math.random() * 0x9fffff)).toString(16).padStart(6, '0'), aliases: [] }); familyEditor(); };
  $('#saveP').onclick = async () => { await save('Family saved ✔︎'); rematchPeople(); };
  $('#ldS').onchange = async (e) => { try { mergeSetup(JSON.parse(await e.target.files[0].text())); await save('Setup loaded ✔︎'); familyEditor(); rematchPeople(); } catch { toast('That is not a valid setup file'); } };
}


/** Remove everything Vaulty saved (Apps › Vaulty) – originals are never touched. Goes to the OneDrive recycle bin. */
function emptyVault() {
  if (mode() === 'member') return toast('Only the vault owner can empty Vaulty');
  const s = sheet(`<b style="font-size:19px;color:var(--red)">Empty Vaulty</b>
    <p class="small">This deletes <b>all ${vault.docs.length} documents Vaulty copied</b> into OneDrive › Apps › Vaulty, plus its list. They go to your <b>OneDrive recycle bin</b> (restorable there for a while).</p>
    <div class="note teal small">Your original folder (e.g. “01 PERSONAL DOCUMENTS”) is <b>not touched</b>, and your <b>Keys (cards & passwords) stay as they are</b>. You can import again afterwards.</div>
    <label class="row small" style="margin:10px 0"><input type="checkbox" id="ev_keep" checked> Keep family members, reminders, saved passwords and settings</label>
    <div class="field"><label>Type DELETE to confirm</label><input id="ev_t" autocomplete="off" autocapitalize="characters"></div>
    <button class="btn danger block" id="ev_go">🗑 Empty Vaulty</button>`);
  s.querySelector('#ev_go').onclick = async (e) => {
    if (s.querySelector('#ev_t').value.trim().toUpperCase() !== 'DELETE') return toast('Type DELETE to confirm');
    e.target.disabled = true; e.target.innerHTML = '<span class="spin"></span> Emptying…';
    try {
      try { const f = await OD.itemByPath('files'); await OD.deleteItem(f.id); } catch (err) { if (err.status !== 404) throw err; }
      const keep = s.querySelector('#ev_keep').checked;
      const fresh = { version: 1, created: new Date().toISOString(), docs: [], deleted: [], pending: [],
        people: keep ? vault.people : [vault.people.find((p) => p.relation === 'self') || { id: 'me', name: 'Me', relation: 'self', color: '#0f766e', aliases: [] }],
        reminders: keep ? vault.reminders : [], passwords: keep ? vault.passwords : [], settings: keep ? { ...vault.settings, importedAt: null } : { sourceFolder: vault.settings?.sourceFolder } };
      fresh._etag = vault._etag;
      vault = fresh; bag.clear(); LS.set('bag', []); thumbCache.clear();
      await OD.saveVault(vault);
      s.close(); toast('Vaulty is empty – ready for a fresh import'); location.hash = '#/import'; render();
    } catch (err) { toast('Could not empty: ' + err.message); e.target.disabled = false; e.target.textContent = '🗑 Empty Vaulty'; }
  };
}


/** Pick which photo is a member's picture (their photos first, then any photo). */
function choosePhoto(p) {
  const mine = vault.docs.filter((d) => d.personId === p.id && isImg(d.name) && ['photo', 'passport'].includes(d.type));
  const others = vault.docs.filter((d) => d.type === 'photo' && isImg(d.name) && d.personId !== p.id);
  const s = sheet(`<b style="font-size:19px">Picture for ${esc(p.name.split(' ')[0])}</b><p class="small muted">Tap a passport photo. No photo yet? Make one in the 📸 Photo tab and save it for ${esc(p.name.split(' ')[0])}.</p>
    <div class="tiles">${[...mine, ...others].slice(0, 60).map((d) => `<div class="tile" data-ph="${esc(d.id)}"><div class="tile-img thumb" data-thumb="${esc(d.itemId)}" data-name="${esc(d.name)}"><span class="tile-ic">🖼️</span></div><div class="tile-s">${esc(person(d.personId)?.name.split(' ')[0] || '')} ${esc(String(d.year || ''))}</div></div>`).join('') || '<p class="muted">No photos in Vaulty yet.</p>'}</div>
    ${p.photoDocId ? '<button class="btn light block" id="ph_none" style="margin-top:10px">Use automatic choice</button>' : ''}`);
  lazyThumbs(s);
  s.querySelectorAll('[data-ph]').forEach((t) => (t.onclick = async () => { p.photoDocId = t.dataset.ph; await save('Picture set ✔︎'); s.close(); render(); }));
  const n = s.querySelector('#ph_none'); if (n) n.onclick = async () => { delete p.photoDocId; await save(); s.close(); render(); };
}

// ---------------------------------------------------------------- PIN lock
async function hash(s) { return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('vaulty:' + s)))).map((b) => b.toString(16).padStart(2, '0')).join(''); }
function pinPad(title, onDone) {
  const el = document.createElement('div'); el.className = 'lock';
  let v = '';
  el.innerHTML = `<div class="logo" style="background:#fff;color:#16A34A">V</div><b style="font-size:19px">${esc(title)}</b><div class="dots">${'<i></i>'.repeat(4)}</div>
   <div class="pad">${[1, 2, 3, 4, 5, 6, 7, 8, 9, '', 0, '⌫'].map((k) => `<button ${k === '' ? 'style="visibility:hidden"' : ''} data-k="${k}">${k}</button>`).join('')}</div>`;
  const dots = () => el.querySelectorAll('.dots i').forEach((d, i) => d.classList.toggle('f', i < v.length));
  el.querySelectorAll('[data-k]').forEach((b) => (b.onclick = async () => {
    const k = b.dataset.k; if (k === '⌫') v = v.slice(0, -1); else if (v.length < 4) v += k; dots();
    if (v.length === 4) { const ok = await onDone(v); if (ok) el.remove(); else { v = ''; dots(); el.animate([{ transform: 'translateX(-8px)' }, { transform: 'translateX(8px)' }, { transform: 'none' }], 250); } }
  }));
  document.body.appendChild(el);
  return el;
}
function lockIfNeeded() {
  const h = LS.get('pin'); if (!h || document.querySelector('.lock')) return;
  pinPad('Enter PIN', async (v) => (await hash(v)) === h);
}
function setPin() {
  if (LS.get('pin') && confirm('Remove the PIN?')) { LS.del('pin'); toast('PIN removed'); return render(); }
  pinPad('Choose a 4-digit PIN', async (a) => { setTimeout(() => pinPad('Repeat the PIN', async (b) => { if (a !== b) { toast('PINs did not match'); return true; } LS.set('pin', await hash(a)); toast('PIN set 🔐'); render(); return true; }), 50); return true; });
}
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => { if (document.hidden) hiddenAt = Date.now(); else if (hiddenAt && Date.now() - hiddenAt > 60000) lockIfNeeded(); });

// ---------------------------------------------------------------- FIRST RUN / BOOT
function welcome(err) {
  $('#tabs').hidden = true;
  app.innerHTML = `<div class="hero"><div class="logo">V</div><h1>Vaulty</h1><p class="muted">Your family's documents, ready to share in two taps.</p></div>
   ${err ? `<div class="note">${esc(err)}</div>` : ''}
   ${OD.clientId() ? '' : `<div class="card"><b>One-time setup</b><p class="small muted">Paste the Application (client) ID from your Microsoft app registration (see SETUP guide).</p><div class="field"><input id="cid" placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"></div></div><div style="height:12px"></div>`}
   <div class="list">
    <button class="btn block" id="own">Sign in with Microsoft – my vault</button>
    <details class="card"><summary>👪 Join a family vault (wife / family)</summary><p class="small muted">Paste the OneDrive sharing link of the Vaulty folder the owner shared with you.</p><div class="field"><input id="link" placeholder="https://1drv.ms/f/…"></div><button class="btn ghost block" id="join">Join with my Microsoft account</button></details>
   </div>
   <p class="tiny muted" style="text-align:center;margin-top:24px">Vaulty only reads your existing files. It saves its own copies in OneDrive › Apps › Vaulty.</p>`;
  const cid = () => { const i = $('#cid'); if (i) { if (!/^[0-9a-f-]{36}$/i.test(i.value.trim())) { toast('Please paste a valid client ID'); return false; } LS.set('clientId', i.value.trim()); } return true; };
  $('#own').onclick = () => { if (!cid()) return; LS.set('mode', 'owner'); LS.del('root'); OD.signIn(); };
  $('#join').onclick = () => { if (!cid()) return; const l = $('#link').value.trim(); if (!/^https?:\/\//.test(l)) return toast('Paste the sharing link'); LS.set('mode', 'member'); LS.set('shareLink', l); LS.del('root'); OD.signIn(); };
}

async function firstVault() {
  // Create vault.json – optionally from the private family setup file
  $('#tabs').hidden = true;
  return new Promise((resolve) => {
    app.innerHTML = `<div class="hero"><div class="logo">V</div><h1>Welcome 🎉</h1><p class="muted">Let's set up your family vault.</p></div>
     <div class="card"><b>Family setup file</b><p class="small muted">If you have <code>family.setup.json</code> (made for you with the names of your family), load it here. Otherwise start with just you and add people later.</p>
     <div class="btns"><label class="btn grow">📄 Load setup file<input type="file" accept=".json,application/json" hidden id="sf"></label><button class="btn ghost grow" id="blank">Start fresh</button></div></div>`;
    const make = async (setup) => {
      const meI = await OD.me().catch(() => ({}));
      const v = { version: 1, created: new Date().toISOString(), people: setup?.people || [{ id: 'me', name: meI.displayName || 'Me', relation: 'self', color: '#0f766e', aliases: [] }], docs: [], deleted: [], settings: { sourceFolder: setup?.sourceFolder || CONFIG.defaultSourceFolder, rules: setup?.rules || {} } };
      if (setup?.sourceFolder) LS.set('sourceFolder', setup.sourceFolder);
      await OD.saveVault(v).catch(() => {});
      resolve(v);
    };
    $('#sf').onchange = async (e) => { try { make(JSON.parse(await e.target.files[0].text())); } catch { toast('That file is not a valid setup file'); } };
    $('#blank').onclick = () => make(null);
  });
}

/** AI key lives in OneDrive (Apps/Vaulty/ai.json) so every device just works. */
async function syncAiConfig() {
  const cfg = await OD.loadAiConfig();
  LS.del('claudeKey'); LS.del('geminiKey');
  const kind = cfg?.key ? (cfg.provider || AI.keyKind(cfg.key) || 'gemini') : '';
  if (kind === 'claude') { LS.set('claudeKey', cfg.key); if (cfg.model) LS.set('claudeModel', cfg.model); }
  else if (kind === 'gemini') { LS.set('geminiKey', cfg.key); if (cfg.model && /gemini/.test(cfg.model)) LS.set('geminiModel', cfg.model); }
}
async function boot() {
  lockIfNeeded();
  let signedIn = false;
  try { signedIn = await OD.handleRedirect(); } catch (e) { return welcome(e.message); }
  if (!signedIn || !OD.clientId()) return welcome();
  try {
    await OD.resolveRoot();
    OD.me().catch(() => {});
    vault = await OD.loadVault();
    if (!vault) vault = await firstVault();
    vault.people ||= []; vault.docs ||= []; vault.deleted ||= []; vault.reminders ||= [];
    if (!vault.settings?.countriesV2) { let n = 0; for (const d of vault.docs) { if (d.countryLocked) continue; const c = detectCountry(d.source?.path || d.path || d.name, d.type, d.country); if (c && c !== d.country) { d.country = c; n++; } } (vault.settings ||= {}).countriesV2 = true; if (n) save(`🌍 Countries recognised for ${n} documents`); }
    markLatest(vault.docs);
    if (location.hash === '#/inbox') location.hash = '#/';
    if (!location.hash && vault.docs.length === 0 && mode() === 'owner') location.hash = '#/import';
    render();
    checkSharedInbox().catch(() => {});
    syncAiConfig().then(() => { if (location.hash.startsWith('#/more') && !document.querySelector('.sheet-bg')) render(); }).catch(() => {});
    if ((vault.pending || []).length) finishPending(() => {}, 3).then(() => { if (!vault.pending.length) { (vault.settings ||= {}).importedAt ||= new Date().toISOString(); save(`Import finished – ${vault.docs.length} documents 🎉`); } render(); }).catch(() => {});
    setTimeout(remindOnOpen, 800);
    if (LS.get('readingActive') && mode() === 'owner') setTimeout(() => readAllContents(false, true), 2500);
  } catch (e) {
    if (e.message === 'NOT_SIGNED_IN') return welcome();
    if (e.message === 'NO_SHARE_LINK') return welcome('Paste the sharing link to join a family vault.');
    const cached = LS.get('vaultCache');
    if (cached) { vault = cached; vault._offline = true; toast('Offline – showing saved list'); return render(); }
    welcome('Could not open your vault: ' + e.message);
  }
}
// ---------------------------------------------------------------- KEYS (passwords, bank & card details – encrypted)
const KICON = { bank: '🏦', card: '💳', login: '🔐', note: '📝' };
const digitsOf = (v) => String(v).replace(/\D/g, '');
const fmtCard = (v) => digitsOf(v).replace(/(.{4})/g, '$1 ').trim();
function maskVal(f) {
  if (f.kind === 'card') return '•••• •••• •••• ' + digitsOf(f.value).slice(-4);
  return '•'.repeat(Math.min(10, Math.max(4, String(f.value).length)));
}
let clipTimer = null;
async function copySecret(v, label) {
  try { await navigator.clipboard.writeText(v); } catch { return toast('Could not copy'); }
  toast(`📋 ${label} copied – clipboard clears in 30 s`);
  clearTimeout(clipTimer);
  clipTimer = setTimeout(() => { if (document.hasFocus()) navigator.clipboard.writeText(' ').catch(() => {}); }, 30000);
}
addEventListener('keys-locked', () => { document.querySelectorAll('.sheet-bg.keys').forEach((s) => s.close()); if (location.hash.startsWith('#/keys')) render(); });
const keysSel = { on: false, ids: new Set() };
const keysFilter = { q: '', kind: LS.get('keysTab', 'bank') === 'login' ? 'login' : 'bank' };

route('keys', async () => {
  app.innerHTML = '<div class="splash" style="position:static;min-height:60dvh"><div class="spin"></div></div>';
  let st;
  try { st = await K.openPlain(OD); } catch (e) { app.innerHTML = `<div class="note">Could not reach OneDrive: ${esc(e.message)}</div>`; return; }
  if (st === 'legacy') return keysUnlock(true);   // old password-locked Keys: open once, then it stays open for good
  keysList();
});

function keysSetup() {
  app.innerHTML = `<div class="hero" style="padding-top:30px"><div style="font-size:54px">🔑</div><h1>Passwords & Cards</h1><button class="pill" id="kSwitch" style="display:block;margin:10px auto 0">${esc(person(keysWho())?.name?.split(' ')[0] || 'You')}'s Keys · switch person</button>
    <p class="muted">Bank details, card numbers, PINs and logins – locked with your master password, opened with ${K.bioName()}.</p></div>
    <div class="card">
      <div class="field"><label>Create a master password</label><input id="mp1" type="text" data-mask class="masked" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" data-bwignore data-1p-ignore data-lpignore="true" placeholder="At least 8 characters"></div>
      <div class="field"><label>Type it again</label><input id="mp2" type="text" data-mask class="masked" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" data-bwignore data-1p-ignore data-lpignore="true"></div>
      <div class="note small" style="margin:10px 0">You type it once on each device to turn on ${K.bioName()} – after that ${K.bioName()} opens Keys. ⚠️ Write it down safely: <b>if it's forgotten, only your recovery code can open Keys</b>.</div>
      <button class="btn block" id="mpGo">Create & lock</button>
    </div>
    <p class="small muted" style="text-align:center">🔒 Encrypted on this device (AES-256) before it is saved to OneDrive › Apps › Vaulty. Never sent to the AI, never in search.</p>`;
  addEyes(); $('#kSwitch').onclick = () => pickKeysUser();
  $('#mpGo').onclick = async () => {
    const a = $('#mp1').value, b = $('#mp2').value;
    if (a.length < 8) return toast('Use at least 8 characters');
    if (a !== b) return toast('The two passwords are different');
    $('#mpGo').disabled = true; $('#mpGo').textContent = 'Locking…';
    try { await K.create(OD, a); } catch (e) { toast(e.message); $('#mpGo').disabled = false; $('#mpGo').textContent = 'Try again'; return; }
    toast('🔑 Keys created');
    await render();
    if (await K.bioAvailable()) await quickGuide();
    showRecoveryCode();
  };
}

/** Add a 👁 show/hide button to password boxes so you can check what you typed. */
function addEyes(root = app) {
  root.querySelectorAll('input[data-mask]:not([data-eyed])').forEach((inp) => {
    inp.dataset.eyed = '1';
    const w = document.createElement('div'); w.className = 'pwwrap'; inp.parentNode.insertBefore(w, inp); w.appendChild(inp);
    const b = document.createElement('button'); b.type = 'button'; b.className = 'pweye'; b.textContent = '👁'; b.title = 'Show password';
    b.onclick = () => { const show = inp.classList.contains('masked'); inp.classList.toggle('masked', !show); b.textContent = show ? '🙈' : '👁'; b.title = show ? 'Hide password' : 'Show password'; inp.focus(); };
    w.appendChild(b);
  });
}

/** Ask for the master password if this session was opened with Face ID (some changes need it). */
async function needMaster() {
  if (K.hasRaw()) return true;
  const pw = prompt('Enter your master password'); if (!pw) return false;
  try { await K.unlock(OD, pw); return true; } catch (e) { toast(e.message); return false; }
}

/** One tap to turn on Face ID / Touch ID for this device (iPhone needs a fresh tap for it). */
function quickGuide() {
  return new Promise((done) => {
    const s = sheet(`<h2 style="margin-top:0">${K.bioName() === 'Face ID' ? '🙂' : '👆'} Use ${K.bioName()} from now on?</h2>
      <p class="small" style="margin-top:-4px">Next time, open Keys with ${K.bioName()} instead of typing your master password.</p>
      <p class="small muted">Your ${/iPhone|iPad/.test(navigator.userAgent) ? 'iPhone' : 'Mac'} may show a <b>“Save passkey”</b> box – that's just how it lets apps use ${K.bioName()}. Tap <b>Continue</b> (Apple Passwords or Bitwarden – either is fine).</p>
      <div id="qgErr"></div>
      <button class="btn block" id="qgGo">Turn on ${K.bioName()}</button>
      <button class="btn ghost block" data-x style="margin-top:8px">Not now</button>`);
    s.classList.add('keys');
    s.querySelector('[data-x]').onclick = () => { s.close(); done(false); };
    $('#qgGo', s).onclick = async () => {
      const b = $('#qgGo', s); b.disabled = true; b.textContent = 'Waiting…';
      try { await K.enableQuick(); s.close(); toast(`✅ ${K.bioName()} is on for this device`); done(true); if (location.hash.startsWith('#/keys') && K.isUnlocked()) keysList(); }
      catch (e) {
        b.disabled = false; b.textContent = 'Try again';
        $('#qgErr', s).innerHTML = `<div class="note small" style="margin-bottom:10px">${e.name === 'NotAllowedError' ? 'It was cancelled or blocked. Tap Try again, then Continue and Face ID.' : 'Didn\'t work.'}<br><span class="tiny muted">Details: ${esc(e.name)} – ${esc(e.message)}</span></div>`;
      }
    };
  });
}

/** Make a new recovery code and help the user keep it (email to self / copy / print). */
async function showRecoveryCode() {
  const code = K.newCode();
  try { await K.setRecoveryCode(OD, code); } catch (e) { return toast(e.message); }
  const me = LS.get('me') || {};
  const mail = keysWho() === self()?.id ? (me.mail || me.userPrincipalName || '') : '';  // someone else's Keys: they type their own email
  const body = `Vaulty Keys – recovery code\n\n${code}\n\nUse it in Vaulty › Keys › "Forgot? Use recovery code" if you forget your master password.\nKeep this email private. Made ${new Date().toLocaleDateString('en-GB')}.`;
  const s = sheet(`<h2 style="margin-top:0">🧾 Your recovery code</h2>
    <p class="small muted" style="margin-top:-6px">If you forget your password, this code opens Keys. Keep it somewhere only you can reach.</p>
    <div class="card" style="text-align:center;font-family:ui-monospace,Menlo,monospace;font-size:20px;font-weight:700;letter-spacing:1px;user-select:all">${code.replace(/-/g, '-<wbr>')}</div>
    <div class="btns"><a class="btn grow" href="mailto:${encodeURIComponent(mail)}?subject=${encodeURIComponent('Vaulty recovery code')}&body=${encodeURIComponent(body)}">✉️ Email it to myself</a><button class="btn ghost" id="rcC">📋 Copy</button><button class="btn ghost" id="rcP">🖨 Print</button></div>
    <div class="note small" style="margin-top:10px">Only one code works at a time – making a new one cancels the old one. Anyone with this code <b>and</b> your Microsoft login could open Keys, so keep that email account protected.</div>
    <button class="btn ghost block" data-x style="margin-top:10px">Done – I've saved it</button>`);
  s.classList.add('keys');
  s.querySelector('[data-x]').onclick = () => { s.close(); if (location.hash.startsWith('#/keys') && K.isUnlocked()) keysList(); };
  $('#rcC', s).onclick = () => copySecret(code, 'Recovery code');
  $('#rcP', s).onclick = () => { const w = window.open('', '_blank'); if (!w) return; w.document.write(`<title>Vaulty recovery code</title><body style="font-family:system-ui;padding:40px"><h2>Vaulty Keys – recovery code</h2><p style="font:700 26px ui-monospace,Menlo,monospace;letter-spacing:2px">${code}</p><p>Use in Vaulty › Keys › "Forgot? Use recovery code". Keep this paper safe at home.</p><p>${new Date().toLocaleDateString('en-GB')}</p></body>`); w.document.close(); w.print(); };
}

async function keysUnlock(migrate) {
  const quick = await K.quickAvailable();
  app.innerHTML = `<div class="hero" style="padding-top:50px"><div style="font-size:54px">🔓</div><h1>${migrate ? 'Open Keys one last time' : 'Keys are locked'}</h1>${migrate ? '<p class="small">Your passwords were locked before. Unlock once – after that Keys opens without any password, for you and Aslaha.</p>' : ''}<button class="pill" id="kSwitch" hidden></button><p class="muted">${quick ? `Use ${K.bioName()}` : 'Enter your master password'}</p></div>
    ${quick ? `<button class="btn block" id="bioB" style="height:58px;font-size:17px">${K.bioName() === 'Face ID' ? '🙂' : '👆'} Unlock with ${K.bioName()}</button>
      <button class="btn ghost block" id="usePw" style="margin-top:10px">Use master password</button>` : ''}
    <form class="card" id="ulF" autocomplete="off" ${quick ? 'hidden' : ''} style="margin-top:12px"><div class="field"><input id="mp" type="text" data-mask class="masked" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" data-bwignore data-1p-ignore data-lpignore="true" placeholder="Master password"></div>
    <button class="btn block" id="ulB">Unlock</button></form>
    <button class="pill" id="forgot" style="display:block;margin:14px auto 0">Forgot password? Use recovery code</button>
    <p class="small muted" style="text-align:center">Locks again after 5 minutes, or when you leave the app.</p>`;
  addEyes();
  $('#forgot').onclick = async () => {
    const c = prompt('Type your recovery code (from your email or the printed paper)'); if (!c) return;
    try {
      await K.unlockCode(OD, c);
      const p = prompt('Unlocked ✔︎  Now choose a NEW master password (at least 8 characters)');
      if (p && p.length >= 8) { await K.changePassword(OD, p); toast('🔁 New master password saved'); }
      render();
    } catch (e) { toast(e.message, 4000); }
  };
  if (quick) {
    $('#bioB').onclick = async () => { const b = $('#bioB'); b.disabled = true; try { await K.quickUnlock(OD); render(); } catch (err) { b.disabled = false; toast(`${K.bioName()} didn't open Keys (${err.name}: ${err.message})`, 7000); } };
    $('#usePw').onclick = () => { $('#ulF').hidden = false; $('#usePw').hidden = true; $('#mp').focus(); };
  }
  $('#ulF').onsubmit = async (e) => {
    e.preventDefault(); const b = $('#ulB'); b.disabled = true; b.textContent = 'Unlocking…';
    try { await K.unlock(OD, $('#mp').value); } catch (err) { toast(err.message); b.disabled = false; b.textContent = 'Unlock'; $('#mp').select(); return; }
    await render();
    if (!(await K.quickAvailable()) && await K.bioAvailable()) quickGuide();
  };
  if (!quick) setTimeout(() => $('#mp')?.focus(), 100);
}

// ---- Keys archive: expired cards go out of sight automatically; anything can be archived by hand
function expOf(sec) {
  const f = sec.fields.find((x) => /exp|valid|validity/i.test(x.label)); if (!f) return null;
  const all = [...String(f.value).matchAll(/(\d{1,2})\s*[\/.\-]\s*(\d{2,4})/g)]; if (!all.length) return null;
  const m = all[all.length - 1]; const mo = +m[1]; let y = +m[2]; if (y < 100) y += 2000;
  if (mo < 1 || mo > 12 || y < 1990 || y > 2100) return null;
  return new Date(y, mo, 0, 23, 59, 59);   // end of that month
}
const secExpired = (sec) => { const d = expOf(sec); return !!d && d < new Date(); };
const secArchived = (sec) => (sec.archived ?? secExpired(sec));
/** Whole entry archived: by hand, or every section that has a date has expired and there is nothing else in it. */
function entryArchived(e) {
  if (e.archived != null) return e.archived;
  const dated = e.sections.filter((s) => expOf(s));
  return dated.length > 0 && dated.length === e.sections.length && dated.every(secArchived);
}
/** Who uses Keys on this device – each person has completely separate Keys. */
const keysWho = () => { const w = LS.get('keysWho'); return (vault?.people || []).some((p) => p.id === w) ? w : self()?.id || ''; };
function applyKeysProfile() { const w = keysWho(); K.setProfile(w, w === self()?.id); }
/** Choose whose cards & passwords to see – any family member (parents too). Everyone using the app can see all. */
function pickKeysMember() {
  const count = (id) => K.entries().filter((e) => (e.owner || self()?.id) === id && !entryArchived(e)).length;
  const ppl = [...(vault?.people || [])].sort((x, y) => (y.relation === 'self') - (x.relation === 'self') || count(y.id) - count(x.id));
  const s = sheet(`<h2 style="margin-top:0">Whose cards & passwords?</h2><div class="list">${ppl.map((p) => `<button class="folder" data-pick="${esc(p.id)}">${avatar(p, true)}<div class="grow"><b>${esc(p.name)}</b><div class="small muted">${count(p.id) ? count(p.id) + ' saved' : 'nothing yet'}</div></div>${p.id === keysWho() ? '✓' : '›'}</button>`).join('')}</div>
    <p class="small muted">Not in the list? Add them in More › Family members.</p>`);
  s.querySelectorAll('[data-pick]').forEach((b) => (b.onclick = () => { LS.set('keysWho', b.dataset.pick); keysFilter.archive = false; s.close(); keysList(); }));
}
function pickKeysUser() {
  return new Promise((done) => {
    const ppl = (vault?.people || []).filter((p) => !/son|daughter|child/.test(p.relation || ''));
    const s = sheet(`<h2 style="margin-top:0">Who is using Keys here?</h2><p class="small muted" style="margin-top:-6px">Everyone has their own separate Keys with their own master password – nobody sees anyone else's.</p>
      <div class="list">${ppl.map((p) => `<button class="folder" data-pick="${esc(p.id)}">${avatar(p, true)}<div class="grow"><b>${esc(p.name)}</b>${p.id === keysWho() ? '<div class="small muted">using now</div>' : ''}</div>›</button>`).join('')}</div>`);
    s.classList.add('keys');
    s.querySelector('.sheet') && hydrateAvatars(s);
    s.querySelectorAll('[data-pick]').forEach((b) => (b.onclick = () => { LS.set('keysWho', b.dataset.pick); LS.set('keysWhoChosen', true); applyKeysProfile(); s.close(); done(true); render(); }));
  });
}
async function saveKey(e) { e.updated = new Date().toISOString(); const list = K.entries().map((x) => (x.id === e.id ? e : x)); await K.saveEntries(OD, list); }

function keysList() {
  const who = keysWho();
  const all = K.entries().filter((e) => (e.owner || self()?.id) === who);
  const q = keysFilter.q.toLowerCase().trim();
  const isBank = (e) => e.kind === 'bank' || e.kind === 'card';
  const match = (e) => (q ? true : (keysFilter.kind === 'bank' ? isBank(e) : !isBank(e)))
    && (!q || (e.title + ' ' + e.sections.map((s) => s.name + ' ' + s.fields.map((f) => f.label + ' ' + (f.secret ? '' : f.value)).join(' ')).join(' ')).toLowerCase().includes(q));
  const showArc = !!keysFilter.archive;
  const arcCount = all.filter(entryArchived).length, oldCards = all.filter((e) => !entryArchived(e)).reduce((n, e) => n + e.sections.filter(secArchived).length, 0);
  const list = all.filter(match).filter((e) => showArc ? (entryArchived(e) || e.sections.some(secArchived)) : !entryArchived(e)).sort((a, b) => (a.kind === 'login') - (b.kind === 'login') || a.title.localeCompare(b.title));
  const cards = showArc ? [] : all.filter((e) => !entryArchived(e)).flatMap((e) => e.sections.filter((s) => !secArchived(s)).flatMap((s) => s.fields.filter((f) => f.kind === 'card').map((f) => ({ e, s, f, exp: s.fields.find((x) => /exp|valid/i.test(x.label))?.value || '' }))));
  const sub = (e) => { const u = e.sections.flatMap((s) => s.fields).find((f) => !f.secret && /user|email|login|customer id/i.test(f.label)); return u ? u.value : e.sections.filter((s) => !secArchived(s)).map((s) => s.name).filter(Boolean).join(' · ') || ((n) => `${n} detail${n === 1 ? '' : 's'}`)(e.sections.reduce((n, s) => n + s.fields.length, 0)); };
  const pw = person(who) || self();
  app.innerHTML = `<div class="khead"><button class="kacct" id="kWho">${avatar(pw, true)}<div style="text-align:left;min-width:0"><div class="tiny muted">Cards & passwords of</div><b>${esc(pw?.name || 'Me')}</b></div><span class="muted">▾</span></button>
      ${keysSel.on ? '<button class="pill" id="kSelDone">Done</button>' : '<button class="pill" id="kSel">Select</button><button class="iconbtn" id="kAdd" title="Add">＋</button><button class="iconbtn" id="kMenu" title="More">⋯</button>'}</div>
    <div class="search"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input id="kq" placeholder="Search banks, cards, apps…" value="${esc(keysFilter.q)}" autocomplete="off"></div>
    <div class="ktabs">${[['bank', 'Banks'], ['login', 'Passwords']].map(([k, l]) => `<button data-kk="${k}" class="${keysFilter.kind === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    ${!all.length ? `<div class="card" style="text-align:center"><div style="font-size:40px">📥</div><b>Bring in your notes</b><p class="small muted">Nothing saved for ${esc(pw?.name?.split(' ')[0] || 'this person')} yet. Pick a Word, Excel or text file with their bank and login details, or add them one by one.</p><button class="btn block" id="kImp">Import from a document</button><button class="btn ghost block" id="kAdd2" style="margin-top:8px">Add one manually</button></div>` : ''}
    ${cards.length && keysFilter.kind === 'bank' && !q ? `<h2>Cards</h2><div class="vcards">${cards.map(({ e, s, f, exp }, i) => `<button class="vcard g${(i % 6) + 1}" data-ke="${esc(e.id)}"><span class="ty">${esc(e.title)}</span><span class="nm">${esc(s.name || f.label)}</span><span class="ft"><span class="no">•••• ${esc(digitsOf(f.value).slice(-4))}</span><span>${esc(exp)}</span></span></button>`).join('')}</div>` : ''}
    ${showArc ? `<div class="row" style="margin:14px 0 4px"><button class="pill" id="arcBack">‹ Back</button><h2 style="margin:0">🗄 Archive</h2></div><p class="small muted" style="margin-top:4px">Expired cards and things you archived. Open one to see it or restore it.</p>` : ''}
    ${list.length ? `${showArc ? '' : q ? '<h2>Results</h2>' : '<div style="height:12px"></div>'}<div class="list">${list.map((e) => `<button class="folder${keysSel.ids.has(e.id) ? ' ksel' : ''}" data-ke="${esc(e.id)}">${keysSel.on ? `<span class="kchk">${keysSel.ids.has(e.id) ? '✓' : ''}</span>` : ''}<span style="font-size:24px">${KICON[e.kind] || '🔐'}</span><div class="grow" style="min-width:0"><b>${esc(e.title)}</b><div class="small muted" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${showArc && !entryArchived(e) ? `${e.sections.filter(secArchived).length} old card${e.sections.filter(secArchived).length > 1 ? 's' : ''}` : esc(sub(e))}</div></div>›</button>`).join('')}</div>` : all.length ? `<p class="muted" style="text-align:center">${showArc ? 'Nothing archived yet' : 'Nothing matches'}</p>` : ''}
    ${!showArc && (arcCount || oldCards) ? `<button class="folder" id="arcOpen" style="width:100%;margin-top:16px"><span style="font-size:24px">🗄</span><div class="grow"><b>Archive</b><div class="small muted">${[arcCount ? `${arcCount} entr${arcCount > 1 ? 'ies' : 'y'}` : '', oldCards ? `${oldCards} old card${oldCards > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · ')}</div></div>›</button>` : ''}`;
  if ($('#arcOpen')) $('#arcOpen').onclick = () => { keysFilter.archive = true; keysList(); };
  if ($('#arcBack')) $('#arcBack').onclick = () => { keysFilter.archive = false; keysList(); };
  const kq = $('#kq'); kq.oninput = () => { keysFilter.q = kq.value; const pos = kq.selectionStart; keysList(); const n = $('#kq'); n.focus(); n.setSelectionRange(pos, pos); };
  app.querySelectorAll('[data-kk]').forEach((b) => (b.onclick = () => { keysFilter.kind = b.dataset.kk; LS.set('keysTab', b.dataset.kk); keysList(); }));
  hydrateAvatars(app);
  app.querySelectorAll('[data-ke]').forEach((b) => (b.onclick = () => {
    if (!keysSel.on) return openKey(b.dataset.ke);
    if (!b.classList.contains('folder')) return;
    keysSel.ids.has(b.dataset.ke) ? keysSel.ids.delete(b.dataset.ke) : keysSel.ids.add(b.dataset.ke); keysList();
  }));
  if ($('#kSel')) $('#kSel').onclick = () => { keysSel.on = true; keysSel.ids.clear(); keysList(); };
  if ($('#kSelDone')) $('#kSelDone').onclick = () => { keysSel.on = false; keysSel.ids.clear(); keysList(); };
  document.getElementById('kselbar')?.remove();
  if (keysSel.on) {
    const bar = document.createElement('div'); bar.id = 'kselbar'; bar.className = 'bagbar';
    const n = keysSel.ids.size, inArc = !!keysFilter.archive;
    bar.innerHTML = `<b class="grow">${n ? n + ' selected' : 'Tap items to select'}</b>
      <button class="pill" id="ksAll">All</button>
      <button class="btn" id="ksArc" ${n ? '' : 'disabled'}>${inArc ? '↩︎ Restore' : '🗄 Archive'}</button>
      <button class="btn danger" id="ksDel" ${n ? '' : 'disabled'}>🗑</button>`;
    document.body.appendChild(bar);
    $('#ksAll').onclick = () => { const allOn = list.every((e) => keysSel.ids.has(e.id)); list.forEach((e) => (allOn ? keysSel.ids.delete(e.id) : keysSel.ids.add(e.id))); keysList(); };
    $('#ksArc').onclick = async () => {
      const ids = keysSel.ids; const restore = inArc;
      const next = K.entries().map((e) => ids.has(e.id) ? { ...e, archived: !restore, sections: restore ? e.sections.map((s) => (secExpired(s) && s.archived == null ? { ...s, archived: false } : s)) : e.sections, updated: new Date().toISOString() } : e);
      try { await K.saveEntries(OD, next); toast(restore ? `↩︎ ${ids.size} restored` : `🗄 ${ids.size} moved to archive`); keysSel.on = false; keysSel.ids.clear(); keysList(); } catch (err) { toast(err.message); }
    };
    $('#ksDel').onclick = async () => {
      if (!confirm(`Delete ${keysSel.ids.size} item${keysSel.ids.size > 1 ? 's' : ''} for good? (Archive keeps them instead.)`)) return;
      try { await K.saveEntries(OD, K.entries().filter((e) => !keysSel.ids.has(e.id))); toast('🗑 Deleted'); keysSel.on = false; keysSel.ids.clear(); keysList(); } catch (err) { toast(err.message); }
    };
  }
  $('#kWho').onclick = pickKeysMember;
  if ($('#kAdd')) $('#kAdd').onclick = () => editKey(null);
  if ($('#kAdd2')) $('#kAdd2').onclick = () => editKey(null);
  if ($('#kImp')) $('#kImp').onclick = importKeys;
  if ($('#kMenu')) $('#kMenu').onclick = () => {
    const s = sheet(`<h2 style="margin-top:0">Keys</h2><div class="list">
      <button class="folder" id="m1"><span style="font-size:24px">📥</span><div class="grow"><b>Import from a document</b><div class="small muted">Word, Excel, CSV, text – read on this device</div></div>›</button>
      <button class="folder" id="m6"><span style="font-size:24px">👁</span><div class="grow"><b>${LS.get('keysHide', false) ? 'Show passwords openly' : 'Hide passwords until tapped'}</b><div class="small muted">Now: ${LS.get('keysHide', false) ? 'hidden as •••• until you tap 👁' : 'shown openly'}</div></div>›</button>
      <button class="folder" id="m9"><span style="font-size:24px">🧨</span><div class="grow"><b style="color:var(--red)">Empty Keys for everyone</b><div class="small muted">Deletes every member's cards & passwords – documents are not touched</div></div>›</button>
      <p class="tiny muted" style="text-align:center;margin:6px 0 0">Vaulty build ${APP_BUILD}</p>
      <button class="folder" id="m7"><span style="font-size:24px">🧹</span><div class="grow"><b style="color:var(--red)">Delete all of ${esc(person(keysWho())?.name?.split(' ')[0] || 'this person')}'s entries</b><div class="small muted">Start Keys fresh – then import your tidy file again</div></div>›</button></div>`);
    s.classList.add('keys');
    $('#m1', s).onclick = () => { s.close(); importKeys(); };
    $('#m9', s).onclick = async () => {
      if (prompt(`Delete ALL ${K.entries().length} cards & passwords for every family member? This can't be undone.\nType EMPTY KEYS to confirm.`)?.trim().toUpperCase() !== 'EMPTY KEYS') return;
      try { await K.saveEntries(OD, []); s.close(); toast('Keys emptied'); keysList(); } catch (e) { toast(e.message); }
    };
    $('#m7', s).onclick = async () => {
      const w = keysWho(), n = K.entries().filter((e) => (e.owner || self()?.id) === w).length;
      if (prompt(`Delete all ${n} of ${person(w)?.name || 'this person'}'s cards & passwords? This can't be undone.\nType DELETE to confirm.`) !== 'DELETE') return;
      try { await K.saveEntries(OD, K.entries().filter((e) => (e.owner || self()?.id) !== w)); s.close(); toast('🧹 Keys emptied'); keysList(); } catch (e) { toast(e.message); }
    };
    $('#m6', s).onclick = () => { LS.set('keysHide', !LS.get('keysHide', false)); s.close(); toast(LS.get('keysHide') ? 'Passwords hidden until tapped' : 'Passwords shown openly'); };
  };
}

function openKey(eid) {
  const e = K.entries().find((x) => x.id === eid); if (!e) return;
  const shown = new Set();
  const secHtml = (sec, si, old) => `<div class="ksec row" style="justify-content:space-between"><span>${esc(sec.name || (old ? 'Card' : ''))}${old && expOf(sec) ? ` · <span style="color:var(--red);text-transform:none">${secExpired(sec) ? 'expired' : 'archived'}</span>` : ''}</span>
      ${e.sections.length > 1 || old ? `<button class="pill" data-arc="${si}" style="font-size:12px;padding:4px 10px">${old ? '↩︎ Restore' : '🗄 Archive'}</button>` : ''}</div>
      <div class="kgroup" ${old ? 'style="opacity:.75"' : ''}>${sec.fields.map((f, fi) => { const k = si + '.' + fi, hide = f.secret && LS.get('keysHide', false), open = !hide || shown.has(k); const val = f.kind === 'card' ? fmtCard(f.value) : f.value; return `<div class="krow">
        <div class="grow" style="min-width:0"><div class="kl">${esc(f.label)}</div><div class="kv ${f.kind === 'card' || /^[\d\s+-]+$/.test(f.value) ? 'mono' : ''}">${esc(open ? val : maskVal(f))}</div></div>
        ${f.secret && LS.get('keysHide', false) ? `<button class="kbtn" data-show="${k}" title="${open ? 'Hide' : 'Show'}">${open ? '🙈' : '👁'}</button>` : ''}
        ${f.history?.length ? `<button class="kbtn" data-hist="${k}" title="Older values">🕘</button>` : ''}
        <button class="kbtn" data-copy="${k}" title="Copy">📋</button></div>
        ${f.history?.length && histOpen.has(k) ? `<div class="khist">${f.history.map((h, hi) => `<div class="krow" style="padding-left:28px"><div class="grow" style="min-width:0"><div class="kl">Old ${esc(f.label.toLowerCase())} · used until ${esc(fmtDate(h.until))}</div><div class="kv mono" style="font-size:15px;opacity:.8">${esc(h.value)}</div></div><button class="kbtn" data-hcopy="${k}.${hi}" title="Copy">📋</button></div>`).join('')}</div>` : ''}`; }).join('')}</div>`;
  const histOpen = new Set();
  const draw = () => {
    const whole = entryArchived(e);
    const cur = e.sections.map((sec, si) => [sec, si]).filter(([sec]) => whole || !secArchived(sec));
    const old = whole ? [] : e.sections.map((sec, si) => [sec, si]).filter(([sec]) => secArchived(sec));
    s.querySelector('.kbody').innerHTML = (whole ? `<div class="note small" style="margin-bottom:8px">🗄 This is in the archive${e.archived == null ? ' because its card has expired' : ''}.</div>` : '')
      + cur.map(([sec, si]) => secHtml(sec, si, false)).join('')
      + (old.length ? `<details style="margin-top:14px"><summary class="small muted" style="cursor:pointer;padding:6px 2px">🗄 ${old.length} old / expired card${old.length > 1 ? 's' : ''} – tap to see</summary>${old.map(([sec, si]) => secHtml(sec, si, true)).join('')}</details>` : '')
      + `<button class="btn ghost block" id="kArcAll" style="margin-top:16px">${whole ? '↩︎ Restore from archive' : '🗄 Move to archive'}</button>`;
    s.querySelectorAll('[data-show]').forEach((b) => (b.onclick = () => { const k = b.dataset.show; shown.has(k) ? shown.delete(k) : shown.add(k); draw(); }));
    s.querySelectorAll('[data-copy]').forEach((b) => (b.onclick = () => { const [si, fi] = b.dataset.copy.split('.').map(Number); const f = e.sections[si].fields[fi]; copySecret(f.kind === 'card' ? digitsOf(f.value) : f.value, f.label); }));
    s.querySelectorAll('[data-hist]').forEach((b) => (b.onclick = () => { const k = b.dataset.hist; histOpen.has(k) ? histOpen.delete(k) : histOpen.add(k); draw(); }));
    s.querySelectorAll('[data-hcopy]').forEach((b) => (b.onclick = () => { const [si, fi, hi] = b.dataset.hcopy.split('.').map(Number); const f = e.sections[si].fields[fi]; copySecret(f.history[hi].value, 'Old ' + f.label.toLowerCase()); }));
    s.querySelectorAll('[data-arc]').forEach((b) => (b.onclick = async () => {
      const sec = e.sections[+b.dataset.arc]; sec.archived = !secArchived(sec);
      try { await saveKey(e); toast(sec.archived ? '🗄 Moved to archive' : '↩︎ Restored'); draw(); keysList(); } catch (err) { toast(err.message); }
    }));
    $('#kArcAll', s).onclick = async () => {
      e.archived = !entryArchived(e);
      if (!e.archived) e.sections.forEach((sec) => { if (secExpired(sec) && sec.archived == null) sec.archived = false; });  // restoring an expired card: keep it visible
      try { await saveKey(e); toast(e.archived ? '🗄 Moved to archive' : '↩︎ Restored'); s.close(); keysList(); } catch (err) { toast(err.message); }
    };
  };
  const s = sheet(`<div class="row" style="margin-bottom:8px"><span style="font-size:28px">${KICON[e.kind] || '🔐'}</span><div class="grow"><b style="font-size:20px">${esc(e.title)}</b></div><button class="iconbtn" id="kEd" title="Edit">✎</button><button class="iconbtn" data-x>✕</button></div><div class="kbody"></div>`);
  s.classList.add('keys');
  s.querySelector('[data-x]').onclick = () => s.close();
  s.querySelector('#kEd').onclick = () => { s.close(); editKey(eid); };
  draw();
}

function editKey(eid) {
  const orig = eid ? K.entries().find((x) => x.id === eid) : null;
  const e = orig ? JSON.parse(JSON.stringify(orig)) : { id: uid(), owner: keysWho(), title: '', kind: keysFilter.kind === 'bank' ? 'bank' : 'login', sections: [{ name: '', fields: [{ label: 'Username', value: '' }, { label: 'Password', value: '', secret: true }] }] };
  const s = sheet(`<div class="row" style="margin-bottom:8px"><div class="grow"><b style="font-size:19px">${orig ? 'Edit' : 'Add'} key</b></div><button class="iconbtn" data-x>✕</button></div><div class="kedit"></div>
    <div class="btns" style="margin-top:12px"><button class="btn grow" id="kSave">Save</button>${orig ? '<button class="btn danger" id="kDel">Delete</button>' : ''}</div>`);
  s.classList.add('keys');
  s.querySelector('[data-x]').onclick = () => s.close();
  const draw = () => {
    s.querySelector('.kedit').innerHTML = `<div class="field"><label>Name</label><input data-t value="${esc(e.title)}" placeholder="e.g. Emirates NBD, Gmail"></div>
      <div class="field"><label>Type</label><select data-kind>${[['bank', '🏦 Bank'], ['card', '💳 Card'], ['login', '🔐 Login'], ['note', '📝 Note']].map(([k, l]) => `<option value="${k}" ${e.kind === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      ${e.sections.map((sec, si) => `<div class="card" style="padding:12px;margin:10px 0"><input class="ksecin" data-sn="${si}" value="${esc(sec.name)}" placeholder="Section (optional) – e.g. Credit card, Online banking">
        ${sec.fields.map((f, fi) => `<div class="kef"><input data-fl="${si}.${fi}" value="${esc(f.label)}" placeholder="Label"><input data-fv="${si}.${fi}" value="${esc(f.value)}" placeholder="Value" type="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" data-bwignore data-1p-ignore data-lpignore="true">
          ${LS.get('keysHide', false) ? `<button class="kbtn" data-fs="${si}.${fi}" title="${f.secret ? 'Hidden until tapped – tap to always show' : 'Always shown – tap to hide until tapped'}">${f.secret ? '🙈' : '👁'}</button>` : ''}<button class="kbtn" data-fd="${si}.${fi}" title="Remove">✕</button></div>`).join('')}
        <button class="pill" data-fa="${si}" style="margin-top:6px">＋ Field</button></div>`).join('')}
      <button class="pill" id="kSecAdd">＋ Section</button>`;
    const at = (v) => v.split('.').map(Number);
    s.querySelector('[data-t]').oninput = (ev) => (e.title = ev.target.value);
    s.querySelector('[data-kind]').onchange = (ev) => (e.kind = ev.target.value);
    s.querySelectorAll('[data-sn]').forEach((i) => (i.oninput = () => (e.sections[+i.dataset.sn].name = i.value)));
    s.querySelectorAll('[data-fl]').forEach((i) => (i.oninput = () => { const [a, b] = at(i.dataset.fl); e.sections[a].fields[b].label = i.value; }));
    s.querySelectorAll('[data-fv]').forEach((i) => (i.oninput = () => { const [a, b] = at(i.dataset.fv); const f = e.sections[a].fields[b]; f.value = i.value; f.kind = /card|number|no\b/i.test(f.label) && /^[\d\s-]{15,23}$/.test(f.value) ? 'card' : f.kind === 'card' ? undefined : f.kind; }));
    s.querySelectorAll('[data-fs]').forEach((b) => (b.onclick = () => { const [a, c] = at(b.dataset.fs); const f = e.sections[a].fields[c]; f.secret = !f.secret; draw(); }));
    s.querySelectorAll('[data-fd]').forEach((b) => (b.onclick = () => { const [a, c] = at(b.dataset.fd); e.sections[a].fields.splice(c, 1); draw(); }));
    s.querySelectorAll('[data-fa]').forEach((b) => (b.onclick = () => { e.sections[+b.dataset.fa].fields.push({ label: '', value: '' }); draw(); }));
    s.querySelector('#kSecAdd').onclick = () => { e.sections.push({ name: '', fields: [{ label: '', value: '' }] }); draw(); };
  };
  draw();
  s.querySelector('#kSave').onclick = async () => {
    if (!e.title.trim()) return toast('Give it a name');
    e.sections = e.sections.map((x) => ({ ...x, fields: x.fields.filter((f) => f.label.trim() || f.value.trim()) })).filter((x) => x.fields.length);
    // remember old values: a changed field keeps what it was before (newest first)
    if (orig) {
      const before = new Map(); orig.sections.forEach((sec) => sec.fields.forEach((f) => before.set(sec.name + '\u0001' + f.label.trim().toLowerCase(), f)));
      const today = new Date().toISOString().slice(0, 10);
      e.sections.forEach((sec) => sec.fields.forEach((f) => {
        const o = before.get(sec.name + '\u0001' + f.label.trim().toLowerCase());
        if (o && o.value && o.value !== f.value) f.history = [{ value: o.value, until: today }, ...(o.history || [])].filter((h, i, arr) => h.value !== f.value && arr.findIndex((x) => x.value === h.value) === i).slice(0, 10);
      }));
    }
    e.updated = new Date().toISOString();
    const list = K.entries().filter((x) => x.id !== e.id); list.push(e);
    try { await K.saveEntries(OD, list); toast('🔒 Saved'); s.close(); keysList(); } catch (err) { toast(err.message); }
  };
  const del = s.querySelector('#kDel');
  if (del) del.onclick = async () => {
    if (!confirm(`Delete "${e.title}" from your keys? This can't be undone.`)) return;
    try { await K.saveEntries(OD, K.entries().filter((x) => x.id !== e.id)); toast('Deleted'); s.close(); keysList(); } catch (err) { toast(err.message); }
  };
}

function importKeys() {
  const inp = document.createElement('input'); inp.type = 'file'; // no accept filter: iPhone greys out some Excel files when one is set – checked after picking
  inp.onchange = async () => {
    const file = inp.files[0]; if (!file) return;
    let found;
    if (!/\.(docx|xlsx|xlsm|xls|csv|tsv|txt|rtf|md|numbers)$/i.test(file.name)) return toast('Pick a Word (.docx), Excel (.xlsx), CSV or text file');
    try { found = await K.readFile(file); } catch (e) { return toast('Could not read that file: ' + e.message); }
    if (!found.length) return toast('No details found in that file');
    const existing = new Set(K.entries().filter((e) => (e.owner || self()?.id) === keysWho()).map((e) => e.title.toLowerCase()));
    const s = sheet(`<h2 style="margin-top:0">Found ${found.length} entries</h2><p class="small muted" style="margin-top:-6px">For <b>${esc(person(keysWho())?.name || 'you')}</b> · read on this device from “${esc(file.name)}”. Untick anything you don't want. You can edit any of them later.</p>
      <div class="list" style="max-height:46dvh;overflow:auto">${found.map((e, i) => `<label class="folder" style="cursor:pointer"><input type="checkbox" data-i="${i}" ${existing.has(e.title.toLowerCase()) || e.old ? '' : 'checked'}><span style="font-size:22px">${KICON[e.kind]}</span><div class="grow"><b>${esc(e.title)}</b><div class="small muted">${e.sections.reduce((n, x) => n + x.fields.length, 0)} details${existing.has(e.title.toLowerCase()) ? ' · already saved' : ''}${e.old ? ` · from “${esc(e.old)}” sheet` : ''}</div></div></label>`).join('')}</div>
      <button class="btn block" id="kImpGo" style="margin-top:12px">Lock & save</button>`);
    s.classList.add('keys');
    $('#kImpGo', s).onclick = async () => {
      const pick = [...s.querySelectorAll('[data-i]')].filter((c) => c.checked).map((c) => { const { old, ...e } = found[+c.dataset.i]; return { ...e, owner: keysWho() }; });
      try { await K.saveEntries(OD, [...K.entries(), ...pick]); } catch (e) { return toast(e.message); }
      s.close(); toast(`🔒 ${pick.length} saved`); keysList(); afterKeysImport(file.name);
    };
  };
  inp.click();
}

/** After importing, offer to remove plain (unencrypted) copies of the notes from Vaulty's documents. */
function afterKeysImport(fileName) {
  const base = fileName.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const plain = (vault?.docs || []).filter((d) => { const n = (d.name + ' ' + d.title).toLowerCase().replace(/[^a-z0-9]+/g, ' '); return (base && n.includes(base)) || /password|login notes|bank cards|pin codes/.test(n); });
  const s = sheet(`<h2 style="margin-top:0">✅ Saved – now tidy up the original</h2>
    <p class="small">Your details are now in Keys. You don't need the original file any more.</p>
    ${plain.length ? `<p class="small"><b>Vaulty also has ${plain.length} plain copy${plain.length > 1 ? 'ies' : ''} in its documents:</b></p><div class="list">${plain.map((d) => `<div class="folder"><span style="font-size:22px">📄</span><div class="grow"><b>${esc(d.title)}</b><div class="small muted">${esc(d.name)}</div></div></div>`).join('')}</div>
      <button class="btn danger block" id="kRm" style="margin-top:10px">Delete ${plain.length > 1 ? 'these copies' : 'this copy'} from Vaulty</button>` : ''}
    <div class="note small" style="margin-top:10px">Also delete the original “${esc(fileName)}” from your Mac / OneDrive / email once you've checked Keys looks right.</div>
    <button class="btn ghost block" data-x style="margin-top:10px">OK</button>`);
  s.classList.add('keys');
  s.querySelector('[data-x]').onclick = () => s.close();
  const rm = s.querySelector('#kRm'); if (rm) rm.onclick = async () => { if (await deleteDocs(plain)) s.close(); };
}

// auto-update: when the app comes back on screen, load a newer build straight away
async function checkForUpdate() {
  try {
    const r = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' });
    const { build } = await r.json();
    if (build > APP_BUILD && !document.querySelector('.sheet-bg') && !document.querySelector('input:focus,textarea:focus')) {
      (await navigator.serviceWorker?.getRegistration())?.update().catch(() => {});
      location.reload();
    }
  } catch {}
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkForUpdate(); });
setTimeout(checkForUpdate, 4000);

startIcons();

// desktop keyboard shortcuts
addEventListener('keydown', (e) => {
  if (!(e.metaKey || e.ctrlKey) || !vault) return;
  const k = e.key.toLowerCase();
  if (k === 'k') { e.preventDefault(); if (location.hash && location.hash !== '#/') { location.hash = '#/'; setTimeout(() => $('#q')?.focus(), 250); } else $('#q')?.focus(); }
  else if (k === 'n' && !e.shiftKey) { e.preventDefault(); addDocument(); }
});
boot();
