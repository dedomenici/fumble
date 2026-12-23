// Image validation + metadata stripping (no native deps).
// Checks the real type from magic bytes and removes EXIF/XMP/IPTC/comments (including GPS location).
function sniffType(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

function stripJpeg(buf) {
  const out = [buf.subarray(0, 2)];
  let i = 2;
  let sawSos = false;
  while (i < buf.length) {
    if (buf[i] !== 0xff) throw new Error('corrupt JPEG');
    while (buf[i + 1] === 0xff) i++;
    const marker = buf[i + 1];
    if (marker === 0xda) { sawSos = true; out.push(buf.subarray(i)); break; }
    if (marker === 0xd9) throw new Error('JPEG has no image data');
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { out.push(buf.subarray(i, i + 2)); i += 2; continue; }
    const len = buf.readUInt16BE(i + 2);
    const seg = buf.subarray(i, i + 2 + len);
    if (!(marker === 0xe1 || marker === 0xed || marker === 0xfe)) out.push(seg);
    i += 2 + len;
  }
  const outBuf = Buffer.concat(out);
  // A real JPEG has scan data and ends with EOI (some cameras pad after it, so just require it to be present).
  if (!sawSos || outBuf.length < 20 || outBuf.lastIndexOf(Buffer.from([0xff, 0xd9])) < 0) throw new Error('truncated JPEG');
  return outBuf;
}

function stripPng(buf) {
  const out = [buf.subarray(0, 8)];
  let i = 8;
  while (i + 8 <= buf.length) {
    const len = buf.readUInt32BE(i);
    const type = buf.toString('ascii', i + 4, i + 8);
    const end = i + 12 + len;
    if (!['eXIf', 'tEXt', 'iTXt', 'zTXt', 'tIME'].includes(type)) out.push(buf.subarray(i, end));
    i = end;
    if (type === 'IEND') break;
  }
  return Buffer.concat(out);
}

function stripWebp(buf) {
  const chunks = [];
  let i = 12;
  while (i + 8 <= buf.length) {
    const fourcc = buf.toString('ascii', i, i + 4);
    const size = buf.readUInt32LE(i + 4);
    const end = i + 8 + size + (size & 1);
    let chunk = Buffer.from(buf.subarray(i, Math.min(end, buf.length)));
    if (fourcc === 'VP8X') chunk[8] &= ~(0x08 | 0x04);
    if (fourcc !== 'EXIF' && fourcc !== 'XMP ') chunks.push(chunk);
    i = end;
  }
  if (!chunks.some(c => ['VP8 ', 'VP8L', 'VP8X', 'ANMF'].includes(c.toString('ascii', 0, 4)))) throw new Error('bad WebP');
  const body = Buffer.concat(chunks);
  const head = Buffer.alloc(12);
  head.write('RIFF', 0, 'ascii'); head.writeUInt32LE(body.length + 4, 4); head.write('WEBP', 8, 'ascii');
  return Buffer.concat([head, body]);
}

function cleanImage(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 16) { const e = new Error('Please upload a JPEG, PNG or WebP image.'); e.status = 415; throw e; }
  const mime = sniffType(buf);
  if (!mime) { const e = new Error('Please upload a JPEG, PNG or WebP image.'); e.status = 415; throw e; }
  // Reject header-only or truncated files that no decoder could display.
  const ascii = buf.toString('latin1');
  const complete = mime === 'image/png' ? (ascii.includes('IDAT') && ascii.includes('IEND'))
    : mime === 'image/jpeg' ? true // checked in stripJpeg (needs scan data + EOI)
    : ['VP8 ', 'VP8L', 'VP8X'].some(k => ascii.includes(k, 12));
  if (!complete) { const e = new Error('That image looks damaged. Try another one.'); e.status = 415; throw e; }
  try {
    const data = mime === 'image/jpeg' ? stripJpeg(buf) : mime === 'image/png' ? stripPng(buf) : stripWebp(buf);
    return { mime, data };
  } catch { const e = new Error('That image looks damaged. Try another one.'); e.status = 415; throw e; }
}

module.exports = { sniffType, cleanImage };
