import { CONFIG } from './config.js';
import * as OD from './onedrive.js';
import { LS } from './onedrive.js';
import * as AI from './ai.js';
import * as PH from './photo.js';
import { CATEGORIES, CAT, TYPES, classify, findDuplicates, markLatest, statusOf, daysLeft, SYNONYMS, RELATION_WORDS, normalize } from './classify.js';

// ---------------------------------------------------------------- helpers
const $ = (s, el = document) => el.querySelector(s);
const app = $('#app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const fmtDate = (d) => d ? new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
const COUNTRY = { IN: '🇮🇳 India', AE: '🇦🇪 UAE', SA: '🇸🇦 Saudi', AZ: '🇦🇿 Azerbaijan', '': '' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function toast(msg, ms = 2600) { const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), ms); }
const safeName = (s) => String(s).replace(/[\\/:*?"<>|#%]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'file';
const docIcon = (d) => CAT[d.category]?.icon || '📄';
const isImg = (n) => /\.(jpe?g|png|gif|webp|heic|heif)$/i.test(n || '');
const isPdf = (n) => /\.pdf$/i.test(n || '');

let vault = null;           // { version, people, docs, deleted, settings }
let saving = null;
const state = { browseMode: LS.get('browseMode', 'people'), showOld: false, chat: [], photo: null };

function person(id) { return vault?.people.find((p) => p.id === id); }
function initials(n) { return (n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase(); }
function avatar(p, sm) { return `<div class="av${sm ? ' sm' : ''}" style="background:${esc(p?.color || '#94a3b8')}">${esc(initials(p?.name || 'Family'))}</div>`; }
const self = () => vault?.people.find((p) => p.relation === 'self');

function stat(d) { return statusOf(d); }
function badge(d) {
  const s = stat(d), n = daysLeft(d);
  if (s === 'expired') return `<span class="badge b-exp">Expired</span>`;
  if (s === 'expiring') return `<span class="badge b-soon">${n} days left</span>`;
  if (s === 'old') return `<span class="badge b-old">Old</span>`;
  return d.private ? `<span class="badge b-old">🔒</span>` : '';
}

async function save(msg) {
  vault.docs.forEach((d) => { delete d.superseded; });
  markLatest(vault.docs);
  LS.set('vaultCache', vault);
  if (saving) await saving.catch(() => {});
  saving = OD.saveVault(vault).then(() => msg && toast(msg)).catch((e) => toast('Saved on this phone – will sync later (' + e.message + ')'));
  return saving;
}

// ---------------------------------------------------------------- router
const routes = {};
const route = (r, fn) => (routes[r] = fn);
async function render() {
  if (!vault) return;
  const h = location.hash.replace(/^#\/?/, '') || '';
  const [name, ...rest] = h.split('/');
  document.querySelectorAll('.sheet-bg').forEach((el) => el.close ? el.close() : el.remove());
  document.querySelectorAll('nav.tabs a').forEach((a) => a.classList.toggle('on', a.dataset.t === (name || 'home')));
  $('#tabs').hidden = false;
  window.scrollTo(0, 0);
  const fn = routes[name || 'home'] || routes.home;
  await fn(...rest.map(decodeURIComponent));
}
addEventListener('hashchange', render);

// ---------------------------------------------------------------- document list item
function docRow(d, opts = {}) {
  const p = person(d.personId);
  const sub = [p?.name?.split(' ')[0], TYPES[d.type]?.label, d.vehicle, d.expiryDate ? 'exp ' + fmtDate(d.expiryDate) : d.year].filter(Boolean).join(' · ');
  return `<div class="doc" data-doc="${esc(d.id)}">
    <div class="thumb" data-thumb="${esc(d.itemId || '')}" data-name="${esc(d.name)}">${docIcon(d)}</div>
    <div class="grow"><div class="t">${esc(d.title)}${badge(d)}</div><div class="s">${esc(sub)}</div></div>
    ${opts.noShare ? '' : `<button class="share" data-share="${esc(d.id)}" aria-label="Share">⤴︎</button>`}
  </div>`;
}
function wireDocs(root = app) {
  root.querySelectorAll('[data-doc]').forEach((el) => el.addEventListener('click', (e) => {
    if (e.target.closest('[data-share]')) return;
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
  if (!thumbCache.has(id)) thumbCache.set(id, OD.thumbnail(id));
  const url = await thumbCache.get(id);
  if (url) el.innerHTML = `<img src="${esc(url)}" alt="" loading="lazy">`;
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
  toast('Preparing ' + d.title + '…', 1500);
  try {
    const f = await fileFor(d);
    if (navigator.canShare && navigator.canShare({ files: [f] })) {
      try { await navigator.share({ files: [f], title: d.title }); return; }
      catch (e) { if (e.name === 'AbortError') return; if (e.name === 'NotAllowedError') { toast('Tap Share once more 👆'); return; } }
    }
    downloadFile(f);
  } catch (e) { toast('Could not get file: ' + e.message); }
}
function downloadFile(f) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
}

// ---------------------------------------------------------------- HOME
route('home', async () => {
  const me = self();
  const hr = new Date().getHours();
  const greet = hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
  const live = vault.docs.filter((d) => stat(d) !== 'old');
  const KEY = ['passport', 'emirates_id', 'visa', 'driving_license', 'health_insurance', 'vehicle_registration', 'vehicle_insurance', 'tenancy'];
  const attention = live.filter((d) => KEY.includes(d.type) && ['expired', 'expiring'].includes(stat(d)))
    .sort((a, b) => (a.expiryDate || '').localeCompare(b.expiryDate || ''));
  const noExpiry = live.filter((d) => ['passport', 'emirates_id', 'visa', 'driving_license'].includes(d.type) && !d.expiryDate && !d.superseded).length;
  const quick = me ? ['passport', 'emirates_id', 'visa', 'driving_license', 'aadhaar', 'pan']
    .map((t) => vault.docs.filter((d) => d.personId === me.id && d.type === t && stat(d) !== 'old').sort((a, b) => (b.expiryDate || b.year || '').toString().localeCompare((a.expiryDate || a.year || '').toString()))[0]).filter(Boolean) : [];
  const counts = Object.fromEntries(CATEGORIES.map((c) => [c.id, vault.docs.filter((d) => d.category === c.id).length]));
  const recent = [...vault.docs].sort((a, b) => (b.added || '').localeCompare(a.added || '')).slice(0, 5);

  app.innerHTML = `
  <div class="top"><div class="logo">V</div><div class="grow"><div class="muted small">${greet}${me ? ', ' + esc(me.name.split(' ')[0]) : ''} 👋</div><b style="font-size:20px">Vaulty</b></div>
    <button class="iconbtn" id="addBtn" title="Add document">＋</button></div>
  <div class="search"><span>🔎</span><input id="q" placeholder="Search… passport, ആധാർ, car insurance" enterkeyhint="search"></div>
  <div id="sres"></div>
  ${vault.docs.length === 0 ? `<div class="card" style="margin-top:14px"><b>Let's fill your vault 📥</b><p class="small muted">Copy your existing OneDrive documents into Vaulty. Your original folder stays exactly as it is.</p><a class="btn" href="#/import">Import my documents</a></div>` : ''}
  ${attention.length || noExpiry ? `<h2>Needs attention</h2><div class="alerts">
    ${attention.map((d) => `<button class="alert ${stat(d) === 'expired' ? 'red' : 'amber'}" data-doc="${esc(d.id)}"><b>${esc(d.title)}</b><span class="small">${stat(d) === 'expired' ? 'Expired ' + fmtDate(d.expiryDate) : 'Expires ' + fmtDate(d.expiryDate) + ' · ' + daysLeft(d) + ' days'}</span></button>`).join('')}
    ${noExpiry ? `<button class="alert teal" onclick="location.hash='#/browse/expiry'"><b>${noExpiry} key documents have no expiry date</b><span class="small">Add them so Vaulty can remind you</span></button>` : ''}
  </div>` : ''}
  ${quick.length ? `<h2>My essentials</h2><div class="list">${quick.map((d) => docRow(d)).join('')}</div>` : ''}
  <h2>Family</h2>
  <div class="people">${vault.people.map((p) => `<button class="person" onclick="location.hash='#/browse/person/${esc(p.id)}'">${avatar(p)}<span>${esc(p.name.split(' (')[0].split(' ')[0])}</span></button>`).join('')}
    <button class="person" onclick="location.hash='#/browse/person/_none'"><div class="av" style="background:#94a3b8">🏠</div><span>Household</span></button></div>
  <h2>Categories</h2>
  <div class="grid">${CATEGORIES.filter((c) => counts[c.id]).map((c) => `<button class="cat" onclick="location.hash='#/browse/cat/${c.id}'"><span class="ic">${c.icon}</span><b>${esc(c.label)}</b><span class="ml">${esc(c.ml)}</span><span class="n">${counts[c.id]} files</span></button>`).join('')}</div>
  ${recent.length ? `<h2>Recently added</h2><div class="list">${recent.map((d) => docRow(d)).join('')}</div>` : ''}
  <p class="tiny muted" style="text-align:center;margin-top:26px">${vault.docs.length} documents · stored in your OneDrive › Apps › Vaulty${vault._offline ? ' · offline copy' : ''}</p>`;
  wireDocs();
  quick.slice(0, 3).forEach(prefetch);
  $('#addBtn').onclick = addDocument;
  const q = $('#q');
  q.oninput = () => {
    const v = q.value.trim();
    const box = $('#sres');
    if (!v) { box.innerHTML = ''; return; }
    const res = localSearch(v).slice(0, 25);
    box.innerHTML = res.length ? `<div class="list">${res.map((d) => docRow(d)).join('')}</div>` : `<p class="muted small">Nothing found. Try <a href="#/ask">Ask ✨</a>.</p>`;
    wireDocs(box);
  };
});

// ---------------------------------------------------------------- local search (no AI)
function localSearch(q, { includeOld = false } = {}) {
  const words = normalize(q).split(/[\s,.?]+/).filter((w) => w.length > 1);
  if (!words.length) return [];
  let personIds = new Set(), types = new Set(), cats = new Set();
  for (const w of words) {
    for (const [rel, ws] of Object.entries(RELATION_WORDS)) if (ws.some((x) => x === w)) vault.people.filter((p) => p.relation === rel).forEach((p) => personIds.add(p.id));
    for (const p of vault.people) if ([p.name, ...(p.aliases || [])].some((a) => normalize(a).split(' ').includes(w))) personIds.add(p.id);
    for (const [t, ws] of Object.entries(SYNONYMS)) if (ws.some((x) => normalize(x) === w || (w.length > 3 && normalize(x).startsWith(w)))) { if (TYPES[t]) types.add(t); else cats.add(t); }
  }
  const scored = vault.docs.map((d) => {
    const p = person(d.personId);
    const hay = normalize([d.title, d.name, TYPES[d.type]?.label, CAT[d.category]?.label, d.vehicle, d.number, p?.name, d.year, d.ai?.summary_en, d.ai?.summary_ml, d.notes, d.path].join(' '));
    let s = 0;
    for (const w of words) if (hay.includes(w)) s += 2;
    if (personIds.size) s += personIds.has(d.personId) ? 4 : -3;
    if (types.size && types.has(d.type)) s += 5;
    if (cats.size && cats.has(d.category)) s += 3;
    if (!includeOld && stat(d) === 'old') s -= 2.5;
    if (stat(d) === 'expired') s -= 1;
    return [s, d];
  }).filter(([s]) => s >= 2);
  // If the question names a document type and/or a person, keep only those matches
  const strict = scored.filter(([, d]) => (!types.size || types.has(d.type) || cats.has(d.category)) && (!personIds.size || personIds.has(d.personId)));
  if (strict.length) scored.splice(0, scored.length, ...strict);
  return scored.sort((a, b) => b[0] - a[0] || String(b[1].year || '').localeCompare(String(a[1].year || ''))).map(([, d]) => d);
}

// ---------------------------------------------------------------- BROWSE
route('browse', async (kind, arg, arg2) => {
  if (kind === 'person') return browsePerson(arg);
  if (kind === 'cat') return browseCat(arg, arg2);
  if (kind === 'folder') return browseFolder(arg);
  if (kind === 'expiry') return browseExpiry();
  const m = state.browseMode;
  app.innerHTML = `<div class="top"><h1 class="grow">Browse</h1></div>
   <div class="seg"><button data-m="people" class="${m === 'people' ? 'on' : ''}">👨‍👩‍👧‍👦 People</button><button data-m="cats" class="${m === 'cats' ? 'on' : ''}">🗂️ Categories</button><button data-m="folders" class="${m === 'folders' ? 'on' : ''}">📁 Folders</button></div>
   <div id="bb"></div>`;
  app.querySelectorAll('.seg button').forEach((b) => (b.onclick = () => { state.browseMode = b.dataset.m; LS.set('browseMode', b.dataset.m); render(); }));
  const bb = $('#bb');
  if (m === 'people') {
    bb.innerHTML = `<div class="list">${[...vault.people, { id: '_none', name: 'Household / shared', color: '#94a3b8', relation: 'house, cars, bills' }].map((p) => {
      const n = vault.docs.filter((d) => (d.personId || '_none') === p.id).length;
      return `<button class="folder" onclick="location.hash='#/browse/person/${esc(p.id)}'">${avatar(p)}<div class="grow"><b>${esc(p.name)}</b><div class="small muted">${esc(p.relation || '')} · ${n} files</div></div>›</button>`;
    }).join('')}</div>`;
  } else if (m === 'cats') {
    bb.innerHTML = `<div class="list">${CATEGORIES.map((c) => { const n = vault.docs.filter((d) => d.category === c.id).length; return n ? `<button class="folder" onclick="location.hash='#/browse/cat/${c.id}'"><span style="font-size:26px">${c.icon}</span><div class="grow"><b>${esc(c.label)}</b><div class="small muted">${esc(c.ml)} · ${n} files</div></div>›</button>` : ''; }).join('')}</div>`;
  } else {
    browseFolder('', bb);
  }
});

function groupHtml(docs, by) {
  const groups = new Map();
  for (const d of docs) { const k = by(d); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(d); }
  return [...groups.entries()].map(([k, ds]) => `<h2>${k}</h2><div class="list">${ds.map((d) => docRow(d)).join('')}</div>`).join('');
}
const sortDocs = (ds) => ds.sort((a, b) => (stat(a) === 'old') - (stat(b) === 'old') || String(b.expiryDate || b.year || '').localeCompare(String(a.expiryDate || a.year || '')));
function oldToggle(all) {
  const n = all.filter((d) => stat(d) === 'old').length;
  return n ? `<button class="chip ${state.showOld ? 'on' : ''}" id="oldT">🗄️ ${state.showOld ? 'Hide' : 'Show'} ${n} old cop${n > 1 ? 'ies' : 'y'}</button>` : '';
}

function browsePerson(pid) {
  const p = pid === '_none' ? { id: '_none', name: 'Household / shared', color: '#94a3b8' } : person(pid);
  if (!p) return (location.hash = '#/browse');
  const all = vault.docs.filter((d) => (d.personId || '_none') === pid);
  const shown = sortDocs(all.filter((d) => state.showOld || stat(d) !== 'old'));
  app.innerHTML = `<div class="top"><button class="iconbtn" onclick="history.back()">‹</button>${avatar(p)}<div class="grow"><b style="font-size:19px">${esc(p.name)}</b><div class="small muted">${all.length} files</div></div></div>
   <div class="chips">${oldToggle(all)}</div>
   ${shown.length ? groupHtml(shown, (d) => `${CAT[d.category]?.icon} ${CAT[d.category]?.label}`) : '<div class="empty"><div class="e">🫙</div>No documents yet</div>'}`;
  const t = $('#oldT'); if (t) t.onclick = () => { state.showOld = !state.showOld; render(); };
  wireDocs();
}

function browseCat(cid, sub) {
  const c = CAT[cid]; if (!c) return (location.hash = '#/browse');
  const all = vault.docs.filter((d) => d.category === cid);
  const shown = sortDocs(all.filter((d) => state.showOld || stat(d) !== 'old' || cid === 'vehicle'));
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
      body = v ? groupHtml(sortDocs(v.ds), (d) => TYPES[d.type]?.label || 'Other') : '';
      app.innerHTML = `<div class="top"><button class="iconbtn" onclick="history.back()">‹</button><h1 class="grow">${esc(sub)}</h1></div>${body}`;
      return wireDocs();
    }
    body = `<p class="muted small">${rows.filter((r) => r.name !== 'Other').length} vehicles in your history. Tap one for its papers.</p><div class="timeline">${rows.map((r) => `<div class="tl"><button class="folder" onclick="location.hash='#/browse/cat/vehicle/${encodeURIComponent(r.name)}'"><span style="font-size:26px">${/\/bike\//i.test(r.ds[0].source?.path || '') || /bike|motor|bmw|pulsar|honda (cb|nx|cbr)|yamaha|royal enfield|ktm|ducati|activa|aviator/i.test(r.name) ? '🏍️' : '🚗'}</span><div class="grow"><b>${esc(r.name)}</b><div class="small muted">${COUNTRY[r.country] || ''} · ${isFinite(r.from) ? (r.from === r.to ? r.from : r.from + '–' + r.to) : ''} · ${r.ds.length} files${r.ins?.expiryDate ? ' · insurance to ' + fmtDate(r.ins.expiryDate) : ''}</div></div>›</button></div>`).join('')}</div>`;
  } else {
    body = shown.length ? groupHtml(shown, (d) => person(d.personId)?.name || '🏠 Household') : '<div class="empty"><div class="e">🫙</div>Nothing here yet</div>';
  }
  app.innerHTML = `<div class="top"><button class="iconbtn" onclick="history.back()">‹</button><span style="font-size:30px">${c.icon}</span><div class="grow"><b style="font-size:19px">${esc(c.label)}</b><div class="small muted">${esc(c.ml)} · ${all.length} files</div></div></div>
   ${cid !== 'vehicle' ? `<div class="chips">${oldToggle(all)}</div>` : ''}${body}`;
  const t = $('#oldT'); if (t) t.onclick = () => { state.showOld = !state.showOld; render(); };
  wireDocs();
}

function browseExpiry() {
  const ds = vault.docs.filter((d) => ['passport', 'emirates_id', 'visa', 'driving_license', 'health_insurance', 'vehicle_insurance', 'vehicle_registration', 'tenancy'].includes(d.type) && stat(d) !== 'old');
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
      if (k.folder) return `<button class="folder" onclick="location.hash='#/browse/folder/${esc(k.id)}'"><span style="font-size:24px">📁</span><div class="grow"><b>${esc(k.name)}</b><div class="small muted">${k.folder.childCount} items</div></div>›</button>`;
      const d = byItem.get(k.id);
      if (d) return docRow(d);
      return `<div class="doc" data-raw="${esc(k.id)}"><div class="thumb">📄</div><div class="grow"><div class="t">${esc(k.name)}</div><div class="s">Not in index · tap to add</div></div></div>`;
    }).join('') || '<div class="empty">Empty folder</div>'}</div>`;
    wireDocs(target);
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
  const close = () => { bg.remove(); document.body.style.overflow = ''; };
  bg.close = close;
  const esc_ = (e) => { if (e.key === 'Escape') { close(); removeEventListener('keydown', esc_); } };
  addEventListener('keydown', esc_);
  return bg;
}

function openDoc(id) {
  const d = vault.docs.find((x) => x.id === id); if (!d) return;
  prefetch(d);
  const p = person(d.personId);
  const s = sheet(`
    <div class="row" style="margin-bottom:10px"><div class="grow"><b style="font-size:19px">${esc(d.title)}</b>${badge(d)}<div class="small muted">${esc(p?.name || 'Household')} · ${esc(TYPES[d.type]?.label || '')}</div></div><button class="iconbtn" data-x>✕</button></div>
    <div class="preview" id="pv"><span class="spin"></span></div>
    <div class="btns" style="margin-bottom:12px"><button class="btn grow" id="shareB">⤴︎ Share</button><button class="btn ghost" id="dlB">⬇︎ Save</button><button class="btn ghost" id="edB">✎ Edit</button></div>
    <dl class="kv">
      ${d.number ? `<dt>Number</dt><dd>${esc(d.number)}</dd>` : ''}
      ${d.issueDate ? `<dt>Issued</dt><dd>${fmtDate(d.issueDate)}</dd>` : ''}
      <dt>Expiry</dt><dd>${d.expiryDate ? fmtDate(d.expiryDate) + (daysLeft(d) != null ? ` <span class="muted small">(${daysLeft(d) < 0 ? 'expired ' + -daysLeft(d) + ' days ago' : daysLeft(d) + ' days left'})</span>` : '') : '<span class="muted">not recorded</span>'}</dd>
      ${d.country ? `<dt>Country</dt><dd>${COUNTRY[d.country] || esc(d.country)}</dd>` : ''}
      ${d.vehicle ? `<dt>Vehicle</dt><dd>${esc(d.vehicle)}</dd>` : ''}
      <dt>Category</dt><dd>${CAT[d.category]?.icon} ${esc(CAT[d.category]?.label)}</dd>
      ${d.ai?.summary_en ? `<dt>Summary</dt><dd style="font-weight:500">${esc(d.ai.summary_en)}${d.ai.summary_ml ? `<br><span class="muted">${esc(d.ai.summary_ml)}</span>` : ''}</dd>` : ''}
      ${d.notes ? `<dt>Notes</dt><dd style="font-weight:500">${esc(d.notes)}</dd>` : ''}
      <dt>File</dt><dd class="small" style="font-weight:500;word-break:break-all">${esc(d.name)}</dd>
      ${d.source?.path ? `<dt>Copied from</dt><dd class="small muted" style="font-weight:500;word-break:break-all">${esc(d.source.path)}</dd>` : ''}
    </dl>
    <div class="btns">
      ${AI.aiReadEnabled() && (isImg(d.name) || isPdf(d.name)) ? `<button class="btn light" id="aiB">✨ Read with AI</button>` : ''}
      ${d.expiryDate ? `<button class="btn light" id="calB">📅 Reminder</button>` : ''}
      <button class="btn light" id="oldB">${stat(d) === 'old' ? '↺ Mark current' : '🗄️ Mark old'}</button>
      <button class="btn light" id="linkB">🔗 Copy link</button>
    </div>`);
  s.querySelector('[data-x]').onclick = s.close;
  (async () => {
    const pv = s.querySelector('#pv');
    try {
      const blob = await OD.getBlob(d.itemId);
      const url = URL.createObjectURL(blob);
      if (isImg(d.name)) pv.innerHTML = `<img src="${url}" alt="">`;
      else if (isPdf(d.name)) pv.innerHTML = `<iframe src="${url}#toolbar=0" title="preview"></iframe>`;
      else pv.innerHTML = `<div class="empty"><div class="e">${docIcon(d)}</div>Preview not available – use Share or Save</div>`;
    } catch (e) { pv.innerHTML = `<div class="empty">Could not load preview<br><span class="small">${esc(e.message)}</span></div>`; }
  })();
  s.querySelector('#shareB').onclick = () => shareDoc(d);
  s.querySelector('#dlB').onclick = async () => downloadFile(await fileFor(d));
  s.querySelector('#edB').onclick = () => { s.close(); editDoc(d); };
  s.querySelector('#oldB').onclick = async () => { d.status = stat(d) === 'old' ? 'current' : 'old'; d.updated = new Date().toISOString(); s.close(); await save('Updated'); render(); };
  s.querySelector('#linkB').onclick = async () => {
    if (!confirm('Create a view-only link? Anyone you send the link to can open this document.')) return;
    try { const u = await OD.createShareLink(d.itemId); await navigator.clipboard.writeText(u).catch(() => {}); toast('Link copied 🔗'); } catch (e) { toast(e.message); }
  };
  const ai = s.querySelector('#aiB');
  if (ai) ai.onclick = async () => { ai.innerHTML = '<span class="spin"></span> Reading…'; try { await aiReadDoc(d); await save('Details filled by AI ✨'); s.close(); openDoc(d.id); } catch (e) { toast(e.message); ai.textContent = '✨ Read with AI'; } };
  const cal = s.querySelector('#calB');
  if (cal) cal.onclick = () => reminderIcs(d);
}

async function aiReadDoc(d, quiet) {
  const blob = await OD.getBlob(d.itemId);
  const r = await AI.readDocument(blob, vault.people.map((p) => p.name), Object.keys(TYPES));
  if (r.type && TYPES[r.type]) { d.type = r.type; d.category = TYPES[r.type].cat; }
  if (r.title) d.title = r.title;
  if (r.country) d.country = r.country;
  if (r.number) d.number = r.number;
  if (/^\d{4}-\d{2}-\d{2}$/.test(r.issue_date || '')) d.issueDate = r.issue_date;
  if (/^\d{4}-\d{2}-\d{2}$/.test(r.expiry_date || '')) { d.expiryDate = r.expiry_date; d.year = +r.expiry_date.slice(0, 4); }
  if (r.vehicle && d.category === 'vehicle' && !d.vehicle) d.vehicle = r.vehicle;
  if (r.person_name) {
    const n = normalize(r.person_name);
    const hit = vault.people.find((p) => [p.name, ...(p.aliases || [])].some((a) => n.includes(normalize(a).split(' ')[0])));
    if (hit && !d.personLocked) d.personId = hit.id;
  }
  d.ai = { summary_en: r.summary_en || '', summary_ml: r.summary_ml || '', language: r.language || '', at: new Date().toISOString() };
  d.updated = new Date().toISOString();
  if (!quiet) toast('Done ✨');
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
   <div class="field"><label>Category</label><select id="e_cat">${CATEGORIES.map((c) => `<option value="${c.id}" ${c.id === d.category ? 'selected' : ''}>${c.icon} ${esc(c.label)}</option>`).join('')}</select></div>
   <div class="row"><div class="field grow"><label>Issue date</label><input type="date" id="e_issue" value="${esc(d.issueDate || '')}"></div><div class="field grow"><label>Expiry date</label><input type="date" id="e_exp" value="${esc(d.expiryDate || '')}"></div></div>
   <div class="row"><div class="field grow"><label>Document number</label><input id="e_num" value="${esc(d.number || '')}" autocomplete="off"></div><div class="field" style="width:110px"><label>Country</label><select id="e_cty">${['', 'IN', 'AE', 'SA', 'AZ'].map((c) => `<option ${c === d.country ? 'selected' : ''} value="${c}">${c || '—'}</option>`).join('')}</select></div></div>
   ${d.category === 'vehicle' ? `<div class="field"><label>Vehicle</label><input id="e_veh" value="${esc(d.vehicle || '')}"></div>` : ''}
   <div class="field"><label>Status</label><select id="e_status"><option value="">Automatic</option><option value="current" ${d.status === 'current' ? 'selected' : ''}>Current</option><option value="old" ${d.status === 'old' ? 'selected' : ''}>Old / replaced</option></select></div>
   <div class="field"><label>Notes</label><textarea id="e_notes" rows="2">${esc(d.notes || '')}</textarea></div>
   <label class="row small" style="margin:6px 0 16px"><input type="checkbox" id="e_priv" ${d.private ? 'checked' : ''}> 🔒 Private – never send to AI, hide from chat</label>
   <div class="btns"><button class="btn grow" id="e_save">Save</button><button class="btn danger" id="e_del">Remove</button></div>`);
  s.querySelector('#e_type').onchange = (e) => { s.querySelector('#e_cat').value = TYPES[e.target.value].cat; };
  s.querySelector('#e_save').onclick = async () => {
    const v = (id) => s.querySelector('#' + id)?.value ?? '';
    if (v('e_person') !== (d.personId || '')) d.personLocked = true;
    Object.assign(d, { title: v('e_title').trim() || d.title, personId: v('e_person') || null, type: v('e_type'), category: v('e_cat'), issueDate: v('e_issue'), expiryDate: v('e_exp'), number: v('e_num').trim(), country: v('e_cty'), status: v('e_status'), notes: v('e_notes').trim(), private: s.querySelector('#e_priv').checked, updated: new Date().toISOString() });
    if (s.querySelector('#e_veh')) d.vehicle = v('e_veh').trim();
    if (d.expiryDate) d.year = +d.expiryDate.slice(0, 4);
    s.close(); await save('Saved ✔︎'); render(); openDoc(d.id);
  };
  s.querySelector('#e_del').onclick = async () => {
    if (!confirm(`Remove "${d.title}" from Vaulty?\n\nThe copy inside Apps/Vaulty is moved to the OneDrive recycle bin. Your original file is not touched.`)) return;
    try { if (d.itemId) await OD.deleteItem(d.itemId); } catch (e) { if (e.status !== 404) return toast(e.message); }
    vault.docs = vault.docs.filter((x) => x.id !== d.id); (vault.deleted ||= []).push(d.id);
    s.close(); await save('Removed'); render();
  };
}

// ---------------------------------------------------------------- ADD NEW DOCUMENT
function newDoc(f, c) {
  const now = new Date().toISOString();
  const priv = /credential|credit card|user id|login|password|statement|transactions_/i.test(f.path || f.name);
  return {
    id: uid(), itemId: f.itemId, name: f.name, path: f.vaultPath || '', title: c.title, personId: c.personId || null,
    type: c.type, category: c.category, country: c.country || '', vehicle: c.vehicle?.name || null, year: c.year,
    old: !!c.old, size: f.size, modified: f.modified, added: now, updated: now, private: priv,
    source: f.source || null,
  };
}
function folderFor(c, personId) {
  const p = person(personId);
  const who = p ? safeName(p.name) : 'Household';
  const cat = safeName(CAT[c.category]?.label || 'Other');
  const veh = c.category === 'vehicle' && c.vehicle ? '/' + safeName(c.vehicle.name || c.vehicle) : '';
  return `files/${who}/${cat}${veh}${c.old ? '/Old' : ''}`;
}

function addDocument() {
  const s = sheet(`<b style="font-size:19px">Add a document</b><p class="small muted">Take a photo or pick files. Vaulty saves them in OneDrive › Apps › Vaulty.</p>
   <div class="btns"><label class="btn grow">📷 Camera<input type="file" accept="image/*" capture="environment" hidden id="a_cam"></label><label class="btn ghost grow">📎 Files<input type="file" multiple accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx" hidden id="a_files"></label></div>
   <div id="a_form"></div>`);
  const go = async (files) => {
    if (!files.length) return;
    const f0 = files[0];
    const c = classify({ path: f0.name, size: f0.size, modified: new Date().toISOString().slice(0, 10) }, vault.people);
    s.querySelector('#a_form').innerHTML = `<div style="height:12px"></div>
     <div class="field"><label>Title</label><input id="a_title" value="${esc(files.length > 1 ? c.title + ' (+' + (files.length - 1) + ')' : c.title)}"></div>
     <div class="field"><label>Belongs to</label><select id="a_person"><option value="">🏠 Household / shared</option>${vault.people.map((p) => `<option value="${esc(p.id)}" ${p.id === (c.personId || self()?.id) ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
     <div class="field"><label>Type</label><select id="a_type">${Object.entries(TYPES).map(([k, t]) => `<option value="${k}" ${k === c.type ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}</select></div>
     <div class="field"><label>Expiry date (optional)</label><input type="date" id="a_exp"></div>
     ${AI.aiReadEnabled() ? '<label class="row small" style="margin-bottom:12px"><input type="checkbox" id="a_ai" checked> ✨ Let AI read it and fill the details</label>' : ''}
     <button class="btn block" id="a_save">Save to Vaulty</button>`;
    s.querySelector('#a_save').onclick = async (e) => {
      e.target.disabled = true; e.target.innerHTML = '<span class="spin"></span> Uploading…';
      const pid = s.querySelector('#a_person').value || null, type = s.querySelector('#a_type').value;
      try {
        let last;
        for (const [i, f] of files.entries()) {
          const cc = { ...c, type, category: TYPES[type].cat, personId: pid, old: false };
          const name = safeName(f.name.replace(/\.[^.]+$/, '')) + (f.name.match(/\.[^.]+$/) || ['.jpg'])[0];
          const folder = folderFor(cc, pid);
          const it = await OD.upload(`${folder}/${name}`, f);
          const d = newDoc({ itemId: it.id, name: it.name, vaultPath: `${folder}/${it.name}`, size: f.size, modified: new Date().toISOString().slice(0, 10) }, cc);
          d.title = files.length > 1 ? `${s.querySelector('#a_title').value} ${i + 1}` : s.querySelector('#a_title').value;
          d.expiryDate = s.querySelector('#a_exp').value; d.personLocked = !!pid;
          vault.docs.push(d); last = d;
          if (s.querySelector('#a_ai')?.checked) { try { await aiReadDoc(d, true); } catch (err) { toast(err.message); } }
        }
        await save('Saved to Vaulty ✔︎'); s.close(); render(); if (last) openDoc(last.id);
      } catch (err) { toast('Upload failed: ' + err.message); e.target.disabled = false; e.target.textContent = 'Save to Vaulty'; }
    };
  };
  s.querySelector('#a_cam').onchange = (e) => go([...e.target.files]);
  s.querySelector('#a_files').onchange = (e) => go([...e.target.files]);
}

// ---------------------------------------------------------------- ASK (chat)
route('ask', async () => {
  const suggestions = ['My passport', 'Wife\'s Emirates ID', 'എന്റെ ലൈസൻസ്', 'Kids\' birth certificates', 'How many cars have I owned?', 'What expires soon?', 'Car insurance', 'Uppa ude Aadhaar'];
  app.innerHTML = `<div class="top"><div class="logo">✨</div><div class="grow"><b style="font-size:19px">Ask Vaulty</b><div class="small muted">${AI.aiEnabled() ? 'English · മലയാളം · Manglish' : 'Quick search · add free AI in More'}</div></div>${state.chat.length ? '<button class="iconbtn" id="clr">🧹</button>' : ''}</div>
   <div class="chat" id="chat"></div>
   <div class="composer"><div class="in"><button id="mic" title="Speak">🎙️</button><input id="msg" placeholder="Ask for any document…" enterkeyhint="send" autocomplete="off"><button class="send" id="send">➤</button></div></div>`;
  const chat = $('#chat');
  const draw = () => {
    chat.innerHTML = state.chat.length ? state.chat.map((m) => m.role === 'user' ? `<div class="bub me">${esc(m.text)}</div>` :
      `<div class="bub ai">${esc(m.text)}</div>${m.docs?.length ? `<div class="list">${m.docs.map((id) => vault.docs.find((d) => d.id === id)).filter(Boolean).map((d) => docRow(d)).join('')}</div>` : ''}`).join('')
      : `<div class="empty"><div class="e">💬</div>Ask in English or Malayalam.<br>I'll find it and you can share it right away.</div><div class="chips" style="flex-wrap:wrap;justify-content:center">${suggestions.map((s) => `<button class="chip" data-sug="${esc(s)}">${esc(s)}</button>`).join('')}</div>`;
    wireDocs(chat);
    chat.querySelectorAll('[data-sug]').forEach((b) => (b.onclick = () => send(b.dataset.sug)));
    window.scrollTo(0, document.body.scrollHeight);
  };
  const send = async (text) => {
    text = (text || '').trim(); if (!text) return;
    $('#msg').value = '';
    state.chat.push({ role: 'user', text });
    state.chat.push({ role: 'model', text: '…' }); draw();
    const slot = state.chat[state.chat.length - 1];
    try {
      if (AI.aiEnabled()) {
        const visible = vault.docs.filter((d) => !d.private);
        const lines = visible.map((d) => [d.id, d.title, person(d.personId)?.name || 'Household', d.type, d.category, d.country, d.expiryDate || '', stat(d), d.vehicle || '', d.year || ''].join(' | ')).join('\n');
        const pl = vault.people.map((p) => [p.id, p.name, p.relation, (p.aliases || []).slice(0, 4).join('/')].join(' | ')).join('\n');
        const hist = state.chat.slice(0, -2).map((m) => ({ role: m.role, text: m.role === 'model' ? JSON.stringify({ answer: m.text, doc_ids: m.docs || [] }) : m.text }));
        const r = await AI.ask(text, lines, pl, hist);
        slot.text = r.answer || 'Here you go:';
        slot.docs = r.doc_ids.filter((id) => visible.some((d) => d.id === id));
      } else {
        const res = localSearch(text).slice(0, 6);
        slot.text = res.length ? `Found ${res.length} match${res.length > 1 ? 'es' : ''}:` : 'I couldn\'t find that. Try different words, or turn on free AI in More → AI for smarter answers.';
        slot.docs = res.map((d) => d.id);
      }
    } catch (e) {
      const res = localSearch(text).slice(0, 6);
      slot.text = `(${e.message}) Here's what a quick search found:`;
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
  $('#mic').onclick = () => {
    if (!SR) return toast('Voice input not supported on this browser');
    const rec = new SR(); rec.lang = LS.get('voiceLang', 'ml-IN'); rec.interimResults = false;
    toast(rec.lang === 'ml-IN' ? 'Listening… (Malayalam)' : 'Listening…', 2000);
    rec.onresult = (e) => send(e.results[0][0].transcript);
    rec.onerror = (e) => toast('Voice: ' + e.error);
    rec.start();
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
    try { st.proc = await PH.processPhoto(file, (m) => { if (s) s.innerHTML = `<span class="spin"></span> ${esc(m)}`; }); st.adj = { headScale: 1, dx: 0, dy: 0, brightness: 1 }; render(); }
    catch (e) { if (s) s.textContent = 'Sorry: ' + e.message; }
  };
  ['#pf', '#pf2', '#pf3'].forEach((id) => { const el = $(id); if (el) el.onchange = (e) => start(e.target.files[0]); });
  if (!st.proc) return;

  const canvas = $('#pc');
  const draw = () => {
    PH.renderPhoto(st.proc, st.preset, st.bg, st.adj, canvas);
    const g = $('#guide'), H = st.preset.h, hp = st.preset.head * st.adj.headScale;
    const top = (1 - hp) * 0.42 * 100;
    g.innerHTML = st.guide === false ? '' : `<ellipse cx="50" cy="${top + hp * 50}" rx="${hp * 50 * 0.68 * H / st.preset.w}" ry="${hp * 50}" fill="none" stroke="#14b8a6" stroke-width="0.6" stroke-dasharray="2 1.5" vector-effect="non-scaling-stroke"/>`;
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

// ---------------------------------------------------------------- IMPORT (copy from existing OneDrive folder – read only)
route('import', async () => {
  const src = LS.get('sourceFolder', vault.settings?.sourceFolder || CONFIG.defaultSourceFolder);
  app.innerHTML = `<div class="top"><button class="iconbtn" onclick="history.back()">‹</button><h1 class="grow">Import documents</h1></div>
   <div class="note teal">Vaulty <b>copies</b> your files into <b>OneDrive › Apps › Vaulty</b>, sorted by person and category. Your existing folder is only read – nothing in it is moved, renamed or changed.</div>
   ${mode() === 'member' ? '<div class="note">Import is done by the vault owner. You are using a shared vault.</div>' : `
   <div class="field"><label>Folder in your OneDrive to copy from</label><input id="srcF" value="${esc(src)}"></div>
   <button class="btn block" id="scan">🔍 Scan folder</button><div id="imp" style="margin-top:14px"></div>`}`;
  const b = $('#scan'); if (!b) return;
  b.onclick = async () => {
    const path = $('#srcF').value.trim().replace(/^\/+|\/+$/g, ''); LS.set('sourceFolder', path);
    const box = $('#imp'); b.disabled = true;
    try {
      const files = await OD.scanSource(path, (n) => (box.innerHTML = `<span class="spin"></span> Found ${n} files…`));
      const dups = findDuplicates(files);
      const already = new Set(vault.docs.map((d) => d.source?.id).filter(Boolean));
      const items = files.map((f) => ({ f, c: classify(f, vault.people, vault.settings?.rules || {}) }));
      const opts = { media: false, dups: false };
      const pick = () => items.filter(({ f, c }) => !already.has(f.id) && (!c.skip || (opts.media && c.media)) && (opts.dups || !dups.has(f.path)));
      const sum = () => {
        const list = pick(); const byCat = {}; const byP = {};
        list.forEach(({ c }) => { byCat[c.category || 'other'] = (byCat[c.category || 'other'] || 0) + 1; const pn = person(c.personId)?.name || 'Household'; byP[pn] = (byP[pn] || 0) + 1; });
        const mb = (list.reduce((a, x) => a + (x.f.size || 0), 0) / 1048576).toFixed(0);
        box.innerHTML = `<div class="card"><b>${files.length} files found</b> · ${already.size ? already.size + ' already in Vaulty · ' : ''}${dups.size} exact duplicates · ${items.filter((x) => x.c.skip).length} videos/audio/system files
          <label class="row small" style="margin-top:10px"><input type="checkbox" id="o_d" ${opts.dups ? 'checked' : ''}> Include duplicate copies</label>
          <label class="row small"><input type="checkbox" id="o_m" ${opts.media ? 'checked' : ''}> Include videos, audio & design files</label>
          <h2>Will copy ${list.length} files (${mb} MB)</h2>
          <table class="mini">${CATEGORIES.filter((c) => byCat[c.id]).map((c) => `<tr><td>${c.icon} ${esc(c.label)}</td><td>${byCat[c.id]}</td></tr>`).join('')}</table>
          <h2>By person</h2><table class="mini">${Object.entries(byP).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${v}</td></tr>`).join('')}</table>
          <div style="height:14px"></div><button class="btn block" id="go">📥 Copy ${list.length} files into Vaulty</button>
          <p class="tiny muted">You can leave this screen open; if it stops, tap Scan again and it continues where it left off.</p></div>`;
        $('#o_d').onchange = (e) => { opts.dups = e.target.checked; sum(); };
        $('#o_m').onchange = (e) => { opts.media = e.target.checked; sum(); };
        $('#go').onclick = () => runImport(list, box);
      };
      sum();
    } catch (e) { box.innerHTML = `<div class="note">Could not read that folder: ${esc(e.message)}<br>Check the path – it is the folder path inside your OneDrive, e.g. <code>Documents/My Docs</code>.</div>`; }
    b.disabled = false;
  };
});

async function runImport(list, box) {
  let done = 0, failed = 0; const t0 = Date.now();
  box.innerHTML = `<div class="card"><b id="ip">Copying…</b><div class="progress" style="margin:12px 0"><i id="ib" style="width:0"></i></div><div class="small muted" id="il"></div><button class="btn light block" id="stop" style="margin-top:12px">Pause</button></div>`;
  let stop = false; $('#stop').onclick = () => { stop = true; $('#stop').textContent = 'Pausing…'; };
  const used = new Set();
  const queue = [...list];
  const worker = async () => {
    while (queue.length && !stop) {
      const { f, c } = queue.shift();
      const folder = folderFor(c, c.personId);
      let name = safeName(f.path.split('/').pop());
      if (used.has(folder + '/' + name.toLowerCase())) name = name.replace(/(\.[^.]+)?$/, ` (${f.path.split('/').slice(-2, -1)[0]})$1`);
      used.add(folder + '/' + name.toLowerCase());
      try {
        const it = await OD.copyIntoVault(f, folder, name);
        vault.docs.push(newDoc({ itemId: it.id, name: it.name || name, vaultPath: `${folder}/${it.name || name}`, size: f.size, modified: f.modified, path: f.path, source: { id: f.id, path: f.path } }, c));
      } catch (e) { failed++; console.warn('import failed', f.path, e); }
      done++;
      const pct = Math.round((done / list.length) * 100);
      $('#ib').style.width = pct + '%';
      $('#ip').textContent = `Copied ${done - failed} of ${list.length}${failed ? ` · ${failed} failed` : ''}`;
      const eta = Math.round(((Date.now() - t0) / done) * (list.length - done) / 60000);
      $('#il').textContent = `${f.path.split('/').pop()} ${eta > 0 ? '· about ' + eta + ' min left' : ''}`;
      if (done % 20 === 0) await save();
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  await save();
  box.innerHTML = `<div class="card" style="text-align:center"><div style="font-size:48px">${stop ? '⏸️' : '🎉'}</div><b>${stop ? 'Paused' : 'All done!'}</b><p class="muted">${done - failed} files copied into Apps › Vaulty${failed ? `, ${failed} failed (tap Scan again to retry)` : ''}. Your original folder is unchanged.</p><a class="btn" href="#/">Open my vault</a></div>`;
}
const mode = () => OD.mode();

// ---------------------------------------------------------------- MORE / SETTINGS
route('more', async (sub) => {
  if (sub === 'family') return familyEditor();
  const meInfo = LS.get('me') || {};
  const root = LS.get('root') || {};
  app.innerHTML = `<div class="top"><h1 class="grow">More</h1></div>
   <div class="card row">${avatar({ name: meInfo.displayName, color: '#0f766e' })}<div class="grow"><b>${esc(meInfo.displayName || '')}</b><div class="small muted">${esc(meInfo.mail || meInfo.userPrincipalName || '')} · ${mode() === 'member' ? 'Family member' : 'Vault owner'}</div></div></div>
   <h2>Vault</h2><div class="list">
     <button class="folder" onclick="location.hash='#/import'"><span style="font-size:24px">📥</span><div class="grow"><b>Import from OneDrive</b><div class="small muted">Copy documents in (originals untouched)</div></div>›</button>
     <button class="folder" onclick="location.hash='#/more/family'"><span style="font-size:24px">👨‍👩‍👧‍👦</span><div class="grow"><b>Family members</b><div class="small muted">${vault.people.length} people · names, relations, nicknames</div></div>›</button>
     <button class="folder" id="shareV"><span style="font-size:24px">🤝</span><div class="grow"><b>Share with my wife / family</b><div class="small muted">Use Vaulty on another phone</div></div>›</button>
     ${root.webUrl ? `<a class="folder" href="${esc(root.webUrl)}" target="_blank" rel="noopener" style="text-decoration:none;color:inherit"><span style="font-size:24px">☁️</span><div class="grow"><b>Open vault folder in OneDrive</b><div class="small muted">Apps › Vaulty</div></div>›</a>` : ''}
     <button class="folder" id="exp"><span style="font-size:24px">📊</span><div class="grow"><b>Export list (CSV)</b><div class="small muted">All documents with expiry dates</div></div>›</button>
   </div>
   <h2>Free AI (Google Gemini)</h2>
   <div class="card">
     <p class="small muted" style="margin-top:0">Makes chat smarter (Malayalam too) and can read scans to fill expiry dates. Get a free key at <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">aistudio.google.com/apikey</a>.</p>
     <div class="field"><label>API key</label><input id="gk" type="password" value="${esc(AI.aiKey())}" placeholder="AIza…" autocomplete="off"></div>
     <div class="row"><div class="field grow"><label>Model</label><input id="gm" value="${esc(AI.aiModel())}"></div><button class="btn ghost" id="fm" style="margin-top:8px">Find model</button></div>
     <label class="row small" style="margin:6px 0"><input type="checkbox" id="ar" ${LS.get('aiRead', false) ? 'checked' : ''}> Allow “Read with AI” on documents</label>
     <div class="note small">Chat only sends the <b>list</b> of document names – never the files. “Read with AI” sends the one document you choose to Google. On the free tier Google may use requests to improve its products, so leave it off for anything you consider sensitive; documents marked 🔒 Private are never sent.</div>
     <div class="field"><label>Voice input language</label><select id="vl"><option value="ml-IN" ${LS.get('voiceLang', 'ml-IN') === 'ml-IN' ? 'selected' : ''}>മലയാളം</option><option value="en-IN" ${LS.get('voiceLang') === 'en-IN' ? 'selected' : ''}>English</option></select></div>
     <button class="btn block" id="gs">Save AI settings</button>
   </div>
   <h2>Security</h2><div class="list">
     <button class="folder" id="pinB"><span style="font-size:24px">🔐</span><div class="grow"><b>${LS.get('pin') ? 'Change / remove PIN' : 'Set an app PIN'}</b><div class="small muted">Lock Vaulty when you leave it</div></div>›</button>
     <button class="folder" id="out"><span style="font-size:24px">🚪</span><div class="grow"><b>Sign out</b></div>›</button>
   </div>
   <p class="tiny muted" style="text-align:center;margin-top:24px">Vaulty · your files stay in your own OneDrive</p>`;
  $('#gs').onclick = () => { LS.set('geminiKey', $('#gk').value.trim()); LS.set('geminiModel', $('#gm').value.trim() || CONFIG.geminiModel); LS.set('aiRead', $('#ar').checked); LS.set('voiceLang', $('#vl').value); toast('Saved ✔︎'); };
  $('#fm').onclick = async () => { try { const r = await AI.findModel($('#gk').value.trim()); $('#gm').value = r.pick; toast('Using ' + r.pick); } catch (e) { toast(e.message); } };
  $('#out').onclick = () => { if (confirm('Sign out of Vaulty on this device?')) OD.signOut(); };
  $('#exp').onclick = () => {
    const rows = [['Title', 'Person', 'Type', 'Category', 'Country', 'Number', 'Issued', 'Expiry', 'Status', 'Vehicle', 'File']].concat(vault.docs.map((d) => [d.title, person(d.personId)?.name || 'Household', TYPES[d.type]?.label, CAT[d.category]?.label, d.country, d.private ? '' : d.number, d.issueDate, d.expiryDate, stat(d), d.vehicle, d.path]));
    downloadFile(new File(['﻿' + rows.map((r) => r.map((x) => `"${String(x ?? '').replace(/"/g, '""')}"`).join(',')).join('\n')], 'Vaulty documents.csv', { type: 'text/csv' }));
  };
  $('#pinB').onclick = setPin;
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
     <div class="field" style="margin:8px 0 0"><input data-i="${i}" data-k="aliases" value="${esc((p.aliases || []).join(', '))}" placeholder="nicknames, comma separated"></div></div>`).join('')}</div>
   <div class="btns" style="margin-top:12px"><button class="btn ghost grow" id="addP">＋ Add person</button><button class="btn grow" id="saveP">Save</button></div>`;
  app.querySelectorAll('[data-i]').forEach((el) => (el.onchange = () => { const p = vault.people[+el.dataset.i]; p[el.dataset.k] = el.dataset.k === 'aliases' ? el.value.split(',').map((s) => s.trim()).filter(Boolean) : el.value; }));
  $('#addP').onclick = () => { const n = prompt('Name'); if (!n) return; vault.people.push({ id: uid(), name: n, relation: 'family', color: '#' + Math.floor(Math.random() * 0xaaaaaa).toString(16).padStart(6, '0'), aliases: [] }); familyEditor(); };
  $('#saveP').onclick = async () => { await save('Family saved ✔︎'); history.back(); };
}

// ---------------------------------------------------------------- PIN lock
async function hash(s) { return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('vaulty:' + s)))).map((b) => b.toString(16).padStart(2, '0')).join(''); }
function pinPad(title, onDone) {
  const el = document.createElement('div'); el.className = 'lock';
  let v = '';
  el.innerHTML = `<div class="logo" style="background:#fff;color:#0f766e">V</div><b style="font-size:19px">${esc(title)}</b><div class="dots">${'<i></i>'.repeat(4)}</div>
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
    vault.people ||= []; vault.docs ||= []; vault.deleted ||= [];
    markLatest(vault.docs);
    if (!location.hash && vault.docs.length === 0 && mode() === 'owner') location.hash = '#/import';
    render();
  } catch (e) {
    if (e.message === 'NOT_SIGNED_IN') return welcome();
    if (e.message === 'NO_SHARE_LINK') return welcome('Paste the sharing link to join a family vault.');
    const cached = LS.get('vaultCache');
    if (cached) { vault = cached; vault._offline = true; toast('Offline – showing saved list'); return render(); }
    welcome('Could not open your vault: ' + e.message);
  }
}
boot();
