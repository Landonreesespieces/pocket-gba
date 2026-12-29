import { GameMemory } from './memory.js';
import * as C from './cheats.js';
import { applyPatch, findPatches } from './patch.js';
const $ = s => document.querySelector(s), SLOTS = [1, 2, 3, 4, 5];
let emu, mem, game = null, open = false, active = new Map(), codes = [];
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
let tt; const toast = t => { $('#toast').textContent = t; $('#toast').classList.add('show'); clearTimeout(tt); tt = setTimeout(() => $('#toast').classList.remove('show'), 2600); };
const guard = f => async (...a) => { try { await f(...a); } catch (e) { console.error(e); toast(e.message || String(e)); } };
// Destructive buttons need a second tap.
const twice = (b, ask, f) => { const label = b.textContent; let armed; b.onclick = guard(async () => {
  if (armed) { clearTimeout(armed); armed = null; b.textContent = label; b.classList.remove('warn'); return f(); }
  b.textContent = ask; b.classList.add('warn'); armed = setTimeout(() => { armed = null; b.textContent = label; b.classList.remove('warn'); }, 3000); }); return b; };
const P = () => emu.filePaths(), exists = p => emu.FS.analyzePath(p).exists;
const statePath = s => `${P().saveStatePath}/${game.stem}.ss${s}`;
const savPath = () => `${P().savePath}/${game.stem}.sav`;
const store = { del: k => localStorage.removeItem(k), get: (k, d) => { try { return JSON.parse(localStorage[k]) ?? d; } catch { return d; } }, set: (k, v) => { localStorage[k] = JSON.stringify(v); } };
let syncT, syncing = Promise.resolve();
const sync = () => (syncing = syncing.catch(() => {}).then(() => emu.FSSync()));
const syncSoon = () => { clearTimeout(syncT); syncT = setTimeout(() => sync().catch(e => toast('Could not store your save: ' + e.message)), 600); };

/* ---------- start-up ---------- */
async function boot() {
  if ('serviceWorker' in navigator) {
    await navigator.serviceWorker.register('sw.js');
    if (!crossOriginIsolated) {
      await navigator.serviceWorker.ready;
      if (!sessionStorage.reloaded) { sessionStorage.reloaded = 1; location.reload(); return; }
    }
  }
  if (!crossOriginIsolated) { $('#status').textContent = 'This browser is blocking a feature the emulator needs. Open the app in Chrome over a secure (https) address.'; return; }
  const { default: mGBA } = await import('./vendor/mgba.wrapper.js');
  emu = await mGBA({ canvas: $('#canvas') });
  await emu.FSInit();
  mem = new GameMemory(emu);
  emu.setCoreSettings({ allowOpposingDirections: false, rewindEnable: false, autoSaveStateTimerIntervalSeconds: 30 });
  emu.addCoreCallbacks({ saveDataUpdatedCallback: syncSoon, coreCrashedCallback: () => toast('The game crashed. Load a save state or restart it.') });
  emu.toggleInput(false);
  $('#add').disabled = false; listGames();
}
function listGames() {
  closeMod();
  const roms = emu.listRoms().filter(n => /\.gba$/i.test(n));
  $('#status').textContent = roms.length ? 'Pick up where you left off:' : 'Add a .gba game file from this device to begin.';
  $('#games').replaceChildren(...roms.map(n => {
    const play = el('button', { className: 'grow', textContent: n.replace(/\.gba$/i, '') }); if (modOf(n)) play.append(el('small', { textContent: `Mod of ${modOf(n).base.replace(/\.gba$/i, '')}` })); play.onclick = guard(() => start(n));
    const del = twice(el('button', { textContent: 'Remove' }), 'Tap again', async () => { emu.FS.unlink(`${P().gamePath}/${n}`); store.del('mod:' + n); await sync(); listGames(); toast('Game removed. Its saves were kept.'); });
    return el('div', { className: 'row' }, play, del);
  }));
}
/* ---------- mods: each one is its own game with its own saves ---------- */
const modOf = n => store.get('mod:' + n, null);
const cleanName = s => s.replace(/[^\w ()\-.]/g, '_').trim();
const modFile = el('input', { type: 'file', hidden: true, id: 'modFile' }), modBox = el('div', { hidden: true, id: 'modBox' }), addMod = el('button', { textContent: 'Add a mod', id: 'addMod', hidden: true });
$('#add').after(addMod, modBox, modFile);
let picks = [];
const closeMod = () => { modBox.hidden = true; addMod.hidden = !originals().length; modBox.replaceChildren(); picks = []; };
const originals = () => emu.listRoms().filter(n => /\.gba$/i.test(n) && !modOf(n));
addMod.onclick = () => modFile.click();
modFile.onchange = guard(async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  if (/\.gba$/i.test(f.name)) throw Error("That's a full game, not a mod file. Use Add a game instead");
  if (f.size > 67108864) throw Error('That file is too big to be a mod');
  picks = findPatches(f.name, new Uint8Array(await f.arrayBuffer())); drawMod();
});
function drawMod() {
  const opt = (v, t) => el('option', { value: v, textContent: t }), stem = n => n.replace(/\.[^.]+$/, '');
  const base = el('select', { id: 'modBase' }, ...originals().map(n => opt(n, stem(n)))), which = el('select', { id: 'modPick' }, ...picks.map((p, i) => opt(i, p.name)));
  const name = el('input', { type: 'text', id: 'modName', maxLength: 60, value: cleanName(stem(picks[0].name)) }), go = el('button', { className: 'primary grow', id: 'modGo', textContent: 'Create' }), no = el('button', { textContent: 'Cancel' });
  which.onchange = () => { name.value = cleanName(stem(picks[which.value].name)); ready(); };
  no.onclick = closeMod;
  const make = async () => {
    const title = cleanName(name.value).replace(/\.gba$/i, ''), file = title + '.gba', path = `${P().gamePath}/${file}`;
    if (!/\w/.test(title)) throw Error('Give the mod a name');
    if (exists(path) && !modOf(file)) throw Error('You already have a game with that name. Pick another');
    const pick = picks[which.value], from = base.value, res = applyPatch(emu.FS.readFile(`${P().gamePath}/${from}`), await pick.read());
    const auto = `${P().autosave}/${title}_auto.ss`, replaced = exists(path);
    if (replaced && exists(auto)) emu.FS.unlink(auto); // a resume point from the old version could crash the new one
    emu.FS.writeFile(path, res.rom); store.set('mod:' + file, { base: from, patch: pick.name, checked: res.checked });
    try { await sync(); } catch (err) { if (!replaced) { emu.FS.unlink(path); store.del('mod:' + file); } throw Error('Not enough room to store that mod: ' + err.message); }
    closeMod(); listGames(); toast(res.checked ? `${title} is ready` : `${title} added. This mod type can't check your copy, so test it before you get far`);
  };
  // Same name as an existing mod means updating it: ask twice, keep its saves.
  const ready = () => { const f = cleanName(name.value).replace(/\.gba$/i, '') + '.gba'; go.textContent = modOf(f) ? 'Update mod' : 'Create'; go.classList.remove('warn'); modOf(f) ? twice(go, 'Replace it? Saves are kept', make) : go.onclick = guard(make); };
  name.oninput = ready; ready();
  modBox.replaceChildren(el('h2', { textContent: 'Add a mod' }), el('label', {}, el('small', { textContent: 'Original game' }), base), ...(picks.length > 1 ? [el('label', {}, el('small', { textContent: 'Mod file' }), which)] : []), el('label', {}, el('small', { textContent: 'Name' }), name),
    el('p', { className: 'note', textContent: 'Your original game stays as it is.' }), el('div', { className: 'row' }, go, no));
  addMod.hidden = true; modBox.hidden = false;
}
$('#add').onclick = () => $('#romFile').click();
$('#romFile').onchange = guard(async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  if (!/\.gba$/i.test(f.name)) throw Error('Choose a file ending in .gba');
  const b = new Uint8Array(await f.arrayBuffer());
  if (b.length < 0xc0 || b.length > 33554432 || b[0xb2] !== 0x96) throw Error("That doesn't look like a Game Boy Advance game");
  const name = f.name.replace(/\.gba$/i, '').replace(/[^\w ()\-]/g, '_') + '.gba';
  if (modOf(name)) throw Error('You already have a mod with that name. Rename the file first');
  emu.FS.writeFile(`${P().gamePath}/${name}`, b); await sync();
  navigator.storage?.persist?.(); listGames(); await start(name);
});
async function start(name, restore = true) {
  const path = `${P().gamePath}/${name}`, head = emu.FS.readFile(path).subarray(0xa0, 0xb0), txt = (a, b) => String.fromCharCode(...head.subarray(a, b)).replace(/\0/g, '').trim();
  mem.forget(); active.clear(); codes = [];
  emu.setCoreSettings({ restoreAutoSaveStateOnLoad: restore });
  if (!emu.loadGame(path)) throw Error('That game would not start');
  game = { name, stem: name.replace(/\.gba$/i, ''), title: txt(0, 12), code: txt(12, 16) };
  $('#home').hidden = true; setSpeed(1); emu.toggleInput(true); emu.resumeGame(); emu.resumeAudio();
}

/* ---------- controls ---------- */
// Quick taps are held for a few frames, or the game never sees them.
const held = new Map(), since = new Map(), MIN_HOLD = 60; let down = new Set(), late;
function press() {
  const want = new Set([...held.values()].flat()), now = performance.now(); clearTimeout(late);
  for (const k of want) if (!down.has(k)) { emu?.buttonPress(k); since.set(k, now); }
  for (const k of down) if (!want.has(k)) {
    if (now - since.get(k) < MIN_HOLD) { want.add(k); late = setTimeout(press, MIN_HOLD); } else emu?.buttonUnpress(k);
  }
  down = want;
  document.querySelectorAll('#pad [data-k],#pad [data-d]').forEach(b => b.classList.toggle('down', want.has(b.dataset.k || b.dataset.d)));
}
function keysAt(x, y, wasDpad) {
  const r = $('#dpad').getBoundingClientRect(), dx = x - (r.left + r.width / 2), dy = y - (r.top + r.height / 2), d = Math.hypot(dx, dy);
  if (wasDpad || d < r.width * .62) {
    if (d < 14) return [];
    const o = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) & 7;
    return [['Right'], ['Right', 'Down'], ['Down'], ['Down', 'Left'], ['Left'], ['Left', 'Up'], ['Up'], ['Up', 'Right']][o];
  }
  let best = null, bd = 16;
  document.querySelectorAll('#pad [data-k]').forEach(b => { const q = b.getBoundingClientRect(), g = Math.hypot(Math.max(q.left - x, 0, x - q.right), Math.max(q.top - y, 0, y - q.bottom)); if (g < bd) { bd = g; best = b.dataset.k; } });
  return best ? [best] : [];
}
const pad = $('#pad'), onDpad = new Set();
pad.addEventListener('pointerdown', e => { e.preventDefault(); try { pad.setPointerCapture(e.pointerId); } catch {}
  const r = $('#dpad').getBoundingClientRect(); if (Math.hypot(e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2) < r.width * .62) onDpad.add(e.pointerId);
  held.set(e.pointerId, keysAt(e.clientX, e.clientY)); press(); });
pad.addEventListener('pointermove', e => { if (held.has(e.pointerId)) { held.set(e.pointerId, keysAt(e.clientX, e.clientY, onDpad.has(e.pointerId))); press(); } });
for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) pad.addEventListener(t, e => { held.delete(e.pointerId); onDpad.delete(e.pointerId); press(); });
document.addEventListener('contextmenu', e => { if (game && !open) e.preventDefault(); });
const PADMAP = { 0: 'A', 1: 'B', 2: 'B', 4: 'L', 5: 'R', 8: 'Select', 9: 'Start', 12: 'Up', 13: 'Down', 14: 'Left', 15: 'Right' };
(function poll() {
  const g = game && !open && [...navigator.getGamepads()].find(Boolean);
  if (g) { const k = Object.keys(PADMAP).filter(i => g.buttons[i]?.pressed).map(i => PADMAP[i]); const [x, y] = g.axes;
    if (x < -.5) k.push('Left'); if (x > .5) k.push('Right'); if (y < -.5) k.push('Up'); if (y > .5) k.push('Down'); held.set('gamepad', k); press(); }
  else if (held.delete('gamepad')) press();
  requestAnimationFrame(poll);
})();
let speed = 1;
function setSpeed(n) { speed = n; emu.setFastForwardMultiplier(n); $('#fast').textContent = `Speed ${n}×`; $('#fast').setAttribute('aria-pressed', n > 1); }
$('#fast').onclick = () => game && setSpeed({ 1: 2, 2: 4, 4: 1 }[speed]);

/* ---------- menu ---------- */
let tab = 'states';
const settle = () => new Promise(r => setTimeout(r, 60));
async function openMenu() { if (!game || open) return; open = true; held.clear(); press(); emu.toggleInput(false); emu.pauseGame(); await settle(); $('#shade').hidden = $('#drawer').hidden = false; show(tab); }
function closeMenu() { if (!open) return; open = false; document.activeElement?.blur(); $('#shade').hidden = $('#drawer').hidden = true; emu.toggleInput(true); emu.resumeGame(); }
$('#menuBtn').onclick = guard(openMenu); $('#close').onclick = $('#shade').onclick = closeMenu;
document.querySelectorAll('nav [data-tab]').forEach(b => b.onclick = () => show(b.dataset.tab));
function show(t) { tab = t; document.querySelectorAll('nav [data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
  document.querySelectorAll('.tab').forEach(d => d.hidden = d.id !== 'tab-' + t); guard({ states: drawStates, cheats: drawCheats, more: drawMore }[t])(); }

function drawStates() {
  $('#tab-states').replaceChildren(el('h2', { textContent: 'Save states' }), ...SLOTS.map(s => {
    const has = exists(statePath(s)), when = has ? new Date(emu.FS.stat(statePath(s)).mtime).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'Empty';
    const save = el('button', { textContent: 'Save' }), load = el('button', { textContent: 'Load', disabled: !has });
    const doSave = async () => { if (!emu.saveState(s)) throw Error('Could not save'); await sync(); drawStates(); toast(`Saved to slot ${s}`); };
    has ? twice(save, 'Replace?', doSave) : save.onclick = guard(doSave);
    twice(load, 'Load?', () => { if (!emu.loadState(s)) throw Error('Could not load that slot'); resetToggles(); closeMenu(); toast(`Loaded slot ${s}`); });
    return el('div', { className: 'row' }, el('span', { className: 'grow' }, `Slot ${s}`, el('small', { textContent: when })), save, load);
  }), el('p', { className: 'note', textContent: "Your spot is also kept automatically when you leave the app. The game's own saves work as normal." }));
}
const b64 = b => { let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
function makeBackup() {
  const rd = p => exists(p) ? b64(emu.FS.readFile(p)) : null, states = {};
  for (const s of SLOTS) { const d = rd(statePath(s)); if (d) states[s] = d; }
  return { format: 'pocket-gba-backup', version: 1, mod: modOf(game.name) ? game.stem : null, game: game.name, code: game.code, title: game.title, date: new Date().toISOString(), sav: rd(savPath()), states };
}
async function restoreBackup(b) {
  if (b?.format !== 'pocket-gba-backup' || b.version !== 1) throw Error("That isn't a backup from this app");
  if (b.code !== game.code || b.title !== game.title) throw Error(`That backup is for a different game (${b.title})`);
  const mine = modOf(game.name) ? game.stem : null;
  if ((b.mod ?? null) !== mine) throw Error(`That backup is for ${b.mod ? 'the mod ' + b.mod : 'the original game'}, not ${game.stem}`);
  const sav = b.sav && unb64(b.sav), states = Object.entries(b.states || {}).filter(([s]) => SLOTS.includes(+s)).map(([s, d]) => [s, unb64(d)]);
  const { name } = game; mem.forget(); emu.quitGame(); await settle();
  if (sav) emu.FS.writeFile(savPath(), sav);
  for (const [s, d] of states) emu.FS.writeFile(statePath(s), d);
  await sync(); await start(name, false); open = true; closeMenu(); toast('Backup restored');
}
function drawMore() {
  const mk = (t, f) => { const b = el('button', { textContent: t }); b.onclick = guard(f); return b; };
  $('#tab-more').replaceChildren(el('h2', { textContent: 'Back up your saves' }), el('p', { className: 'note', textContent: 'Clearing Chrome’s data erases your saves, so keep a backup file somewhere safe.' }),
    el('div', { className: 'row' }, mk('Export backup', () => {
      const a = el('a', { href: URL.createObjectURL(new Blob([JSON.stringify(makeBackup())], { type: 'application/json' })), download: `${game.stem} backup ${new Date().toISOString().slice(0, 10)}.json` });
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }), twice(el('button', { textContent: 'Restore backup' }), 'Replaces saves. OK?', () => $('#backupFile').click())),
    el('h2', { textContent: 'Sound' }), Object.assign(el('input', { type: 'range', min: 0, max: 100, value: emu.getVolume() * 100, ariaLabel: 'Volume' }), { oninput: e => emu.setVolume(e.target.value / 100) }),
    el('h2', { textContent: 'Game' }), el('div', { className: 'row' },
      twice(el('button', { textContent: 'Restart game' }), 'Restart?', async () => { mem.forget(); emu.quitGame(); await settle(); await start(game.name, false); open = true; closeMenu(); }),
      mk('Back to games', async () => { emu.forceAutoSaveState(); mem.forget(); emu.quitGame(); await sync(); game = null; active.clear(); codes = []; open = false; $('#shade').hidden = $('#drawer').hidden = true; $('#home').hidden = false; listGames(); })),
    el('p', { className: 'note', textContent: `Runs on ${emu.version.projectName} ${emu.version.projectVersion} (MPL-2.0).` }));
}
$('#backupFile').onchange = guard(async e => { const f = e.target.files[0]; e.target.value = ''; if (f) { let j; try { j = JSON.parse(await f.text()); } catch { throw Error("That isn't a backup from this app"); } await restoreBackup(j); } });

/* ---------- cheats ---------- */
const needMem = () => { if (!mem.ready && !mem.locate()) throw Error('Let the game run a moment, then try again'); };
const needFE = () => { needMem(); if (!C.validate(mem)) throw Error('Open a chapter with your army first. Nothing was changed.'); };
function resetToggles() { for (const t of C.TOGGLES) if (active.has(t.id)) active.set(t.id, t.make()); }
setInterval(() => { if (!game || open || !mem?.ready || !(active.size || codes.length)) return;
  try { for (const c of codes) C.wN(mem, c.a, c.v, c.n); if (active.size && C.validate(mem)) for (const f of active.values()) f(mem); } catch (e) { console.error(e); } }, 50);
function drawCheats() {
  const fe = game.code === C.FE7.code, box = $('#tab-cheats'), mod = modOf(game.name), key = 'codes:' + (mod ? game.stem : game.code), kids = [];
  kids.push(el('h2', { textContent: 'Fire Emblem cheats' }), el('p', { className: 'banner', textContent: !fe ? 'These switch on when you play Fire Emblem (US).' : mod ? 'This is a mod, so these may not work or could cause glitches. Save to a slot first.' : 'Not tested on the real game yet. Save to a slot before using these.' }));
  for (const t of C.TOGGLES) { const i = el('input', { type: 'checkbox', disabled: !fe, checked: active.has(t.id) });
    i.onchange = guard(() => { if (!i.checked) return void active.delete(t.id); try { needFE(); active.set(t.id, t.make()); } catch (e) { i.checked = false; throw e; } });
    kids.push(el('label', { className: 'sw' + (fe ? '' : ' off') }, el('span', {}, t.name, el('small', { textContent: t.note })), i)); }
  for (const a of C.ACTIONS) { const b = el('button', { textContent: 'Use', disabled: !fe, ariaLabel: a.name }); b.onclick = guard(() => { needFE(); a.run(mem); toast(a.name + ': done'); });
    kids.push(el('div', { className: 'sw' + (fe ? '' : ' off') }, el('span', {}, a.name, el('small', { textContent: a.note })), b)); }
  const ed = el('div'), eb = el('button', { textContent: 'Open', disabled: !fe, ariaLabel: 'Unit editor' }); eb.onclick = guard(() => { needFE(); drawEditor(ed); });
  kids.push(el('div', { className: 'sw' + (fe ? '' : ' off') }, el('span', {}, 'Unit editor', el('small', { textContent: 'Level, EXP, HP and stats' })), eb), ed,
    el('p', { className: 'note', textContent: 'Perfect level-ups, items and classes come later, once there is a game copy to test with.' }));
  const ta = el('textarea', { rows: 4, value: store.get(key, ''), placeholder: '02001234:FF', spellcheck: false, ariaLabel: 'Custom codes' });
  const on = el('button', { textContent: codes.length ? 'Turn off' : 'Turn on', className: codes.length ? 'primary' : '' });
  on.onclick = guard(() => { if (codes.length) { codes = []; toast('Custom codes off'); } else { const c = C.parseCodes(ta.value); if (!c.length) throw Error('Enter a code first'); needMem(); codes = c; store.set(key, ta.value); toast('Custom codes on'); } drawCheats(); });
  kids.push(el('h2', { textContent: 'Custom codes' }), el('p', { className: 'note', textContent: 'Works in any game. One address:value per line.' }), ta, el('div', { className: 'row' }, on));
  box.replaceChildren(...kids);
}
function drawEditor(ed) {
  const list = C.units(mem), pick = el('select', { ariaLabel: 'Unit' }, ...list.map((u, i) => el('option', { value: i, textContent: `Unit ${u.i + 1} · Lv ${u.level} · HP ${u.hp}/${u.maxHp}` }))), grid = el('div', { className: 'grid' }), go = el('button', { className: 'primary', textContent: 'Apply' });
  const fill = () => grid.replaceChildren(...C.STATS.map(([k, n, , lo, hi]) => el('label', {}, n, el('input', { type: 'number', min: lo, max: hi, name: k, value: list[pick.value][k] }))));
  pick.onchange = fill; fill(); go.onclick = guard(() => { needFE(); const v = {}; grid.querySelectorAll('input').forEach(i => v[i.name] = i.value === '' ? NaN : +i.value); C.editUnit(mem, list[pick.value], v); toast('Unit updated'); drawEditor(ed); });
  ed.replaceChildren(el('div', { className: 'row' }, pick), grid, el('div', { className: 'row' }, go));
}

document.addEventListener('visibilitychange', guard(async () => {
  if (!game) return;
  if (document.hidden) { held.clear(); press(); emu.forceAutoSaveState(); if (!open) emu.pauseGame(); await sync(); }
  else if (!open) emu.resumeGame();
}));
if (['localhost', '127.0.0.1'].includes(location.hostname)) window.__test = { get emu() { return emu; }, get mem() { return mem; }, get game() { return game; }, start, makeBackup, restoreBackup, sync, openMenu, closeMenu };
boot().catch(e => { console.error(e); $('#status').textContent = 'The emulator could not start: ' + (e.message || e); });
