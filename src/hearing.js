// Hearing (v0.7): the sim-side sound field that wild things (and later visitors / raiders) react to.
// Every second it collects the colony's noise from what colonists are doing: loud work (chop, mine, hammer), hauling
// drops and footsteps; quiet work (hoeing, picking, eating) and standing still barely register. Anything else can add a
// sound with emit(). listen(x, y, minStr) returns the most compelling sound a listener at (x, y) can hear, using the
// same carry rule as the colonists' own hearing in notice.js: range = (5 + 16·str)·(1 − 0.4·rain).
// Deterministic (reads only sim state, no randomness), and cheap: ~3 pawns + a few transients once a second.
export const WORK_NOISE = { chop: 1.0, mine: 1.05, hammer: 0.85, hoe: 0.3, pick: 0.22, eat: 0 };
export const STEP_NOISE = 0.25, DROP_NOISE = 0.6;
export const hearRange = (str, rain) => (5 + 16 * str) * (1 - 0.4 * rain);
const EVERY = 12; // ticks (1 s at 1x)

export class Hearing {
  constructor(sim) { this.sim = sim; this.sounds = []; this.extra = []; this.carry = new Map(); this.hush = false; }
  emit(x, y, str, kind, src = null) { this.extra.push({ x, y, str, kind, src, ttl: EVERY }); } // plug-in point for later sound makers
  tick() {
    const s = this.sim;
    for (const p of s.pawns) { const had = this.carry.get(p.id) || false; if (had && !p.carry) this.emit(p.x + 0.5, p.y + 0.5, DROP_NOISE * (p.traits && p.traits.includes('quiet') ? 0.6 : 1), 'drop', p); this.carry.set(p.id, !!p.carry); }
    for (const e of this.extra) e.ttl--; this.extra = this.extra.filter(e => e.ttl > 0);
    if (s.stats.ticks % EVERY) return;
    const out = this.sounds; out.length = 0; if (this.hush) { this.extra.length = 0; return; }
    for (const p of s.pawns) {
      if (p.asleep) continue; let str = 0, kind = 'still';
      if (p.workAnim && p.tool in WORK_NOISE) { str = WORK_NOISE[p.tool] * (p.workNoise || 1); kind = p.tool; }
      else if (p.moving) { str = STEP_NOISE * (p.step || 1) * (p.stalking ? 0.5 : 1) * (1 - 0.35 * (s.snowCover || 0)); kind = 'step'; } // v0.10: a stalking hunter's steps ×0.5 // v0.8: Cairnfolk / Heavy-footed are loud, Fernkin / Quiet are not
      if (str > 0) out.push({ x: p.x + 0.5, y: p.y + 0.5, str, kind, src: p });
    }
    for (const e of this.extra) out.push(e);
  }
  // the most compelling (loudness over distance) sound audible at (x, y) with strength >= minStr
  // v0.10 opts: skip = ignore sounds of this kind (a deer doesn't flee its own herd), rangeMul = keener ears (wolves ×1.3)
  listen(x, y, minStr = 0, opts = null) {
    const rain = this.sim.weather.rain, skip = opts && opts.skip, rm = (opts && opts.rangeMul) || 1; let best = null, bs = 0;
    for (const q of this.sounds) { if (q.str < minStr || (skip && q.kind === skip)) continue; const d = Math.hypot(q.x - x, q.y - y); if (d / rm > hearRange(q.str, rain)) continue; const sc = q.str / Math.max(1, d); if (sc > bs) { bs = sc; best = q; } }
    return best;
  }
}
