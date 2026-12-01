// Vaulty document scanner – runs fully on the phone, no libraries.
// Camera photo → auto-detect paper edges → adjust corners → straighten → clean filter → multi-page PDF.

const loadImg = (blob) => new Promise((ok, no) => { const u = URL.createObjectURL(blob); const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('Could not open image')); i.src = u; });

function toCanvas(img, max = 2200) {
  const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c;
}

/** Find the four corners of a sheet of paper (lighter than the table). Returns [[x,y]x4] TL,TR,BR,BL in canvas px. */
export function detectCorners(canvas) {
  const W = canvas.width, H = canvas.height, s = 360 / Math.max(W, H);
  const w = Math.max(8, Math.round(W * s)), h = Math.max(8, Math.round(H * s));
  const t = document.createElement('canvas'); t.width = w; t.height = h;
  const g = t.getContext('2d', { willReadFrequently: true }); g.drawImage(canvas, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  const gray = new Uint8Array(w * h), hist = new Array(256).fill(0);
  for (let i = 0; i < w * h; i++) { const v = (d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114) | 0; gray[i] = v; hist[v]++; }
  // Otsu threshold
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sB = 0, wB = 0, best = 0, thr = 128;
  for (let i = 0; i < 256; i++) { wB += hist[i]; if (!wB) continue; const wF = w * h - wB; if (!wF) break; sB += i * hist[i]; const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) ** 2; if (v > best) { best = v; thr = i; } }
  // largest bright connected component
  const lab = new Int32Array(w * h).fill(-1); let bestId = -1, bestSize = 0, id = 0;
  const stack = new Int32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (gray[i] <= thr || lab[i] !== -1) continue;
    let sp = 0, size = 0; stack[sp++] = i; lab[i] = id;
    while (sp) { const p = stack[--sp]; size++; const x = p % w, y = (p / w) | 0;
      if (x > 0 && lab[p - 1] === -1 && gray[p - 1] > thr) { lab[p - 1] = id; stack[sp++] = p - 1; }
      if (x < w - 1 && lab[p + 1] === -1 && gray[p + 1] > thr) { lab[p + 1] = id; stack[sp++] = p + 1; }
      if (y > 0 && lab[p - w] === -1 && gray[p - w] > thr) { lab[p - w] = id; stack[sp++] = p - w; }
      if (y < h - 1 && lab[p + w] === -1 && gray[p + w] > thr) { lab[p + w] = id; stack[sp++] = p + w; } }
    if (size > bestSize) { bestSize = size; bestId = id; }
    id++;
  }
  const inset = () => { const m = 0.06; return [[W * m, H * m], [W * (1 - m), H * m], [W * (1 - m), H * (1 - m)], [W * m, H * (1 - m)]]; };
  const frac = bestSize / (w * h);
  if (bestId < 0 || frac < 0.12 || frac > 0.97) return inset();
  let tl = [0, 0, Infinity], tr = [0, 0, -Infinity], br = [0, 0, -Infinity], bl = [0, 0, Infinity];
  for (let i = 0; i < w * h; i++) {
    if (lab[i] !== bestId) continue;
    const x = i % w, y = (i / w) | 0, a = x + y, b = x - y;
    if (a < tl[2]) tl = [x, y, a]; if (a > br[2]) br = [x, y, a];
    if (b > tr[2]) tr = [x, y, b]; if (b < bl[2]) bl = [x, y, b];
  }
  return [tl, tr, br, bl].map(([x, y]) => [x / s, y / s]);
}

// Homography that maps unit square → quad (for inverse warping)
function squareToQuad(q) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2, sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3;
  if (Math.abs(sx) < 1e-9 && Math.abs(sy) < 1e-9) return [x1 - x0, x2 - x1, x0, y1 - y0, y2 - y1, y0, 0, 0];
  const den = dx1 * dy2 - dx2 * dy1, g = (sx * dy2 - dx2 * sy) / den, h = (dx1 * sy - sx * dy1) / den;
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h];
}

/** Straighten the quad into a flat page. */
export function warp(canvas, quad) {
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  let W = Math.round(Math.max(dist(quad[0], quad[1]), dist(quad[3], quad[2])));
  let H = Math.round(Math.max(dist(quad[0], quad[3]), dist(quad[1], quad[2])));
  const sc = Math.min(1, 2000 / Math.max(W, H)); W = Math.max(50, Math.round(W * sc)); H = Math.max(50, Math.round(H * sc));
  const [a, b, c, d, e, f, g, h] = squareToQuad(quad);
  const src = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height);
  const out = document.createElement('canvas'); out.width = W; out.height = H;
  const og = out.getContext('2d'); const dst = og.createImageData(W, H);
  const sw = canvas.width, sh = canvas.height, S = src.data, D = dst.data;
  for (let y = 0; y < H; y++) {
    const v = (y + 0.5) / H;
    for (let x = 0; x < W; x++) {
      const u = (x + 0.5) / W, z = g * u + h * v + 1;
      const sx = (a * u + b * v + c) / z, sy = (d * u + e * v + f) / z;
      const x0 = Math.max(0, Math.min(sw - 2, sx | 0)), y0 = Math.max(0, Math.min(sh - 2, sy | 0));
      const fx = Math.min(1, Math.max(0, sx - x0)), fy = Math.min(1, Math.max(0, sy - y0));
      const i00 = (y0 * sw + x0) * 4, i10 = i00 + 4, i01 = i00 + sw * 4, i11 = i01 + 4, o = (y * W + x) * 4;
      for (let k = 0; k < 3; k++) D[o + k] = (S[i00 + k] * (1 - fx) + S[i10 + k] * fx) * (1 - fy) + (S[i01 + k] * (1 - fx) + S[i11 + k] * fx) * fy;
      D[o + 3] = 255;
    }
  }
  og.putImageData(dst, 0, 0);
  return out;
}

/** Filters: 'color' (original), 'clean' (whiter paper, crisper ink), 'gray', 'bw' (adaptive threshold). */
export function filter(canvas, mode) {
  const out = document.createElement('canvas'); out.width = canvas.width; out.height = canvas.height;
  const g = out.getContext('2d'); g.drawImage(canvas, 0, 0);
  if (mode === 'color') return out;
  const W = out.width, H = out.height, img = g.getImageData(0, 0, W, H), D = img.data;
  if (mode === 'clean') {
    // per-channel levels: 2% black point, 92% white point → white paper, keeps colour stamps
    for (let k = 0; k < 3; k++) {
      const hist = new Uint32Array(256); for (let i = k; i < D.length; i += 4) hist[D[i]]++;
      const n = W * H; let acc = 0, lo = 0, hi = 255;
      for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc > n * 0.02) { lo = v; break; } }
      acc = 0; for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc > n * 0.92) { hi = v; break; } }
      const r = Math.max(1, hi - lo);
      for (let i = k; i < D.length; i += 4) D[i] = Math.max(0, Math.min(255, ((D[i] - lo) / r) * 255));
    }
  } else {
    const gray = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) gray[i] = D[i * 4] * 0.299 + D[i * 4 + 1] * 0.587 + D[i * 4 + 2] * 0.114;
    if (mode === 'bw') {
      const I = new Float64Array((W + 1) * (H + 1)); // integral image
      for (let y = 0; y < H; y++) { let row = 0; for (let x = 0; x < W; x++) { row += gray[y * W + x]; I[(y + 1) * (W + 1) + x + 1] = I[y * (W + 1) + x + 1] + row; } }
      const r = Math.max(8, Math.round(Math.min(W, H) / 40));
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const x0 = Math.max(0, x - r), x1 = Math.min(W, x + r + 1), y0 = Math.max(0, y - r), y1 = Math.min(H, y + r + 1);
        const mean = (I[y1 * (W + 1) + x1] - I[y0 * (W + 1) + x1] - I[y1 * (W + 1) + x0] + I[y0 * (W + 1) + x0]) / ((x1 - x0) * (y1 - y0));
        gray[y * W + x] = gray[y * W + x] < mean - 12 ? 0 : 255;
      }
    }
    for (let i = 0; i < W * H; i++) D[i * 4] = D[i * 4 + 1] = D[i * 4 + 2] = gray[i];
  }
  g.putImageData(img, 0, 0);
  return out;
}

export function rotate(canvas) {
  const o = document.createElement('canvas'); o.width = canvas.height; o.height = canvas.width;
  const g = o.getContext('2d'); g.translate(o.width, 0); g.rotate(Math.PI / 2); g.drawImage(canvas, 0, 0);
  return o;
}

/** Minimal multi-page PDF from JPEG pages (A4 width, page height follows the image). */
export async function pagesToPdf(canvases) {
  const enc = new TextEncoder(), parts = [], offsets = [];
  let len = 0; const push = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; };
  const jpgs = [];
  for (const c of canvases) jpgs.push(new Uint8Array(await (await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85))).arrayBuffer()));
  const n = canvases.length, kids = [];
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const obj = (i, body) => { offsets[i] = len; push(`${i} 0 obj\n`); body(); push('\nendobj\n'); };
  obj(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'));
  for (let p = 0; p < n; p++) kids.push(`${3 + p * 3} 0 R`);
  obj(2, () => push(`<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${n} >>`));
  canvases.forEach((c, p) => {
    const pw = 595, ph = Math.round(595 * c.height / c.width), pi = 3 + p * 3;
    obj(pi, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im${p} ${pi + 1} 0 R >> >> /Contents ${pi + 2} 0 R >>`));
    obj(pi + 1, () => { push(`<< /Type /XObject /Subtype /Image /Width ${c.width} /Height ${c.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpgs[p].length} >>\nstream\n`); push(jpgs[p]); push('\nendstream'); });
    const cs = `q ${pw} 0 0 ${ph} 0 0 cm /Im${p} Do Q`;
    obj(pi + 2, () => push(`<< /Length ${cs.length} >>\nstream\n${cs}\nendstream`));
  });
  const xref = len, count = 3 + n * 3;
  push(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let i = 1; i < count; i++) push(String(offsets[i]).padStart(10, '0') + ' 00000 n \n');
  push(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
  return new Blob(parts, { type: 'application/pdf' });
}

/**
 * Full-screen scanner UI. Resolves with a File (PDF or JPG), or null if cancelled.
 */
export function openScanner() {
  return new Promise((resolve) => {
    const pages = []; // {orig: canvas, quad, mode, out}
    const el = document.createElement('div');
    el.className = 'scanner';
    document.body.appendChild(el); document.body.style.overflow = 'hidden';
    const done = (v) => { el.remove(); document.body.style.overflow = ''; resolve(v); };
    let mode = 'clean';

    const pick = (camera) => {
      const i = document.createElement('input'); i.type = 'file'; i.accept = 'image/*'; if (camera) i.capture = 'environment'; i.multiple = !camera; i.hidden = true; el.appendChild(i);
      i.onchange = async () => { for (const f of i.files) { const img = await loadImg(f); const c = toCanvas(img); pages.push({ orig: c, quad: detectCorners(c), mode }); } if (i.files.length) edit(pages.length - 1); };
      i.click();
    };

    const list = () => {
      el.innerHTML = `<div class="sc-top"><button class="sc-x" data-a="cancel">✕</button><b>Scan document</b><span></span></div>
        <div class="sc-body">${pages.length ? `<div class="sc-pages">${pages.map((p, i) => `<button class="sc-page" data-i="${i}"><img src="${p.out.toDataURL('image/jpeg', 0.5)}"><span>${i + 1}</span></button>`).join('')}</div>` :
          `<div class="empty" style="color:#cfd8d6"><div class="e">📄</div>Put the document on a darker table, fill the frame, and take a photo.<br>You can add several pages.</div>`}</div>
        <div class="sc-bar">
          <button class="btn light" data-a="gallery">🖼️ Gallery</button>
          <button class="sc-shutter" data-a="camera" aria-label="Take photo"></button>
          <button class="btn" data-a="finish" ${pages.length ? '' : 'disabled'}>Done${pages.length ? ` (${pages.length})` : ''}</button>
        </div>`;
      el.querySelectorAll('[data-i]').forEach((b) => (b.onclick = () => edit(+b.dataset.i)));
      el.querySelector('[data-a=cancel]').onclick = () => done(null);
      el.querySelector('[data-a=camera]').onclick = () => pick(true);
      el.querySelector('[data-a=gallery]').onclick = () => pick(false);
      el.querySelector('[data-a=finish]').onclick = async (e) => {
        e.target.disabled = true; e.target.textContent = 'Saving…';
        const stamp = new Date().toISOString().slice(0, 10);
        if (pages.length === 1) {
          const b = await new Promise((r) => pages[0].out.toBlob(r, 'image/jpeg', 0.88));
          return done(new File([b], `Scan ${stamp}.jpg`, { type: 'image/jpeg' }));
        }
        const pdf = await pagesToPdf(pages.map((p) => p.out));
        done(new File([pdf], `Scan ${stamp}.pdf`, { type: 'application/pdf' }));
      };
    };

    const edit = (idx) => {
      const p = pages[idx];
      el.innerHTML = `<div class="sc-top"><button class="sc-x" data-a="back">‹</button><b>Page ${idx + 1} – drag the corners</b><button class="sc-x" data-a="del">🗑</button></div>
        <div class="sc-stage"><canvas></canvas><svg></svg></div>
        <div class="sc-modes">${[['clean', '✨ Clean'], ['color', '🎨 Original'], ['gray', '◐ Gray'], ['bw', '◼︎ B&W']].map(([m, l]) => `<button class="chip ${p.mode === m ? 'on' : ''}" data-m="${m}">${l}</button>`).join('')}<button class="chip" data-a="rot">↻ Rotate</button><button class="chip" data-a="full">⤢ Whole photo</button></div>
        <div class="sc-bar"><button class="btn light" data-a="retake">Retake</button><button class="btn" data-a="ok">Use page ✓</button></div>`;
      const stage = el.querySelector('.sc-stage'), cv = stage.querySelector('canvas'), svg = stage.querySelector('svg');
      cv.width = p.orig.width; cv.height = p.orig.height; cv.getContext('2d').drawImage(p.orig, 0, 0);
      svg.setAttribute('viewBox', `0 0 ${cv.width} ${cv.height}`);
      const R = Math.max(cv.width, cv.height) / 28;
      const draw = () => {
        const q = p.quad;
        svg.innerHTML = `<polygon points="${q.map((c) => c.join(',')).join(' ')}" fill="rgba(20,184,166,.18)" stroke="#14b8a6" stroke-width="${R / 4}"/>` +
          q.map((c, i) => `<circle data-c="${i}" cx="${c[0]}" cy="${c[1]}" r="${R}" fill="rgba(255,255,255,.85)" stroke="#0f766e" stroke-width="${R / 4}"/>`).join('');
      };
      draw();
      let drag = -1;
      const pt = (e) => { const r = svg.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * cv.width, (e.clientY - r.top) / r.height * cv.height]; };
      svg.addEventListener('pointerdown', (e) => { const [x, y] = pt(e); let bi = -1, bd = R * 3; p.quad.forEach((c, i) => { const d = Math.hypot(c[0] - x, c[1] - y); if (d < bd) { bd = d; bi = i; } }); if (bi >= 0) { drag = bi; svg.setPointerCapture(e.pointerId); e.preventDefault(); } });
      svg.addEventListener('pointermove', (e) => { if (drag < 0) return; const [x, y] = pt(e); p.quad[drag] = [Math.max(0, Math.min(cv.width, x)), Math.max(0, Math.min(cv.height, y))]; draw(); });
      svg.addEventListener('pointerup', () => (drag = -1));
      el.querySelectorAll('[data-m]').forEach((b) => (b.onclick = () => { p.mode = mode = b.dataset.m; el.querySelectorAll('[data-m]').forEach((x) => x.classList.toggle('on', x === b)); }));
      el.querySelector('[data-a=rot]').onclick = () => { p.orig = rotate(p.orig); p.quad = detectCorners(p.orig); edit(idx); };
      el.querySelector('[data-a=full]').onclick = () => { p.quad = [[0, 0], [cv.width, 0], [cv.width, cv.height], [0, cv.height]]; draw(); };
      el.querySelector('[data-a=back]').onclick = () => { if (!p.out) pages.splice(idx, 1); list(); };
      el.querySelector('[data-a=del]').onclick = () => { pages.splice(idx, 1); list(); };
      el.querySelector('[data-a=retake]').onclick = () => { pages.splice(idx, 1); list(); pick(true); };
      el.querySelector('[data-a=ok]').onclick = (e) => {
        e.target.textContent = 'Processing…';
        setTimeout(() => { p.out = filter(warp(p.orig, p.quad), p.mode); list(); }, 30);
      };
    };
    list();
    pick(true); // open the camera straight away
  });
}
