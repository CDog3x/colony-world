// Boot, fixed-timestep loop with tick budget, input (touch + mouse), and DOM HUD.
import { Sim } from './sim.js';
import { Renderer } from './render.js';
import { K, T, ITEM_INFO, TERRAIN_INFO, BUILD } from './world.js';
import { chipStillShown, daysWithColony } from './health.js';
import { BUY_MUL, SELL_MUL } from './visitors.js';
import { openCreator, loadColonists } from './create.js';
import { makePawn } from './sprites.js';
import { paintEmbers } from './deathart.js';
import { openMenu } from './menu.js';
import { audio } from './audio.js';
import { snapshot, restore, restoreFog, encode, encodeSync, decode, getSlot, putSlot, putSlotSync, listSlots, metaOf } from './save.js';
import { RACES, TRAITS, SKILLS, SKILL_KEYS, xpNeed, MAX_LEVEL } from './people.js';

const Q = new URLSearchParams(location.search);
const seed = +(Q.get('seed') || 4);
// v0.8 colonists: ?create opens the creation screen first; otherwise the saved colony (localStorage) or the default three.
// ?preset=default ignores anything saved (tests / screenshots).
// v0.9 boot: a launch with a save shows the menu (Continue / New colony / slots). Test URLs (?seed, ?preset, ?nosave)
// skip it and start a fresh game as before. ?menu forces the menu; ?slot=N picks the slot a new game saves into.
const saveOn = !Q.has('nosave');
let slot = +(Q.get('slot') || localStorage.getItem('cw.slot') || 1), loaded = null, colonists = null;
const testUrl = Q.has('seed') || Q.has('preset') || Q.has('nosave');
let choice = null;
if (Q.has('create')) choice = { kind: 'new', slot: Q.has('slot') ? slot : ((await listSlots()).find(s => !s.meta) || { slot }).slot };
else if (Q.has('menu') || (!testUrl && (await listSlots()).some(s => s.meta))) choice = await openMenu();
if (choice && choice.kind === 'new') { colonists = await openCreator({ seed }); slot = choice.slot; }
if (choice && choice.kind === 'load') { try { const rec = await getSlot(choice.slot); loaded = await decode(rec); slot = choice.slot; } catch (e) { console.warn('load failed', e); loaded = null; } }
if (!choice && Q.get('preset') !== 'default') colonists = loadColonists();
if (Q.has('create') || Q.has('menu')) { const u = new URL(location.href); u.searchParams.delete('create'); u.searchParams.delete('menu'); history.replaceState(null, '', u); }
try { localStorage.setItem('cw.slot', slot); } catch (e) {}
const sim = loaded ? restore(loaded) : new Sim(seed, { rain: Q.has('rain') ? +Q.get('rain') : null, colonists, colonyName: colonists && colonists.colonyName });
if (Q.has('day')) { const d = Math.max(1, Math.floor(+Q.get('day'))); sim.minute = (d - 1) * 1440 + (sim.minute % 1440); }
if (Q.has('season')) {
  const idx = { spring: 0, summer: 1, autumn: 2, fall: 2, winter: 3 }[Q.get('season').toLowerCase()];
  if (idx != null) { const yd = idx * 6 + 2; const day = yd === 0 ? 23 : yd; sim.minute = (day - 1) * 1440 + (sim.minute % 1440); }
}
if (Q.has('hour')) { const h = +Q.get('hour'); sim.minute = Math.floor(sim.minute / 1440) * 1440 + Math.round(h * 60); }
if (Q.has('rain')) { sim.weather.rain = +Q.get('rain'); sim.weather.cloud = +Q.get('rain') > 0 ? 0.9 : 0.1; sim.wetness = +Q.get('rain') * 0.6; }
if (Q.has('snow')) sim.snowCover = Math.max(0, Math.min(1, +Q.get('snow')));
if (Q.has('wfog')) { sim.weather.fog = Math.max(0, Math.min(1, +Q.get('wfog'))); sim._fogDay = sim.day; }
if (Q.has('nowfog')) sim.fogOff = true;
if (Q.has('nofox')) { const L = sim.critters.list; for (let i = L.length - 1; i >= 0; i--) if (L[i].kind === 'fox') L.splice(i, 1); } // v0.10: deer and wolves share the list
if (Q.has('nolure')) sim.critters.lureOn = false; if (Q.has('nowatch')) sim.watch.on = false; if (Q.has('hush')) sim.hearing.hush = true; // v0.7 A/B: no curiosity / a silent camp
// warp: simulate N in-game hours instantly (used for screenshots/tests), keeping the requested clock hour
if (Q.has('warp')) { const n = (+Q.get('warp')) * 240; let start = sim.minute - n / 4; while (start < 0) start += 1440; sim.minute = start; sim.nextEvent = start + 60 * 6; for (let i = 0; i < n; i++) sim.tick(); }

// v0.10 debug / proof shots: ?deer=x,y puts the first herd there, ?hunt marks every herd, ?wolves[=minutes] brings a pack in
if (Q.has('deer') && sim.animals.herds[0]) { const [dx, dy] = Q.get('deer').split(',').map(Number), h = sim.animals.herds[0]; let k = 0; for (const o of sim.animals.deer) if (o.herd === h.id) { const x = dx + (k % 2) * 1.6 - 0.8, y = dy + Math.floor(k / 2) * 1.3; o.x = o.px = x + 0.5; o.y = o.py = y + 0.5; o.tx = Math.floor(x); o.ty = Math.floor(y); o.x = o.tx + 0.5; o.y = o.ty + 0.5; o.px = o.x; o.py = o.y; k++; } h.cx = dx; h.cy = dy; }
if (Q.has('hunt')) for (const h of sim.animals.herds) h.hunt = true;
if (Q.has('wolves')) sim.animals.scheduleWolves(sim.minute + (+Q.get('wolves') || 0));
if (Q.has('wealth')) { // debug: pretend the stockpile is this wealthy for raid / trader-stock tests
  const target = +Q.get('wealth'); sim.computeWealth(); const add = Math.max(0, target - sim.wealth);
  if (add) { const t = sim.visitors.stockTile(); sim.world.addItem('wood', t[0], t[1], Math.ceil(add)); sim.computeWealth(); }
}
if (Q.has('trader')) sim.visitors.spawnTraders(true);
if (Q.has('wanderer')) sim.visitors.spawnWanderer();
if (Q.has('raid')) {
  const raw = Q.get('raid');
  sim.visitors.startRaid();
  if (raw && raw.includes(',')) { const [rx, ry] = raw.split(',').map(Number); for (const v of sim.visitors.living('raider')) { v.x = v.px = rx + 0.5; v.y = v.py = ry + 0.5; v.tx = rx; v.ty = ry; v.detected = true; v.speed = 0.12; v.step = 0.25; v.st = 'loot'; } }
}

if (Q.has('pack')) { const [px, py] = Q.get('pack').split(',').map(Number); if (!sim.animals.pack) sim.animals.arriveWolves(); sim.animals.wolves.forEach((o, k) => { o.tx = px + k; o.ty = py + (k & 1); o.x = o.px = o.tx + 0.5; o.y = o.py = o.ty + 0.5; }); }
const FOX = sim.critters.list.find(o => o.kind === 'fox');
if (Q.has('fox') && FOX) { const [fx, fy] = Q.get('fox').split(',').map(Number); sim.critters.place(FOX, fx, fy); sim.watch.next.clear(); sim.watch.campNext = 0; }
if (Q.has('trail')) sim.critters.track = true;
if (Q.has('then')) { const n = Math.round(+Q.get('then') * 12); for (let i = 0; i < n; i++) sim.tick(); } // v0.7 proof shots: N more seconds (1x) after placing the fox, instantly
const cv = document.getElementById('view');
const R = new Renderer(cv, sim, { lowQuality: Q.has('low') });
audio.attach(sim, R);
if (Q.has('mute') || Q.get('audio') === '0') audio.setMute(true);
window.__audio = audio;
{
  const al = R.notice.alert.bind(R.notice);
  R.notice.alert = a => { al(a); audio.ui(a.kind === 'level' ? 'level' : (a.danger ? 'danger' : 'alert')); };
  const die0 = sim.die.bind(sim);
  sim.die = p => { const colonist = p && sim.pawns.includes(p) && p.kind !== 'raider'; die0(p); if (colonist) audio.ui('toll'); };
}
if (Q.has('zoom')) { R.cam.zoom = +Q.get('zoom'); R.minZoom = Math.min(R.minZoom, R.cam.zoom); }
if (Q.has('cx')) R.cam.x = +Q.get('cx'); if (Q.has('cy')) R.cam.y = +Q.get('cy');
window.addEventListener('resize', () => R.resize());
window.__sim = sim; window.__R = R;
if (loaded) { restoreFog(loaded, R.vision); R.notice.lvlSeen = sim.levelSeq || 0; R.notice.cardSeen = sim.cardSeq || 0; }

// ---------------- autosave (v0.9) ----------------
// Every in-game hour, on pause, and when the tab is hidden or closed (phones kill background tabs). The snapshot is
// taken synchronously between ticks (one consistent state, ~1-2 ms); JSON + gzip + IndexedDB run after it.
const SV = { saving: false, lastHour: Math.floor(sim.minute / 60), last: null, count: 0 }; window.__save = SV;
async function saveNow(why) {
  if (!saveOn || SV.off) return; if (SV.saving) { SV.again = why; return; } SV.saving = true; // a save asked for mid-save runs right after
  try {
    const t0 = performance.now(); const snap = snapshot(sim, R); const t1 = performance.now();
    const eo = { sliced: true }; const e = await encode(snap, eo); const t2 = performance.now();
    await putSlot(slot, { ...e, meta: metaOf(sim, e.data.length) });
    SV.last = { why, snapMs: t1 - t0, maxSliceMs: eo.maxSlice, encodeMs: t2 - t1, totalMs: performance.now() - t0, bytes: e.data.length, raw: e.raw, minute: sim.minute, at: Date.now() }; SV.count++;
  } catch (err) { console.warn('save failed', err); SV.last = { why, error: String(err) }; }
  SV.saving = false; if (SV.again) { const w = SV.again; SV.again = null; saveNow(w); }
}
window.__saveNow = saveNow;

// ---------------- colony log (v0.9): the last 15 events, newest first ----------------
const LOG_ICON = { sight: '🦊', deer: '🦌', wolf: '🐺', hunt: '🏹', rot: '🪰', cook: '🍲', butcher: '🔪', hurt: '✚', level: '★', build: '🔨', pod: '📦', good: '📦', cold: '❄', bad: '❄', weather: '🌧', mood: '☁', info: '•', trade: '⚖', wanderer: '🚶', raid: '⚔' };
function renderLog() {
  const el = document.getElementById('colonylog'), L = (sim.logs || []).slice(-15).reverse();
  const t = m => 'Day ' + (Math.floor(m / 1440) + 1) + ' · ' + String(Math.floor(m % 1440 / 60)).padStart(2, '0') + ':' + String(Math.floor(m % 60)).padStart(2, '0');
  el.innerHTML = `<div class="cl-head"><b>Colony log</b><button class="px" aria-label="Close">✕</button></div><ol>${L.map(e => `<li class="k-${e.k || 'info'}"><i>${LOG_ICON[e.k] || '•'}</i><span>${e.msg}<em>${t(e.m)}</em></span></li>`).join('') || '<li><span>Nothing yet.</span></li>'}</ol>`;
  el.dataset.n = sim.logs.length + ':' + (L[0] && L[0].m);
}
document.getElementById('log-btn').addEventListener('click', e => { e.stopPropagation(); const el = document.getElementById('colonylog'); el.classList.toggle('hidden'); document.body.classList.toggle('log-open', !el.classList.contains('hidden')); document.getElementById('log-btn').classList.toggle('on', !el.classList.contains('hidden')); if (!el.classList.contains('hidden')) renderLog(); });
document.getElementById('colonylog').addEventListener('click', e => { if (e.target.closest('.px')) { e.currentTarget.classList.add('hidden'); document.body.classList.remove('log-open'); document.getElementById('log-btn').classList.remove('on'); } });
setInterval(() => { const el = document.getElementById('colonylog'), L = sim.logs || []; if (!el.classList.contains('hidden') && el.dataset.n !== L.length + ':' + (L.at(-1) && L.at(-1).m)) renderLog(); }, 500);
function saveSync(why) { // tab hidden / page leaving: one synchronous write (JSON to localStorage), nothing left pending
  if (!saveOn || SV.off) return; try { const t0 = performance.now(); const e = encodeSync(snapshot(sim, R)); const ok = putSlotSync(slot, { ...e, meta: metaOf(sim, e.data.length) }); SV.last = { why, sync: true, ok, totalMs: performance.now() - t0, raw: e.raw, minute: sim.minute, at: Date.now() }; SV.count++; } catch (err) { console.warn('save failed', err); }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveSync('hidden'); });
window.addEventListener('pagehide', () => saveSync('pagehide'));

// ---------------- loop ----------------
const TPS = [0, 12, 36, 90]; let speed = Q.has('speed') ? +Q.get('speed') : 1; let acc = 0, last = performance.now();
const perf = { frames: 0, t: 0, fps: 0, simMs: 0, renderMs: 0, slow: 0 };
window.__perf = perf;
function loop(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  const ts = performance.now();
  if (speed > 1 && sim.anyDeathClock && sim.anyDeathClock()) { speed = 1; document.querySelectorAll('#speed button[data-speed]').forEach(x => x.classList.toggle('on', +x.dataset.speed === 1)); }
  acc += dt * TPS[speed]; let n = 0;
  while (acc >= 1 && n < 60) { for (const p of sim.pawns) { p.px = p.x; p.py = p.y; } sim.tick(); acc -= 1; n++; if (performance.now() - ts > 6) { acc = Math.min(acc, 1); break; } }
  const simMs = performance.now() - ts;
  if (n && Math.floor(sim.minute / 60) !== SV.lastHour) { SV.lastHour = Math.floor(sim.minute / 60); setTimeout(() => saveNow('hour'), 0); }
  R.frame(dt, speed ? Math.min(1, acc) : 1);
  perf.frames++; perf.t += dt; perf.simMs += simMs; perf.renderMs += R.stats.frameMs;
  if (perf.t >= 1) {
    perf.fps = perf.frames / perf.t; const rm = perf.renderMs / perf.frames, sm = perf.simMs / perf.frames;
    perf.last = { fps: perf.fps, renderMs: rm, simMs: sm, scale: R.scale };
    // adaptive resolution: if we're dropping frames, render fewer pixels
    if (perf.fps < 48 && R.scale > 1) { if (++perf.slow >= 2) { R.setScale(Math.max(1, R.scale - 0.25)); perf.slow = 0; } } else perf.slow = 0;
    if (!document.getElementById('perf').classList.contains('hidden')) document.getElementById('perf').textContent = `${perf.fps.toFixed(0)} fps · render ${rm.toFixed(1)}ms · sim ${sm.toFixed(2)}ms · ${R.scale.toFixed(2)}x · chunks ${R.chunks.size}`;
    perf.frames = 0; perf.t = 0; perf.simMs = 0; perf.renderMs = 0;
  }
  if (now - (loop.ui || 0) > 250) { loop.ui = now; updateHUD(); }
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

// ---------------- HUD ----------------
const $ = (id) => document.getElementById(id);
if (Q.has('debug')) $('perf').classList.remove('hidden');
$('clock').addEventListener('click', () => $('perf').classList.toggle('hidden'));
document.querySelectorAll('#speed button[data-speed]').forEach(b => b.onclick = () => { speed = +b.dataset.speed; if (speed > 1 && sim.anyDeathClock && sim.anyDeathClock()) speed = 1; if (!speed) { acc = 0; saveNow('pause'); } document.querySelectorAll('#speed button[data-speed]').forEach(x => x.classList.toggle('on', +x.dataset.speed === speed)); });
const rallyBtn = document.getElementById('rally-btn');
if (rallyBtn) rallyBtn.onclick = ev => { ev.stopPropagation(); if (sim.rallyNow()) hint('The colony rallies.'); else hint('No threat in sight.'); updateHUD(); };
const audioBtn = document.getElementById('audio-btn');
if (audioBtn) audioBtn.onclick = ev => { ev.stopPropagation(); audio.unlock(); audio.setMute(!audio.mute); updateHUD(); };
document.addEventListener('pointerdown', ev => {
  if (ev.target.closest('#hud button, #toolbar button, #panel button, #trade button, #work button, #lost-screen button, #menu button, #letters button')) audio.ui('tap');
}, true);
const HINTS = { select: 'Tap a colonist, then tap the map to send them. Drag to pan, pinch to zoom.', chop: 'Drag over trees to mark them for chopping.', forage: 'Drag over berry bushes or wild herbs to forage them.', mine: 'Drag over granite to mine it.', grow: 'Drag to lay out a potato field.', stock: 'Drag to make a stockpile.', wall: 'Drag a rectangle: wooden walls go on its outline.', hunt: 'Tap a deer to mark its herd for hunting. Tap it again to call the hunt off.', fish: 'Drag over shallow river water or riverbank tiles to fish there.', shelter: 'Tap to place a 6×5 hut with a door and three bedrolls.', bed: 'Tap to place a bedroll.', torch: 'Tap to place a wooden lantern post (3 wood). Glows warmly at night.', butcher: 'Tap to place a butcher spot (2 tiles, 15 wood). Hunters\' carcasses are cut into raw meat there.', hearth: 'Tap to place a stone hearth (2 tiles, 20 wood + 20 granite). It cooks faster than a campfire, but only under a roof.', table: 'Tap to place a wooden table with stools (2 tiles, 8 wood). Colonists enjoy eating at a table.', chest: 'Tap to place a storage chest (6 wood). Keeps stored food fresher.', cancel: 'Drag to clear orders, zones and blueprints.', grave: 'Drag to mark a Graveyard. Colonists bury the dead here.' };
document.querySelectorAll('#toolbar button:not([data-tool=colony]):not([data-tool=work])').forEach(b => b.onclick = () => { R.tool = b.dataset.tool; document.querySelectorAll('#toolbar button').forEach(x => x.classList.toggle('on', x === b)); hint(HINTS[R.tool]); });
let hintT; function hint(t) { const h = $('hint'); h.textContent = t; h.classList.add('show'); clearTimeout(hintT); hintT = setTimeout(() => h.classList.remove('show'), 2600); }

function makePawnCard(p, portrait) {
  const d = document.createElement('div'); d.className = 'pcard';
  d.innerHTML = `<div class="chipwrap"><div class="chip-halo"></div><svg class="chip-ring hidden" viewBox="0 0 36 36" aria-hidden="true"><rect x="1.5" y="1.5" width="33" height="33" rx="11" fill="none" stroke="rgba(0,0,0,0.55)" stroke-width="3"/><rect class="chip-drain" x="1.5" y="1.5" width="33" height="33" rx="11" fill="none" stroke="#E0A646" stroke-width="3" pathLength="100" stroke-dasharray="100 100" stroke-linecap="round" transform="rotate(-90 18 18)"/></svg><span class="chip-glyph hidden"></span></div><div><div class="nm">${p.name.split(' ')[0]}</div><div class="jb"></div><div class="mbar"><i></i></div></div>`;
  d.querySelector('.chipwrap').prepend(portrait);
  d.onclick = () => { select(p); R.cam.x = p.x + 0.5; R.cam.y = p.y + 0.5; };
  return d;
}
const bar = $('pawnbar');
sim.pawns.forEach((p, i) => { const d = makePawnCard(p, R.pawnFrames[i].portrait); bar.appendChild(d); p._card = d; });
function ensurePawnCards() {
  const bar = $('pawnbar');
  for (const p of sim.pawns) if (!p._card) {
    R.syncVisitorFrames();
    const fr = R.pawnFrames[p.id]; if (!fr) continue;
    const d = makePawnCard(p, fr.portrait); bar.appendChild(d); p._card = d;
  }
}
function greyPortrait(cv) {
  if (!cv || cv._greyed) return;
  try {
    const g = cv.getContext('2d'), d = g.getImageData(0, 0, cv.width, cv.height), a = d.data;
    for (let i = 0; i < a.length; i += 4) if (a[i + 3]) {
      const y = 0.299 * a[i] + 0.587 * a[i + 1] + 0.114 * a[i + 2];
      a[i] = Math.round((y * 0.72 + a[i] * 0.28) * 0.9 * 0.88 + 0x8E * 0.12);
      a[i + 1] = Math.round((y * 0.72 + a[i + 1] * 0.28) * 0.9 * 0.88 + 0x96 * 0.12);
      a[i + 2] = Math.round((y * 0.72 + a[i + 2] * 0.28) * 0.9 * 0.88 + 0x9A * 0.12);
    }
    g.putImageData(d, 0, 0); cv._greyed = true;
  } catch (e) { cv._greyed = true; }
}
function styleFallenCard(p) {
  const d = p._card; if (!d) return;
  d.classList.add('fallen'); d.classList.remove('downed', 'clock-red', 'clock-pulse', 'clock-paused', 'sel');
  d.querySelector('.chip-ring')?.classList.add('hidden');
  d.querySelector('.chip-glyph')?.classList.add('hidden');
  const day = p.diedDay || sim.day;
  const jb = d.querySelector('.jb'); if (jb) jb.textContent = 'Died · day ' + day;
  d.querySelector('.mbar')?.classList.add('hidden');
  const port = d.querySelector('canvas, img'); if (port) greyPortrait(port);
  d.onclick = () => {
    const c = (sim.corpses || []).find(x => x.pawnId === p.id);
    const gr = (sim.graves || []).find(x => x.corpseId === (c && c.id));
    const t = gr && (gr.dug || 0) >= 1 ? gr : c;
    if (t) { R.cam.x = (t.fx ?? t.x) + 0.5; R.cam.y = (t.fy ?? t.y) + 0.5; R.selTile = { x: t.x | 0, y: t.y | 0 }; R.selected = null; updateHUD(); }
  };
}
function ensureFallenCards() {
  for (const p of sim.fallen || []) {
    if (!chipStillShown(sim, p)) { if (p._card && p._card.parentNode) p._card.remove(); p._card = null; continue; }
    if (!p._card) {
      const fr = R.pawnFrames[p.id]; if (!fr) continue;
      const d = makePawnCard(p, fr.portrait); $('pawnbar').appendChild(d); p._card = d;
    }
    styleFallenCard(p);
  }
}
function clockJobText(p) {
  if (p.beingTended || p.beingCarried) return 'Tended · paused';
  if (p.deathClock == null) return 'Down · stable';
  const h = p.deathClock / 240;
  const label = p.deathCause === 'cold' ? 'Freezing' : 'Bleeding';
  if (h < 1) return label + ' · <1 h';
  return label + ' · ' + Math.max(1, Math.round(h)) + ' h';
}
function updateChip(p) {
  const d = p._card; if (!d) return;
  const ring = d.querySelector('.chip-ring'), drain = d.querySelector('.chip-drain'), glyph = d.querySelector('.chip-glyph');
  d.classList.toggle('downed', !!p.downed);
  d.classList.toggle('clock-paused', !!(p.beingTended || p.beingCarried));
  const dying = !!(p.downed && p.deathClock != null);
  const red = dying && p.deathClock <= 480;
  const pulse = dying && p.clockWarned >= 1 && p.deathClock > 480;
  d.classList.toggle('clock-red', red);
  d.classList.toggle('clock-pulse', pulse);
  if (!p.downed) { ring.classList.add('hidden'); glyph.classList.add('hidden'); return; }
  ring.classList.remove('hidden'); glyph.classList.remove('hidden');
  const full = p.deathClockFull || 1920, frac = p.deathClock == null ? 1 : Math.max(0, Math.min(1, p.deathClock / full));
  drain.setAttribute('stroke-dasharray', (frac * 100) + ' 100');
  drain.setAttribute('stroke', red ? '#C8553D' : (p.deathClock == null ? '#A8A390' : '#E0A646'));
  glyph.textContent = p.deathClock == null ? '–' : (p.deathCause === 'cold' ? '❄' : '●');
}
function moodCol(m) { return m > 0.5 ? '#8fd16a' : m > 0.3 ? '#e8c34a' : '#e0563f'; }
function select(p) { R.selected = p; R.selTile = null; updateHUD(); }
$('panel').addEventListener('click', e => { if (e.target.closest('.px')) { R.selected = null; R.selTile = null; updateHUD(); } });
document.querySelector('#toolbar [data-tool="colony"]')?.addEventListener('click', async e => { e.stopPropagation(); await saveNow('menu'); location.href = location.pathname + '?menu'; });
let shownLetters = loaded ? (sim.letters || []).length : 0, shownLogs = 0; if (loaded) loop.lastLog = (sim.logs || []).at(-1);
function causePhrase(c) { return c === 'cold' ? 'cold' : c === 'wounds' ? 'wounds' : 'blood loss'; }
function showLostScreen() {
  if (document.getElementById('lost-screen')) return;
  const root = document.createElement('div'); root.id = 'lost-screen';
  const first = 1, last = sim.day, days = last;
  const cards = (sim.memorial || []).map(m => {
    const fr = (m.look && makePawn(m.look, 64).portrait);
    return `<div class="lost-card"><canvas width="44" height="44" data-look="${m.pawnId || m.name}"></canvas><div><b>${m.name}</b><span>Died on day ${m.day} · ${causePhrase(m.cause)} · ${daysWithColony(m.daysInColony)}</span></div></div>`;
  }).join('');
  root.innerHTML = `<div class="lost-scrim"></div>
    <div class="lost-body">
      <canvas id="lost-embers" width="200" height="150"></canvas>
      <h1>The fire goes out.</h1>
      <p class="lost-name">${(sim.colonyName || '').replace(/[<>&]/g, c => ({'<':'&lt;','>':'&gt;','&':'&amp;'}[c]))}</p>
      <p class="lost-days">Day ${first} – Day ${last} · ${days} day${days === 1 ? '' : 's'}</p>
      <h2>REMEMBERED</h2>
      <div class="lost-list">${cards || '<p class="lost-empty">No one is remembered yet.</p>'}</div>
      <p class="lost-stay">Their graves stay on this map.</p>
      <button type="button" class="lost-new" data-act="new">New colony here</button>
      <button type="button" class="lost-load" data-act="load">Load a save</button>
      <button type="button" class="lost-watch" data-act="watch">Keep watching</button>
    </div>`;
  const letters = document.getElementById('letters'); if (letters) letters.classList.add('hidden');
  document.body.appendChild(root);
  paintEmbers(root.querySelector('#lost-embers'));
  audio.ember(true);
  root.querySelectorAll('.lost-card canvas').forEach((cv, i) => {
    const m = sim.memorial[i]; if (!m || !m.look) return;
    const p = makePawn(m.look, 64).portrait; const g = cv.getContext('2d');
    g.drawImage(p, 0, 0, 44, 44);
    try {
      const d = g.getImageData(0, 0, 44, 44), a = d.data;
      for (let k = 0; k < a.length; k += 4) if (a[k + 3]) {
        const y = 0.299 * a[k] + 0.587 * a[k + 1] + 0.114 * a[k + 2];
        a[k] = Math.round((y * 0.72 + a[k] * 0.28) * 0.9 * 0.88 + 0x8E * 0.12);
        a[k + 1] = Math.round((y * 0.72 + a[k + 1] * 0.28) * 0.9 * 0.88 + 0x96 * 0.12);
        a[k + 2] = Math.round((y * 0.72 + a[k + 2] * 0.28) * 0.9 * 0.88 + 0x9A * 0.12);
      }
      g.putImageData(d, 0, 0);
    } catch (e) {}
  });
  root.addEventListener('click', async ev => {
    const b = ev.target.closest('[data-act]'); if (!b) return;
    if (b.dataset.act === 'watch') { sim.watchingLost = true; audio.ember(false); root.remove(); const L = document.getElementById('letters'); if (L) L.classList.remove('hidden'); return; }
    if (b.dataset.act === 'load') { await saveNow('menu'); location.href = location.pathname + '?menu'; return; }
    if (b.dataset.act === 'new') {
      audio.ember(false); root.remove(); sim.watchingLost = true; const L = document.getElementById('letters'); if (L) { L.classList.remove('hidden'); L.innerHTML = ''; }
      const cols = await openCreator({ seed: sim.world.seed, colonyName: sim.colonyName });
      sim.restartHere(cols, cols.colonyName);
      R.pawnFrames = sim.pawns.map(p => makePawn(p.look, R.S));
      const bar = $('pawnbar'); bar.innerHTML = '';
      sim.pawns.forEach((p, i) => { const d = makePawnCard(p, R.pawnFrames[i].portrait); bar.appendChild(d); p._card = d; });
      speed = 1; acc = 0;
      document.querySelectorAll('#speed button[data-speed]').forEach(x => x.classList.toggle('on', +x.dataset.speed === 1));
      updateHUD();
    }
  });
}

function fmtTime(m) { const h = Math.floor(m % 1440 / 60), mm = Math.floor(m % 60); return String(h).padStart(2, '0') + ':' + String(mm).padStart(2, '0'); }
function updateHUD() {
  $('c-time').textContent = fmtTime(sim.minute); $('c-day').textContent = 'Day ' + sim.day + ' · ' + sim.seasonVals().name;
  const W = sim.weather; const D = sim.fogD();
  const wt = sim.snowing ? (W.rain > 0.6 ? 'Heavy snow' : 'Snow')
    : W.rain > 0.6 ? 'Heavy rain' : W.rain > 0.15 ? 'Rain'
    : D >= 0.62 ? 'Thick fog' : D >= 0.37 ? 'Fog' : D >= 0.12 ? 'Light fog'
    : W.cloud > 0.6 ? 'Overcast' : W.cloud > 0.3 ? 'Partly cloudy'
    : sim.daylight() > 0.05 ? 'Clear' : 'Clear night';
  $('c-weather').textContent = (sim.minute < sim.coldSnapUntil ? 'Cold snap · ' : '') + wt; $('c-temp').textContent = sim.outdoorTemp().toFixed(0) + '°C';
  ensurePawnCards();
  for (const p of sim.pawns) { if (!p._card) continue; p._card.classList.toggle('sel', p === R.selected); p._card.classList.toggle('watching', !!p.watch); p._card.querySelector('.jb').textContent = p.downed ? clockJobText(p) : p.jobName; const i = p._card.querySelector('.mbar i'); if (i) { i.style.width = (p.mood * 100) + '%'; i.style.background = moodCol(p.mood); } updateChip(p); }
  ensureFallenCards();
  if (sim.lost && !sim.watchingLost) showLostScreen();
  const rb = document.getElementById('rally-btn'); if (rb) rb.classList.toggle('on', !!(sim.rallying && sim.rallying()));
  const ab = document.getElementById('audio-btn'); if (ab) { ab.classList.toggle('muted', audio.mute); ab.textContent = audio.mute ? '🔇\uFE0E' : '🔊\uFE0E'; ab.title = audio.mute ? 'Sound is off' : 'Sound'; }
  const panel = $('panel'); const p = R.selected;
  if (p && p.kind) {
    const job = p.kind === 'trader' ? (p.st === 'trade' ? 'Ready to trade' : p.st === 'leave' ? 'Leaving' : 'Arriving') : p.kind === 'wanderer' ? (p.st === 'sit' ? 'Waiting' : p.st === 'leave' ? 'Leaving' : 'Approaching') : (p.downed ? 'Downed' : p.st === 'leave' ? 'Fleeing' : p.detected ? 'Raiding' : 'In the trees');
    const mercyBtn = p.kind === 'raider' && p.downed && !p.dead ? `<button type="button" id="panel-mercy" class="mn-btn" style="margin-top:8px;width:100%">Tend (mercy)</button>` : '';
    panel.innerHTML = `<button class="px" aria-label="Close">✕</button><h3>${p.kind === 'raider' ? 'Raider' : p.name}</h3><div class="sub">${job}</div>` + (p.kind === 'trader' && p.st === 'trade' ? `<button type="button" id="panel-trade" class="mn-btn" style="margin-top:8px;width:100%">Trade</button>` : '') + mercyBtn;
    panel.classList.remove('hidden');
    const tb = panel.querySelector('#panel-trade'); if (tb) tb.onclick = ev => { ev.stopPropagation(); openTrade(p); };
    const mb = panel.querySelector('#panel-mercy'); if (mb) mb.onclick = ev => { ev.stopPropagation(); if (sim.tendRaiderNow(p)) hint('Someone will tend the raider.'); else hint('No one can go right now.'); updateHUD(); };
  } else if (p) {
    const nb = (lbl, v, col) => `<div class="need"><span>${lbl}</span><div class="bar"><i style="width:${(v * 100).toFixed(0)}%;background:${col}"></i></div><span>${(v * 100).toFixed(0)}%</span></div>`;
    const th = [...p.thoughts].sort((a, b) => a.val - b.val).map(t => `<div><span>${t.label}</span><span class="${t.val >= 0 ? 'pos' : 'neg'}">${t.val > 0 ? '+' : ''}${t.val}</span></div>`).join('') || '<div><span>No strong feelings</span></div>';
    // v0.8 colonist panel: race, traits, skills with level + XP progress, then needs
    const sk = SKILL_KEYS.map(k => { const s = p.sk[k], pr = s.lvl >= MAX_LEVEL ? 1 : s.xp / xpNeed(s.lvl); return `<div class="skr"><span class="ic">${SKILLS[k].icon}</span><span class="nm">${SKILLS[k].label}</span><b>${s.lvl}</b><div class="lv"><i style="width:${s.lvl * 10}%"></i></div><div class="xp" title="XP to next level"><i style="width:${(pr * 100).toFixed(0)}%"></i></div></div>`; }).join('');
    const tr = (p.traits || []).map(t => `<span class="tchip" title="${TRAITS[t].desc}">${TRAITS[t].name}</span>`).join('');
    const cloakChip = p.cloak ? `<span class="tchip" title="Lowers cold threshold and adds +2 mood in chilly weather">🧥 Fur cloak</span>` : '';
    const totalHides = sim.world.items.reduce((sum, q) => sum + (q.alive && q.type === 'hide' ? q.count : 0), 0);
    const cloakBtn = !p.cloak && totalHides >= 2 ? `<button type="button" id="panel-cloak" class="mn-btn" style="margin-top:8px;width:100%">🧥 Craft fur cloak (2 hides)</button>` : '';
    const totalHerbs = sim.world.items.reduce((sum, q) => sum + (q.alive && q.type === 'herbs' ? q.count : 0), 0);
    const poulticeBtn = totalHerbs >= 2 ? `<button type="button" id="panel-poultice" class="mn-btn" style="margin-top:8px;width:100%">🌿 Craft poultice (2 herbs)</button>` : '';
    const rescueBtn = p.downed ? `<button type="button" id="panel-rescue" class="mn-btn" style="margin-top:8px;width:100%">Rescue now</button>` : '';
    const workBtn = `<button type="button" id="panel-work" class="mn-btn" style="margin-top:8px;width:100%">Work priorities</button>`;
    panel.innerHTML = `<button class="px" aria-label="Close">✕</button><h3>${p.name}</h3><div class="chips"><span class="rchip" title="${RACES[p.race].short}">${RACES[p.race].name}</span>${tr}${cloakChip}</div><div class="sub">${p.downed ? clockJobText(p) : p.jobName}${p.carry ? (p.carry.type === 'corpse' ? ' · carrying a body' : p.carry.type === 'person' ? ' · carrying someone' : (ITEM_INFO[p.carry.type] ? ' · carrying ' + p.carry.count + ' ' + ITEM_INFO[p.carry.type].name.toLowerCase() : '')) : ''} · feels ${sim.tempAt(p.tx, p.ty).toFixed(0)}°C${p.health < 1 ? ' · health ' + Math.round(p.health * 100) + '%' : ''}</div>` +
      `<div class="skills">${sk}</div><div class="needs2">` + nb('Mood', p.mood, moodCol(p.mood)) + nb('Food', p.food, '#d9a85a') + nb('Rest', p.rest, '#7fa8d9') + nb('Fun', p.joy, '#c89be0') + `</div><div class="thoughts">${th}</div>` + cloakBtn + poulticeBtn + workBtn + rescueBtn;
    panel.classList.remove('hidden');
    const cb = panel.querySelector('#panel-cloak'); if (cb) cb.onclick = ev => { ev.stopPropagation(); if (sim.craftFurCloak(p)) hint(p.name.split(' ')[0] + ' put on a warm fur cloak.'); updateHUD(); };
    const pb = panel.querySelector('#panel-poultice'); if (pb) pb.onclick = ev => { ev.stopPropagation(); if (sim.craftPoultice(p)) hint(p.name.split(' ')[0] + ' bound a healing poultice.'); updateHUD(); };
    const wb = panel.querySelector('#panel-work'); if (wb) wb.onclick = ev => { ev.stopPropagation(); openWork(p); };
    const rb = panel.querySelector('#panel-rescue'); if (rb) rb.onclick = ev => { ev.stopPropagation(); if (sim.rescueNow(p)) hint('Someone is on the way.'); else hint('No one can go right now.'); updateHUD(); };
  } else if (R.selTile) {
    const { x, y } = R.selTile, w = sim.world, i = w.idx(x, y), th = w.thing(x, y), it = w.item(x, y);
    let s = `<h3>${TERRAIN_INFO[w.terrain[i]].name}</h3><div class="sub">${x}, ${y} · ${sim.tempAt(x, y).toFixed(0)}°C${w.roof[i] ? ' · roofed' : ''}${w.zone[i] === 1 ? ' · stockpile' : w.zone[i] === 2 ? ' · potato field' : w.zone[i] === 3 ? ' · graveyard' : ''}</div>`;
    if (th) s += `<div>${th.kind === K.TREE ? ['Oak', 'Pine', 'Birch'][th.variant] + ' tree · ' + (th.growth * 100 | 0) + '% grown' : th.kind === K.BUSH ? 'Berry bush · berries ' + (th.berries * 100 | 0) + '%' : th.kind === K.CROP ? 'Potato plant · ' + (th.growth * 100 | 0) + '% grown' + (th.health < 1 ? ' · health ' + (th.health * 100 | 0) + '%' : '') : th.kind === K.BP ? 'Blueprint: ' + BUILD[th.build].name + ' · wood ' + th.have + '/' + th.need + (th.needS ? ' · granite ' + th.haveS + '/' + th.needS : '') : th.kind === K.BUTCHER ? 'Butcher spot' : th.kind === K.HEARTH ? 'Stone hearth' + (w.roof[w.idx(th.x, th.y)] ? ' · cooks ×1.3' : ' · needs a roof to cook') : th.kind === K.FIRE ? 'Campfire' + (th.cook ? ' · cook spot' : '') : th.kind === K.TABLE ? 'Table & stools · +3 mood when eating' : th.kind === K.CHEST ? 'Storage chest · slows spoilage' : th.kind === K.TORCH ? 'Lantern post · glows at night' : th.kind === K.HERB ? 'Wild herbs · ' + (((th.growth ?? 1) * 100) | 0) + '% grown (forage for poultices)' : th.kind === K.GRAVE ? 'Grave of ' + (th.name || 'the dead') : (th.kind === K.BED ? (th.fur ? 'Fur-lined bedroll · rest ×1.25' : 'Bedroll') : ['', '', '', 'Boulder', 'Wood wall', 'Door', 'Bedroll', 'Campfire'][th.kind])}</div>`;
    if (it) s += `<div>${it.count} × ${ITEM_INFO[it.type].name}${it.fresh != null ? ` · ${it.fresh < 0.25 ? 'going off' : 'fresh'} ${Math.round(it.fresh * 100)}%` : ''}</div>`;
    const body = (sim.corpses || []).find(c => !c.buried && !c.carried && c.x === x && c.y === y); if (body) s += `<div>${body.name}'s body</div>`;
    const pit = (sim.graves || []).find(g => g.x === x && g.y === y && (g.dug || 0) < 1 && g.dug > 0); if (pit) s += `<div>Open grave · ${Math.round((pit.dug || 0) * 100)}% dug</div>`;
    const hasHide = th && th.kind === K.BED && !th.fur && sim.world.items.some(q => q.alive && q.type === 'hide' && q.count > 0);
    if (hasHide) s += `<button type="button" id="panel-fur" class="mn-btn" style="margin-top:8px;width:100%">Line with deer hide (1)</button>`;
    panel.innerHTML = s; panel.classList.remove('hidden');
    const fb = panel.querySelector('#panel-fur'); if (fb) fb.onclick = ev => { ev.stopPropagation(); if (sim.lineBedWithHide(th)) hint('Bedroll lined with deer hide.'); updateHUD(); };
  } else panel.classList.add('hidden');
  document.body.classList.toggle('panel-open', !panel.classList.contains('hidden'));
  const L = sim.letters || []; while (shownLetters < L.length) { const l = L[shownLetters++]; const d = document.createElement('div'); d.className = 'letter ' + l.tone + (l.choice ? ' choice' : ''); d.innerHTML = `<b>${l.title}</b>${l.body}`; if (!l.choice) d.onclick = () => d.remove(); else {
    const row = document.createElement('div'); row.className = 'letter-acts';
    const ok = document.createElement('button'); ok.textContent = 'OK, join us';
    const no = document.createElement('button'); no.className = 'no'; no.textContent = 'They can go';
    ok.onclick = ev => { ev.stopPropagation(); const r = sim.visitors.acceptWanderer(l.vid); if (!r.ok) hint(r.why || 'They have gone.'); d.remove(); updateHUD(); };
    no.onclick = ev => { ev.stopPropagation(); sim.visitors.declineWanderer(l.vid); d.remove(); };
    row.append(ok, no); d.append(row);
  }
  if (l.jump != null && !l.choice) {
    const row = document.createElement('div'); row.className = 'letter-acts';
    const go = document.createElement('button'); go.textContent = 'Go to them'; go.onclick = ev => { ev.stopPropagation(); const q = sim.pawns.find(x => x.id === l.jump) || (sim.fallen || []).find(x => x.id === l.jump); if (q) { R.cam.x = q.x + 0.5; R.cam.y = q.y + 0.5; if (!q.dead) select(q); } };
    row.appendChild(go);
    if (l.rescue) { const rs = document.createElement('button'); rs.textContent = 'Rescue now'; rs.onclick = ev => { ev.stopPropagation(); const q = sim.pawns.find(x => x.id === l.jump); if (q && sim.rescueNow(q)) hint('Someone is on the way.'); d.remove(); }; row.appendChild(rs); }
    d.appendChild(row);
  }
  $('letters').prepend(d); if (!l.choice) setTimeout(() => d.remove(), 16000); if ((l.slow || l.pause || (sim.anyDeathClock && sim.anyDeathClock())) && speed > 1) { speed = 1; acc = 0; } if (l.pause) { speed = 0; acc = 0; saveNow('pause'); } document.querySelectorAll('#speed button[data-speed]').forEach(x => x.classList.toggle('on', +x.dataset.speed === speed)); }
  const G = sim.logs || []; const logEl = $('log'); if (G.length && G[G.length - 1] !== loop.lastLog) { loop.lastLog = G[G.length - 1]; const d = document.createElement('div'); d.textContent = loop.lastLog.msg; logEl.appendChild(d); while (logEl.children.length > 4) logEl.firstChild.remove(); setTimeout(() => d.remove(), 12000); }
}

// ---------------- input ----------------
const ptrs = new Map(); let gesture = null;
const tileAt = (sx, sy) => { const [wx, wy] = R.toWorld(sx, sy); return [Math.floor(wx), Math.floor(wy)]; };
const isRectTool = (t) => ['chop', 'forage', 'fish', 'mine', 'grow', 'stock', 'wall', 'grave', 'cancel'].includes(t);
const lerpV = (a, b, t) => a + (b - a) * t;
cv.addEventListener('pointerdown', e => {
  R.vel.x = R.vel.y = 0;
  cv.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY });
  if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; gesture = { type: 'pinch', d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, zoom: R.cam.zoom }; R.dragRect = null; return; }
  const panBtn = e.button === 1 || e.button === 2;
  gesture = { type: 'maybe', pan: panBtn || !isRectTool(R.tool), moved: false, t: performance.now() };
});
cv.addEventListener('pointermove', e => {
  const p = ptrs.get(e.pointerId); if (!p) return; const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
  if (!gesture) return;
  if (gesture.type === 'pinch' && ptrs.size >= 2) {
    const [a, b] = [...ptrs.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    const [wx, wy] = R.toWorld(gesture.mx, gesture.my); R.cam.zoom = gesture.zoom * d / gesture.d; R.clampCam();
    // keep the world point under the fingers' midpoint fixed, and pan with the midpoint
    R.cam.x = wx - (mx - R.vw / 2) / R.cam.zoom; R.cam.y = wy - (my - R.vh / 2) / R.cam.zoom; gesture.mx = mx; gesture.my = my; R.clampCam(); return;
  }
  if (!gesture.moved && Math.hypot(e.clientX - p.sx, e.clientY - p.sy) > 8) { gesture.moved = true; if (!gesture.pan) { const [x, y] = tileAt(p.sx, p.sy); R.dragRect = { x0: x, y0: y, x1: x, y1: y }; } }
  if (!gesture.moved) return;
  if (gesture.pan) { R.cam.x -= dx / R.cam.zoom; R.cam.y -= dy / R.cam.zoom; R.clampCam(); const now = performance.now(), dtm = Math.max(1, now - (gesture.lt || now - 16)); gesture.lt = now; gesture.vx = lerpV(gesture.vx || 0, -dx / R.cam.zoom * 16.6 / dtm, 0.5); gesture.vy = lerpV(gesture.vy || 0, -dy / R.cam.zoom * 16.6 / dtm, 0.5); }
  else if (R.dragRect) { const [x, y] = tileAt(e.clientX, e.clientY); R.dragRect.x1 = x; R.dragRect.y1 = y; }
});
const endPtr = e => {
  const p = ptrs.get(e.pointerId); ptrs.delete(e.pointerId); if (!p || !gesture) return;
  if (gesture.type === 'pinch') { if (ptrs.size === 0) gesture = null; else gesture = { type: 'maybe', pan: true, moved: true }; return; }
  if (!gesture.moved) tap(p.sx, p.sy);
  else if (gesture.pan && gesture.lt && performance.now() - gesture.lt < 80) { R.vel.x = gesture.vx || 0; R.vel.y = gesture.vy || 0; }
  else if (R.dragRect) { applyRect(R.dragRect); R.dragRect = null; }
  gesture = null;
};
cv.addEventListener('pointerup', endPtr); cv.addEventListener('pointercancel', endPtr);
cv.addEventListener('contextmenu', e => e.preventDefault());
cv.addEventListener('wheel', e => { e.preventDefault(); const [wx, wy] = R.toWorld(e.clientX, e.clientY); R.cam.zoom *= Math.exp(-e.deltaY * 0.0015); R.clampCam(); R.cam.x = wx - (e.clientX - R.vw / 2) / R.cam.zoom; R.cam.y = wy - (e.clientY - R.vh / 2) / R.cam.zoom; R.clampCam(); }, { passive: false });
const fogBtn = document.getElementById('fog-btn'); const toggleFog = () => { R.vision.enabled = !R.vision.enabled; fogBtn.classList.toggle('on', R.vision.enabled); };
if (fogBtn) { fogBtn.classList.toggle('on', R.vision.enabled); fogBtn.addEventListener('click', e => { e.stopPropagation(); toggleFog(); }); }
window.addEventListener('keydown', e => { if (e.key === 'v' || e.key === 'V') toggleFog(); if (e.key === ' ') { speed = speed ? 0 : 1; if (!speed) { acc = 0; saveNow('pause'); } } if (e.key >= '1' && e.key <= '3') speed = +e.key; if (speed > 1 && sim.anyDeathClock && sim.anyDeathClock()) speed = 1; document.querySelectorAll('#speed button[data-speed]').forEach(x => x.classList.toggle('on', +x.dataset.speed === speed)); });

function tap(sx, sy) {
  const [x, y] = tileAt(sx, sy); const w = sim.world; if (!w.inb(x, y)) return;
  if (R.tool === 'select') {
    const [wx, wy] = R.toWorld(sx, sy);
    const hit = sim.pawns.find(p => Math.hypot(p.x + 0.5 - wx, p.y + 0.2 - wy) < Math.max(0.7, 24 / R.cam.zoom));
    if (hit) return select(hit);
    const vis = visitorAt(wx, wy);
    if (vis) { if (vis.kind === 'trader' && vis.st === 'trade') return openTrade(vis); R.selected = vis; R.selTile = null; updateHUD(); hint(visitorHint(vis)); return; }
    const ao = animalAt(wx, wy); if (ao) { hint(animalHint(ao)); return; }
    if (R.selected) { sim.orderPawn(R.selected, x, y); hint(R.selected.name.split(' ')[0] + ': ' + R.selected.jobName.toLowerCase()); R.selected = null; R.selTile = { x, y }; return; }
    R.selTile = { x, y }; updateHUD(); return;
  }
  if (R.tool === 'hunt') { const [wx, wy] = R.toWorld(sx, sy), o = animalAt(wx, wy, 'deer');
    if (!o) { hint('Tap a deer you can see to mark its herd.'); return; }
    const h = sim.animals.toggleHunt(o); hint(h && h.hunt ? 'Herd marked for hunting. A free colonist will stalk it by daylight.' : 'Hunt called off.'); return; }
  if (R.tool === 'shelter') { sim.placeShelter(x - 2, y - 2); hint('Shelter blueprint placed. Colonists will haul wood and build it.'); return; }
  if (R.tool === 'bed') { sim.placeBlueprint('bed', x, y); return; }
  if (R.tool === 'butcher') { hint(sim.placeBlueprint('butcher', x, y) ? 'Butcher spot blueprint placed.' : 'No room for a butcher spot there (2 clear tiles).'); return; }
  if (R.tool === 'hearth') { hint(sim.placeBlueprint('hearth', x, y) ? (w.roof[w.idx(x, y)] ? 'Hearth blueprint placed.' : 'Hearth blueprint placed. It needs a roof over it to cook.') : 'No room for a hearth there (2 clear tiles).'); return; }
  if (R.tool === 'table') { hint(sim.placeBlueprint('table', x, y) ? 'Table & stools blueprint placed.' : 'No room for a table there (2 clear tiles).'); return; }
  if (R.tool === 'chest') { hint(sim.placeBlueprint('chest', x, y) ? 'Storage chest blueprint placed.' : 'No room for a chest there.'); return; }
  if (R.tool === 'torch') { hint(sim.placeBlueprint('torch', x, y) ? 'Lantern post blueprint placed.' : 'No room for a lantern post there.'); return; }
  applyRect({ x0: x, y0: y, x1: x, y1: y });
}
// v0.13 visitors: tap a visible trader to open the trade sheet
function visitorAt(wx, wy) {
  const V = sim.visitors; if (!V) return null; let best = null, bd = Math.max(0.7, 24 / R.cam.zoom);
  for (const v of V.list) { if (v.kind === 'pack' || v.gone) continue; if (R.vision && R.vision.at(v.x, v.y) < 0.08) continue; const d = Math.hypot(v.x - wx, v.y - 0.2 - wy); if (d < bd) { bd = d; best = v; } }
  return best;
}
function visitorHint(v) {
  if (v.kind === 'trader') return v.st === 'trade' ? (v.name.split(' ')[0] + ' is ready to trade.') : (v.name.split(' ')[0] + ' is walking in.');
  if (v.kind === 'wanderer') return v.name.split(' ')[0] + ' is waiting at the tree line.';
  return v.downed ? 'A raider is down.' : 'A raider!';
}
let tradeOffer = { buy: {}, sell: {} };
function openTrade(v) {
  R.selected = v; R.selTile = null; tradeOffer = { buy: {}, sell: {} };
  $('trade').classList.remove('hidden'); renderTrade(); updateHUD();
}
function closeTrade() { $('trade').classList.add('hidden'); if (R.selected && R.selected.kind) { R.selected = null; updateHUD(); } }
function tradeRow(type, have, into, side) {
  const n = tradeOffer[into][type] || 0, I = ITEM_INFO[type], mul = side === 'buy' ? SELL_MUL : BUY_MUL;
  const row = document.createElement('div'); row.className = 'trow';
  const lab = document.createElement('span'); lab.textContent = I.name + ' · ' + (I.value * mul).toFixed(1);
  const minus = document.createElement('button'); minus.textContent = '−'; minus.disabled = n <= 0;
  const qty = document.createElement('b'); qty.textContent = n ? n + '/' + have : String(have);
  const plus = document.createElement('button'); plus.textContent = '+'; plus.disabled = n >= have;
  minus.onclick = () => { tradeOffer[into][type] = Math.max(0, n - 1); if (!tradeOffer[into][type]) delete tradeOffer[into][type]; renderTrade(); };
  plus.onclick = () => { tradeOffer[into][type] = n + 1; renderTrade(); };
  row.append(lab, minus, qty, plus); return row;
}
function renderTrade() {
  const V = sim.visitors, tr = V.traderForTrade(); if (!tr) { closeTrade(); hint('The traders have gone.'); return; }
  $('trade-hint').textContent = (tr.name || 'The trader') + ' buys at 0.8× and sells at 1.25×. The deal has to balance.';
  const theirs = $('trade-theirs'), ours = $('trade-ours'); theirs.innerHTML = ''; ours.innerHTML = '';
  for (const t of ['meals', 'poultice', 'cloak']) if ((tr.stock[t] || 0) > 0) theirs.append(tradeRow(t, tr.stock[t], 'buy', 'buy'));
  const have = V.colonyStock();
  for (const t of Object.keys(have)) if (have[t] > 0) ours.append(tradeRow(t, have[t], 'sell', 'sell'));
  const val = V.dealValue(tradeOffer);
  $('trade-credit').textContent = val.credit.toFixed(1);
  $('trade-pay').textContent = val.pay.toFixed(1);
  const ok = $('trade-ok'); ok.disabled = !val.ok;
  $('trade-msg').textContent = !val.pay && !val.credit ? 'Tap + to add goods.' : val.ok ? 'The deal balances.' : 'Offer at least ' + val.pay.toFixed(1) + ' in goods they will buy.';
}
$('trade-x').onclick = closeTrade;
$('trade-ok').onclick = () => { const r = sim.visitors.applyDeal(tradeOffer); if (!r.ok) { $('trade-msg').textContent = r.why; return; } tradeOffer = { buy: {}, sell: {} }; renderTrade(); hint('A trade is struck.'); audio.ui('trade'); };
window.__openTrade = openTrade;
const WORK_META = [
  ['build', '🧱', 'Build'], ['grow', '🌱', 'Grow'], ['chop', '🪓', 'Chop'],
  ['forage', '🫐', 'Forage'], ['mine', '⛏', 'Mine'], ['hunt', '🏹', 'Hunt'],
  ['haul', '📦', 'Haul'], ['butcher', '🔪', 'Butcher'], ['cook', '♨', 'Cook'], ['fish', '🎣', 'Fish'],
];
const workEl = $('work'), workTabs = $('work-tabs'), workList = $('work-list');
let workPawnId = null;
function closeWork() { if (workEl) workEl.classList.add('hidden'); }
function renderWorkUI() {
  if (!workEl || workEl.classList.contains('hidden')) return;
  const pawns = sim.pawns.filter(p => !p.dead);
  if (!pawns.length) { closeWork(); return; }
  let p = pawns.find(q => q.id === workPawnId) || pawns[0];
  workPawnId = p.id;
  workTabs.innerHTML = pawns.map(q => `<button type="button" data-pid="${q.id}" class="${q.id === p.id ? 'on' : ''}">${q.name.split(' ')[0]}</button>`).join('');
  workTabs.querySelectorAll('button').forEach(b => b.onclick = ev => { ev.stopPropagation(); workPawnId = +b.dataset.pid; renderWorkUI(); });
  const order = p.work.filter(k => WORK_META.some(m => m[0] === k));
  const off = WORK_META.map(m => m[0]).filter(k => !order.includes(k));
  const metaOf = k => WORK_META.find(m => m[0] === k);
  const rows = [...order.map((k, idx) => ({ k, on: true, idx })), ...off.map(k => ({ k, on: false, idx: -1 }))];
  workList.innerHTML = rows.map(r => {
    const [, ic, nm] = metaOf(r.k);
    return `<div class="wk-row${r.on ? '' : ' off'}">` +
      `<button type="button" class="wk-tog" data-k="${r.k}">${r.on ? (r.idx + 1) : 'Off'}</button>` +
      `<span class="wk-lbl"><i>${ic}</i>${nm}</span>` +
      `<button type="button" class="wk-mv" data-k="${r.k}" data-d="-1"${!r.on || r.idx === 0 ? ' disabled' : ''} aria-label="Move ${nm} up">▲</button>` +
      `<button type="button" class="wk-mv" data-k="${r.k}" data-d="1"${!r.on || r.idx === order.length - 1 ? ' disabled' : ''} aria-label="Move ${nm} down">▼</button>` +
      `</div>`;
  }).join('');
  workList.querySelectorAll('.wk-tog').forEach(b => b.onclick = ev => {
    ev.stopPropagation(); const k = b.dataset.k;
    const i = p.work.indexOf(k);
    if (i >= 0) p.work.splice(i, 1); else p.work.push(k);
    renderWorkUI();
  });
  workList.querySelectorAll('.wk-mv').forEach(b => b.onclick = ev => {
    ev.stopPropagation(); const k = b.dataset.k, d = +b.dataset.d, i = p.work.indexOf(k);
    if (i < 0) return; const j = i + d; if (j < 0 || j >= p.work.length) return;
    [p.work[i], p.work[j]] = [p.work[j], p.work[i]];
    renderWorkUI();
  });
}
function openWork(p) {
  if (!workEl) return;
  closeTrade();
  workPawnId = p ? p.id : (R.selected && !R.selected.kind ? R.selected.id : (sim.pawns[0] && sim.pawns[0].id));
  workEl.classList.remove('hidden');
  renderWorkUI();
}
if ($('work-x')) $('work-x').onclick = closeWork;
if ($('work-btn')) $('work-btn').onclick = () => openWork();
{ // v0.19 #2: compact 2-row phone toolbar scroll hints
  const tb = $('toolbar'), bl = $('tb-left'), br = $('tb-right');
  const syncTb = () => { if (!tb) return; if (bl) bl.classList.toggle('off', tb.scrollLeft <= 2); if (br) br.classList.toggle('off', tb.scrollLeft + tb.clientWidth >= tb.scrollWidth - 2); };
  if (tb) { tb.addEventListener('scroll', syncTb, { passive: true }); window.addEventListener('resize', syncTb); setTimeout(syncTb, 120); }
  if (bl) bl.onclick = () => { if (tb) tb.scrollLeft = Math.max(0, tb.scrollLeft - 180); };
  if (br) br.onclick = () => { if (tb) tb.scrollLeft += 180; };
}
window.__openWork = openWork;


// v0.10: the animal under a tap (visible ones only; generous radius, they move)
function animalAt(wx, wy, kind) { let best = null, bd = Math.max(0.9, 30 / R.cam.zoom); for (const o of sim.critters.list) { if (o.kind === 'fox' || (kind && o.kind !== kind)) continue; if (R.vision && R.vision.at(o.x, o.y) < 0.08) continue; const d = Math.hypot(o.x - wx, o.y - 0.35 - wy); if (d < bd) { bd = d; best = o; } } return best; }
function animalHint(o) {
  if (o.kind === 'wolf') return o.hostile ? 'A wolf, hackles up. Keep colonists together and near the fire.' : 'A wolf, nosing about the edge of the light.';
  const h = sim.animals.herdOf(o), what = o.stag ? 'A stag' : 'A doe', doing = o.st === 'flee' ? 'bolting' : o.lie ? 'bedded down' : o.st === 'graze' ? 'grazing' : 'moving';
  return `${what}, ${doing}.` + (h && h.hunt ? ' Its herd is marked for hunting.' : ' Pick Hunt and tap it to mark the herd.');
}
function applyRect(r) {
  const w = sim.world, xa = Math.max(0, Math.min(r.x0, r.x1)), xb = Math.min(w.W - 1, Math.max(r.x0, r.x1)), ya = Math.max(0, Math.min(r.y0, r.y1)), yb = Math.min(w.H - 1, Math.max(r.y0, r.y1));
  let n = 0;
  for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
    const i = w.idx(x, y), th = w.thing(x, y), t = w.terrain[i];
    switch (R.tool) {
      case 'chop': if (th && th.kind === K.TREE) { w.desig[i] = 1; n++; } break;
      case 'forage': if (th && (th.kind === K.BUSH || th.kind === K.HERB)) { w.desig[i] = 3; n++; } break;
      case 'fish': { const nearW = [[1,0],[-1,0],[0,1],[0,-1]].some(([ox,oy]) => w.inb(x+ox,y+oy) && (w.terrain[w.idx(x+ox,y+oy)] === T.SHALLOW || w.terrain[w.idx(x+ox,y+oy)] === T.DEEP)); const nearB = [[1,0],[-1,0],[0,1],[0,-1]].some(([ox,oy]) => w.inb(x+ox,y+oy) && w.walkable(x+ox,y+oy) && w.terrain[w.idx(x+ox,y+oy)] > T.SHALLOW); if ((t === T.SHALLOW && nearB) || (t > T.SHALLOW && w.walkable(x, y) && nearW)) { w.desig[i] = 4; n++; } } break;
      case 'mine': if (t === T.ROCK) { w.desig[i] = 2; n++; } break;
      case 'grow': if (TERRAIN_INFO[t].fertile >= 0.5 && w.walkable(x, y) && (!th || th.kind === K.CROP) && w.zone[i] !== 2) { w.zone[i] = 2; w.markDirty(x, y); n++; } break;
      case 'stock': if (w.walkable(x, y) && t > T.SHALLOW) { w.zone[i] = 1; w.markDirty(x, y); for (const [ox,oy] of [[1,0],[-1,0],[0,1],[0,-1]]) if (w.inb(x+ox,y+oy)) w.markDirty(x+ox,y+oy); n++; } break;
      case 'grave': if (w.walkable(x, y) && t > T.SHALLOW) { w.zone[i] = 3; n++; } break;
      case 'wall': if (x === xa || x === xb || y === ya || y === yb) { if (sim.placeBlueprint('wall', x, y)) n++; } break;
      case 'cancel': w.desig[i] = 0; if (w.zone[i] === 2) w.markDirty(x, y); w.zone[i] = 0; if (th && th.kind === K.BP) { if (th.have) w.addItem('wood', x, y, th.have); if (th.haveS) w.addItem('stone', x, y, th.haveS); w.removeThing(th); } sim.pendingBP = sim.pendingBP.filter(b => b.x !== x || b.y !== y); n++; break;
    }
  }
  if (n) hint(`${n} tile${n > 1 ? 's' : ''} updated`);
}

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
