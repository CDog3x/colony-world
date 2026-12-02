// Critters (v0.6): small wild things that live in the simulation so colonists can notice them deterministically.
// For now one fox. The interface is what later animals / visitors / raiders plug into: each critter has an id, kind,
// a display noun, a fractional position (x, y) with the previous tick's (px, py) for render interpolation, and
// `noise` (how loud its footfalls are; the renderer turns footfalls into ripples and 'heard' pings).
// Own RNG stream, so adding critters doesn't change any other random draw in the sim (48 h results stay identical).
import { T, K } from './world.js';
import { mulberry32 } from './noise.js';

// curious: drawn toward sounds at least `min` loud, lurking around `standoff` tiles from the source; `keep` = ticks of interest
export const CRITTER = { fox: { noun: 'a fox', walk: 0.092, flee: 0.22, noise: 0.5, fleeNoise: 0.75, wary: 4.5, curious: { min: 0.6, standoff: 7.5, keep: 240, chance: 0.85 } } };

export class Critters {
  constructor(sim, seed) {
    this.sim = sim; this.rng = mulberry32(seed * 97 + 11); this.list = [];
    this.lureRng = mulberry32(seed * 131 + 7); this.lureOn = true; // v0.7 curiosity has its own stream too (adds no draws to the wander stream)
    this.spawn('fox');
  }
  passable(x, y) { const w = this.sim.world; if (!w.inb(x, y)) return false; const i = w.idx(x, y), t = w.terrain[i]; if (t === T.DEEP || t === T.ROCK || w.roof[i]) return false; const th = w.thing(x, y); return !th || th.kind === K.TREE || th.kind === K.BUSH; }
  spawn(kind) { // in shade, 13-21 tiles from camp
    const w = this.sim.world, c = w.start, r = this.rng;
    for (let k = 0; k < 300; k++) { const a = r() * 6.283, d = 13 + r() * 8, x = Math.round(c.x + Math.cos(a) * d), y = Math.round(c.y + Math.sin(a) * d);
      if (this.passable(x, y) && w.shade[w.idx(x, y)] > 0.3) { const o = { id: kind + this.list.length, kind, noun: CRITTER[kind].noun, x: x + 0.5, y: y + 0.5, px: x + 0.5, py: y + 0.5, tx: x, ty: y, vx: 0, vy: 0, wait: 0, face: 1, fleeing: false }; this.list.push(o); return o; } }
    return null;
  }
  // curiosity (v0.7): once a second, the loudest audible colony noise (hearing.js, rain-aware) may catch its interest
  listen(o, cu) {
    const s = this.sim, now = s.stats.ticks;
    if (o.lure && now > o.lure.until) o.lure = null;
    if (now % 12) return;
    const q = s.hearing.listen(o.x, o.y, cu.min); if (!q) return;
    if (o.lure && o.lure.src === q.src) { o.lure.x = q.x; o.lure.y = q.y; o.lure.until = now + cu.keep; return; } // still going: keep coming
    if (this.lureRng() > cu.chance) return; // sometimes it just doesn't care
    const d = Math.hypot(q.x - o.x, q.y - o.y); o.lure = { x: q.x, y: q.y, src: q.src, kind: q.kind, pull: Math.min(1.5, q.str * (1 - 0.4 * s.weather.rain) * 12 / Math.max(6, d)), until: now + cu.keep };
  }
  place(o, x, y) { Object.assign(o, { x: x + 0.5, y: y + 0.5, px: x + 0.5, py: y + 0.5, tx: x, ty: y, wait: 0, lure: null }); }
  tick() {
    const s = this.sim, w = s.world, c = w.start, r = this.rng;
    for (const o of this.list) {
      if (o.kind !== 'fox') continue; // v0.10: deer and wolves are ticked by animals.js
      o.px = o.x; o.py = o.y; const K2 = CRITTER[o.kind];
      if (this.track && s.stats.ticks % 6 === 0) { (o.trail || (o.trail = [])).push(o.x, o.y, o.lure ? 1 : 0); if (o.trail.length > 900) o.trail.splice(0, 3); } // debug trail (?trail), read-only
      let near = null; for (const p of s.pawns) if (Math.hypot(p.x + 0.5 - o.x, p.y + 0.5 - o.y) < K2.wary) near = p;
      // v0.10 wolf omen (sim/animals.md §2): a wolf within 15 tiles and the fox drops every lure, bolts away and yips once
      const A = s.animals, wolf = A && A.pack ? A.wolfNear(o.x, o.y, 15) : null;
      if (wolf) { near = { x: wolf.x - 0.5, y: wolf.y - 0.5 }; o.lure = null; if (!A.pack.yip) { A.pack.yip = true; s.hearing.emit(o.x, o.y, 0.55, 'yip', o); s.log('The fox bolts, yipping.', 'wolf'); } }
      o.fleeing = !!near;
      if (this.lureOn && K2.curious && !wolf) this.listen(o, K2.curious);
      if (o.wait > 0 && !near) { o.wait--; continue; }
      const dx = o.tx + 0.5 - o.x, dy = o.ty + 0.5 - o.y, dd = Math.hypot(dx, dy);
      if (dd < 0.02) { // next tile: wander, prefer cover, keep heading, flee colonists, stay in the woods around camp
        let best = null, bs = -1e9; const cx = Math.floor(o.x), cy = Math.floor(o.y);
        for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) { const x = cx + ox, y = cy + oy; if (!this.passable(x, y)) continue;
          let sc = r() + w.shade[w.idx(x, y)] * 0.8 + (ox === o.vx && oy === o.vy ? 0.7 : 0);
          if (near) sc += (Math.hypot(x - near.x, y - near.y) - Math.hypot(cx - near.x, cy - near.y)) * 3;
          const dc = Math.hypot(x - c.x, y - c.y), L = o.lure;
          if (L && !near) { // curious: close in on the noise, but lurk at a standoff instead of walking into camp
            const dn = Math.hypot(x + 0.5 - L.x, y + 0.5 - L.y), d0 = Math.hypot(cx + 0.5 - L.x, cy + 0.5 - L.y), sd = K2.curious.standoff;
            sc += (d0 > sd ? (d0 - dn) * 2.2 : (dn - d0) * 1.5) * L.pull; if (dn < sd - 1.5) sc -= (sd - 1.5 - dn) * 2;
            if (dc > 28) sc -= (dc - 28); if (dc < 7.5) sc -= (7.5 - dc) * 2;
            for (const p of s.pawns) { const dp = Math.hypot(x - p.x, y - p.y); if (dp < K2.wary + 2) sc -= (K2.wary + 2 - dp) * 2; } // curious, not tame: keep out of arm's reach
          } else { if (dc > 22) sc -= (dc - 22); if (dc < 9) sc -= (9 - dc); }
          if (sc > bs) { bs = sc; best = [x, y, ox, oy]; } }
        if (best) { o.tx = best[0]; o.ty = best[1]; o.vx = best[2]; o.vy = best[3]; if (!near && r() < 0.08) o.wait = 12 + Math.floor(r() * 30); }
        if (o.lure && !near && Math.hypot(o.x - o.lure.x, o.y - o.lure.y) < K2.curious.standoff + 1 && o.wait <= 0 && this.lureRng() < 0.35) o.wait = 18 + Math.floor(this.lureRng() * 36); // lurk and listen
        continue;
      }
      const m = Math.min(dd, near ? K2.flee : K2.walk); o.x += dx / dd * m; o.y += dy / dd * m; if (Math.abs(dx) > 0.01) o.face = dx > 0 ? 1 : -1;
    }
  }
}
