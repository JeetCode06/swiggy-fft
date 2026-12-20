// Bill photo clean-up, done on the phone before upload (the phone is far faster than the free server):
// find the paper, straighten it, enlarge small print, and make it black-and-white patch by patch.
const loadImage = (file) => new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error("That file isn't a photo")); i.src = URL.createObjectURL(file); });

/** Where the bill is: the biggest patch of grey-white paper, ignoring a coloured table or a dark bill folder. */
function findPaper(img) {
  const s = Math.min(1, 640 / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * s)), h = Math.max(1, Math.round(img.height * s));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, w, h);
  const px = g.getImageData(0, 0, w, h).data;
  const mask = new Uint8Array(w * h);
  for (let i = 0, k = 0; i < w * h; i++, k += 4) {
    const r = px[k], gg = px[k + 1], b = px[k + 2], mx = Math.max(r, gg, b), mn = Math.min(r, gg, b);
    const lum = 0.299 * r + 0.587 * gg + 0.114 * b;
    mask[i] = lum > 85 && (mx - mn) / (mx || 1) < 0.55 ? 1 : 0; // paper, even in a warm shadow; not wood (~0.75), not a black folder (<70)
  }
  // largest connected patch (4-neighbour flood fill)
  const seen = new Uint8Array(w * h), stack = new Int32Array(w * h);
  let best = null;
  for (let i0 = 0; i0 < w * h; i0++) {
    if (!mask[i0] || seen[i0]) continue;
    let top = 0, n = 0, x0 = w, y0 = h, x1 = 0, y1 = 0;
    stack[top++] = i0; seen[i0] = 1;
    while (top) {
      const i = stack[--top], x = i % w, y = (i / w) | 0; n++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const j of [i - 1, i + 1, i - w, i + w]) if (j >= 0 && j < w * h && !seen[j] && mask[j] && Math.abs((j % w) - x) <= 1) { seen[j] = 1; stack[top++] = j; }
    }
    if (!best || n > best.n) best = { n, x0, y0, x1, y1 };
  }
  if (!best || best.n < w * h * 0.06 || best.n > w * h * 0.9) return { x: 0, y: 0, w: img.width, h: img.height, cropped: false };
  // Generous margins, more at the top and bottom: a deep shadow can hide the end of the bill (the total) from this test.
  const mx = Math.round((best.x1 - best.x0) * 0.04) + 6, my = Math.round((best.y1 - best.y0) * 0.12) + 6;
  const x = Math.max(0, best.x0 - mx), y = Math.max(0, best.y0 - my);
  return { x: x / s, y: y / s, w: (Math.min(w, best.x1 + mx) - x) / s, h: (Math.min(h, best.y1 + my) - y) / s, cropped: true };
}

/** Bradley threshold on a grey array: true where ink. */
function inkMask(grey, W, H, half, T = 0.16) {
  const I = new Float64Array((W + 1) * (H + 1));
  for (let y = 1; y <= H; y++) { let row = 0; for (let x = 1; x <= W; x++) { row += grey[(y - 1) * W + (x - 1)]; I[y * (W + 1) + x] = I[(y - 1) * (W + 1) + x] + row; } }
  const ink = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const ya = Math.max(0, y - half), yb = Math.min(H, y + half + 1);
    for (let x = 0; x < W; x++) {
      const xa = Math.max(0, x - half), xb = Math.min(W, x + half + 1);
      const mean = (I[yb * (W + 1) + xb] - I[ya * (W + 1) + xb] - I[yb * (W + 1) + xa] + I[ya * (W + 1) + xa]) / ((xb - xa) * (yb - ya));
      ink[y * W + x] = grey[y * W + x] < mean * (1 - T) ? 1 : 0;
    }
  }
  return ink;
}
const greyOf = (px, n) => { const g = new Float32Array(n); for (let i = 0, k = 0; i < n; i++, k += 4) g[i] = 0.299 * px[k] + 0.587 * px[k + 1] + 0.114 * px[k + 2]; return g; };

/** How many degrees the printed lines lean: the angle at which ink falls into the sharpest rows. */
function findSkew(img, r) {
  const s = Math.min(1, 480 / r.w);
  const w = Math.max(1, Math.round(r.w * s)), h = Math.max(1, Math.round(r.h * s));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, w, h);
  const ink = inkMask(greyOf(g.getImageData(0, 0, w, h).data, w * h), w, h, Math.max(6, Math.round(Math.min(w, h) / 24)));
  // only the middle 80% across, so the bill's edges and the folder don't vote
  const pts = []; for (let y = 0; y < h; y++) for (let x = Math.round(w * 0.1); x < w * 0.9; x++) if (ink[y * w + x]) pts.push(x - w / 2, y - h / 2);
  if (pts.length < 200) return 0;
  const score = (deg) => {
    const a = (deg * Math.PI) / 180, sn = Math.sin(a), cs = Math.cos(a), off = h, bins = new Float64Array(h * 3);
    for (let i = 0; i < pts.length; i += 2) { const b = Math.round(pts[i + 1] * cs - pts[i] * sn) + off; if (b >= 0 && b < bins.length) bins[b]++; }
    let q = 0; for (const v of bins) q += v * v; return q;
  };
  let best = 0, bs = score(0);
  for (let d = -12; d <= 12; d += 0.75) { const v = score(d); if (v > bs) { bs = v; best = d; } }
  for (let d = best - 0.6; d <= best + 0.6; d += 0.15) { const v = score(d); if (v > bs) { bs = v; best = d; } }
  return Math.abs(best) < 1 ? 0 : best; // leave nearly straight photos alone: resampling costs more than it gains
}

// ---- shadow-proof clean-up -------------------------------------------------------------------------------
// The paper behind the text is found by "closing" the grey image (a max filter then a min filter wider than the
// strokes): text disappears, the paper's own brightness stays, shadow edges included. Dividing by it leaves text
// on an even white page however the light falls, so a hand's shadow across half the bill reads like the rest.

/** Max (or min) over a k-wide window along rows then columns, in O(1) per pixel (van Herk / Gil-Werman). */
function rankFilter(a, W, H, k, isMax) {
  const r = k >> 1, f = isMax ? Math.max : Math.min, pad = isMax ? -Infinity : Infinity;
  const pass = (src, len, lines, idx) => {
    const L = len + 2 * r, p = new Float32Array(L), g = new Float32Array(L), h = new Float32Array(L), dst = new Float32Array(src.length);
    for (let line = 0; line < lines; line++) {
      for (let j = 0; j < L; j++) { const i = j - r; p[j] = i < 0 || i >= len ? pad : src[idx(line, i)]; }
      for (let j = 0; j < L; j++) g[j] = j % k === 0 ? p[j] : f(g[j - 1], p[j]);
      for (let j = L - 1; j >= 0; j--) h[j] = j === L - 1 || (j + 1) % k === 0 ? p[j] : f(h[j + 1], p[j]);
      for (let i = 0; i < len; i++) dst[idx(line, i)] = f(h[i], g[Math.min(L - 1, i + k - 1)]);
    }
    return dst;
  };
  const rows = pass(a, W, H, (y, x) => y * W + x);
  return pass(rows, H, W, (x, y) => y * W + x);
}
const closing = (a, W, H, k) => rankFilter(rankFilter(a, W, H, k, true), W, H, k, false);
/** Mean over a (2r+1)-square window. */
function boxBlur(a, W, H, r) {
  const I = new Float64Array((W + 1) * (H + 1));
  for (let y = 1; y <= H; y++) { let row = 0; for (let x = 1; x <= W; x++) { row += a[(y - 1) * W + (x - 1)]; I[y * (W + 1) + x] = I[(y - 1) * (W + 1) + x] + row; } }
  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const ya = Math.max(0, y - r), yb = Math.min(H, y + r + 1);
    for (let x = 0; x < W; x++) {
      const xa = Math.max(0, x - r), xb = Math.min(W, x + r + 1);
      out[y * W + x] = (I[yb * (W + 1) + xb] - I[ya * (W + 1) + xb] - I[yb * (W + 1) + xa] + I[ya * (W + 1) + xa]) / ((xb - xa) * (yb - ya));
    }
  }
  return out;
}

/**
 * Where the bill is, as an outline: plain paper is mostly white once the light is evened out, while a table cloth,
 * a placemat or a wooden table is texture. Works in shadow, where colour alone can't tell paper from a dark cloth.
 * Returns the bounding box (in photo pixels) and a polygon mask on a small canvas, or null.
 */
function findPaperByTexture(img) {
  const s = Math.min(1, 640 / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * s)), h = Math.max(1, Math.round(img.height * s));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, w, h);
  const px = g.getImageData(0, 0, w, h).data, grey = greyOf(px, w * h);
  // White balance first (warm bulbs, a yellow cast): scale each colour so the brightest things come out grey.
  const top = [0, 1, 2].map((ch) => { const v = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) v[i] = px[i * 4 + ch]; v.sort(); return Math.max(1, v[Math.floor(w * h * 0.97)]); });
  const wb = top.map((t) => Math.max(...top) / t);
  const sat = new Float32Array(w * h);
  for (let i = 0, k = 0; i < w * h; i++, k += 4) { const r = px[k] * wb[0], gg = px[k + 1] * wb[1], b = px[k + 2] * wb[2], mx = Math.max(r, gg, b), mn = Math.min(r, gg, b); sat[i] = (mx - mn) / (mx || 1); }
  const satM = boxBlur(sat, w, h, 2);
  const bg = closing(grey, w, h, 7);
  const bright = Float32Array.from(bg).sort()[Math.floor(w * h * 0.95)]; // the lit paper, roughly
  const white = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) white[i] = grey[i] > 0.8 * Math.max(bg[i], 1) ? 1 : 0;
  const frac = boxBlur(white, w, h, 7);
  let m = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) m[i] = frac[i] > 0.72 && bg[i] > Math.max(12, 0.12 * bright) && satM[i] < 0.55 ? 1 : 0; // paper in deep shadow still counts; a black cloth doesn't
  m = closing(m, w, h, 9);
  // largest connected patch
  const seen = new Uint8Array(w * h), stack = new Int32Array(w * h), comp = new Int32Array(w * h);
  let best = null, id = 0;
  for (let i0 = 0; i0 < w * h; i0++) {
    if (!m[i0] || seen[i0]) continue;
    id++; let top = 0, n = 0, x0 = w, y0 = h, x1 = 0, y1 = 0;
    stack[top++] = i0; seen[i0] = 1;
    while (top) {
      const i = stack[--top], x = i % w, y = (i / w) | 0; n++; comp[i] = id;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x > 0 && m[i - 1] && !seen[i - 1]) { seen[i - 1] = 1; stack[top++] = i - 1; }
      if (x < w - 1 && m[i + 1] && !seen[i + 1]) { seen[i + 1] = 1; stack[top++] = i + 1; }
      if (y > 0 && m[i - w] && !seen[i - w]) { seen[i - w] = 1; stack[top++] = i - w; }
      if (y < h - 1 && m[i + w] && !seen[i + w]) { seen[i + w] = 1; stack[top++] = i + w; }
    }
    if (!best || n > best.n) best = { n, id, x0, y0, x1, y1 };
  }
  if (!best || best.n < w * h * 0.05 || best.n > w * h * 0.9) return null;
  // Its convex outline (a shadow edge can bite into the patch; the paper itself has no bites).
  const left = [], right = [];
  for (let y = best.y0; y <= best.y1; y++) {
    let a = -1, b = -1;
    for (let x = best.x0; x <= best.x1; x++) if (comp[y * w + x] === best.id) { if (a < 0) a = x; b = x; }
    if (a >= 0) { left.push([a, y]); right.push([b + 1, y]); }
  }
  const pts = [...left, ...right].sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], hi = [];
  for (const p of pts) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (const p of pts.slice().reverse()) { while (hi.length >= 2 && cross(hi[hi.length - 2], hi[hi.length - 1], p) <= 0) hi.pop(); hi.push(p); }
  const hull = lo.slice(0, -1).concat(hi.slice(0, -1));
  const mc = document.createElement('canvas'); mc.width = w; mc.height = h;
  const mg = mc.getContext('2d');
  mg.fillStyle = '#000'; mg.fillRect(0, 0, w, h);
  mg.fillStyle = '#fff'; mg.beginPath(); hull.forEach(([x, y], i) => (i ? mg.lineTo(x, y) : mg.moveTo(x, y))); mg.closePath(); mg.fill();
  // pull the outline in a little, so the paper's own edge doesn't print as a dotted border
  mg.globalCompositeOperation = 'destination-in'; mg.filter = 'blur(2px)'; mg.drawImage(mc, 0, 0); mg.filter = 'none';
  const mx = Math.round((best.x1 - best.x0) * 0.04) + 6, my = Math.round((best.y1 - best.y0) * 0.06) + 6;
  const x = Math.max(0, best.x0 - mx), y = Math.max(0, best.y0 - my);
  return { x: x / s, y: y / s, w: (Math.min(w, best.x1 + mx) - x) / s, h: (Math.min(h, best.y1 + my) - y) / s, cropped: true, mask: mc, maskScale: s };
}

/**
 * Crop to the bill, straighten it, enlarge small print, even out the light (shadows, a dim corner, faded thermal
 * paper) and make it black-and-white, so the server's reader sees clean text on white.
 */
export async function preparePhoto(file) {
  const img = await loadImage(file);
  const r = findPaperByTexture(img) || findPaper(img);
  const alt = classicCopy(img); // a second, differently made copy: the server reads it if the first doesn't add up
  // Aim for the bill to be ~1400px wide (comfortable for OCR), within ~5 megapixels.
  let scale = Math.min(3, 1400 / r.w);
  if (r.w * scale * r.h * scale > 5e6) scale = Math.sqrt(5e6 / (r.w * r.h));
  const W = Math.max(1, Math.round(r.w * scale)), H = Math.max(1, Math.round(r.h * scale));
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  const skew = findSkew(img, r);
  const place = (ctx, src, sx, sy, sw, sh) => {
    ctx.translate(W / 2, H / 2); ctx.rotate((-skew * Math.PI) / 180); ctx.translate(-W / 2, -H / 2);
    ctx.drawImage(src, sx, sy, sw, sh, 0, 0, W, H);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  };
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
  place(g, img, r.x, r.y, r.w, r.h);
  const d = g.getImageData(0, 0, W, H), px = d.data;
  const grey = greyOf(px, W * H);
  const K = Math.max(15, Math.round(W / 60)) | 1;
  const bg = boxBlur(closing(grey, W, H, K), W, H, 2);
  // The paper outline, drawn the same way as the photo, so the table around the bill turns white.
  let inside = null;
  if (r.mask) {
    const mc = document.createElement('canvas'); mc.width = W; mc.height = H;
    const mg = mc.getContext('2d', { willReadFrequently: true });
    mg.fillStyle = '#000'; mg.fillRect(0, 0, W, H);
    const k = r.maskScale;
    place(mg, r.mask, r.x * k, r.y * k, r.w * k, r.h * k);
    inside = mg.getImageData(0, 0, W, H).data;
  }
  // How dark ink is next to its own paper varies (faded thermal print, a flash): pick the cut from this photo (Otsu).
  const hist = new Float64Array(64);
  for (let i = 0, k = 0; i < W * H; i++, k += 4) if (bg[i] > 12 && (!inside || inside[k] > 127)) hist[Math.min(63, Math.floor((grey[i] / bg[i]) * 63))]++;
  let cut = 0.7;
  { let all = 0, sum = 0; for (let b = 0; b < 64; b++) { all += hist[b]; sum += b * hist[b]; }
    let w0 = 0, s0 = 0, best = -1; for (let b = 0; b < 63; b++) { w0 += hist[b]; s0 += b * hist[b]; const w1 = all - w0; if (!w0 || !w1) continue; const m0 = s0 / w0, m1 = (sum - s0) / w1, v = w0 * w1 * (m0 - m1) ** 2; if (v > best) { best = v; cut = (b + 1) / 63; } }
    cut = Math.min(0.78, Math.max(0.62, cut)); }
  const ink = new Float32Array(W * H);
  for (let i = 0, k = 0; i < W * H; i++, k += 4) ink[i] = grey[i] < cut * bg[i] && bg[i] > 12 && (!inside || inside[k] > 127) ? 1 : 0;
  // Print is sparse; a woven placemat or wood grain is dense ink everywhere. Clear the dense patches.
  const dense = boxBlur(ink, W, H, Math.max(24, Math.round(W / 28))); // wider than a line of bold print and its gaps
  for (let i = 0, k = 0; i < W * H; i++, k += 4) {
    const v = ink[i] && dense[i] < 0.55 ? 0 : 255; px[k] = px[k + 1] = px[k + 2] = v; px[k + 3] = 255;
  }
  g.putImageData(d, 0, 0);
  c.dataset.skew = String(skew);
  // The colour photo too, whole and moderately sized, for a vision model to read (if the server has one).
  const os = Math.min(1, 1600 / Math.max(img.width, img.height));
  const oc = document.createElement('canvas'); oc.width = Math.round(img.width * os); oc.height = Math.round(img.height * os);
  oc.getContext('2d').drawImage(img, 0, 0, oc.width, oc.height);
  return { image: c.toDataURL('image/png'), alt, original: oc.toDataURL('image/jpeg', 0.85) };
}

/** The earlier clean-up: crop by colour, straighten, Bradley threshold. Better than the new one on a few photos. */
function classicCopy(img) {
  const r = findPaper(img);
  let scale = Math.min(3, 1400 / r.w);
  if (r.w * scale * r.h * scale > 5e6) scale = Math.sqrt(5e6 / (r.w * r.h));
  const W = Math.max(1, Math.round(r.w * scale)), H = Math.max(1, Math.round(r.h * scale));
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  const skew = findSkew(img, r);
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
  g.translate(W / 2, H / 2); g.rotate((-skew * Math.PI) / 180); g.translate(-W / 2, -H / 2);
  g.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, W, H);
  g.setTransform(1, 0, 0, 1, 0, 0);
  const d = g.getImageData(0, 0, W, H), px = d.data;
  const ink = inkMask(greyOf(px, W * H), W, H, Math.max(8, Math.round(Math.min(W, H) / 24)));
  for (let i = 0, k = 0; i < W * H; i++, k += 4) { const v = ink[i] ? 0 : 255; px[k] = px[k + 1] = px[k + 2] = v; px[k + 3] = 255; }
  g.putImageData(d, 0, 0);
  return c.toDataURL('image/png');
}
