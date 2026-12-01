// Passport-photo maker. Everything runs on the phone: background removal (IMG.LY, on-device AI)
// and face detection (Google MediaPipe). Your face photo is never uploaded anywhere.

const BG_LIB = 'https://cdn.jsdelivr.net/npm/@imgly/background-removal@1.7.0/+esm';
const MP_VER = '0.10.14';
const MP_LIB = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VER}/vision_bundle.mjs`;
const MP_WASM = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VER}/wasm`;
const MP_MODEL = 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite';

const mm = (v, dpi = 600) => Math.round((v / 25.4) * dpi);

// Official specs checked Dec 2026. headRatio = crown-to-chin height ÷ photo height.
export const PRESETS = [
  { id: 'in_passport', name: 'Indian Passport (online)', flag: '🇮🇳', w: 630, h: 810, bg: '#ffffff', head: 0.74, maxKB: 250,
    notes: 'Passport Seva / VFS: 630×810 px, plain white, face ~80%, no glasses, ears visible. ICAO rules since Sept 2025.',
    keys: ['india passport', 'indian passport', 'passport seva', 'vfs', 'bls', 'ഇന്ത്യൻ പാസ്പോർട്ട്', 'passport renewal'] },
  { id: 'in_print', name: 'Indian Passport / OCI (print 2×2 in)', flag: '🇮🇳', w: 600, h: 600, bg: '#ffffff', head: 0.62, print: [51, 51],
    notes: '51×51 mm (2×2 in) print, white background, head centred.',
    keys: ['oci', 'indian visa', 'india visa', '2x2', 'print passport', 'pcc', 'police clearance'] },
  { id: 'ae_visa', name: 'UAE Visa / Residence', flag: '🇦🇪', w: mm(43), h: mm(55), bg: '#ffffff', head: 0.74, print: [43, 55],
    notes: 'ICP: 43×55 mm, white background, face 70–80% of photo, recent (6 months).',
    keys: ['uae visa', 'dubai visa', 'residence', 'residency', 'visit visa', 'ദുബായ് വിസ', 'uae', 'icp', 'gdrfa'] },
  { id: 'ae_eid', name: 'Emirates ID', flag: '🇦🇪', w: 826, h: 945, bg: '#ffffff', head: 0.74, print: [35, 40],
    notes: 'ICP: 35×40 mm (826×945 px online), white background, face 70–80%.',
    keys: ['emirates id', 'eid', 'id card', 'എമിറേറ്റ്സ് ഐഡി'] },
  { id: 'ae_passport', name: 'UAE Passport / ICP 40×60', flag: '🇦🇪', w: 945, h: 1417, bg: '#ffffff', head: 0.72, print: [40, 60],
    notes: '40×60 mm, white background.', keys: ['uae passport'] },
  { id: 'schengen', name: 'Schengen / UK / Europe visa', flag: '🇪🇺', w: mm(35), h: mm(45), bg: '#f2f2f2', head: 0.76, print: [35, 45],
    notes: '35×45 mm, light grey or white, head 32–36 mm.', keys: ['schengen', 'europe', 'uk visa', 'georgia', 'azerbaijan', 'baku', 'france', 'germany', 'italy'] },
  { id: 'us', name: 'US Visa / Passport (2×2 in)', flag: '🇺🇸', w: 600, h: 600, bg: '#ffffff', head: 0.6, print: [51, 51],
    notes: '600×600 px, white, head 50–69% of height.', keys: ['us visa', 'usa', 'america', 'green card'] },
  { id: 'stamp', name: 'Stamp size (school / forms)', flag: '🏫', w: mm(25), h: mm(30), bg: '#ffffff', head: 0.72, print: [25, 30],
    notes: '25×30 mm, common for school and Kerala govt forms.', keys: ['stamp', 'school', 'psc', 'kerala form', 'sslc'] },
];

export function matchPreset(text) {
  const t = (text || '').toLowerCase();
  let best = null, score = 0;
  for (const p of PRESETS) for (const k of p.keys) if (t.includes(k) && k.length > score) { best = p; score = k.length; }
  return best;
}

let segLib = null, faceDet = null;
async function loadSeg(onProgress) {
  if (!segLib) segLib = await import(/* @vite-ignore */ BG_LIB);
  return segLib;
}
async function loadFace() {
  if (faceDet) return faceDet;
  const vision = await import(/* @vite-ignore */ MP_LIB);
  const fs = await vision.FilesetResolver.forVisionTasks(MP_WASM);
  faceDet = await vision.FaceDetector.createFromOptions(fs, { baseOptions: { modelAssetPath: MP_MODEL }, runningMode: 'IMAGE', minDetectionConfidence: 0.5 });
  return faceDet;
}

export const loadImage = (src) => new Promise((ok, no) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => ok(i); i.onerror = () => no(new Error('Could not open this image (try JPG/PNG)')); i.src = src; });

/** Downscale very large camera photos for speed (keeps ~2400px max side). */
async function normalizeInput(file) {
  const url = URL.createObjectURL(file);
  const img = await loadImage(url);
  const max = 2400, s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  URL.revokeObjectURL(url);
  return c;
}

/**
 * Process: returns { cutout: HTMLImageElement (transparent PNG), face: {cx, crown, chin}, srcW, srcH }
 */
export async function processPhoto(file, onStatus = () => {}) {
  onStatus('Preparing photo…');
  const canvas = await normalizeInput(file);
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.95));

  onStatus('Finding your face…');
  let face = null;
  try {
    const det = await loadFace();
    const res = det.detect(canvas);
    const d = (res.detections || []).sort((a, b) => b.boundingBox.width - a.boundingBox.width)[0];
    if (d) {
      const k = d.keypoints.map((p) => ({ x: p.x * canvas.width, y: p.y * canvas.height }));
      const eyeY = (k[0].y + k[1].y) / 2, eyeX = (k[0].x + k[1].x) / 2, mouthY = k[3].y;
      const dd = Math.max(8, mouthY - eyeY);
      face = { cx: eyeX, eyeY, chin: mouthY + 0.95 * dd, crownGuess: eyeY - 1.95 * dd, box: d.boundingBox };
    }
  } catch (e) { console.warn('face detection unavailable', e); }

  onStatus('Removing background… (first time downloads the AI model, ~40 MB)');
  const { removeBackground } = await loadSeg();
  const out = await removeBackground(blob, {
    model: 'isnet_quint8',
    output: { format: 'image/png' },
    progress: (key, cur, total) => { if (/fetch/.test(key) && total) onStatus(`Downloading background AI… ${Math.round((cur / total) * 100)}%`); },
  });
  const cutUrl = URL.createObjectURL(out);
  const cutout = await loadImage(cutUrl);

  // Crown = topmost solid pixel of the cut-out in a band around the face centre
  if (face) {
    const t = document.createElement('canvas'); t.width = cutout.naturalWidth; t.height = cutout.naturalHeight;
    const g = t.getContext('2d'); g.drawImage(cutout, 0, 0);
    const bw = Math.max(10, (face.box?.width || 200) * 0.35);
    const x0 = Math.max(0, Math.round(face.cx - bw / 2));
    const data = g.getImageData(x0, 0, Math.round(bw), Math.round(face.eyeY)).data;
    let crown = null;
    outer: for (let y = 0; y < Math.round(face.eyeY); y++) for (let x = 0; x < Math.round(bw); x++) {
      if (data[(y * Math.round(bw) + x) * 4 + 3] > 140) { crown = y; break outer; }
    }
    face.crown = crown != null && crown < face.eyeY - 10 ? crown : face.crownGuess;
  } else {
    // fallback: use the cut-out silhouette bounds
    const t = document.createElement('canvas'); t.width = 200; t.height = Math.round(200 * cutout.naturalHeight / cutout.naturalWidth);
    const g = t.getContext('2d'); g.drawImage(cutout, 0, 0, t.width, t.height);
    const d = g.getImageData(0, 0, t.width, t.height).data;
    let top = 0; find: for (let y = 0; y < t.height; y++) for (let x = 0; x < t.width; x++) if (d[(y * t.width + x) * 4 + 3] > 140) { top = y; break find; }
    const sc = cutout.naturalWidth / 200;
    face = { cx: cutout.naturalWidth / 2, crown: top * sc, chin: top * sc + cutout.naturalHeight * 0.33, guessed: true };
  }
  return { cutout, original: canvas, face };
}

/**
 * Render final photo. adj = { headScale: 1, dx: 0, dy: 0, brightness: 1 }
 */
export function renderPhoto(state, preset, bg, adj = {}, target = document.createElement('canvas')) {
  const { cutout, face } = state;
  const W = preset.w, H = preset.h;
  target.width = W; target.height = H;
  const g = target.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, W, H);
  const headPx = Math.max(10, face.chin - face.crown);
  const want = H * preset.head * (adj.headScale || 1);
  const s = want / headPx;
  const topGap = (H - want) * 0.42; // crown slightly above centre band (ICAO style)
  const x = W / 2 - face.cx * s + (adj.dx || 0) * W;
  const y = topGap - face.crown * s + (adj.dy || 0) * H;
  g.imageSmoothingQuality = 'high';
  if (adj.brightness && adj.brightness !== 1) g.filter = `brightness(${adj.brightness})`;
  g.drawImage(cutout, x, y, cutout.naturalWidth * s, cutout.naturalHeight * s);
  g.filter = 'none';
  return target;
}

/** JPEG under a size limit (e.g. Passport Seva 250 KB). */
export async function toJpeg(canvas, maxKB) {
  let q = 0.95, b;
  do { b = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', q)); q -= 0.07; } while (maxKB && b.size > maxKB * 1024 && q > 0.3);
  return b;
}

/** 4×6 inch printable sheet (300 dpi) with as many copies as fit + cut guides. */
export async function printSheet(canvas, preset) {
  const [wmm, hmm] = preset.print || [preset.w / 600 * 25.4, preset.h / 600 * 25.4];
  const dpi = 300, pw = Math.round(wmm / 25.4 * dpi), ph = Math.round(hmm / 25.4 * dpi), gap = 24;
  const fit = (W, H) => [Math.floor((W - gap) / (pw + gap)), Math.floor((H - gap) / (ph + gap))];
  const [lc, lr] = fit(1800, 1200), [pc, pr] = fit(1200, 1800); // 6×4 landscape or 4×6 portrait
  const land = lc * lr >= pc * pr;
  const SW = land ? 1800 : 1200, SH = land ? 1200 : 1800, cols = land ? lc : pc, rows = land ? lr : pr;
  const c = document.createElement('canvas'); c.width = SW; c.height = SH;
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, SW, SH);
  const ox = (SW - cols * pw - (cols - 1) * gap) / 2, oy = (SH - rows * ph - (rows - 1) * gap) / 2;
  g.strokeStyle = '#bbb'; g.lineWidth = 1;
  for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) {
    const x = ox + k * (pw + gap), y = oy + r * (ph + gap);
    g.drawImage(canvas, x, y, pw, ph); g.strokeRect(x - 0.5, y - 0.5, pw + 1, ph + 1);
  }
  return { blob: await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.95)), copies: cols * rows };
}
