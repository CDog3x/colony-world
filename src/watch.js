// Watching (v0.7): a colonist who spots a critter stops for a moment to look at it, then gets back to work.
// Sim-side and deterministic (no randomness): sight is a cheap line-of-sight test from the colonist's facing, kept a
// little tighter than the renderer's vision cone so a watcher can always actually see what they're watching.
// Not annoying: one watcher per critter at a time, a camp-wide gap between watches, a per-colonist cooldown, no
// chasing / fleeing / job abandonment. The job generator simply isn't advanced while watching, so it resumes exactly.
import { T, K } from './world.js';
import { XP, owlSight } from './people.js';

const DIR_A = { E: 0, S: Math.PI / 2, W: Math.PI, N: -Math.PI / 2 };
const angDiff = (a, b) => { let d = a - b; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };
export const WATCH = { ticks: 36, cooldown: 600, campGap: 240, every: 6, cone: 0.75, close: 2.2 };

export class Watch {
  constructor(sim) { this.sim = sim; this.next = new Map(); this.campNext = 0; this.on = true; sim.stats.watches = 0; }
  // can colonist p see world point (x, y) right now? facing cone + range by light/rain, walls & rock block, trees thin it
  sees(p, x, y) {
    const s = this.sim, w = s.world, px = p.x + 0.5, py = p.y + 0.5, dx = x - px, dy = y - py, d = Math.hypot(dx, dy);
    if (w.roof[w.idx(p.tx, p.ty)]) return false; // indoors
    const dark = 1 - s.daylight(), range = (8.4 - 4.2 * dark * (2 - (p.nightVis || 1) * owlSight(p, s.hour))) * (1 - 0.15 * s.weather.rain) * (p.sight || 1); // v0.8: race / Keen Eyes / Awareness / night sight
    if (d > range) return false; if (d > WATCH.close && Math.abs(angDiff(Math.atan2(dy, dx), DIR_A[p.dir || 'S'])) > WATCH.cone) return false;
    let att = 1, last = -1; const n = Math.ceil(d / 0.4);
    for (let i = 1; i < n; i++) { const tx = Math.floor(px + dx * i / n), ty = Math.floor(py + dy * i / n), j = ty * w.W + tx; if (j === last) continue; last = j;
      if (w.terrain[j] === T.ROCK) return false; const th = w.thing(tx, ty); if (th) { if (th.kind === K.WALL || th.kind === K.DOOR) return false; if (th.kind === K.TREE) { att *= 0.8 * (p.treeAtt || 0.86) / 0.86; if (att < 0.45) return false; } } }
    return true;
  }
  tick() {
    const s = this.sim, now = s.stats.ticks; if (!this.on) return;
    for (const p of s.pawns) if (p.watch && now >= p.watch.until) this.end(p);
    if (now < this.campNext) return;
    for (const o of s.critters.list) {
      if (o.kind === 'wolf') continue; // v0.10: wolves are a threat (sim.threatCheck), not a pretty sight
      if (s.pawns.some(p => p.watch && p.watch.oid === o.id)) continue;
      for (const p of s.pawns) {
        if ((now + p.id * 2) % WATCH.every || p.asleep || p.watch || !p.job || now < (this.next.get(p.id) || 0)) continue;
        if (!this.sees(p, o.x, o.y)) continue;
        this.start(p, o); return; // one new watcher per tick: never freeze the whole camp
      }
    }
  }
  // the renderer's own-vision sighting (notice.js) can ask too: treated like player input, under the same rules
  request(p, o) {
    const s = this.sim, now = s.stats.ticks; if (!this.on || now < this.campNext || p.asleep || p.watch || !p.job || now < (this.next.get(p.id) || 0)) return false;
    if (o.kind === 'wolf' || s.pawns.some(q => q.watch && q.watch.oid === o.id)) return false; this.start(p, o); return true;
  }
  start(p, o) {
    const s = this.sim, now = s.stats.ticks;
    p.watch = { oid: o.id, o, start: now, until: now + WATCH.ticks, dir: p.dir, facing: p.facing, jobName: p.jobName, anim: p.workAnim, moving: p.moving };
    const dx = o.x - p.x - 0.5, dy = o.y - p.y - 0.5; p.dir = Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'E' : 'W') : (dy > 0 ? 'S' : 'N'); if (Math.abs(dx) > 0.2) p.facing = dx > 0 ? 1 : -1;
    if (!(s.minute < (s.sightLogNext || 0))) { s.sightLogNext = s.minute + 180; s.log(p.name.split(' ')[0] + ' stopped to watch ' + o.noun + '.', o.kind === 'fox' ? 'sight' : 'deer'); } // v0.9 colony log: at most one sighting per 3 game hours
    p.jobName = 'Watching ' + o.noun; p.workAnim = 0; p.moving = 0;
    this.next.set(p.id, now + WATCH.cooldown); this.campNext = now + WATCH.campGap; s.stats.watches++; s.xp(p, 'awareness', XP.watch); if (o.kind === 'fox' && p.foxDay !== s.day) { p.foxDay = s.day; s.xp(p, 'awareness', XP.firstFoxToday); } // spec §2 (watch cooldown already > 1 game hour per source)
  }
  end(p) { const w = p.watch; p.dir = w.dir; p.facing = w.facing; if (p.jobName.startsWith('Watching')) p.jobName = w.jobName; p.workAnim = w.anim; p.watch = null; }
  // keep the head turned toward it while it moves; returns true while the colonist is busy watching (skip their job)
  hold(p) { if (!p.watch) return false; const o = p.watch.o, dx = o.x - p.x - 0.5, dy = o.y - p.y - 0.5; p.dir = Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'E' : 'W') : (dy > 0 ? 'S' : 'N'); if (Math.abs(dx) > 0.2) p.facing = dx > 0 ? 1 : -1; p.moving = 0; return true; }
}
