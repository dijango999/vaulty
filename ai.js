// AI via Google Gemini (free key) or Anthropic's Claude API – whichever key is connected (kept in OneDrive › Apps › Vaulty › ai.json).
// Privacy design:
//  • Chat only sends the document LIST (titles, owner, type, expiry) – never the files or ID numbers.
//  • "Read with AI" sends that one file, only when you switch it on. Anthropic does not train on API data by default.
//  • Cards & passwords (Keys) are never sent.
import { LS } from './onedrive.js';

const API = 'https://api.anthropic.com/v1';
const GAPI = 'https://generativelanguage.googleapis.com/v1beta';
/** 'gemini' (free Google key, AIza…) or 'claude' (Anthropic key, sk-ant-…) – picked from the key you connect. */
export const provider = () => (LS.get('claudeKey') ? 'claude' : LS.get('geminiKey') ? 'gemini' : '');
export const providerName = () => ({ claude: 'Claude', gemini: 'Google Gemini (free)' })[provider()] || '';
export const keyKind = (k) => (/^sk-ant-/.test(k) ? 'claude' : /^AIza/.test(k) ? 'gemini' : '');
export const DEFAULT_MODEL = 'claude-haiku-5-5';
const BACKUP_MODELS = ['claude-haiku-5-5', 'claude-sonnet-5-5'];
export const aiKey = () => LS.get('claudeKey', '') || LS.get('geminiKey', '');
export const aiModel = () => (provider() === 'gemini' ? LS.get('geminiModel', 'gemini-flash-latest') : LS.get('claudeModel', DEFAULT_MODEL));
export const aiEnabled = () => !!aiKey();
export const aiReadEnabled = () => !!aiKey() && LS.get('aiRead', false);
const headers = (key = LS.get('claudeKey', '')) => ({ 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' });

// message parts → Claude content blocks
const block = (p) => p.text != null ? { type: 'text', text: p.text }
  : p.inline_data ? (/pdf/.test(p.inline_data.mime_type)
    ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: p.inline_data.data } }
    : { type: 'image', source: { type: 'base64', media_type: p.inline_data.mime_type, data: p.inline_data.data } })
  : { type: 'text', text: '' };

async function call(parts, opts = {}) { return provider() === 'gemini' ? callGemini(parts, opts) : callClaude(parts, opts); }

async function callGemini(parts, { json = true, system, temperature = 0.2 } = {}) {
  const body = {
    contents: Array.isArray(parts[0]?.role ? parts : null) ? parts : [{ role: 'user', parts }],
    generationConfig: { temperature, ...(json ? { responseMimeType: 'application/json' } : {}) },
  };
  if (system) body.systemInstruction = { parts: [{ text: system }] };
  // busy / overloaded → wait and retry, then quietly try backup free models
  const models = [LS.get('geminiModel', 'gemini-flash-latest'), 'gemini-flash-latest', 'gemini-flash-lite-latest', 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'].filter((m, i, a) => m && a.indexOf(m) === i);
  let j, last; const t0 = Date.now();
  outer: for (const model of models.slice(0, 4)) {
    for (let attempt = 0; attempt < (model === models[0] ? 2 : 1); attempt++) {
      if (Date.now() - t0 > 6000) break outer;
      const r = await fetch(`${GAPI}/models/${model}:generateContent`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': LS.get('geminiKey', '') }, body: JSON.stringify(body),
      }).catch(() => null);
      j = r ? await r.json().catch(() => ({})) : {};
      if (r?.ok) break outer;
      last = { status: r?.status || 0, msg: j.error?.message || 'AI error' };
      if (last.status === 404 || last.status === 400 && /model/i.test(last.msg)) continue outer;       // model not available → next one
      if (![0, 429, 500, 502, 503, 504].includes(last.status)) { const e = new Error(last.msg); e.soft = true; throw e; }
      if (attempt === 0 && model === models[0]) await new Promise((res) => setTimeout(res, 600));
    }
    j = null;
  }
  if (!j) { const e = new Error('AI busy'); e.soft = true; throw e; }
  const text = j.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  if (!json) return text;
  try { return JSON.parse(text.replace(/^```json|```$/g, '').trim()); } catch { return { answer: text }; }
}


async function callClaude(parts, { json = true, system = '', temperature = 0.2, maxTokens = 1500 } = {}) {
  const messages = parts[0]?.role
    ? parts.map((m) => ({ role: m.role === 'model' ? 'assistant' : 'user', content: (m.parts || []).map(block) }))
    : [{ role: 'user', content: parts.map(block) }];
  const sys = (system ? system + '\n' : '') + (json ? 'Reply with ONLY one valid JSON object – no other text, no code fences.' : '');
  const models = [aiModel(), ...BACKUP_MODELS].filter((m, i, a) => m && a.indexOf(m) === i);
  let j = null; const t0 = Date.now();
  outer: for (const model of models) {
    for (let attempt = 0; attempt < (model === models[0] ? 2 : 1); attempt++) {
      if (Date.now() - t0 > 20000) break outer;
      const r = await fetch(`${API}/messages`, { method: 'POST', headers: headers(), body: JSON.stringify({ model, max_tokens: maxTokens, temperature, system: sys || undefined, messages }) }).catch(() => null);
      const body = r ? await r.json().catch(() => ({})) : {};
      if (r?.ok) { j = body; break outer; }
      const status = r?.status || 0, msg = body.error?.message || 'AI error';
      if (status === 404 || (status === 400 && /model/i.test(msg))) continue outer;                 // model not available → next
      if (status === 401) { const e = new Error('Claude key not accepted – reconnect AI in More'); e.soft = true; throw e; }
      if (![0, 429, 500, 502, 503, 504, 529].includes(status)) { const e = new Error(msg); e.soft = true; throw e; }
      if (attempt === 0 && model === models[0]) await new Promise((res) => setTimeout(res, 800));
    }
  }
  if (!j) { const e = new Error('AI busy'); e.soft = true; throw e; }
  const text = (j.content || []).map((c) => c.text || '').join('');
  if (!json) return text;
  const m = text.match(/\{[\s\S]*\}/);
  try { return JSON.parse(m ? m[0] : text); } catch { return { answer: text }; }
}

/** Check the key and pick the model (Haiku: fast & low cost). */
/** Pick a working free Flash model automatically. */
async function findGemini(key) {
  const r = await fetch(`${GAPI}/models?pageSize=200`, { headers: { 'x-goog-api-key': key } });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error?.message || 'Invalid API key');
  const ok = (j.models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent')).map((m) => m.name.replace('models/', ''));
  const pref = ['gemini-flash-latest', 'gemini-flash-lite-latest'];
  const pick = pref.find((p) => ok.includes(p)) || ok.filter((n) => /flash/.test(n) && !/image|tts|live|audio|thinking|exp/.test(n)).sort().reverse()[0] || ok[0];
  return { pick, all: ok };
}

export async function findModel(key = aiKey()) {
  if (keyKind(key) === 'gemini') return findGemini(key);
  const r = await fetch(`${API}/models?limit=100`, { headers: headers(key) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error?.message || 'Key not accepted');
  const ok = (j.data || []).map((m) => m.id);
  const pick = ok.includes(DEFAULT_MODEL) ? DEFAULT_MODEL : ok.find((x) => /haiku/.test(x)) || ok.find((x) => /sonnet/.test(x)) || ok[0] || DEFAULT_MODEL;
  return { pick, all: ok };
}

/**
 * Chat: find documents. index = compact list, history = [{role:'user'|'model', text}]
 * Returns { answer, doc_ids:[...] }
 */
export async function ask(question, indexLines, peopleLines, history = []) {
  const today = new Date().toISOString().slice(0, 10);
  const system = `You are Vaulty, a friendly family document assistant for a Kerala family living in Dubai.
Today is ${today}. You help find documents in the family's private document vault.
The user may write in English, Malayalam (മലയാളം) or Manglish (Malayalam in English letters). Always reply in the SAME language/script the user used. Keep replies short and warm.
Family members (id | name | relation | aliases):
${peopleLines}
Relations: "me/my/ente/എന്റെ" = relation self; "wife/bharya/ഭാര്യ" = wife; "mol/makal/മകൾ/daughter"; "mon/makan/മകൻ/son"; "uppa/vappa/ഉപ്പ/father"; "umma/ഉമ്മ/mother".
Documents (id | title | person | type | category | country | expiry | status | vehicle | year):
${indexLines}
Rules:
- Pick the documents that best answer the request. Prefer status "current" over "old"/"expired" unless the user asks for old ones. For "passport"/"Emirates ID" etc. give the latest copy first.
- If several people match (e.g. "passport" with no name), assume the user ("self") unless the context says otherwise, and mention others exist.
- For questions like "how many cars have I owned" or "when does my visa expire", answer from the list (use expiry/year/vehicle fields). Be honest if the expiry date is not recorded.
- Never invent document ids. Return at most 8 ids, best first.
Respond ONLY as JSON: {"answer": "<short reply>", "doc_ids": ["id1", "id2"]}`;
  const contents = [
    ...history.slice(-6).map((h) => ({ role: h.role, parts: [{ text: h.text }] })),
    { role: 'user', parts: [{ text: question }] },
  ];
  const res = await call(contents, { system });
  return { answer: res.answer || '', doc_ids: Array.isArray(res.doc_ids) ? res.doc_ids : [] };
}

const toB64 = (blob) => new Promise((ok, no) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1]); fr.onerror = no; fr.readAsDataURL(blob); });

/** Read one document (image or PDF) and extract details. Works with Malayalam / Arabic text. */
export async function readDocument(blob, peopleNames, typeList) {
  let mime = blob.type || 'application/pdf';
  if (!/^image\/|application\/pdf/.test(mime)) throw new Error('AI can read images and PDFs only');
  if (blob.size > 18 * 1024 * 1024) throw new Error('File too large for AI reading');
  const prompt = `Read this document. It may be in English, Malayalam, Arabic or Hindi.
Known family members: ${peopleNames.join(', ')}.
Return JSON with:
{"title": short English title like "Name – UAE Visa 2025",
 "type": one of [${typeList.join(', ')}],
 "person_name": the person it belongs to (match to the family list if possible) or "",
 "country": ISO code (IN, AE, SA, ...) or "",
 "number": document number if clearly printed, else "",
 "issue_date": "YYYY-MM-DD" or "",
 "expiry_date": "YYYY-MM-DD" or "" (for insurance use policy end date; for vehicle registration the registration expiry),
 "vehicle": make/model and plate if it is a vehicle document, else "",
 "language": main language of the document,
 "summary_en": one sentence in English,
 "summary_ml": the same sentence in Malayalam}`;
  return call([{ inline_data: { mime_type: mime, data: await toB64(blob) } }, { text: prompt }]);
}

/** Smart passport-photo spec for anything not in the presets (e.g. "Canada visa"). */
/** Voice → text (Malayalam, English or Manglish), for when the phone's own speech recognition isn't allowed. */
export async function transcribe(blob) {
  if (provider() !== 'gemini') throw new Error('Voice needs the Gemini AI – use the keyboard mic instead');
  const b64 = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.readAsDataURL(blob); });
  const mime = (blob.type || 'audio/mp4').split(';')[0];
  const out = await call([{ inline_data: { mime_type: mime, data: b64 } }, { text: 'Write down exactly what is said in this recording, in the language spoken (Malayalam in Malayalam script, English in English). Reply as JSON: {"text": "..."}' }], { json: true, temperature: 0 });
  return (out.text || out.answer || '').trim();
}

export async function photoSpec(purpose) {
  const prompt = `Official photo specification for: "${purpose}". Return JSON:
{"name": short name, "width_mm": number, "height_mm": number, "width_px": number or null, "height_px": number or null,
 "head_ratio": head height (chin to crown) as fraction of photo height (e.g. 0.72), "background": hex colour,
 "max_kb": number or null, "notes": one short line of key rules}. Use the most recent official rules you know.`;
  return call([{ text: prompt }], { temperature: 0 });
}
