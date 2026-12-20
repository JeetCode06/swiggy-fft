// Reading the bill on the phone, when the server has no vision model: the same offline OCR (Tesseract) the
// server would run, but on the phone's CPU, which is many times faster than a free server's. The reader is
// served by our own server (no third-party CDN) and cached by the browser after the first time (~15 MB).
// Every reading is checked against the bill's own arithmetic; the first that adds up wins.
import { parseBillText } from '/src/shared/billparse.js';
import { checksOut, quality, nameScore, billText } from '/src/shared/billread.js';

let workerP = null;
async function worker(onProgress) {
  workerP ||= (async () => {
    const T = (await import('/vendor/tesseract/tesseract.esm.min.js')).default;
    const createWorker = T.createWorker;
    const w = await createWorker('eng', 1, {
      workerPath: '/vendor/tesseract/worker.min.js',
      corePath: '/vendor/tesseract/core',
      langPath: '/vendor/tesseract/lang',
      gzip: true,
      logger: (m) => { if (m.status && typeof m.progress === 'number') onProgress?.(m.status, m.progress); },
    });
    await w.setParameters({ preserve_interword_spaces: '1' });
    return w;
  })();
  try { return await workerP; } catch (e) { workerP = null; throw e; }
}

/**
 * Read the cleaned copies of a bill photo. Returns the best reading's text and how sure we are, or throws if the
 * phone can't run the reader (the caller then sends the photo to the server instead).
 * @param {string[]} images data URLs: the shadow-proof copy, then the classic copy
 */
export async function readOnPhone(images, onProgress) {
  const w = await worker(onProgress);
  const readings = [];
  for (const psm of ['6', '3']) {
    for (const img of images.filter(Boolean)) {
      await w.setParameters({ tessedit_pageseg_mode: psm });
      const { data } = await w.recognize(img, {}, { blocks: true, text: true });
      const text = psm === '3' ? billText(data) : data.text || '';
      const r = { ...parseBillText(text), text, confidence: data.confidence ?? null };
      readings.push(r);
      if (checksOut(r) && nameScore(r) >= 0.85) return r;
    }
    const ok = readings.filter(checksOut);
    if (ok.length) return ok.sort((a, b) => nameScore(b) - nameScore(a))[0];
  }
  return readings.sort((a, b) => quality(b) - quality(a))[0];
}
