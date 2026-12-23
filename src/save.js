// Save / load (v0.9). A save is one plain JSON object, gzip'd when the browser can (CompressionStream), kept in IndexedDB
// (localStorage fallback). It holds the whole colony: world grid changes, things and items, colonists with their exact
// job progress (p.js, see the jobs in sim.js), clock, weather, storyteller, critters, hearing, watch cooldowns, the
// colony log and every RNG stream position, so a loaded game continues tick-for-tick like one that never stopped.
// Render-side extras: the fog-of-war memory (vision.seen, 8-bit).
// Versioned: SAVE_VERSION + MIGRATE[v] (v -> v+1). Later systems (sim/animals.md, food.md, seasons.md, visitors.md,
// health.md) get their own optional section in `ext` (ext.animals, ext.food, ext.seasons, ext.visitors, ext.health):
// a loader that doesn't know a section keeps it untouched, and a save without one just means "not started yet".
import { Sim, withHunt, withFood, withFish } from './sim.js';
import { derive } from './people.js';
import { storySave, storyLoad } from './storyteller.js';

export const SAVE_VERSION = 8;
export const EXT_SECTIONS = ['animals', 'food', 'seasons', 'visitors', 'health']; // all filled as of v0.14
const MIGRATE = {
  // v0.9 -> v0.10: pawns gain the health stub + hunting (sim/animals.md, health.md §11); animals come from the fresh world
  1: d => { for (const p of d.pawns) { Object.assign(p, { health: 1, injuries: [], downed: false, fight: null, huntNext: 0, stalking: false, ...p }); p.work = withHunt(p.work || []); } d.v = 2; return d; },
  // v0.10 -> v0.11 (sim/food.md): Butcher + Cook join every work list after Hauling; an empty food section (every food
  // stack starts fresh, nothing cooked yet, no cards). Carcasses and raw meat carry over as they are.
  2: d => { for (const p of d.pawns) p.work = withFood(p.work || []); d.ext = d.ext || {}; d.ext.food = d.ext.food || { fresh: [], first: {}, cards: [], cardSeq: 0 }; d.v = 3; return d; },
  // v0.11 -> v0.12 (sim/seasons.md §8): snow, first-snow flag, heat-wave timing, the day's fog roll. Season comes from day.
  3: d => {
    d.ext = d.ext || {};
    d.ext.seasons = d.ext.seasons || { snowCover: 0, firstSnowYear: -1, firstSnowOn: false, heatWaveUntil: -1, fogDay: 0, letters: {} };
    if (d.sim && d.sim.weather && d.sim.weather.fog == null) d.sim.weather.fog = 0;
    d.v = 4; return d;
  },
  // v0.12 -> v0.13 (sim/visitors.md §6): empty visitors list, storyteller tension, the first-trader / wanderer schedule.
  4: d => {
    d.ext = d.ext || {};
    const m = (d.sim && d.sim.minute) || 390;
    const tomorrow10 = Math.floor(m / 1440) * 1440 + 1440 + 10 * 60;
    const nextTrader = m < 2040 ? 2040 : tomorrow10;
    const nextWander = m < 4 * 1440 + 8 * 60 ? 4 * 1440 + 8 * 60 : tomorrow10;
    d.ext.visitors = d.ext.visitors || { rng: 0, nextId: 1, nextTrader, nextWander, wanderJittered: true, party: 0, list: [], story: { tension: 0, lastBad: -1e9, lastRaid: -1e9, storyKey: '', rng: 0 } };
    d.v = 5; return d;
  },
  // v0.13 -> v0.14 (sim/health.md §11): death-clock fields, corpses, graves, memorial, colonyName.
  5: d => {
    d.ext = d.ext || {};
    for (const p of (d.pawns || [])) {
      if (p.joinedDay == null) p.joinedDay = 1;
      if (p.exposure == null) p.exposure = 0;
      if (p.deathClock === undefined) p.deathClock = null;
      if (p.deathClockFull === undefined) p.deathClockFull = null;
      if (p.deathCause === undefined) p.deathCause = null;
      if (p.clockWarned == null) p.clockWarned = 0;
      if (p.downedAt == null) p.downedAt = 0;
      if (p.beingTended == null) p.beingTended = false;
      if (p.beingCarried == null) p.beingCarried = false;
    }
    d.ext.health = d.ext.health || { corpses: [], graves: [], memorial: [], fallen: [], colonyName: '', nextCorpseId: 1, nextGraveId: 1, lost: false };
    d.v = 6; return d;
  },
  // v0.16 -> v0.17: hides as items and optional fur-lined bedrolls (th.fur); all fields default cleanly
  6: d => { d.v = 7; return d; },
  // v0.17 -> v0.18: cooking skill (p.sk.cook) and optional meal quality (it.qual)
  7: d => { for (const p of (d.pawns || [])) { p.sk = p.sk || {}; if (!p.sk.cook) p.sk.cook = { lvl: 0, xp: 0 }; if (p.work && !p.workRaw) p.work = withFish(p.work); } d.v = 8; return d; },
};
export function migrate(d) {
  if (!d || d.game !== 'colony-world') throw new Error('not a Colony World save');
  while (d.v < SAVE_VERSION) { const f = MIGRATE[d.v]; if (!f) throw new Error('no migration from save v' + d.v); d = f(d); }
  if (d.v > SAVE_VERSION) throw new Error('save is from a newer version (v' + d.v + ')');
  d.ext = d.ext || {}; return d;
}

// ---- compact typed arrays: run-length [value, count, ...] (the grids are mostly flat) ----
export function rle(a) { const out = []; let v = a[0], n = 0; for (let i = 0; i < a.length; i++) { if (a[i] === v) n++; else { out.push(v, n); v = a[i]; n = 1; } } out.push(v, n); return out; }
export function unrle(r, a) { let k = 0; for (let j = 0; j < r.length; j += 2) { a.fill(r[j], k, k + r[j + 1]); k += r[j + 1]; } return a; }

const PAWN_SKIP = new Set(['job', 'bed', 'watch', 'px', 'py']);  // plus any '_' key (render-side handles such as p._card)
const ref = (sim, o) => !o ? null : sim.pawns.includes(o) ? { p: o.id } : sim.critters.list.includes(o) ? { c: o.id } : (sim.visitors && sim.visitors.list.includes(o)) ? { v: o.id } : null;
const deref = (sim, r) => !r ? null : r.p != null ? sim.pawns[r.p] : r.c != null ? sim.critters.list.find(o => o.id === r.c) || null : r.v != null ? sim.visitors.find(r.v) : null;


function seasonSave(sim) {
  return { snowCover: sim.snowCover || 0, firstSnowYear: sim.firstSnowYear ?? -1, firstSnowOn: !!sim.firstSnowOn, heatWaveUntil: sim.heatWaveUntil ?? -1, fogDay: sim._fogDay || 0, letters: { ...(sim._letterYear || {}) } };
}
function seasonLoad(sim, se) {
  const s = se || {};
  sim.snowCover = s.snowCover || 0; sim.firstSnowYear = s.firstSnowYear ?? -1; sim.firstSnowOn = !!s.firstSnowOn;
  sim.heatWaveUntil = s.heatWaveUntil ?? sim.heatWaveUntil ?? -1; sim._fogDay = s.fogDay || 0; sim._letterYear = { ...(s.letters || {}) };
  sim._svHour = -1;
}
function visitorsSave(sim) {
  return { ...(sim.visitors ? sim.visitors.save() : {}), story: storySave(sim), wealth: sim.wealth || 0 };
}
function visitorsLoad(sim, d) {
  if (!d) return;
  if (sim.visitors && d.rng != null) sim.visitors.load(d);
  storyLoad(sim, d.story);
  if (d.wealth != null) sim.wealth = d.wealth;
}
function healthSave(sim) {
  const fall = (sim.fallen || []).map(p => structuredClone({ id: p.id, name: p.name, race: p.race, look: p.look, diedAt: p.diedAt, diedDay: p.diedDay, thoughts: p.thoughts }));
  return {
    corpses: structuredClone(sim.corpses || []),
    graves: structuredClone(sim.graves || []),
    memorial: structuredClone(sim.memorial || []),
    fallen: fall,
    colonyName: sim.colonyName || '',
    nextCorpseId: sim.nextCorpseId || 1,
    nextGraveId: sim.nextGraveId || 1,
    lost: !!sim.lost,
    watchingLost: !!sim.watchingLost,
  };
}
function healthLoad(sim, d) {
  const h = d || {};
  sim.corpses = structuredClone(h.corpses || []);
  sim.graves = structuredClone(h.graves || []);
  sim.memorial = structuredClone(h.memorial || []);
  sim.fallen = structuredClone(h.fallen || []);
  sim.colonyName = (h.colonyName && String(h.colonyName).trim().slice(0, 24)) || sim.colonyName || sim.defaultColonyName();
  sim.nextCorpseId = h.nextCorpseId || 1;
  sim.nextGraveId = h.nextGraveId || 1;
  sim.lost = !!h.lost;
  sim.watchingLost = !!h.watchingLost;
  for (const p of sim.pawns) {
    if (p.joinedDay == null) p.joinedDay = 1;
    if (p.exposure == null) p.exposure = 0;
    if (p.deathClock === undefined) p.deathClock = null;
  }
}

// Snapshot at a tick boundary. Synchronous: it must see one consistent tick. Cheap (copies, no stringify).
export function snapshot(sim, R = null) {
  const w = sim.world;
  const thing = t => { const o = { ...t }; delete o.id; return o; }; // dead ones too: a saved job may still point at one
  const pawn = p => { const o = {}; for (const k in p) if (!PAWN_SKIP.has(k) && k[0] !== '_') o[k] = p[k]; o.bed = p.bed ? p.bed.id : null; if (p.watch) { const { o: _o, ...wt } = p.watch; o.watch = wt; } return structuredClone(o); };
  return {
    game: 'colony-world', v: SAVE_VERSION, app: 'v0.18', seed: w.seed, savedAt: Date.now(),
    sim: { minute: sim.minute, rng: sim.rng.state(), weather: { ...sim.weather }, wetness: sim.wetness, wind: sim.wind, coldSnapUntil: sim.coldSnapUntil, heatWaveUntil: sim.heatWaveUntil, events: [...sim.events], nextEvent: sim.nextEvent,
      res: [...sim.res], pathBudget: sim.pathBudget, pendingBP: structuredClone(sim.pendingBP), stats: { ...sim.stats, expanded: sim.pf.expanded }, levelUps: structuredClone(sim.levelUps), levelSeq: sim.levelSeq || 0, sightLogNext: sim.sightLogNext || 0,
      logs: structuredClone(sim.logs || []), letters: structuredClone(sim.letters || []) },
    world: { rng: w.rng.state(), terrain: w.terrain.slice(), wear: w.wear.slice(), path: w.path.slice(), zone: w.zone.slice(), roof: w.roof.slice(), desig: w.desig.slice(), thingAt: w.thingAt.slice(), itemAt: w.itemAt.slice(),
      stumps: [...w.stumps], dirtyStamp: w.dirtyStamp || 0, things: w.things.map(thing), items: w.items.map(it => it.alive ? [it.type, it.x, it.y, it.count] : [it.type, it.x, it.y, it.count, 0]) },
    pawns: sim.pawns.map(pawn),
    critters: { rng: sim.critters.rng.state(), lureRng: sim.critters.lureRng.state(), lureOn: sim.critters.lureOn,
      list: sim.critters.list.map(o => { const { trail, lure, ...c } = o; return { ...c, lure: lure ? { ...lure, src: ref(sim, lure.src) } : null }; }) },
    hearing: { sounds: sim.hearing.sounds.map(q => ({ ...q, src: ref(sim, q.src) })), extra: sim.hearing.extra.map(q => ({ ...q, src: ref(sim, q.src) })), carry: [...sim.hearing.carry], hush: sim.hearing.hush },
    watch: { next: [...sim.watch.next], campNext: sim.watch.campNext, on: sim.watch.on },
    fog: R && R.vision ? R.vision.seen.slice() : null, // raw copies here; pack() turns grids + fog into RLE later
    ext: { ...structuredClone(sim.ext || {}), animals: sim.animals.save(), food: sim.foodSave(), seasons: seasonSave(sim), visitors: visitorsSave(sim), health: healthSave(sim) },
  };
}
// Turn the raw typed-array copies into compact RLE (fog quantised to 8 bits). Idempotent. Kept out of snapshot()
// so the synchronous part of a save stays small; encode() runs it in its own slice.
export function pack(d) {
  for (const k in d.world) if (ArrayBuffer.isView(d.world[k])) d.world[k] = rle(d.world[k]);
  if (d.fog && ArrayBuffer.isView(d.fog)) d.fog = quant(d.fog);
  return d;
}
function quant(f) { const u = new Uint8Array(f.length); for (let i = 0; i < f.length; i++) u[i] = Math.round(f[i] * 255); return rle(u); }
export function restoreFog(d, vision) { if (!d.fog || !vision) return; const u = unrle(d.fog, new Uint8Array(vision.seen.length)); for (let i = 0; i < u.length; i++) vision.seen[i] = u[i] / 255; }

// Build a running Sim from a save. Generation is deterministic from the seed, so we regenerate and then overwrite
// everything that can change.
export function restore(d0) {
  const d = migrate(d0), S = d.sim;
  const sim = new Sim(d.seed, { colonists: d.pawns.map(p => ({ name: p.name, race: p.race, traits: p.traits, look: p.look, points: {}, work: p.work, workRaw: true })) });
  const w = sim.world;
  w.rng.setState(d.world.rng);
  for (const k of ['terrain', 'wear', 'path', 'zone', 'roof', 'desig', 'thingAt', 'itemAt']) unrle(d.world[k], w[k]);
  w.stumps = new Set(d.world.stumps); w.dirtyStamp = d.world.dirtyStamp;
  w.things = d.world.things.map((t, i) => ({ ...t, id: i }));
  w.items = d.world.items.map((it, i) => ({ id: i, type: it[0], x: it[1], y: it[2], count: it[3], alive: it.length < 5 }));
  w.computeShade(0, 0, w.W - 1, w.H - 1); w.markAllDirty();
  sim.minute = S.minute; sim.rng.setState(S.rng); Object.assign(sim.weather, S.weather); sim.wetness = S.wetness; sim.wind = S.wind; sim.coldSnapUntil = S.coldSnapUntil; sim.heatWaveUntil = S.heatWaveUntil ?? -1;
  sim.events = S.events; sim.nextEvent = S.nextEvent; sim.res = new Map(S.res); sim.pathBudget = S.pathBudget; sim.pendingBP = S.pendingBP;
  const { expanded, ...stats } = S.stats; sim.stats = stats; sim.pf.expanded = expanded || 0;
  sim.levelUps = S.levelUps; sim.sightLogNext = S.sightLogNext || 0; sim.levelSeq = S.levelSeq; sim.logs = S.logs; sim.letters = S.letters; sim.fx = [];
  sim.pawns = d.pawns.map(o => { const p = { ...o }; p.bed = o.bed != null ? w.things[o.bed] : null; p.watch = null; p.job = null; return derive(p); });
  const C = sim.critters; C.rng.setState(d.critters.rng); C.lureRng.setState(d.critters.lureRng); C.lureOn = d.critters.lureOn;
  const fresh = C.list.filter(o => o.kind !== 'fox'); C.list = d.critters.list.map(o => ({ ...o }));
  sim.foodLoad(d.ext.food); // no food section (an older save): every stack starts fresh
  seasonLoad(sim, d.ext.seasons); // v0.12; defaults from MIGRATE[3] on a v0.11 save
  visitorsLoad(sim, d.ext.visitors); // v0.13; defaults from MIGRATE[4] on a v0.12 save
  healthLoad(sim, d.ext.health); // v0.14; defaults from MIGRATE[5] on a v0.13 save
  if (d.ext.animals) sim.animals.load(d.ext.animals); else C.list.push(...fresh); // a v0.9 save: keep the freshly generated herds
  for (const o of C.list) if (o.lure) o.lure.src = deref(sim, o.lure.src);
  d.pawns.forEach((o, i) => { const p = sim.pawns[i]; if (o.watch) p.watch = { ...o.watch, o: C.list.find(c => c.id === o.watch.oid) }; if (p.js) p.job = sim.resumeJob(p); });
  const H = sim.hearing; H.sounds = d.hearing.sounds.map(q => ({ ...q, src: deref(sim, q.src) })); H.extra = d.hearing.extra.map(q => ({ ...q, src: deref(sim, q.src) })); H.carry = new Map(d.hearing.carry); H.hush = d.hearing.hush;
  sim.watch.next = new Map(d.watch.next); sim.watch.campNext = d.watch.campNext; sim.watch.on = d.watch.on;
  sim.ext = d.ext; delete sim.ext.animals; delete sim.ext.food; delete sim.ext.seasons; delete sim.ext.visitors; delete sim.ext.health; // reserved sections for later systems, kept as-is
  return sim;
}

// ---- bytes: JSON, gzip'd when available ----
// Encoding is sliced so no piece blocks the main thread for long on a phone: pack, then one JSON section at a
// time (yielding to a frame whenever ~3 ms is spent), then gzip (streamed). Node (tests) just runs straight through.
const yieldFrame = () => new Promise(r => typeof requestAnimationFrame === 'function' && typeof document !== 'undefined' && document.visibilityState === 'visible' ? requestAnimationFrame(() => setTimeout(r, 0)) : setTimeout(r, 0));
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
export async function encode(d, opt = {}) {
  const sliced = opt.sliced; let t = now();
  opt.maxSlice = 0; const gap = async (force, at) => { const dt = now() - t; if (sliced && (force || dt > 2)) { if (dt > opt.maxSlice) { opt.maxSlice = dt; opt.maxAt = at; } await yieldFrame(); t = now(); } };
  for (const k in d.world) if (ArrayBuffer.isView(d.world[k])) { d.world[k] = rle(d.world[k]); await gap(false, 'pack'); }
  pack(d); await gap(false, 'pack'); // the fog
  const parts = [];
  for (const k in d) {
    const v = d[k];
    if (k === 'world' && v && v.things) { // the biggest section: things in batches
      const head = { ...v }; delete head.things; const hj = JSON.stringify(head); const tp = [];
      for (let i = 0; i < v.things.length; i += 150) { tp.push(v.things.slice(i, i + 150).map(x => JSON.stringify(x)).join(',')); await gap(false, 'things'); }
      parts.push(JSON.stringify(k) + ':' + hj.slice(0, -1) + (hj.length > 2 ? ',' : '') + '"things":[' + tp.join(',') + ']}');
    } else if (v !== undefined) parts.push(JSON.stringify(k) + ':' + JSON.stringify(v));
    await gap();
  }
  const json = '{' + parts.join(',') + '}';
  await gap(true, 'join');
  if (typeof CompressionStream === 'undefined') return { z: false, data: json, raw: json.length };
  // gzip in 8 KB pieces (one big write blocks ~11 ms on a 4x-slowed phone CPU), a frame between pieces when sliced
  const cs = new CompressionStream('gzip'), out = new Response(cs.readable).arrayBuffer(), wr = cs.writable.getWriter(), bytes = new TextEncoder().encode(json);
  for (let i = 0; i < bytes.length; i += 8192) { await wr.write(bytes.subarray(i, i + 8192)); if (sliced) await gap(true, 'gzip'); }
  await wr.close();
  return { z: true, data: new Uint8Array(await out), raw: json.length };
}
export async function decode(e) {
  if (!e.z) return JSON.parse(e.data);
  const txt = await new Response(new Blob([e.data]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
  return JSON.parse(txt);
}

// ---- slots: IndexedDB (localStorage fallback) ----
export const SLOTS = 3;
const DB = 'colony-world', STORE = 'saves';
let dbp = null;
function db() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => { if (typeof indexedDB === 'undefined') return rej(new Error('no indexedDB'));
    // a page being unloaded (or kept in the back/forward cache) can hold the open; don't wait on it forever:
    // after 2 s give up and use localStorage for this session
    const to = setTimeout(() => { dbp = null; rej(new Error('indexedDB open timed out')); }, 2000);
    const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => { clearTimeout(to); const d = r.result; d.onversionchange = () => { d.close(); dbp = null; }; res(d); }; r.onerror = () => { clearTimeout(to); dbp = null; rej(r.error); }; r.onblocked = () => {}; });
  return dbp;
}
// every transaction gives up after 2 s (a page frozen mid-write in the back/forward cache can hold the store)
const tx = (mode, f) => db().then(d => new Promise((res, rej) => { const to = setTimeout(() => rej(new Error('indexedDB transaction timed out')), 2000); const t = d.transaction(STORE, mode), s = t.objectStore(STORE); const r = f(s); t.oncomplete = () => { clearTimeout(to); res(r && r.result); }; t.onerror = () => { clearTimeout(to); rej(t.error); }; }));
const lsKey = slot => 'cw.save.' + slot;
const b64 = u => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const putLS = (slot, rec) => localStorage.setItem(lsKey(slot), JSON.stringify({ ...rec, data: rec.z ? b64(rec.data) : rec.data }));
export async function putSlot(slot, rec) {
  try { await tx('readwrite', s => s.put(rec, slot)); try { localStorage.removeItem(lsKey(slot)); } catch (e) {} } // IDB copy is now the newest
  catch (e) { putLS(slot, rec); }
}
// Leaving the page (pagehide / tab hidden): nothing async is guaranteed to finish, so write plain JSON to localStorage
// synchronously. getSlot() returns whichever copy (IndexedDB or localStorage) was saved last.
export function encodeSync(d) { pack(d); const json = JSON.stringify(d); return { z: false, data: json, raw: json.length }; }
export function putSlotSync(slot, rec) { try { putLS(slot, rec); return true; } catch (e) { return false; } }
export async function getSlot(slot) {
  let a = null; try { a = await tx('readonly', s => s.get(slot)); } catch (e) {}
  let b = null; try { const t = localStorage.getItem(lsKey(slot)); if (t) { b = JSON.parse(t); if (b.z) b.data = unb64(b.data); } } catch (e) {}
  return !a ? b : !b ? a : ((b.meta && b.meta.savedAt) || 0) > ((a.meta && a.meta.savedAt) || 0) ? b : a;
}
export async function deleteSlot(slot) { try { await tx('readwrite', s => s.delete(slot)); } catch (e) {} localStorage.removeItem(lsKey(slot)); }
export async function listSlots() { const out = []; for (let i = 1; i <= SLOTS; i++) { const r = await getSlot(i); out.push(r ? { slot: i, meta: r.meta } : { slot: i, meta: null }); } return out; }
export const season = day => 'Spring'; // seasons.md not built yet; the season will come from the day
export function metaOf(sim, bytes) {
  return { day: sim.day, minute: sim.minute, season: season(sim.day), savedAt: Date.now(), bytes, seed: sim.world.seed,
    colonists: sim.pawns.map(p => ({ name: p.name, race: p.race, look: p.look })) };
}
