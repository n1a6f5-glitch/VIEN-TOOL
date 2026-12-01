// core/zip.js – minimal ZIP writer (STORE, optional DEFLATE) with nested path normalization + streaming Blob builder,
// and a reader that pulls only the bytes it needs from a Blob/File so large archives are never loaded whole.
const T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crcUpdate(c, b) { for (let i = 0; i < b.length; i++) c = T[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return c; }
export function crc32(b) { return (crcUpdate(0xFFFFFFFF, b) ^ 0xFFFFFFFF) >>> 0; }

export function normZipPath(p) {
  return String(p || '').replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+/g, '/');
}

const hasCompression = () => typeof CompressionStream !== 'undefined';
const pipeToBlob = (parts, stream) => new Response(new Blob(parts).stream().pipeThrough(stream)).blob();

// opts.blobParts: wrap every added file in a Blob right away so the caller's Uint8Array can be released
// (the browser may page Blob data out of the JS heap). toUint8Array() is then unavailable; use toBlob().
export function createZipWriter({ blobParts = false } = {}) {
  const enc = new TextEncoder(), parts = [], central = [];
  let off = 0, count = 0, pending = Promise.resolve(), inflight = 0;
  const d = new Date();
  const dt = ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1));
  const dd = (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate());

  function push(nameOrPath, method, crc, csize, usize, data) {
    const nm = enc.encode(normZipPath(nameOrPath));
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, method, true);
    lh.setUint16(10, dt, true); lh.setUint16(12, dd, true); lh.setUint32(14, crc, true); lh.setUint32(18, csize, true); lh.setUint32(22, usize, true); lh.setUint16(26, nm.length, true); lh.setUint16(28, 0, true);
    const head = new Uint8Array(lh.buffer);
    if (blobParts || data instanceof Blob) parts.push(new Blob([head, nm, data]));
    else parts.push(head, nm, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 0x0314, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, method, true);
    ch.setUint16(12, dt, true); ch.setUint16(14, dd, true); ch.setUint32(16, crc, true); ch.setUint32(20, csize, true); ch.setUint32(24, usize, true); ch.setUint16(28, nm.length, true); ch.setUint32(42, off, true);
    central.push(new Uint8Array(ch.buffer), nm);
    off += 30 + nm.length + csize;
    count++;
  }

  // Deflated adds are async; chain them so offsets follow call order even if the caller forgets to await.
  function addDeflated(nameOrPath, chunks) {
    const run = async () => {
      let crc = 0xFFFFFFFF, usize = 0;
      for (const c of chunks) { crc = crcUpdate(crc, c); usize += c.length; }
      const data = await pipeToBlob(chunks, new CompressionStream('deflate-raw'));
      push(nameOrPath, 8, (crc ^ 0xFFFFFFFF) >>> 0, data.size, usize, data);
    };
    inflight++;
    pending = pending.then(run).finally(() => { inflight--; });
    return pending;
  }

  return {
    // Without opts.deflate this stays synchronous (STORE). With deflate (and CompressionStream available) it
    // returns a Promise that must be awaited before chunks()/toBlob().
    add(nameOrPath, rawBytes, opts = {}) {
      const bytes = rawBytes instanceof Uint8Array ? rawBytes : new Uint8Array(rawBytes || 0);
      if (opts.deflate && hasCompression()) return addDeflated(nameOrPath, [bytes]);
      if (inflight) throw new Error('zip: await the pending deflate add first');
      const crc = crc32(bytes);
      push(nameOrPath, 0, crc, bytes.length, bytes.length, bytes);
    },
    // A file built from many chunks (e.g. NDJSON) without concatenating them into one buffer.
    addParts(nameOrPath, chunks, opts = {}) {
      if (opts.deflate && hasCompression()) return addDeflated(nameOrPath, chunks);
      if (inflight) throw new Error('zip: await the pending deflate add first');
      let crc = 0xFFFFFFFF, size = 0;
      for (const c of chunks) { crc = crcUpdate(crc, c); size += c.length; }
      push(nameOrPath, 0, (crc ^ 0xFFFFFFFF) >>> 0, size, size, new Blob(chunks));
    },
    chunks() {
      const cdSize = central.reduce((a, p) => a + p.length, 0), end = new DataView(new ArrayBuffer(22));
      end.setUint32(0, 0x06054b50, true); end.setUint16(8, count, true); end.setUint16(10, count, true); end.setUint32(12, cdSize, true); end.setUint32(16, off, true);
      return [...parts, ...central, new Uint8Array(end.buffer)];
    },
    toBlob() {
      return new Blob(this.chunks(), { type: 'application/zip' });
    },
    toUint8Array() {
      const all = this.chunks();
      if (all.some(p => p instanceof Blob)) throw new Error('zip: writer holds Blob parts; use toBlob()');
      const out = new Uint8Array(all.reduce((a, p) => a + p.length, 0));
      let o = 0;
      for (const p of all) { out.set(p, o); o += p.length; }
      return out;
    }
  };
}

// files: [{name, path?, bytes:Uint8Array}] -> Uint8Array
export function zip(files) {
  const w = createZipWriter();
  for (const f of files) w.add(f.path || f.name, f.bytes);
  return w.toUint8Array();
}

// files: [{name, path?, bytes:Uint8Array}] -> Blob (avoids contiguous buffer copy for huge folder exports)
export function zipBlob(files) {
  const w = createZipWriter();
  for (const f of files) w.add(f.path || f.name, f.bytes);
  return w.toBlob();
}

// Names that could escape an extraction directory are rejected up front, even though VIEN never writes
// archive members to disk itself: a backup is untrusted input and may be extracted by other tools later.
function unsafeName(n) {
  return n.startsWith('/') || n.startsWith('\\') || /^[a-zA-Z]:/.test(n) || n.split(/[\\/]/).includes('..');
}

// source: Uint8Array | ArrayBuffer | Blob/File. Only the central directory is read eagerly.
export async function readZip(source) {
  const isBlob = typeof Blob !== 'undefined' && source instanceof Blob;
  const u8 = isBlob ? null : (source instanceof Uint8Array ? source : new Uint8Array(source));
  const total = isBlob ? source.size : u8.length;
  const range = async (o, len) => {
    if (o < 0 || len < 0 || o + len > total) throw new Error('ZIP rusak: data di luar batas berkas');
    return isBlob ? new Uint8Array(await source.slice(o, o + len).arrayBuffer()) : u8.subarray(o, o + len);
  };
  if (total < 22) throw new Error('ZIP rusak: terlalu kecil');
  const tailLen = Math.min(total, 22 + 0xFFFF);
  const tailOff = total - tailLen;
  const tail = await range(tailOff, tailLen);
  const tv = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  let eo = -1;
  for (let i = tailLen - 22; i >= 0; i--) if (tv.getUint32(i, true) === 0x06054b50) { eo = i; break; }
  if (eo < 0) throw new Error('ZIP rusak: end of central directory tidak ditemukan');
  if (eo >= 20 && tv.getUint32(eo - 20, true) === 0x07064b50) throw new Error('ZIP64 tidak didukung');
  if (tv.getUint16(eo + 4, true) !== 0 || tv.getUint16(eo + 6, true) !== 0) throw new Error('ZIP multi-disk tidak didukung');
  const count = tv.getUint16(eo + 10, true), cdSize = tv.getUint32(eo + 12, true), cdOff = tv.getUint32(eo + 16, true);
  if (count === 0xFFFF || cdSize === 0xFFFFFFFF || cdOff === 0xFFFFFFFF) throw new Error('ZIP64 tidak didukung');

  const cd = await range(cdOff, cdSize);
  const cv = new DataView(cd.buffer, cd.byteOffset, cd.byteLength);
  const utf8 = new TextDecoder('utf-8'), latin1 = new TextDecoder('latin1');
  const map = new Map();
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > cd.length || cv.getUint32(p, true) !== 0x02014b50) throw new Error('ZIP rusak: central directory tidak valid');
    const flags = cv.getUint16(p + 8, true), method = cv.getUint16(p + 10, true);
    const crc = cv.getUint32(p + 16, true), csize = cv.getUint32(p + 20, true), usize = cv.getUint32(p + 24, true);
    const nlen = cv.getUint16(p + 28, true), xlen = cv.getUint16(p + 30, true), clen = cv.getUint16(p + 32, true);
    const lho = cv.getUint32(p + 42, true);
    if (p + 46 + nlen > cd.length) throw new Error('ZIP rusak: central directory tidak valid');
    const rawName = cd.subarray(p + 46, p + 46 + nlen);
    const name = (flags & 0x0800 ? utf8 : latin1).decode(rawName);
    p += 46 + nlen + xlen + clen;
    if (csize === 0xFFFFFFFF || usize === 0xFFFFFFFF || lho === 0xFFFFFFFF) throw new Error('ZIP64 tidak didukung');
    if (flags & 0x0001) throw new Error('ZIP terenkripsi tidak didukung');
    if (unsafeName(name)) throw new Error(`Nama berkas ZIP tidak aman: ${name}`);
    if (name.endsWith('/')) continue;
    if (map.has(name)) throw new Error(`ZIP rusak: nama ganda ${name}`);
    map.set(name, { method, crc, csize, usize, lho });
  }

  const info = name => { const e = map.get(name); if (!e) throw new Error(`Berkas tidak ada di ZIP: ${name}`); return e; };
  async function read(name) {
    const e = info(name);
    const lh = await range(e.lho, 30);
    const lv = new DataView(lh.buffer, lh.byteOffset, 30);
    if (lv.getUint32(0, true) !== 0x04034b50) throw new Error(`ZIP rusak: local header ${name}`);
    const data = await range(e.lho + 30 + lv.getUint16(26, true) + lv.getUint16(28, true), e.csize);
    let out;
    if (e.method === 0) out = isBlob ? data : data.slice();
    else if (e.method === 8) {
      if (typeof DecompressionStream === 'undefined') throw new Error('Browser tidak mendukung DecompressionStream');
      try { out = new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()); }
      catch { throw new Error(`ZIP rusak: DEFLATE tidak valid pada ${name}`); }
    } else throw new Error(`Metode kompresi ZIP ${e.method} tidak didukung (${name})`);
    if (out.length !== e.usize) throw new Error(`ZIP rusak: ukuran ${name} tidak cocok`);
    if (crc32(out) !== e.crc) throw new Error(`ZIP rusak: CRC ${name} tidak cocok`);
    return out;
  }
  return {
    names: [...map.keys()],
    has: name => map.has(name),
    size: name => info(name).usize,
    read,
    readText: async name => utf8.decode(await read(name))
  };
}
