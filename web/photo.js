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

/**
 * Crop to the bill, straighten it, enlarge small print, then turn it black-and-white patch by patch (Bradley threshold),
 * so a shadow across half the bill or faded thermal paper still reads as clean text.
 */
export async function preparePhoto(file) {
  const img = await loadImage(file);
  const r = findPaper(img);
  // Aim for the bill to be ~1400px wide (comfortable for OCR), within ~5 megapixels.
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
  c.dataset.skew = String(skew);
  // The colour photo too, whole and moderately sized, for a vision model to read (if the server has one).
  const os = Math.min(1, 1600 / Math.max(img.width, img.height));
  const oc = document.createElement('canvas'); oc.width = Math.round(img.width * os); oc.height = Math.round(img.height * os);
  oc.getContext('2d').drawImage(img, 0, 0, oc.width, oc.height);
  return { image: c.toDataURL('image/png'), original: oc.toDataURL('image/jpeg', 0.85) };
}
