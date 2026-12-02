// v0.10 animal painter, ported from World Art's art/tools/animal-sprites.mjs (art/animals.md §5) unchanged except this
// header and the removed window hook. Baked once per species/variant at renderer start, drawn with k = Z / 64 like pawns.
export const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.ceil(w); c.height = Math.ceil(h); return c; };
export const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
export function shade(h, t) { const [r, g, b] = hex(h); const f = (v) => Math.max(0, Math.min(255, t > 0 ? v + (255 - v) * t : v * (1 + t))) | 0; return `rgb(${f(r)},${f(g)},${f(b)})`; }
export function outline(c, k = 1) { // identical to src/sprites.js outline()
  const o = mk(c.width + 4, c.height + 4), g = o.getContext('2d');
  const sil = mk(c.width, c.height), sg = sil.getContext('2d'); sg.drawImage(c, 0, 0); sg.globalCompositeOperation = 'source-in'; sg.fillStyle = 'rgba(28,20,14,0.85)'; sg.fillRect(0, 0, c.width, c.height);
  const d = Math.max(1, 1.4 * k); for (const [dx, dy] of [[-d, 0], [d, 0], [0, -d], [0, d], [-d, -d], [d, d], [-d, d], [d, -d]]) g.drawImage(sil, 2 + dx, 2 + dy);
  g.drawImage(c, 2, 2); return o;
}
const mirror = (f) => { const c = mk(f.width, f.height), g = c.getContext('2d'); g.translate(f.width, 0); g.scale(-1, 1); g.drawImage(f, 0, 0); return c; };
const E = (g, x, y, rx, ry, rot, col) => { g.fillStyle = col; g.beginPath(); g.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), rot || 0, 0, 7); g.fill(); };
const poly = (g, pts, col) => { g.fillStyle = col; g.beginPath(); g.moveTo(pts[0][0], pts[0][1]); for (const p of pts.slice(1)) g.lineTo(p[0], p[1]); g.closePath(); g.fill(); };
const line = (g, pts, w, col) => { g.strokeStyle = col; g.lineWidth = w; g.lineCap = 'round'; g.lineJoin = 'round'; g.beginPath(); g.moveTo(pts[0][0], pts[0][1]); for (const p of pts.slice(1)) g.lineTo(p[0], p[1]); g.stroke(); };
const vgrad = (g, y0, y1, a, b) => { const gr = g.createLinearGradient(0, y0, 0, y1); gr.addColorStop(0, a); gr.addColorStop(1, b); return gr; };
const dull = (c, a) => { const g = c.getContext('2d'); g.globalCompositeOperation = 'source-atop'; g.fillStyle = `rgba(58,50,42,${a})`; g.fillRect(0, 0, c.width, c.height); g.globalCompositeOperation = 'source-over'; return c; };

// ---- palettes (day / authored) -----------------------------------------------------------------------------------
export const PAL = {
  deer: { back: '#6E4628', coat: '#9A6A3E', light: '#B8875A', belly: '#E3D5B8', rump: '#F2EBDA', rumpEdge: '#3A2618', leg: '#6A4A30', hoof: '#241A12', muzzle: '#4E3420', nose: '#1E1712', ear: '#A87446', earIn: '#E2C7A6', antler: '#D2BE94', eye: '#1E1712' },
  wolf: { back: '#33322F', coat: '#6A6862', light: '#8C8A82', flank: '#9C978C', pale: '#D2CAB6', leg: '#57544E', dark: '#201E1A', nose: '#14110E', eye: '#D8A23A', earIn: '#8E7E6C', shine: '#FAF0B4' },
  fox: { coat: '#C46E35', light: '#D98446', tail: '#B5622E', white: '#F2E6D2', dark: '#3A2416' }, // = v0.8 drawFox colours
};
export const SPEC = { // frame w,h BEFORE the 2 px outline pad; foot anchor (before pad)
  deer: { w: 112, h: 96, ax: 56, ay: 84 }, wolf: { w: 96, h: 64, ax: 48, ay: 56 }, fox: { w: 72, h: 44, ax: 38, ay: 36 },
};

// =================================================== DEER ===========================================================
function deer(g, dir, step, o, eyes) {
  const P = PAL.deer, sw = step === 1 ? 4 : step === 2 ? -4 : 0, F = 84;
  if (dir === 'E') {
    const farL = shade(P.leg, -0.28);
    line(g, [[40, 58], [36, 72], [38 + sw, F - 1]], 3.4, farL); line(g, [[68, 58], [69, 72], [68 - sw, F - 1]], 3.2, farL); // far legs
    E(g, 38 + sw, F - 1, 2.2, 1.3, 0, P.hoof); E(g, 68 - sw, F - 1, 2.2, 1.3, 0, P.hoof);
    E(g, 40, 50, 11, 11, 0, P.coat); // haunch
    g.fillStyle = vgrad(g, 40, 62, P.back, P.coat); g.beginPath(); g.ellipse(55, 51, 23, 11, 0, 0, 7); g.fill(); // barrel
    E(g, 57, 58, 16, 4.6, 0, P.belly);
    E(g, 52, 44.5, 14, 2.6, 0, 'rgba(255,236,200,0.16)');
    line(g, [[45, 60], [41, 72], [43 - sw, F - 1]], 3.8, P.leg); line(g, [[73, 58], [74, 72], [74 + sw, F - 1]], 3.6, P.leg); // near legs
    E(g, 43 - sw, F - 1, 2.4, 1.4, 0, P.hoof); E(g, 74 + sw, F - 1, 2.4, 1.4, 0, P.hoof);
    E(g, 32.5, 49, 4.5, 7.5, 0, P.rump); line(g, [[29, 43], [29, 55]], 1.2, P.rumpEdge); // pale rump flash (night cue)
    E(g, 31, 42, 2.2, 4.4, -0.3, P.back); // tail
    poly(g, [[63, 46], [74, 40], [79, 27], [87, 29], [82, 45], [71, 55]], P.coat); // neck
    line(g, [[80, 33], [76, 47]], 3, P.light);
    E(g, 84, 25, 6.8, 5.2, 0.1, P.coat); E(g, 82, 22.5, 4, 2, 0, P.light);
    E(g, 91, 28, 4.6, 3, 0.25, P.muzzle); E(g, 95, 28.6, 1.6, 1.3, 0, P.nose);
    E(g, 81, 17, 2.4, 5.6, -0.25, shade(P.ear, -0.2)); E(g, 78, 18, 2.8, 6.2, -0.75, P.ear); E(g, 78.3, 18.3, 1.3, 4, -0.75, P.earIn); // big ears
    if (o.closed) line(g, [[84, 23.5], [87, 23.5]], 1, P.eye); else E(g, 85.5, 23, 1.3, 1.3, 0, P.eye);
    if (o.stag) { line(g, [[80, 16], [77, 7], [71, 2]], 2.2, P.antler); line(g, [[78, 10], [83, 4]], 1.8, P.antler); line(g, [[76.5, 6], [74, 1]], 1.6, P.antler); line(g, [[84, 16], [87, 7], [92, 3]], 1.8, shade(P.antler, -0.2)); line(g, [[86.5, 9], [85, 3]], 1.4, shade(P.antler, -0.2)); }
    eyes.push([85.5, 23]);
  } else if (dir === 'S') {
    const a = step === 1 ? -3 : step === 2 ? 3 : 0, farL = shade(P.leg, -0.3);
    line(g, [[47, 56], [47, 78 + Math.min(0, -a)]], 3.2, farL); line(g, [[65, 56], [65, 78 + Math.min(0, a)]], 3.2, farL);
    g.fillStyle = vgrad(g, 36, 56, P.back, P.coat); g.beginPath(); g.ellipse(56, 47, 13.5, 10, 0, 0, 7); g.fill();
    E(g, 56, 57, 11.5, 8.5, 0, P.coat); E(g, 56, 60, 6, 5.5, 0, P.belly);
    line(g, [[50.5, 60], [50.5, F - 1 + Math.min(0, a)]], 3.8, P.leg); line(g, [[61.5, 60], [61.5, F - 1 + Math.min(0, -a)]], 3.8, P.leg);
    E(g, 50.5, F - 1 + Math.min(0, a), 2.4, 1.4, 0, P.hoof); E(g, 61.5, F - 1 + Math.min(0, -a), 2.4, 1.4, 0, P.hoof);
    poly(g, [[51, 36], [61, 36], [62, 54], [50, 54]], P.coat); line(g, [[56, 42], [56, 54]], 3, P.light);
    E(g, 45.5, 26, 6.6, 2.8, -0.38, P.ear); E(g, 66.5, 26, 6.6, 2.8, 0.38, P.ear); E(g, 46, 26.3, 4.2, 1.4, -0.38, P.earIn); E(g, 66, 26.3, 4.2, 1.4, 0.38, P.earIn);
    E(g, 56, 31.5, 6.6, 7.6, 0, P.coat); E(g, 56, 27.5, 4.4, 2.6, 0, P.light);
    E(g, 56, 39, 4.3, 3.7, 0, P.muzzle); E(g, 56, 41.3, 2.3, 1.4, 0, P.nose);
    if (o.closed) { line(g, [[50.5, 31], [53, 31]], 1, P.eye); line(g, [[59, 31], [61.5, 31]], 1, P.eye); } else { E(g, 52, 31, 1.3, 1.3, 0, P.eye); E(g, 60, 31, 1.3, 1.3, 0, P.eye); }
    if (o.stag) { line(g, [[52, 24], [46, 12], [40, 7]], 2.2, P.antler); line(g, [[47.5, 15], [49, 6]], 1.8, P.antler); line(g, [[60, 24], [66, 12], [72, 7]], 2.2, P.antler); line(g, [[64.5, 15], [63, 6]], 1.8, P.antler); }
    eyes.push([52, 31], [60, 31]);
  } else { // N
    const a = step === 1 ? -3 : step === 2 ? 3 : 0, farL = shade(P.leg, -0.3);
    line(g, [[51, 50], [51, 78 + Math.min(0, a)]], 3, farL); line(g, [[61, 50], [61, 78 + Math.min(0, -a)]], 3, farL);
    if (o.stag) { line(g, [[52, 24], [46, 12], [40, 7]], 2.2, shade(P.antler, -0.15)); line(g, [[60, 24], [66, 12], [72, 7]], 2.2, shade(P.antler, -0.15)); line(g, [[47.5, 15], [49, 6]], 1.8, shade(P.antler, -0.15)); line(g, [[64.5, 15], [63, 6]], 1.8, shade(P.antler, -0.15)); }
    E(g, 45.5, 26, 6.6, 2.8, -0.38, shade(P.ear, -0.15)); E(g, 66.5, 26, 6.6, 2.8, 0.38, shade(P.ear, -0.15));
    E(g, 56, 29, 6.2, 6.6, 0, P.back); poly(g, [[51, 30], [61, 30], [63, 42], [49, 42]], P.back);
    g.fillStyle = vgrad(g, 34, 48, P.back, P.coat); g.beginPath(); g.ellipse(56, 41, 12, 8, 0, 0, 7); g.fill();
    line(g, [[49, 60], [47, 72], [49, F - 1 + Math.min(0, -a)]], 3.8, P.leg); line(g, [[63, 60], [65, 72], [63, F - 1 + Math.min(0, a)]], 3.8, P.leg);
    E(g, 49, F - 1 + Math.min(0, -a), 2.4, 1.4, 0, P.hoof); E(g, 63, F - 1 + Math.min(0, a), 2.4, 1.4, 0, P.hoof);
    E(g, 56, 53, 13, 11.5, 0, P.coat); E(g, 52, 47, 7, 3, 0, 'rgba(255,236,200,0.15)');
    E(g, 56, 54, 8, 9.5, 0, P.rump); line(g, [[48.5, 47], [48.5, 61]], 1.4, P.rumpEdge); line(g, [[63.5, 47], [63.5, 61]], 1.4, P.rumpEdge);
    E(g, 56, 47, 2.4, 5, 0, P.back);
  }
}
function deerLie(g, o) {
  const P = PAL.deer, F = 84;
  E(g, 40, 76, 11, 8, 0, P.coat); g.fillStyle = vgrad(g, 66, 84, P.back, P.coat); g.beginPath(); g.ellipse(56, 76, 24, 8.5, 0, 0, 7); g.fill();
  E(g, 58, 81, 16, 3, 0, P.belly); E(g, 72, F - 1, 7, 2, 0, P.leg); E(g, 38, F - 1, 7, 2, 0, shade(P.leg, -0.2));
  E(g, 32.5, 75, 4.2, 6, 0, P.rump); E(g, 31, 70, 2, 3.8, -0.3, P.back);
  poly(g, [[64, 74], [74, 68], [79, 55], [87, 57], [82, 71], [70, 80]], P.coat);
  E(g, 84, 53, 6.8, 5.2, 0.1, P.coat); E(g, 91, 56, 4.6, 3, 0.25, P.muzzle); E(g, 95, 56.6, 1.6, 1.3, 0, P.nose);
  E(g, 81, 45, 2.4, 5.6, -0.25, shade(P.ear, -0.2)); E(g, 78, 46, 2.8, 6.2, -0.75, P.ear); E(g, 78.3, 46.3, 1.3, 4, -0.75, P.earIn);
  line(g, [[84, 51.5], [87, 51.5]], 1, P.eye);
  if (o.stag) { line(g, [[80, 44], [77, 35], [71, 30]], 2.2, P.antler); line(g, [[78, 38], [83, 32]], 1.8, P.antler); line(g, [[84, 44], [87, 35], [92, 31]], 1.8, shade(P.antler, -0.2)); }
}
function deerDead(g, o) {
  const P = PAL.deer;
  for (const [x0, y0, x1, y1] of [[40, 74, 22, 80], [46, 76, 30, 85], [64, 76, 80, 85], [69, 74, 86, 79]]) { line(g, [[x0, y0], [x1, y1]], 3.4, P.leg); E(g, x1, y1, 2.2, 1.4, 0, P.hoof); } // stiff, splayed fore/aft: reads as lying, not standing
  E(g, 38, 70, 11, 9, 0, P.coat); g.fillStyle = vgrad(g, 60, 80, P.back, P.coat); g.beginPath(); g.ellipse(54, 70, 24, 10, 0, 0, 7); g.fill();
  E(g, 55, 76, 18, 4.5, 0, P.belly); E(g, 31, 70, 3.6, 5.5, 0, P.rump);
  poly(g, [[72, 64], [84, 66], [88, 76], [74, 76]], P.coat);
  E(g, 90, 74, 6.6, 4.8, 0.2, P.coat); E(g, 96.5, 77, 4.2, 2.8, 0.3, P.muzzle); E(g, 99.5, 78, 1.5, 1.2, 0, P.nose);
  E(g, 84, 68.5, 6, 2.2, 0.35, P.ear); line(g, [[89, 72.5], [92, 73.2]], 1, P.eye);
  if (o.stag) { line(g, [[86, 66], [80, 58], [74, 56]], 2, P.antler); line(g, [[82, 60], [84, 54]], 1.6, P.antler); }
}

// =================================================== WOLF ===========================================================
function wolf(g, dir, step, o, eyes) {
  const P = PAL.wolf, h = o.hostile ? 1 : 0, sw = step === 1 ? 3.5 : step === 2 ? -3.5 : 0, F = 56, drop = h ? 1 : 0.25, hk = h ? 1 : 0.2;
  const hackles = (x0, x1, yAt, n, big = 1) => { for (let i = 0; i < n; i++) { const t = i / (n - 1), x = x0 + (x1 - x0) * t, y = yAt(x), s = (2 + 4.5 * hk) * big * Math.sin(Math.PI * (0.15 + t * 0.7)); poly(g, [[x - 2.2, y + 2], [x - 0.6, y - s], [x + 2.2, y + 2]], P.back); } };
  if (dir === 'E') {
    const farL = shade(P.leg, -0.3);
    line(g, [[34, 40], [30, 48], [33 + sw, F - 1]], 3.8, farL); line(g, [[60, 42], [61, 50], [61 - sw, F - 1]], 3.8, farL);
    if (h) { E(g, 21, 41, 11, 3.6, 0.95, P.coat); E(g, 15, 48.5, 3.2, 2.6, 0.9, P.dark); } else { E(g, 19, 36, 11, 3.6, 0.45, P.coat); E(g, 10, 40.5, 3.2, 2.6, 0.45, P.dark); }
    g.fillStyle = vgrad(g, 26, 44, P.back, P.coat); g.beginPath(); g.ellipse(44, 35, 19, 8.5, 0, 0, 7); g.fill();
    E(g, 59, 36.5, 9.5, 9.5, 0, P.coat); E(g, 46, 40.5, 12, 3.2, 0, P.flank); E(g, 63, 42, 5, 5, 0, P.pale);
    E(g, 42, 29.5, 15, 3.6, 0, P.back); hackles(46, 63, x => 28.5 - (x - 46) * 0.06, 6);
    line(g, [[37, 42], [34, 49], [36 - sw, F - 1]], 4.2, P.leg); line(g, [[64, 44], [65, 50], [65 + sw, F - 1]], 4.2, P.leg);
    E(g, 36 - sw, F - 1, 2.6, 1.4, 0, P.dark); E(g, 65 + sw, F - 1, 2.6, 1.4, 0, P.dark);
    const hx = 74, hy = 32 + 8 * drop;
    poly(g, [[61, 28], [hx - 3, hy - 5], [hx - 2, hy + 4], [64, 44]], P.coat);
    E(g, hx, hy, 7, 5.6, 0, P.coat); E(g, hx + 7, hy + 1.6, 6.2, 2.6, 0.08, P.coat); E(g, hx + 6.5, hy + 3.6, 5.2, 1.7, 0.08, P.pale); E(g, hx + 0.5, hy + 2.4, 4, 2.8, 0, P.pale);
    E(g, hx + 12.8, hy + 1.6, 1.8, 1.4, 0, P.nose);
    poly(g, [[hx - 4.5, hy - 3.5], [hx - 2.5, hy - 11.5], [hx + 0.5, hy - 4]], shade(P.back, 0.1)); poly(g, [[hx - 0.5, hy - 4], [hx + 2.5, hy - 11], [hx + 4.5, hy - 3.5]], P.coat); poly(g, [[hx + 0.6, hy - 4.5], [hx + 2.5, hy - 9], [hx + 3.6, hy - 4]], P.earIn);
    if (o.closed) line(g, [[hx + 2, hy - 0.8], [hx + 4.6, hy - 0.8]], 1, P.dark);
    else { E(g, hx + 3.3, hy - 0.9, 1.4, 1.05, 0, P.eye); E(g, hx + 3.6, hy - 0.9, 0.55, 0.7, 0, P.dark); if (h) line(g, [[hx + 0.8, hy - 3.2], [hx + 5.4, hy - 1.7]], 1.2, P.dark); }
    eyes.push([hx + 3.3, hy - 0.9]);
  } else if (dir === 'S') {
    const a = step === 1 ? -2.5 : step === 2 ? 2.5 : 0, hy = 33 + 6 * drop;
    line(g, [[38, 40], [38, 52 + Math.min(0, -a)]], 3.6, shade(P.leg, -0.3)); line(g, [[58, 40], [58, 52 + Math.min(0, a)]], 3.6, shade(P.leg, -0.3));
    g.fillStyle = vgrad(g, 22, 42, P.back, P.coat); g.beginPath(); g.ellipse(48, 32, 14.5 + 2 * h, 9.5, 0, 0, 7); g.fill();
    hackles(36 - h, 60 + h, x => 24.5 + Math.pow((x - 48) / 11, 2) * 3, 7, 1 + 0.35 * h);
    E(g, 48, 43, 9, 8, 0, P.coat); E(g, 48, 46, 5.5, 5.5, 0, P.pale);
    const lx = 5.5 + 1.5 * h; line(g, [[48 - lx + 0.5, 46], [48 - lx, F - 1 + Math.min(0, a)]], 4.4, P.leg); line(g, [[48 + lx - 0.5, 46], [48 + lx, F - 1 + Math.min(0, -a)]], 4.4, P.leg); // braced stance when hostile
    E(g, 48 - lx, F - 1 + Math.min(0, a), 2.8, 1.4, 0, P.dark); E(g, 48 + lx, F - 1 + Math.min(0, -a), 2.8, 1.4, 0, P.dark);
    poly(g, [[40.5, hy - 4], [38.5, hy - 13.5], [45.5, hy - 6]], P.coat); poly(g, [[55.5, hy - 4], [57.5, hy - 13.5], [50.5, hy - 6]], P.coat);
    poly(g, [[41.2, hy - 5], [39.8, hy - 11], [44, hy - 6.4]], P.earIn); poly(g, [[54.8, hy - 5], [56.2, hy - 11], [52, hy - 6.4]], P.earIn);
    E(g, 48, hy, 8, 7, 0, P.coat); E(g, 48, hy - 4, 4.5, 2.4, 0, P.light); E(g, 48, hy + 3, 5.8, 4.6, 0, P.pale); E(g, 48, hy + 5, 3.4, 3, 0, P.pale); E(g, 48, hy + 6.6, 2, 1.5, 0, P.nose);
    if (o.closed) { line(g, [[43.5, hy - 0.6], [46, hy - 0.6]], 1, P.dark); line(g, [[50, hy - 0.6], [52.5, hy - 0.6]], 1, P.dark); }
    else { E(g, 44.7, hy - 0.8, 1.4, 1.05, 0, P.eye); E(g, 51.3, hy - 0.8, 1.4, 1.05, 0, P.eye); if (h) { line(g, [[42.6, hy - 3.6], [46.4, hy - 2.2]], 1.2, P.dark); line(g, [[53.4, hy - 3.6], [49.6, hy - 2.2]], 1.2, P.dark); } }
    eyes.push([44.7, hy - 0.8], [51.3, hy - 0.8]);
  } else { // N
    const a = step === 1 ? -2.5 : step === 2 ? 2.5 : 0;
    line(g, [[42, 36], [42, 52 + Math.min(0, a)]], 3.6, shade(P.leg, -0.3)); line(g, [[54, 36], [54, 52 + Math.min(0, -a)]], 3.6, shade(P.leg, -0.3));
    if (h) { poly(g, [[41, 24], [40, 16.5], [45, 22]], P.coat); poly(g, [[55, 24], [56, 16.5], [51, 22]], P.coat); }
    else { E(g, 48, 22, 6.5, 5, 0, P.coat); poly(g, [[42, 20], [41, 11.5], [46, 17]], P.coat); poly(g, [[54, 20], [55, 11.5], [50, 17]], P.coat); }
    g.fillStyle = vgrad(g, 20, 38, P.back, P.coat); g.beginPath(); g.ellipse(48, 30, 13, 8, 0, 0, 7); g.fill();
    hackles(38 - h, 58 + h, x => 23.5 + Math.pow((x - 48) / 10, 2) * 3, 7, 1 + 0.35 * h);
    line(g, [[42, 44], [40, 50], [42, F - 1 + Math.min(0, -a)]], 4.4, P.leg); line(g, [[54, 44], [56, 50], [54, F - 1 + Math.min(0, a)]], 4.4, P.leg);
    E(g, 42, F - 1 + Math.min(0, -a), 2.8, 1.4, 0, P.dark); E(g, 54, F - 1 + Math.min(0, a), 2.8, 1.4, 0, P.dark);
    E(g, 48, 39, 11, 8.5, 0, P.coat); E(g, 45, 35.5, 5, 2.4, 0, P.light);
    E(g, 48, h ? 47 : 44, 4, 8, 0, shade(P.coat, -0.08)); E(g, 48, h ? 54 : 51, 3, 2.6, 0, P.dark);
  }
}
function wolfLie(g) {
  const P = PAL.wolf;
  E(g, 40, 53, 15, 3, 0.05, P.coat); E(g, 27, 53.5, 3, 2.4, 0, P.dark);
  g.fillStyle = vgrad(g, 40, 56, P.back, P.coat); g.beginPath(); g.ellipse(46, 48.5, 18, 7.5, 0, 0, 7); g.fill(); E(g, 46, 44, 13, 2.8, 0, P.back);
  E(g, 72, 54.5, 8, 2, 0, P.leg); E(g, 66, 50, 6.5, 5, 0, P.coat); E(g, 73, 52, 5.4, 2.4, 0.06, P.pale); E(g, 78.2, 51.6, 1.6, 1.3, 0, P.nose);
  poly(g, [[62, 46.5], [63.5, 39.5], [66, 46]], P.coat); poly(g, [[65.5, 46], [68, 40], [69.5, 46.5]], P.coat);
  line(g, [[67, 48.6], [69.6, 48.6]], 1, P.dark);
}
function wolfDead(g) {
  const P = PAL.wolf;
  for (const [x0, y0, x1, y1] of [[38, 49, 24, 54], [42, 51, 30, 58], [54, 51, 66, 58], [58, 49, 71, 53]]) { line(g, [[x0, y0], [x1, y1]], 3.8, P.leg); E(g, x1, y1, 2.4, 1.3, 0, P.dark); }
  E(g, 22, 47, 10, 3.2, 0.08, P.coat); E(g, 13, 47.5, 3, 2.4, 0, P.dark);
  g.fillStyle = vgrad(g, 36, 54, P.back, P.coat); g.beginPath(); g.ellipse(46, 45, 20, 8.5, 0, 0, 7); g.fill(); E(g, 46, 39.5, 15, 3, 0, P.back);
  E(g, 46, 50, 15, 3.6, 0, P.flank);
  E(g, 70, 49, 7, 5, 0.15, P.coat); E(g, 77, 51.5, 6, 2.5, 0.2, P.pale); E(g, 82.5, 52.6, 1.6, 1.3, 0, P.nose); E(g, 66, 44.5, 5, 2, 0.4, shade(P.back, 0.1));
  line(g, [[70, 47.6], [72.6, 48.2]], 1, P.dark);
}

// =================================================== FOX ============================================================
// side = the live drawFox() in src/sound.js, same colours and shapes, x2 units (k was Z/32, frames use Z/64)
function fox(g, dir, step, o, eyes) {
  const P = PAL.fox; g.save(); g.translate(38, 26);
  if (dir === 'E') {
    const legs = (step === 1 ? 2.2 : step === 2 ? -2.2 : 0) * 2;
    line(g, [[-8, 2], [-8 + legs, 10]], 3.2, P.dark); line(g, [[8, 2], [8 - legs, 10]], 3.2, P.dark);
    E(g, -20, -2, 12, 5.2, -0.35, P.tail); E(g, -30, 1.6, 4, 3.2, 0, P.white);
    E(g, 0, -2, 13, 6.8, 0, P.coat); E(g, -2, -4.8, 10, 3.2, 0, P.light);
    E(g, 13, -7, 6.4, 5.2, 0, P.coat); poly(g, [[18, -8], [24, -5.6], [17.2, -4]], P.coat);
    poly(g, [[10, -11.2], [11.2, -16.4], [14, -11.6]], P.dark); poly(g, [[14.4, -11.2], [16.4, -16], [18, -10.4]], P.dark);
    E(g, 16, -4.4, 4, 1.8, 0, P.white);
    if (o.closed) line(g, [[14.2, -7.6], [16.4, -7.6]], 1, P.dark); else E(g, 15.4, -7.8, 0.9, 0.9, 0, P.dark); // eye (added: 1 unit dot)
    eyes.push([38 + 15.4, 26 - 7.8]);
  } else if (dir === 'S') {
    const a = step === 1 ? -2 : step === 2 ? 2 : 0;
    E(g, 10, 4, 8, 3, -0.3, P.tail); E(g, 17, 1.6, 2.8, 2.2, 0, P.white);
    line(g, [[-3.5, 2], [-3.5, 10 + Math.min(0, a)]], 3.2, P.dark); line(g, [[3.5, 2], [3.5, 10 + Math.min(0, -a)]], 3.2, P.dark);
    E(g, 0, -1, 7, 6, 0, P.coat); E(g, 0, 1, 4.4, 4.6, 0, P.white);
    poly(g, [[-6.4, -11], [-5.4, -18.5], [-1.8, -12.6]], P.dark); poly(g, [[6.4, -11], [5.4, -18.5], [1.8, -12.6]], P.dark);
    E(g, 0, -9, 6.2, 5, 0, P.coat); E(g, -3.2, -6.8, 3, 2.4, 0, P.white); E(g, 3.2, -6.8, 3, 2.4, 0, P.white); E(g, 0, -5.2, 2.4, 2, 0, P.white); E(g, 0, -4.4, 1, 0.8, 0, P.dark);
    if (o.closed) { line(g, [[-3.2, -10], [-1.4, -10]], 1, P.dark); line(g, [[1.4, -10], [3.2, -10]], 1, P.dark); } else { E(g, -2.4, -10, 0.9, 0.9, 0, P.dark); E(g, 2.4, -10, 0.9, 0.9, 0, P.dark); }
    eyes.push([38 - 2.4, 26 - 10], [38 + 2.4, 26 - 10]);
  } else {
    const a = step === 1 ? -2 : step === 2 ? 2 : 0;
    poly(g, [[-5.4, -11], [-4.6, -17.5], [-1.6, -12.6]], P.dark); poly(g, [[5.4, -11], [4.6, -17.5], [1.6, -12.6]], P.dark);
    E(g, 0, -9.5, 5.6, 4.6, 0, P.coat);
    line(g, [[-3.5, 2], [-3.5, 10 + Math.min(0, a)]], 3.2, P.dark); line(g, [[3.5, 2], [3.5, 10 + Math.min(0, -a)]], 3.2, P.dark);
    E(g, 0, -2, 7, 6.6, 0, P.coat); E(g, 0, -4.4, 5, 3, 0, P.light);
    E(g, 0, 5, 3.6, 7, 0, P.tail); E(g, 0, 11, 2.8, 2.4, 0, P.white);
  }
  g.restore();
}
function foxLie(g) { const P = PAL.fox; g.save(); g.translate(38, 26);
  E(g, 0, 4, 10, 5.4, 0, P.coat); E(g, -1, 1.6, 7, 2.4, 0, P.light); E(g, 2, 7.4, 10, 2.8, 0.04, P.tail); E(g, -7, 7.6, 2.8, 2, 0, P.white);
  E(g, 8, 3, 4.6, 3.6, 0, P.coat); poly(g, [[5.4, 0.6], [6.4, -4], [8.4, 0.4]], P.dark); poly(g, [[8.6, 0.4], [10.4, -3.6], [11.2, 1]], P.dark); E(g, 11, 4.6, 2.4, 1.3, 0, P.white);
  line(g, [[8.4, 2.6], [10.2, 2.6]], 1, P.dark); g.restore(); }
function foxDead(g) { const P = PAL.fox; g.save(); g.translate(38, 26);
  line(g, [[-4, 6], [-11, 9.5]], 2.8, P.dark); line(g, [[4, 6], [11, 10]], 2.8, P.dark);
  E(g, -15, 4.6, 8, 2.8, 0.06, P.tail); E(g, -22, 5, 2.6, 2, 0, P.white);
  E(g, 0, 3.6, 10, 4.4, 0, P.coat); E(g, 0, 6, 7, 1.8, 0, P.white);
  E(g, 11.5, 5.4, 4, 3, 0.15, P.coat); poly(g, [[14, 4.6], [18.6, 6.4], [14, 7.6]], P.coat); E(g, 9, 2.4, 3.2, 1.4, 0.4, P.dark);
  line(g, [[11.6, 4.6], [13.4, 5]], 1, P.dark); g.restore(); }

// =================================================== bake ===========================================================
export function makeAnimal(kind, opts = {}) {
  const sp = SPEC[kind], k = 1; const paint = { deer, wolf, fox }[kind];
  const one = (fn) => { const c = mk(sp.w, sp.h), g = c.getContext('2d'); fn(g); return outline(c, k); };
  const out = { eyes: { S: [], E: [], W: [], N: [] }, ax: sp.ax + 2, ay: sp.ay + 2, w: sp.w + 4, h: sp.h + 4 };
  for (const d of ['S', 'N', 'E']) out[d] = [0, 1, 2].map(st => { const ey = []; const f = one(g => paint(g, d, st, opts, ey)); if (st === 0) out.eyes[d] = ey.map(([x, y]) => [x + 2, y + 2]); return f; });
  out.W = out.E.map(mirror); out.eyes.W = out.eyes.E.map(([x, y]) => [out.w - x, y]);
  const lie = { deer: g => deerLie(g, opts), wolf: wolfLie, fox: foxLie }[kind], dead = { deer: g => deerDead(g, opts), wolf: wolfDead, fox: foxDead }[kind];
  out.lie = one(lie); out.lieW = mirror(out.lie); out.dead = dull(one(dead), 0.16); out.deadW = mirror(out.dead);
  return out;
}

// =================================================== items ==========================================================
// Live painters with the same signature style as Renderer.drawItem: (g, cx, cy, Z, n) where (cx, cy) = tile centre and
// n = 1..4 stack steps (render.js: n = min(4, 1 + floor(count / 15))). The blob shadow is drawn first by drawItem.
export const ITEM_PAL = { meat: { flesh: '#A23E33', dark: '#6E2620', fat: '#EAD6BA', bone: '#EFE6D2', leaf: '#4E6A26' }, hideDeer: ['#8A5C34', '#B88A58', '#E2CFA8'], hideWolf: ['#4E4C48', '#7E7A72', '#C9C1AE'] };
export function drawMeat(g, cx, cy, Z, n) { // raw meat: cuts on a dock-leaf (the leaf keeps red from sinking into dark grass at dusk)
  const P = ITEM_PAL.meat;
  g.fillStyle = P.leaf; g.beginPath(); g.ellipse(cx, cy + Z * 0.04, Z * 0.34, Z * 0.17, -0.12, 0, 7); g.fill();
  g.strokeStyle = 'rgba(162,182,90,0.7)'; g.lineWidth = Math.max(1, Z * 0.02); g.beginPath(); g.moveTo(cx - Z * 0.3, cy + Z * 0.08); g.lineTo(cx + Z * 0.3, cy); g.stroke();
  const at = [[-0.1, 0.0], [0.12, -0.02], [0.0, -0.1], [0.02, 0.07]];
  for (let i = 0; i < Math.min(4, n); i++) { const x = cx + at[i][0] * Z, y = cy + at[i][1] * Z, r = Z * 0.13;
    g.fillStyle = P.fat; g.beginPath(); g.ellipse(x, y, r * 1.12, r * 0.82, -0.3, 0, 7); g.fill();
    g.fillStyle = P.flesh; g.beginPath(); g.ellipse(x + r * 0.06, y + r * 0.06, r * 0.92, r * 0.66, -0.3, 0, 7); g.fill();
    g.fillStyle = P.dark; g.beginPath(); g.ellipse(x + r * 0.3, y + r * 0.22, r * 0.45, r * 0.28, -0.3, 0, 7); g.fill();
    g.fillStyle = 'rgba(255,220,200,0.35)'; g.beginPath(); g.ellipse(x - r * 0.3, y - r * 0.25, r * 0.35, r * 0.16, -0.3, 0, 7); g.fill();
    g.fillStyle = P.bone; g.beginPath(); g.arc(x - r * 0.9, y + r * 0.35, Math.max(1, r * 0.22), 0, 7); g.fill(); }
}
export function drawHide(g, cx, cy, Z, wolfPelt) { // flat stretched hide, 4 leg points + tail, reads as "not food"
  const [d, m, l] = wolfPelt ? ITEM_PAL.hideWolf : ITEM_PAL.hideDeer, s = Z * 0.36;
  const pts = [[-0.55, -0.55], [-0.2, -0.38], [0.2, -0.38], [0.55, -0.55], [0.42, -0.1], [0.5, 0.42], [0.18, 0.36], [0, 0.6], [-0.18, 0.36], [-0.5, 0.42], [-0.42, -0.1]];
  g.fillStyle = d; g.beginPath(); pts.forEach(([x, y], i) => i ? g.lineTo(cx + x * s + Z * 0.02, cy + y * s * 0.7 + Z * 0.03) : g.moveTo(cx + x * s + Z * 0.02, cy + y * s * 0.7 + Z * 0.03)); g.closePath(); g.fill();
  g.fillStyle = m; g.beginPath(); pts.forEach(([x, y], i) => i ? g.lineTo(cx + x * s, cy + y * s * 0.7) : g.moveTo(cx + x * s, cy + y * s * 0.7)); g.closePath(); g.fill();
  g.fillStyle = l; g.beginPath(); g.ellipse(cx, cy + Z * 0.02, s * 0.28, s * 0.36 * 0.7, 0, 0, 7); g.fill();
  if (wolfPelt) { g.fillStyle = '#33322F'; g.beginPath(); g.ellipse(cx, cy - Z * 0.03, s * 0.12, s * 0.5 * 0.7, 0, 0, 7); g.fill(); }
}
// carcass item = the species' dead frame, scaled so the body fits the tile (deer overhangs ~0.25 tile, like a tree crown)
export const CARCASS_SCALE = { deer: 0.82, wolf: 0.95, fox: 1.0 };
export function drawCarcass(g, A, kind, cx, cy, Z, flip) {
  const f = flip ? A.deadW : A.dead, k = Z / 64 * CARCASS_SCALE[kind];
  g.fillStyle = 'rgba(20,14,8,0.35)'; g.beginPath(); g.ellipse(cx + Z * 0.05, cy + Z * 0.22, Z * (kind === 'deer' ? 0.62 : kind === 'wolf' ? 0.48 : 0.34), Z * 0.14, 0, 0, 7); g.fill();
  const ay = { deer: 72, wolf: 48, fox: 32 }[kind]; // vertical body centre of the dead frame (incl. pad)
  g.drawImage(f, cx - A.ax * k, cy + Z * 0.08 - ay * k, f.width * k, f.height * k);
}
