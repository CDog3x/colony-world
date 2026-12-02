// Port of art/tools/season-sprites.mjs (World Art). src/ copy; art/ is not edited.
// Season sprite passes for art/seasons.md (World Art). Browser module, Canvas2D only. NOT game code.
// Each function is a one-off pass run at a season step (never per frame); the code editor can port them into
// src/sprites.js / src/render.js. All colours come from seasons-data.mjs.
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.ceil(w); c.height = Math.ceil(h); return c; };
const sm = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function rampRGB(pal, t) { const P = pal.map(hex); t = Math.max(0, Math.min(1, t)); const [a, b, u] = t < 0.5 ? [P[0], P[1], t * 2] : [P[1], P[2], (t - 0.5) * 2]; return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u]; }
const css = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;

// SNOW CAP on an existing crown sprite (pine, bush, stump): snow settles where the painted light already is
// (upper-left of every dab, sun upper-left), so the pass reads the sprite's own luminance. One getImageData per sprite.
export function snowCap(canvas, SNOW, amount = 1, seed = 1) {
  const g = canvas.getContext('2d'), W = canvas.width, H = canvas.height, img = g.getImageData(0, 0, W, H), d = img.data, R = rng(seed);
  const lum = []; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 235) lum.push(0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]);
  if (!lum.length) return canvas; lum.sort((a, b) => a - b);
  const th = lum[Math.floor(lum.length * (1 - 0.5 * amount))], hi = lum[Math.floor(lum.length * 0.98)];
  const noise = new Float32Array(Math.ceil(W / 3) * Math.ceil(H / 3)).map(() => R()); const nw = Math.ceil(W / 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 4; if (d[o + 3] < 235) continue;
    const L = 0.2126 * d[o] + 0.7152 * d[o + 1] + 0.0722 * d[o + 2], n = noise[((y / 3) | 0) * nw + ((x / 3) | 0)];
    // the pixel above must be crown too (snow sits on top of a dab, not on its lower rim)
    const up = y > 1 ? d[o - W * 8 + 3] : 0; if (up < 200 && n < 0.7) continue;
    const a = sm(th - 6, th + 10, L + (n - 0.5) * 18) * Math.min(1, amount * 1.2);
    if (a <= 0) continue; const c = rampRGB(SNOW, 0.45 + sm(th, hi, L) * 0.55);
    d[o] += (c[0] - d[o]) * a; d[o + 1] += (c[1] - d[o + 1]) * a; d[o + 2] += (c[2] - d[o + 2]) * a;
  }
  g.putImageData(img, 0, 0); return canvas;
}

// BARE TREE (oak / birch in winter): same frame size and anchor as the leafy frame it replaces, so drawSprite,
// the y-sort, wind skew and the baked shadow offsets are untouched. A faint twig haze keeps the crown's outline
// readable at play zoom (bare limbs alone are 1-2 px and vanish). Optional snow along the tops of limbs.
export function bareTree(f, kind, S, bark, SNOW, snow = 0, seed = 1, shadow = 'rgba(32,40,66,') {
  const c = mk(f.w, f.h), g = c.getContext('2d'), R = rng(seed), ox = f.ox, oy = f.oy, birch = kind === 'birch';
  // baked ground shadow: sparse, a thin trunk line plus a broken limb haze (bare trees cast little)
  { const gr = g.createRadialGradient(ox + S * 0.5, oy, 0, ox + S * 0.5, oy, S * (birch ? 0.7 : 0.95)); gr.addColorStop(0, shadow + '0.30)'); gr.addColorStop(1, shadow + '0)');
    g.save(); g.translate(ox + S * 0.5, oy); g.scale(1, 0.45); g.translate(-ox - S * 0.5, -oy); g.fillStyle = gr; g.beginPath(); g.arc(ox + S * 0.5, oy, S, 0, 7); g.fill(); g.restore(); }
  const cx = ox + (birch ? S * 0.05 : 0), cy = oy - S * (birch ? 1.15 : 0.95), rad = S * (birch ? 0.62 : 0.95);
  // twig haze (the crown silhouette)
  for (let i = 0; i < (birch ? 70 : 110); i++) { const a = R() * 6.28, dd = Math.sqrt(R()) * rad; const x = cx + Math.cos(a) * dd, y = cy + Math.sin(a) * dd * (birch ? 1.05 : 0.8);
    g.fillStyle = birch ? `rgba(92,62,66,${0.10 + R() * 0.10})` : `rgba(58,42,30,${0.12 + R() * 0.12})`; g.beginPath(); g.ellipse(x, y, S * 0.09, S * 0.06, R() * 3, 0, 7); g.fill(); }
  const light = birch ? '#ECE8DC' : bark[1], dark = birch ? '#A9A291' : bark[0];
  const limbs = [];
  const branch = (x, y, ang, len, w, depth) => {
    const x2 = x + Math.cos(ang) * len, y2 = y + Math.sin(ang) * len * 0.85; const mx = (x + x2) / 2 + (R() - 0.5) * len * 0.25, my = (y + y2) / 2 + (R() - 0.5) * len * 0.2;
    g.strokeStyle = depth < 2 ? dark : (birch ? '#6E5656' : '#4A3626'); g.lineWidth = w; g.lineCap = 'round'; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(mx, my, x2, y2); g.stroke();
    if (depth < 2) { g.strokeStyle = light; g.lineWidth = Math.max(0.8, w * 0.4); g.beginPath(); g.moveTo(x - w * 0.2, y - w * 0.1); g.quadraticCurveTo(mx - w * 0.2, my - w * 0.15, x2 - w * 0.15, y2 - w * 0.1); g.stroke(); }
    limbs.push([x, y, mx, my, x2, y2, w]);
    if (depth >= 4 || len < S * 0.08) return;
    const n = depth === 0 ? 5 + Math.floor(R() * 2) : 2 + (R() < 0.5 ? 1 : 0);
    for (let k = 0; k < n; k++) { const t = depth === 0 ? 0.55 + k / n * 0.45 : 0.5 + R() * 0.5; const bx = x + (x2 - x) * t, by = y + (y2 - y) * t;
      const na = depth === 0 ? -1.57 + (k / (n - 1) - 0.5) * 2.6 + (R() - 0.5) * 0.3 : ang + (R() - 0.5) * 1.3;
      branch(bx, by, na, len * (depth === 0 ? 0.55 + R() * 0.2 : 0.6 + R() * 0.15), w * 0.58, depth + 1); }
  };
  // trunk (same base width as the leafy frame) then the limb tree
  const tw = S * (birch ? 0.15 : 0.2);
  { const gr = g.createLinearGradient(ox - tw / 2, 0, ox + tw / 2, 0); gr.addColorStop(0, birch ? '#F0EBDD' : bark[1]); gr.addColorStop(1, birch ? '#A9A291' : bark[0]);
    g.fillStyle = gr; g.beginPath(); g.moveTo(ox - tw * 0.6, oy); g.lineTo(ox - tw * 0.35, cy + S * 0.1); g.lineTo(ox + tw * 0.35, cy + S * 0.1); g.lineTo(ox + tw * 0.6, oy); g.fill();
    if (birch) { g.fillStyle = '#2b2622'; for (let k = 0; k < 6; k++) g.fillRect(ox - tw * 0.4 + (k % 2) * tw * 0.3, cy + (oy - cy) * (0.15 + k * 0.14), tw * 0.35, Math.max(1, S * 0.025)); }
    g.fillStyle = birch ? '#8f887a' : bark[0]; g.beginPath(); g.ellipse(ox, oy, tw * 0.9, tw * 0.3, 0, 0, 7); g.fill(); }
  branch(ox, cy + S * 0.25, -1.57 + (R() - 0.5) * 0.2, S * (birch ? 0.75 : 0.65), tw * 0.8, 0);
  if (snow > 0) { // a lit white line along the upper side of the thicker limbs and in the forks
    for (const [x, y, mx, my, x2, y2, w] of limbs) { if (w < S * 0.018) continue; const sl = Math.abs(y2 - y) / (Math.hypot(x2 - x, y2 - y) + 1e-3); if (sl > 0.85 && R() > 0.3) continue;
      g.strokeStyle = css(rampRGB(SNOW, 0.85), Math.min(1, snow)); g.lineWidth = Math.max(1, w * 0.55); g.beginPath(); g.moveTo(x, y - w * 0.45); g.quadraticCurveTo(mx, my - w * 0.5, x2, y2 - w * 0.4); g.stroke(); }
  }
  return { ...f, canvas: c, g };
}

// WALL CAP snow: run after Renderer.bakeWall on the same tile rect (top face only; the 0.45 face stays wood).
export function snowWall(g, bx, by, ts, c, door, SNOW, amt, seed) {
  if (door || amt < 0.35) return; const capH = !c.s ? ts * 0.55 : ts, R = rng(seed), th = capH * (amt > 0.7 ? 0.78 : 0.5);
  const y0 = by + capH * 0.06; const mid = css(rampRGB(SNOW, 0.6)), lit = css(rampRGB(SNOW, 0.95)), shd = css(rampRGB(SNOW, 0.15));
  g.fillStyle = 'rgba(32,40,66,0.35)'; g.fillRect(bx, y0 + th, ts, Math.max(1, ts * 0.04));         // lip shadow
  g.fillStyle = mid; g.beginPath(); g.moveTo(bx, y0 + th); for (let k = 0; k <= 4; k++) g.quadraticCurveTo(bx + ts * (k - 0.5) / 4, y0 + th + ts * 0.05 * R(), bx + ts * k / 4, y0 + th); g.lineTo(bx + ts, y0); g.lineTo(bx, y0); g.fill();
  g.fillStyle = lit; g.fillRect(bx, y0, ts, th * 0.4);
  g.fillStyle = shd; g.globalAlpha = 0.5; g.fillRect(bx, y0 + th * 0.82, ts, th * 0.18); g.globalAlpha = 1;
}

// ROOF snow: run after Renderer.bakeRoof on its three canvases (full, cut, lite). Shingle rows show through faintly.
export function snowRoof(reg, rw, rh, SNOW, amt) {
  if (amt < 0.35) return; const S = 32, ov = 0.18, W = Math.ceil((rw + ov * 2) * S), Hh = Math.ceil((rh + ov * 2) * S), ridge = Hh * 0.47, eave = S * (ov + 0.62);
  const coat = (g, y0, y1, north, a) => { const gr = g.createLinearGradient(0, y0, 0, y1); const t0 = north ? 0.98 : 0.66, t1 = north ? 0.78 : 0.5;
    gr.addColorStop(0, css(rampRGB(SNOW, t0), a)); gr.addColorStop(1, css(rampRGB(SNOW, t1), a)); g.fillStyle = gr; g.fillRect(0, y0, W, y1 - y0);
    g.fillStyle = 'rgba(70,80,100,0.16)'; for (let y = y0 + S * 0.24; y < y1; y += S * 0.24) g.fillRect(0, y, W, 1); };
  const a = amt > 0.7 ? 0.94 : 0.72;
  { const g = reg.full.getContext('2d'); coat(g, 0, ridge - S * 0.09, true, a); coat(g, ridge + S * 0.09, Hh - S * 0.18, false, a);
    g.fillStyle = css(rampRGB(SNOW, 0.9), 0.9); g.fillRect(0, ridge - S * 0.1, W, S * 0.06);                          // snow on the ridge beam
    g.fillStyle = css(rampRGB(SNOW, 0.7), a); for (let x = 0; x < W; x += S * 0.3) { g.beginPath(); g.arc(x + S * 0.15, Hh - S * 0.18, S * 0.09, 3.14, 6.29); g.fill(); } } // overhang lip on the fascia
  for (const cv of [reg.cut, reg.lite]) { const g = cv.getContext('2d'); coat(g, 0, eave - 2.5, true, a); }
}

// FALLING SNOW: the rain slot. Same particle arrays and the same caps as Renderer.drawRain, never both at once.
// Flakes are drawn after the grade (like rain), so their colour is FLAKE x ambient: they cannot glow at night.
export function drawSnowfall(R, g, dt, SF, FLAKE, FAR_FLAKE, amb) {
  const area = R.vw * R.vh; const tN = Math.floor(SF * Math.min(260, area / 2200)), tF = Math.floor(SF * Math.min(320, area / 1800));
  const fill = (arr, t) => { while (arr.length < t) arr.push({ x: Math.random() * R.vw, y: Math.random() * R.vh, v: 0.7 + Math.random() * 0.6, p: Math.random() * 6.28 }); if (arr.length > t) arr.length = t; };
  fill(R.rain, tN); fill(R.rainFar, tF);
  // near flakes: FLAKE x ambient (white by day, dim blue by night); far flakes: a darker blue-grey so they still read over white ground
  const near = hex(FLAKE).map((v, i) => v * amb[i] / 255), far = hex(FAR_FLAKE).map((v, i) => v * amb[i] / 255);
  const layer = (arr, speed, size, alpha) => { g.fillStyle = css(arr === R.rain ? near : far, alpha); g.beginPath();
    for (const d of arr) { d.y += speed * d.v * dt; d.x += Math.sin(R.time * 1.3 + d.p) * 12 * dt + R.sim.wind * 20 * dt; if (d.y > R.vh) { d.y -= R.vh + 10; d.x = Math.random() * R.vw; } if (d.x > R.vw) d.x -= R.vw; if (d.x < 0) d.x += R.vw;
      const s = size * d.v; g.rect(d.x - s / 2, d.y - s / 2, s, s); } g.fill(); };
  layer(R.rainFar, 38, 1.7, 0.5 + SF * 0.2); layer(R.rain, 70, 2.8, 0.75 + SF * 0.2);
}

// FALLOW stubble for a harvested potato field (optional; the field can just be bare tilled ground)
export function stubble(S, seed) { const c = mk(S, S), g = c.getContext('2d'), R = rng(seed); for (let i = 0; i < 6; i++) { const x = S * (0.2 + R() * 0.6), y = S * (0.25 + R() * 0.55); g.strokeStyle = i % 2 ? '#6A5634' : '#8A7448'; g.lineWidth = 1.2; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (R() - 0.5) * 4, y - 4 - R() * 3); g.stroke(); } return c; }

// WOLF STAND-IN (placeholder only, so the sheet can test a grey animal on snow; the real wolf is art/animals.md):
// a side-view grey quadruped ~1.1 tiles long, darker saddle, pale cheeks and belly, the pawn outline colour.
export function wolfStandIn(g, sx, sy, Z) {
  const u = Z / 34, ol = 'rgba(28,20,14,0.85)';
  g.fillStyle = 'rgba(32,40,66,0.42)'; g.beginPath(); g.ellipse(sx + Z * 0.04, sy + Z * 0.02, Z * 0.48, Z * 0.12, 0, 0, 7); g.fill();
  const shape = (fill, grow) => { g.fillStyle = fill;
    for (const lx of [-0.3, -0.18, 0.18, 0.3]) g.fillRect(sx + lx * Z - Z * 0.035 - grow, sy - Z * 0.3 - grow, Z * 0.07 + grow * 2, Z * 0.3 + grow * 2);
    g.beginPath(); g.ellipse(sx, sy - Z * 0.36, Z * 0.4 + grow, Z * 0.16 + grow, 0, 0, 7); g.fill();
    g.beginPath(); g.ellipse(sx - Z * 0.42, sy - Z * 0.5, Z * 0.14 + grow, Z * 0.12 + grow, 0, 0, 7); g.fill();
    g.beginPath(); g.moveTo(sx - Z * 0.5, sy - Z * 0.55 - grow); g.lineTo(sx - Z * 0.72 - grow, sy - Z * 0.46); g.lineTo(sx - Z * 0.5, sy - Z * 0.4 + grow); g.fill();
    g.beginPath(); g.moveTo(sx - Z * 0.47 - grow, sy - Z * 0.58); g.lineTo(sx - Z * 0.43, sy - Z * 0.74 - grow); g.lineTo(sx - Z * 0.36 + grow, sy - Z * 0.58); g.fill();
    g.beginPath(); g.moveTo(sx + Z * 0.36, sy - Z * 0.44); g.quadraticCurveTo(sx + Z * 0.62 + grow, sy - Z * 0.4, sx + Z * 0.62 + grow, sy - Z * 0.18); g.lineTo(sx + Z * 0.5 - grow, sy - Z * 0.24); g.quadraticCurveTo(sx + Z * 0.5, sy - Z * 0.34, sx + Z * 0.34, sy - Z * 0.32); g.fill(); };
  shape(ol, 1.4 * u); shape('#7A766E', 0);
  g.fillStyle = '#3E3B38'; g.beginPath(); g.ellipse(sx + Z * 0.04, sy - Z * 0.45, Z * 0.3, Z * 0.07, 0, 0, 7); g.fill();   // saddle
  g.fillStyle = '#B4AE9F'; g.beginPath(); g.ellipse(sx - Z * 0.02, sy - Z * 0.25, Z * 0.26, Z * 0.05, 0, 0, 7); g.fill();    // belly
  g.beginPath(); g.ellipse(sx - Z * 0.47, sy - Z * 0.44, Z * 0.08, Z * 0.05, 0, 0, 7); g.fill();                            // cheek
  g.fillStyle = '#1E1A18'; g.fillRect(sx - Z * 0.73, sy - Z * 0.48, Z * 0.05, Z * 0.04); g.fillStyle = '#E8C24A'; g.fillRect(sx - Z * 0.47, sy - Z * 0.53, Z * 0.035, Z * 0.025); // nose, eye
}

if (typeof window !== 'undefined') window.SS = { snowCap, bareTree, snowWall, snowRoof, drawSnowfall, stubble, wolfStandIn };
