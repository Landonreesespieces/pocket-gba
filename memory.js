// Live access to the emulated GBA's work RAM, without modifying mGBA.
// The emulator's memory object is captured as it is created. A raw save state
// then tells us what work RAM looks like, and we find that same data in memory.
const EW = 0x40000, IW = 0x8000;
const STATE_SIZE = 0x61000, STATE_IW = 0x19000, STATE_EW = 0x21000;
const SCRATCH = 9;
let wasmMem = null;
const Native = WebAssembly.Memory;
WebAssembly.Memory = new Proxy(Native, { construct(T, a) { const m = new T(...a); wasmMem ??= m; return m; } });

const same = (h, at, want) => { for (let i = 0; i < want.length; i++) if (h[at + i] !== want[i]) return false; return true; };

export function findCopies(heap, want) {
  const words = new Uint32Array(want.buffer, want.byteOffset, want.length >> 2);
  // Least common word makes the search quick.
  const count = new Map(); words.forEach(w => w && count.set(w, (count.get(w) || 0) + 1));
  if (!count.size) return [];
  let key, n = Infinity; for (const [w, c] of count) if (c < n) { key = w; n = c; if (c === 1) break; }
  const off = words.indexOf(key), h32 = new Uint32Array(heap.buffer, 0, heap.length >> 2), out = [];
  for (let i = h32.indexOf(key); i >= 0; i = h32.indexOf(key, i + 1)) {
    const at = (i - off) * 4;
    if (at >= 0 && at + want.length <= heap.length && same(heap, at, want)) out.push(at);
  }
  return out;
}

export class GameMemory {
  constructor(emu) { this.emu = emu; this.ew = this.iw = null; }
  get heap() { return new Uint8Array(wasmMem.buffer); }
  get ready() { return this.ew !== null && this.iw !== null; }
  forget() { this.ew = this.iw = null; }
  snapshot() {
    const { FS } = this.emu, dir = this.emu.filePaths().saveStatePath;
    const stem = this.emu.gameName.split('/').pop().replace(/\.[^.]+$/, '');
    const path = `${dir}/${stem}.ss${SCRATCH}`;
    if (!this.emu.saveStateSlot(SCRATCH, 0)) throw Error('Could not read game memory');
    const s = FS.readFile(path).slice(); FS.unlink(path);
    if (s.length < STATE_SIZE) throw Error('Unexpected save state size ' + s.length);
    return { ew: s.slice(STATE_EW, STATE_EW + EW), iw: s.slice(STATE_IW, STATE_IW + IW) };
  }
  // The game must be paused. Each match is proven by changing one byte and
  // checking the emulator sees it, so stale copies are never written to later.
  locate() {
    this.forget();
    const snap = this.snapshot();
    const prove = (part) => {
      for (const at of findCopies(this.heap, snap[part])) {
        const old = this.heap[at + 16]; this.heap[at + 16] = old ^ 0x5a;
        let hit; try { hit = this.snapshot()[part][16] === (old ^ 0x5a); } finally { this.heap[at + 16] = old; }
        if (hit) return at;
      }
      return null;
    };
    this.ew = prove('ew'); this.iw = prove('iw');
    return this.ready;
  }
  at(a) {
    if (!this.ready) throw Error('Game memory is not ready');
    if (a >= 0x02000000 && a < 0x02000000 + EW) return this.ew + a - 0x02000000;
    if (a >= 0x03000000 && a < 0x03000000 + IW) return this.iw + a - 0x03000000;
    throw Error('Address is outside game memory');
  }
  r8(a) { return this.heap[this.at(a)]; }
  w8(a, v) { this.heap[this.at(a)] = v; }
}
