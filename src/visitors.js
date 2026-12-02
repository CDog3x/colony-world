// Visitors (v0.13, sim/visitors.md): traders, wanderers and raiders. Own RNG stream, cap 4 on the map.
// They share the PATHS_PER_TICK budget, at most one A* per visitor per 2 game hours, plus steering near the goal.
// Fog of war is render-only: a visitor is drawn only where colonists can see.
import { mulberry32, clamp } from './noise.js';
import { ITEM, ITEM_INFO, FOOD_DAY } from './world.js';
import { RACES, RACE_KEYS, randomName, randomTraits, randomPoints, randomLook, startLevels, workOrder, raceLook } from './people.js';
import { visitorLook } from './visitorart.js';
import { bumpTension } from './storyteller.js';
import { hearRange } from './hearing.js';
import { healthFields, clockTick, hourTick } from './health.js';

export const VISITOR_CAP = 4, COLONY_CAP = 5;
export const BUY_MUL = 0.8, SELL_MUL = 1.25; // trader buys at 0.8×, sells at 1.25×
export const TRADE_KINDS = ['meals', 'poultice', 'cloak'];
export const TRADER_BUYS = new Set(['wood', 'stone', 'berries', 'potatoes', 'meat', 'meal_simple', 'stew', 'meals', 'carcass']);
const PATH_GAP = 120; // game minutes between A* searches per visitor
const N8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]];

const pick = (a, r) => a[Math.floor(r() * a.length)];
const raceOf = (r, weights) => {
  if (!weights) return pick(RACE_KEYS, r);
  let x = r(), acc = 0; for (const [k, w] of weights) { acc += w; if (x < acc) return k; }
  return weights[weights.length - 1][0];
};

export class Visitors {
  constructor(sim, seed) {
    this.sim = sim; this.rng = mulberry32(seed * 241 + 47);
    this.list = []; this.nextId = 1;
    this.nextTrader = 1 * 1440 + 10 * 60; // first visit: day 2, 10:00
    this.nextWander = 4 * 1440 + 8 * 60;  // earliest day 5, morning; jittered on first roll
    this.wanderJittered = false;
    this.party = 0;
  }
  room(n = 1) { return this.list.length + n <= VISITOR_CAP; }
  living(kind) { return this.list.filter(v => v.kind === kind && !v.gone); }
  find(id) { return this.list.find(v => v.id === id); }

  // ---- scheduling hooks for the storyteller ----
  fixedDue(slot) {
    if (slot !== 'day') return false;
    const day = Math.floor(this.nextTrader / 1440) + 1;
    return this.sim.day === day;
  }
  wanderDue() {
    const s = this.sim; if (s.day < 5) return false; if (this.living('wanderer').length) return false;
    if (!this.room(1)) return false; return s.minute >= this.nextWander;
  }
  canRaid() { return this.sim.day >= 12 && (this.sim.wealth || 0) >= 400 && this.room(1); }

  // ---- spawn helpers ----
  edgeTile(preferForest, toward) {
    const w = this.sim.world, r = this.rng, cands = [];
    const push = (x, y) => { if (w.inb(x, y) && w.walkable(x, y)) cands.push([x, y]); };
    for (let i = 0; i < w.W; i++) { push(i, 1); push(i, w.H - 2); }
    for (let i = 0; i < w.H; i++) { push(1, i); push(w.W - 2, i); }
    if (!cands.length) return [1, 1];
    if (preferForest && toward) {
      let best = cands[0], bs = -1;
      for (const [x, y] of cands) {
        const cover = this.forestToward(x, y, toward[0], toward[1]);
        if (cover > bs) { bs = cover; best = [x, y]; }
      }
      return best;
    }
    return pick(cands, r);
  }
  forestToward(x, y, tx, ty) {
    const w = this.sim.world, dx = tx - x, dy = ty - y, d = Math.hypot(dx, dy) || 1, n = Math.min(24, Math.ceil(d));
    let c = 0; for (let i = 1; i <= n; i++) { const px = Math.floor(x + dx * i / n), py = Math.floor(y + dy * i / n); if (!w.inb(px, py)) break; if ((w.shade[w.idx(px, py)] || 0) >= 0.3) c++; }
    return c;
  }
  stallSpot() {
    const w = this.sim.world, s = w.start, r = this.rng; let best = [s.x + 8, s.y], bd = 99;
    for (let k = 0; k < 80; k++) {
      const a = r() * 6.283, x = Math.round(s.x + Math.cos(a) * 8), y = Math.round(s.y + Math.sin(a) * 8);
      if (!w.walkable(x, y)) continue; const d = Math.abs(Math.hypot(x - s.x, y - s.y) - 8);
      if (d < bd) { bd = d; best = [x, y]; }
    }
    return best;
  }
  lookFor(kind, race) {
    const R = RACES[race], r = this.rng;
    const si = Math.floor(r() * R.skins.length), hi = Math.floor(r() * R.hairs.length);
    const style = R.styles.length ? pick(R.styles, r) : 'short';
    return visitorLook(RACES, race, kind, si, hi, style);
  }
  make(kind, x, y, extra) {
    const v = { id: kind + this.nextId, n: this.nextId++, kind, x: x + 0.5, y: y + 0.5, px: x + 0.5, py: y + 0.5, tx: x, ty: y, dir: 'S', facing: 1, moving: 0, speed: 0.12,
      health: 1, injuries: [], downed: false, fight: null, st: 'walk', path: null, pathI: 0, lastPath: -1e9, goal: null, loot: 0, gone: false, ...extra };
    this.list.push(v); return v;
  }

  // ---- traders ----
  winterBlocked(m) { const v = this.sim.seasonVals(m); return v.si === 3 && v.dayIn < 4; }
  scheduleTrader() {
    const r = this.rng; let m = this.sim.minute + (4 + Math.floor(r() * 4)) * 1440; // 4–7 days
    const hour = 8 + Math.floor(r() * 6); // 08:00–14:00
    m = Math.floor(m / 1440) * 1440 + hour * 60;
    let guard = 0; while (this.winterBlocked(m) && guard++ < 8) m += 1440;
    this.nextTrader = m;
  }
  traderHint() {
    const s = this.sim;
    if (s.day >= 16 || s.seasonVals().si >= 2) return 'They say winter is close.';
    if (s.day >= 10) return 'They heard raiders on the road.';
    return 'They saw wolves in the woods a day back.';
  }
  traderStock() {
    const r = this.rng, mul = Math.min(2, 1 + (this.sim.wealth || 0) / 2000);
    const n = (a, b) => Math.max(1, Math.round((a + Math.floor(r() * (b - a + 1))) * mul));
    return { meals: n(4, 8), poultice: n(1, 3), cloak: Math.round((r() < 0.7 ? Math.floor(r() * 3) : 0) * mul) };
  }
  spawnTraders(atStall = false) {
    if (!this.room(2)) return null; // need room for at least one trader + pack
    const s = this.sim, r = this.rng, camp = s.world.start, stall = this.stallSpot();
    const [ex, ey] = atStall ? stall : this.edgeTile(false, [camp.x, camp.y]);
    const n = this.room(3) && r() < 0.55 ? 2 : 1;
    const party = ++this.party, stay = s.minute + 6 * 60, stock = this.traderStock();
    const lead = [];
    for (let i = 0; i < n; i++) {
      const race = raceOf(r), look = this.lookFor('trader', race), name = randomName(r);
      const x = ex + (i ? (r() < 0.5 ? 1 : -1) : 0), y = ey;
      const v = this.make('trader', x, y, { name, race, look, party, stayUntil: stay, stock: i === 0 ? stock : null, speed: 0.12, st: atStall ? 'trade' : 'walk', goal: stall });
      lead.push(v);
    }
    const packAt = atStall ? [stall[0] - 1, stall[1]] : [ex, ey + 1];
    this.make('pack', packAt[0], packAt[1], { party, follow: lead[0].id, name: 'Pack animal', look: null, speed: 0.12, st: atStall ? 'wait' : 'walk' });
    const who = lead.map(v => v.name.split(' ')[0]).join(' and ');
    const hint = this.traderHint();
    s.letter('A trader', (n > 1 ? who + ' have' : who + ' has') + ' walked in from the road, pack loaded. They will stay until late afternoon. Tap them to trade. ' + hint, 'good', 'trade', { slow: true });
    s.card('trade', 'A trader has arrived', 'Tap the trader (gold ring) to barter. They stay six hours.', lead[0].x, lead[0].y);
    bumpTension(s, 'trader');
    this.scheduleTrader();
    return lead[0];
  }

  // ---- wanderers ----
  scheduleWander() { this.nextWander = this.sim.minute + (6 + Math.floor(this.rng() * 5)) * 1440; } // 6–10 days
  spawnWanderer(atEdge = true) {
    if (!this.room(1) || this.living('wanderer').length) return null;
    const s = this.sim, r = this.rng, camp = s.world.start;
    const [ex, ey] = this.edgeTile(false, [camp.x, camp.y]);
    const race = raceOf(r, [['human', 0.4], ['heronfolk', 0.2], ['cairnfolk', 0.2], ['fernkin', 0.2]]);
    const joinLook = randomLook(race, r);
    const traits = randomTraits(r); const draft = { race, traits, look: joinLook }; randomPoints(draft, r);
    const visLook = this.lookFor('wanderer', race);
    const name = randomName(r);
    const winter = s.seasonVals().si === 3;
    const sit = [ex + (r() < 0.5 ? 1 : 0), ey + (r() < 0.5 ? 1 : -1)];
    const v = this.make('wanderer', ex, ey, { name, race, look: visLook, joinLook, traits, points: draft.points, work: workOrder(startLevels(draft)),
      speed: 0.11, st: 'walk', goal: sit, stayUntil: s.minute + 1440, rest: winter ? 0.3 : 0.7, exposure: winter ? 1 : 0, asked: false });
    const half = winter ? ' They look half-frozen.' : '';
    s.letter('A wanderer', name + ' sits near the tree line, looking for a place.' + half + ' Will you take them in?', 'neutral', 'wanderer', { slow: true, choice: 'wanderer', vid: v.id });
    s.card('wanderer', 'A wanderer is waiting', 'Open the letter to take them in, or let them go.', v.x, v.y);
    bumpTension(s, 'wanderer');
    this.scheduleWander();
    return v;
  }
  canJoin(v) {
    if (this.sim.pawns.length >= COLONY_CAP) return { ok: false, why: 'The colony is full (five people).' };
    if (this.sim.foodDays(1) < 3) return { ok: false, why: 'There is not enough food (need three days per person, including them).' };
    return { ok: true };
  }
  acceptWanderer(id) {
    const v = this.find(id); if (!v || v.kind !== 'wanderer' || v.gone) return { ok: false, why: 'They have already gone.' };
    const chk = this.canJoin(v); if (!chk.ok) { this.leave(v); this.sim.log(v.name.split(' ')[0] + ' leaves. ' + chk.why, 'wanderer'); return chk; }
    const s = this.sim, i = s.pawns.length;
    const n = { name: v.name, race: v.race, traits: v.traits || [], look: v.joinLook || v.look, points: v.points, work: v.work };
    const p = s.makePawn(n, i, Math.floor(v.x), Math.floor(v.y));
    p.rest = v.rest != null ? v.rest : p.rest; p.joinedDay = s.day; if (v.exposure) p.exposure = v.exposure;
    s.pawns.push(p);
    s.log(v.name.split(' ')[0] + ' has joined the colony.', 'wanderer');
    s.letter('A new colonist', v.name + ' has joined you.', 'good', 'wanderer');
    v.gone = true; this.drop(v);
    return { ok: true, pawn: p };
  }
  declineWanderer(id) {
    const v = this.find(id); if (!v || v.gone) return;
    this.sim.log(v.name.split(' ')[0] + ' walks on. No hard feelings.', 'wanderer');
    this.leave(v);
  }

  // ---- raiders ----
  raidSize() {
    const s = this.sim, nCol = s.pawns.filter(p => !p.downed).length;
    return Math.max(1, Math.min(3, nCol, 1 + Math.floor((s.wealth || 0) / 600)));
  }
  startRaid() {
    const n = this.raidSize(); if (!this.room(n)) return null;
    const s = this.sim, r = this.rng, camp = s.world.start;
    const [ex, ey] = this.edgeTile(true, [camp.x, camp.y]);
    const party = ++this.party, dawn = s.hour < 12;
    const band = [];
    for (let i = 0; i < n; i++) {
      const race = raceOf(r), look = this.lookFor('raider', race);
      const weapon = this.rng() < 0.5 ? 'blade' : 'club';
      const v = this.make('raider', ex + (i % 2), ey + ((i / 2) | 0), { name: 'Raider', race, look, party, speed: 0.09, step: 0.15, st: 'sneak', detected: false, loot: 0, lootMax: 20, weapon, ...healthFields(s.day) });
      band.push(v);
    }
    this._raidParty = party;
    this._raidDawn = dawn;
    s.log('Something is moving in the trees.', 'raid');
    return band[0];
  }
  detectRaid(v) {
    if (v.detected) return;
    const s = this.sim;
    for (const p of s.pawns) {
      if (p.asleep || p.downed) continue;
      const dx = v.x - p.x - 0.5, dy = v.y - p.y - 0.5, d = Math.hypot(dx, dy);
      const range = (p.sight || 1) * (s.daylight() > 0.15 ? 10.5 : 5.2) * (1 - 0.45 * s.fogD());
      if (d < range && s.animals.ray(p.x + 0.5, p.y + 0.5, v.x, v.y)) { this.onDetected(v, p, 'saw'); return; }
    }
    // a colonist hears a raider step (notice.js / hearing.js, rain-aware)
    for (const q of s.hearing.sounds) if (q.src === v || (q.kind === 'raider' && Math.hypot(q.x - v.x, q.y - v.y) < 0.6)) {
      const range = hearRange(q.str, s.weather.rain);
      if (s.pawns.some(p => !p.asleep && !p.downed && Math.hypot(q.x - p.x - 0.5, q.y - p.y - 0.5) < range * (p.hear || 1))) { this.onDetected(v, null, 'heard'); return; }
    }
  }
  onDetected(v, by, how) {
    const s = this.sim; if (this.living('raider').some(q => q.detected)) { v.detected = true; v.speed = 0.12; v.step = 0.25; if (v.st === 'sneak') v.st = 'loot'; return; }
    for (const q of this.living('raider')) { q.detected = true; q.speed = 0.12; q.step = 0.25; if (q.st === 'sneak') q.st = 'loot'; }
    const who = by ? by.name.split(' ')[0] : 'Someone';
    s.hearing.emit(v.x, v.y, 0.8, 'shout', v);
    s.letter('Raiders!', (how === 'heard' ? who + ' heard footsteps that were not ours.' : who + ' spotted raiders in the trees.') + ' They are here for food and goods. Fight if you have to; they will run if one of them goes down.', 'bad', 'raid', { slow: true });
    s.card('raid', 'Raiders!', 'They are after the stockpile. Game speed dropped to 1×.', v.x, v.y);
    s.slowTo = 1;
  }
  raidTarget(v) {
    const w = this.sim.world; let best = null, bs = -1, nearest = null, nd = 1e9;
    for (const it of w.items) if (it.alive && w.zone[w.idx(it.x, it.y)] === 1) {
      const val = (ITEM_INFO[it.type].value || 0) * it.count, d = Math.hypot(it.x + 0.5 - v.x, it.y + 0.5 - v.y);
      if (ITEM_INFO[it.type].food && d < nd) { nd = d; nearest = it; }
      if (val > bs) { bs = val; best = it; }
    }
    return nearest || best;
  }
  takeLoot(v, it) {
    const w = this.sim.world, unit = ITEM_INFO[it.type].value || 0; if (!unit || !it.alive) return;
    const can = Math.min(it.count, Math.floor((v.lootMax - v.loot) / unit) || (v.loot + unit <= v.lootMax + 0.01 ? 1 : 0));
    const n = Math.max(1, can); const take = Math.min(it.count, n);
    if (take <= 0) return;
    const got = Math.min(take, Math.max(1, Math.ceil((v.lootMax - v.loot) / unit)));
    w.takeItem(it, got); v.loot += got * unit; v.carry = { type: it.type, count: got };
    this.sim.log('A raider takes ' + got + ' ' + ITEM_INFO[it.type].name.toLowerCase() + '.', 'raid');
  }
  shouldFlee(v) {
    const band = this.list.filter(q => q.kind === 'raider' && q.party === v.party);
    if (band.some(q => q.downed)) return true;
    const near = this.sim.pawns.filter(p => !p.downed && !p.asleep && Math.hypot(p.x + 0.5 - v.x, p.y + 0.5 - v.y) < 6);
    const able = band.filter(q => !q.downed && Math.hypot(q.x - v.x, q.y - v.y) < 6);
    return near.length >= able.length * 2 && near.length > 0;
  }

  // ---- movement ----
  leave(v) { v.st = 'leave'; v.goal = this.edgeTile(v.kind === 'raider', [v.x, v.y]); v.path = null; }
  drop(v) { v.gone = true; const i = this.list.indexOf(v); if (i >= 0) this.list.splice(i, 1); }
  pathTo(v, tx, ty, sneak) {
    const s = this.sim, w = s.world, sx = Math.floor(v.x), sy = Math.floor(v.y);
    if (!w.inb(tx, ty) || !w.inb(sx, sy)) return null;
    let path;
    if (sneak) {
      const orig = w.walkCost.bind(w);
      w.walkCost = (x, y) => { const c = orig(x, y); if (!c) return 0; return c + ((w.shade[w.idx(x, y)] || 0) < 0.3 ? 2 : 0); };
      try { path = s.pf.find(sx, sy, tx, ty, (a, b) => a === tx && b === ty, 5000); }
      finally { w.walkCost = orig; }
    } else path = s.pf.find(sx, sy, tx, ty, (a, b) => a === tx && b === ty, 5000);
    v.lastPath = s.minute; s.stats.pathNodes += s.pf.expanded;
    return path;
  }
  steer(v, gx, gy, ok) {
    const dx = v.tx + 0.5 - v.x, dy = v.ty + 0.5 - v.y, dd = Math.hypot(dx, dy);
    if (dd < 0.02) {
      const cx = Math.floor(v.x), cy = Math.floor(v.y); let best = null, bs = Math.hypot(cx + 0.5 - gx, cy + 0.5 - gy) - 0.01;
      for (const [ox, oy] of N8) { const x = cx + ox, y = cy + oy; if (!ok(x, y)) continue; if (ox && oy && (!ok(cx + ox, cy) || !ok(cx, cy + oy))) continue;
        // night raiders avoid a burning fire (5 tiles) until they are in a fight
        if (v.kind === 'raider' && !v.detected && this.nearFire(x, y, 5)) continue;
        const sc = Math.hypot(x + 0.5 - gx, y + 0.5 - gy) + (ox && oy ? 0.05 : 0); if (sc < bs) { bs = sc; best = [x, y, ox, oy]; } }
      if (!best) { v.stuck = (v.stuck || 0) + 1; if (v.stuck > 8) { v.path = null; v.stuck = 0; } return false; }
      v.stuck = 0; v.tx = best[0]; v.ty = best[1]; if (Math.abs(best[2]) >= Math.abs(best[3])) v.dir = best[2] > 0 ? 'E' : 'W'; else v.dir = best[3] > 0 ? 'S' : 'N';
      v.facing = best[2] >= 0 ? 1 : -1; return true;
    }
    const m = Math.min(dd, v.speed); v.x += dx / dd * m; v.y += dy / dd * m; v.moving = 2; return true;
  }
  nearFire(x, y, r) {
    for (const f of this.sim.fires) if (Math.hypot(f.x + 0.5 - x - 0.5, f.y + 0.5 - y - 0.5) < r) return true;
    return false;
  }
  passable(x, y) { return this.sim.world.walkable(x, y); }
  approach(v) {
    const g = v.goal; if (!g) return;
    const gx = g[0] + 0.5, gy = g[1] + 0.5, d = Math.hypot(v.x - gx, v.y - gy);
    if (d < 0.6) { v.tx = g[0]; v.ty = g[1]; if (Math.hypot(v.x - v.tx - 0.5, v.y - v.ty - 0.5) < 0.05) { v.moving = 0; return true; } }
    const sneak = v.kind === 'raider' && !v.detected && v.st === 'sneak';
    const near = d < 8;
    if (!near && (!v.path || v.pathI >= (v.path && v.path.length) || this.sim.minute - v.lastPath >= PATH_GAP)) {
      const pth = this.pathTo(v, g[0], g[1], sneak); v.path = pth; v.pathI = 0;
    }
    let tx = g[0], ty = g[1];
    if (v.path && v.pathI < v.path.length) { const [px, py] = v.path[v.pathI]; if (Math.floor(v.x) === px && Math.floor(v.y) === py) v.pathI++; else { tx = px; ty = py; } }
    this.steer(v, tx + 0.5, ty + 0.5, (x, y) => this.passable(x, y));
    return false;
  }

  // ---- per-tick ----
  tick() {
    const s = this.sim, now = s.stats.ticks;
    if (!this.wanderJittered) { this.wanderJittered = true; this.nextWander = 4 * 1440 + 8 * 60 + Math.floor(this.rng() * 6 * 60); }
    if (s.minute >= this.nextTrader && this.living('trader').length === 0 && !this.winterBlocked(s.minute) && this.room(2)) this.spawnTraders();
    for (const v of this.list) { v.px = v.x; v.py = v.y; if (v.moving) v.moving--; }
    for (const v of [...this.list]) this.tickOne(v, now);
    for (const v of [...this.list]) if (v.gone) this.drop(v);
  }
  tickOne(v, now) {
    if (v.downed) {
      if (v.dead) return;
      const band = this.list.filter(q => q.kind === 'raider' && q.party === v.party && q !== v && !q.downed && !q.dead && !q.gone);
      if (band[0] && !v.beingCarried) {
        v.beingCarried = true; band[0].carrying = v.id;
        this.sim.log('A raider is carried off by a companion.', 'raid');
        this.leave(band[0]); this.leave(v);
        return;
      }
      if (this.sim.stats.ticks % 240 === 0) hourTick(this.sim, v);
      if (clockTick(this.sim, v) === 'die') this.sim.die(v);
      return;
    }
    if (v.kind === 'pack') return this.tickPack(v);
    if (v.kind === 'trader') return this.tickTrader(v);
    if (v.kind === 'wanderer') return this.tickWanderer(v);
    if (v.kind === 'raider') return this.tickRaider(v, now);
  }
  tickPack(v) {
    const lead = this.find(v.follow); if (!lead || lead.gone) { this.leave(v); if (v.st === 'leave' && this.approach(v)) this.drop(v); return; }
    const gx = lead.x - (lead.facing || 1) * 1.1, gy = lead.y + 0.4;
    v.speed = lead.speed; v.goal = [Math.floor(gx), Math.floor(gy)];
    if (Math.hypot(v.x - lead.x, v.y - lead.y) > 0.8) this.steer(v, gx, gy, (x, y) => this.passable(x, y));
    else v.moving = 0;
    v.dir = lead.dir; v.facing = lead.facing;
  }
  tickTrader(v) {
    if (v.st === 'walk') { if (this.approach(v)) v.st = 'trade'; return; }
    if (v.st === 'trade') {
      v.moving = 0;
      if (this.sim.minute >= v.stayUntil) this.leave(v);
      return;
    }
    if (v.st === 'leave') { if (this.approach(v)) { this.sim.log('The traders walk back down the road.', 'trade'); this.drop(v); } }
  }
  tickWanderer(v) {
    if (v.st === 'walk') { if (this.approach(v)) v.st = 'sit'; return; }
    if (v.st === 'sit') { v.moving = 0; if (this.sim.minute >= v.stayUntil) { this.sim.log((v.name || 'The wanderer').split(' ')[0] + ' moves on.', 'wanderer'); this.leave(v); } return; }
    if (v.st === 'leave') { if (this.approach(v)) this.drop(v); }
  }
  tickRaider(v, now) {
    const s = this.sim;
    if (v.moving && (now + (v.n || 1)) % 12 === 0) s.hearing.emit(v.x, v.y, v.step || 0.15, 'raider', v);
    if (!v.detected) this.detectRaid(v);
    if (v.fight) { this.raiderFight(v); return; }
    if (v.st !== 'leave' && this.shouldFlee(v)) { this.leave(v); s.log('The raiders break off and run for the trees.', 'raid'); }
    if (v.st === 'sneak') {
      if (!v.goal) {
        const loud = s.hearing.listen(v.x, v.y, 0.4);
        const camp = s.world.start;
        v.goal = loud ? [Math.floor(loud.x), Math.floor(loud.y)] : [camp.x, camp.y];
      }
      this.approach(v);
      // if they get close to camp or a stockpile, start taking (still sneak until detected)
      if (this.raidTarget(v) && Math.hypot(v.x - s.world.start.x, v.y - s.world.start.y) < 10 && v.detected) v.st = 'loot';
      return;
    }
    if (v.st === 'loot') {
      if (v.loot >= v.lootMax) { this.leave(v); return; }
      const it = this.raidTarget(v);
      if (!it) { this.leave(v); return; }
      v.goal = [it.x, it.y];
      if (this.approach(v) || Math.hypot(v.x - it.x - 0.5, v.y - it.y - 0.5) < 1.1) this.takeLoot(v, it);
      // blocked or standing on a colonist: fight
      const blocker = s.pawns.find(p => !p.downed && Math.hypot(p.x + 0.5 - v.x, p.y + 0.5 - v.y) < 0.9);
      if (blocker && v.stuck > 3) this.startFight(v, blocker);
      return;
    }
    if (v.st === 'leave') { if (this.approach(v)) this.drop(v); }
  }
  startFight(v, p) {
    if (v.downed || p.downed) return;
    v.fight = { id: p.id, next: this.sim.stats.ticks + 20 }; v.st = 'fight';
    if (!v.yelled) { v.yelled = true; this.sim.hearing.emit(v.x, v.y, 0.7, 'shout', v); }
    if (!p.fight) { this.sim.endJob(p); p.fight = { v: v.id, next: this.sim.stats.ticks + 20 }; }
  }
  raiderFight(v) {
    const s = this.sim, p = s.pawns.find(q => q.id === v.fight.id);
    if (!p || p.downed) { v.fight = null; if (v.loot >= v.lootMax) this.leave(v); else v.st = 'loot'; return; }
    if (Math.hypot(p.x + 0.5 - v.x, p.y + 0.5 - v.y) > 1.6) { this.steer(v, p.x + 0.5, p.y + 0.5, (x, y) => this.passable(x, y)); return; }
    v.moving = 0;
    if (s.stats.ticks >= v.fight.next) {
      v.fight.next = s.stats.ticks + 60;
      const club = v.weapon === 'club';
        if (s.combatRng() < 0.45) s.injure(p, club ? 'bruise' : 'cut', club ? 0.10 + s.combatRng() * 0.05 : 0.20 + s.combatRng() * 0.10, v);
      else s.attacked(p, v);
    }
  }

  // ---- trade ----
  traderForTrade() { return this.living('trader').find(v => v.st === 'trade' && v.stock) || this.living('trader').find(v => v.stock); }
  colonyStock() {
    const w = this.sim.world, out = {};
    for (const it of w.items) if (it.alive && w.zone[w.idx(it.x, it.y)] === 1 && TRADER_BUYS.has(it.type)) out[it.type] = (out[it.type] || 0) + it.count;
    return out;
  }
  // offer: { buy: {type: n} from the trader, sell: {type: n} from the colony }
  dealValue(offer) {
    let pay = 0, credit = 0;
    for (const [t, n] of Object.entries(offer.buy || {})) pay += n * (ITEM_INFO[t].value || 0) * SELL_MUL;
    for (const [t, n] of Object.entries(offer.sell || {})) credit += n * (ITEM_INFO[t].value || 0) * BUY_MUL;
    return { pay, credit, ok: credit + 1e-6 >= pay && (pay > 0 || credit > 0) };
  }
  applyDeal(offer) {
    const v = this.traderForTrade(); if (!v) return { ok: false, why: 'The traders have gone.' };
    const val = this.dealValue(offer); if (!val.ok) return { ok: false, why: 'The deal does not balance.' };
    // check stock
    for (const [t, n] of Object.entries(offer.buy || {})) if (n > (v.stock[t] || 0)) return { ok: false, why: 'They do not have that.' };
    const have = this.colonyStock();
    for (const [t, n] of Object.entries(offer.sell || {})) if (n > (have[t] || 0)) return { ok: false, why: 'You do not have that in the stockpile.' };
    const w = this.sim.world, pile = this.stockTile();
    for (const [t, n] of Object.entries(offer.sell || {})) this.takeFromStock(t, n);
    for (const [t, n] of Object.entries(offer.buy || {})) { v.stock[t] -= n; if (n) w.addItem(t, pile[0], pile[1], n); }
    this.sim.computeWealth(); this.sim.assignCloaks && this.sim.assignCloaks();
    this.sim.log('A trade is struck.', 'trade');
    return { ok: true };
  }
  stockTile() {
    const w = this.sim.world, s = w.start; let best = [s.x, s.y], bd = 99;
    for (let i = 0; i < w.zone.length; i++) if (w.zone[i] === 1) { const x = i % w.W, y = (i / w.W) | 0; const d = Math.hypot(x - s.x, y - s.y); if (d < bd) { bd = d; best = [x, y]; } }
    return best;
  }
  takeFromStock(type, n) {
    const w = this.sim.world; let left = n;
    for (const it of w.items) { if (left <= 0) break; if (!it.alive || it.type !== type || w.zone[w.idx(it.x, it.y)] !== 1) continue; const t = Math.min(it.count, left); w.takeItem(it, t); left -= t; }
  }

  save() {
    return { rng: this.rng.state(), nextId: this.nextId, nextTrader: this.nextTrader, nextWander: this.nextWander, wanderJittered: this.wanderJittered, party: this.party,
      list: this.list.map(v => { const o = { ...v }; delete o.path; delete o.pathI; return o; }) };
  }
  load(d) {
    if (!d) return;
    this.rng.setState(d.rng); this.nextId = d.nextId; this.nextTrader = d.nextTrader; this.nextWander = d.nextWander;
    this.wanderJittered = !!d.wanderJittered; this.party = d.party || 0;
    this.list = (d.list || []).map(v => ({ ...v, path: null, pathI: 0, px: v.x, py: v.y }));
  }
}
