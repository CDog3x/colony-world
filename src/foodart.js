// v0.11 food art: a port of World Art's art/tools/food-sprites.mjs (art/food.md), the painters used in game.
// Live Canvas2D painters: structures (g, sx, sy, Z, tm, opts) with (sx, sy) = top-left of the footprint's first tile;
// items (g, cx, cy, Z, n) with (cx, cy) = tile centre, n = 1..4 stack steps. No smoke or lights are drawn here.
export const FOOD_PAL = {
  ironPot: ['#24211E', '#3A3530', '#7A746A'], pole: ['#3A2716', '#5A422E'], stone: ['#47453F', '#78756B', '#B4AE9C'], clay: ['#5E2E1C', '#8A4A2C', '#B8703F'],
  bowl: ['#553820', '#8C6236', '#C99D63'], mash: '#E6D3A0', greens: '#6A8632', broth: '#7A4426', chunk: '#5E2620', potato: '#D9BE7A', stain: 'rgba(92,30,24,0.55)', blade: ['#6E6E68', '#A4A49C', '#DCDCD2'],
  flame: ['#E8641E', '#FFA63E', '#FFE7A8'], ember: 'rgba(255,120,40,0.7)',
};
const E = (g, x, y, rx, ry, rot, col) => { g.fillStyle = col; g.beginPath(); g.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), rot || 0, 0, 7); g.fill(); };
const L = (g, pts, w, col) => { g.strokeStyle = col; g.lineWidth = w; g.lineCap = 'round'; g.beginPath(); g.moveTo(pts[0][0], pts[0][1]); for (const p of pts.slice(1)) g.lineTo(p[0], p[1]); g.stroke(); };
// copy of render.js drawFire's drawing part (logs, ember bed, 3 flames); no smoke spawning here
export function drawCampfire(g, sx, sy, Z, tm, { smolder = 1, ring = true } = {}) {
  const cx = sx + Z * 0.5, cy = sy + Z * 0.52;
  if (ring) for (let i = 0; i < 9; i++) { const a = i / 9 * 6.28; E(g, cx + Math.cos(a) * Z * 0.3, cy + Math.sin(a) * Z * 0.2 + Z * 0.03, Z * 0.07, Z * 0.05, 0, i % 2 ? FOOD_PAL.stone[1] : FOOD_PAL.stone[2]); } // fire ring (baked in the chunk in-game)
  g.strokeStyle = '#3a2412'; g.lineWidth = Z * 0.08; g.lineCap = 'round'; g.beginPath(); g.moveTo(cx - Z * 0.2, cy + Z * 0.08); g.lineTo(cx + Z * 0.18, cy - Z * 0.06); g.moveTo(cx - Z * 0.18, cy - Z * 0.06); g.lineTo(cx + Z * 0.2, cy + Z * 0.08); g.stroke();
  g.fillStyle = FOOD_PAL.ember; g.beginPath(); g.ellipse(cx, cy + Z * 0.02, Z * 0.14, Z * 0.07, 0, 0, 7); g.fill();
  const fl = [0, 1, 2].map(k => 0.8 + 0.2 * Math.sin(tm * (8 + k * 1.7) + k * 2.1));
  const flame = (ox, h, w, c0, c1) => { g.fillStyle = c0; g.beginPath(); g.moveTo(cx + ox - w, cy); g.quadraticCurveTo(cx + ox - w * 0.8, cy - h * 0.55, cx + ox + Math.sin(tm * 6 + ox) * w * 0.4, cy - h); g.quadraticCurveTo(cx + ox + w * 0.8, cy - h * 0.55, cx + ox + w, cy); g.fill(); if (c1) { g.fillStyle = c1; g.beginPath(); g.ellipse(cx + ox, cy - h * 0.2, w * 0.5, h * 0.28, 0, 0, 7); g.fill(); } };
  flame(-Z * 0.07, Z * 0.36 * fl[0] * smolder, Z * 0.09, '#E8641E', null); flame(Z * 0.07, Z * 0.32 * fl[1] * smolder, Z * 0.085, '#E8641E', null); flame(0, Z * 0.48 * fl[2] * smolder, Z * 0.12, '#FFA63E', '#FFE7A8');
  return { lx: cx, ly: cy - Z * 0.17 }; // light / core anchor (render.js uses f.x + 0.5, f.y + 0.35)
}
// Tier 1 "Cookfire": the campfire + a 3-pole tripod and an iron pot. Same tile, same light, same smoke.
export function drawCookfire(g, sx, sy, Z, tm, opts = {}) {
  const P = FOOD_PAL, cx = sx + Z * 0.5, ax = cx, ay = sy - Z * 0.38; // tripod apex
  L(g, [[cx + Z * 0.05, sy + Z * 0.2], [ax, ay]], Math.max(1.5, Z * 0.045), P.pole[0]); // back leg (behind flames)
  const r = drawCampfire(g, sx, sy, Z, tm, opts);
  L(g, [[ax, ay], [ax, sy + Z * 0.02]], Math.max(1, Z * 0.018), '#2A2622'); // chain
  const px = cx, py = sy + Z * 0.13; // pot hangs just above the flame tips
  E(g, px, py + Z * 0.02, Z * 0.17, Z * 0.15, 0, P.ironPot[0]); E(g, px - Z * 0.04, py - Z * 0.02, Z * 0.09, Z * 0.07, 0, P.ironPot[1]);
  E(g, px, py - Z * 0.1, Z * 0.17, Z * 0.05, 0, P.ironPot[2]); E(g, px, py - Z * 0.095, Z * 0.13, Z * 0.033, 0, opts.food ? P.broth : P.ironPot[0]);
  L(g, [[sx + Z * 0.1, sy + Z * 0.9], [ax, ay]], Math.max(1.5, Z * 0.05), P.pole[1]); L(g, [[sx + Z * 0.9, sy + Z * 0.88], [ax, ay]], Math.max(1.5, Z * 0.05), P.pole[1]); // front legs
  E(g, ax, ay, Z * 0.04, Z * 0.03, 0, '#2A2622');
  return r;
}
// Tier 2 "Stone hearth": 2x1 tiles, low stone range. Fire mouth in the left tile's front face, iron pot on top of it,
// a flat griddle slab on the right tile, chimney stub at back-left (smoke source). Cap/face split like walls (face <= 0.45).
export function drawHearth(g, sx, sy, Z, tm, { lit = true, smolder = 1, food = true } = {}) {
  const P = FOOD_PAL, x0 = sx + Z * 0.06, x1 = sx + Z * 1.94, capT = sy + Z * 0.22, capB = sy + Z * 0.58, faceB = sy + Z * 0.96;
  g.fillStyle = 'rgba(20,14,8,0.35)'; g.fillRect(x0 + Z * 0.06, faceB - Z * 0.04, x1 - x0, Z * 0.1);
  // chimney stub (behind)
  g.fillStyle = P.stone[0]; g.beginPath(); g.roundRect(sx + Z * 0.16, sy - Z * 0.28, Z * 0.34, Z * 0.62, Z * 0.05); g.fill();
  g.fillStyle = P.stone[1]; g.fillRect(sx + Z * 0.16, sy - Z * 0.28, Z * 0.34, Z * 0.1); g.fillStyle = '#1A1714'; g.fillRect(sx + Z * 0.21, sy - Z * 0.27, Z * 0.24, Z * 0.06);
  // face
  const gf = g.createLinearGradient(0, capB, 0, faceB); gf.addColorStop(0, P.stone[1]); gf.addColorStop(1, P.stone[0]); g.fillStyle = gf; g.beginPath(); g.roundRect(x0, capB - Z * 0.04, x1 - x0, faceB - capB + Z * 0.04, Z * 0.06); g.fill();
  g.strokeStyle = 'rgba(30,28,24,0.45)'; g.lineWidth = Math.max(1, Z * 0.015); g.beginPath(); for (let i = 1; i < 6; i++) { const x = x0 + (x1 - x0) * i / 6 + (i % 2) * Z * 0.05; g.moveTo(x, capB); g.lineTo(x, faceB - Z * 0.02); } g.moveTo(x0, (capB + faceB) / 2); g.lineTo(x1, (capB + faceB) / 2); g.stroke();
  // cap
  const gc = g.createLinearGradient(0, capT, 0, capB); gc.addColorStop(0, P.stone[2]); gc.addColorStop(1, P.stone[1]); g.fillStyle = gc; g.beginPath(); g.roundRect(x0, capT, x1 - x0, capB - capT, Z * 0.07); g.fill();
  // fire mouth (left tile)
  const mx = sx + Z * 0.5, my = faceB - Z * 0.04;
  g.fillStyle = '#120E0B'; g.beginPath(); g.moveTo(mx - Z * 0.2, my); g.lineTo(mx - Z * 0.2, my - Z * 0.16); g.quadraticCurveTo(mx, my - Z * 0.36, mx + Z * 0.2, my - Z * 0.16); g.lineTo(mx + Z * 0.2, my); g.fill();
  if (lit) { const f = 0.85 + 0.15 * Math.sin(tm * 9); g.fillStyle = 'rgba(255,120,40,0.85)'; g.beginPath(); g.ellipse(mx, my - Z * 0.04, Z * 0.15, Z * 0.05, 0, 0, 7); g.fill();
    for (const [ox, h, w, c] of [[-0.07, 0.17, 0.06, P.flame[0]], [0.06, 0.15, 0.055, P.flame[0]], [0, 0.22 * f, 0.075, P.flame[1]]]) { g.fillStyle = c; g.beginPath(); g.moveTo(mx + ox * Z - w * Z, my - Z * 0.03); g.quadraticCurveTo(mx + ox * Z, my - h * Z * smolder * 1.3, mx + ox * Z + w * Z, my - Z * 0.03); g.fill(); }
    E(g, mx, my - Z * 0.07, Z * 0.035, Z * 0.05, 0, P.flame[2]); }
  // pot on the left burner, griddle + flatbread on the right
  const px = sx + Z * 0.5, py = capT + Z * 0.16;
  E(g, px, py + Z * 0.02, Z * 0.19, Z * 0.13, 0, P.ironPot[0]); E(g, px, py - Z * 0.07, Z * 0.19, Z * 0.06, 0, P.ironPot[2]); E(g, px, py - Z * 0.065, Z * 0.15, Z * 0.042, 0, food ? P.broth : P.ironPot[0]);
  if (food) { E(g, px - Z * 0.05, py - Z * 0.07, Z * 0.03, Z * 0.015, 0, P.potato); E(g, px + Z * 0.05, py - Z * 0.06, Z * 0.03, Z * 0.015, 0, P.chunk); }
  g.fillStyle = '#2E2B27'; g.beginPath(); g.roundRect(sx + Z * 1.18, capT + Z * 0.06, Z * 0.58, Z * 0.26, Z * 0.05); g.fill(); g.fillStyle = 'rgba(255,255,255,0.12)'; g.fillRect(sx + Z * 1.2, capT + Z * 0.07, Z * 0.54, Z * 0.04);
  if (food) { E(g, sx + Z * 1.47, capT + Z * 0.19, Z * 0.15, Z * 0.07, 0, '#C9A35F'); E(g, sx + Z * 1.44, capT + Z * 0.17, Z * 0.08, Z * 0.03, 0, '#E3C78A'); }
  return { lx: mx, ly: my - Z * 0.12, smokeX: sx + Z * 0.33, smokeY: sy - Z * 0.3 };
}
// Butcher spot, 2x1: butcher block (stump + cleaver + stain) on the left tile, hide rack on the right tile.
export function drawButcherBlock(g, sx, sy, Z, { used = true } = {}) {
  const P = FOOD_PAL, cx = sx + Z * 0.5, top = sy + Z * 0.42, rx = Z * 0.3, ry = Z * 0.15, h = Z * 0.26;
  g.fillStyle = 'rgba(20,14,8,0.38)'; g.beginPath(); g.ellipse(cx + Z * 0.06, top + h + Z * 0.04, rx * 1.15, ry * 0.9, 0, 0, 7); g.fill();
  const gs = g.createLinearGradient(cx - rx, 0, cx + rx, 0); gs.addColorStop(0, '#6E5038'); gs.addColorStop(1, '#3A2716'); g.fillStyle = gs; g.fillRect(cx - rx, top, rx * 2, h); E(g, cx, top + h, rx, ry, 0, '#3A2716');
  g.strokeStyle = 'rgba(25,16,10,0.5)'; g.lineWidth = Math.max(1, Z * 0.015); g.beginPath(); for (let i = 0; i < 5; i++) { const x = cx - rx * 0.8 + i * rx * 0.4; g.moveTo(x, top + ry * 0.6); g.lineTo(x + Z * 0.01, top + h + ry * 0.5); } g.stroke();
  E(g, cx, top, rx, ry, 0, '#C99D63'); g.strokeStyle = 'rgba(120,80,40,0.55)'; for (const k of [0.75, 0.5, 0.25]) { g.beginPath(); g.ellipse(cx, top, rx * k, ry * k, 0, 0, 7); g.stroke(); }
  if (used) { E(g, cx + Z * 0.06, top + Z * 0.02, rx * 0.5, ry * 0.42, 0.2, P.stain); E(g, cx + Z * 0.2, top + h + ry * 0.7, Z * 0.1, Z * 0.035, 0, 'rgba(92,30,24,0.35)'); }
  // cleaver stuck in the block, blade up-left so it catches the key light
  g.save(); g.translate(cx - Z * 0.06, top - Z * 0.02); g.rotate(-0.5);
  g.fillStyle = P.blade[1]; g.fillRect(-Z * 0.13, -Z * 0.16, Z * 0.2, Z * 0.16); g.fillStyle = P.blade[2]; g.fillRect(-Z * 0.13, -Z * 0.16, Z * 0.2, Math.max(1, Z * 0.03)); g.fillStyle = P.blade[0]; g.fillRect(-Z * 0.13, -Z * 0.02, Z * 0.2, Math.max(1, Z * 0.02));
  g.fillStyle = '#553820'; g.fillRect(Z * 0.07, -Z * 0.12, Z * 0.18, Z * 0.06); g.restore();
}
export function drawHideRack(g, sx, sy, Z, { hide = '#B88A58', hideDark = '#8A5C34' } = {}) {
  const P = FOOD_PAL, x0 = sx + Z * 0.16, x1 = sx + Z * 0.84, yT = sy - Z * 0.14, yB = sy + Z * 0.86;
  g.fillStyle = 'rgba(20,14,8,0.3)'; g.beginPath(); g.ellipse(sx + Z * 0.55, yB + Z * 0.02, Z * 0.4, Z * 0.09, 0, 0, 7); g.fill();
  const w = Math.max(1.5, Z * 0.05);
  if (hide) { g.fillStyle = hideDark; g.beginPath(); g.moveTo(x0 + Z * 0.06, yT + Z * 0.1); g.lineTo(x1 - Z * 0.06, yT + Z * 0.1); g.lineTo(x1 - Z * 0.1, yT + Z * 0.38); g.lineTo(x1 - Z * 0.06, yB - Z * 0.22); g.lineTo(sx + Z * 0.5, yB - Z * 0.14); g.lineTo(x0 + Z * 0.06, yB - Z * 0.22); g.lineTo(x0 + Z * 0.1, yT + Z * 0.38); g.closePath(); g.fill();
    g.fillStyle = hide; g.beginPath(); g.moveTo(x0 + Z * 0.1, yT + Z * 0.13); g.lineTo(x1 - Z * 0.1, yT + Z * 0.13); g.lineTo(x1 - Z * 0.13, yT + Z * 0.38); g.lineTo(x1 - Z * 0.1, yB - Z * 0.25); g.lineTo(sx + Z * 0.5, yB - Z * 0.18); g.lineTo(x0 + Z * 0.1, yB - Z * 0.25); g.lineTo(x0 + Z * 0.13, yT + Z * 0.38); g.closePath(); g.fill();
    E(g, sx + Z * 0.48, sy + Z * 0.34, Z * 0.1, Z * 0.18, 0, 'rgba(255,240,210,0.25)');
    g.strokeStyle = 'rgba(60,40,20,0.7)'; g.lineWidth = Math.max(1, Z * 0.012); g.beginPath(); for (const [a, b] of [[[x0, yT + Z * 0.1], [x0 + Z * 0.08, yT + Z * 0.13]], [[x1, yT + Z * 0.1], [x1 - Z * 0.08, yT + Z * 0.13]], [[x0, yB - Z * 0.22], [x0 + Z * 0.1, yB - Z * 0.25]], [[x1, yB - Z * 0.22], [x1 - Z * 0.1, yB - Z * 0.25]]]) { g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); } g.stroke(); }
  L(g, [[x0, yB], [x0, yT]], w, P.pole[1]); L(g, [[x1, yB], [x1, yT]], w, P.pole[0]); L(g, [[x0 - Z * 0.04, yT + Z * 0.08], [x1 + Z * 0.04, yT + Z * 0.08]], w, P.pole[1]); L(g, [[x0, yB - Z * 0.2], [x1, yB - Z * 0.2]], w * 0.8, P.pole[0]);
}
// ---- meal items -----------------------------------------------------------------------------------------------------
// Simple meal: flat wooden bowl, pale mash + greens. Reads as "pale disc in a brown ring".
export function drawMealSimple(g, cx, cy, Z, n = 1) {
  const P = FOOD_PAL, at = [[0, 0], [-0.17, -0.08], [0.17, -0.07], [0, -0.17]];
  for (let i = Math.min(4, n) - 1; i >= 0; i--) { const x = cx + at[i][0] * Z, y = cy + at[i][1] * Z + Z * 0.04;
    E(g, x, y + Z * 0.05, Z * 0.2, Z * 0.1, 0, P.bowl[0]); E(g, x, y, Z * 0.2, Z * 0.11, 0, P.bowl[2]); E(g, x, y + Z * 0.005, Z * 0.16, Z * 0.08, 0, P.mash);
    E(g, x - Z * 0.05, y - Z * 0.015, Z * 0.05, Z * 0.025, 0, P.greens); E(g, x + Z * 0.05, y + Z * 0.02, Z * 0.035, Z * 0.02, 0, P.greens); E(g, x + Z * 0.03, y - Z * 0.03, Z * 0.04, Z * 0.022, 0, '#F4E6BC'); }
}
// Hearty stew (fine meal): small dark clay pot with handles, rich brown broth + chunks. Taller than the bowl.
export function drawStew(g, cx, cy, Z, n = 1) {
  const P = FOOD_PAL, at = [[0, 0.02], [-0.18, -0.08], [0.18, -0.07], [0, -0.16]];
  for (let i = Math.min(4, n) - 1; i >= 0; i--) { const x = cx + at[i][0] * Z, y = cy + at[i][1] * Z;
    E(g, x - Z * 0.17, y + Z * 0.01, Z * 0.04, Z * 0.03, 0, P.clay[0]); E(g, x + Z * 0.17, y + Z * 0.01, Z * 0.04, Z * 0.03, 0, P.clay[0]);
    const gr = g.createLinearGradient(x - Z * 0.15, 0, x + Z * 0.15, 0); gr.addColorStop(0, P.clay[2]); gr.addColorStop(0.5, P.clay[1]); gr.addColorStop(1, P.clay[0]); g.fillStyle = gr; g.beginPath(); g.ellipse(x, y + Z * 0.06, Z * 0.15, Z * 0.12, 0, 0, 7); g.fill();
    E(g, x, y - Z * 0.03, Z * 0.15, Z * 0.06, 0, P.clay[2]); E(g, x, y - Z * 0.028, Z * 0.12, Z * 0.045, 0, P.broth);
    E(g, x - Z * 0.04, y - Z * 0.035, Z * 0.03, Z * 0.016, 0, P.chunk); E(g, x + Z * 0.04, y - Z * 0.02, Z * 0.028, Z * 0.015, 0, P.potato); E(g, x + Z * 0.01, y - Z * 0.045, Z * 0.022, Z * 0.012, 0, P.greens); }
}

// ---- game split of drawCookfire: the campfire itself stays render.js drawFire (locked look); these draw the tripod
// and pot around it. back = the leg behind the flames, front = chain, pot, front legs. Same numbers as drawCookfire.
export function drawCookfireBack(g, sx, sy, Z) { const P = FOOD_PAL, cx = sx + Z * 0.5; L(g, [[cx + Z * 0.05, sy + Z * 0.2], [cx, sy - Z * 0.38]], Math.max(1.5, Z * 0.045), P.pole[0]); }
export function drawCookfireFront(g, sx, sy, Z, food) {
  const P = FOOD_PAL, cx = sx + Z * 0.5, ax = cx, ay = sy - Z * 0.38;
  L(g, [[ax, ay], [ax, sy + Z * 0.02]], Math.max(1, Z * 0.018), '#2A2622');
  const px = cx, py = sy + Z * 0.13;
  E(g, px, py + Z * 0.02, Z * 0.17, Z * 0.15, 0, P.ironPot[0]); E(g, px - Z * 0.04, py - Z * 0.02, Z * 0.09, Z * 0.07, 0, P.ironPot[1]);
  E(g, px, py - Z * 0.1, Z * 0.17, Z * 0.05, 0, P.ironPot[2]); E(g, px, py - Z * 0.095, Z * 0.13, Z * 0.033, 0, food ? P.broth : P.ironPot[0]);
  L(g, [[sx + Z * 0.1, sy + Z * 0.9], [ax, ay]], Math.max(1.5, Z * 0.05), P.pole[1]); L(g, [[sx + Z * 0.9, sy + Z * 0.88], [ax, ay]], Math.max(1.5, Z * 0.05), P.pole[1]);
  E(g, ax, ay, Z * 0.04, Z * 0.03, 0, '#2A2622');
}
// stale food (fresh < 0.25, sim/food.md §4): a dull grey-olive wash and two mould flecks over the stack
export function drawStale(g, cx, cy, Z) {
  g.fillStyle = 'rgba(96,98,72,0.42)'; g.beginPath(); g.ellipse(cx, cy, Z * 0.3, Z * 0.17, 0, 0, 7); g.fill();
  g.fillStyle = 'rgba(200,206,170,0.55)'; g.beginPath(); g.arc(cx - Z * 0.08, cy - Z * 0.03, Math.max(1, Z * 0.025), 0, 7); g.arc(cx + Z * 0.1, cy + Z * 0.02, Math.max(1, Z * 0.02), 0, 7); g.fill();
}
// game: the hearth's mouth flames alone (same numbers as drawHearth's lit branch), drawn over a cached unlit body
export function drawHearthFlames(g, sx, sy, Z, tm, smolder = 1) {
  const P = FOOD_PAL, mx = sx + Z * 0.5, my = sy + Z * 0.96 - Z * 0.04, f = 0.85 + 0.15 * Math.sin(tm * 9);
  g.fillStyle = 'rgba(255,120,40,0.85)'; g.beginPath(); g.ellipse(mx, my - Z * 0.04, Z * 0.15, Z * 0.05, 0, 0, 7); g.fill();
  for (const [ox, h, w, c] of [[-0.07, 0.17, 0.06, P.flame[0]], [0.06, 0.15, 0.055, P.flame[0]], [0, 0.22 * f, 0.075, P.flame[1]]]) { g.fillStyle = c; g.beginPath(); g.moveTo(mx + ox * Z - w * Z, my - Z * 0.03); g.quadraticCurveTo(mx + ox * Z, my - h * Z * smolder * 1.3, mx + ox * Z + w * Z, my - Z * 0.03); g.fill(); }
  E(g, mx, my - Z * 0.07, Z * 0.035, Z * 0.05, 0, P.flame[2]);
  return { lx: mx, ly: my - Z * 0.12 };
}
