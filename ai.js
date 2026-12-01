// Free AI via Google Gemini (API key from aistudio.google.com).
// Privacy design:
//  • Chat only sends the document LIST (titles, owner, type, expiry) – never the files or ID numbers.
//  • "Read with AI" (extracting expiry dates etc. from the scan) sends that one file, only when you
//    switch it on. Free-tier requests may be used by Google to improve its products.
import { CONFIG } from './config.js';
import { LS } from './onedrive.js';

const API = 'https://generativelanguage.googleapis.com/v1beta';
export const aiKey = () => LS.get('geminiKey', '');
export const aiModel = () => LS.get('geminiModel', CONFIG.geminiModel);
export const aiEnabled = () => !!aiKey();
export const aiReadEnabled = () => !!aiKey() && LS.get('aiRead', false);

async function call(parts, { json = true, system, temperature = 0.2 } = {}) {
  const body = {
    contents: Array.isArray(parts[0]?.role ? parts : null) ? parts : [{ role: 'user', parts }],
    generationConfig: { temperature, ...(json ? { responseMimeType: 'application/json' } : {}) },
  };
  if (system) body.systemInstruction = { parts: [{ text: system }] };
  const r = await fetch(`${API}/models/${aiModel()}:generateContent`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': aiKey() }, body: JSON.stringify(body),
  });
  const j = await r.json();
  if (!r.ok) {
    const msg = j.error?.message || 'AI error';
    if (r.status === 404) throw new Error(`AI model "${aiModel()}" not found. Open More → AI and tap "Find model".`);
    if (r.status === 429) throw new Error('Free AI limit reached for now – try again in a minute.');
    throw new Error(msg);
  }
  const text = j.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  if (!json) return text;
  try { return JSON.parse(text.replace(/^```json|```$/g, '').trim()); } catch { return { answer: text }; }
}

/** Pick a working free Flash model automatically. */
export async function findModel(key = aiKey()) {
  const r = await fetch(`${API}/models?pageSize=200`, { headers: { 'x-goog-api-key': key } });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error?.message || 'Invalid API key');
  const ok = (j.models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent')).map((m) => m.name.replace('models/', ''));
  const pref = ['gemini-flash-latest', 'gemini-flash-lite-latest'];
  const pick = pref.find((p) => ok.includes(p)) || ok.filter((n) => /flash/.test(n) && !/image|tts|live|audio|thinking|exp/.test(n)).sort().reverse()[0] || ok[0];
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
export async function photoSpec(purpose) {
  const prompt = `Official photo specification for: "${purpose}". Return JSON:
{"name": short name, "width_mm": number, "height_mm": number, "width_px": number or null, "height_px": number or null,
 "head_ratio": head height (chin to crown) as fraction of photo height (e.g. 0.72), "background": hex colour,
 "max_kb": number or null, "notes": one short line of key rules}. Use the most recent official rules you know.`;
  return call([{ text: prompt }], { temperature: 0 });
}
