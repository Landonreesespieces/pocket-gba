// Applies IPS, UPS and BPS patches, and finds them inside zip files.
// No page or emulator code here, so it can be tested alone.
const MAX = 33554432;
const T = new Uint32Array(256).map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
export const crc32 = b => { let c = ~0; for (let i = 0; i < b.length; i++) c = T[(c ^ b[i]) & 255] ^ (c >>> 8); return ~c >>> 0; };
const u32 = (b, i) => (b[i] | b[i + 1] << 8 | b[i + 2] << 16 | b[i + 3] << 24) >>> 0, u16 = (b, i) => b[i] | b[i + 1] << 8;
const tag = (b, s) => [...s].every((c, i) => b[i] === c.charCodeAt(0));
const damaged = () => Error('That mod file looks damaged. Try downloading it again');
const wrongBase = () => Error('This mod was made for a different copy of the game. It needs the exact version its author used, usually a clean US copy');

function reader(p, pos, end) {
  return { get pos() { return pos; }, get more() { return pos < end; },
    byte() { if (pos >= end) throw damaged(); return p[pos++]; },
    num() { let v = 0, s = 1; for (let i = 0; i < 8; i++) { const x = this.byte(); v += (x & 127) * s; if (x & 128) return v; s *= 128; v += s; } throw damaged(); } };
}
function checked(rom, p, r, apply) {
  const srcLen = r.num(), dstLen = r.num(), f = p.length - 12;
  if (crc32(p.subarray(0, p.length - 4)) !== u32(p, f + 8)) throw damaged();
  if (rom.length !== srcLen || crc32(rom) !== u32(p, f)) throw wrongBase();
  if (dstLen > MAX) throw Error('That mod is too big for a Game Boy Advance game');
  const out = apply(dstLen); if (crc32(out) !== u32(p, f + 4)) throw damaged();
  return { rom: out, checked: true };
}
function ups(rom, p) {
  const r = reader(p, 4, p.length - 12);
  return checked(rom, p, r, len => {
    const out = new Uint8Array(len); out.set(rom.subarray(0, len));
    let at = 0;
    while (r.more) { at += r.num(); for (let x; (x = r.byte()); at++) if (at < len) out[at] ^= x; at++; }
    return out;
  });
}
function bps(rom, p) {
  const r = reader(p, 4, p.length - 12);
  return checked(rom, p, r, len => {
    for (let n = r.num(); n > 0; n--) r.byte();
    const out = new Uint8Array(len); let o = 0, s = 0, t = 0;
    const jump = () => { const d = r.num(); return (d & 1 ? -1 : 1) * Math.floor(d / 2); };
    while (r.more) {
      const d = r.num(), n = Math.floor(d / 4) + 1; if (o + n > len) throw damaged();
      switch (d & 3) {
        case 0: if (o + n > rom.length) throw damaged(); out.set(rom.subarray(o, o + n), o); o += n; break;
        case 1: for (let i = 0; i < n; i++) out[o++] = r.byte(); break;
        case 2: s += jump(); if (s < 0 || s + n > rom.length) throw damaged(); out.set(rom.subarray(s, s + n), o); s += n; o += n; break;
        case 3: t += jump(); if (t < 0 || t >= o) throw damaged(); for (let i = 0; i < n; i++) out[o++] = out[t++];
      }
    }
    if (o !== len) throw damaged(); return out;
  });
}
function ips(rom, p) {
  const recs = []; let i = 5, len = rom.length, cut = null;
  for (;;) {
    if (i + 3 > p.length) throw damaged();
    const at = p[i] << 16 | p[i + 1] << 8 | p[i + 2], left = p.length - i - 3;
    if (at === 0x454f46 && (left === 0 || left === 3)) { if (left) cut = p[i + 3] << 16 | p[i + 4] << 8 | p[i + 5]; break; }
    if (left < 2) throw damaged();
    let n = p[i + 3] << 8 | p[i + 4], data, fill; i += 5;
    if (n) { if (i + n > p.length) throw damaged(); data = p.subarray(i, i + n); i += n; }
    else { if (i + 3 > p.length) throw damaged(); n = p[i] << 8 | p[i + 1]; fill = p[i + 2]; i += 3; }
    recs.push([at, n, data, fill]); len = Math.max(len, at + n);
  }
  if (!recs.length) throw damaged();
  const out = new Uint8Array(len); out.set(rom);
  for (const [at, n, data, fill] of recs) data ? out.set(data, at) : out.fill(fill, at, at + n);
  return { rom: cut === null ? out : out.slice(0, cut), checked: false };
}
export function applyPatch(rom, p) {
  let res;
  if (tag(p, 'PATCH')) res = ips(rom, p);
  else if (p.length > 18 && tag(p, 'UPS1')) res = ups(rom, p);
  else if (p.length > 18 && tag(p, 'BPS1')) res = bps(rom, p);
  else throw Error('Choose a mod file ending in .ups, .bps or .ips, or a zip with one inside');
  if (res.rom.length < 0xc0 || res.rom.length > MAX || res.rom[0xb2] !== 0x96) throw Error("The result wouldn't be a working game, so nothing was added");
  return res;
}

// Returns [{ name, read() }] for each patch in a zip, or the file itself.
export function findPatches(name, b) {
  if (!tag(b, 'PK')) return [{ name, read: async () => b }];
  let e = b.length - 22; while (e >= 0 && u32(b, e) !== 0x06054b50) e--;
  if (e < 0) throw Error("That zip can't be opened. Try downloading it again");
  const out = []; let i = u32(b, e + 16);
  for (let n = u16(b, e + 10); n > 0; n--) {
    if (i + 46 > b.length || u32(b, i) !== 0x02014b50) throw damaged();
    const flags = u16(b, i + 8), how = u16(b, i + 10), crc = u32(b, i + 16), size = u32(b, i + 20), full = u32(b, i + 24), nl = u16(b, i + 28), at = u32(b, i + 42);
    const path = new TextDecoder().decode(b.subarray(i + 46, i + 46 + nl)), file = path.split('/').pop();
    i += 46 + nl + u16(b, i + 30) + u16(b, i + 32);
    if (!/\.(ups|bps|ips)$/i.test(file) || path.startsWith('__MACOSX')) continue;
    out.push({ name: file, async read() {
      if (flags & 1) throw Error('That zip has a password. Unzip it first');
      if (full > MAX * 2) throw Error('That mod file is too big');
      const s = at + 30 + u16(b, at + 26) + u16(b, at + 28), raw = b.slice(s, s + size); let d;
      if (how === 0) d = raw;
      else if (how === 8) { try { d = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()); } catch { throw damaged(); } }
      else throw Error("That zip type isn't supported. Unzip it first");
      if (crc32(d) !== crc) throw damaged(); return d;
    } });
  }
  if (!out.length) throw Error('No mod file (.ups, .bps or .ips) in that zip');
  return out;
}
