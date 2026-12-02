// Vision / fog (v0.5). Render-only: never touches the simulation.
// Per-tile visibility on the 96x96 map grid, cast with soft rays from each colonist's *interpolated* position and a
// smoothly turning look angle (close radius always clear + a facing cone). Walls, doors and rock block sight; trees
// soften it. Each source is re-cast round-robin (one per frame), the combined target is eased per tile every frame,
// and the result is written into a tiny (W+2)x(H+2) canvas that is multiplied into the existing 0.25-res light map with
// bilinear smoothing, so there is no new full-screen pass and no tile popping.
import { T, K } from './world.js';
import { hash2, clamp, lerp, smooth } from './noise.js';

const DIR_A = { E: 0, S: Math.PI / 2, W: Math.PI, N: -Math.PI / 2 };
const angDiff = (a, b) => { let d = a - b; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };
// fog tones multiplied into the light map. Remembered = dim and cool but readable (v0.5.1: was 112,120,138).
// Never-seen land is replaced by the veil (prepVeil/drawVeil), so under it the scene is only lightly dimmed.
// v0.5.2: memory is a soft, slightly cool dimming with no haze; unknown land is drawn by the veil (prepVeil/drawVeil), so
// under it the scene only needs the same dimming as memory.
const M0 = [184, 190, 206], U = [238, 240, 246], O = U;
// mist palette by hour (clear sky): [hour, light rgb, shadow rgb]. Light catches the tops of the mist; shadow pools.
const MP = [[0, [78, 92, 140], [30, 38, 74]], [4.6, [78, 92, 140], [30, 38, 74]], [5.5, [214, 174, 190], [116, 100, 140]], [6.3, [246, 216, 164], [172, 140, 122]],
  [7.6, [236, 236, 196], [150, 172, 150]], [16.4, [238, 234, 190], [152, 170, 146]], [17.7, [246, 216, 160], [176, 142, 116]], [18.7, [222, 186, 200], [126, 110, 150]],
  [19.6, [156, 140, 196], [72, 68, 124]], [20.6, [78, 92, 140], [30, 38, 74]], [24, [78, 92, 140], [30, 38, 74]]];
export const MG = 40; // mist margin (tiles) past the map edge, so the overview ring sits under the same mist
// tileable 64x64 fbm for the mist (built once; sampled bilinearly with drifting offsets)
const NS = 64, NM = NS - 1, NZ = (() => { const a = new Float32Array(NS * NS), v = (x, y, p, sd) => hash2(((x % p) + p) % p, ((y % p) + p) % p, sd);
  for (let y = 0; y < NS; y++) for (let x = 0; x < NS; x++) { let s = 0, amp = 0.55, tot = 0;
    for (const [c, sd] of [[8, 11], [16, 12], [32, 13]]) { const f = NS / c, gx = x / f, gy = y / f, ix = Math.floor(gx), iy = Math.floor(gy), fx = gx - ix, fy = gy - iy, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
      const n = lerp(lerp(v(ix, iy, c, sd), v(ix + 1, iy, c, sd), sx), lerp(v(ix, iy + 1, c, sd), v(ix + 1, iy + 1, c, sd), sx), sy); s += n * amp; tot += amp; amp *= 0.5; }
    a[y * NS + x] = s / tot; }
  let lo = 1, hi = 0; for (const q of a) { lo = Math.min(lo, q); hi = Math.max(hi, q); } for (let i = 0; i < a.length; i++) a[i] = (a[i] - lo) / (hi - lo); return a; })();
const ns = (x, y) => { const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, x0 = ix & NM, y0 = iy & NM, x1 = (ix + 1) & NM, y1 = (iy + 1) & NM;
  return lerp(lerp(NZ[y0 * NS + x0], NZ[y0 * NS + x1], fx), lerp(NZ[y1 * NS + x0], NZ[y1 * NS + x1], fx), fy); };

export class Vision {
  constructor(R) {
    this.R = R; const w = R.w; this.w = w; this.W = w.W; this.H = w.H; const N = this.W * this.H;
    this.vis = new Float32Array(N); this.seen = new Float32Array(N); this.tgt = new Float32Array(N); this.opq = new Uint8Array(N);
    this.noise = new Float32Array(N); for (let i = 0; i < N; i++) this.noise[i] = hash2(i % this.W, (i / this.W) | 0, 517);
    this.src = new Map(); this.rr = 0; this.opqAt = -1; this.enabled = true; this.looks = new Map(); this.cost = 0;
    this.c = document.createElement('canvas'); this.c.width = this.W + 2; this.c.height = this.H + 2; this.g = this.c.getContext('2d');
    this.img = this.g.createImageData(this.W + 2, this.H + 2);
    this.mc = document.createElement('canvas'); this.mc.width = this.W + 2 * MG; this.mc.height = this.H + 2 * MG; this.mg = this.mc.getContext('2d');
    this.mimg = this.mg.createImageData(this.mc.width, this.mc.height); this.QQ = new Float32Array(N); this.SS = new Float32Array(N); this.mistCol = [120, 130, 128];
    this.ac = document.createElement('canvas'); this.ac.width = this.mc.width; this.ac.height = this.mc.height; this.acg = this.ac.getContext('2d'); this.aimg = this.acg.createImageData(this.ac.width, this.ac.height);
    this.vc = document.createElement('canvas'); this.vg = this.vc.getContext('2d'); this.veilOn = false;
    this.kc = document.createElement('canvas'); this.kc.width = this.W; this.kc.height = this.H; this.kg = this.kc.getContext('2d'); this.hgt = new Float32Array(N); this.lmk = []; this.lmkAt = -99;
    for (let i = 0; i < this.img.data.length; i += 4) { this.img.data[i] = O[0]; this.img.data[i + 1] = O[1]; this.img.data[i + 2] = O[2]; this.img.data[i + 3] = 255; }
    // the camp clearing starts explored (they just walked in), soft-edged
    const s = w.start; for (let y = 0; y < this.H; y++) for (let x = 0; x < this.W; x++) { const d = Math.hypot(x - s.x, y - s.y); this.seen[y * this.W + x] = 1 - smooth(8, 12, d + (this.noise[y * this.W + x] - 0.5) * 3); }
  }
  // Height (what rises out of the mist), the canopy-mass texture and the landmark list. Every 2 s; ~10k tiles, cheap.
  rebuildLand() { const it = this.landGen(); while (!it.next().done); }
  // time-sliced: each stage costs ~1-3 ms at CPU x4, one stage per vision update
  *landGen() {
    const w = this.w, W = this.W, H = this.H, h0 = new Float32Array(W * H), cn = new Float32Array(W * H), cp = new Float32Array(W * H), lm = [];
    for (let y = 0; y < H; y++, (y % 12 === 0) && (yield)) for (let x = 0; x < W; x++) { const i = y * W + x, t = w.terrain[i];
      if (t === T.ROCK) { let n = 0; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (w.inb(x + dx, y + dy) && w.terrain[w.idx(x + dx, y + dy)] === T.ROCK) n++; h0[i] = Math.max(h0[i], 0.45 + 0.55 * smooth(8, 24, n)); }
      else if (t === T.DEEP || t === T.SHALLOW) h0[i] = -0.25; } // water: mist pools a little thicker over it
    for (const t of w.things) { if (!t.alive || t.kind !== K.TREE) continue; const i = t.y * W + t.x; cn[i] = 1; if (t.variant === 1) cp[i] = 1;
      if (hash2(t.x, t.y, 77) < 0.055 && t.growth > 0.75) { lm.push(t); for (const [dy, v] of [[0, 0.55], [-1, 0.95], [-2, 0.85], [-3, 0.4]]) if (t.y + dy >= 0) h0[(t.y + dy) * W + t.x] = Math.max(h0[(t.y + dy) * W + t.x], v); }
      else h0[i] = Math.max(h0[i], 0.22); }
    yield; const hg = this.hgt; for (let y = 0; y < H; y++, (y % 12 === 0) && (yield)) for (let x = 0; x < W; x++) { let a = 0, n = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue; const wt = dx || dy ? 1 : 2; a += h0[yy * W + xx] * wt; n += wt; } hg[y * W + x] = Math.max(h0[y * W + x] * 0.8, a / n); }
    yield;
    // land impression under the veil: per-tile terrain colour + canopy masses, blurred (5x5) and pulled 40% toward a
    // mid woodland green, so unknown land reads as soft colour fields (water a muted blue band), never as tile detail
    const TC = [[44, 70, 86], [72, 106, 112], [176, 160, 120], [104, 132, 62], [86, 122, 52], [128, 106, 72], [140, 136, 120], [150, 148, 138], [132, 128, 116], [140, 102, 62], [102, 86, 60]];
    const base = new Float32Array(W * H * 3);
    for (let i = 0; i < W * H; i++) { const c = TC[w.terrain[i]] || TC[3]; let r = c[0], g = c[1], bb = c[2]; if (cn[i]) { const p = cp[i]; r = lerp(64, 34, p); g = lerp(92, 62, p); bb = lerp(44, 50, p); } base[i * 3] = r; base[i * 3 + 1] = g; base[i * 3 + 2] = bb; }
    // separable 5-tap (1,2,3,2,1) blur, two passes
    const tmp = new Float32Array(W * H * 3), bl = new Float32Array(W * H * 3), WT = [1, 2, 3, 2, 1];
    for (let y = 0; y < H; y++, (y % 12 === 0) && (yield)) for (let x = 0; x < W; x++) { let r = 0, g = 0, bb = 0, n = 0; for (let k = -2; k <= 2; k++) { const xx = x + k; if (xx < 0 || xx >= W) continue; const j = (y * W + xx) * 3, wt = WT[k + 2]; r += base[j] * wt; g += base[j + 1] * wt; bb += base[j + 2] * wt; n += wt; } const o = (y * W + x) * 3; tmp[o] = r / n; tmp[o + 1] = g / n; tmp[o + 2] = bb / n; }
    for (let y = 0; y < H; y++, (y % 12 === 0) && (yield)) for (let x = 0; x < W; x++) { let r = 0, g = 0, bb = 0, n = 0; for (let k = -2; k <= 2; k++) { const yy = y + k; if (yy < 0 || yy >= H) continue; const j = (yy * W + x) * 3, wt = WT[k + 2]; r += tmp[j] * wt; g += tmp[j + 1] * wt; bb += tmp[j + 2] * wt; n += wt; } const o = (y * W + x) * 3; bl[o] = r / n; bl[o + 1] = g / n; bl[o + 2] = bb / n; }
    yield; const img = this.kg.createImageData(W, H), d = img.data, MIDC = [96, 118, 70];
    for (let y = 0; y < H; y++, (y % 12 === 0) && (yield)) for (let x = 0; x < W; x++) { const j = (y * W + x) * 3, r = bl[j], g = bl[j + 1], bb = bl[j + 2], n = 1;
      const o = (y * W + x) * 4, v = 0.92 + hash2(x, y, 78) * 0.16, mx = w.terrain[y * W + x] === T.ROCK ? 0.15 : 0.4, e = 1 - smooth(0, 9, Math.min(x, y, W - 1 - x, H - 1 - y)); // rock stays stone-coloured; edges fade into the outer wood
      d[o] = lerp(lerp(r / n, MIDC[0], mx), 50, e * 0.9) * v; d[o + 1] = lerp(lerp(g / n, MIDC[1], mx), 72, e * 0.9) * v; d[o + 2] = lerp(lerp(bb / n, MIDC[2], mx), 42, e * 0.9) * v; d[o + 3] = 255; }
    this.kg.putImageData(img, 0, 0); this.lmk = lm;
  }
  rebuildOpacity() {
    const w = this.w, o = this.opq; for (let i = 0; i < o.length; i++) o[i] = w.terrain[i] === T.ROCK ? 2 : 0;
    for (const t of w.things) { if (!t.alive) continue; const i = t.y * this.W + t.x; if (t.kind === K.WALL || t.kind === K.DOOR) o[i] = 2; else if (t.kind === K.TREE && !o[i]) o[i] = 1; }
  }
  pawnPos(p, alpha) { return [lerp(p.px ?? p.x, p.x, alpha) + 0.5, lerp(p.py ?? p.y, p.y, alpha) + 0.5]; }
  // smooth look angle: follows movement, else the job facing; idle colonists glance around or turn toward a nearby noise
  updateLooks(dt, alpha) {
    const s = this.R.sim, snd = this.R.sound;
    for (const p of s.pawns) {
      let L = this.looks.get(p.id); const [x, y] = this.pawnPos(p, alpha);
      if (!L) { L = { a: DIR_A[p.dir || 'S'], x, y, glance: 0, gt: 2 + p.id, want: 0 }; this.looks.set(p.id, L); }
      const vx = x - L.x, vy = y - L.y; L.x = x; L.y = y; let want;
      if (p.moving > 0 && Math.hypot(vx, vy) > 1e-4) { want = Math.atan2(vy, vx); L.glance = 0; }
      else {
        want = DIR_A[p.dir || 'S'];
        if (!p.asleep && !p.workAnim) {
          L.gt -= dt; if (L.gt <= 0) { L.glance = L.glance ? 0 : (Math.random() < 0.5 ? -1 : 1) * (0.7 + Math.random() * 0.8); L.gt = L.glance ? 1.4 + Math.random() : 2.5 + Math.random() * 3; }
          want += L.glance;
          const n = snd && snd.loudestNear(x, y, 8); if (n) want = Math.atan2(n.y - y, n.x - x); // notice: turn toward the sound
        }
      }
      if (L.focus && !p.asleep && this.R.time < L.focus.until) want = Math.atan2(L.focus.y - y, L.focus.x - x); // v0.6: turn to look at what they noticed
      if (p.watch) { const e = this.R.sound.cr.get(p.watch.oid), o = e || p.watch.o; want = Math.atan2(o.y - y, o.x - x); } // v0.7: watching it
      const d = angDiff(want, L.a), rate = 3.2 * dt; L.a += clamp(d, -rate, rate); L.want = want;
    }
  }
  idleDir(p) { const L = this.looks.get(p.id); if (!L) return null; const a = ((L.a % 6.2832) + 6.2832) % 6.2832; return a < 0.785 || a >= 5.498 ? 'E' : a < 2.356 ? 'S' : a < 3.927 ? 'W' : 'N'; }
  sources() {
    const s = this.R.sim, out = []; const dark = 1 - s.daylight();
    for (const p of s.pawns) out.push({ key: 'p' + p.id, p });
    if (dark > 0.3) for (const f of s.fires) out.push({ key: 'f' + f.x + ',' + f.y, f });
    return out;
  }
  cast(src, alpha) {
    const W = this.W, H = this.H, o = this.opq, w = this.w, s = this.R.sim; let e = this.src.get(src.key);
    if (!e) { e = { buf: new Float32Array(W * H), bb: [0, 0, -1, -1] }; this.src.set(src.key, e); }
    const b = e.buf, [ox0, oy0, ox1, oy1] = e.bb; for (let y = oy0; y <= oy1; y++) b.fill(0, y * W + ox0, y * W + ox1 + 1);
    const dark = 1 - s.daylight(), wet = s.weather.rain;
    let x, y, close, range, look = 0, cone = true;
    if (src.p) { const p = src.p; [x, y] = this.pawnPos(p, alpha); const L = this.looks.get(p.id); look = L ? L.a : 0;
      const sg = p.sight || 1, nv = (p.nightVis || 1) * (p.owl && (s.hour >= 21 || s.hour < 6) ? 1.2 : 1); // v0.8: Awareness level x race x Keen Eyes; night sight (race, Night Owl)
      close = lerp(2.7, 1.9, dark) * sg; range = lerp(10.5, 5.2 * nv, dark) * (1 - wet * 0.15) * sg; const fog = 1 - 0.45 * s.fogD(); close *= fog; range *= fog; if (p.asleep) { cone = false; close = 1.4 * fog; }
      const ti = Math.floor(y) * W + Math.floor(x);
      if (w.roof[ti]) { // indoors: the whole room (+ its walls) is clear; outside only the close radius through the door
        const regs = this.R.roofRegions(); for (const r of regs) { const rx0 = Math.ceil(r.x), ry0 = Math.ceil(r.y), rx1 = rx0 + Math.round((r.full.width - 12) / 32) - 1, ry1 = ry0 + Math.round((r.full.height - 14) / 32) - 1;
          if (x >= rx0 && x <= rx1 + 1 && y >= ry0 && y <= ry1 + 1) { for (let yy = Math.max(0, ry0); yy <= Math.min(H - 1, ry1); yy++) for (let xx = Math.max(0, rx0); xx <= Math.min(W - 1, rx1); xx++) b[yy * W + xx] = 1;
            e.bb = [Math.max(0, rx0 - 3), Math.max(0, ry0 - 3), Math.min(W - 1, rx1 + 3), Math.min(H - 1, ry1 + 3)]; }
        }
        cone = false; close = 2.2; range = close;
      }
    } else { x = src.f.x + 0.5; y = src.f.y + 0.5; cone = false; close = 4.2; range = close; }
    const maxR = Math.max(close, range) + 1; const bx0 = Math.max(0, Math.floor(x - maxR)), by0 = Math.max(0, Math.floor(y - maxR)), bx1 = Math.min(W - 1, Math.ceil(x + maxR)), by1 = Math.min(H - 1, Math.ceil(y + maxR));
    const bb = e.bb; e.bb = bb[2] >= 0 && src.p && w.roof[Math.floor(y) * W + Math.floor(x)] ? [Math.min(bb[0], bx0), Math.min(bb[1], by0), Math.max(bb[2], bx1), Math.max(bb[3], by1)] : [bx0, by0, bx1, by1];
    const NR = cone ? 170 : 104, st = 0.4, ta = (src.p && src.p.treeAtt) || 0.86; // Hush see through woods (0.93)
    for (let k = 0; k < NR; k++) {
      const a = (k / NR) * 6.2832; let rr = close;
      if (cone) { const cw = 1 - smooth(0.82, 1.18, Math.abs(angDiff(a, look))); rr = close + (range - close) * cw; }
      const ca = Math.cos(a), sa = Math.sin(a); let att = 1, last = -1;
      for (let d = 0.2; d < rr + 0.6; d += st) {
        const tx = Math.floor(x + ca * d), ty = Math.floor(y + sa * d); if (tx < 0 || ty < 0 || tx >= W || ty >= H) break; const i = ty * W + tx;
        const v = att * (1 - smooth(rr * 0.55, rr + 0.9, d)); if (v > b[i]) b[i] = v;
        if (i !== last) { last = i; if (o[i] === 2 && d > 0.75) break; if (o[i] === 1) { att *= ta; if (att < 0.12) break; } }
      }
    }
  }
  update(dt, alpha) {
    if (!this.enabled) return;
    // half rate: the fog eases slowly and is bilinear-upscaled, so 30 Hz updates read as continuous and halve the cost
    this.acc = (this.acc || 0) + dt; if ((this.tick = (this.tick || 0) + 1) & 1) return; dt = this.acc; this.acc = 0;
    const t0 = performance.now(), w = this.w, W = this.W;
    if (this.R.time - this.opqAt > 0.5) { this.rebuildOpacity(); this.opqAt = this.R.time; }
    if (this.R.time - this.lmkAt > 1) { this.lmkAt = this.R.time; let sig = 0; for (const t of w.things) if (t.alive && t.kind === K.TREE) sig += t.x * 7 + t.y * 13 + 1; for (let i = 0; i < w.terrain.length; i += 1) if (w.terrain[i] === T.ROCK) sig += i % 97;
      if (sig !== this.landSig) { this.landSig = sig; if (this.lmk.length) this.landJob = this.landGen(); else this.rebuildLand(); } } // only when trees or rock actually changed (first build is immediate)
    if (this.landJob && this.landJob.next().done) this.landJob = null;
    this.updateLooks(dt, alpha);
    const srcs = this.sources(); const live = new Set(srcs.map(s => s.key));
    for (const k of this.src.keys()) if (!live.has(k)) this.src.delete(k);
    if (srcs.length) { for (let n = 0; n < 2; n++) { this.cast(srcs[this.rr % srcs.length], alpha); this.rr++; } }
    const tg = this.tgt; tg.fill(0);
    for (const e of this.src.values()) { const [x0, y0, x1, y1] = e.bb, b = e.buf; for (let y = y0; y <= y1; y++) for (let i = y * W + x0, e2 = y * W + x1; i <= e2; i++) if (b[i] > tg[i]) tg[i] = b[i]; }
    const up = Math.min(1, dt * 6), dn = Math.min(1, dt * 2.2), vis = this.vis, seen = this.seen, nz = this.noise, H = this.H;
    for (let i = 0; i < vis.length; i++) { let v = vis[i]; const t = tg[i]; v += (t - v) * (t > v ? up : dn); vis[i] = v; if (v > seen[i]) seen[i] = Math.min(1, seen[i] + (v - seen[i]) * 0.5 + 0.002); }
    // only the on-screen tiles (+2) are written to the fog image, through a 1-2-1 blur so edges stay soft at any zoom
    const R = this.R, [wx0, wy0] = R.toWorld(0, 0), [wx1, wy1] = R.toWorld(R.vw, R.vh);
    const x0 = Math.max(0, Math.floor(wx0) - 2), y0 = Math.max(0, Math.floor(wy0) - 2), x1 = Math.min(W - 1, Math.ceil(wx1) + 2), y1 = Math.min(H - 1, Math.ceil(wy1) + 2);
    if (!this.qv) { this.qv = new Float32Array(W * H); this.qs = new Float32Array(W * H); this.tmp = new Float32Array(W * H); this.tmp2 = new Float32Array(W * H); }
    const qv = this.qv, qs = this.qs, ta = this.tmp, tb = this.tmp2;
    for (let y = Math.max(0, y0 - 1); y <= Math.min(H - 1, y1 + 1); y++) for (let x = Math.max(0, x0 - 1); x <= Math.min(W - 1, x1 + 1); x++) { const i = y * W + x, fr = (nz[i] - 0.5) * 0.12; qv[i] = clamp(vis[i] * 1.12 + fr * vis[i] * (1 - vis[i]) * 2, 0, 1); qs[i] = smooth(0.05, 0.9, seen[i] + fr * 0.5); }
    for (let y = Math.max(0, y0 - 1); y <= Math.min(H - 1, y1 + 1); y++) for (let x = x0; x <= x1; x++) { const i = y * W + x, l = x > 0 ? i - 1 : i, r = x < W - 1 ? i + 1 : i; ta[i] = (qv[l] + 2 * qv[i] + qv[r]) * 0.25; tb[i] = (qs[l] + 2 * qs[i] + qs[r]) * 0.25; }
    const d = this.img.data, WW = W + 2, nt = 1 - R.sim.daylight(), M = [lerp(M0[0], 214, nt), lerp(M0[1], 218, nt), lerp(M0[2], 230, nt)];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = y * W + x, u = y > 0 ? i - W : i, dd = y < H - 1 ? i + W : i; const vv = (ta[u] + 2 * ta[i] + ta[dd]) * 0.25, ss = (tb[u] + 2 * tb[i] + tb[dd]) * 0.25;
      const o = ((y + 1) * WW + x + 1) * 4, q = vv * vv * (3 - 2 * vv), sh = 1 - 0.9 * ss * (1 - ss) * (1 - q); // sh: soft shadow where the mist meets known ground
      d[o] = lerp(lerp(U[0], M[0], ss), 255, q) * sh; d[o + 1] = lerp(lerp(U[1], M[1], ss), 255, q) * sh; d[o + 2] = lerp(lerp(U[2], M[2], ss), 255, q) * sh;
      this.QQ[i] = q; this.SS[i] = ss;
    }
    this.g.putImageData(this.img, 0, 0);
    this.buildMist(wx0, wy0, wx1, wy1);
    this.cost = performance.now() - t0;
  }
  // v0.5.2 veil over never-seen land. Per texel (1 per tile + a 40-tile margin) two small textures are written:
  //   mist (RGBA): coloured by the hour's light (tops) and shadow (pools); density varies (thin patches, wisps, deeper
  //                pockets) and thins over high ground (hill, landmark trees, a little over water) so landmarks rise out;
  //   mask (A):    how unknown the texel is (eased 'seen').
  buildMist(wx0, wy0, wx1, wy1) {
    const R = this.R, W = this.W, H = this.H, MW = this.mc.width, t = R.time, s = R.sim, hr = s.hour, Z = R.cam.zoom;
    let a = MP[0], b = MP[1]; for (let i = 0; i < MP.length - 1; i++) if (hr >= MP[i][0] && hr < MP[i + 1][0]) { a = MP[i]; b = MP[i + 1]; break; }
    const tt = smooth(0, 1, (hr - a[0]) / (b[0] - a[0])), night = 1 - s.daylight(), rain = clamp(s.weather.rain * 1.1 + s.weather.cloud * 0.3, 0, 1);
    const L = [0, 1, 2].map(j => lerp(a[1][j], b[1][j], tt)), D = [0, 1, 2].map(j => lerp(a[2][j], b[2][j], tt));
    const PL = [208, 214, 218], PD = [146, 156, 166], nk = lerp(1, 0.42, night); // pearly rain, darkened at night
    for (let j = 0; j < 3; j++) { L[j] = lerp(L[j], PL[j] * nk, rain * 0.75); D[j] = lerp(D[j], PD[j] * nk, rain * 0.7); }
    this.mistCol = L;
    const amb = R.ambient(0); for (let j = 0; j < 3; j++) { const q = Math.max(0.2, amb[j] / 255 * 0.96); L[j] = Math.min(255, L[j] / q); D[j] = Math.min(255, D[j] / q); } // the veil is lit by the light map later
    this.mistColPre = [lerp(D[0], L[0], 0.7), lerp(D[1], L[1], 0.7), lerp(D[2], L[2], 0.7)];
    const x0 = Math.max(-MG, Math.floor(wx0) - 2), y0 = Math.max(-MG, Math.floor(wy0) - 2), x1 = Math.min(W + MG - 1, Math.ceil(wx1) + 2), y1 = Math.min(H + MG - 1, Math.ceil(wy1) + 2);
    const d = this.mimg.data, m = this.aimg.data, QQ = this.QQ, SS = this.SS, hg = this.hgt, dx1 = t * 0.12, dy1 = t * 0.05, dx2 = -t * 0.035, dy2 = t * 0.02;
    if (!this.nWv) { const n = this.mc.width * this.mc.height; this.nWv = new Float32Array(n); this.nMs = new Float32Array(n); this.nA = new Float32Array(n); this.nOk = new Uint8Array(n); }
    const nWv = this.nWv, nMs = this.nMs, nA = this.nA, nOk = this.nOk, ph = (this.mph = ((this.mph | 0) + 1) & 3);
    const maxA = 1, dmax = lerp(0.82, 0.9, rain); let any = 0;
    for (let y = y0; y <= y1; y++) { const fresh = ((y + MG) & 3) === ph;
      for (let x = x0; x <= x1; x++) {
        const k = (y + MG) * MW + x + MG;
        if (fresh || !nOk[k]) { const n1 = ns(x * 0.8 + dx1, y * 0.9 + dy1), n2 = ns(x * 0.3 + dx2 + 17.3, y * 0.34 + dy2 + 9.1), n3 = ns(x * 1.9 - dx1 * 1.7 + 5, y * 1.7 + 23); // ~10 / 25 / 4-tile features
          nMs[k] = smooth(0.35, 0.8, n2); nWv[k] = n1; nA[k] = n3; nOk[k] = 1; }
        const inMap = x >= 0 && y >= 0 && x < W && y < H, i = inMap ? y * W + x : 0, ss = inMap ? SS[i] : 0, u = 1 - ss, o = k * 4;
        m[o + 3] = u * maxA * 255; if (u > 0.02) any = 1;
        const n1 = nWv[k], pk = nMs[k], n3 = nA[k], hh = inMap ? hg[i] : 0.15;
        // density: thin patches where n1 is low, wisps, deeper pockets where the slow layer peaks; high ground pokes through
        const dens = clamp(0.1 + n1 * 0.46 + pk * 0.26 + (n3 - 0.5) * 0.18, 0.06, 1) * (1 - 0.7 * hh) * dmax;
        const lit = clamp(0.12 + n1 * 1.05 + (n3 - 0.5) * 0.45 - pk * 0.3 + Math.max(0, hh) * 0.2, 0, 1); // wisp tops catch the light
        d[o] = lerp(D[0], L[0], lit); d[o + 1] = lerp(D[1], L[1], lit); d[o + 2] = lerp(D[2], L[2], lit); d[o + 3] = dens * 255;
      } }
    const rx = x0 + MG, ry = y0 + MG, rw = x1 - x0 + 1, rh = y1 - y0 + 1;
    this.mg.putImageData(this.mimg, 0, 0, rx, ry, rw, rh); this.acg.putImageData(this.aimg, 0, 0, rx, ry, rw, rh); this.anyUnknown = any;
  }
  // The veil (never-seen land) at light-map resolution: woodland base, far-map terrain (soft, low detail), canopy masses
  // and the coloured mist, masked to never-seen texels. It is drawn into the scene *before* the light-map composite, so
  // ambient, vignette and firelight light it with no extra pass; the mist colours are pre-divided by the ambient.
  // Rebuilt every other frame unless the camera moved. Landmarks are drawn crisp on top (drawLandmarks).
  prepVeil() {
    if (!this.enabled || !this.anyUnknown) { this.veilOn = false; return; }
    const R = this.R, Z = R.cam.zoom, W = this.W, H = this.H, VS = R.lightScale, vw = R.light.width, vh = R.light.height;
    const key = R.cam.x.toFixed(3) + ',' + R.cam.y.toFixed(3) + ',' + Z.toFixed(3) + ',' + vw + 'x' + vh;
    this.vt = (this.vt | 0) + 1; if (this.veilOn && key === this.vkey && (this.vt & 1)) return; this.vkey = key;
    const c = this.vc, g = this.vg; if (c.width !== vw || c.height !== vh) { c.width = vw; c.height = vh; }
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1; g.imageSmoothingEnabled = true;
    g.fillStyle = 'rgb(50,72,42)'; g.fillRect(0, 0, vw, vh); // the unknown wood beyond the edge: same colour the land texture fades to at the border
    const [fx, fy] = R.toScreen(0, 0);
    g.drawImage(this.kc, fx * VS, fy * VS, W * Z * VS, H * Z * VS);
    const [mx, my] = R.toScreen(-MG, -MG), mw = this.mc.width * Z * VS, mh = this.mc.height * Z * VS;
    g.drawImage(this.mc, mx * VS, my * VS, mw, mh);
    g.globalCompositeOperation = 'destination-in'; g.drawImage(this.ac, mx * VS, my * VS, mw, mh);
    g.globalCompositeOperation = 'source-over'; this.veilOn = true;
  }
  drawVeil(g) { this.prepVeil(); if (!this.veilOn) return; g.imageSmoothingEnabled = true; g.globalCompositeOperation = 'source-over'; g.drawImage(this.vc, 0, 0, this.R.vw, this.R.vh); }
  // Landmarks rising out of the mist, crisp, over the veil: the tallest trees, and at play zoom the hill's granite domes.
  // Strength follows unknown-ness, a little softened so they read as seen through atmosphere.
  drawLandmarks(g) {
    if (!this.veilOn) return; const R = this.R, Z = R.cam.zoom, W = this.W, H = this.H, k = Z / R.S, tr = R.trees, SS = this.SS, sc = R.scale;
    const [wx0, wy0] = R.toWorld(0, 0), [wx1, wy1] = R.toWorld(R.vw, R.vh), tm = R.time, wind = R.sim.wind;
    for (const t of this.lmk) { if (t.x < wx0 - 2 || t.x > wx1 + 2 || t.y < wy0 - 1 || t.y > wy1 + 4) continue; const u = 1 - SS[t.y * W + t.x]; if (u < 0.05) continue;
      const hv = hash2(t.x, t.y, 7), set = t.variant === 1 ? tr.pine : t.variant === 2 ? tr.birch : tr.oak, f = set[Math.floor(hv * set.length)];
      const gs = (0.62 + t.growth * 0.45) * (0.92 + hash2(t.y, t.x, 8) * 0.16), flip = hv > 0.5 ? 1 : -1, skew = Math.sin(tm * (1.0 + wind * 0.5) + hv * 20) * (0.012 + wind * 0.018);
      const [sx, sy] = R.toScreen(t.x, t.y), X = sx + Z * (0.5 + (hash2(t.x, t.y, 9) - 0.5) * 0.25), Y = sy + Z * (0.82 + (hash2(t.x, t.y, 10) - 0.5) * 0.2); g.globalAlpha = u * 0.62;
      R.drawSprite(g, f, X, Y, k * gs, flip, skew); g.setTransform(sc, 0, 0, sc, 0, 0);
      g.globalAlpha = u * 0.7; const cw = Z * 3.2, ch = Z * 1.7; g.drawImage(this.collar(), X - cw / 2, Y - ch * 0.55, cw, ch); } // mist wrapping the trunk
    g.setTransform(sc, 0, 0, sc, 0, 0);
    if (Z >= 14) { const w = this.w, gr = R.granite; for (let y = Math.max(2, Math.floor(wy0) - 1); y <= Math.min(H - 3, Math.ceil(wy1) + 2); y++) for (let x = Math.max(2, Math.floor(wx0) - 1); x <= Math.min(W - 3, Math.ceil(wx1) + 1); x++) {
      const i = y * W + x; if (w.terrain[i] !== T.ROCK) continue; const u = 1 - SS[i]; if (u < 0.05) continue; const RK = (dx, dy) => w.terrain[(y + dy) * W + x + dx] === T.ROCK; if (!(RK(0, -1) && RK(-1, 0) && RK(1, 0) && RK(0, 1))) continue;
      const hv = hash2(x, y, 141); if (hv > 0.42) continue; const deep = RK(0, -2) && RK(0, 2) && RK(-2, 0) && RK(2, 0);
      const cc = gr[Math.floor(hash2(y, x, 142) * 4)], s2 = Z / 64 * (deep ? 1.5 + hv * 1.6 : 1.0 + hv * 1.2), [sx, sy] = R.toScreen(x, y); g.globalAlpha = u * (deep ? 0.75 : 0.5);
      g.drawImage(cc, sx + Z * (0.5 + (hash2(x, y, 143) - 0.5) * 0.4) - cc.width * s2 * 0.46, sy + Z * (0.55 + (hash2(x, y, 144) - 0.5) * 0.3) - cc.height * s2 * 0.55, cc.width * s2, cc.height * s2); } }
    g.globalAlpha = 1;
  }
  // soft elliptical mist blob in the current (pre-ambient) mist colour, re-tinted only when the colour moves
  collar() {
    const L = this.mistColPre || [220, 220, 200], key = L.map(v => v >> 3).join(',');
    if (this._col && this._colK === key) return this._col; this._colK = key;
    const c = this._col || (this._col = document.createElement('canvas')); c.width = 64; c.height = 32; const g = c.getContext('2d'); g.clearRect(0, 0, 64, 32);
    const gr = g.createRadialGradient(32, 16, 0, 32, 16, 32); gr.addColorStop(0, `rgba(${L[0] | 0},${L[1] | 0},${L[2] | 0},0.55)`); gr.addColorStop(0.4, `rgba(${L[0] | 0},${L[1] | 0},${L[2] | 0},0.3)`); gr.addColorStop(0.75, `rgba(${L[0] | 0},${L[1] | 0},${L[2] | 0},0.08)`); gr.addColorStop(1, `rgba(${L[0] | 0},${L[1] | 0},${L[2] | 0},0)`);
    g.setTransform(1, 0, 0, 0.5, 0, 8); g.fillStyle = gr; g.fillRect(0, -16, 64, 64); return c;
  }
  // is this tile fully covered by the veil? (lets the renderer skip trees there at overview zoom)
  hidden(x, y) { return this.enabled && this.veilOn && this.SS[y * this.W + x] < 0.03; }
  // multiply the fog into the 0.25-res light map (call after the additive lights, before the composite)
  apply(lg, ls) {
    if (!this.enabled) return; const R = this.R, Z = R.cam.zoom, [sx, sy] = R.toScreen(-1, -1), L = R.light;
    lg.globalCompositeOperation = 'multiply'; lg.imageSmoothingEnabled = true; lg.globalAlpha = 1;
    const x0 = sx * ls, y0 = sy * ls, ww = (this.W + 2) * Z * ls, hh = (this.H + 2) * Z * ls; lg.drawImage(this.c, x0, y0, ww, hh);
    lg.fillStyle = `rgb(${O[0]},${O[1]},${O[2]})`; // the wood past the edge is a dark silhouette, continuous with unseen land
    if (y0 > 0) lg.fillRect(0, 0, L.width, y0); if (y0 + hh < L.height) lg.fillRect(0, y0 + hh, L.width, L.height - y0 - hh);
    if (x0 > 0) lg.fillRect(0, Math.max(0, y0), x0, Math.min(L.height, y0 + hh) - Math.max(0, y0)); if (x0 + ww < L.width) lg.fillRect(x0 + ww, Math.max(0, y0), L.width - x0 - ww, Math.min(L.height, y0 + hh) - Math.max(0, y0));
  }
  at(x, y) { if (!this.enabled) return 1; const tx = Math.floor(x), ty = Math.floor(y); if (tx < 0 || ty < 0 || tx >= this.W || ty >= this.H) return 0; return this.vis[ty * this.W + tx]; }
}
