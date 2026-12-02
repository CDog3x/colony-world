// Animals (v0.10, sim/animals.md): deer herds that graze and flee, and night wolf packs. They live in the sim next to
// the fox (sim.critters.list), each species on its own RNG stream, so the rest of the sim draws exactly what it did.
//  * Sim-side sight (fog of war is render-only): nearest colonist in range, then one ray where each tree tile multiplies
//    clarity by 0.86 and the ray fails below 0.45; walls, doors and rock block. Checked every 12 ticks per animal,
//    staggered by id.
//  * Hearing: hearing.listen() with the rain carry rule; wolves hear ×1.3 farther.
//  * Animals never call A*: straight-line steering over tile steps, like the fox.
import { T, K, ITEM } from './world.js';
import { mulberry32, clamp } from './noise.js';

export const DEER = { walk: 0.07, flee: 0.26, sight: 9, seeFlee: 7, seeFleeStalk: 4, noise: 0.35, run: [10, 16], wary: 480, graze: [120, 360], herdR: 6, cap: 6, herds: 2, step: 0.45, respawn: 2 * 5760 };
export const WOLF = { trot: 0.11, stalk: 0.06, rush: 0.24, stepTrot: 0.4, stepStalk: 0.15, hear: 0.5, hearMul: 1.3, sightNight: 10, sightDay: 7, fire: 5, fireRain: 4, alone: 6, circle: 7.5, rushAt: 3,
  bite: { every: 60, hit: 0.55, sev: [0.18, 0.28] }, health: 0.6, chance: 0.10, firstDay: 3, gapDays: 2 };
export const MEAT_PER_DEER = 30;
const N8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]];

export class Animals {
  constructor(sim, seed) {
    this.sim = sim; this.deerRng = mulberry32(seed * 157 + 23); this.wolfRng = mulberry32(seed * 173 + 29); this.huntRng = mulberry32(seed * 191 + 31);
    this.herds = []; this.nextId = 1; this.herdGoneAt = -1; this.pack = null; this.wolfDay = -99; this.wolfAt = -1; this.lastRoll = -1; this.fires = []; this.firesAt = -99;
    this.spawnHerd(false);
  }
  get list() { return this.sim.critters.list; }
  get deer() { return this.list.filter(o => o.kind === 'deer'); }
  get wolves() { return this.list.filter(o => o.kind === 'wolf'); }
  // ---- shared rules ----
  passable(x, y) { return this.sim.critters.passable(x, y); }
  wolfOk(x, y) { if (!this.passable(x, y)) return false; for (const f of this.fires) if (Math.hypot(f.x - x, f.y - y) < f.r) return false; return true; }
  ray(x0, y0, x1, y1) { // animals.md §1: one Bresenham-ish ray; trees thin it (×0.86, fail < 0.45), walls/doors/rock block
    const w = this.sim.world, dx = x1 - x0, dy = y1 - y0, d = Math.hypot(dx, dy), n = Math.ceil(d / 0.5); let c = 1, last = -1;
    for (let i = 1; i < n; i++) { const tx = Math.floor(x0 + dx * i / n), ty = Math.floor(y0 + dy * i / n); if (!w.inb(tx, ty)) return false; const j = ty * w.W + tx; if (j === last) continue; last = j;
      if (w.terrain[j] === T.ROCK) return false; const th = w.thing(tx, ty); if (th) { if (th.kind === K.WALL || th.kind === K.DOOR) return false; if (th.kind === K.TREE) { c *= 0.86; if (c < 0.45) return false; } } }
    return true;
  }
  sightMul() { const s = this.sim; return (s.daylight() < 0.15 ? 0.55 : 1) * (1 - 0.45 * s.fogD()) * (1 - 0.15 * s.weather.rain); }
  // the nearest visible colonist within range (not indoors), or null
  seeColonist(o, range, filter) {
    const s = this.sim, w = s.world; let best = null, bd = range;
    for (const p of s.pawns) { if (filter && !filter(p)) continue; const px = p.x + 0.5, py = p.y + 0.5, d = Math.hypot(px - o.x, py - o.y); if (d >= bd) continue; if (w.roof[w.idx(p.tx, p.ty)]) continue; if (!this.ray(o.x, o.y, px, py)) continue; bd = d; best = p; }
    return best ? { p: best, d: bd } : null;
  }
  // straight-line steering over tile steps (no A*): pick the neighbour tile closest to the goal
  steer(o, gx, gy, speed, ok) {
    const dx = o.tx + 0.5 - o.x, dy = o.ty + 0.5 - o.y, dd = Math.hypot(dx, dy);
    if (dd < 0.02) {
      const cx = Math.floor(o.x), cy = Math.floor(o.y); let best = null, bs = Math.hypot(cx + 0.5 - gx, cy + 0.5 - gy) - 0.01;
      for (const [ox, oy] of N8) { const x = cx + ox, y = cy + oy; if (!ok(x, y)) continue; if (ox && oy && (!ok(cx + ox, cy) || !ok(cx, cy + oy))) continue; const sc = Math.hypot(x + 0.5 - gx, y + 0.5 - gy) + (ox && oy ? 0.05 : 0); if (sc < bs) { bs = sc; best = [x, y, ox, oy]; } }
      if (!best) { o.stuck = (o.stuck || 0) + 1; return false; }
      o.stuck = 0; o.tx = best[0]; o.ty = best[1]; o.vx = best[2]; o.vy = best[3]; return true;
    }
    const m = Math.min(dd, speed); o.x += dx / dd * m; o.y += dy / dd * m; if (Math.abs(dx) > 0.01) o.face = dx > 0 ? 1 : -1; o.moved = 2; return true;
  }
  make(kind, x, y, extra) { const id = kind + this.nextId++; const o = { id, n: this.nextId, kind, noun: 'a ' + kind, x: x + 0.5, y: y + 0.5, px: x + 0.5, py: y + 0.5, tx: x, ty: y, vx: 0, vy: 1, wait: 0, face: 1, fleeing: false, moved: 0, ...extra }; this.list.push(o); return o; }

  // ---- deer ----
  meadow(x, y) { const w = this.sim.world; return this.passable(x, y) && w.shade[w.idx(x, y)] < 0.3 && !w.thing(x, y) && w.terrain[w.idx(x, y)] !== T.SHALLOW; }
  spawnHerd(fromEdge) {
    const s = this.sim, w = s.world, c = w.start, r = this.deerRng; let at = null;
    for (let k = 0; k < 400 && !at; k++) { const a = r() * 6.283, d = 18 + r() * 17, x = Math.round(c.x + Math.cos(a) * d), y = Math.round(c.y + Math.sin(a) * d); if (this.meadow(x, y) && this.reach(c.x, c.y, x, y)) at = [x, y]; }
    if (!at) return null;
    const h = { id: this.nextId++, cx: at[0] + 0.5, cy: at[1] + 0.5, wary: -1, hunt: false, bed: null, bedDay: -1 };
    const n = 2 + Math.floor(r() * 3), stag = r() < 0.5; let sx = at[0], sy = at[1];
    if (fromEdge) { const e = this.edgeNear(at[0], at[1]); sx = e[0]; sy = e[1]; }
    for (let i = 0; i < n && this.deer.length < DEER.cap; i++) { let x = sx, y = sy; for (let k = 0; k < 20; k++) { const xx = sx + Math.round((r() - 0.5) * 4), yy = sy + Math.round((r() - 0.5) * 4); if (this.passable(xx, yy)) { x = xx; y = yy; break; } }
      const st = i === 0 && stag; this.make('deer', x, y, { herd: h.id, stag: st, noun: st ? 'a stag' : 'a deer', st: fromEdge ? 'walk' : 'graze', wait: Math.floor(r() * 120), gx: h.cx, gy: h.cy, lie: false }); }
    this.herds.push(h); return h;
  }
  herdOf(o) { return this.herds.find(h => h.id === o.herd); }
  reach(sx, sy, x, y) { const n = this.sim.pf.expanded, ok = !!this.sim.pf.find(sx, sy, x, y, (a, b) => a === x && b === y, 8000); this.sim.pf.expanded = n; return ok; } // herds settle where colonists can walk
  edgeNear(x, y) { const w = this.sim.world, cands = [[0, y], [w.W - 1, y], [x, 0], [x, w.H - 1]].map(([a, b]) => [clamp(a, 0, w.W - 1), clamp(b, 0, w.H - 1)]); cands.sort((a, b) => Math.hypot(a[0] - x, a[1] - y) - Math.hypot(b[0] - x, b[1] - y)); for (const [a, b] of cands) if (this.passable(a, b)) return [a, b]; return [x, y]; }
  herdFlee(h, fx, fy) {
    const r = this.deerRng, now = this.sim.stats.ticks, mul = now < h.wary ? 1.5 : 1;
    for (const o of this.deer) { if (o.herd !== h.id) continue; let dx = o.x - fx, dy = o.y - fy; const d = Math.hypot(dx, dy) || 1; dx /= d; dy /= d; const run = (DEER.run[0] + r() * (DEER.run[1] - DEER.run[0])) * mul;
      o.st = 'flee'; o.lie = false; o.fleeing = true; o.wait = 0; o.fleeT = 420; o.gx = clamp(o.x + dx * run, 1, this.sim.world.W - 2); o.gy = clamp(o.y + dy * run, 1, this.sim.world.H - 2); }
    h.wary = now + DEER.wary; h.bed = null;
  }
  tickDeer(o, now) {
    const s = this.sim, w = s.world, h = this.herds.find(q => q.id === o.herd); if (!h) return;
    if (o.st === 'flee') {
      const ok = this.steer(o, o.gx, o.gy, DEER.flee, (x, y) => this.passable(x, y));
      if ((now + o.n) % 12 === 0) s.hearing.emit(o.x, o.y, DEER.step, 'deer', o); // footfalls (colonists can hear them)
      if (--o.fleeT <= 0 || !ok || Math.hypot(o.x - o.gx, o.y - o.gy) < 0.7) { o.st = 'graze'; o.fleeing = false; o.wait = 30 + Math.floor(this.deerRng() * 60);
        const mine = this.deer.filter(q => q.herd === h.id); if (mine.every(q => q.st !== 'flee')) { h.cx = mine.reduce((a, q) => a + q.x, 0) / mine.length; h.cy = mine.reduce((a, q) => a + q.y, 0) / mine.length; } } // regroup where they stopped
      return;
    }
    // senses, every 12 ticks, staggered by id
    if ((now + o.n) % 12 === 0) {
      const wary = now < h.wary ? 1.5 : 1, range = DEER.sight * this.sightMul();
      const seen = this.seeColonist(o, range, null);
      if (seen && seen.d < Math.min(range, (seen.p.stalking ? DEER.seeFleeStalk : DEER.seeFlee) * wary)) return this.herdFlee(h, seen.p.x + 0.5, seen.p.y + 0.5);
      const q = s.hearing.listen(o.x, o.y, DEER.noise, { skip: 'deer' }); if (q) return this.herdFlee(h, q.x, q.y);
      for (const wf of this.wolves) if (Math.hypot(wf.x - o.x, wf.y - o.y) < range * 0.8 && this.ray(o.x, o.y, wf.x, wf.y)) return this.herdFlee(h, wf.x, wf.y);
    }
    const hr = s.hour, grazing = (hr >= 5 && hr < 9) || (hr >= 17 && hr < 21);
    if (o.st === 'walk') { if (!this.steer(o, h.cx, h.cy, DEER.walk, (x, y) => this.passable(x, y)) || Math.hypot(o.x - h.cx, o.y - h.cy) < 3) o.st = 'graze'; return; }
    if (!grazing) { // bed down in shade near the herd, still and silent
      if (!h.bed || h.bedDay !== s.day + (hr >= 21 ? 1 : 0)) { h.bedDay = s.day + (hr >= 21 ? 1 : 0); h.bed = null; for (let k = 0; k < 60 && !h.bed; k++) { const x = Math.floor(h.cx + (this.deerRng() - 0.5) * 12), y = Math.floor(h.cy + (this.deerRng() - 0.5) * 12); if (this.passable(x, y) && w.shade[w.idx(x, y)] >= 0.3) h.bed = [x, y]; } if (!h.bed) h.bed = [Math.floor(h.cx), Math.floor(h.cy)]; }
      const bx = h.bed[0] + 0.5 + ((o.n % 3) - 1) * 0.9, by = h.bed[1] + 0.5 + (((o.n >> 1) % 3) - 1) * 0.7;
      if (Math.hypot(o.x - bx, o.y - by) > 0.8) { o.lie = false; if (!this.steer(o, bx, by, DEER.walk, (x, y) => this.passable(x, y))) o.lie = true; } else o.lie = true;
      return;
    }
    o.lie = false;
    if (o.wait > 0) { o.wait--; return; }
    if (o.gx == null || Math.hypot(o.x - o.gx, o.y - o.gy) < 0.3 || o.stuck > 3) {
      let g = null; for (let k = 0; k < 8 && !g; k++) { const a = this.deerRng() * 6.283, d = 1 + this.deerRng() * 2, x = Math.floor(o.x + Math.cos(a) * d), y = Math.floor(o.y + Math.sin(a) * d);
        if (this.passable(x, y) && Math.hypot(x + 0.5 - h.cx, y + 0.5 - h.cy) <= DEER.herdR && w.shade[w.idx(x, y)] < 0.45) g = [x + 0.5, y + 0.5]; }
      if (!g) g = [h.cx, h.cy]; o.gx = g[0]; o.gy = g[1]; o.stuck = 0;
      if (Math.hypot(o.x - o.gx, o.y - o.gy) < 0.3) { o.wait = DEER.graze[0] + Math.floor(this.deerRng() * (DEER.graze[1] - DEER.graze[0])); return; }
    }
    if (!this.steer(o, o.gx, o.gy, DEER.walk, (x, y) => this.passable(x, y)) || Math.hypot(o.x - o.gx, o.y - o.gy) < 0.3) { o.gx = o.x; o.gy = o.y; o.wait = DEER.graze[0] + Math.floor(this.deerRng() * (DEER.graze[1] - DEER.graze[0])); }
  }
  killDeer(o) { this.list.splice(this.list.indexOf(o), 1); const h = this.herds.find(q => q.id === o.herd); if (h && !this.deer.some(q => q.herd === h.id)) { this.herds.splice(this.herds.indexOf(h), 1); this.herdGoneAt = this.sim.stats.ticks; } }

  // ---- wolves ----
  scheduleWolves(at) { this.wolfAt = at; }
  arriveWolves() {
    const s = this.sim, w = s.world, r = this.wolfRng; let best = null, bs = -1;
    for (let k = 0; k < 60; k++) { const side = Math.floor(r() * 4), t = Math.floor(r() * (side < 2 ? w.W : w.H)); const x = side === 0 ? t : side === 1 ? t : side === 2 ? 0 : w.W - 1, y = side === 0 ? 0 : side === 1 ? w.H - 1 : t;
      if (!this.passable(x, y)) continue; const sc = w.shade[w.idx(x, y)]; if (sc > bs) { bs = sc; best = [x, y]; } }
    if (!best) return;
    const n = r() < 0.6 ? 2 : 3; this.pack = { at: s.stats.ticks, n, yip: false, leaving: false, cx: best[0] + 0.5, cy: best[1] + 0.5 };
    for (let i = 0; i < n; i++) { let x = best[0], y = best[1]; for (let k = 0; k < 20; k++) { const xx = clamp(best[0] + Math.round((r() - 0.5) * 4), 0, w.W - 1), yy = clamp(best[1] + Math.round((r() - 0.5) * 4), 0, w.H - 1); if (this.passable(xx, yy)) { x = xx; y = yy; break; } }
      this.make('wolf', x, y, { noun: 'a wolf', health: WOLF.health, hostile: false, st: 'trot', tgt: -1, biteNext: 0, gx: w.start.x + 0.5, gy: w.start.y + 0.5 }); }
    this.wolfDay = s.day; s.hearing.emit(best[0] + 0.5, best[1] + 0.5, 1.0, 'howl', null);
    s.letter('Wolves howling in the forest', 'Wolves are howling in the forest. They hunt at night, keep away from fire, and pick on anyone alone. Stay near the fire or under a roof until dawn.', 'bad', 'wolf');
  }
  alone(p) { return !this.sim.pawns.some(q => q !== p && !q.downed && Math.hypot(q.x - p.x, q.y - p.y) < WOLF.alone); }
  nearFire(x, y) { for (const f of this.fires) if (Math.hypot(f.x - x, f.y - y) < f.r) return true; return false; }
  killWolf(o) {
    if (!o || o.dead) return;
    o.dead = true; o.health = 0; o.hostile = false; o.st = 'dead'; o.lie = true; o.tgt = -1; o.vx = 0; o.vy = 0;
    const dayMins = this.sim.minute % 1440, dawn = 5.5 * 60;
    o.fadeAt = this.sim.minute + (dayMins < dawn ? dawn - dayMins : 1440 - dayMins + dawn);
    this.sim.log('A wolf lies still.', 'wolf');
  }
  packLeave(why) { if (!this.pack || this.pack.leaving) return; this.pack.leaving = true; for (const o of this.wolves) { if (o.dead) continue; o.st = 'leave'; o.hostile = false; o.tgt = -1; const e = this.edgeNear(Math.floor(o.x), Math.floor(o.y)); o.gx = e[0] + 0.5; o.gy = e[1] + 0.5; } if (why) this.sim.log(why, 'wolf'); }
  tickWolf(o, now) {
    if (o.dead) return;
    const s = this.sim, w = s.world, r = this.wolfRng;
    if (o.st === 'leave') { this.steer(o, o.gx, o.gy, WOLF.trot, (x, y) => this.passable(x, y)); o.leaveT = (o.leaveT || 0) + 1; if (Math.hypot(o.x - o.gx, o.y - o.gy) < 0.7 || o.stuck > 40 || o.leaveT > 900) o.gone = true; this.stepNoise(o, now, WOLF.stepTrot); return; }
    if ((now + o.n) % 12 === 0) {
      const range = (s.daylight() < 0.15 ? WOLF.sightNight : WOLF.sightDay) * (1 - 0.45 * s.fogD()) * (1 - 0.15 * s.weather.rain);
      const prey = this.seeColonist(o, range, p => !p.downed);
      const tg = prey && this.alone(prey.p) && !this.nearFire(prey.p.x + 0.5, prey.p.y + 0.5) ? prey.p : null;
      if (tg) { o.tgt = tg.id; o.hostile = true; o.st = 'hunt'; }
      else if (prey) { o.tgt = -1; o.hostile = true; o.st = 'circle'; const a = Math.atan2(o.y - prey.p.y - 0.5, o.x - prey.p.x - 0.5) + 0.5; o.gx = prey.p.x + 0.5 + Math.cos(a) * WOLF.circle; o.gy = prey.p.y + 0.5 + Math.sin(a) * WOLF.circle; }
      else {
        o.tgt = -1; o.hostile = false;
        const dz = this.deer.find(d => Math.hypot(d.x - o.x, d.y - o.y) < range && this.ray(o.x, o.y, d.x, d.y));
        const q = s.hearing.listen(o.x, o.y, WOLF.hear, { skip: 'wolf', rangeMul: WOLF.hearMul });
        if (dz) { o.st = 'chase'; o.gx = dz.x; o.gy = dz.y; }
        else if (q) { o.st = 'trot'; o.gx = q.x; o.gy = q.y; }
        else if (o.st !== 'trot' || Math.hypot(o.x - o.gx, o.y - o.gy) < 1 || o.stuck > 6) { const a = r() * 6.283, d = 10 + r() * 10; o.st = 'trot'; o.gx = clamp(w.start.x + Math.cos(a) * d, 1, w.W - 2); o.gy = clamp(w.start.y + Math.sin(a) * d, 1, w.H - 2); o.stuck = 0; }
      }
    }
    const ok = (x, y) => this.wolfOk(x, y);
    if (o.st === 'hunt') {
      const p = s.pawns[o.tgt]; if (!p || p.downed) { o.st = 'trot'; o.tgt = -1; return; }
      const px = p.x + 0.5, py = p.y + 0.5, d = Math.hypot(px - o.x, py - o.y);
      if (d < 0.95) { // bite (health.md §3): one per 60 ticks, hit 0.55, severity from the wolves' own stream
        if (now >= o.biteNext) { o.biteNext = now + WOLF.bite.every; if (r() < WOLF.bite.hit) s.injure(p, 'bite', WOLF.bite.sev[0] + r() * (WOLF.bite.sev[1] - WOLF.bite.sev[0]), o); else s.attacked(p, o); }
        o.face = px > o.x ? 1 : -1; return;
      }
      const rush = d < WOLF.rushAt; this.steer(o, px, py, rush ? WOLF.rush : WOLF.stalk, ok); this.stepNoise(o, now, rush ? WOLF.stepTrot : WOLF.stepStalk); return;
    }
    if (o.st === 'chase') { const dz = this.deer.find(d => Math.hypot(d.x - o.x, d.y - o.y) < 1.1); if (dz) { this.killDeer(dz); this.packLeave('The wolves brought down a deer and drift away with it.'); return; } }
    this.steer(o, o.gx, o.gy, o.st === 'circle' ? WOLF.stalk : WOLF.trot, ok); this.stepNoise(o, now, o.st === 'circle' ? WOLF.stepStalk : WOLF.stepTrot);
  }
  stepNoise(o, now, str) { if (o.moved && (now + o.n) % 12 === 0) this.sim.hearing.emit(o.x, o.y, str, 'wolf', o); }

  // ---- once per tick ----
  tick() {
    const s = this.sim, now = s.stats.ticks, w = s.world, hr = s.hour;
    if (now - this.firesAt >= 12) { this.firesAt = now; this.fires = s.fires.map(f => ({ x: f.x + 0.5, y: f.y + 0.5, r: s.weather.rain > 0.3 && !w.roof[w.idx(f.x, f.y)] ? WOLF.fireRain : WOLF.fire })); }
    // storyteller-side: the wolf roll at 20:00 (visitors.md §4; spring chance until seasons exist), deer walking back in
    const day = s.day;
    if (hr >= 20 && this.lastRoll !== day) this.lastRoll = day; // wolf nights are rolled by the storyteller (visitors.md §5)
    if (this.wolfAt >= 0 && s.minute >= this.wolfAt) { this.wolfAt = -1; if (!this.pack) this.arriveWolves(); }
    if (this.herds.length < this.herdCap() && this.herdGoneAt >= 0 && now - this.herdGoneAt >= DEER.respawn) { this.herdGoneAt = -1; this.spawnHerd(true); }
    if (this.herds.length === 0 && this.herdGoneAt < 0) this.herdGoneAt = now;
    // the 08:00 "quiet beauty" second-herd moment is now a storyteller good event (visitors.md §5)
    // meat scent at night: unroofed meat (or a carcass) stack of 10+ draws wolves (and the fox)
    if (now % 12 === 0 && (hr >= 20 || hr < 5)) for (const it of w.items) if (it.alive && (it.type === ITEM.MEAT || it.type === ITEM.CARCASS) && it.count >= 10 && !w.roof[w.idx(it.x, it.y)]) s.hearing.emit(it.x + 0.5, it.y + 0.5, 0.6, 'scent', null);
    for (const o of this.list) if (o.kind === 'wolf' && o.dead && s.minute >= (o.fadeAt || 0)) o.gone = true;
    for (const o of [...this.list]) if (o.gone) { const i = this.list.indexOf(o); if (i >= 0) this.list.splice(i, 1); }
    for (const o of this.list) { if (o.kind === 'deer') { o.px = o.x; o.py = o.y; if (o.moved) o.moved--; this.tickDeer(o, now); } else if (o.kind === 'wolf') { o.px = o.x; o.py = o.y; if (o.moved) o.moved--; this.tickWolf(o, now); } }
    if (this.pack) {
      const ws = this.wolves;
      if (!this.pack.leaving && ((hr >= 5.5 && hr < 20) || ws.some(o => o.health < 0.3) || ws.some(o => s.pawns.filter(p => !p.downed && !p.asleep && !w.roof[w.idx(p.tx, p.ty)] && Math.hypot(p.x + 0.5 - o.x, p.y + 0.5 - o.y) < 4).length >= 2)))
        this.packLeave(hr >= 5.5 && hr < 20 ? 'The wolves slink back into the forest at first light.' : ws.some(o => o.health < 0.3) ? 'A wounded wolf yelps; the pack breaks off and flees.' : 'Faced by several colonists, the wolves back off into the trees.');
      for (const o of ws) {
        if (o.dead && this.sim.minute >= (o.fadeAt || 0)) { o.gone = true; }
        if (o.gone) this.list.splice(this.list.indexOf(o), 1);
      }
      if (!this.wolves.length) this.pack = null;
    }
  }
  wolfNear(x, y, r) { for (const o of this.list) if (o.kind === 'wolf' && Math.hypot(o.x - x, o.y - y) < r) return o; return null; }
  // hunting (sim/animals.md §5): hit chance and the meat a deer gives
  hitChance(p) { const s = this.sim, aw = p.sk.awareness ? p.sk.awareness.lvl : 0; return clamp((0.35 + 0.05 * aw) * (p.traits && p.traits.includes('keen') ? 1.1 : 1) * (1 - 0.3 * s.fogD()) * (s.daylight() < 0.15 ? 0.8 : 1), 0.15, 0.9); }
  herdCap() { return this.sim.seasonVals().si === 3 ? 1 : DEER.herds; }
  meat(p) { const aw = p.sk.awareness ? p.sk.awareness.lvl : 0; return Math.round(MEAT_PER_DEER * (0.85 + 0.03 * aw) * (this.sim.seasonVals().si === 3 ? 0.7 : 1)); }
  toggleHunt(o) { const h = o && this.herds.find(q => q.id === o.herd); if (!h) return null; h.hunt = !h.hunt; return h; }
  // save: everything that isn't a critter object (those are in critters.list)
  save() { return { deerRng: this.deerRng.state(), wolfRng: this.wolfRng.state(), huntRng: this.huntRng.state(), herds: structuredClone(this.herds), nextId: this.nextId, herdGoneAt: this.herdGoneAt, pack: this.pack ? { ...this.pack } : null, wolfDay: this.wolfDay, wolfAt: this.wolfAt, lastRoll: this.lastRoll, fires: this.fires.map(f => ({ ...f })), firesAt: this.firesAt, combatRng: this.sim.combatRng.state(), fleeLog: this.sim.fleeLog || 0 }; }
  load(a) { this.deerRng.setState(a.deerRng); this.wolfRng.setState(a.wolfRng); this.huntRng.setState(a.huntRng); this.herds = a.herds; this.nextId = a.nextId; this.herdGoneAt = a.herdGoneAt; this.pack = a.pack; this.wolfDay = a.wolfDay; this.wolfAt = a.wolfAt; this.lastRoll = a.lastRoll; this.fires = a.fires || []; this.firesAt = a.firesAt ?? -99; if (a.combatRng != null) this.sim.combatRng.setState(a.combatRng); this.sim.fleeLog = a.fleeLog || 0; }
}
