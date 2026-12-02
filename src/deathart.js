// Graves, the Graveyard zone, corpses and the shroud (art/death.md §§4–6).
// Numbers from Colony Systems win: graves[] carry race; half-dug pits persist in save.
import { shade } from './sprites.js';
import { lyingFrame, LIE } from './sprites.js';
import { mound2, marker2 } from './polishart.js';

export const GRAVE_COL = '#7E5FA6';
// v0.16: the zone is quiet by default (the graves carry the read) and full strength only while the Graveyard tool is active or a zone tile is selected
export const GRAVE_FILL = 'rgba(126,95,166,0.08)';
export const GRAVE_LINE = 'rgba(126,95,166,0.45)';
export const GRAVE_FILL_ON = 'rgba(126,95,166,0.16)';
export const GRAVE_LINE_ON = 'rgba(126,95,166,0.9)';
export const GRAVE_UNDER = 'rgba(20,14,24,0.35)';
export const GRAVE_INNER = 'rgba(214,200,236,0.55)';
const DEAD_NAME = 'rgba(168,163,144,0.85)';

export function corpseFrame(look, S) {
  return lyingFrame(look, 'corpse', S);
}

export function shroudFrame(look, S) {
  const base = lyingFrame(look, 'corpse', S);
  const c = document.createElement('canvas'); c.width = base.width; c.height = base.height;
  const g = c.getContext('2d');
  g.drawImage(base, 0, 0);
  // linen wrap over the body, leaving a soft hem; no ctx.filter
  const w = c.width, h = c.height;
  g.fillStyle = '#D9D2C2';
  g.beginPath();
  g.ellipse(w * 0.52, h * 0.52, w * 0.38, h * 0.28, -0.05, 0, 7);
  g.fill();
  g.fillStyle = shade('#D9D2C2', -0.18);
  g.beginPath();
  g.ellipse(w * 0.52, h * 0.58, w * 0.34, h * 0.16, -0.05, 0, 7);
  g.fill();
  g.strokeStyle = shade('#D9D2C2', -0.28);
  g.lineWidth = 1.5;
  g.beginPath(); g.moveTo(w * 0.22, h * 0.5); g.quadraticCurveTo(w * 0.5, h * 0.62, w * 0.8, h * 0.48); g.stroke();
  return c;
}

export function drawCorpse(g, c, sx, sy, Z, S, frame) {
  const k = Z / S, cx = sx + Z * 0.5, cy = sy + Z * 0.5, ay = cy + Z * 0.05;
  g.fillStyle = 'rgba(20,32,15,0.42)'; g.beginPath(); g.ellipse(cx + Z * 0.05, cy + Z * 0.14, Z * 0.52, Z * 0.15, 0, 0, 7); g.fill();
  if (frame) g.drawImage(frame, cx - (LIE.AX * k + 2), ay - (LIE.AY * k + 2), frame.width * k, frame.height * k);
}

export function drawDeadName(g, name, cx, by, Z) {
  const label = (name || '').split(' ')[0];
  g.font = `500 ${Math.max(10, Math.round(Z * 0.24))}px system-ui,sans-serif`;
  g.textAlign = 'center';
  g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillText(label, cx + 1, by + 1);
  g.fillStyle = DEAD_NAME; g.fillText(label, cx, by);
  g.textAlign = 'start';
}

export function drawPit(g, sx, sy, Z, dug, snow) {
  const p = Math.max(0, Math.min(1, dug || 0)); if (p <= 0.02) return;
  const cx = sx + Z * 0.5, cy = sy + Z * 0.62;
  const rx = Z * 0.22 * (0.4 + 0.6 * p), ry = Z * 0.16 * (0.4 + 0.6 * p);
  g.fillStyle = '#4A3522'; g.beginPath(); g.ellipse(cx, cy, rx, ry, 0, 0, 7); g.fill();
  g.fillStyle = '#241C16'; g.beginPath(); g.ellipse(cx, cy + Z * 0.02, rx * 0.72, ry * 0.62, 0, 0, 7); g.fill();
  const hx = cx + Z * 0.32, hy = cy - Z * 0.02, hr = Z * 0.14 * p;
  g.fillStyle = snow ? '#8C98A8' : '#6B5034';
  g.beginPath(); g.ellipse(hx, hy, hr, hr * 0.6, 0.2, 0, 7); g.fill();
}

export function drawMound(g, sx, sy, Z, snow) {
  const cx = sx + Z * 0.5, cy = sy + Z * 0.60, rx = Z * 0.21, ry = Z * 0.30;
  const grd = g.createLinearGradient(cx, cy - ry, cx, cy + ry);
  if (snow) { grd.addColorStop(0, '#DCE0DE'); grd.addColorStop(0.45, '#BCC6CE'); grd.addColorStop(0.7, '#8C98A8'); grd.addColorStop(1, '#6B5034'); }
  else { grd.addColorStop(0, '#8A6A44'); grd.addColorStop(0.55, '#6B5034'); grd.addColorStop(1, '#4A3522'); }
  g.fillStyle = grd; g.beginPath(); g.ellipse(cx, cy, rx, ry, 0, 0, 7); g.fill();
  if (!snow) { g.fillStyle = 'rgba(201,157,99,0.28)'; g.beginPath(); g.ellipse(cx - rx * 0.15, cy - ry * 0.35, rx * 0.45, ry * 0.22, 0, 0, 7); g.fill(); }
  // small sprig
  g.strokeStyle = '#6E8F3A'; g.lineWidth = Math.max(1, Z * 0.03); g.lineCap = 'round';
  g.beginPath(); g.moveTo(cx + rx * 0.35, cy + ry * 0.05); g.lineTo(cx + rx * 0.55, cy - ry * 0.25); g.stroke();
  g.fillStyle = '#B9A0D6'; g.beginPath(); g.arc(cx + rx * 0.55, cy - ry * 0.28, Math.max(1.2, Z * 0.035), 0, 7); g.fill();
}

export function drawMarker(g, sx, sy, Z, race, snow) {
  const cx = sx + Z * 0.5, hy = sy + Z * 0.28; // head (north) end
  const r = (race || 'human').toLowerCase();
  if (r === 'cairnfolk') {
    const stones = [[-0.08, 0.12, 0.08], [0.07, 0.1, 0.07], [0, 0.02, 0.07], [-0.05, -0.06, 0.05], [0.04, -0.07, 0.05]];
    const cols = ['#47453F', '#78756B', '#B4AE9C', '#78756B', '#B4AE9C'];
    stones.forEach((s, i) => { g.fillStyle = cols[i]; g.beginPath(); g.ellipse(cx + s[0] * Z, hy + s[1] * Z, s[2] * Z, s[2] * Z * 0.75, 0, 0, 7); g.fill(); });
    g.fillStyle = '#D8CDB4'; g.fillRect(cx - Z * 0.02, hy - Z * 0.02, Z * 0.03, Z * 0.02); g.fillRect(cx + Z * 0.03, hy + Z * 0.04, Z * 0.025, Z * 0.02);
  } else if (r === 'heronfolk') {
    g.fillStyle = '#6B5034'; g.fillRect(cx - Z * 0.03, hy - Z * 0.22, Z * 0.06, Z * 0.42);
    g.fillStyle = '#B9B9B2'; g.fillRect(cx - Z * 0.035, hy - Z * 0.04, Z * 0.07, Z * 0.04);
    g.strokeStyle = '#EEE9DE'; g.lineWidth = Math.max(1.2, Z * 0.03);
    g.beginPath(); g.moveTo(cx, hy - Z * 0.22); g.quadraticCurveTo(cx + Z * 0.12, hy - Z * 0.38, cx + Z * 0.04, hy - Z * 0.48); g.stroke();
    g.beginPath(); g.moveTo(cx, hy - Z * 0.22); g.quadraticCurveTo(cx - Z * 0.08, hy - Z * 0.36, cx - Z * 0.02, hy - Z * 0.44); g.stroke();
  } else if (r === 'fernkin') {
    g.strokeStyle = '#4A3522'; g.lineWidth = Math.max(1.5, Z * 0.04); g.lineCap = 'round';
    g.beginPath(); g.moveTo(cx, hy + Z * 0.18); g.lineTo(cx, hy - Z * 0.12); g.quadraticCurveTo(cx + Z * 0.12, hy - Z * 0.22, cx + Z * 0.02, hy - Z * 0.22); g.stroke();
    g.strokeStyle = '#6E8F3A'; g.lineWidth = Math.max(1.2, Z * 0.03);
    for (const [dx, dy, a] of [[-0.06, -0.02, -0.6], [0.07, -0.06, 0.5], [0.02, -0.16, 0.2]]) {
      g.beginPath(); g.moveTo(cx, hy + dy * Z); g.quadraticCurveTo(cx + dx * Z, hy + dy * Z - Z * 0.08, cx + dx * Z * 1.4, hy + dy * Z); g.stroke();
    }
  } else {
    g.fillStyle = '#553820'; g.beginPath(); g.roundRect(cx - Z * 0.07, hy - Z * 0.26, Z * 0.14, Z * 0.46, Z * 0.03); g.fill();
    g.fillStyle = '#8C6236'; g.fillRect(cx - Z * 0.05, hy - Z * 0.22, Z * 0.1, Z * 0.38);
    g.strokeStyle = '#C99D63'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(cx - Z * 0.03, hy - Z * 0.08); g.lineTo(cx + Z * 0.03, hy - Z * 0.08); g.moveTo(cx - Z * 0.03, hy); g.lineTo(cx + Z * 0.03, hy); g.stroke();
  }
  if (snow) {
    g.fillStyle = '#DCE0DE';
    g.beginPath(); g.ellipse(cx, hy - Z * 0.24, Z * 0.08, Z * 0.035, 0, 0, 7); g.fill();
  }
}

export function drawGrave(g, gr, sx, sy, Z, snow, filled) {
  if (!filled) drawPit(g, sx, sy, Z, gr.dug || 0, snow);
  else { mound2(g, sx, sy, Z, snow); marker2(g, sx, sy, Z, gr.race, snow); } // v0.16: flat bed + a marker per race that reads by silhouette
}

export function drawGraveyardZone(g, w, toScreen, Z, x0, y0, x1, y1, strong) {
  const FILL = strong ? GRAVE_FILL_ON : GRAVE_FILL, LINE = strong ? GRAVE_LINE_ON : GRAVE_LINE;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    if (w.zone[w.idx(x, y)] !== 3) continue;
    const [sx, sy] = toScreen(x, y);
    const n = y > 0 && w.zone[w.idx(x, y - 1)] === 3, s = y < w.H - 1 && w.zone[w.idx(x, y + 1)] === 3;
    const e = x < w.W - 1 && w.zone[w.idx(x + 1, y)] === 3, ww = x > 0 && w.zone[w.idx(x - 1, y)] === 3;
    g.fillStyle = FILL; g.fillRect(sx, sy, Z, Z);
    const edge = (x1s, y1s, x2s, y2s) => {
      g.strokeStyle = GRAVE_UNDER; g.lineWidth = 3; g.beginPath(); g.moveTo(x1s, y1s); g.lineTo(x2s, y2s); g.stroke();
      g.strokeStyle = LINE; g.lineWidth = Math.max(1.5, Z * 0.045); g.beginPath(); g.moveTo(x1s, y1s); g.lineTo(x2s, y2s); g.stroke();
    };
    if (!n) edge(sx, sy + 1.5, sx + Z, sy + 1.5);
    if (!s) edge(sx, sy + Z - 1.5, sx + Z, sy + Z - 1.5);
    if (!ww) edge(sx + 1.5, sy, sx + 1.5, sy + Z);
    if (!e) edge(sx + Z - 1.5, sy, sx + Z - 1.5, sy + Z);
    g.strokeStyle = GRAVE_INNER; g.lineWidth = 1;
    if (!n) { g.beginPath(); g.moveTo(sx + 3, sy + 4); g.lineTo(sx + Z - 3, sy + 4); g.stroke(); }
    if (!s) { g.beginPath(); g.moveTo(sx + 3, sy + Z - 4); g.lineTo(sx + Z - 3, sy + Z - 4); g.stroke(); }
    if (!ww) { g.beginPath(); g.moveTo(sx + 4, sy + 3); g.lineTo(sx + 4, sy + Z - 3); g.stroke(); }
    if (!e) { g.beginPath(); g.moveTo(sx + Z - 4, sy + 3); g.lineTo(sx + Z - 4, sy + Z - 3); g.stroke(); }
    // corner posts at outer corners
    g.fillStyle = LINE;
    const post = (px, py) => { g.fillRect(px - 1.5, py - 1.5, 3, 3); };
    if (!n && !ww) post(sx + 1.5, sy + 1.5);
    if (!n && !e) post(sx + Z - 1.5, sy + 1.5);
    if (!s && !ww) post(sx + 1.5, sy + Z - 1.5);
    if (!s && !e) post(sx + Z - 1.5, sy + Z - 1.5);
  }
}

export function paintEmbers(cv) {
  const g = cv.getContext('2d'), W = cv.width, H = cv.height;
  g.clearRect(0, 0, W, H);
  const cx = W / 2, cy = H * 0.62;
  // glow
  const glow = g.createRadialGradient(cx, cy, 4, cx, cy, W * 0.42);
  glow.addColorStop(0, 'rgba(255,170,80,0.95)'); glow.addColorStop(0.45, 'rgba(200,85,61,0.6)'); glow.addColorStop(1, 'rgba(200,85,61,0)');
  g.fillStyle = glow; g.beginPath(); g.arc(cx, cy, W * 0.42, 0, 7); g.fill();
  // stone ring
  const stones = 10;
  for (let i = 0; i < stones; i++) {
    const a = (i / stones) * Math.PI * 2, rx = 58, ry = 28;
    const x = cx + Math.cos(a) * rx, y = cy + Math.sin(a) * ry;
    g.fillStyle = i % 3 === 0 ? '#4E4C48' : i % 3 === 1 ? '#5C5A55' : '#46443F';
    g.beginPath(); g.ellipse(x, y, 11, 8, a, 0, 7); g.fill();
    g.fillStyle = 'rgba(28,34,48,0.45)'; g.beginPath(); g.ellipse(x + 2, y + 3, 11, 8, a, 0, 7); g.fill();
  }
  // charred logs
  g.strokeStyle = '#1E1612'; g.lineWidth = 8; g.lineCap = 'round';
  g.beginPath(); g.moveTo(cx - 36, cy + 4); g.lineTo(cx + 34, cy - 6); g.stroke();
  g.beginPath(); g.moveTo(cx - 28, cy - 8); g.lineTo(cx + 30, cy + 10); g.stroke();
  // flecks
  g.fillStyle = '#FFB24A';
  for (const [x, y] of [[-8, -2], [6, 3], [-2, 6], [12, -4], [-14, 2]]) { g.beginPath(); g.arc(cx + x, cy + y, 2.2, 0, 7); g.fill(); }
  g.fillStyle = '#FFE2A0';
  for (const [x, y] of [[0, 0], [8, 5], [-6, 4]]) { g.beginPath(); g.arc(cx + x, cy + y, 1.4, 0, 7); g.fill(); }
  // smoke
  g.strokeStyle = 'rgba(200,196,190,0.18)'; g.lineWidth = 2; g.lineCap = 'round';
  g.beginPath(); g.moveTo(cx - 6, cy - 16); g.quadraticCurveTo(cx - 18, cy - 40, cx - 4, cy - 62); g.stroke();
  g.beginPath(); g.moveTo(cx + 4, cy - 14); g.quadraticCurveTo(cx + 16, cy - 36, cx + 8, cy - 58); g.stroke();
  g.beginPath(); g.moveTo(cx, cy - 18); g.quadraticCurveTo(cx + 4, cy - 44, cx - 6, cy - 70); g.stroke();
}
