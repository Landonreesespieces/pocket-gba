// Cheat logic only: no page or emulator code, so it can be tested alone.
export const r16 = (m, a) => m.r8(a) | m.r8(a + 1) << 8;
export const r32 = (m, a) => (r16(m, a) | r16(m, a + 2) << 16) >>> 0;
export const wN = (m, a, v, n) => { for (let i = 0; i < n; i++) m.w8(a + i, Math.floor(v / 2 ** (8 * i)) & 255); };

// Fire Emblem (US), game code AE7E. Addresses come from memory of community
// notes and are NOT confirmed against the real game. validate() is the guard.
export const FE7 = { code: 'AE7E', verified: false, gold: 0x0202BC00, units: 0x0202BD50, size: 0x48, count: 62 };
export const STATS = [['level', 'Level', 8, 1, 20], ['exp', 'EXP', 9, 0, 99], ['maxHp', 'Max HP', 0x12, 1, 60], ['hp', 'HP now', 0x13, 1, 60],
  ['pow', 'Str / Mag', 0x14, 0, 30], ['skl', 'Skill', 0x15, 0, 30], ['spd', 'Speed', 0x16, 0, 30], ['def', 'Defense', 0x17, 0, 30], ['res', 'Resist', 0x18, 0, 30], ['lck', 'Luck', 0x19, 0, 30]];
const romPtr = p => p >= 0x08000000 && p < 0x0a000000;

export function units(m) {
  const out = [];
  for (let i = 0; i < FE7.count; i++) {
    const a = FE7.units + i * FE7.size, ch = r32(m, a);
    if (!ch) continue;
    const u = { i, a, bad: !romPtr(ch) || !romPtr(r32(m, a + 4)), items: [] };
    for (const [k, , off] of STATS) u[k] = m.r8(a + off);
    if (u.level < 1 || u.level > 20 || !u.maxHp || u.hp > u.maxHp) u.bad = true;
    for (let s = 0; s < 5; s++) u.items.push({ id: m.r8(a + 0x1e + s * 2), uses: m.r8(a + 0x1f + s * 2) });
    out.push(u);
  }
  return out;
}
export function validate(m) {
  if (r32(m, FE7.gold) > 999999) return false;
  const u = units(m); return u.length > 0 && u.every(x => !x.bad);
}
export function editUnit(m, u, values) {
  for (const [k, , off, lo, hi] of STATS) if (Number.isFinite(values[k])) m.w8(u.a + off, Math.max(lo, Math.min(hi, Math.round(values[k]))));
  if (m.r8(u.a + 0x13) > m.r8(u.a + 0x12)) m.w8(u.a + 0x13, m.r8(u.a + 0x12));
}
export const ACTIONS = [
  { id: 'gold', name: 'Max gold', note: '999,999 gold', run: m => wN(m, FE7.gold, 999999, 4) },
  { id: 'heal', name: 'Heal everyone', note: 'Full HP for your whole army', run: m => units(m).forEach(u => m.w8(u.a + 0x13, u.maxHp)) },
  { id: 'again', name: 'Everyone can act again', note: 'Use during your turn', run: m => units(m).forEach(u => m.w8(u.a + 0x0c, m.r8(u.a + 0x0c) & ~0x42)) },
];
export const TOGGLES = [
  { id: 'uses', name: 'Unlimited weapon uses', note: 'Weapons and items stop wearing down', make() {
    const seen = new Map();
    return m => units(m).forEach(u => u.items.forEach((it, s) => {
      const k = u.i + ':' + s, p = seen.get(k);
      if (p && p.id === it.id && it.id && it.uses < p.uses) m.w8(u.a + 0x1f + s * 2, p.uses);
      else seen.set(k, { id: it.id, uses: it.uses });
    })); } },
  { id: 'exp', name: 'Level up almost every fight', note: 'Keeps EXP at 99', make: () => m => units(m).forEach(u => { if (u.level < 20 && u.exp < 99) m.w8(u.a + 9, 99); }) },
];
export function parseCodes(text) {
  return text.split(/\n/).map(l => l.replace(/#.*/, '').trim()).filter(Boolean).map(l => {
    const x = /^(0[23][0-9a-f]{6})\s*[: ]\s*([0-9a-f]{2}|[0-9a-f]{4}|[0-9a-f]{8})$/i.exec(l);
    if (!x) throw Error(`Can't read "${l}". Use address:value, like 02001234:FF`);
    const a = parseInt(x[1], 16), n = x[2].length / 2, end = a < 0x03000000 ? 0x02040000 : 0x03008000;
    if (a + n > end) throw Error(`"${l}" is outside game memory`);
    return { a, v: parseInt(x[2], 16), n };
  });
}
