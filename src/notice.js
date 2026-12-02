// Noticing (v0.6): colonists notice what THEY see and hear. Render-side perception layer: it reads the sim and the
// per-colonist vision buffers, never changes the sim (critters live in the sim, so where they are is deterministic).
//  * Sight: a notable thing (sim critter: fox now; later animals / visitors / raiders) entering a colonist's own live
//    vision makes that colonist notice: they turn to look, a small mark pops over their head, a soft warm ring circles
//    the thing, and one quiet alert card names who noticed what and where. Repeats coalesce ("Ilse and Teo spotted ...").
//  * Sound: a critter's footfall a colonist can hear but not see becomes a rough "heard something" ping in the mist:
//    a soft warm glow at an approximate spot (never the exact tile). The farther / quieter the sound, the bigger and
//    vaguer it is; rain shortens how far sound carries and blurs it more. Pawn footsteps, work and the fire never ping.
//  * Anything that wants to be noticed only needs { id, kind, noun, x, y } in sim.critters.list and to emit
//    'creature' ripples with itself as the source. No per-frame allocation in the steady state; work is O(pawns x critters).
import { clamp } from './noise.js';
import { hearRange } from './hearing.js';
import { SKILLS } from './people.js';

const SEE_ON = 0.34, SEE_OFF = 0.1;      // hysteresis on the colonist's own vision buffer at the thing's tile
const LOOK_S = 2.6;                      // how long a noticing colonist keeps looking
const ALERT_SIGHT_CD = 25, ALERT_HEAR_CD = 30, COALESCE_S = 5, ALERT_LIFE = 9;
const PING_EST_S = 2.4, PING_FADE = 4.6, MAX_PINGS = 4;
const DIRS = ['east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east'];
const dirWord = (dx, dy) => DIRS[((Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) % 8) + 8) % 8];
const first = p => p.name.split(' ')[0];
const names = a => a.length === 1 ? a[0] : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];

// v0.10: one card per herd / per pack, not per animal; wolves get the danger style
const alertKey = o => o.kind === 'wolf' ? 'pack' : o.kind === 'deer' ? 'herd' + o.herd : o.id;
const alertWhat = (s, o) => o.kind === 'wolf' ? (s.animals && s.animals.wolves.length > 1 ? 'wolves' : 'a wolf') : o.kind === 'deer' ? (s.animals && s.animals.deer.filter(d => d.herd === o.herd).length > 1 ? 'deer' : o.noun) : o.noun;

export class Notice {
  constructor(R) {
    this.R = R; this.lvlSeen = R.sim.levelSeq || 0; this.cardSeen = R.sim.cardSeq || 0; this.lastLevelCard = -1e9; this.watched = new WeakSet(); this.seen = new Map(); this.lastSight = new Map(); this.lastHeard = new Map(); this.pings = []; this.marks = []; this.rings = [];
    this.alerts = []; this.box = typeof document !== 'undefined' ? document.getElementById('letters') : null; this.pan = null;
    this.stats = { sight: 0, heard: 0, pings: 0 };
  }
  // the colonist's own sight of a world point, from its own vision buffer (not the shared fog, not the camera)
  sees(p, x, y) {
    const V = this.R.vision; if (!V.enabled) { return Math.hypot(x - p.x - 0.5, y - p.y - 0.5) < 7 ? 1 : 0; }
    const e = V.src.get('p' + p.id); if (!e) return 0; const tx = Math.floor(x), ty = Math.floor(y), b = e.bb;
    if (tx < b[0] || tx > b[2] || ty < b[1] || ty > b[3]) return 0; return e.buf[ty * V.W + tx];
  }
  update(dt) {
    const R = this.R, s = R.sim, now = R.time, list = s.critters ? s.critters.list : [];
    // ---- sight ----
    for (const o of list) {
      if (o.dead || o.st === "dead" || o.gone) continue;
      const e = R.sound.cr.get(o.id), ox = e ? e.x : o.x, oy = e ? e.y : o.y;
      for (const p of s.pawns) {
        let arr = this.seen.get(o.id); if (!arr) { arr = []; this.seen.set(o.id, arr); } let st = arr[p.id]; if (!st) st = arr[p.id] = { on: false, off: 99 }; // no per-frame string keys
        const v = p.asleep ? 0 : this.sees(p, ox, oy);
        if (!st.on && v > SEE_ON) { st.on = true; if (st.off > 3) { if (s.watch && s.watch.request(p, o)) continue; this.spot(p, o, ox, oy); } } // v0.7: spotting it makes them stop and watch (sim decides if they can)
        else if (st.on && v < SEE_OFF) { st.on = false; st.off = 0; }
        if (!st.on) st.off += dt;
        const L = R.vision.looks.get(p.id); if (L && L.focus && L.focus.id === o.id && now < L.focus.until) { L.focus.x = ox; L.focus.y = oy; } // keep eyes on it
      }
    }
    // ---- watching (v0.7, sim-driven): a colonist who stopped to look always gets the sighting + keeps the mark, ring and gaze while it lasts
    for (const p of s.pawns) { const w = p.watch; if (!w) continue; const o = w.o;
      if (!this.watched.has(w)) { this.watched.add(w); const e = R.sound.cr.get(o.id); const arr = this.seen.get(o.id); const st = arr && arr[p.id];
        if (st && !st.on) { st.on = true; }
        this.spot(p, o, e ? e.x : o.x, e ? e.y : o.y, true); }
      for (const m of this.marks) if (m.p === p && m.kind === 'see' && m.age > 1) m.age = 1;
      for (const r of this.rings) if (r.p === p && r.o === o && r.age > 1) r.age = 1;
    }
    // ---- level-ups (v0.8, from the sim): a painted moment over the colonist + one card, coalesced / rate-limited
    const seq = s.levelSeq || 0;
    const cs = s.cardSeq || 0; if (cs > this.cardSeen) { const n = Math.min(cs - this.cardSeen, s.cards.length); for (const c of s.cards.slice(-n)) this.alert({ kind: 'food', title: c.title, body: c.body, x: c.x, y: c.y }); this.cardSeen = cs; } // v0.11 sim cards (food)
    if (seq > this.lvlSeen) { const n = Math.min(seq - this.lvlSeen, s.levelUps.length); for (const u of s.levelUps.slice(-n)) this.levelUp(s.pawns[u.id], u.skill, u.level); this.lvlSeen = seq; }
    // ---- fade pings / marks / rings; ease ping estimates ----
    for (const q of this.pings) { q.age += dt; const k = Math.min(1, dt * 1.6); q.x += (q.ex - q.x) * k; q.y += (q.ey - q.y) * k; q.r += (q.er - q.r) * k; }
    this.pings = this.pings.filter(q => q.age < q.life);
    for (const m of this.marks) m.age += dt; this.marks = this.marks.filter(m => m.age < (m.kind === 'level' ? 3.2 : 3.6));
    for (const r of this.rings) r.age += dt; this.rings = this.rings.filter(r => r.age < 3.2);
    // ---- alerts (DOM) ----
    for (const a of this.alerts) if (!a.gone && now - a.t > ALERT_LIFE) { a.gone = true; if (a.el) { a.el.classList.add('out'); setTimeout(() => a.el.remove(), 600); } }
    this.alerts = this.alerts.filter(a => !a.gone || now - a.t < ALERT_LIFE + 1);
    // ---- tap-to-look camera glide ----
    if (this.pan) { const c = R.cam, k = Math.min(1, dt * 5); c.x += (this.pan.x - c.x) * k; c.y += (this.pan.y - c.y) * k; if (Math.hypot(this.pan.x - c.x, this.pan.y - c.y) < 0.05) this.pan = null; R.clampCam(); }
  }
  spot(p, o, ox, oy, watching = false) {
    if (!o || o.dead || o.st === "dead" || o.gone) return;
    const R = this.R, now = R.time;
    if (watching) { this.marks = this.marks.filter(m => !(m.p === p && m.kind === 'see')); this.rings = this.rings.filter(r => !(r.p === p && r.o === o)); }
    this.stats.sight++;
    const L = R.vision.looks.get(p.id); if (L) L.focus = { id: o.id, x: ox, y: oy, until: now + LOOK_S };
    this.marks.push({ p, kind: 'see', age: 0 }); this.rings.push({ o, p, age: 0 });
    for (const q of this.pings) if (q.oid === o.id) q.life = Math.min(q.life, q.age + 0.9); // the mystery is solved: the ping melts away
    for (const h of this.alerts) if (h.kind === 'hear' && h.oid === alertKey(o) && !h.gone) { h.gone = true; if (h.el) h.el.remove(); } // a sighting replaces 'heard something'
    const key = alertKey(o), last = this.lastSight.get(key) ?? -1e9; this.lastSight.set(key, now);
    const px = p.x + 0.5, py = p.y + 0.5, where = dirWord(ox - px, oy - py);
    const a = this.alerts.find(a => a.kind === 'see' && a.oid === key && now - a.t0 < COALESCE_S && !a.gone);
    if (a) { if (!a.who.includes(first(p))) { a.who.push(first(p)); a.t = now; this.render(a); } return; }
    if (now - last < ALERT_SIGHT_CD) return;
    this.alert({ kind: 'see', oid: key, who: [first(p)], what: alertWhat(R.sim, o), where, x: ox, y: oy, danger: o.kind === 'wolf' });
  }
  // called by Sound.emit for every ripple; only critter sounds can ping (not footsteps, work, hauling or the fire)
  heard(q) {
    if (q.kind !== 'creature' || !q.src) return; const R = this.R, s = R.sim, now = R.time, o = q.src;
    if (o.dead || o.st === 'dead' || o.gone) return;
    if (R.vision.enabled && R.vision.at(q.x, q.y) > 0.3) return; // someone can see it: that's sight, not a mystery sound
    const rain = s.weather.rain, range = hearRange(q.str, rain); // same carry rule the critters use (hearing.js)
    let best = null, bd = 1e9; for (const p of s.pawns) { if (p.asleep) continue; const d = Math.hypot(q.x - p.x - 0.5, q.y - p.y - 0.5); if (d < range * (p.hear || 1) && d < bd && this.sees(p, q.x, q.y) < 0.2) { bd = d; best = p; } }
    if (!best) return; this.stats.heard++;
    const err = clamp((0.8 + bd * 0.22) / Math.sqrt(q.str / 0.5) * (1 + 1.2 * rain), 1.2, 9);
    let pg = this.pings.find(g => g.oid === o.id);
    if (pg && now - pg.at < PING_EST_S) { pg.life = Math.max(pg.life, pg.age + PING_FADE * 0.75); return; } // coalesce: one vague spot per source
    const a = Math.random() * 6.283, r = err * (0.3 + 0.6 * Math.random()), ex = q.x + Math.cos(a) * r, ey = q.y + Math.sin(a) * r * 0.85;
    if (!pg) { if (this.pings.length >= MAX_PINGS) this.pings.shift(); pg = { oid: o.id, x: ex, y: ey, r: err, age: 0, seed: Math.random() * 6 }; this.pings.push(pg); this.stats.pings++; }
    Object.assign(pg, { ex, ey, er: err, at: now, life: pg.age + PING_FADE, rain }); if (pg.age > 1.2) pg.age = 1.2; // re-bloom softly
    const L = R.vision.looks.get(best.id), tk = 'turn' + best.id; // the hearer glances toward the sound (which may turn hearing into sight)
    if (L && !(L.focus && now < L.focus.until) && now - (this.lastHeard.get(tk) ?? -1e9) > 7) { this.lastHeard.set(tk, now); L.focus = { id: 'heard', x: ex, y: ey, until: now + 1.9 }; }
    if (now - (this.lastSight.get(o.id) ?? -1e9) < 30) return; // they already know it's the fox
    const key = best.id + ':' + o.id, last = this.lastHeard.get(key) ?? -1e9; const what = q.str > 0.65 ? 'something running' : 'something moving';
    const al = this.alerts.find(a => a.kind === 'hear' && a.oid === alertKey(o) && now - a.t0 < COALESCE_S && !a.gone);
    if (al) { if (!al.who.includes(first(best))) { al.who.push(first(best)); al.t = now; this.render(al); } this.lastHeard.set(key, now); return; }
    const lastAny = this.lastHeard.get('any' + o.id) ?? -1e9; if (now - last < ALERT_HEAR_CD || now - lastAny < ALERT_HEAR_CD + 10) return; this.lastHeard.set(key, now); this.lastHeard.set('any' + o.id, now);
    this.marks.push({ p: best, kind: 'hear', age: 0 });
    this.alert({ kind: 'hear', oid: alertKey(o), danger: o.kind === 'wolf', who: [first(best)], what, where: dirWord(ex - best.x - 0.5, ey - best.y - 0.5), x: ex, y: ey, ping: pg });
  }
  levelUp(p, skill, level) {
    const now = this.R.time; this.marks = this.marks.filter(m => !(m.p === p && m.kind === 'level')); this.marks.push({ p, kind: 'level', age: 0, text: SKILLS[skill].label + ' ' + level });
    const line = first(p) + ' · ' + SKILLS[skill].label + ' ' + level;
    const a = this.alerts.find(a => a.kind === 'level' && !a.gone && now - a.t0 < 12);
    if (a) { if (!a.lines.includes(line)) { a.lines.push(line); a.t = now; this.render(a); } return; }
    if (now - this.lastLevelCard < 12) return; this.lastLevelCard = now;
    this.alert({ kind: 'level', lines: [line], who: [first(p)], x: p.x + 0.5, y: p.y + 0.5 });
  }
  alert(a) {
    a.t = a.t0 = this.R.time; this.alerts.push(a); if (!this.box) return;
    const el = document.createElement('div'); el.className = 'notice ' + a.kind + (a.danger ? ' danger' : ''); a.el = el;
    el.onclick = () => { const x = a.ping ? a.ping.x : a.x, y = a.ping ? a.ping.y : a.y; this.pan = { x, y }; a.t = this.R.time - ALERT_LIFE + 1.5; };
    this.render(a); this.box.prepend(el);
    const all = this.box.querySelectorAll('.notice'); for (let i = 2; i < all.length; i++) all[i].remove(); // never more than two
  }
  render(a) {
    if (!a.el) return;
    if (a.kind === 'food') { a.el.innerHTML = `<i>🔪</i><span><b>${a.title}</b><em>${a.body}</em></span>`; return; }
    if (a.kind === 'level') { a.el.innerHTML = `<i>★</i><span><b>${a.lines.length > 1 ? 'Getting better' : a.lines[0].split(' · ')[0] + ' is getting better'}</b><em>${a.lines.length > 1 ? a.lines.slice(-3).join(' · ') : a.lines[0].split(' · ')[1] + ' · tap to look'}</em></span>`; return; } const verb = a.kind === 'see' ? 'spotted' : 'heard';
    a.el.innerHTML = `<i>${a.kind === 'see' ? '!' : '?'}</i><span><b>${names(a.who)} ${verb} ${a.what}</b><em>to the ${a.where} · tap to look</em></span>`;
  }
  drawLevel(g, m, alpha, Z) { // a warm burst of painted rays and a little rising ribbon with the skill name
    const R = this.R, p = m.p, px = p.px ?? p.x, py = p.py ?? p.y, [sx, sy0] = R.toScreen(px + (p.x - px) * alpha + 0.5, py + (p.y - py) * alpha + 0.5);
    const t = m.age, f = clamp(t / 0.2, 0, 1) * clamp((3.2 - t) / 0.9, 0, 1), sy = sy0 - Math.max(34, Z * 1.05) - t * 6, rr = Math.max(14, Z * 0.42) * (0.6 + 0.4 * clamp(t / 0.5, 0, 1));
    g.save(); g.globalAlpha = f; g.translate(sx, sy0 - Math.max(14, Z * 0.45));
    const gr = g.createRadialGradient(0, 0, 0, 0, 0, rr * 1.6); gr.addColorStop(0, 'rgba(255,226,150,0.55)'); gr.addColorStop(1, 'rgba(255,226,150,0)'); g.fillStyle = gr; g.beginPath(); g.arc(0, 0, rr * 1.6, 0, 6.2832); g.fill();
    g.strokeStyle = 'rgba(255,236,180,0.9)'; g.lineCap = 'round'; g.lineWidth = Math.max(2, Z * 0.06);
    for (let i = 0; i < 9; i++) { const a = i / 9 * 6.2832 + t * 0.6, r0 = rr * (0.55 + 0.2 * clamp(t, 0, 1)), r1 = rr * (1.05 + 0.25 * Math.sin(i * 2.3)); g.beginPath(); g.moveTo(Math.cos(a) * r0, Math.sin(a) * r0 * 0.8); g.lineTo(Math.cos(a) * r1, Math.sin(a) * r1 * 0.8); g.stroke(); }
    g.restore(); g.save(); g.globalAlpha = f;
    const fs = Math.max(12, Math.round(Z * 0.3)); g.font = `700 ${fs}px system-ui,sans-serif`; const label = '★ ' + m.text, w = g.measureText(label).width + fs * 1.1, h = fs * 1.6;
    g.fillStyle = 'rgba(20,14,8,0.45)'; g.beginPath(); g.roundRect(sx - w / 2 + 1, sy - h / 2 + 2, w, h, h / 2); g.fill();
    g.fillStyle = '#F6DDA4'; g.beginPath(); g.roundRect(sx - w / 2, sy - h / 2, w, h, h / 2); g.fill();
    g.fillStyle = '#6A3412'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(label, sx, sy + 1); g.restore();
  }
  drawTrail(g) {
    const R = this.R, Z = R.cam.zoom; g.save();
    for (const o of R.sim.critters.list) { const t = o.trail; if (!t) continue; const n = t.length / 3;
      for (let i = 0; i < n; i++) { const [sx, sy] = R.toScreen(t[i * 3], t[i * 3 + 1]), a = 0.25 + 0.7 * i / n; g.fillStyle = t[i * 3 + 2] ? `rgba(255,170,70,${a})` : `rgba(235,240,255,${a})`; g.beginPath(); g.arc(sx, sy, Math.max(2, Z * 0.07), 0, 6.2832); g.fill(); }
      const [fx, fy] = R.toScreen(o.x, o.y); g.strokeStyle = '#FF9A3C'; g.lineWidth = 3; g.beginPath(); g.arc(fx, fy, Math.max(9, Z * 0.4), 0, 6.2832); g.stroke();
      g.font = '700 14px system-ui'; g.fillStyle = '#FFE2B0'; g.fillText('fox' + (o.lure ? ' (following ' + o.lure.kind + ')' : ''), fx + Math.max(12, Z * 0.45), fy - 6); }
    g.restore();
  }
  // ---- drawing (after the light/fog grade, beside the ripples) ----
  draw(g, alpha) {
    const R = this.R, Z = R.cam.zoom, tm = R.time;
    if (R.sim.critters && R.sim.critters.track) this.drawTrail(g); // debug (?trail): the fox's path, warm where it was following a noise
    if (!this.pings.length && !this.marks.length && !this.rings.length) return;
    g.save();
    for (const q of this.pings) { // a soft warm smudge of light in the mist, breathing, with one feathered brush ring
      const [sx, sy] = R.toScreen(q.x, q.y), rr = Math.max(14, q.r * Z), f = clamp(q.age / 0.7, 0, 1) * clamp((q.life - q.age) / 1.6, 0, 1), br = 0.85 + 0.15 * Math.sin(tm * 2.2 + q.seed);
      const wet = q.rain || 0; const c = wet > 0.3 ? '226,232,240' : '255,222,160';
      const gr = g.createRadialGradient(sx, sy, 0, sx, sy, rr * br); gr.addColorStop(0, `rgba(${c},${0.42 * f})`); gr.addColorStop(0.45, `rgba(${c},${0.2 * f})`); gr.addColorStop(1, `rgba(${c},0)`);
      g.fillStyle = gr; g.beginPath(); g.ellipse(sx, sy, rr * br, rr * br * 0.8, 0, 0, 6.2832); g.fill();
      const ph = ((tm * 0.45 + q.seed) % 1), ra = rr * (0.35 + ph * 0.75); g.lineCap = 'round';
      for (let k = 0; k < 3; k++) { const a0 = q.seed + k * 2.1 + ph * 0.6; g.strokeStyle = `rgba(${c},${0.55 * f * (1 - ph)})`; g.lineWidth = Math.max(1.4, Z * 0.06) * (1 - ph * 0.5); g.beginPath(); g.ellipse(sx, sy, ra, ra * 0.8, 0, a0, a0 + 1.5); g.stroke(); }
    }
    for (const r of this.rings) { // warm ring around a spotted thing
      const e = R.sound.cr.get(r.o.id); if (!e) continue; const [sx, sy] = R.toScreen(e.x, e.y), f = clamp(r.age / 0.25, 0, 1) * clamp((3.2 - r.age) / 1, 0, 1), rad = Math.max(12, Z * 0.62) * (1 + 0.08 * Math.sin(tm * 5));
      if (r.age < 2) { const p = r.p, [px, py] = R.toScreen((p.px ?? p.x) + (p.x - (p.px ?? p.x)) * alpha + 0.5, (p.py ?? p.y) + (p.y - (p.py ?? p.y)) * alpha + 0.2), d = Math.hypot(sx - px, sy - py); // a faint dotted gaze line: who is looking
        if (d > rad * 2) { const ux = (sx - px) / d, uy = (sy - py) / d, gf = f * clamp((2 - r.age) / 0.8, 0, 1); g.setLineDash([0.1, Math.max(7, Z * 0.24)]); g.lineCap = 'round'; g.beginPath(); g.moveTo(px + ux * Z * 0.45, py + uy * Z * 0.45); g.lineTo(sx - ux * rad * 1.1, sy - uy * rad * 1.1);
          g.strokeStyle = `rgba(30,20,10,${0.3 * gf})`; g.lineWidth = Math.max(4, Z * 0.13); g.stroke(); g.strokeStyle = `rgba(255,232,186,${0.85 * gf})`; g.lineWidth = Math.max(2.5, Z * 0.085); g.stroke(); g.setLineDash([]); } }
      g.strokeStyle = `rgba(30,20,10,${0.35 * f})`; g.lineWidth = Math.max(3, Z * 0.11); g.beginPath(); g.ellipse(sx, sy + Z * 0.05, rad, rad * 0.72, 0, 0, 6.2832); g.stroke();
      g.strokeStyle = `rgba(255,226,168,${0.9 * f})`; g.lineWidth = Math.max(1.6, Z * 0.055); g.stroke();
    }
    for (const m of this.marks) { // small painted mark over the noticing colonist's head: "!" saw, "?" heard
      if (m.kind === 'level') { this.drawLevel(g, m, alpha, Z); continue; }
      const p = m.p, px = p.px ?? p.x, py = p.py ?? p.y, x = px + (p.x - px) * alpha + 0.5, y = py + (p.y - py) * alpha + 0.5; const [sx, sy0] = R.toScreen(x, y);
      const f = clamp(m.age / 0.18, 0, 1) * clamp((3.6 - m.age) / 0.8, 0, 1), pop = 1 + 0.25 * Math.max(0, 1 - m.age / 0.3), r = Math.max(9, Z * 0.2) * pop, sy = sy0 - Math.max(30, Z * 0.95) - Math.sin(m.age * 3) * 2;
      g.globalAlpha = f; g.fillStyle = 'rgba(20,14,8,0.45)'; g.beginPath(); g.ellipse(sx + 1, sy + 2, r, r * 0.94, 0, 0, 6.2832); g.fill();
      g.fillStyle = m.kind === 'see' ? '#F6DDA4' : '#E4E6EE'; g.beginPath(); g.ellipse(sx, sy, r, r * 0.94, 0, 0, 6.2832); g.fill();
      g.beginPath(); g.moveTo(sx - r * 0.3, sy + r * 0.8); g.lineTo(sx, sy + r * 1.35); g.lineTo(sx + r * 0.25, sy + r * 0.8); g.fill();
      if (m.kind === 'see' && p.watch) { const W = p.watch, left = clamp((W.until - R.sim.stats.ticks) / (W.until - W.start), 0, 1); // watching: a ring that runs down until they go back to work
        g.lineCap = 'round'; g.strokeStyle = 'rgba(30,20,10,0.45)'; g.lineWidth = Math.max(4, r * 0.42); g.beginPath(); g.arc(sx, sy, r * 1.45, 0, 6.2832); g.stroke();
        g.strokeStyle = '#F6DDA4'; g.lineWidth = Math.max(2.4, r * 0.26); g.beginPath(); g.arc(sx, sy, r * 1.45, -Math.PI / 2, -Math.PI / 2 + 6.2832 * left); g.stroke(); }
      g.fillStyle = m.kind === 'see' ? '#7A3B16' : '#3E4A66'; g.font = `800 ${Math.round(r * 1.4)}px system-ui,sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(m.kind === 'see' ? '!' : '?', sx, sy + r * 0.06);
      g.globalAlpha = 1; g.textAlign = 'start'; g.textBaseline = 'alphabetic';
    }
    g.restore();
  }
}
