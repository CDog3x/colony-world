// Port of art/tools/fog-sprites.mjs (World Art). src/ copy; art/ is not edited.
// Weather-fog passes for art/fog.md (World Art). Browser module, Canvas2D only. NOT game code: the code editor ports these.
// Everything here runs at a FOG STAGE change (a rebake), except drawWisps / footMist, which are per-frame but reuse
// existing draw slots (the rain particle arrays; the pawn / animal blob-shadow draw).
export const FOG = '#D4DAD6';          // day-authored pearl. The light map grades it like everything else (no hour palette of its own)
export const FOG_RGB = [0xD4, 0xDA, 0xD6];
export const FOG_GRADE = '#EEF0F0';    // ambient multiply at full density: flat, diffuse light (× D)
export const STAGE_D = [0, 0.3, 0.55, 0.85]; // art density per stage 0..3 (none, remnant, thinning, thick)
const sm = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.ceil(w); c.height = Math.ceil(h); return c; };

// ---- burn-off: art density from the sim's weather.fog and the sun (sunrise from the season day length, sim/seasons.md §2)
// B = 1 until 0.5 h after sunrise, then smoothstep to 0 at sunrise + burnH. burnH: summer 2.5, spring/autumn 3, winter 4.
export function burnFactor(hour, dayLen = 14, burnH = 3) { const rise = 12 - dayLen / 2; let hs = hour - rise; if (hs < -6) hs += 24; return 1 - sm(0.5, burnH, hs); }
export function fogStage(D, prev = 0) { // hysteresis ±0.04 around the boundaries 0.12 / 0.37 / 0.62
  const B = [0.12, 0.37, 0.62]; let s = 0; for (let i = 0; i < 3; i++) if (D >= B[i] + (prev > i ? -0.04 : 0.04)) s = i + 1; return s; }

// ---- ground field: E-W streaks, pools over water and low ground, clear near fires and under roofs
export function makeField(R, noise) {
  const w = R.w, W = w.W, H = w.H; let lo = 1e9, hi = -1e9; for (const e of w.elev) { lo = Math.min(lo, e); hi = Math.max(hi, e); }
  const cl = (v, m) => v < 0 ? 0 : v >= m ? m - 1 : v;
  const bil = (arr, x, y) => { const ix = Math.floor(x - 0.5), iy = Math.floor(y - 0.5), ax = x - 0.5 - ix, ay = y - 0.5 - iy; const S = (a, b) => arr[cl(b, H) * W + cl(a, W)]; return (S(ix, iy) * (1 - ax) + S(ix + 1, iy) * ax) * (1 - ay) + (S(ix, iy + 1) * (1 - ax) + S(ix + 1, iy + 1) * ax) * ay; };
  return (wx, wy, D, fires) => {
    const tx = cl(Math.floor(wx), W), ty = cl(Math.floor(wy), H), i = ty * W + tx; if (w.roof[i]) return 0;
    const n = noise(wx * 0.16, wy * 0.5, w.seed + 301) * 0.6 + noise(wx * 0.45, wy * 1.2, w.seed + 302) * 0.4;
    const low = 1 - (bil(w.elev, wx, wy) - lo) / (hi - lo + 1e-6), sd = bil(w.sd, wx, wy);
    const water = sd < 2.7 ? 0.18 : sd < 4.5 ? (4.5 - sd) / 1.8 * 0.15 : 0; // thicker over the stream, but the shoreline must still read
    let fd = 9; for (const f of fires) fd = Math.min(fd, Math.hypot(wx - f.x - 0.5, wy - f.y - 0.5));
    const cov = D * 1.45 - 0.35 + (n - 0.5) * 0.9 + low * 0.3 + water + bil(w.shade, wx, wy) * 0.12 - Math.max(0, 2.8 - fd) * 0.35;
    const th = w.thingAt[i] >= 0 ? w.things[w.thingAt[i]] : null, wall = th && (th.kind === 4 || th.kind === 5);
    return 0.74 * sm(0.2, 0.75, cov) * (wall ? 0.5 : 1) * (sd < 2.7 ? 0.8 : 1);
  };
}
// ---- the ground lift: one pale RGBA mask (3 texels per tile, +1 texel margin) drawn over a freshly baked chunk / patch / far map
export function applyFog(R, field, c, x0, y0, tw, th, D) {
  if (D <= 0) return; const res = 3, mw = tw * res + 2, mh = th * res + 2, m = mk(mw, mh), g = m.getContext('2d'), img = g.createImageData(mw, mh), d = img.data;
  const fires = R.w.things.filter(t => t.alive && t.kind === 7);
  for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) { const a = field(x0 + (x - 0.5) / res, y0 + (y - 0.5) / res, D, fires), o = (y * mw + x) * 4; d[o] = FOG_RGB[0]; d[o + 1] = FOG_RGB[1]; d[o + 2] = FOG_RGB[2]; d[o + 3] = a * 255; }
  g.putImageData(img, 0, 0); const cg = c.getContext('2d'), sx = c.width / (tw * res), sy = c.height / (th * res);
  cg.save(); cg.setTransform(1, 0, 0, 1, 0, 0); cg.globalCompositeOperation = 'source-over'; cg.globalAlpha = 1; cg.imageSmoothingEnabled = true; cg.drawImage(m, -sx, -sy, mw * sx, mh * sy); cg.restore();
}
// ---- tall sprites (trees): wash the baked cast shadow (fog light is diffuse) and wrap the foot in a soft fog collar
export function fogTree(f, D, S) {
  const c = mk(f.w, f.h), g = c.getContext('2d'); g.drawImage(f.canvas, 0, 0); const img = g.getImageData(0, 0, c.width, c.height), d = img.data;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 140) d[i] *= 1 - 0.7 * D; g.putImageData(img, 0, 0);
  const cx = f.ox, cy = f.oy - S * 0.04, rx = S * 0.62, ry = S * 0.22; const gr = g.createRadialGradient(cx, cy, 0, cx, cy, rx);
  gr.addColorStop(0, `rgba(${FOG_RGB},${0.62 * D})`); gr.addColorStop(0.6, `rgba(${FOG_RGB},${0.4 * D})`); gr.addColorStop(1, `rgba(${FOG_RGB},0)`);
  g.save(); g.translate(cx, cy); g.scale(1, ry / rx); g.translate(-cx, -cy); g.fillStyle = gr; g.beginPath(); g.arc(cx, cy, rx, 0, 7); g.fill(); g.restore();
  return { ...f, canvas: c, g };
}
// ---- low sprites (bushes, boulders, crops): fade toward the fog colour, more at the bottom
export function fogLow(src, D) {
  const c = mk(src.width, src.height); Object.assign(c, { w: src.w, h: src.h }); for (const k of Object.keys(src)) if (!(k in c)) c[k] = src[k];
  const g = c.getContext('2d'); g.drawImage(src, 0, 0); g.globalCompositeOperation = 'source-atop';
  const gr = g.createLinearGradient(0, 0, 0, c.height); gr.addColorStop(0, `rgba(${FOG_RGB},${0.18 * D})`); gr.addColorStop(1, `rgba(${FOG_RGB},${0.6 * D})`); g.fillStyle = gr; g.fillRect(0, 0, c.width, c.height); return c;
}
// ---- the fog line on pawns and animals: the blob-shadow slot draws a pale foot mist AFTER the sprite instead of the dark blob before it
let _foot = null;
export function footMist(g, cx, footY, Z, D) {
  if (!_foot) { _foot = mk(64, 24); const q = _foot.getContext('2d'), gr = q.createRadialGradient(32, 12, 0, 32, 12, 32); gr.addColorStop(0, `rgba(${FOG_RGB},0.8)`); gr.addColorStop(0.55, `rgba(${FOG_RGB},0.45)`); gr.addColorStop(1, `rgba(${FOG_RGB},0)`); q.setTransform(1, 0, 0, 0.375, 0, 7.5); q.fillStyle = gr; q.fillRect(0, -20, 64, 64); }
  g.globalAlpha = 0.75 * D; g.drawImage(_foot, cx - Z * 0.5, footY - Z * 0.2, Z, Z * 0.36); g.globalAlpha = 1;
}
// ---- drifting wisps in the ground layer (after the chunks, before objects), reusing the rain particle arrays (rain is 0 then)
let _wisp = null;
export function drawWisps(R, g, dt, D) {
  if (D <= 0) return; if (!_wisp) { _wisp = mk(128, 32); const q = _wisp.getContext('2d'); const gr = q.createRadialGradient(64, 16, 0, 64, 16, 64); gr.addColorStop(0, `rgba(${FOG_RGB},0.9)`); gr.addColorStop(0.5, `rgba(${FOG_RGB},0.4)`); gr.addColorStop(1, `rgba(${FOG_RGB},0)`); q.setTransform(1, 0, 0, 0.25, 0, 12); q.fillStyle = gr; q.fillRect(0, -48, 128, 128); }
  const arr = R.rainFar, n = Math.round(8 * D); while (arr.length < n) arr.push({ x: Math.random(), y: Math.random(), v: 0.6 + Math.random() * 0.8 }); if (arr.length > n) arr.length = n;
  const Z = R.cam.zoom, [wx0, wy0] = R.toWorld(0, 0), [wx1, wy1] = R.toWorld(R.vw, R.vh), ww = wx1 - wx0 + 6, hh = wy1 - wy0 + 2;
  for (const p of arr) { p.x = (p.x + dt * (0.012 + R.sim.wind * 0.02) * p.v / ww * 10) % 1; const X = wx0 - 3 + p.x * ww, Y = wy0 - 1 + p.y * hh, [sx, sy] = R.toScreen(X, Y);
    g.globalAlpha = 0.22 * D; g.drawImage(_wisp, sx - Z * 2.2 * p.v, sy - Z * 0.45, Z * 4.4 * p.v, Z * 0.9); }
  g.globalAlpha = 1;
}
if (typeof window !== 'undefined') window.FS = { burnFactor, fogStage, makeField, applyFog, fogTree, fogLow, footMist, drawWisps };

// night: fog greys the blue night grade toward neutral (x D), so night fog is a cool grey veil,
// not the blue fog-of-war mist [78,92,140]. Returned q = lerp-to-mean weight; ambient is also x(1-0.2q) so
// night fog stays under the snow rule (Y <= ~84) and never glows.
export function nightGrey(D, night) { return 0.5 * D * Math.max(0, Math.min(1, night)); }
if (typeof window !== 'undefined' && window.FS) window.FS.nightGrey = nightGrey;
