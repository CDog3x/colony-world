// v0.16 polish painters (World Art, art/v016-polish.md), ported from art/tools/polish-sprites.mjs. Browser module, Canvas 2D only.
// Sizes are in tile units × Z (62 px/tile at play zoom). Everything here is drawn into baked chunks or per visible object; no per-frame textures.
const OL = 'rgba(28,20,14,0.85)';               // same outline colour as pawns (sprites.js outline())
const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.ceil(w); c.height = Math.ceil(h); return c; };

// ---- §5 graves: a flatter mound + four race markers that differ by SILHOUETTE (+, tall Y, O, ▲) ----
export function mound2(g, sx, sy, Z, snow) {
  const cx = sx + Z * 0.5, cy = sy + Z * 0.64, rx = Z * 0.27, ry = Z * 0.15;
  g.fillStyle = 'rgba(20,32,15,0.30)'; g.beginPath(); g.ellipse(cx + Z * 0.03, cy + Z * 0.04, rx * 1.08, ry * 1.05, 0, 0, 7); g.fill();
  const gr = g.createLinearGradient(cx, cy - ry, cx, cy + ry);
  if (snow) { gr.addColorStop(0, '#DCE0DE'); gr.addColorStop(0.6, '#BCC6CE'); gr.addColorStop(1, '#8C98A8'); }
  else { gr.addColorStop(0, '#7E6040'); gr.addColorStop(0.6, '#5E4630'); gr.addColorStop(1, '#45331F'); }
  g.fillStyle = gr; g.beginPath(); g.ellipse(cx, cy, rx, ry, 0, 0, 7); g.fill();
  if (!snow) { g.strokeStyle = 'rgba(122,150,62,0.85)'; g.lineWidth = Math.max(1, Z * 0.025); g.lineCap = 'round'; // grass seam creeping over the edge
    for (let i = 0; i < 7; i++) { const a = 0.35 + i * 0.36, x = cx + Math.cos(a) * rx * 0.95, y = cy + Math.sin(a) * ry * 0.95; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (i % 2 ? 1 : -1) * Z * 0.02, y - Z * 0.06); g.stroke(); } }
}
function outlined(g, Z, draw) { // stroke the shape dark first (outline), then fill it
  g.save(); g.lineJoin = 'round'; g.lineCap = 'round'; draw(true); g.restore(); g.save(); g.lineJoin = 'round'; g.lineCap = 'round'; draw(false); g.restore();
}
export function marker2(g, sx, sy, Z, race, snow) {
  const cx = sx + Z * 0.5, base = sy + Z * 0.56, r = (race || 'human').toLowerCase(), o = Math.max(1.5, Z * 0.035);
  g.fillStyle = 'rgba(20,32,15,0.35)'; g.beginPath(); g.ellipse(cx + Z * 0.06, base + Z * 0.02, Z * 0.16, Z * 0.05, 0, 0, 7); g.fill();
  if (r === 'cairnfolk') { // ▲ squat stacked cairn: 3 stones, 0.34 wide at the base, capstone stood on end
    const st = [[0, -0.05, 0.17, 0.09, '#6E6B62'], [-0.01, -0.17, 0.12, 0.07, '#8E8A7E'], [0.01, -0.27, 0.08, 0.055, '#B4AE9C']];
    outlined(g, Z, (ol) => { for (const [dx, dy, rx, ry, c] of st) { g.beginPath(); g.ellipse(cx + dx * Z, base + dy * Z, rx * Z, ry * Z, 0, 0, 7); if (ol) { g.strokeStyle = OL; g.lineWidth = o * 2; g.stroke(); } else { g.fillStyle = c; g.fill(); } }
      g.beginPath(); g.roundRect(cx - Z * 0.03, base - Z * 0.42, Z * 0.06, Z * 0.13, Z * 0.02); if (ol) { g.strokeStyle = OL; g.lineWidth = o * 2; g.stroke(); } else { g.fillStyle = '#D8CDB4'; g.fill(); } });
    g.fillStyle = 'rgba(255,248,226,0.35)'; for (const [dx, dy, rx, ry] of st) { g.beginPath(); g.ellipse(cx + (dx - rx * 0.3) * Z, base + (dy - ry * 0.35) * Z, rx * Z * 0.45, ry * Z * 0.35, 0, 0, 7); g.fill(); }
  } else if (r === 'heronfolk') { // tall Y: a slim pale pole 0.66 tall, a forked top with two hanging white feathers
    const top = base - Z * 0.66, lean = Z * 0.04;
    outlined(g, Z, (ol) => { g.strokeStyle = ol ? OL : '#CFC6B2'; g.lineWidth = ol ? Z * 0.05 + o * 2 : Z * 0.05; g.beginPath(); g.moveTo(cx, base); g.lineTo(cx + lean, top); g.stroke();
      g.lineWidth = ol ? Z * 0.035 + o * 2 : Z * 0.035; g.beginPath(); g.moveTo(cx + lean, top + Z * 0.06); g.lineTo(cx + lean - Z * 0.13, top - Z * 0.08); g.moveTo(cx + lean, top + Z * 0.06); g.lineTo(cx + lean + Z * 0.12, top - Z * 0.1); g.stroke();
      for (const [fx, sgn] of [[-0.12, -1], [0.11, 1]]) { g.beginPath(); g.ellipse(cx + lean + fx * Z, top + Z * 0.04, Z * 0.035, Z * 0.11, sgn * 0.25, 0, 7); if (ol) { g.strokeStyle = OL; g.lineWidth = o * 2; g.stroke(); } else { g.fillStyle = '#F4F0E6'; g.fill(); } } });
    g.strokeStyle = '#8E887A'; g.lineWidth = 1; for (const fx of [-0.12, 0.11]) { g.beginPath(); g.moveTo(cx + lean + fx * Z, top - Z * 0.05); g.lineTo(cx + lean + fx * Z, top + Z * 0.13); g.stroke(); }
  } else if (r === 'fernkin') { // O: a living wreath on a short stub, leaves around a visible hole
    const wy = base - Z * 0.34, R = Z * 0.15;
    outlined(g, Z, (ol) => { g.strokeStyle = ol ? OL : '#5E4630'; g.lineWidth = ol ? Z * 0.05 + o * 2 : Z * 0.05; g.beginPath(); g.moveTo(cx, base); g.lineTo(cx, wy + R); g.stroke();
      g.strokeStyle = ol ? OL : '#3E6426'; g.lineWidth = ol ? Z * 0.075 + o * 2 : Z * 0.075; g.beginPath(); g.arc(cx, wy, R, 0, 7); g.stroke(); });
    for (let i = 0; i < 12; i++) { const a = i / 12 * 6.283, x = cx + Math.cos(a) * R, y = wy + Math.sin(a) * R, lit = Math.cos(a + 2.4) > 0.2;
      g.fillStyle = lit ? '#8EBE52' : i % 2 ? '#5F8E36' : '#4A7A2C'; g.beginPath(); g.ellipse(x, y, Z * 0.05, Z * 0.025, a + 0.8, 0, 7); g.fill(); }
    g.fillStyle = '#E9D27A'; g.beginPath(); g.arc(cx + R * 0.7, wy - R * 0.7, Math.max(1.2, Z * 0.03), 0, 7); g.fill();
  } else { // + human: a plank cross, 0.52 tall, 0.32 crossbar
    const top = base - Z * 0.52, bar = base - Z * 0.38;
    outlined(g, Z, (ol) => { const rr = (x, y, w, h) => { g.beginPath(); g.roundRect(x, y, w, h, Z * 0.015); if (ol) { g.strokeStyle = OL; g.lineWidth = o * 2; g.stroke(); } else { g.fillStyle = '#8C6236'; g.fill(); } };
      rr(cx - Z * 0.04, top, Z * 0.08, Z * 0.52); rr(cx - Z * 0.16, bar, Z * 0.32, Z * 0.075); });
    g.fillStyle = '#C99D63'; g.fillRect(cx - Z * 0.04, top + 1, Z * 0.025, Z * 0.5); g.fillRect(cx - Z * 0.16 + 1, bar + 1, Z * 0.3, Z * 0.02);
  }
  if (snow) { g.fillStyle = '#E4E8E6'; g.beginPath(); g.ellipse(cx, base - Z * (r === 'heronfolk' ? 0.7 : r === 'fernkin' ? 0.5 : r === 'cairnfolk' ? 0.44 : 0.53), Z * 0.07, Z * 0.03, 0, 0, 7); g.fill(); }
}

// ---- §8 camp start: log seats and a woodpile around the first fire (bake once into the chunk, or draw as 2 cached sprites) ----
export function logSeat(g, cx, cy, Z, ang = 0) {
  g.save(); g.translate(cx, cy); g.rotate(ang);
  g.fillStyle = 'rgba(20,32,15,0.38)'; g.beginPath(); g.ellipse(Z * 0.04, Z * 0.1, Z * 0.42, Z * 0.1, 0, 0, 7); g.fill();
  const L = Z * 0.78, H = Z * 0.2; const gr = g.createLinearGradient(0, -H / 2, 0, H / 2); gr.addColorStop(0, '#9A6E42'); gr.addColorStop(0.45, '#6E4A2A'); gr.addColorStop(1, '#3E2A18');
  g.fillStyle = OL; g.beginPath(); g.roundRect(-L / 2 - 1.5, -H / 2 - 1.5, L + 3, H + 3, H / 2); g.fill();
  g.fillStyle = gr; g.beginPath(); g.roundRect(-L / 2, -H / 2, L, H, H / 2); g.fill();
  g.strokeStyle = 'rgba(40,26,14,0.6)'; g.lineWidth = 1; for (let i = 0; i < 4; i++) { const x = -L * 0.35 + i * L * 0.22; g.beginPath(); g.moveTo(x, -H * 0.3); g.lineTo(x + Z * 0.06, -H * 0.1); g.stroke(); }
  for (const s of [-1, 1]) { g.fillStyle = '#C99D63'; g.beginPath(); g.ellipse(s * L / 2, 0, H * 0.22, H * 0.48, 0, 0, 7); g.fill(); g.strokeStyle = '#7A5530'; g.beginPath(); g.ellipse(s * L / 2, 0, H * 0.1, H * 0.24, 0, 0, 7); g.stroke(); }
  g.restore();
}
export function woodpile(g, cx, cy, Z) {
  g.fillStyle = 'rgba(20,32,15,0.38)'; g.beginPath(); g.ellipse(cx + Z * 0.05, cy + Z * 0.14, Z * 0.44, Z * 0.13, 0, 0, 7); g.fill();
  const rows = [[3, 0.12], [2, -0.02], [1, -0.16]];
  for (const [n, dy] of rows) for (let i = 0; i < n; i++) { const x = cx + (i - (n - 1) / 2) * Z * 0.2, y = cy + dy * Z, r = Z * 0.1;
    g.fillStyle = OL; g.beginPath(); g.arc(x, y, r + 1.5, 0, 7); g.fill(); g.fillStyle = '#C99D63'; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
    g.strokeStyle = '#8A6238'; g.lineWidth = 1; g.beginPath(); g.arc(x, y, r * 0.55, 0, 7); g.stroke(); g.fillStyle = '#6E4A2A'; g.beginPath(); g.arc(x, y, r * 0.15, 0, 7); g.fill(); }
}

// ---- §2 lighting: drifting cloud shadows, a tileable soft texture multiplied into the 0.25-res light map by day ----
export function makeCloudTex(N = 128, seed = 7) {
  const c = mk(N, N), g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, N, N);
  let a = seed; const R = () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 4294967296; };
  for (let i = 0; i < 5; i++) { const x = R() * N, y = R() * N, r = N * (0.16 + R() * 0.14);
    for (const ox of [-N, 0, N]) for (const oy of [-N, 0, N]) { const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r); gr.addColorStop(0, 'rgba(140,150,166,0.75)'); gr.addColorStop(0.6, 'rgba(160,168,182,0.4)'); gr.addColorStop(1, 'rgba(200,204,210,0)'); g.fillStyle = gr; g.fillRect(x + ox - r, y + oy - r, r * 2, r * 2); } }
  return c;
}

// ---- §1 camp start: rolled-out bedroll (replaces the flat beige roundRect in drawBed) ----
// Sizes are in tile units × Z. At play zoom Z = 62: body 38×55 px, pillow 42×13 px, footprint 1×1 tile.
export const BEDROLL = {
  rust:   { dark: '#5A2C1E', mid: '#9A4E30', light: '#C97A4E', lining: '#E8C898', stitch: '#3A1A12', name: 'rust wool' },
  olive:  { dark: '#3A4020', mid: '#6A6A30', light: '#B8B05A', lining: '#E0D0A0', stitch: '#26280E', name: 'olive wool' },
  slate:  { dark: '#2A3440', mid: '#4E5E6C', light: '#8A9AAA', lining: '#E2C8A0', stitch: '#1A2028', name: 'slate wool' },
};
export const BEDROLL_KEYS = Object.keys(BEDROLL);
const hex2rgb = (h) => { h = h.replace('#', ''); if (h.length === 3) h = h[0]+h[0]+h[1]+h[1]+h[2]+h[2]; return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; };
const rgb2hex = (r, g, b) => '#' + [r, g, b].map(v => Math.max(0, Math.min(255, v | 0)).toString(16).padStart(2, '0')).join('');
const mixHex = (a, b, t) => { const A = hex2rgb(a), B = hex2rgb(String(b).startsWith('#') || String(b).startsWith('rgb') ? (String(b)[0] === 'r' ? rgbStr(b) : b) : b); return rgb2hex(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t); };
function rgbStr(s) { const m = String(s).match(/(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/); return m ? rgb2hex(+m[1], +m[2], +m[3]) : '#808080'; }
function shadeHex(h, t) { const [r, g, b] = hex2rgb(h); const f = v => (t > 0 ? v + (255 - v) * t : v * (1 + t)); return rgb2hex(f(r), f(g), f(b)); }
export function bedPalette(keyOrPal, coat) {
  const pal = typeof keyOrPal === 'string' ? (BEDROLL[keyOrPal] || BEDROLL.rust) : (keyOrPal || BEDROLL.rust);
  if (!coat) return pal;
  return { dark: mixHex(pal.dark, shadeHex(coat, -0.4), 0.4), mid: mixHex(pal.mid, coat, 0.35), light: mixHex(pal.light, shadeHex(coat, 0.2), 0.3), lining: pal.lining, stitch: pal.stitch, name: pal.name };
}
// Head end points `dir` ('N'|'E'|'S'|'W'). Local space: +y toward the foot, origin at the tile centre, then rotated.
export function bedroll(g, sx, sy, Z, opts = {}) {
  const dir = opts.dir || 'N', pal = bedPalette(opts.pal || opts.variant || 'rust', opts.coat);
  const occupied = !!opts.occupied, ang = dir === 'E' ? 1.5708 : dir === 'S' ? 3.1416 : dir === 'W' ? -1.5708 : 0;
  const cx = sx + Z * 0.5, cy = sy + Z * 0.5;
  const BW = Z * 0.62, BL = Z * 0.88, PR = Z * 0.68, PH = Z * 0.21; // body w/l, pillow w/l  (38×55 + 42×13 px at Z=62)
  g.save(); g.translate(cx, cy); g.rotate(ang);
  const yH = -BL / 2, yF = BL / 2, r = BW / 2;
  if (opts.stage !== 'top') { // stage 'base' / default: everything but the sleeper; stage 'top': only the sleeper, blanket and z (so the base can be cached)
  // 1. contact shadow
  g.fillStyle = 'rgba(20,32,15,0.38)'; g.beginPath(); g.ellipse(Z * 0.03, Z * 0.04, Z * 0.29, Z * 0.46, 0, 0, 7); g.fill();
  // body is a capsule along y, head at -BL/2, foot at +BL/2. Pillow sits on the head end, slightly overlapping.
  const body = () => { g.beginPath(); g.moveTo(-r, yH + r); g.arcTo(-r, yH, r, yH, r); g.arcTo(r, yH, r, yF, r); g.arcTo(r, yF, -r, yF, r); g.arcTo(-r, yF, -r, yH, r); g.closePath(); };
  // 2. 1px (at Z62) dark outline, then 3-tone wool fill
  g.strokeStyle = OL; g.lineWidth = Math.max(1, Z * 0.016) * 2; g.lineJoin = 'round'; body(); g.stroke();
  const gr = g.createLinearGradient(-r, 0, r, 0);
  gr.addColorStop(0, pal.dark); gr.addColorStop(0.22, pal.mid); gr.addColorStop(0.45, pal.light); gr.addColorStop(0.7, pal.mid); gr.addColorStop(1, shadeHex(pal.dark, -0.1));
  g.fillStyle = gr; body(); g.fill();
  // 3. centre seam + running stitch
  g.strokeStyle = pal.stitch; g.globalAlpha = 0.7; g.lineWidth = Math.max(1, Z * 0.016); g.setLineDash([Math.max(2, Z * 0.04), Math.max(2, Z * 0.035)]);
  g.beginPath(); g.moveTo(0, yH + r * 0.7); g.lineTo(0, yF - r * 0.55); g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
  // a couple of tie ticks across the seam
  g.strokeStyle = pal.stitch; g.globalAlpha = 0.55; g.lineWidth = Math.max(1, Z * 0.014);
  for (const ty of [-0.12, 0.18, 0.36]) { g.beginPath(); g.moveTo(-Z * 0.07, ty * Z); g.lineTo(Z * 0.07, ty * Z); g.stroke(); } g.globalAlpha = 1;
  // 4. folded-back top corner (empty only): lining triangle at the foot-right
  if (!occupied) {
    g.fillStyle = 'rgba(20,14,8,0.22)'; g.beginPath(); g.moveTo(r * 0.15, yF - r * 1.15); g.lineTo(r * 0.98, yF - r * 0.15); g.lineTo(r * 0.2, yF - r * 0.05); g.closePath(); g.fill();
    const lg = g.createLinearGradient(r * 0.2, yF - r, r, yF);
    lg.addColorStop(0, pal.lining); lg.addColorStop(1, shadeHex(pal.lining, -0.18));
    g.fillStyle = lg; g.beginPath(); g.moveTo(r * 0.18, yF - r * 1.05); g.quadraticCurveTo(r * 1.05, yF - r * 0.55, r * 0.85, yF - r * 0.08); g.quadraticCurveTo(r * 0.45, yF - r * 0.05, r * 0.12, yF - r * 0.35); g.closePath(); g.fill();
    g.strokeStyle = OL; g.lineWidth = Math.max(1, Z * 0.016); g.stroke();
    g.strokeStyle = 'rgba(255,248,226,0.35)'; g.lineWidth = Math.max(1, Z * 0.014); g.beginPath(); g.moveTo(r * 0.22, yF - r * 0.95); g.quadraticCurveTo(r * 0.7, yF - r * 0.5, r * 0.75, yF - r * 0.2); g.stroke();
  }
  // 4b. v0.17 #8: fur-lined pelt trim across the upper fold of the bedroll
  if (opts.fur) {
    const fy = yH + PH * 0.72, fh = Z * 0.14;
    g.fillStyle = '#C8A878'; g.beginPath(); g.roundRect(-BW * 0.51, fy, BW * 1.02, fh, fh * 0.45); g.fill();
    g.strokeStyle = OL; g.lineWidth = Math.max(1, Z * 0.015); g.stroke();
    g.fillStyle = '#E8D6B4'; g.beginPath(); g.roundRect(-BW * 0.44, fy + fh * 0.18, BW * 0.88, fh * 0.36, fh * 0.2); g.fill();
  }
  // 5. rolled pillow / head end (a short cylinder, end-cap facing slightly toward the camera)
  const py = yH + PH * 0.15, pw = PR, ph = PH;
  g.fillStyle = 'rgba(20,14,8,0.28)'; g.beginPath(); g.ellipse(Z * 0.02, py + ph * 0.35, pw * 0.5, ph * 0.42, 0, 0, 7); g.fill();
  const pillow = () => { g.beginPath(); g.roundRect(-pw / 2, py - ph / 2, pw, ph, ph / 2); };
  g.strokeStyle = OL; g.lineWidth = Math.max(1, Z * 0.016) * 2; pillow(); g.stroke();
  const pgd = g.createLinearGradient(0, py - ph / 2, 0, py + ph / 2);
  pgd.addColorStop(0, pal.light); pgd.addColorStop(0.4, pal.mid); pgd.addColorStop(1, pal.dark);
  g.fillStyle = pgd; pillow(); g.fill();
  // end cap (right side of the roll) + inner rings so it reads as a roll, not a second pillow rectangle
  const ex = pw / 2 - ph * 0.15, ey = py, erx = ph * 0.38, ery = ph * 0.48;
  g.fillStyle = shadeHex(pal.mid, -0.12); g.beginPath(); g.ellipse(ex, ey, erx, ery, 0, 0, 7); g.fill();
  g.strokeStyle = shadeHex(pal.dark, -0.1); g.lineWidth = Math.max(1, Z * 0.014); g.beginPath(); g.ellipse(ex, ey, erx * 0.62, ery * 0.62, 0, 0, 7); g.stroke();
  g.fillStyle = shadeHex(pal.dark, -0.15); g.beginPath(); g.ellipse(ex, ey, erx * 0.22, ery * 0.22, 0, 0, 7); g.fill();
  g.fillStyle = 'rgba(255,248,226,0.28)'; g.beginPath(); g.ellipse(0, py - ph * 0.22, pw * 0.32, ph * 0.16, 0, 0, 7); g.fill();
  }
  // 6. occupied: race-aware sleeper (death.md §3) with head on the pillow, wool blanket to the shoulders
  if (occupied && opts.stage !== 'base') {
    const S = opts.S || 64, f = opts.sleepFrame, k = Z / S;
    // outlined lyingFrame is 108×88 at S=64; head-top is ~21 px, shoulders ~41 px, x-anchor 54
    const headTop = 21, shY = 41, ax = 54;
    const yHead = yH + PH * 0.50; // rest the crown on the foot edge of the roll
    if (f) { g.save(); g.beginPath(); g.rect(-BW / 2, yHead - Z * 0.14, BW, yF - Z * 0.02 - (yHead - Z * 0.14)); g.clip();
      g.drawImage(f, -ax * k, yHead - headTop * k, f.width * k, f.height * k); g.restore(); }
    const by0 = yHead + (shY - headTop) * k - Z * 0.02, by1 = yF, bh = Math.max(Z * 0.3, by1 - by0), bw = BW;
    const blanket = () => { g.beginPath(); g.roundRect(-bw / 2, by0, bw, bh, Z * 0.08); };
    const bcol = opts.coat ? shadeHex(opts.coat, -0.08) : pal.mid;
    g.fillStyle = 'rgba(20,14,8,0.2)'; g.beginPath(); g.roundRect(-bw / 2 + Z * 0.02, by0 + Z * 0.02, bw, bh, Z * 0.08); g.fill();
    g.strokeStyle = OL; g.lineWidth = Math.max(1, Z * 0.016) * 2; blanket(); g.stroke();
    const bgd = g.createLinearGradient(-bw / 2, 0, bw / 2, 0);
    bgd.addColorStop(0, shadeHex(bcol, -0.22)); bgd.addColorStop(0.4, bcol); bgd.addColorStop(0.7, shadeHex(bcol, 0.12)); bgd.addColorStop(1, shadeHex(bcol, -0.18));
    g.fillStyle = bgd; blanket(); g.fill();
    g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect(-bw / 2 + 1, by0 + 1, bw - 2, Math.max(2, Z * 0.05));
    g.strokeStyle = 'rgba(0,0,0,0.22)'; g.lineWidth = Math.max(1, Z * 0.016);
    g.beginPath(); g.moveTo(-bw / 2 + Z * 0.06, by0 + bh * 0.55); g.quadraticCurveTo(0, by0 + bh * 0.62, bw / 2 - Z * 0.06, by0 + bh * 0.5); g.stroke();
    g.restore();
    if (opts.z !== false) {
      const zz = ((opts.time || 0) * 0.6 + (opts.pid || 0) * 0.3) % 1;
      const along = { N: [0, -1], E: [1, 0], S: [0, 1], W: [-1, 0] }[dir], perp = { N: [1, 0], E: [0, 1], S: [-1, 0], W: [0, -1] }[dir];
      g.fillStyle = `rgba(230,240,255,${1 - zz})`; g.font = `700 ${Math.round(Z * 0.28)}px system-ui`;
      g.fillText('z', cx + along[0] * Z * 0.44 + perp[0] * Z * 0.16 + along[0] * zz * Z * 0.1, cy + along[1] * Z * 0.44 + perp[1] * Z * 0.16 - zz * Z * 0.28);
    }
    return;
  }
  g.restore();
}

// ---- v0.18 #6: Wooden table with stools (2x1) & banded wooden storage chest (1x1) ----
export function drawTable(g, sx, sy, Z) {
  const OL = 'rgba(26,18,10,0.9)', lw = Math.max(1.2, Z * 0.032);
  // Two flanking round wooden stools (tucked just below/beside the 2-tile table)
  const stool = (cx, cy) => {
    const r = Z * 0.21;
    g.fillStyle = 'rgba(14,20,10,0.36)'; g.beginPath(); g.ellipse(cx + Z * 0.03, cy + Z * 0.08, r * 1.05, r * 0.72, 0, 0, 7); g.fill();
    g.fillStyle = '#5e3c1e'; g.fillRect(cx - r * 0.55, cy + r * 0.1, r * 0.26, r * 0.65); g.fillRect(cx + r * 0.29, cy + r * 0.1, r * 0.26, r * 0.65);
    g.fillStyle = '#b48248'; g.beginPath(); g.ellipse(cx, cy, r, r * 0.72, 0, 0, 7); g.fill();
    g.fillStyle = 'rgba(255,232,184,0.28)'; g.beginPath(); g.ellipse(cx - r * 0.18, cy - r * 0.18, r * 0.45, r * 0.26, 0, 0, 7); g.fill();
    g.strokeStyle = OL; g.lineWidth = lw; g.beginPath(); g.ellipse(cx, cy, r, r * 0.72, 0, 0, 7); g.stroke();
  };
  stool(sx + Z * 0.52, sy + Z * 0.84);
  stool(sx + Z * 1.48, sy + Z * 0.84);
  // Table drop shadow
  const tx = sx + Z * 0.14, ty = sy + Z * 0.14, tw = Z * 1.72, th = Z * 0.58;
  g.fillStyle = 'rgba(14,20,10,0.38)'; g.beginPath(); g.roundRect(tx + Z * 0.05, ty + Z * 0.12, tw, th + Z * 0.1, Z * 0.06); g.fill();
  // Table legs
  g.fillStyle = '#5a391c';
  g.fillRect(tx + Z * 0.08, ty + th - Z * 0.04, Z * 0.1, Z * 0.22);
  g.fillRect(tx + tw - Z * 0.18, ty + th - Z * 0.04, Z * 0.1, Z * 0.22);
  // Table edge / apron
  g.fillStyle = '#754c28'; g.beginPath(); g.roundRect(tx, ty + Z * 0.06, tw, th, Z * 0.06); g.fill();
  // Plank tabletop
  const gr = g.createLinearGradient(0, ty, 0, ty + th);
  gr.addColorStop(0, '#c89658'); gr.addColorStop(0.5, '#b48046'); gr.addColorStop(1, '#926232');
  g.fillStyle = gr; g.beginPath(); g.roundRect(tx, ty, tw, th - Z * 0.04, Z * 0.06); g.fill();
  // Horizontal plank seams + woodgrain ticks
  g.strokeStyle = 'rgba(56,34,14,0.5)'; g.lineWidth = Math.max(1, Z * 0.02);
  g.beginPath();
  g.moveTo(tx + Z * 0.04, ty + th * 0.34); g.lineTo(tx + tw - Z * 0.04, ty + th * 0.34);
  g.moveTo(tx + Z * 0.04, ty + th * 0.66); g.lineTo(tx + tw - Z * 0.04, ty + th * 0.66);
  g.stroke();
  // Lit top bevel
  g.fillStyle = 'rgba(255,236,192,0.32)'; g.fillRect(tx + Z * 0.06, ty + Z * 0.02, tw - Z * 0.12, Math.max(1.2, Z * 0.045));
  g.strokeStyle = OL; g.lineWidth = lw; g.beginPath(); g.roundRect(tx, ty, tw, th, Z * 0.06); g.stroke();
}

export function drawChest(g, sx, sy, Z, hasItem) {
  const OL = 'rgba(26,18,10,0.9)', lw = Math.max(1.2, Z * 0.032);
  const cx = sx + Z * 0.14, cy = sy + Z * 0.2, cw = Z * 0.72, ch = Z * 0.62;
  // Soft ground shadow
  g.fillStyle = 'rgba(14,20,10,0.4)'; g.beginPath(); g.roundRect(cx + Z * 0.04, cy + Z * 0.08, cw, ch, Z * 0.07); g.fill();
  // Chest lower body
  g.fillStyle = '#7e522b'; g.beginPath(); g.roundRect(cx, cy + ch * 0.34, cw, ch * 0.66, Z * 0.06); g.fill();
  // Beveled arched lid
  const gr = g.createLinearGradient(0, cy, 0, cy + ch * 0.5);
  gr.addColorStop(0, '#c69254'); gr.addColorStop(0.55, '#a6743c'); gr.addColorStop(1, '#84562a');
  g.fillStyle = gr; g.beginPath(); g.roundRect(cx, cy, cw, ch * 0.46, Z * 0.07); g.fill();
  // Lid seam
  g.strokeStyle = '#382210'; g.lineWidth = Math.max(1.2, Z * 0.03);
  g.beginPath(); g.moveTo(cx, cy + ch * 0.44); g.lineTo(cx + cw, cy + ch * 0.44); g.stroke();
  // Iron vertical straps
  g.fillStyle = '#3c3e42';
  const sw = Math.max(2, cw * 0.11);
  g.fillRect(cx + cw * 0.14, cy + 1, sw, ch - 2);
  g.fillRect(cx + cw * 0.86 - sw, cy + 1, sw, ch - 2);
  // Brass clasp & lockplate (subtle warm glint if holding items)
  g.fillStyle = hasItem ? '#f6d67a' : '#d6b05c';
  g.fillRect(cx + cw * 0.5 - cw * 0.09, cy + ch * 0.34, cw * 0.18, ch * 0.22);
  g.strokeStyle = OL; g.lineWidth = Math.max(1, lw * 0.7);
  g.strokeRect(cx + cw * 0.5 - cw * 0.09, cy + ch * 0.34, cw * 0.18, ch * 0.22);
  // Lit rim highlight + crisp outline
  g.fillStyle = 'rgba(255,234,188,0.34)'; g.fillRect(cx + Z * 0.05, cy + Z * 0.02, cw - Z * 0.1, Math.max(1.2, Z * 0.04));
  g.strokeStyle = OL; g.lineWidth = lw; g.beginPath(); g.roundRect(cx, cy, cw, ch, Z * 0.07); g.stroke();
}

// ---- v0.19 #3: Buildable wooden lantern post (glows warmly at dusk and night) ----
export function drawLantern(g, sx, sy, Z, lit, tm) {
  const OL = 'rgba(26,18,10,0.9)', lw = Math.max(1.1, Z * 0.03);
  const cx = sx + Z * 0.5, baseY = sy + Z * 0.82;
  // Ground shadow
  g.fillStyle = 'rgba(14,20,10,0.38)'; g.beginPath(); g.ellipse(cx + Z * 0.04, baseY + Z * 0.02, Z * 0.22, Z * 0.09, 0, 0, 7); g.fill();
  // Stone collar at base
  g.fillStyle = '#7e7d76'; g.beginPath(); g.ellipse(cx, baseY, Z * 0.14, Z * 0.07, 0, 0, 7); g.fill();
  // Timber post
  const pw = Math.max(2.5, Z * 0.11), ph = Z * 0.68;
  g.fillStyle = '#6c4826'; g.fillRect(cx - pw * 0.5, baseY - ph, pw, ph);
  g.fillStyle = '#9a6e3e'; g.fillRect(cx - pw * 0.5, baseY - ph, pw * 0.42, ph);
  g.strokeStyle = OL; g.lineWidth = lw; g.strokeRect(cx - pw * 0.5, baseY - ph, pw, ph);
  // Iron bracket arm extending right
  const topY = baseY - ph + Z * 0.05;
  g.strokeStyle = '#36383c'; g.lineWidth = Math.max(1.6, Z * 0.045); g.lineCap = 'round';
  g.beginPath(); g.moveTo(cx, topY); g.lineTo(cx + Z * 0.22, topY); g.lineTo(cx + Z * 0.22, topY + Z * 0.08); g.stroke();
  // Hanging lantern housing
  const lx = cx + Z * 0.22, ly = topY + Z * 0.18, lw2 = Z * 0.22, lh2 = Z * 0.24;
  if (lit) {
    const fl = 0.88 + 0.12 * Math.sin(tm * 9 + sx);
    g.fillStyle = `rgba(255,196,92,${0.32 * fl})`; g.beginPath(); g.arc(lx, ly, Z * 0.28 * fl, 0, 7); g.fill();
  }
  g.fillStyle = lit ? '#ffe694' : '#96a8b0';
  g.beginPath(); g.roundRect(lx - lw2 * 0.5, ly - lh2 * 0.5, lw2, lh2, Z * 0.04); g.fill();
  if (lit) {
    g.fillStyle = '#fff9d6'; g.beginPath(); g.arc(lx, ly, lw2 * 0.28, 0, 7); g.fill();
  }
  // Brass cap & base + outline
  g.fillStyle = '#483828';
  g.fillRect(lx - lw2 * 0.62, ly - lh2 * 0.5 - Z * 0.04, lw2 * 1.24, Z * 0.05);
  g.fillRect(lx - lw2 * 0.56, ly + lh2 * 0.5 - Z * 0.01, lw2 * 1.12, Z * 0.04);
  g.strokeStyle = OL; g.lineWidth = Math.max(1, lw * 0.85);
  g.beginPath(); g.roundRect(lx - lw2 * 0.5, ly - lh2 * 0.5, lw2, lh2, Z * 0.04); g.stroke();
}
