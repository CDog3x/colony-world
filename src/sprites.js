// Procedurally painted sprites: original art generated once at startup into offscreen canvases.
// Palette: art/palettes.md (authored DAY palette; the light map grades it at runtime).
// Light comes from the upper-left; shadows are baked lower-right (ART-SPEC §7).
import { mulberry32 } from './noise.js';

export const P = {
  dirt: ['#4E3824', '#7E6040', '#B08E5E'], tilled: ['#2F2116', '#4A3522', '#6B5034'],
  grass: ['#3A5420', '#6A8632', '#A2B65A'], floor: ['#1F2E17', '#34481F', '#566D33'],
  oak: ['#1E3318', '#3E6028', '#86A64C'], birch: ['#2E4A1C', '#6E8F3A', '#A6BC5C'], pine: ['#152A20', '#2A4632', '#4F6E4A'],
  water: ['#1B3A44', '#3A6B6C', '#A6D0C4'], bark: ['#33251A', '#5A422E', '#D8D1C1'], timber: ['#553820', '#8C6236', '#C99D63'],
  stone: ['#47453F', '#78756B', '#B4AE9C'], lichen: '#9AA05A', shadow: '#14200F', ink: '#241C16',
};
export const P0 = {
  dirt: ['#4E3824', '#7E6040', '#B08E5E'], tilled: ['#2F2116', '#4A3522', '#6B5034'],
  grass: ['#3A5420', '#6A8632', '#A2B65A'], floor: ['#1F2E17', '#34481F', '#566D33'],
  oak: ['#1E3318', '#3E6028', '#86A64C'], birch: ['#2E4A1C', '#6E8F3A', '#A6BC5C'], pine: ['#152A20', '#2A4632', '#4F6E4A'],
  water: ['#1B3A44', '#3A6B6C', '#A6D0C4'], bark: ['#33251A', '#5A422E', '#D8D1C1'], timber: ['#553820', '#8C6236', '#C99D63'],
  stone: ['#47453F', '#78756B', '#B4AE9C'], lichen: '#9AA05A', shadow: '#14200F', ink: '#241C16',
};
export const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
export let PINE5 = [[13, 30, 22], [21, 42, 32], [42, 70, 50], [79, 110, 74], [128, 152, 96]];
export let BUSHPAL = [['#1E3318', '#3F6A2E', '#7FA653'], ['#14261A', '#2E5232', '#5E8A54'], ['#2A4018', '#5C8030', '#A6BE5E']];
export let CROP = ['#24401A', '#4E8A34', '#9CCB62'];
export let SHADOW = '20,32,15';
const PINE50 = PINE5.map(r => r.slice()), BUSH0 = BUSHPAL.map(r => r.slice()), CROP0 = CROP.slice();
export function applyPalette(look) {
  for (const k of Object.keys(P0)) P[k] = P0[k];
  if (look && look.P) Object.assign(P, look.P);
  PINE5 = (look && look.PINE5) ? look.PINE5 : PINE50;
  BUSHPAL = (look && look.BUSH) ? look.BUSH : BUSH0;
  CROP = (look && look.CROP) ? look.CROP : CROP0;
  SHADOW = (look && look.shadow) || '20,32,15';
}
const sh = (a) => `rgba(${SHADOW},${a})`;
const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.ceil(w); c.height = Math.ceil(h); return c; };
const L = [-0.52, -0.62, 0.59]; // light direction (upper-left, from above)
function ramp(pal, t) { // t: 0 shadow .. 0.5 mid .. 1 light
  const a = hex(pal[0]), b = hex(pal[1]), c = hex(pal[2]);
  const k = Math.max(0, Math.min(1, t)); const [x, y, u] = k < 0.5 ? [a, b, k * 2] : [b, c, (k - 0.5) * 2];
  return `rgb(${x[0] + (y[0] - x[0]) * u | 0},${x[1] + (y[1] - x[1]) * u | 0},${x[2] + (y[2] - x[2]) * u | 0})`;
}

// A leafy clump painted from many small shaded dabs (dome normal per dab).
function clump(g, R, cx, cy, r, pal, dabR, n, occl = 0) {
  for (let i = 0; i < n; i++) {
    const a = R() * Math.PI * 2, d = Math.sqrt(R()) * r; const x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d * 0.92;
    const nx = (x - cx) / r, ny = (y - cy) / r, nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
    let l = nx * L[0] + ny * L[1] + nz * L[2]; l = 0.18 + l * 0.75 - occl + (R() - 0.5) * 0.18;
    g.fillStyle = ramp(pal, l); g.beginPath(); g.ellipse(x, y, dabR * (0.7 + R() * 0.6), dabR * (0.45 + R() * 0.3), R() * 3.14, 0, 7); g.fill();
  }
}

// ---------- trees (ART-SPEC §6: oak ×3, birch ×2, pine ×3, stump ×2) ----------
export function makeTrees(S) {
  const out = { oak: [], birch: [], pine: [], stump: [] };
  const frame = (wT, hT, ax, ay) => { const c = mk(wT * S, hT * S); return { canvas: c, g: c.getContext('2d'), ox: ax * S, oy: ay * S, w: c.width, h: c.height }; };
  const shadowBlob = (f, cx, cy, rx, ry) => { const g = f.g; const gr = g.createRadialGradient(cx, cy, 0, cx, cy, rx); gr.addColorStop(0, sh(0.5)); gr.addColorStop(0.7, sh(0.32)); gr.addColorStop(1, sh(0)); g.fillStyle = gr; g.save(); g.translate(cx, cy); g.scale(1, ry / rx); g.translate(-cx, -cy); g.beginPath(); g.arc(cx, cy, rx, 0, 7); g.fill(); g.restore(); };
  const trunk = (g, x, y0, y1, w, birch) => {
    const gr = g.createLinearGradient(x - w / 2, 0, x + w / 2, 0);
    if (birch) { gr.addColorStop(0, '#F0EBDD'); gr.addColorStop(1, '#A9A291'); } else { gr.addColorStop(0, P.bark[1]); gr.addColorStop(1, P.bark[0]); }
    g.fillStyle = gr; g.beginPath(); g.moveTo(x - w * 0.6, y1); g.lineTo(x - w * 0.4, y0); g.lineTo(x + w * 0.4, y0); g.lineTo(x + w * 0.6, y1); g.fill();
    if (birch) { g.fillStyle = '#2b2622'; for (let k = 0; k < 5; k++) g.fillRect(x - w * 0.4 + (k % 2) * w * 0.3, y0 + (y1 - y0) * (0.15 + k * 0.17), w * 0.35, Math.max(1, S * 0.025)); }
    // root flare
    g.fillStyle = birch ? '#8f887a' : P.bark[0]; g.beginPath(); g.ellipse(x, y1, w * 0.9, w * 0.3, 0, 0, 7); g.fill();
  };
  for (let k = 0; k < 3; k++) { // oak: broad, layered clumps
    const R = mulberry32(11 + k * 17); const f = frame(2.6, 3.0, 1.15, 2.05); const g = f.g; const cx = f.ox, cy = f.oy - S * 0.95;
    shadowBlob(f, f.ox + S * 0.55, f.oy - S * 0.05, S * 1.15, S * 0.62);
    trunk(g, f.ox, f.oy - S * 0.6, f.oy, S * 0.2, false);
    const n = 6 + Math.floor(R() * 3), cl = [];
    for (let i = 0; i < n; i++) { const a = (i / n) * 6.28 + R() * 0.5, d = S * (0.42 + R() * 0.2); cl.push([cx + Math.cos(a) * d, cy + Math.sin(a) * d * 0.85, S * (0.42 + R() * 0.14)]); }
    cl.push([cx - S * 0.05, cy - S * 0.08, S * 0.55]);
    cl.sort((a, b) => a[1] - b[1]);
    // dark under-mass first so gaps read as depth
    g.fillStyle = P.oak[0]; for (const [x, y, r] of cl) { g.beginPath(); g.arc(x + S * 0.04, y + S * 0.05, r * 1.02, 0, 7); g.fill(); }
    for (const [x, y, r] of cl) clump(g, R, x, y, r, P.oak, S * 0.075, 150, (y - cy) / S * 0.08);
    for (let i = 0; i < 40; i++) { const a = R() * 6.28, d = R() * S * 0.8; g.fillStyle = 'rgba(214,226,140,0.55)'; g.fillRect(cx + Math.cos(a) * d - S * 0.2, cy + Math.sin(a) * d * 0.8 - S * 0.2, S * 0.035, S * 0.035); }
    out.oak.push(f);
  }
  for (let k = 0; k < 2; k++) { // birch: airy, light leaves, white bark showing
    const R = mulberry32(51 + k * 23); const f = frame(2.2, 3.0, 1.0, 2.2); const g = f.g; const cx = f.ox + S * 0.05, cy = f.oy - S * 1.15;
    shadowBlob(f, f.ox + S * 0.5, f.oy - S * 0.02, S * 0.85, S * 0.45);
    trunk(g, f.ox, f.oy - S * 1.2, f.oy, S * 0.15, true);
    const cl = []; for (let i = 0; i < 6; i++) { const a = R() * 6.28, d = S * (0.22 + R() * 0.28); cl.push([cx + Math.cos(a) * d, cy + Math.sin(a) * d, S * (0.26 + R() * 0.12)]); }
    cl.sort((a, b) => a[1] - b[1]);
    for (const [x, y, r] of cl) clump(g, R, x, y, r, P.birch, S * 0.06, 75);
    out.birch.push(f);
  }
  // pine / fir: 3/4 view, stacked drooping tiers (conical silhouette), sun on the upper-left of each tier.
  // Ramp extends the conifer palette by one lit-needle tone so crowns don't collapse into dark blobs.
  const pr = (t) => { t = Math.max(0, Math.min(0.999, t)) * 4; const i = Math.floor(t), u = t - i, a = PINE5[i], c = PINE5[i + 1]; return `rgb(${a[0] + (c[0] - a[0]) * u | 0},${a[1] + (c[1] - a[1]) * u | 0},${a[2] + (c[2] - a[2]) * u | 0})`; };
  for (let k = 0; k < 3; k++) {
    const R = mulberry32(91 + k * 29); const f = frame(2.2, 3.0, 1.05, 2.2); const g = f.g; const fx = f.ox, fy = f.oy;
    shadowBlob(f, fx + S * 0.62, fy - S * 0.02, S * 0.95, S * 0.42);
    trunk(g, fx, fy - S * 0.55, fy, S * 0.12, false);
    const Ht = S * (1.78 + R() * 0.3), hw0 = S * (0.78 + R() * 0.12), n = 6 + (k % 2), base = fy - S * 0.22, top = base - Ht, lean = (R() - 0.5) * S * 0.06;
    const warm = k === 2 ? 0.05 : 0; // one variant a touch more yellow (sunnier spruce)
    for (let i = 0; i < n; i++) {
      const u0 = i / n, yb = base - Ht * u0 * 0.9, yt = Math.max(top, base - Ht * (u0 + 1.7 / n)), hw = hw0 * Math.pow(1 - u0 * 0.92, 0.9) * (0.9 + R() * 0.2), cx = fx + lean * u0;
      const m = 7 + Math.floor(hw / S * 6), dr = S * (0.05 + 0.04 * (1 - u0));
      const pts = []; for (let j = 0; j <= m; j++) { const xr = j / m * 2 - 1; pts.push([cx + xr * hw, yb + (1 - xr * xr) * dr + (j % 2 ? -S * 0.045 : S * 0.015) * (0.7 + R() * 0.6)]); }
      const path = (ox, oy) => { g.beginPath(); g.moveTo(cx + ox, yt + oy); g.quadraticCurveTo(cx - hw * 0.35 + ox, yt + (yb - yt) * 0.55 + oy, pts[0][0] + ox, pts[0][1] + oy); for (const [x, y] of pts) g.lineTo(x + ox, y + oy); g.quadraticCurveTo(cx + hw * 0.35 + ox, yt + (yb - yt) * 0.55 + oy, cx + ox, yt + oy); };
      path(S * 0.035, S * 0.06); g.fillStyle = 'rgba(6,16,10,0.45)'; g.fill(); // tier casts onto the one below
      path(0, 0); g.fillStyle = pr(0.18); g.fill();
      g.save(); g.clip();
      const nd = 40 + Math.floor(hw / S * 110);
      for (let j = 0; j < nd; j++) {
        const xr = R() * 2 - 1, vr = Math.sqrt(R()), px = cx + xr * hw * vr, py = yt + (yb - yt + dr) * vr;
        let lit = 0.53 - xr * 0.2 + (0.55 - vr) * 0.32 + u0 * 0.12 + warm + (R() - 0.5) * 0.16;
        if (vr > 0.9) lit -= 0.12;
        const ang = Math.atan2(py - yt + S * 0.2, px - cx);
        g.fillStyle = pr(lit); g.beginPath(); g.ellipse(px, py, S * (0.055 + R() * 0.03), S * 0.017, ang, 0, 7); g.fill();
      }
      // sunlit needle tips along the upper-left flank
      for (let j = 0; j < 8; j++) { const v = 0.25 + R() * 0.6, px = cx - hw * v * (0.85 + R() * 0.15), py = yt + (yb - yt) * v; g.fillStyle = pr(0.84 + warm); g.beginPath(); g.ellipse(px + S * 0.02, py, S * 0.04, S * 0.012, 2.2, 0, 7); g.fill(); }
      g.restore();
    }
    g.fillStyle = pr(0.7); g.beginPath(); g.moveTo(fx + lean - S * 0.025, top + S * 0.06); g.lineTo(fx + lean, top - S * 0.07); g.lineTo(fx + lean + S * 0.02, top + S * 0.06); g.fill();
    out.pine.push(f);
  }
  for (let k = 0; k < 2; k++) {
    const f = frame(1, 1, 0.5, 0.62); const g = f.g; const cx = f.ox, cy = f.oy - S * 0.05;
    g.fillStyle = sh(0.35); g.beginPath(); g.ellipse(cx + S * 0.08, cy + S * 0.06, S * 0.26, S * 0.14, 0, 0, 7); g.fill();
    g.fillStyle = P.bark[0]; g.fillRect(cx - S * 0.17, cy - S * 0.1, S * 0.34, S * 0.14);
    g.fillStyle = '#C49A68'; g.beginPath(); g.ellipse(cx, cy - S * 0.1, S * 0.17, S * 0.09, 0, 0, 7); g.fill();
    g.strokeStyle = '#8a6440'; g.lineWidth = 1; for (let r = 1; r <= 3; r++) { g.beginPath(); g.ellipse(cx, cy - S * 0.1, S * 0.05 * r, S * 0.027 * r, 0, 0, 7); g.stroke(); }
    out.stump.push(f);
  }
  return out;
}

// variant: 0 hazel-green, 1 darker holly-like, 2 lighter yellow-green elder with pale flower heads
export function makeBush(S, berries, variant = 0) {
  const c = mk(S * 1.5, S * 1.5), g = c.getContext('2d'), R = mulberry32((berries ? 5 : 9) + variant * 31); const cx = c.width * 0.46, cy = c.height * 0.46;
  g.fillStyle = sh(0.35); g.beginPath(); g.ellipse(cx + S * 0.18, cy + S * 0.18, S * 0.48, S * 0.3, 0, 0, 7); g.fill();
  const cl = []; for (let i = 0; i < 5; i++) { const a = R() * 6.28, d = S * 0.16 * R(); cl.push([cx + Math.cos(a) * d, cy + Math.sin(a) * d, S * (0.24 + R() * 0.08)]); }
  g.fillStyle = P.oak[0]; for (const [x, y, r] of cl) { g.beginPath(); g.arc(x, y + 2, r, 0, 7); g.fill(); }
  for (const [x, y, r] of cl) clump(g, R, x, y, r, BUSHPAL[variant], S * 0.055, berries ? 70 : 55);
  if (variant === 2 && !berries) for (let i = 0; i < 7; i++) { const a = R() * 6.28, d = R() * S * 0.3; g.fillStyle = 'rgba(240,236,214,0.9)'; g.beginPath(); g.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d - S * 0.04, S * 0.045, 0, 7); g.fill(); }
  if (berries) for (let i = 0; i < 22; i++) { const a = R() * 6.28, d = R() * S * 0.36; const x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d; g.fillStyle = i % 3 ? '#7A1E3E' : '#A8325A'; g.beginPath(); g.arc(x, y, S * 0.035, 0, 7); g.fill(); g.fillStyle = 'rgba(255,220,230,0.8)'; g.fillRect(x - S * 0.015, y - S * 0.018, S * 0.014, S * 0.014); }
  return c;
}

// big granite boulder for the hill top (render-only decor): a lumpy dome painted from shaded stone dabs,
// cracks, lichen and a moss skirt; light upper-left, contact shadow lower-right
export function makeGranite(S, seed) {
  const c = mk(S * 1.6, S * 1.5), g = c.getContext('2d'), R = mulberry32(seed * 13 + 5); const cx = c.width * 0.46, cy = c.height * 0.5, rx = S * 0.6, ry = S * 0.5;
  g.fillStyle = 'rgba(14,20,12,0.45)'; g.beginPath(); g.ellipse(cx + S * 0.16, cy + S * 0.24, rx * 1.02, ry * 0.7, 0, 0, 7); g.fill();
  const pts = []; for (let i = 0; i < 12; i++) { const a = i / 12 * 6.28, r = 0.82 + R() * 0.22; pts.push([cx + Math.cos(a) * rx * r, cy + Math.sin(a) * ry * r]); }
  g.beginPath(); pts.forEach(([x, y]) => g.lineTo(x, y)); g.closePath(); g.fillStyle = P.stone[0]; g.fill();
  g.save(); g.clip();
  const st = P.stone.map(hex);
  for (let i = 0; i < 520; i++) { const a = R() * 6.28, d = Math.sqrt(R()); const x = cx + Math.cos(a) * rx * d, y = cy + Math.sin(a) * ry * d; const nx = (x - cx) / rx, ny = (y - cy) / ry, nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
    let l = 0.2 + [0, -0.12, 0.04, -0.06][seed % 4] + (nx * L[0] + ny * L[1] + nz * L[2]) * 0.8 + (R() - 0.5) * 0.16; l = Math.max(0, Math.min(1, l)); const [p0, p1, u] = l < 0.5 ? [st[0], st[1], l * 2] : [st[1], st[2], (l - 0.5) * 2];
    g.fillStyle = `rgb(${p0[0] + (p1[0] - p0[0]) * u | 0},${p0[1] + (p1[1] - p0[1]) * u | 0},${p0[2] + (p1[2] - p0[2]) * u | 0})`; g.beginPath(); g.ellipse(x, y, S * (0.05 + R() * 0.04), S * (0.03 + R() * 0.03), R() * 3.14, 0, 7); g.fill(); }
  g.strokeStyle = 'rgba(30,28,24,0.6)'; g.lineWidth = S * 0.022; g.beginPath(); const k0 = R() * 6.28; g.moveTo(cx + Math.cos(k0) * rx * 0.2, cy + Math.sin(k0) * ry * 0.2); g.lineTo(cx + Math.cos(k0 + 0.4) * rx, cy + Math.sin(k0 + 0.4) * ry); g.stroke();
  for (let i = 0; i < 9; i++) { g.fillStyle = 'rgba(154,160,90,0.75)'; g.beginPath(); g.arc(cx - rx * 0.4 + R() * rx * 0.6, cy - ry * 0.55 + R() * ry * 0.5, S * (0.02 + R() * 0.035), 0, 7); g.fill(); }
  g.fillStyle = 'rgba(12,16,10,0.35)'; g.beginPath(); g.ellipse(cx + rx * 0.1, cy + ry * 0.95, rx * 1.1, ry * 0.35, 0, 0, 7); g.fill(); // base occlusion
  g.restore();
  for (let i = 0; i < 10; i++) { const a = 0.3 + R() * 2.5, x = cx + Math.cos(a) * rx * 0.95, y = cy + Math.sin(a) * ry * 0.95; g.fillStyle = i % 2 ? 'rgba(66,100,40,0.9)' : 'rgba(110,140,60,0.85)'; g.beginPath(); g.ellipse(x, y, S * 0.05, S * 0.025, a, 0, 7); g.fill(); }
  return c;
}

// v0.17 #3: varied granite hill outcrops (8 distinct silhouettes: slab, twin-lobe, crag, stepped ridge, cleft, shelf, peak, cluster)
// Kept separate from makeGranite (which vision.js uses for landmarks peeking through the locked mist).
export function makeHillRock(S, seed) {
  const c = mk(S * 1.8, S * 1.6), g = c.getContext('2d'), R = mulberry32(seed * 29 + 17);
  const cx = c.width * 0.48, cy = c.height * 0.52, st = P.stone.map(hex);
  const arch = seed % 8;
  // Helper: draw one faceted/textured granite lobe with directional shading, ridge plane, crack & moss
  const lobe = (ox, oy, rx, ry, pts, tone = 0, ridge = true) => {
    g.fillStyle = 'rgba(14,20,12,0.42)';
    g.beginPath(); g.ellipse(ox + S * 0.14, oy + ry * 0.52, rx * 1.04, ry * 0.62, 0, 0, 7); g.fill();
    g.beginPath(); pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath();
    g.fillStyle = P.stone[0]; g.fill();
    g.save(); g.clip();
    // Base faceted gradient (upper-left sun to lower-right shadow)
    const gr = g.createLinearGradient(ox - rx, oy - ry, ox + rx * 0.9, oy + ry * 0.95);
    gr.addColorStop(0, P.stone[2]); gr.addColorStop(0.48, P.stone[1]); gr.addColorStop(1, P.stone[0]);
    g.fillStyle = gr; g.fillRect(ox - rx * 1.4, oy - ry * 1.4, rx * 2.8, ry * 2.8);
    // Crisp sunlit top facet + shadowed lower-right plane so it reads as rock, not an egg
    if (ridge) {
      const rx0 = ox - rx * (0.55 + R() * 0.2), ry0 = oy - ry * (0.35 + R() * 0.25);
      const rx1 = ox + rx * (0.15 + R() * 0.25), ry1 = oy - ry * (0.05 + R() * 0.2);
      const rx2 = ox + rx * (0.75 + R() * 0.2), ry2 = oy + ry * (0.35 + R() * 0.25);
      g.fillStyle = 'rgba(240,236,224,0.22)';
      g.beginPath(); g.moveTo(ox - rx * 1.2, oy - ry * 1.2); g.lineTo(rx2, ry2); g.lineTo(rx1, ry1); g.lineTo(rx0, ry0); g.lineTo(ox - rx * 1.2, oy + ry * 0.2); g.closePath(); g.fill();
      g.fillStyle = 'rgba(18,22,18,0.26)';
      g.beginPath(); g.moveTo(rx0, ry0); g.lineTo(rx1, ry1); g.lineTo(rx2, ry2); g.lineTo(ox + rx * 1.3, oy + ry * 1.3); g.lineTo(ox - rx * 1.1, oy + ry * 1.3); g.closePath(); g.fill();
    }
    // Stone dabs for painterly granite grain
    const nDab = Math.round(280 * (rx * ry) / (S * S * 0.3));
    for (let i = 0; i < Math.min(460, Math.max(120, nDab)); i++) {
      const a = R() * 6.28, d = Math.sqrt(R());
      const x = ox + Math.cos(a) * rx * d, y = oy + Math.sin(a) * ry * d;
      const nx = (x - ox) / rx, ny = (y - oy) / ry, nz = Math.sqrt(Math.max(0, 1 - Math.min(1, nx * nx + ny * ny)));
      let l = 0.2 + tone + (nx * L[0] + ny * L[1] + nz * L[2]) * 0.8 + (R() - 0.5) * 0.18;
      l = Math.max(0, Math.min(1, l));
      const [p0, p1, u] = l < 0.5 ? [st[0], st[1], l * 2] : [st[1], st[2], (l - 0.5) * 2];
      g.fillStyle = `rgb(${p0[0] + (p1[0] - p0[0]) * u | 0},${p0[1] + (p1[1] - p0[1]) * u | 0},${p0[2] + (p1[2] - p0[2]) * u | 0})`;
      g.beginPath(); g.ellipse(x, y, S * (0.045 + R() * 0.04), S * (0.025 + R() * 0.03), R() * 3.14, 0, 7); g.fill();
    }
    // Angular fracture line
    g.strokeStyle = 'rgba(26,24,20,0.62)'; g.lineWidth = Math.max(1, S * 0.022);
    g.beginPath();
    const k0 = -0.7 + R() * 2.4;
    g.moveTo(ox - Math.cos(k0) * rx * 0.5, oy - Math.sin(k0) * ry * 0.4);
    g.lineTo(ox + (R() - 0.5) * rx * 0.25, oy + (R() - 0.5) * ry * 0.2);
    g.lineTo(ox + Math.cos(k0 + 0.35) * rx * 0.85, oy + Math.sin(k0 + 0.35) * ry * 0.75);
    g.stroke();
    // Lichen spots
    for (let i = 0; i < 7; i++) {
      g.fillStyle = 'rgba(154,160,90,0.72)';
      g.beginPath(); g.arc(ox - rx * 0.45 + R() * rx * 0.7, oy - ry * 0.5 + R() * ry * 0.5, S * (0.018 + R() * 0.03), 0, 7); g.fill();
    }
    // Base occlusion
    g.fillStyle = 'rgba(12,16,10,0.36)';
    g.beginPath(); g.ellipse(ox + rx * 0.08, oy + ry * 0.92, rx * 1.15, ry * 0.35, 0, 0, 7); g.fill();
    g.restore();
    // Subtle dark outline on the silhouette
    g.strokeStyle = 'rgba(28,24,20,0.45)'; g.lineWidth = Math.max(1, S * 0.02);
    g.beginPath(); pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath(); g.stroke();
  };
  const poly = (ox, oy, rx, ry, angles) => angles.map(([a, rm]) => [ox + Math.cos(a) * rx * rm, oy + Math.sin(a) * ry * rm]);
  if (arch === 0) { // wide flat-topped granite slab
    const rx = S * 0.74, ry = S * 0.38;
    const pts = [[cx - rx, cy + ry * 0.3], [cx - rx * 0.85, cy - ry * 0.65], [cx - rx * 0.15, cy - ry * 0.92], [cx + rx * 0.62, cy - ry * 0.78], [cx + rx, cy - ry * 0.1], [cx + rx * 0.88, cy + ry * 0.75], [cx + rx * 0.1, cy + ry * 0.95], [cx - rx * 0.78, cy + ry * 0.82]];
    lobe(cx, cy, rx, ry, pts, 0.02);
  } else if (arch === 1) { // twin-lobe paired outcrop
    const p1 = poly(cx - S * 0.22, cy - S * 0.04, S * 0.5, S * 0.44, [[0,0.9],[0.7,1],[1.4,0.85],[2.2,0.95],[3.0,1.05],[3.8,0.88],[4.6,1.0],[5.4,0.82]]);
    const p2 = poly(cx + S * 0.3, cy + S * 0.12, S * 0.38, S * 0.34, [[0,1.0],[0.9,0.88],[1.7,1.02],[2.6,0.9],[3.5,0.96],[4.5,0.85],[5.4,0.98]]);
    lobe(cx - S * 0.22, cy - S * 0.04, S * 0.5, S * 0.44, p1, 0.04);
    lobe(cx + S * 0.3, cy + S * 0.12, S * 0.38, S * 0.34, p2, -0.08);
  } else if (arch === 2) { // angular faceted crag (sharp heptagon)
    const rx = S * 0.62, ry = S * 0.56;
    const pts = [[cx - rx * 0.92, cy + ry * 0.38], [cx - rx * 0.68, cy - ry * 0.58], [cx - rx * 0.05, cy - ry * 1.0], [cx + rx * 0.58, cy - ry * 0.52], [cx + rx * 0.95, cy + ry * 0.18], [cx + rx * 0.52, cy + ry * 0.86], [cx - rx * 0.38, cy + ry * 0.88]];
    lobe(cx, cy, rx, ry, pts, -0.04);
  } else if (arch === 3) { // stepped ledge / ridge
    const p1 = [[cx - S * 0.72, cy + S * 0.22], [cx - S * 0.56, cy - S * 0.48], [cx + S * 0.35, cy - S * 0.52], [cx + S * 0.74, cy - S * 0.08], [cx + S * 0.6, cy + S * 0.46], [cx - S * 0.48, cy + S * 0.52]];
    const p2 = [[cx - S * 0.44, cy - S * 0.08], [cx - S * 0.32, cy - S * 0.56], [cx + S * 0.18, cy - S * 0.6], [cx + S * 0.42, cy - S * 0.22], [cx + S * 0.25, cy + S * 0.08], [cx - S * 0.28, cy + S * 0.1]];
    lobe(cx, cy + S * 0.08, S * 0.72, S * 0.48, p1, -0.1, false);
    lobe(cx - S * 0.04, cy - S * 0.26, S * 0.44, S * 0.34, p2, 0.08, true);
  } else if (arch === 4) { // cleft / split boulder (two halves with dark seam)
    const p1 = [[cx - S * 0.68, cy + S * 0.32], [cx - S * 0.62, cy - S * 0.38], [cx - S * 0.06, cy - S * 0.56], [cx + S * 0.02, cy + S * 0.42], [cx - S * 0.48, cy + S * 0.5]];
    const p2 = [[cx + S * 0.08, cy - S * 0.44], [cx + S * 0.56, cy - S * 0.32], [cx + S * 0.7, cy + S * 0.22], [cx + S * 0.44, cy + S * 0.52], [cx + S * 0.06, cy + S * 0.44]];
    lobe(cx - S * 0.32, cy, S * 0.38, S * 0.5, p1, 0.05);
    lobe(cx + S * 0.36, cy + S * 0.04, S * 0.35, S * 0.46, p2, -0.09);
  } else if (arch === 5) { // low weathered shelf + satellite stone
    const p1 = [[cx - S * 0.76, cy + S * 0.15], [cx - S * 0.42, cy - S * 0.32], [cx + S * 0.38, cy - S * 0.28], [cx + S * 0.72, cy + S * 0.05], [cx + S * 0.48, cy + S * 0.44], [cx - S * 0.55, cy + S * 0.42]];
    const p2 = poly(cx - S * 0.42, cy + S * 0.34, S * 0.24, S * 0.18, [[0,1],[1,0.9],[2,1.05],[3.2,0.85],[4.4,1],[5.3,0.9]]);
    lobe(cx + S * 0.04, cy - S * 0.02, S * 0.74, S * 0.36, p1, 0.0);
    lobe(cx - S * 0.42, cy + S * 0.34, S * 0.24, S * 0.18, p2, -0.06, false);
  } else if (arch === 6) { // tall hunched peak
    const rx = S * 0.5, ry = S * 0.62;
    const pts = [[cx - rx * 0.9, cy + ry * 0.52], [cx - rx * 0.78, cy - ry * 0.28], [cx - rx * 0.22, cy - ry * 0.96], [cx + rx * 0.35, cy - ry * 0.74], [cx + rx * 0.86, cy + ry * 0.06], [cx + rx * 0.76, cy + ry * 0.66], [cx - rx * 0.12, cy + ry * 0.78]];
    lobe(cx, cy, rx, ry, pts, 0.03);
  } else { // 3-stone scree cluster
    const p1 = poly(cx - S * 0.14, cy - S * 0.1, S * 0.44, S * 0.36, [[0,0.95],[0.8,0.85],[1.6,1.05],[2.5,0.9],[3.4,1.0],[4.4,0.82],[5.3,0.96]]);
    const p2 = poly(cx + S * 0.34, cy + S * 0.06, S * 0.32, S * 0.26, [[0,1.0],[1.1,0.82],[2.1,1.0],[3.2,0.92],[4.3,0.86],[5.2,0.98]]);
    const p3 = poly(cx - S * 0.28, cy + S * 0.28, S * 0.26, S * 0.2, [[0,0.92],[1.2,1.04],[2.4,0.86],[3.6,0.98],[4.9,0.9]]);
    lobe(cx - S * 0.14, cy - S * 0.1, S * 0.44, S * 0.36, p1, 0.04);
    lobe(cx + S * 0.34, cy + S * 0.06, S * 0.32, S * 0.26, p2, -0.07);
    lobe(cx - S * 0.28, cy + S * 0.28, S * 0.26, S * 0.2, p3, -0.02, false);
  }
  // Moss tufts along lower base
  for (let i = 0; i < 9; i++) {
    const a = 0.35 + R() * 2.4, x = cx + Math.cos(a) * S * (0.48 + R() * 0.18), y = cy + Math.sin(a) * S * (0.36 + R() * 0.14);
    g.fillStyle = i % 2 ? 'rgba(66,100,40,0.88)' : 'rgba(110,140,60,0.82)';
    g.beginPath(); g.ellipse(x, y, S * 0.05, S * 0.024, a, 0, 7); g.fill();
  }
  return c;
}
export function makeBoulder(S, seed) {
  const c = mk(S * 1.5, S * 1.3), g = c.getContext('2d'), R = mulberry32(seed * 11 + 3); const cx = c.width * 0.45, cy = c.height * 0.52;
  const shapes = [
    [1.15, 0.72, 7], [0.92, 0.92, 6], [1.22, 0.62, 8], [0.85, 0.88, 7], [1.08, 0.78, 6], [1.0, 0.68, 8]
  ];
  const [sx, sy, n] = shapes[seed % shapes.length];
  g.fillStyle = sh(0.4); g.beginPath(); g.ellipse(cx + S * 0.14, cy + S * 0.2, S * 0.44 * sx, S * 0.22 * sy, 0, 0, 7); g.fill();
  const pts = []; for (let i = 0; i < n; i++) { const a = i / n * 6.28 + (R() - 0.5) * 0.32, r = S * (0.31 + R() * 0.15); pts.push([cx + Math.cos(a) * r * sx, cy + Math.sin(a) * r * sy]); }
  g.beginPath(); pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath();
  const gr = g.createLinearGradient(cx - S * 0.4, cy - S * 0.35, cx + S * 0.3, cy + S * 0.35); gr.addColorStop(0, P.stone[2]); gr.addColorStop(0.5, P.stone[1]); gr.addColorStop(1, P.stone[0]); g.fillStyle = gr; g.fill();
  g.save(); g.clip();
  g.fillStyle = 'rgba(240,236,224,0.2)'; g.beginPath(); g.moveTo(cx - S * 0.5, cy - S * 0.5); g.lineTo(cx + S * 0.25, cy - S * 0.1); g.lineTo(cx - S * 0.1, cy + S * 0.1); g.lineTo(cx - S * 0.5, cy + S * 0.2); g.closePath(); g.fill();
  g.restore();
  g.strokeStyle = 'rgba(36,28,22,0.55)'; g.lineWidth = S * 0.025; g.beginPath(); pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath(); g.stroke();
  g.strokeStyle = 'rgba(40,38,34,0.55)'; g.lineWidth = S * 0.02; g.beginPath(); g.moveTo(cx - S * 0.12, cy - S * 0.18); g.lineTo(cx + S * (R() * 0.14 - 0.04), cy + S * 0.04); g.lineTo(cx + S * 0.22, cy + S * 0.12); g.stroke();
  for (let i = 0; i < 6; i++) { g.fillStyle = 'rgba(154,160,90,0.7)'; g.beginPath(); g.arc(cx - S * 0.15 + R() * S * 0.25, cy - S * 0.2 + R() * S * 0.15, S * (0.02 + R() * 0.03), 0, 7); g.fill(); }
  return c;
}

// ---------- potato crop, 4 stages ----------
export function makeCrops(S) {
  const out = [];
  for (let st = 0; st < 4; st++) {
    const c = mk(S, S), g = c.getContext('2d'), R = mulberry32(300 + st); const cx = S / 2, cy = S / 2;
    const n = [3, 5, 7, 9][st], rr = S * [0.09, 0.17, 0.27, 0.34][st];
    g.fillStyle = 'rgba(20,20,10,0.35)'; g.beginPath(); g.ellipse(cx + S * 0.05, cy + S * 0.06, rr * 1.1, rr * 0.6, 0, 0, 7); g.fill();
    for (let i = 0; i < n; i++) {
      const a = i / n * 6.28 + R() * 0.4, d = rr * 0.55; const x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d * 0.8;
      const lit = 0.45 + (-Math.cos(a) * 0.5 - Math.sin(a) * 0.6) * 0.35;
      g.fillStyle = ramp(CROP, lit); g.beginPath(); g.ellipse(x, y, rr * 0.5, rr * 0.3, a, 0, 7); g.fill();
      g.strokeStyle = 'rgba(30,60,20,0.6)'; g.lineWidth = 1; g.beginPath(); g.moveTo(cx, cy); g.lineTo(x + Math.cos(a) * rr * 0.3, y + Math.sin(a) * rr * 0.3); g.stroke();
    }
    if (st === 3) for (let i = 0; i < 4; i++) { const a = R() * 6.28, d = R() * rr * 0.6; g.fillStyle = i % 2 ? '#F2F0E6' : '#C9B0E0'; g.beginPath(); g.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d, S * 0.03, 0, 7); g.fill(); g.fillStyle = '#E8C84A'; g.fillRect(cx + Math.cos(a) * d - 1, cy + Math.sin(a) * d - 1, 2, 2); }
    out.push(c);
  }
  return out;
}

// ---------- colonists: layered, outlined, 3 directions × idle/step + sleeping ----------
// look: { skin, coat, coat2 (trim), pants, boots, hair, style: 'hat'|'beard'|'braid', build: width scale, height scale }
export const PAWN_OY = 10; // drawPawn anchor: (2 + 32, 2 + 70 + PAWN_OY)
const OY = PAWN_OY;
export function makePawn(look, S) {
  const W = S, H = S * 1.4; const k = S / 64; // v0.8 races (ported from art/tools/race-sprites.mjs, World Art): 64x90 frame, feet at (32,80), +10 units headroom for crests
  const L = Object.assign({ tall: 1, legs: 1, neck: 0, headW: 1, headH: 1, headFlat: 0, garb: 'coat', cue: null, build: 1 }, look);
  const draw = (dir, step) => {
    const c = mk(W, H), g = c.getContext('2d'); g.scale(k, k); g.translate(0, OY);
    const bw = 13 * L.build, cx = 32;
    // RACE: stature from the feet up (human tall=1 reproduces today's 70/56/37/24 exactly)
    const footY = 70, hipY = footY - 14 * L.tall * L.legs, shY = hipY - 19 * L.tall, headY = shY - 13 - L.neck;
    const armLen = 17 * L.tall, rx = 10.5 * L.headW, ry = 10.5 * L.headH, r = 10.5;
    const side = dir === 'E';
    const legs = () => {
      const sw = step ? 3 : 0; g.fillStyle = L.pants;
      if (side) { g.beginPath(); g.roundRect(cx - 4 + sw, hipY - 2, 7, footY - hipY, 3); g.fill(); g.fillStyle = shade(L.pants, -0.25); g.beginPath(); g.roundRect(cx - 4 - sw, hipY - 2, 7, footY - hipY, 3); g.fill(); g.fillStyle = L.boots; g.fillRect(cx - 4 + sw, footY - 5, 9, 5); g.fillRect(cx - 4 - sw, footY - 5, 9, 5); }
      else { const a = step === 1 ? -3 : step === 2 ? 3 : 0; const lw = L.legs > 1.1 ? 6 : L.legs < 0.9 ? 8.5 : 7.5, lo = lw + 1.5; g.beginPath(); g.roundRect(cx - lo, hipY - 2 + Math.min(0, a), lw, footY - hipY - Math.abs(Math.min(0, a)), 3); g.fill(); g.beginPath(); g.roundRect(cx + 1.5, hipY - 2 + Math.min(0, -a), lw, footY - hipY - Math.abs(Math.min(0, -a)), 3); g.fill(); g.fillStyle = L.boots; g.fillRect(cx - lo - 0.5, footY - 5 + Math.min(0, a), lw + 1, 5); g.fillRect(cx + 1, footY - 5 + Math.min(0, -a), lw + 1, 5); }
    };
    const torso = () => {
      const w = side ? bw * 0.72 : bw; const gr = g.createLinearGradient(cx - w, 0, cx + w, 0); gr.addColorStop(0, shade(L.coat, 0.18)); gr.addColorStop(0.6, L.coat); gr.addColorStop(1, shade(L.coat, -0.3));
      g.fillStyle = gr;
      if (L.garb === 'bell') { // RACE fernkin: A-line cloak from narrow shoulders to below the knee, frond-notched hem, arms inside
        const top = w * 0.78, hem = (side ? bw * 1.05 : bw * 1.45), hy = Math.min(footY - 5, hipY + 9);
        g.beginPath(); g.moveTo(cx - top, shY + 3); g.quadraticCurveTo(cx - top, shY - 2, cx - top + 5, shY - 2); g.lineTo(cx + top - 5, shY - 2); g.quadraticCurveTo(cx + top, shY - 2, cx + top, shY + 3);
        g.lineTo(cx + hem, hy); const n = 5; for (let i = n; i >= 0; i--) { const x = cx - hem + (2 * hem) * i / n; g.lineTo(x, hy + (i % 2 ? 3.5 : -0.5)); } g.closePath(); g.fill();
        g.fillStyle = shade(L.coat, -0.32); for (const s of [-0.45, 0.45]) { g.fillRect(cx + s * hem - 0.6, shY + 8, 1.2, hy - shY - 9); } // frond ribs
        if (dir !== 'N') { g.fillStyle = L.mantle || L.coat2; g.beginPath(); g.moveTo(cx - top + 1, shY - 2); g.quadraticCurveTo(cx, shY + 7, cx + top - 1, shY - 2); g.fill(); } // leaf collar
        if (dir === 'S') { g.fillStyle = L.skin; g.beginPath(); g.arc(cx - 4, shY + armLen + 1, 2.6, 0, 7); g.arc(cx + 4, shY + armLen + 1, 2.6, 0, 7); g.fill(); } // hands out the front slit
        return;
      }
      const tw = L.garb === 'tunic' ? w * 0.92 : w, bot = L.garb === 'tunic' ? hipY + 4 : hipY + 2;
      g.beginPath(); g.moveTo(cx - tw, shY + 4); g.quadraticCurveTo(cx - tw, shY - 1, cx - tw + 5, shY - 1); g.lineTo(cx + tw - 5, shY - 1); g.quadraticCurveTo(cx + tw, shY - 1, cx + tw, shY + 4); g.lineTo(cx + tw * 0.85, bot); g.lineTo(cx - tw * 0.85, bot); g.closePath(); g.fill();
      const beltY = L.garb === 'tunic' ? shY + (hipY - shY) * 0.55 : hipY - 4; g.fillStyle = L.coat2; g.fillRect(cx - tw * 0.86, beltY, tw * 1.72, 3);
      if (dir === 'S' && L.garb !== 'mantle') { g.fillStyle = shade(L.coat, -0.35); g.fillRect(cx - 0.6, shY + 3, 1.2, hipY - shY - 7); g.fillStyle = L.coat2; g.beginPath(); g.moveTo(cx - 5, shY - 1); g.lineTo(cx, shY + 5); g.lineTo(cx + 5, shY - 1); g.fill(); }
      if (L.satchel && dir !== 'N') { g.strokeStyle = '#3a2a1c'; g.lineWidth = 2; g.beginPath(); g.moveTo(cx - tw + 3, shY); g.lineTo(cx + tw - 2, hipY - 3); g.stroke(); g.fillStyle = '#6b4a2e'; g.beginPath(); g.roundRect(cx + tw - 6, hipY - 7, 9, 8, 2); g.fill(); }
    };
    const mantle = () => { // RACE cairnfolk: square felt shoulder cape, wider than the arms, scalloped edge
      if (L.garb !== 'mantle') return; const mw = (side ? bw * 0.95 : bw + 6), my = shY - 3, mh = 12;
      const col = L.mantle || '#5E5A50'; const gr = g.createLinearGradient(cx - mw, 0, cx + mw, 0); gr.addColorStop(0, shade(col, 0.15)); gr.addColorStop(1, shade(col, -0.3)); g.fillStyle = gr;
      g.beginPath(); g.moveTo(cx - mw, my + 5); g.quadraticCurveTo(cx - mw, my, cx - mw + 5, my); g.lineTo(cx + mw - 5, my); g.quadraticCurveTo(cx + mw, my, cx + mw, my + 5); g.lineTo(cx + mw, my + mh - 3);
      const n = 4; for (let i = n; i >= 0; i--) { const x = cx - mw + 2 * mw * i / n; g.lineTo(x, my + mh - (i % 2 ? -1 : 3)); } g.closePath(); g.fill();
      g.fillStyle = shade(col, -0.45); g.fillRect(cx - mw + 1, my + 5, 2 * mw - 2, 1.2); // felt seam
    };
    const arm = (sideX, swing, back) => { if (L.garb === 'bell') return; g.fillStyle = back ? shade(L.coat, -0.3) : shade(L.coat, sideX < 0 ? 0.1 : -0.15); const aw = L.build > 1.25 ? 7.5 : L.build < 0.85 ? 5.5 : 6.5; g.beginPath(); g.roundRect(sideX - aw / 2, shY + 1 + swing, aw, armLen, 3); g.fill(); g.fillStyle = L.skin; g.beginPath(); g.arc(sideX + 0.3, shY + armLen + 2 + swing, 2.8, 0, 7); g.fill(); };
    const headShape = (dx = 0, dy = 0, grow = 0) => { g.beginPath(); if (L.headFlat > 0) { const rr = Math.max(3, Math.min(rx, ry) * (1 - L.headFlat * 0.55)); g.roundRect(cx - rx - grow + dx, headY - ry - grow + dy, 2 * (rx + grow), 2 * (ry + grow), rr); } else g.ellipse(cx + dx, headY + dy, rx + grow, ry + grow, 0, 0, 7); };
    const capTop = (grow, a0, a1) => { // hair cap over the crown, follows the head shape
      g.save(); headShape(0, 0, grow); g.clip(); g.beginPath(); g.ellipse(cx, headY - 1, rx + grow + 1, ry + grow + 1, 0, a0, a1); g.lineTo(cx, headY - 1); g.fill(); g.restore();
    };
    const neckDraw = () => { if (L.neck > 0) { g.fillStyle = shade(L.skin, -0.12); g.fillRect(cx - 2.6, headY + ry - 2, 5.2, L.neck + 4); } };
    const head = () => {
      neckDraw();
      const gr = g.createRadialGradient(cx - 3, headY - 4, 1, cx, headY, Math.max(rx, ry) + 1); gr.addColorStop(0, shade(L.skin, 0.15)); gr.addColorStop(1, shade(L.skin, -0.18));
      if (L.style === 'braid' && dir !== 'S') { g.fillStyle = shade(L.hair, -0.1); const bx = side ? cx - 7 : cx; for (let i = 0; i < 5; i++) { g.beginPath(); g.ellipse(bx, headY + 8 + i * 4.2, 3.2 - i * 0.3, 2.6, 0, 0, 7); g.fill(); } }
      if (L.style === 'long' && dir !== 'S') { g.fillStyle = shade(L.hair, -0.08); g.beginPath(); g.roundRect(cx - rx + (side ? -1 : 1), headY - 2, 2 * rx - (side ? 6 : 2), 18, 5); g.fill(); }
      g.fillStyle = gr; headShape(); g.fill();
      if (L.mark && dir !== 'N') marks();
      if (dir === 'S') { g.fillStyle = '#2a1d16'; if (L.pose === 'sleep') { g.fillRect(cx - 5 * L.headW, headY + 1.6, 3, 1.1); g.fillRect(cx + 2 * L.headW, headY + 1.6, 3, 1.1); } else { g.fillRect(cx - 4.5 * L.headW, headY + 0.5, 2.2, 2.4); g.fillRect(cx + 2.3 * L.headW, headY + 0.5, 2.2, 2.4); } g.fillStyle = shade(L.skin, -0.25); g.fillRect(cx - 1.5, headY + 6 * L.headH, 3, 1.2); }
      if (side) { g.fillStyle = '#2a1d16'; g.fillRect(cx + 4.5 * L.headW, headY + 0.5, 2.2, 2.4); g.fillStyle = L.skin; g.beginPath(); g.arc(cx + rx - 0.5, headY + 3, 2, 0, 7); g.fill(); }
      g.fillStyle = L.hair;
      const st = L.style;
      if (st === 'beard' || L.beard) {
        if (dir === 'S') { g.beginPath(); g.moveTo(cx - 9 * L.headW, headY + 2); g.quadraticCurveTo(cx, headY + 15 * L.headH, cx + 9 * L.headW, headY + 2); g.quadraticCurveTo(cx, headY + 9, cx - 9 * L.headW, headY + 2); g.fill(); }
        else if (side) { g.beginPath(); g.moveTo(cx + 1, headY + 3); g.quadraticCurveTo(cx + 6, headY + 13, cx + 10, headY + 5); g.lineTo(cx + 2, headY + 2); g.fill(); }
      }
      if (st === 'hat') {
        if (dir !== 'N') capTop(0.5, Math.PI * 0.9, Math.PI * 2.1); else { headShape(0, 1, 0.5); g.fill(); }
        const hy = headY - 4; const hg = g.createLinearGradient(cx - 16, hy - 6, cx + 16, hy + 6); hg.addColorStop(0, '#E2CB8E'); hg.addColorStop(1, '#9C7F45');
        g.fillStyle = hg; g.beginPath(); g.ellipse(cx, hy, side ? 17 : 16, 6.5, 0, 0, 7); g.fill();
        g.fillStyle = '#B9985A'; g.beginPath(); g.ellipse(cx - 0.5, hy - 3, 8.5, 6, 0, 0, 7); g.fill();
        g.fillStyle = '#6E3A2A'; g.fillRect(cx - 8.5, hy - 1.5, 17, 2);
        g.fillStyle = 'rgba(255,240,200,0.45)'; g.beginPath(); g.ellipse(cx - 3, hy - 5, 4, 2, 0, 0, 7); g.fill();
      } else if (st !== 'bald') {
        g.fillStyle = L.hair;
        const lo = dir === 'S' ? 1.0 : 0.85, hi = dir === 'S' ? 2.0 : 2.15;
        if (dir === 'N') { headShape(0, 0, 0.6); g.fill(); }
        else { capTop(st === 'crop' ? 0.4 : 0.8, Math.PI * lo, Math.PI * hi); if (side) { g.save(); headShape(0, 0, 0.6); g.clip(); g.beginPath(); g.ellipse(cx - 3, headY, rx, ry, 0, Math.PI * 0.5, Math.PI * 1.6); g.fill(); g.restore(); } }
        if (st === 'braid' && dir === 'S') { g.fillStyle = shade(L.hair, -0.12); for (let i = 0; i < 4; i++) { g.beginPath(); g.ellipse(cx + 10, headY + 6 + i * 4, 2.8, 2.3, 0, 0, 7); g.fill(); } }
        if (st === 'long' && dir === 'S') { g.fillStyle = L.hair; g.fillRect(cx - rx - 0.5, headY - 2, 3.5, 13); g.fillRect(cx + rx - 3, headY - 2, 3.5, 13); }
        g.fillStyle = shade(L.hair, 0.25); g.fillRect(cx - 5, headY - ry + 1, 6, 1.5);
      }
      cue();
    };
    const marks = () => { const m = L.mark; g.fillStyle = m.color;
      if (m.kind === 'stripe') { if (dir === 'S') { g.fillRect(cx - 7 * L.headW, headY - 0.5, 3.2, 1.3); g.fillRect(cx + 4 * L.headW, headY - 0.5, 3.2, 1.3); } else { g.fillRect(cx - 2, headY, 8, 1.4); } }
      if (m.kind === 'flecks') for (const [x, y] of [[-7, 3], [-5, 5], [6, 3], [7.5, 5.5], [-1, -3]]) { if (side && x < 0) continue; g.fillRect(cx + x * L.headW, headY + y, 1.6, 1.6); }
      if (m.kind === 'dapple') for (const [x, y, rr] of [[-6, 4, 1.4], [6, 4, 1.4], [-3, 6, 1], [3.5, 6.5, 1]]) { if (side && x < 0) continue; g.beginPath(); g.arc(cx + x * L.headW, headY + y, rr, 0, 7); g.fill(); }
    };
    const cue = () => { // RACE head-top overlays, in hair color, sized >= 3 art units so they survive play zoom
      const top = headY - ry; g.fillStyle = L.hair;
      if (L.cue === 'crest') { // one swept-back plume: tall spike leaning back in S/N, long backward sweep in the E view
        const tipX = side ? cx - 15 : cx + 7, tipY = side ? top - 6 : top - 9;
        g.beginPath(); g.moveTo(cx - (side ? 4 : 5), top + 4); g.quadraticCurveTo(cx - (side ? 8 : 1), top - 6, tipX, tipY); g.quadraticCurveTo(cx + (side ? 0 : 2), top - 1, cx + (side ? 4 : 4.5), top + 4); g.closePath(); g.fill();
        g.fillStyle = shade(L.hair, -0.32); g.beginPath(); g.moveTo(cx - 0.5, top + 3); g.quadraticCurveTo(cx - (side ? 7 : 1), top - 1, tipX, tipY); g.lineTo(cx + 1.5, top + 3); g.fill();
      }
      if (L.cue === 'fronds') { // three curled fiddlehead knobs across the crown
        const xs = side ? [-6, -1, 4] : [-6.5, 0, 6.5], ys = side ? [1.5, -0.5, 1.5] : [1.5, -0.8, 1.5];
        for (let i = 0; i < 3; i++) { const x = cx + xs[i], y = top + ys[i]; g.fillStyle = L.hair; g.beginPath(); g.arc(x, y, 3.6, 0, 7); g.fill(); g.fillStyle = shade(L.hair, 0.3); g.beginPath(); g.arc(x - 0.9, y - 0.9, 1.5, 0, 7); g.fill(); g.strokeStyle = shade(L.hair, -0.4); g.lineWidth = 1; g.beginPath(); g.arc(x, y, 2.1, 0.4, 4.4); g.stroke(); }
      }
    };
    const swing = step === 1 ? 2.5 : step === 2 ? -2.5 : 0; const ax = bw + (L.build > 1.25 ? 1.5 : 0.5);
    const V = { g, dir, side, cx, footY, hipY, shY, headY, top: headY - ry, rx, ry, bw, ax, armLen, swing, L, headShape };
    const raised = L.pose === 'downed' && dir === 'S';
    const raisedArm = (sideX) => { // DOWNED: one arm flung out past the head (coat colour, even for the Fernkin bell)
      const aw = L.build > 1.25 ? 7.5 : L.build < 0.85 ? 5.5 : 6.5; g.save(); g.translate(sideX, shY + 3); g.rotate(-2.55);
      g.fillStyle = shade(L.coat, 0.05); g.beginPath(); g.roundRect(-aw / 2, -1, aw, armLen, 3); g.fill(); g.fillStyle = L.skin; g.beginPath(); g.arc(0.3, armLen + 1, 2.8, 0, 7); g.fill(); g.restore(); };
    if (side) { arm(cx - 2, -swing, true); legs(); torso(); arm(cx + 1, swing, false); mantle(); visPattern(V); head(); visHead(V); }
    else if (dir === 'N') { legs(); arm(cx - ax, -swing); arm(cx + ax, swing); torso(); mantle(); visPattern(V); head(); visHead(V); }
    else { legs(); if (raised) raisedArm(cx + ax); arm(cx - ax, swing); if (!raised) arm(cx + ax, -swing); torso(); mantle(); visPattern(V); head(); visHead(V); }
    visProps(V);
    if (L.pose === 'corpse' && dir === 'S') { // linen cloth over the face; race cue redrawn unless hooded
      const cl = L.cloth || '#D9D2C2'; const gr = g.createLinearGradient(cx - rx, 0, cx + rx, 0); gr.addColorStop(0, shade(cl, 0.1)); gr.addColorStop(1, shade(cl, -0.22)); g.fillStyle = gr;
      headShape(0, 0.5, 0.7); g.fill(); g.fillStyle = shade(cl, -0.3); g.fillRect(cx - rx * 0.7, headY + ry * 0.55, rx * 1.4, 1.2);
      if (L.headgear !== 'hood') cue();
    }
    if (L._raw) return c;
    return outline(c, k);
  };
  const frames = {}; for (const d of ['S', 'N', 'E']) frames[d] = [draw(d, 0), draw(d, 1), draw(d, 2)];
  frames.W = frames.E.map(f => { const c = mk(f.width, f.height), g = c.getContext('2d'); g.translate(f.width, 0); g.scale(-1, 1); g.drawImage(f, 0, 0); return c; });
  // ground sleep is the race-aware tucked pose (art/death.md §3); the bed still paints its own blanket
  if (!look._raw) frames.sleep = lyingFrame(look, 'sleep', S);
  // portrait (UI)
  const pt = mk(60, 60), pg = pt.getContext('2d'); const f0 = frames.S[0], kk = S / 64, tl = L.tall, hy = 70 - 14 * tl * L.legs - 19 * tl - 13 - L.neck; // portrait centred on this race's head
  pg.drawImage(f0, 0, (OY + hy - 18) * kk, f0.width, 52 * kk, -6, -2, 72, 72 * 52 / 64);
  frames.portrait = pt;
  return frames;
}
function outline(c, k) {
  const o = mk(c.width + 4, c.height + 4), g = o.getContext('2d');
  const sil = mk(c.width, c.height), sg = sil.getContext('2d'); sg.drawImage(c, 0, 0); sg.globalCompositeOperation = 'source-in'; sg.fillStyle = 'rgba(28,20,14,0.85)'; sg.fillRect(0, 0, c.width, c.height);
  const d = Math.max(1, 1.4 * k); for (const [dx, dy] of [[-d, 0], [d, 0], [0, -d], [0, d], [-d, -d], [d, d], [-d, d], [d, -d]]) g.drawImage(sil, 2 + dx, 2 + dy);
  g.drawImage(c, 2, 2); return o;
}
export function shade(h, t) { const [r, g, b] = hex(h); const f = (v) => Math.max(0, Math.min(255, t > 0 ? v + (255 - v) * t : v * (1 + t))) | 0; return `rgb(${f(r)},${f(g)},${f(b)})`; }

// Ground frames for sleep, downed and corpses (art/death.md §§2–4). Anchor (AX, AY) sits on the tile centre.
export const LIE = { W: 104, H: 84, AX: 52, AY: 46 };
export const GREY = { mix: 0.72, dim: 0.9, cool: '#8E969A', coolMix: 0.12 };
function lieGeom(look) {
  const L = Object.assign({ tall: 1, legs: 1, neck: 0, headH: 1 }, look); const footY = 70, hipY = footY - 14 * L.tall * L.legs, shY = hipY - 19 * L.tall, headY = shY - 13 - L.neck, ry = 10.5 * L.headH;
  return { footY, hipY, shY, headY, top: headY - ry, mid: (headY - ry + footY) / 2 };
}
export function lyingFrame(look, mode, S = 64, opts = {}) {
  const k = S / 64, OYp = PAWN_OY, G = lieGeom(look);
  const pose = mode;
  const up = makePawn({ ...look, pose, _raw: true }, S).S[mode === 'downed' ? 1 : 0];
  const c = mk(LIE.W * k, LIE.H * k), g = c.getContext('2d');
  if (mode === 'sleep') {
    const sy = 0.84; g.save(); g.translate(LIE.AX * k, LIE.AY * k); g.scale(1, sy); g.translate(-32 * k, -(G.mid + OYp) * k); g.drawImage(up, 0, 0);
    if (opts.blanket !== false) { // v0.17 #4: race-shaped tucked ground blanket (bed sleepers pass blanket:false)
      const bld = look.build || 1, garb = look.garb || 'coat', tall = (look.tall || 1) > 1.08 || (look.legs || 1) > 1.08;
      const col = look.coat, y1 = G.footY + 2 + OYp;
      g.fillStyle = shade(col, -0.08);
      if (garb === 'bell') { // Fernkin: A-line flared blanket with frond-notched hem, leaf collar visible above
        const y0 = G.shY + 6 + OYp, tw = 11 * bld, hw = 19.5 * bld;
        g.beginPath(); g.moveTo((32 - tw) * k, y0 * k); g.lineTo((32 + tw) * k, y0 * k); g.lineTo((32 + hw) * k, (y1 - 2) * k);
        for (let i = 4; i >= 0; i--) g.lineTo((32 - hw + 2 * hw * i / 4) * k, (y1 + (i % 2 ? 2.5 : -1.5)) * k);
        g.closePath(); g.fill();
        g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect((32 - tw) * k, y0 * k, 2 * tw * k, 3 * k);
        g.strokeStyle = 'rgba(0,0,0,0.22)'; g.lineWidth = k; g.beginPath(); g.moveTo((32 - hw * 0.72) * k, (y0 + (y1 - y0) * 0.56) * k); g.quadraticCurveTo(32 * k, (y0 + (y1 - y0) * 0.64) * k, (32 + hw * 0.72) * k, (y0 + (y1 - y0) * 0.52) * k); g.stroke();
      } else if (garb === 'mantle') { // Cairnfolk: broad stout blanket tucked below the scalloped shoulder mantle
        const y0 = G.shY + 8 + OYp, bw = 13 * bld * 1.32 + 3;
        g.beginPath(); g.roundRect((32 - bw) * k, y0 * k, 2 * bw * k, (y1 - y0) * k, 5 * k); g.fill();
        g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect((32 - bw + 1) * k, y0 * k, (2 * bw - 2) * k, 3.2 * k);
        g.strokeStyle = 'rgba(0,0,0,0.22)'; g.lineWidth = k; g.beginPath(); g.moveTo((32 - bw + 3) * k, (y0 + (y1 - y0) * 0.55) * k); g.quadraticCurveTo(32 * k, (y0 + (y1 - y0) * 0.63) * k, (32 + bw - 3) * k, (y0 + (y1 - y0) * 0.5) * k); g.stroke();
      } else if (tall) { // Heronfolk: long, narrow tapered blanket preserving their slender silhouette
        const y0 = G.shY + 4 + OYp, tw = 12 * bld + 2, hw = 10 * bld + 1.5;
        g.beginPath(); g.moveTo((32 - tw) * k, y0 * k); g.lineTo((32 + tw) * k, y0 * k); g.lineTo((32 + hw) * k, y1 * k); g.lineTo((32 - hw) * k, y1 * k); g.closePath(); g.fill();
        g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect((32 - tw) * k, y0 * k, 2 * tw * k, 3 * k);
        g.strokeStyle = 'rgba(0,0,0,0.22)'; g.lineWidth = k; g.beginPath(); g.moveTo((32 - tw + 2) * k, (y0 + (y1 - y0) * 0.52) * k); g.quadraticCurveTo(32 * k, (y0 + (y1 - y0) * 0.58) * k, (32 + tw - 2) * k, (y0 + (y1 - y0) * 0.48) * k); g.stroke();
      } else { // Human: classic tucked blanket
        const y0 = G.shY + 4 + OYp, bw = 13 * bld * 1.18 + 2.5;
        g.beginPath(); g.roundRect((32 - bw) * k, y0 * k, 2 * bw * k, (y1 - y0) * k, 6 * k); g.fill();
        g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect((32 - bw) * k, y0 * k, 2 * bw * k, 3.5 * k);
        g.strokeStyle = 'rgba(0,0,0,0.22)'; g.lineWidth = k; g.beginPath(); g.moveTo((32 - bw + 3) * k, (y0 + (y1 - y0) * 0.55) * k); g.quadraticCurveTo(32 * k, (y0 + (y1 - y0) * 0.62) * k, (32 + bw - 3) * k, (y0 + (y1 - y0) * 0.5) * k); g.stroke();
      }
    }
    g.restore(); return outline(c, k);
  }
  const ang = mode === 'downed' ? (opts.angle ?? -2.2) : -Math.PI / 2;
  g.save(); g.translate(LIE.AX * k, LIE.AY * k); g.rotate(ang); g.translate(-32 * k, -(G.mid + OYp) * k);
  if (mode === 'downed' && opts.bleeding) {
    const ty = ((G.shY + G.hipY) / 2 + OYp) * k; g.fillStyle = 'rgba(94,26,20,0.55)'; g.beginPath(); g.ellipse(24 * k, ty, 7 * k, 12 * k, 0.2, 0, 7); g.fill();
    g.fillStyle = 'rgba(70,16,12,0.45)'; g.beginPath(); g.ellipse(25 * k, ty + 2 * k, 4 * k, 7 * k, 0.2, 0, 7); g.fill(); }
  g.drawImage(up, 0, 0); g.restore();
  if (mode === 'corpse') {
    const d = g.getImageData(0, 0, c.width, c.height), a = d.data, cc = hex(GREY.cool);
    for (let i = 0; i < a.length; i += 4) { if (!a[i + 3]) continue; const l = 0.2126 * a[i] + 0.7152 * a[i + 1] + 0.0722 * a[i + 2];
      for (let j = 0; j < 3; j++) { let v = a[i + j] + (l - a[i + j]) * GREY.mix; v = v + (cc[j] * l / 140 - v) * GREY.coolMix; a[i + j] = Math.max(0, Math.min(255, v * GREY.dim)); } }
    g.putImageData(d, 0, 0);
  }
  return outline(c, k);
}

// ---------- lights & fx sprites ----------
export function makeGlow(rgb, size = 128, falloff = [1, 0.55, 0.18, 0]) {
  const c = mk(size, size), g = c.getContext('2d'), h = size / 2; const gr = g.createRadialGradient(h, h, 0, h, h, h);
  falloff.forEach((a, i) => gr.addColorStop(i / (falloff.length - 1), `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`)); g.fillStyle = gr; g.fillRect(0, 0, size, size); return c;
}
// Endless forest past the map edge (ART-SPEC §3 "canopy-roof ring"): a tileable 256² canopy.
export function makeCanopyPattern(N = 256, trees = null, sparse = false) {
  const c = mk(N, N), g = c.getContext('2d'), R = mulberry32(sparse ? 991 : 777);
  if (trees && sparse) { // transparent overlay: a few trees and dark gaps, different period from the base layer
    const st = []; for (let i = 0; i < 9; i++) { const r = R(); const set = r < 0.5 ? trees.pine : r < 0.85 ? trees.oak : trees.birch; st.push([R() * N, R() * N, set[Math.floor(R() * set.length)], 0.45 + R() * 0.15, R() < 0.5 ? -1 : 1]); }
    st.sort((a, b) => a[1] - b[1]);
    for (let i = 0; i < 3; i++) { const x = R() * N, y = R() * N, r = 20 + R() * 30; for (const ox of [-N, 0, N]) for (const oy of [-N, 0, N]) { const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r); gr.addColorStop(0, 'rgba(8,14,10,0.35)'); gr.addColorStop(1, 'rgba(8,14,10,0)'); g.fillStyle = gr; g.fillRect(x + ox - r, y + oy - r, r * 2, r * 2); } }
    for (const [x, y, f, k, fl] of st) for (const ox of [-N, 0, N]) for (const oy of [-N, 0, N]) { const X = x + ox, Y = y + oy, w = f.w * k, h = f.h * k; if (X + w < 0 || X - w > N || Y - h > N || Y + h < 0) continue; g.save(); g.translate(X, Y); g.scale(fl, 1); g.drawImage(f.canvas, -f.ox * k, -f.oy * k, w, h); g.restore(); }
    return c;
  }
  if (trees) { // dense wood past the map edge, stamped from the same tree sprites (32 px per tile, wraps seamlessly)
    g.fillStyle = '#1a2a17'; g.fillRect(0, 0, N, N);
    const st = []; for (let i = 0; i < Math.round(46 * (N / 256) ** 2); i++) { const r = R(); const set = r < 0.55 ? trees.pine : r < 0.88 ? trees.oak : trees.birch; st.push([R() * N, R() * N, set[Math.floor(R() * set.length)], 0.42 + R() * 0.12, R() < 0.5 ? -1 : 1]); }
    st.sort((a, b) => a[1] - b[1]);
    for (const [x, y, f, k, fl] of st) for (const ox of [-N, 0, N]) for (const oy of [-N, 0, N]) {
      const w = f.w * k, h = f.h * k, X = x + ox, Y = y + oy; if (X + w < 0 || X - w > N || Y - h > N || Y + h < 0) continue;
      g.save(); g.translate(X, Y); g.scale(fl, 1); g.drawImage(f.canvas, -f.ox * k, -f.oy * k, w, h); g.restore();
    }
    g.fillStyle = "rgba(12,22,14,0.3)"; g.fillRect(0, 0, N, N); return c;
  }
  g.fillStyle = '#16251a'; g.fillRect(0, 0, N, N);
  const blobs = []; for (let i = 0; i < 70; i++) blobs.push([R() * N, R() * N, 14 + R() * 16, R() < 0.4]);
  blobs.sort((a, b) => a[1] - b[1]);
  for (const [x, y, r, pine] of blobs) for (const ox of [-N, 0, N]) for (const oy of [-N, 0, N]) {
    if (x + ox < -r || x + ox > N + r || y + oy < -r || y + oy > N + r) continue;
    clump(g, R, x + ox, y + oy, r, pine ? ['#0f1f19', '#1e3628', '#3b5642'] : ['#132414', '#2c4a1f', '#5a7a35'], 3.2, 55);
  }
  return c;
}

// Visitor overlays (art/visitors.md). Ported into src/; art/ is not edited. All no-ops unless look.motif / headgear / prop is set,
// so colonist frames stay pixel-identical to v0.12.
const clampX = (x) => Math.max(3, Math.min(61, x));
function visPattern(V) {
  const { g, L, cx, shY, hipY, footY, bw, dir, side } = V; if (!L.motif) return;
  const y0 = L.garb === 'mantle' ? shY - 3 : shY - 1, y1 = L.garb === 'bell' ? Math.min(footY - 2, hipY + 12) : hipY + 2, xw = bw * 1.5 + 8;
  g.save(); g.globalCompositeOperation = 'source-atop'; g.beginPath(); g.rect(cx - xw, y0, 2 * xw, y1 - y0); g.clip();
  if (L.motif === 'bands') {
    g.fillStyle = L.motif2; for (let y = y0 + 3; y < y1 - 2; y += 6) g.fillRect(cx - xw, y, 2 * xw, 2.4);
    g.fillStyle = shade(L.coat, -0.45); g.fillRect(cx - xw, y1 - 2.5, 2 * xw, 2.5);
  }
  if (L.motif === 'patched') {
    const ps = side ? [[-2, 6, 5]] : dir === 'N' ? [[-7, 4, 6], [3, 10, 5]] : [[-8, 5, 5.5], [3, 11, 5]];
    for (const [dx, dy, s] of ps) { g.fillStyle = shade(L.motif2, -0.4); g.fillRect(cx + dx - 0.6, shY + dy - 0.6, s + 1.2, s + 1.2); g.fillStyle = L.motif2; g.fillRect(cx + dx, shY + dy, s, s); }
    g.fillStyle = shade(L.coat, -0.4); for (let x = cx - xw; x < cx + xw; x += 4) g.fillRect(x, y1 - 2 - ((x / 4) % 2 ? 1 : 0), 2.2, 2.5);
  }
  if (L.motif === 'soot') {
    g.fillStyle = 'rgba(14,10,8,0.35)'; for (const [dx, dy, w, h] of [[-9, 4, 7, 3], [2, 9, 8, 2.5], [-5, 14, 6, 2]]) g.fillRect(cx + dx, shY + dy, w, h);
    if (dir !== 'N') { g.strokeStyle = L.motif2; g.lineWidth = 3; g.beginPath(); g.moveTo(cx - bw, shY + 1); g.lineTo(cx + bw, hipY - 1); g.stroke(); }
  }
  g.restore();
}
function visHead(V) {
  const { g, L, cx, headY, top, rx, ry, dir, side, shY, bw, headShape } = V; if (L.headgear !== 'hood') return;
  const hc = L.hood || '#2B2623';
  g.fillStyle = shade(hc, -0.1);
  g.beginPath(); g.moveTo(cx - rx - 1, headY); g.lineTo(cx - Math.min(bw, rx + 5), shY + 4); g.lineTo(cx + Math.min(bw, rx + 5), shY + 4); g.lineTo(cx + rx + 1, headY); g.closePath(); g.fill();
  const gr = g.createLinearGradient(cx - rx, 0, cx + rx, 0); gr.addColorStop(0, shade(hc, 0.2)); gr.addColorStop(1, shade(hc, -0.25)); g.fillStyle = gr;
  headShape(0, 0, 1.8); g.fill();
  g.beginPath();
  if (side) { g.moveTo(cx - rx * 0.5, top + 4); g.lineTo(cx - rx - 9, top - 9); g.lineTo(cx + rx * 0.4, top + 0.5); }
  else { g.moveTo(cx - 6.5, top + 3); g.lineTo(cx + 2, top - 12); g.lineTo(cx + 6.5, top + 3); }
  g.closePath(); g.fill();
  if (dir === 'N') return;
  const fx = side ? cx + rx * 0.42 : cx, fw = side ? rx * 0.5 : rx * 0.64, fh = ry * 0.66;
  g.fillStyle = shade(L.skin, -0.5); g.beginPath(); g.ellipse(fx, headY + 1.5, fw, fh, 0, 0, 7); g.fill();
  const mw = fw * 0.92, my0 = headY - fh * 0.72, my1 = headY + fh * 0.62; g.fillStyle = L.mask || '#D8CCB0'; g.beginPath(); g.moveTo(fx - mw, my0 + 2); g.quadraticCurveTo(fx, my0 - 2, fx + mw, my0 + 2);
  const n = 4; for (let i = 0; i <= n; i++) { const x = fx + mw - 2 * mw * i / n; g.lineTo(x, (i % 2 ? my1 - 2.2 : my1) - (i === 0 || i === n ? 3 : 0)); } g.closePath(); g.fill();
  g.fillStyle = '#120D0A'; if (side) g.fillRect(fx + 1, headY - 0.5, 2.6, 2.2); else { g.fillRect(fx - 4.4, headY - 0.5, 2.8, 2.2); g.fillRect(fx + 1.6, headY - 0.5, 2.8, 2.2); }
}
function visProps(V) {
  const { g, L, dir, side, cx, footY, hipY, shY, headY, top, bw, ax, armLen, swing } = V;
  const behind = (fn) => { g.save(); g.globalCompositeOperation = 'destination-over'; fn(); g.restore(); };
  const T = P.timber;
  if (L.prop === 'pack') {
    const bolt = (x, y, w, h, c1, c2) => { g.fillStyle = c1; g.beginPath(); g.roundRect(x, y, w, h, h / 2); g.fill(); g.fillStyle = c2; for (let i = 1; i < 3; i++) g.fillRect(x + w * i / 3 - 1, y, 2, h); g.fillStyle = 'rgba(255,240,210,0.35)'; g.fillRect(x + 2, y + 1, w - 4, 1.4); };
    const pw = side ? 7 : bw + 5, px = side ? cx - V.bw * 0.72 - 6 : cx;
    if (dir === 'N') {
      g.fillStyle = T[0]; g.fillRect(cx - pw - 1, top - 9, 2.4, hipY - top + 9); g.fillRect(cx + pw - 1.4, top - 9, 2.4, hipY - top + 9);
      g.fillStyle = T[1]; g.beginPath(); g.roundRect(cx - pw + 1, headY + 1, 2 * pw - 2, hipY - headY - 2, 2); g.fill();
      g.fillStyle = '#3A2A1C'; g.fillRect(cx - pw + 1, headY + 7, 2 * pw - 2, 1.6); g.fillRect(cx - pw + 1, hipY - 7, 2 * pw - 2, 1.6);
      bolt(cx - pw, headY - 6, 2 * pw, 7, L.coat, L.motif2); bolt(cx - pw + 3, top - 5, 2 * pw - 6, 6, L.bolt || '#2E7F7A', shade(L.bolt || '#2E7F7A', -0.4));
      return;
    }
    behind(() => {
      if (side) {
        g.fillStyle = T[0]; g.fillRect(px - 1, top - 9, 2.4, hipY - top + 11);
        g.fillStyle = T[1]; g.beginPath(); g.roundRect(px - 3, headY + 2, 10, hipY - headY - 2, 2); g.fill();
        bolt(px - 4, headY - 5, 12, 7, L.coat, L.motif2); bolt(px - 3, top - 4, 10, 6, L.bolt || '#2E7F7A', shade(L.bolt || '#2E7F7A', -0.4));
      } else {
        g.fillStyle = T[0]; g.fillRect(cx - pw - 1, top - 9, 2.4, hipY - top + 9); g.fillRect(cx + pw - 1.4, top - 9, 2.4, hipY - top + 9);
        g.fillStyle = T[1]; g.fillRect(cx - pw, shY - 2, 2 * pw, hipY - shY);
        bolt(cx - pw - 1, top - 5, 2 * pw + 2, 7, L.coat, L.motif2); bolt(cx - pw + 4, top - 10, 2 * pw - 8, 6, L.bolt || '#2E7F7A', shade(L.bolt || '#2E7F7A', -0.4));
      }
    });
    if (!side) { g.strokeStyle = '#3A2A1C'; g.lineWidth = 1.8; g.beginPath(); g.moveTo(cx - bw * 0.7, shY - 1); g.lineTo(cx - bw * 0.55, hipY - 3); g.moveTo(cx + bw * 0.7, shY - 1); g.lineTo(cx + bw * 0.55, hipY - 3); g.stroke(); }
  }
  if (L.bedroll) {
    const c1 = L.bedroll, roll = (x, y, w, h) => { g.fillStyle = c1; g.beginPath(); g.roundRect(x, y, w, h, h / 2); g.fill(); g.fillStyle = shade(c1, -0.35); g.beginPath(); g.ellipse(x + w - h / 2, y + h / 2, h * 0.32, h / 2, 0, 0, 7); g.fill(); g.fillStyle = '#4A3A2C'; g.fillRect(x + w * 0.25, y, 1.8, h); g.fillRect(x + w * 0.72, y, 1.8, h); };
    if (dir === 'N') roll(cx - bw - 8, shY - 7, 2 * bw + 16, 8.5);
    else if (side) behind(() => { g.fillStyle = c1; g.beginPath(); g.arc(cx - V.bw * 0.72 - 1, shY - 1, 4.6, 0, 7); g.fill(); g.fillStyle = shade(c1, -0.35); g.beginPath(); g.arc(cx - V.bw * 0.72 - 1, shY - 1, 2, 0, 7); g.fill(); });
    else behind(() => roll(cx - bw - 8, shY - 7, 2 * bw + 16, 8.5));
  }
  if (L.prop === 'staff') {
    const hx = side ? cx + 6 : dir === 'N' ? cx - ax - 1.5 : cx + ax + 1.5, hy = shY + armLen + 2 + (side ? swing : 0);
    const sy = Math.max(top - 13, 6 - PAWN_OY);
    const draw = () => { const x0 = clampX(hx + (side ? 3 : 0)), x1 = clampX(hx + (side ? 6 : 1));
      g.strokeStyle = '#5A422E'; g.lineWidth = 2.6; g.lineCap = 'round'; g.beginPath(); g.moveTo(x0, footY + 1); g.lineTo(x1, sy); g.stroke();
      g.strokeStyle = '#B08E5E'; g.lineWidth = 0.9; g.beginPath(); g.moveTo(x0 - 0.7, footY - 2); g.lineTo(x1 - 0.7, sy + 2); g.stroke();
      g.fillStyle = '#7E6040'; g.beginPath(); g.arc(x1, sy - 0.5, 2.8, 0, 7); g.fill();
      g.fillStyle = L.motif2 || '#A6997C'; g.fillRect(x1 - 1.6, sy + 4, 3.2, 3);
      g.fillStyle = L.skin; g.beginPath(); g.arc(hx + (side ? 4 : 0.5), hy, 2.8, 0, 7); g.fill(); };
    if (dir === 'N') behind(draw); else draw();
  }
  if (L.jag) {
    const sx = side ? cx + 1 : dir === 'N' ? cx - ax : cx + ax, sdir = side ? 1 : dir === 'N' ? -1 : 1, y = shY + 3;
    g.fillStyle = '#1E1814'; g.beginPath(); g.moveTo(sx - 5 * sdir, y + 1); for (const [dx, dy] of [[-3, -8], [-0.5, -3], [2, -10], [3.5, -3], [7, -7], [6.5, 1]]) g.lineTo(sx + dx * sdir, y + dy); g.closePath(); g.fill();
    g.fillStyle = L.jag; g.beginPath(); g.moveTo(sx - 4 * sdir, y); for (const [dx, dy] of [[-2.6, -6.6], [-0.4, -2.2], [2, -8.6], [3.2, -2.2], [6, -5.8], [5.4, 0]]) g.lineTo(sx + dx * sdir, y + dy); g.closePath(); g.fill();
  }
  if (L.prop === 'spear') {
    const sdir = dir === 'N' ? -1 : 1, hx = side ? cx + 5 : cx + ax * sdir, hy = shY + armLen + 1;
    const bx = side ? cx - 15 : cx - (bw + 2) * sdir, by = side ? hipY + 3 : footY - 6, tx = side ? 61 : sdir > 0 ? 61 : 3, ty = side ? top - 3 : top - 6;
    const draw = () => { g.strokeStyle = '#3A2A1E'; g.lineWidth = 2.6; g.lineCap = 'round'; g.beginPath(); g.moveTo(bx, by); g.lineTo(tx, ty); g.stroke();
      const a = Math.atan2(ty - by, tx - bx); g.save(); g.translate(tx, ty); g.rotate(a); g.fillStyle = '#1E1814'; g.beginPath(); g.moveTo(9.5, 0); g.lineTo(-1, -3.6); g.lineTo(-1, 3.6); g.closePath(); g.fill(); g.fillStyle = L.blade || '#A8A498'; g.beginPath(); g.moveTo(8.5, 0); g.lineTo(0, -2.6); g.lineTo(0, 2.6); g.closePath(); g.fill(); g.restore();
      g.fillStyle = L.motif2 || '#8E2B1F'; g.save(); g.translate(tx, ty); g.rotate(a); g.fillRect(-5, -1.8, 3, 3.6); g.restore();
      const t = Math.max(0, Math.min(1, (hy - by) / (ty - by))); g.fillStyle = L.skin; g.beginPath(); g.arc(bx + (tx - bx) * t, hy, 2.8, 0, 7); g.fill(); };
    if (dir === 'N') behind(draw); else draw();
  }
}
