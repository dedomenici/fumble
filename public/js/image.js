// Client-side photo compression, used before every upload (live server and local preview).
// Resizes to max ~800px on the long edge and re-encodes as JPEG, stepping quality/size down
// until the file is small (target ~80–120 KB) so storage and bandwidth stay tiny.
// Re-encoding also drops EXIF metadata, including GPS location.
(function () {
  const MAX_DIM = 800;
  const TARGET_BYTES = 120 * 1024;
  const QUALITIES = [0.72, 0.64, 0.56, 0.48];

  async function loadBitmap(file) {
    if (window.createImageBitmap) {
      try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch {}
    }
    // Fallback for older browsers
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
      return img;
    } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
  }

  function draw(src, maxDim) {
    const w = src.width || src.naturalWidth, h = src.height || src.naturalHeight;
    const scale = Math.min(1, maxDim / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * scale));
    c.height = Math.max(1, Math.round(h * scale));
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff'; // flatten transparency (PNG/WebP) onto white
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, c.width, c.height);
    return c;
  }

  const toBlob = (c, q) => new Promise(r => c.toBlob(r, 'image/jpeg', q));

  async function compressPhoto(file) {
    let src;
    try { src = await loadBitmap(file); }
    catch { const e = new Error('That image could not be read. Try a JPEG, PNG or WebP photo.'); e.status = 415; throw e; }
    let best = null;
    for (const maxDim of [MAX_DIM, 640]) {
      const canvas = draw(src, maxDim);
      for (const q of QUALITIES) {
        const blob = await toBlob(canvas, q);
        if (!blob) continue;
        if (!best || blob.size < best.size) best = blob;
        if (blob.size <= TARGET_BYTES) break;
      }
      if (best && best.size <= TARGET_BYTES) break;
    }
    if (src.close) src.close();
    if (!best) throw new Error('That image could not be processed.');
    const base = (file.name || 'photo').replace(/\.[^.]+$/, '');
    return new File([best], base + '.jpg', { type: 'image/jpeg', lastModified: Date.now() });
  }

  // ---------- zoom & crop ----------
  // Loads a photo (File/Blob) for the crop editor. Returns { src, width, height, release }.
  async function loadForCrop(file) {
    let src;
    try { src = await loadBitmap(file); }
    catch { const e = new Error('That image could not be read. Try a JPEG, PNG or WebP photo.'); e.status = 415; throw e; }
    return { src, width: src.width || src.naturalWidth, height: src.height || src.naturalHeight, release() { if (src.close) src.close(); } };
  }

  // Cuts the source rectangle (sx, sy, sw, sh in source pixels) out of a loaded photo and
  // encodes it as a JPEG: <=800 px on the long edge, <=120 KB, flattened on white, EXIF stripped.
  async function cropToFile(loaded, rect, name) {
    const outH = Math.min(MAX_DIM, Math.max(1, Math.round(rect.sh)));
    const outW = Math.max(1, Math.round(outH * rect.sw / rect.sh));
    const scale = Math.min(1, MAX_DIM / Math.max(outW, outH));
    let best = null;
    for (const f of [scale, scale * 0.8]) {
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(outW * f));
      c.height = Math.max(1, Math.round(outH * f));
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(loaded.src, rect.sx, rect.sy, rect.sw, rect.sh, 0, 0, c.width, c.height);
      for (const q of QUALITIES) {
        const blob = await toBlob(c, q);
        if (!blob) continue;
        if (!best || blob.size < best.size) best = blob;
        if (blob.size <= TARGET_BYTES) break;
      }
      if (best && best.size <= TARGET_BYTES) break;
    }
    if (!best) throw new Error('That image could not be processed.');
    const base = (name || 'photo').replace(/\.[^.]+$/, '');
    return new File([best], base + '.jpg', { type: 'image/jpeg', lastModified: Date.now() });
  }

  window.FumbleImage = { compressPhoto, loadForCrop, cropToFile, MAX_DIM, TARGET_BYTES };
})();
