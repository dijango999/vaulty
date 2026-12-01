// OneDrive (Microsoft Graph) access for Vaulty.
// - Sign-in: OAuth 2.0 auth-code + PKCE, no external library.
// - Your original files are only ever READ. Everything Vaulty writes goes inside the
//   vault folder (OneDrive/Apps/Vaulty), and the owner's sign-in token is not even
//   allowed to write anywhere else (Files.ReadWrite.AppFolder).
import { CONFIG } from './config.js';

const G = 'https://graph.microsoft.com/v1.0';
const LS = {
  get: (k, d = null) => { try { const v = localStorage.getItem('vaulty.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem('vaulty.' + k, JSON.stringify(v)); } catch {} },
  del: (k) => { try { localStorage.removeItem('vaulty.' + k); } catch {} },
};
export { LS };

const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randStr = (n = 64) => b64url(crypto.getRandomValues(new Uint8Array(n))).slice(0, n);
const redirectUri = () => location.origin + location.pathname.replace(/index\.html$/, '');

export const clientId = () => CONFIG.clientId || LS.get('clientId', '');
export const mode = () => LS.get('mode', 'owner'); // 'owner' | 'member'
const scopes = () => (mode() === 'member' ? CONFIG.memberScopes : CONFIG.ownerScopes);

export async function signIn(prompt = 'select_account') {
  const verifier = randStr(64);
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const state = randStr(24);
  sessionStorage.setItem('vaulty.pkce', JSON.stringify({ verifier, state }));
  LS.set('pkce', { verifier, state, t: Date.now() }); // iOS PWAs can lose sessionStorage across the redirect
  const q = new URLSearchParams({
    client_id: clientId(), response_type: 'code', redirect_uri: redirectUri(), response_mode: 'query',
    scope: scopes(), code_challenge: challenge, code_challenge_method: 'S256', state,
  });
  if (prompt) q.set('prompt', prompt);
  location.assign(`${CONFIG.authority}/oauth2/v2.0/authorize?${q}`);
}

export function signOut() {
  ['tok', 'root', 'vaultCache', 'me'].forEach(LS.del);
  location.assign(`${CONFIG.authority}/oauth2/v2.0/logout?post_logout_redirect_uri=${encodeURIComponent(redirectUri())}`);
}

async function tokenRequest(body) {
  const r = await fetch(`${CONFIG.authority}/oauth2/v2.0/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId(), scope: scopes(), ...body }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error_description || j.error || 'Sign-in failed');
  LS.set('tok', { access: j.access_token, refresh: j.refresh_token, exp: Date.now() + (j.expires_in - 120) * 1000 });
  return j.access_token;
}

/** Call once on page load. Returns true if signed in. */
export async function handleRedirect() {
  const p = new URLSearchParams(location.search);
  if (p.get('error')) {
    history.replaceState(null, '', redirectUri());
    throw new Error(p.get('error_description') || p.get('error'));
  }
  if (p.get('code')) {
    const saved = JSON.parse(sessionStorage.getItem('vaulty.pkce') || 'null') || LS.get('pkce');
    history.replaceState(null, '', redirectUri());
    if (!saved || saved.state !== p.get('state')) throw new Error('Sign-in session expired, please try again.');
    await tokenRequest({ grant_type: 'authorization_code', code: p.get('code'), redirect_uri: redirectUri(), code_verifier: saved.verifier });
    LS.del('pkce');
  }
  return !!LS.get('tok');
}

let refreshing = null;
export async function token() {
  const t = LS.get('tok');
  if (!t) throw new Error('NOT_SIGNED_IN');
  if (Date.now() < t.exp) return t.access;
  if (!refreshing) refreshing = tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh })
    .catch((e) => { LS.del('tok'); signIn(''); throw e; }) // quick silent-ish re-login (no account picker)
    .finally(() => { refreshing = null; });
  return refreshing;
}

/** Graph fetch with auth, JSON by default, retry on throttling. */
export async function gfetch(path, opts = {}, tries = 4) {
  const url = path.startsWith('http') ? path : G + path;
  const headers = { Authorization: 'Bearer ' + (await token()), ...(opts.headers || {}) };
  if (opts.json !== undefined) { headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(opts.json); }
  const r = await fetch(url, { ...opts, headers });
  if ((r.status === 429 || r.status === 503) && tries > 0) {
    const wait = (+r.headers.get('Retry-After') || 3) * 1000;
    await new Promise((s) => setTimeout(s, wait));
    return gfetch(path, opts, tries - 1);
  }
  if (r.status === 401 && tries > 0) { LS.set('tok', { ...(LS.get('tok') || {}), exp: 0 }); return gfetch(path, opts, tries - 1); }
  if (opts.raw) return r;
  if (r.status === 204) return null;
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.error?.message || r.statusText); e.status = r.status; e.code = j.error?.code; throw e; }
  return j;
}

export const me = async () => LS.get('me') || (LS.set('me', await gfetch('/me?$select=displayName,mail,userPrincipalName')), LS.get('me'));

// ---------- Vault root ----------
const enc = (p) => p.split('/').map(encodeURIComponent).join('/');

export async function resolveRoot() {
  const cached = LS.get('root');
  if (cached) return cached;
  let root;
  if (mode() === 'member') {
    const link = LS.get('shareLink');
    if (!link) throw new Error('NO_SHARE_LINK');
    const id = 'u!' + btoa(unescape(encodeURIComponent(link))).replace(/=+$/, '').replace(/\//g, '_').replace(/\+/g, '-');
    const it = await gfetch(`/shares/${id}/driveItem`);
    const ri = it.remoteItem || it;
    root = { driveId: ri.parentReference.driveId, id: ri.id };
  } else {
    const it = await gfetch('/me/drive/special/approot'); // creates OneDrive/Apps/Vaulty on first use
    root = { driveId: it.parentReference.driveId, id: it.id, webUrl: it.webUrl };
  }
  LS.set('root', root);
  return root;
}

const R = async () => resolveRoot();
export async function itemByPath(relPath) {
  const r = await R();
  return gfetch(`/drives/${r.driveId}/items/${r.id}:/${enc(relPath)}`);
}
export async function listChildren(itemId) {
  const r = await R();
  let url = itemId ? `/drives/${r.driveId}/items/${itemId}/children?$top=200` : `/drives/${r.driveId}/items/${r.id}/children?$top=200`;
  const out = [];
  while (url) { const j = await gfetch(url); out.push(...j.value); url = j['@odata.nextLink']; }
  return out;
}
export async function downloadUrl(itemId) {
  const r = await R();
  const it = await gfetch(`/drives/${r.driveId}/items/${itemId}`); // no $select: some accounts drop the link when selecting
  return it['@microsoft.graph.downloadUrl'] || it['@content.downloadUrl'] || null;
}
const blobCache = new Map();
/** Get a file's bytes. Tries the pre-signed link, then the /content endpoint, then (images) the largest thumbnail. */
export async function getBlob(itemId) {
  if (blobCache.has(itemId)) return blobCache.get(itemId);
  const p = (async () => {
    const r = await R();
    const errs = [];
    try { const u = await downloadUrl(itemId); if (u) { const res = await fetch(u); if (res.ok) return await res.blob(); errs.push('link ' + res.status); } else errs.push('no link'); } catch (e) { errs.push('link ' + e.message); }
    try { const res = await gfetch(`/drives/${r.driveId}/items/${itemId}/content`, { raw: true }); if (res.ok) return await res.blob(); errs.push('content ' + res.status); } catch (e) { errs.push('content ' + e.message); }
    try { const j = await gfetch(`/drives/${r.driveId}/items/${itemId}/thumbnails/0/c2400x2400`); if (j?.url) { const res = await fetch(j.url); if (res.ok) { const b = await res.blob(); b.isThumbnail = true; return b; } } } catch (e) { errs.push('thumb ' + e.message); }
    throw new Error('Could not download (' + errs.join(', ') + ')');
  })();
  blobCache.set(itemId, p);
  p.catch(() => blobCache.delete(itemId));
  return p;
}
/** Big image URL for showing (works even where downloads are blocked). */
export async function largeImageUrl(itemId) {
  const r = await R();
  try { const j = await gfetch(`/drives/${r.driveId}/items/${itemId}/thumbnails/0/c2400x2400`); return j?.url || null; } catch { return null; }
}
export async function thumbnail(itemId) {
  const r = await R();
  try {
    const j = await gfetch(`/drives/${r.driveId}/items/${itemId}/thumbnails?select=medium`);
    return j.value?.[0]?.medium?.url || null;
  } catch { return null; }
}

/** Upload a blob to a path inside the vault. Handles large files with an upload session. */
export async function upload(relPath, blob, { conflict = 'rename', ifMatch } = {}) {
  const r = await R();
  const base = `/drives/${r.driveId}/items/${r.id}:/${enc(relPath)}:`;
  if (blob.size <= 4 * 1024 * 1024) {
    const headers = { 'Content-Type': blob.type || 'application/octet-stream' };
    if (ifMatch) headers['If-Match'] = ifMatch;
    return gfetch(`${base}/content?@microsoft.graph.conflictBehavior=${conflict}`, { method: 'PUT', body: blob, headers });
  }
  const s = await gfetch(`${base}/createUploadSession`, { method: 'POST', json: { item: { '@microsoft.graph.conflictBehavior': conflict } } });
  const CH = 320 * 1024 * 10; // 3.2 MB, multiple of 320 KiB
  let res;
  for (let off = 0; off < blob.size; off += CH) {
    const part = blob.slice(off, Math.min(off + CH, blob.size));
    const rr = await fetch(s.uploadUrl, { method: 'PUT', body: part, headers: { 'Content-Range': `bytes ${off}-${off + part.size - 1}/${blob.size}` } });
    if (!rr.ok && rr.status !== 202) throw new Error('Upload failed (' + rr.status + ')');
    res = await rr.json().catch(() => null);
  }
  return res;
}

export async function patchItem(itemId, body) {
  const r = await R();
  return gfetch(`/drives/${r.driveId}/items/${itemId}`, { method: 'PATCH', json: body });
}
export async function deleteItem(itemId) {
  const r = await R();
  return gfetch(`/drives/${r.driveId}/items/${itemId}`, { method: 'DELETE' });
}
const folderIds = new Map();
export async function ensureFolder(relPath) {
  if (folderIds.has(relPath)) return folderIds.get(relPath);
  const p = ensureFolderUncached(relPath);
  folderIds.set(relPath, p);
  p.catch(() => folderIds.delete(relPath));
  return p;
}
async function ensureFolderUncached(relPath) {
  const r = await R();
  let parent = r.id;
  for (const seg of relPath.split('/').filter(Boolean)) {
    try {
      const it = await gfetch(`/drives/${r.driveId}/items/${parent}:/${encodeURIComponent(seg)}`);
      parent = it.id;
    } catch (e) {
      if (e.status !== 404) throw e;
      const it = await gfetch(`/drives/${r.driveId}/items/${parent}/children`, { method: 'POST', json: { name: seg, folder: {}, '@microsoft.graph.conflictBehavior': 'fail' } })
        .catch(async () => gfetch(`/drives/${r.driveId}/items/${parent}:/${encodeURIComponent(seg)}`));
      parent = it.id;
    }
  }
  return parent;
}

// ---------- AI settings file (Apps/Vaulty/ai.json) – shared by every device on this vault ----------
export async function loadAiConfig() {
  try {
    const it = await itemByPath('ai.json');
    const r = await fetch(it['@microsoft.graph.downloadUrl']);
    return await r.json();
  } catch (e) { if (e.status === 404) return null; throw e; }
}
export async function saveAiConfig(cfg) {
  return upload('ai.json', new Blob([JSON.stringify({ ...cfg, savedAt: new Date().toISOString() })], { type: 'application/json' }), { conflict: 'replace' });
}

// ---------- vault.json (the index) ----------
export async function loadVault() {
  try {
    const it = await itemByPath('vault.json');
    const r = await fetch(it['@microsoft.graph.downloadUrl']);
    const v = await r.json();
    v._etag = it.eTag;
    LS.set('vaultCache', v);
    return v;
  } catch (e) {
    if (e.status === 404) return null;
    const c = LS.get('vaultCache');
    if (c) { c._offline = true; return c; }
    throw e;
  }
}

function mergeVaults(local, remote) {
  const byId = new Map(remote.docs.map((d) => [d.id, d]));
  for (const d of local.docs) {
    const o = byId.get(d.id);
    if (!o || (d.updated || '') > (o.updated || '')) byId.set(d.id, d);
  }
  const deleted = new Set([...(remote.deleted || []), ...(local.deleted || [])]);
  const peopleById = new Map((remote.people || []).map((p) => [p.id, p]));
  for (const p of local.people || []) peopleById.set(p.id, { ...peopleById.get(p.id), ...p });
  const remById = new Map((remote.reminders || []).map((r) => [r.id, r]));
  for (const r of local.reminders || []) { const o = remById.get(r.id); if (!o || (r.updated || '') > (o.updated || '')) remById.set(r.id, r); }
  return { ...remote, ...local, dupDismissed: [...new Set([...(remote.dupDismissed || []), ...(local.dupDismissed || [])])], passwords: [...new Set([...(remote.passwords || []), ...(local.passwords || [])])], people: [...peopleById.values()], reminders: [...remById.values()], deleted: [...deleted], docs: [...byId.values()].filter((d) => !deleted.has(d.id)) };
}

/** Save the index with optimistic concurrency (two phones can edit at once). */
export async function saveVault(v, tries = 3) {
  const { _etag, _offline, ...data } = v;
  data.savedAt = new Date().toISOString();
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  try {
    const res = await upload('vault.json', blob, { conflict: 'replace', ifMatch: _etag });
    v._etag = res.eTag;
    LS.set('vaultCache', v);
    return v;
  } catch (e) {
    if ((e.status === 412 || e.status === 409) && tries > 0) {
      const remote = await loadVault();
      const merged = mergeVaults(data, remote);
      merged._etag = remote._etag;
      Object.assign(v, merged);
      return saveVault(v, tries - 1);
    }
    throw e;
  }
}

// ---------- Import from your existing OneDrive folder (READ ONLY) ----------
/** List sub-folders of a folder in your own OneDrive ('' = top level). Read only. */
export async function listMyFolders(path) {
  const url = path ? `/me/drive/root:/${enc(path)}:/children?$top=200&$select=name,folder` : '/me/drive/root/children?$top=200&$select=name,folder';
  const out = []; let u = url;
  while (u) { const j = await gfetch(u); out.push(...j.value.filter((x) => x.folder).map((x) => ({ name: x.name, count: x.folder.childCount }))); u = j['@odata.nextLink']; }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
/** Find the folder even if the path has an extra leading "Documents/" (OneDrive web links include the library name). */
export async function resolveSourcePath(path) {
  const tries = [path, path.replace(/^Documents\//i, ''), path.replace(/^Documents\/Documents\//i, 'Documents/')];
  for (const p of [...new Set(tries)]) {
    try { await gfetch(`/me/drive/root:/${enc(p)}?$select=id,folder`); return p; } catch (e) { if (e.status !== 404) throw e; }
  }
  const e = new Error('Folder not found – tap Browse to pick it'); e.status = 404; throw e;
}
export async function scanSource(folderPath, onProgress) {
  const files = [];
  async function walk(url, prefix) {
    while (url) {
      const j = await gfetch(url);
      for (const it of j.value) {
        if (it.folder) await walk(`/me/drive/items/${it.id}/children?$top=200&$select=id,name,size,folder,file,lastModifiedDateTime,parentReference`, prefix + it.name + '/');
        else { const h = it.file?.hashes || {}; files.push({ id: it.id, driveId: it.parentReference?.driveId, path: prefix + it.name, size: it.size, modified: (it.lastModifiedDateTime || '').slice(0, 10), mime: it.file?.mimeType, hash: h.quickXorHash || h.sha1Hash || h.sha256Hash || '' }); onProgress?.(files.length); }
      }
      url = j['@odata.nextLink'];
    }
  }
  await walk(`/me/drive/root:/${enc(folderPath)}:/children?$top=200&$select=id,name,size,folder,file,lastModifiedDateTime,parentReference`, '');
  return files;
}

/** Ask OneDrive to copy a file on its servers (returns immediately). false if OneDrive refused. */
export async function requestCopy(src, destFolderRel, destName) {
  const r = await R();
  const folderId = await ensureFolder(destFolderRel);
  const resp = await gfetch(`/drives/${src.driveId}/items/${src.id}/copy?@microsoft.graph.conflictBehavior=rename`, {
    method: 'POST', raw: true, json: { parentReference: { driveId: r.driveId, id: folderId }, name: destName },
  });
  return resp.status === 202 ? folderId : false;
}
/** Files currently in a vault folder (by folder id). */
export async function folderFiles(folderId) {
  const r = await R(); const out = []; let u = `/drives/${r.driveId}/items/${folderId}/children?$top=200&$select=id,name,size,file`;
  while (u) { const j = await gfetch(u); out.push(...j.value.filter((x) => x.file)); u = j['@odata.nextLink']; }
  return out;
}
/** Download-and-upload fallback (uses the phone's connection). */
export async function copyViaPhone(src, destFolderRel, destName) {
  const meta = await gfetch(`/drives/${src.driveId}/items/${src.id}?$select=id,@microsoft.graph.downloadUrl`);
  const blob = await (await fetch(meta['@microsoft.graph.downloadUrl'])).blob();
  return upload(`${destFolderRel}/${destName}`, blob, { conflict: 'rename' });
}
/** Read just the start and end of a vault file (to spot password-protected PDFs without downloading it all). */
export async function headTail(itemId, size) {
  const u = await downloadUrl(itemId);
  const part = async (a, b) => { const r = await fetch(u, { headers: { Range: `bytes=${a}-${b}` } }); return new Uint8Array(await r.arrayBuffer()); };
  if (!size || size <= 200000) return [await (await fetch(u)).arrayBuffer().then((b) => new Uint8Array(b))];
  return [await part(0, 65535), await part(Math.max(0, size - 131072), size - 1)];
}

/**
 * Copy one source file into the vault folder. Never touches the source.
 * Tries a server-side copy first (fast, no data through the phone), falls back to download+upload.
 */
export async function copyIntoVault(src, destFolderRel, destName) {
  const r = await R();
  const folderId = await ensureFolder(destFolderRel);
  try {
    const resp = await gfetch(`/drives/${src.driveId}/items/${src.id}/copy?@microsoft.graph.conflictBehavior=rename`, {
      method: 'POST', raw: true, json: { parentReference: { driveId: r.driveId, id: folderId }, name: destName },
    });
    if (resp.status !== 202) throw new Error('copy ' + resp.status);
    for (let i = 0; i < 40; i++) {
      await new Promise((s) => setTimeout(s, i < 5 ? 700 : 1500));
      try { const it = await gfetch(`/drives/${r.driveId}/items/${folderId}:/${encodeURIComponent(destName)}`); if (it.size >= 0 && it.file) return it; } catch (e) { if (e.status !== 404) throw e; }
    }
    throw new Error('copy timeout');
  } catch (e) {
    const meta = await gfetch(`/drives/${src.driveId}/items/${src.id}?$select=id,@microsoft.graph.downloadUrl`);
    const blob = await (await fetch(meta['@microsoft.graph.downloadUrl'])).blob();
    return upload(`${destFolderRel}/${destName}`, blob, { conflict: 'rename' });
  }
}

/** Thumbnail of a file in YOUR OneDrive (used while sorting before import). Read only. */
export async function sourceThumb(src) {
  try { const j = await gfetch(`/drives/${src.driveId}/items/${src.id}/thumbnails?select=medium`); return j.value?.[0]?.medium?.url || null; } catch { return null; }
}
/** Move and/or rename a vault copy in one step. */
export async function relocate(itemId, folderRel, name) {
  const folderId = await ensureFolder(folderRel);
  const r = await R();
  return gfetch(`/drives/${r.driveId}/items/${itemId}?@microsoft.graph.conflictBehavior=rename`, { method: 'PATCH', json: { parentReference: { id: folderId }, ...(name ? { name } : {}) } });
}
/** Move a vault copy into another vault folder (e.g. after you re-sort it). */
export async function moveInVault(itemId, folderRel) {
  const folderId = await ensureFolder(folderRel);
  const r = await R();
  return gfetch(`/drives/${r.driveId}/items/${itemId}?@microsoft.graph.conflictBehavior=rename`, { method: 'PATCH', json: { parentReference: { id: folderId } } });
}

export async function createShareLink(itemId, type = 'view') {
  const r = await R();
  const j = await gfetch(`/drives/${r.driveId}/items/${itemId}/createLink`, { method: 'POST', json: { type, scope: 'anonymous' } });
  return j.link.webUrl;
}
