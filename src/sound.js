// Sound ripples (v0.5). Render-only: reads the sim, never changes it.
// Things that make noise emit soft expanding rings: footsteps (louder on gravel/sand/water/boards, stronger when
// moving fast), chopping / mining / hammering / hoeing, hauling drops, the campfire, and the fox (a sim critter, v0.6)
// wandering the woods. Rings are drawn after the light/fog grade, so you can see something moving where you can't see it.
// Rain is weather, not a point source, so it makes no rings. Caps: 28 rings, 1 creature.
import { T, K } from './world.js';
import { lerp, clamp } from './noise.js';

const LOUD = { [T.SAND]: 1.1, [T.GRAVEL]: 1.25, [T.ROUGH]: 1.2, [T.ROCK]: 1.2, [T.DIRT]: 0.9, [T.MUD]: 0.85, [T.GRASS]: 0.7, [T.LUSH]: 0.6, [T.SHALLOW]: 1.35, [T.WOODFLOOR]: 1.0 };
const TOOL = { chop: [1.0, 0.62], mine: [1.05, 0.7], hammer: [0.85, 0.5], hoe: [0.5, 0.9], pick: [0.35, 1.1] }; // strength, period (s)

export class Sound {
  constructor(R) {
    this.R = R; this.rip = []; this.st = new Map(); this.fireT = 0; this.enabled = true;
    this.cr = new Map(); // render-side state per sim critter (interpolated pos, footfall accumulator, gait phase)
  }
  emit(x, y, str, kind = 'step', src = null) { if (this.rip.length >= 28) this.rip.shift(); const q = { x, y, str, kind, src, t: 0 }; this.rip.push(q); if (this.R.notice) this.R.notice.heard(q); }
  loudestNear(x, y, r) { let best = null, bs = 0; for (const q of this.rip) { if (q.kind === 'own' || q.t > 0.5) continue; const d = Math.hypot(q.x - x, q.y - y); if (d > 1.2 && d < r && q.str / d > bs) { bs = q.str / d; best = q; } } return best; }
  update(dt, alpha) {
    if (!this.enabled) return; const s = this.R.sim, w = this.R.w; if (dt > 0.25) dt = 0.25; const run = s.speedMul || 1;
    for (const p of s.pawns) {
      const x = lerp(p.px ?? p.x, p.x, alpha) + 0.5, y = lerp(p.py ?? p.y, p.y, alpha) + 0.5; let e = this.st.get(p.id);
      if (!e) { e = { x, y, acc: 0, wt: 0, carry: !!p.carry }; this.st.set(p.id, e); }
      const d = Math.hypot(x - e.x, y - e.y); e.x = x; e.y = y;
      if (p.moving > 0 && d < 1.5 && !p.asleep) { e.acc += d; if (e.acc > 0.8) { e.acc = 0; const t = w.terrain[w.idx(Math.floor(x), Math.floor(y))]; const sp = clamp(d / Math.max(dt, 1e-3) / 2.2, 0.6, 1.5); this.emit(x, y + 0.25, 0.5 * (LOUD[t] || 0.8) * sp * (p.step || 1), 'own'); } }
      const tl = p.workAnim && TOOL[p.tool]; if (tl) { e.wt -= dt; if (e.wt <= 0) { e.wt = tl[1]; this.emit(x + Math.cos(this.R.vision?.looks.get(p.id)?.a || 0) * 0.5, y + Math.sin(this.R.vision?.looks.get(p.id)?.a || 0) * 0.5, tl[0] * (p.workNoise || 1), 'work'); } } else e.wt = 0;
      if (e.carry && !p.carry) this.emit(x, y, 0.6, 'work'); e.carry = !!p.carry;
    }
    this.fireT -= dt; if (this.fireT <= 0) { this.fireT = 2.1; for (const f of s.fires) this.emit(f.x + 0.5, f.y + 0.45, 0.32, 'fire'); }
    this.updateCritters(alpha); this.updateVisitors(alpha);
    for (const q of this.rip) q.t += dt / (0.9 + q.str * 0.9); this.rip = this.rip.filter(q => q.t < 1);
  }
  // critters live in the sim (v0.6); here we only interpolate them and turn their footfalls into ripples
  updateCritters(alpha) {
    const list = this.R.sim.critters ? this.R.sim.critters.list : [];
    if (this.cr.size > list.length) for (const id of [...this.cr.keys()]) if (!list.some(o => o.id === id)) this.cr.delete(id); // gone (left the map, hunted)
    for (const o of list) {
      const x = lerp(o.px, o.x, alpha), y = lerp(o.py, o.y, alpha); let e = this.cr.get(o.id);
      if (!e) { e = { x, y, acc: 0, step: 0, face: o.face }; this.cr.set(o.id, e); }
      const m = Math.hypot(x - e.x, y - e.y); e.x = x; e.y = y; e.face = o.face; if (m > 2) continue; // teleport (placement)
      e.acc += m; e.step += m; if (e.acc > (o.kind === 'fox' ? 0.55 : 1.1)) { e.acc = 0; const str = o.kind === 'fox' ? (o.fleeing ? 0.75 : 0.5) : o.kind === 'deer' ? (o.st === 'flee' ? 0.45 : 0) : (o.st === 'circle' || (o.st === 'hunt' && m < 0.1) ? 0.15 : 0.4); if (str) this.emit(x, y + 0.15, str, 'creature', o); } // v0.10: deer only ripple when bolting; wolves trot 0.40 / stalk 0.15
    }
  }
  updateVisitors(alpha) { // visitor footfalls show through fog like other creatures (sim/visitors.md); fox path unchanged
    const list = this.R.sim.visitors ? this.R.sim.visitors.list : [];
    const ids = new Set(list.map(v => v.id));
    for (const id of [...this.cr.keys()]) if (String(id).startsWith && !ids.has(id) && /^(trader|wanderer|raider|pack)/.test(id)) this.cr.delete(id);
    for (const v of list) {
      const x = lerp(v.px ?? v.x, v.x, alpha), y = lerp(v.py ?? v.y, v.y, alpha); let e = this.cr.get(v.id);
      if (!e) { e = { x, y, acc: 0, step: 0, face: v.facing || 1 }; this.cr.set(v.id, e); }
      const m = Math.hypot(x - e.x, y - e.y); e.x = x; e.y = y; e.face = v.facing || 1; if (m > 2) continue;
      if (!(v.moving > 0)) continue;
      e.acc += m; if (e.acc > 1.0) { e.acc = 0; this.emit(x, y + 0.15, v.kind === 'raider' ? (v.step || 0.15) : 0.4, 'creature', v); }
    }
  }
  // tiny fox, only where a colonist can actually see it (fog decides; remembered ground shows no live movers)
  drawCritter(g, o) { const e = this.cr.get(o.id); if (!e) return; if (o.kind === 'fox') this.drawFox(g, e); else if (this.R.drawAnimal) this.R.drawAnimal(g, o, e); } // v0.10: called from the y-sorted object pass
  drawFox(g, f) {
    const v = this.R.vision ? this.R.vision.at(f.x, f.y) : 1; if (v < 0.08) return;
    const Z = this.R.cam.zoom, [sx, sy] = this.R.toScreen(f.x, f.y), k = Z / 32, legs = Math.sin(f.step * 9) * 2.2 * k;
    g.save(); g.globalAlpha = Math.min(1, v * 1.4); g.translate(sx, sy); g.scale(f.face, 1);
    g.fillStyle = 'rgba(16,22,12,0.4)'; g.beginPath(); g.ellipse(1 * k, 5 * k, 9 * k, 2.6 * k, 0, 0, 7); g.fill();
    g.strokeStyle = '#3a2416'; g.lineWidth = 1.6 * k; g.beginPath(); g.moveTo(-4 * k, 1 * k); g.lineTo(-4 * k + legs, 5 * k); g.moveTo(4 * k, 1 * k); g.lineTo(4 * k - legs, 5 * k); g.stroke();
    g.fillStyle = '#B5622E'; g.beginPath(); g.ellipse(-10 * k, -1 * k, 6 * k, 2.6 * k, -0.35, 0, 7); g.fill(); // tail
    g.fillStyle = '#F2E6D2'; g.beginPath(); g.ellipse(-15 * k, 0.8 * k, 2 * k, 1.6 * k, 0, 0, 7); g.fill();
    g.fillStyle = '#C46E35'; g.beginPath(); g.ellipse(0, -1 * k, 6.5 * k, 3.4 * k, 0, 0, 7); g.fill(); // body
    g.fillStyle = '#D98446'; g.beginPath(); g.ellipse(-1 * k, -2.4 * k, 5 * k, 1.6 * k, 0, 0, 7); g.fill();
    g.fillStyle = '#C46E35'; g.beginPath(); g.ellipse(6.5 * k, -3.5 * k, 3.2 * k, 2.6 * k, 0, 0, 7); g.fill(); // head
    g.beginPath(); g.moveTo(9 * k, -4 * k); g.lineTo(12 * k, -2.8 * k); g.lineTo(8.6 * k, -2 * k); g.fill(); // snout
    g.fillStyle = '#3a2416'; g.beginPath(); g.moveTo(5 * k, -5.6 * k); g.lineTo(5.6 * k, -8.2 * k); g.lineTo(7 * k, -5.8 * k); g.moveTo(7.2 * k, -5.6 * k); g.lineTo(8.2 * k, -8 * k); g.lineTo(9 * k, -5.2 * k); g.fill();
    g.fillStyle = '#F2E6D2'; g.beginPath(); g.ellipse(8 * k, -2.2 * k, 2 * k, 0.9 * k, 0, 0, 7); g.fill();
    g.restore();
  }
  // soft painted rings after the grade: a warm light line with a faint dark under-stroke, slightly squashed (ground plane)
  draw(g) {
    if (!this.enabled || !this.rip.length) return; const R = this.R, Z = R.cam.zoom; g.lineCap = 'round';
    for (const q of this.rip) {
      const [sx, sy] = R.toScreen(q.x, q.y); const rad = Z * (0.25 + q.t * (0.7 + q.str * 2.0)); if (sx + rad < 0 || sy + rad < 0 || sx - rad > R.vw || sy - rad > R.vh) continue;
      const v = R.vision ? R.vision.at(q.x, q.y) : 1, fogBoost = 1 + (1 - v) * 0.7;
      const a = Math.pow(1 - q.t, 1.6) * (0.22 + 0.36 * q.str) * fogBoost * (q.kind === 'own' ? 0.75 : 1);
      const col = q.kind === 'fire' ? '255,190,120' : q.kind === 'creature' ? '255,232,196' : '246,236,212';
      for (const [rr, aa] of [[1, 1], [0.6, 0.55]]) {
        // over the v0.5.1 mist a pale ring alone gets lost, so the dark under-stroke and the line weight grow with fog
        g.strokeStyle = `rgba(14,18,12,${Math.min(1, a * aa * (0.35 + 0.45 * (1 - v)))})`; g.lineWidth = Math.max(1.5, Z * 0.07 * (1 + 0.5 * (1 - v))); g.beginPath(); g.ellipse(sx, sy + 1.5, rad * rr, rad * rr * 0.72, 0, 0, 7); g.stroke();
        g.strokeStyle = `rgba(${col},${Math.min(1, a * aa)})`; g.lineWidth = Math.max(1, Z * 0.035 * (1 - q.t * 0.5) * (1 + 0.6 * (1 - v))); g.beginPath(); g.ellipse(sx, sy, rad * rr, rad * rr * 0.72, 0, 0, 7); g.stroke();
      }
    }
  }
}
