// Renderer (Canvas 2D). Layer order follows art/ART-SPEC.md §5:
//  1-3 baked terrain chunks: ground, worn paths, forest floor, river, rock hill with faces, tilled fields,
//      interior floors, log walls + door, fire ring, undergrowth, stumps   (static; patched per changed tile)
//  4-6 live y-sorted objects: trees (baked shadows, wind skew), bushes, boulders, crops, beds, items, pawns, fire, smoke
//  8   one light-map multiply (time-of-day grade + vignette + rain cooling + fire/lantern light, quarter res)
//  9   additive cores (fire heart), fireflies
//  10  rain (two depth layers in one batched stroke each), splashes, ripples
//  11  in-world UI (blueprints, designations, selection) after the grade so it reads at night
import { T, K, ITEM_INFO } from './world.js';
import { makeAnimal, drawMeat, drawCarcass } from './animalart.js';
import { valueNoise, hash2, clamp, lerp, smooth } from './noise.js';
import { Vision, MG as MG_V } from './vision.js';
import { Sound } from './sound.js';
import { Notice } from './notice.js';
import { P, hex, makeTrees, makeBush, makeBoulder, makeGranite, makeHillRock, makeCrops, makePawn, PAWN_OY, makeGlow, makeCanopyPattern, applyPalette, lyingFrame, LIE } from './sprites.js';
import { MARK } from './visitorart.js';
import * as POL from './polishart.js';
import { paletteStep, lookFor, snowStageOf, FLAKE_HEX, FAR_FLAKE_HEX } from './seasonart.js';
import { snowCap, bareTree, snowWall, snowRoof, drawSnowfall } from './seasonsprites.js';
import { fogStage, makeField, applyFog, fogTree, fogLow, footMist, drawWisps, nightGrey, STAGE_D, FOG_GRADE } from './fogart.js';
import { SNOW as SNOW_PAL } from './seasonart.js';
import { drawMealSimple, drawStew, drawStale, drawCookfireBack, drawCookfireFront, drawHearth, drawHearthFlames, drawButcherBlock, drawHideRack } from './foodart.js';
import { corpseFrame, shroudFrame, drawCorpse, drawDeadName, drawGrave, drawGraveyardZone } from './deathart.js';

const CH = 16;
const H3 = (pal) => pal.map(hex);
let PG = H3(P.grass), PF = H3(P.floor), PD = H3(P.dirt), PT = H3(P.tilled), PS = H3(P.stone), PW = H3(P.water), PTim = H3(P.timber);
const SAND = [[128, 110, 80], [172, 152, 112], [206, 190, 150]];
const LUSH0 = [[44, 68, 26], [84, 116, 44], [138, 168, 80]];
let LUSHP = LUSH0.map(r => r.slice());
let LOOK = null;
function sw(s) {
  if (!LOOK) return s;
  const v = LOOK._swap && LOOK._swap[s]; if (v) return v;
  if (LOOK._prefix) for (const [a, b] of LOOK._prefix) if (s.startsWith(a)) return b + s.slice(a.length);
  return s;
}
function syncRamps(look) {
  LOOK = look; PG = H3(P.grass); PF = H3(P.floor); PD = H3(P.dirt); PT = H3(P.tilled); PS = H3(P.stone); PW = H3(P.water); PTim = H3(P.timber);
  LUSHP = (look && look.LUSH) ? look.LUSH : LUSH0;
}
// Ambient grade keyframes (palettes.md): night #5C6C9E, golden #FFD39A, day #FFF6E6
// Light versions: LV[0] is the v0.16-a grade, LV[1] the v0.16 polish (art/v016-polish.md #5 dusk, #7 dawn). The fog of war (v0.5.2) is locked:
// never-seen land keeps lighting with LV[0] (see drawLight / keyLayers), so only explored ground takes the new keys.
// amb: ambient keys (clock hours); gold/rose: [rise-start, rise-end, fall-start, fall-end] windows; fade: dusk amber soft-light fade;
// dawn: [amber alpha scale, r, g, b] of the dawn amber key.
const AMB_0 = [[0, 0x5C, 0x6C, 0x9E], [4.6, 0x5C, 0x6C, 0x9E], [5.5, 0xB8, 0x98, 0xB0], [6.3, 0xFF, 0xD3, 0x9A], [7.6, 0xFF, 0xEE, 0xD6], [12, 0xFF, 0xF8, 0xEA],
  [16.4, 0xFF, 0xEE, 0xD4], [17.7, 0xFF, 0xD8, 0xB0], [18.7, 0xDC, 0xAE, 0xD0], [19.6, 0x9C, 0x90, 0xCA], [20.6, 0x5C, 0x6C, 0x9E], [24, 0x5C, 0x6C, 0x9E]];
const AMB_1 = [[0, 0x34, 0x42, 0x6B], [4.6, 0x34, 0x42, 0x6B], [5.5, 0xB8, 0x98, 0xB0], [6.3, 0xFF, 0xD3, 0x9A], [7.6, 0xFF, 0xEE, 0xD6], [12, 0xFF, 0xF8, 0xEA],
  [16.4, 0xFF, 0xEE, 0xD4], [18.3, 0xFF, 0xD0, 0xA0], [19.3, 0xF2, 0xB4, 0xA4], [20.1, 0x98, 0x86, 0xB6], [21.0, 0x34, 0x42, 0x6B], [24, 0x34, 0x42, 0x6B]];
const LV = [
  { amb: AMB_0, gold: [16.4, 17.7, 18.6, 19.6], rose: [18.0, 18.8, 19.5, 20.2], fade: [18.1, 18.9], dawn: [1, 255, 150, 78] },
  { amb: AMB_1, gold: [16.8, 18.2, 19.3, 20.2], rose: [18.9, 19.6, 20.1, 20.8], fade: [18.9, 19.8], dawn: [0.6, 255, 170, 110] }]; // v0.16 #7: the dawn amber key is 40% weaker and pinker, so greens stay sage instead of olive
const keyWindow = h => h >= 16.4 || h < 7.9; // hours where LV[0] and LV[1] can differ (dusk, night, dawn)
const CAMP_PROPS = [[-1.0, -0.72, 0, -0.55], [1.0, -0.72, 0, 0.55], [-1.6, 0.2, 1, 0]]; // dx, dy from the fire centre (tiles), 0 = log seat / 1 = woodpile, angle
const RAIN_AMB = [0xA4, 0xB4, 0xAA]; // rain grade: cool, slightly green so it doesn't go to grey soup
const OUT = new Float32Array(3);
function rampTo(pal, t, o) { t = t < 0 ? 0 : t > 1 ? 1 : t; let a, b, u; if (t < 0.5) { a = pal[0]; b = pal[1]; u = t * 2; } else { a = pal[1]; b = pal[2]; u = (t - 0.5) * 2; } o[0] = a[0] + (b[0] - a[0]) * u; o[1] = a[1] + (b[1] - a[1]) * u; o[2] = a[2] + (b[2] - a[2]) * u; }

export class Renderer {
  constructor(canvas, sim, opts = {}) {
    this.cv = canvas; this.g = canvas.getContext('2d', { alpha: false });
    this.sim = sim; this.w = sim.world;
    this.TS = opts.lowQuality ? 20 : 32;
    this.cam = { x: this.w.start.x + 1.5, y: this.w.start.y - 0.5, zoom: 34 }; this.minZoom = 17.6; this.maxZoom = 56; this.vel = { x: 0, y: 0 };
    this.chunks = new Map(); this.pending = new Map(); this.maxChunks = 30; this.bakeBudget = 5; this.warm = false;
    // Internal resolution: DPR capped at 2 and at ~1.25 MPx (ART-SPEC caps the long edge near 1080 px; we allow a bit more for crispness)
    this.scale = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt((innerWidth > 900 ? 2.6e6 : 1.25e6) / (innerWidth * innerHeight))); this.lightScale = 0.25;
    this.light = document.createElement('canvas'); this.lg = this.light.getContext('2d');
    this.time = 0; this.cloudOn = true; this.rain = []; this.rainFar = []; this.splash = []; this.flies = []; this.smoke = []; this._doorOpen = new Map();
    this.S = 64; this._step = null; this._sn = -1; this._fogSt = 0; this.fogArtD = 0; this.look = null; this.farStale = false;
    this.fogField = makeField(this, valueNoise);
    this.syncLook(true);
    this.pawnFrames = sim.pawns.map(p => makePawn(p.look, this.S)); this.visitorFrames = new Map();
    this.sound = new Sound(this); this.vision = new Vision(this); this.notice = new Notice(this); this.prebakeAnimals(); if (new URLSearchParams(location.search).get('fog') === '0') this.vision.enabled = false;
    this.fireGlow = makeGlow([255, 146, 52]); this.lampGlow = makeGlow([255, 210, 122]); this.core = makeGlow([255, 236, 190], 64, [1, 0.6, 0.15, 0]);
    this.fly = makeGlow([214, 255, 140], 32, [1, 0.5, 0.1, 0]); this.puff = makeGlow([200, 200, 196], 64, [0.55, 0.35, 0.12, 0]);
    this.canopy = makeCanopyPattern(512, this.trees); this.canopyPat = this.g.createPattern(this.canopy, 'repeat'); this.canopyPat2 = this.g.createPattern(makeCanopyPattern(352, this.trees, true), 'repeat');
    this.far = null; this.farDirty = true;
    this.selected = null; this.dragRect = null; this.tool = 'select';
    this.stats = { frameMs: 0, chunks: 0, drawn: 0 };
    this.ox = 0; this.oy = 0;
    this.resize();
  }
  resize() {
    const r = this.cv.getBoundingClientRect(); this.vw = r.width; this.vh = r.height;
    this.cv.width = Math.round(this.vw * this.scale); this.cv.height = Math.round(this.vh * this.scale);
    this.light.width = Math.ceil(this.vw * this.lightScale); this.light.height = Math.ceil(this.vh * this.lightScale);
    const v = document.createElement('canvas'); v.width = this.light.width; v.height = this.light.height; const vg = v.getContext('2d');
    const gr = vg.createRadialGradient(v.width / 2, v.height / 2, Math.min(v.width, v.height) * 0.4, v.width / 2, v.height / 2, Math.hypot(v.width, v.height) * 0.62);
    gr.addColorStop(0, '#ffffff'); gr.addColorStop(1, '#c4c2cc'); vg.fillStyle = gr; vg.fillRect(0, 0, v.width, v.height); this.vigL = v;
    this.g = this.cv.getContext('2d', { alpha: false }); this.canopyPat = this.g.createPattern(this.canopy, 'repeat');
  }
  setScale(s) { this.scale = s; this.resize(); }
  updateOrigin() { const c = this.cam, sc = this.scale; this.ox = Math.round((this.vw / 2 - c.x * c.zoom) * sc) / sc; this.oy = Math.round((this.vh / 2 - c.y * c.zoom) * sc) / sc; } // pixel snap
  toScreen(wx, wy) { return [wx * this.cam.zoom + this.ox, wy * this.cam.zoom + this.oy]; }
  toWorld(sx, sy) { const c = this.cam; return [(sx - this.vw / 2) / c.zoom + c.x, (sy - this.vh / 2) / c.zoom + c.y]; }
  clampCam() { const c = this.cam; c.zoom = clamp(c.zoom, this.minZoom, this.maxZoom); c.x = clamp(c.x, -1.5, this.w.W + 1.5); c.y = clamp(c.y, -1.5, this.w.H + 1.5); }

  // ================= terrain baking =================
  bake(x0, y0, tw, th, ts, detail, decor = detail, into = null, oy = 0) {
    const w = this.w, W = w.W, H = w.H, seed = w.seed;
    const c = document.createElement('canvas'); c.width = tw * ts; c.height = th * ts; const g = c.getContext('2d');
    const img = g.createImageData(c.width, c.height), d = img.data;
    const cl = (v, m) => v < 0 ? 0 : v >= m ? m - 1 : v;
    const tAt = (x, y) => w.terrain[cl(y, H) * W + cl(x, W)];
    const bil = (arr, x, y) => { const ix = Math.floor(x - 0.5), iy = Math.floor(y - 0.5), ax = x - 0.5 - ix, ay = y - 0.5 - iy; const S = (a, b) => arr[cl(b, H) * W + cl(a, W)]; return lerp(lerp(S(ix, iy), S(ix + 1, iy), ax), lerp(S(ix, iy + 1), S(ix + 1, iy + 1), ax), ay); };
    const occ = (x, y) => { if (x < 0 || y < 0 || x >= W || y >= H) return false; const i = y * W + x; if (w.terrain[i] === T.ROCK) return true; const id = w.thingAt[i]; if (id < 0) return false; const k = w.things[id].kind; return k === K.WALL || k === K.DOOR; };
    const fires = w.things.filter(t => t.alive && t.kind === K.FIRE && t.x >= x0 - 3 && t.x <= x0 + tw + 3 && t.y >= y0 - 3 && t.y <= y0 + th + 3);
    const inv = 1 / ts; const col = [0, 0, 0];
    // rock mass height: chamfer distance from open ground (cheap, 96x96), sampled bilinearly for hill-scale shading
    const rd = new Float32Array(W * H); for (let i = 0; i < W * H; i++) rd[i] = w.terrain[i] === T.ROCK ? 99 : 0;
    for (let pass = 0; pass < 2; pass++) for (let yy = 0; yy < H; yy++) for (let xx = 0; xx < W; xx++) { const X = pass ? W - 1 - xx : xx, Y = pass ? H - 1 - yy : yy, i = Y * W + X; if (!rd[i]) continue; const s2 = pass ? 1 : -1; const a = rd[cl(Y, H) * W + cl(X + s2, W)], bq = rd[cl(Y + s2, H) * W + cl(X, W)]; rd[i] = Math.min(rd[i], a + 1, bq + 1); }
    for (let i = 0; i < W * H; i++) rd[i] = Math.min(rd[i], 5);
    const texel = (t, wx, wy, m, f, h) => {
      switch (t) {
        case T.GRASS: { const M = valueNoise(wx * 0.07, wy * 0.07, seed + 18), Mc = valueNoise(wx * 0.11 + 9, wy * 0.11, seed + 19); const bs = valueNoise(wx * 2.6 + wy * 1.1, wy * 6.5 - wx * 0.9, seed + 20); rampTo(PG, 0.34 + (M - 0.5) * 0.5 + (m - 0.5) * 0.5 + (f - 0.5) * 0.25 + (bs - 0.5) * 0.22, OUT); { const cool = smooth(0.55, 0.8, Mc) * 0.35; OUT[0] = lerp(OUT[0], OUT[0] * 0.78, cool); OUT[2] = lerp(OUT[2], OUT[2] * 1.25 + 6, cool); const warm = smooth(0.6, 0.85, 1 - Mc) * 0.3; OUT[0] = lerp(OUT[0], OUT[0] * 1.12 + 6, warm); OUT[1] = lerp(OUT[1], OUT[1] * 1.04, warm); } const dry = valueNoise(wx * 0.22, wy * 0.22, seed + 17); if (dry > 0.55) { const a = Math.min(0.5, (dry - 0.55) * 2.2); OUT[0] = lerp(OUT[0], 146, a); OUT[1] = lerp(OUT[1], 138, a); OUT[2] = lerp(OUT[2], 70, a); } { const sp = valueNoise(wx * 0.045, wy * 0.045, seed + 141); const Lm = 0.9 + sp * 0.2; OUT[0] *= Lm * (1 + (sp - 0.5) * 0.12); OUT[1] *= Lm; OUT[2] *= Lm * (1 - (sp - 0.5) * 0.14); } break; }
        case T.LUSH: rampTo(LUSHP, 0.42 + (m - 0.5) * 0.5 + (f - 0.5) * 0.35, OUT); break;
        case T.DIRT: rampTo(PD, 0.5 + (f - 0.5) * 0.4 + (h > 0.93 ? 0.25 : 0), OUT); break;
        case T.MUD: rampTo(PD, 0.22 + (f - 0.5) * 0.25, OUT); OUT[0] *= 0.85; OUT[1] *= 0.85; OUT[2] *= 0.82; break;
        case T.SAND: rampTo(SAND, 0.5 + (f - 0.5) * 0.3, OUT); break;
        case T.GRAVEL: rampTo(PS, 0.42 + (h - 0.5) * 0.6, OUT); OUT[0] = lerp(OUT[0], 126, 0.3); OUT[1] = lerp(OUT[1], 100, 0.3); OUT[2] = lerp(OUT[2], 70, 0.3); break;
        case T.ROUGH: rampTo(PS, 0.5 + (f - 0.5) * 0.3 + (h > 0.92 ? 0.15 : 0), OUT); break;
        case T.ROCK: rampTo(PS, 0.38 + (h - 0.5) * 0.5, OUT); OUT[0] = lerp(OUT[0], 120, 0.25); OUT[1] = lerp(OUT[1], 104, 0.25); OUT[2] = lerp(OUT[2], 80, 0.25); break;
        case T.WOODFLOOR: rampTo(PTim, 0.5, OUT); break;
        default: rampTo(PW, 0.3, OUT);
      }
    };
    for (let py = 0; py < c.height; py++) {
      const wy = y0 + (py + 0.5) * inv;
      for (let px = 0; px < c.width; px++) {
        const wx = x0 + (px + 0.5) * inv;
        const n1 = valueNoise(wx * 1.9, wy * 1.9, seed + 11), n2 = valueNoise(wx * 1.9 + 7.3, wy * 1.9 + 3.1, seed + 12);
        const jx = wx + (n1 - 0.5) * 0.85, jy = wy + (n2 - 0.5) * 0.85; const tx = Math.floor(jx), ty = Math.floor(jy); const t = tAt(tx, ty);
        const m = valueNoise(wx * 0.42, wy * 0.42, seed + 15) * 0.65 + valueNoise(wx * 1.3, wy * 1.3, seed + 16) * 0.35;
        const f = valueNoise(wx * 6, wy * 6, seed + 13) * 0.55 + valueNoise(wx * 15, wy * 15, seed + 14) * 0.45;
        const h = detail ? hash2(px + x0 * ts, py + y0 * ts, seed) : 0.5;
        // soft blend of the 4 neighbouring tiles (organic edges)
        const gx = jx - 0.5, gy = jy - 0.5, bx = Math.floor(gx), by = Math.floor(gy);
        const ux = smooth(0.15, 0.85, gx - bx), uy = smooth(0.15, 0.85, gy - by);
        const ts4 = [tAt(bx, by), tAt(bx + 1, by), tAt(bx, by + 1), tAt(bx + 1, by + 1)], wt4 = [(1 - ux) * (1 - uy), ux * (1 - uy), (1 - ux) * uy, ux * uy];
        col[0] = col[1] = col[2] = 0;
        for (let k = 0; k < 4; k++) { let same = -1; for (let j = 0; j < k; j++) if (ts4[j] === ts4[k]) { same = j; break; } if (same >= 0) continue; let wsum = 0; for (let j = k; j < 4; j++) if (ts4[j] === ts4[k]) wsum += wt4[j]; texel(ts4[k], wx, wy, m, f, h); col[0] += OUT[0] * wsum; col[1] += OUT[1] * wsum; col[2] += OUT[2] * wsum; }
        let r = col[0], gg = col[1], b = col[2], k = 1;
        const veg = t === T.GRASS || t === T.LUSH || t === T.DIRT || t === T.MUD;
        // forest floor under canopy: dark, mossy (ART-SPEC: gaps read as shade, not bare ground)
        if (veg) { const sh = bil(w.shade, wx + (n2 - 0.5) * 0.6, wy + (n1 - 0.5) * 0.6); if (sh > 0.12) { rampTo(PF, 0.42 + (f - 0.5) * 0.5 + (m - 0.5) * 0.3, OUT); const a = smooth(0.12, 0.65, sh); r = lerp(r, OUT[0], a); gg = lerp(gg, OUT[1], a); b = lerp(b, OUT[2], a);
          if (sh > 0.45) { const a2 = smooth(0.45, 0.75, sh), dk = 1 - 0.18 * a2; r = lerp(r * dk, 0x3E, 0.22 * a2); gg = lerp(gg * dk, 0x4A, 0.22 * a2); b = lerp(b * dk, 0x26, 0.22 * a2); } } } // v0.16 #8c: deep forest floor darker and mossier than the meadow
        // worn footpaths
        if (veg || t === T.SAND) { const pw = bil(w.path, wx, wy) * 0.5 + (n1 - 0.5) * 0.35 + (f - 0.5) * 0.2; if (pw > 0.22) { rampTo(PD, 0.55 + (f - 0.5) * 0.35, OUT); const a = smooth(0.22, 0.55, pw); r = lerp(r, OUT[0], a); gg = lerp(gg, OUT[1], a); b = lerp(b, OUT[2], a); } }
        // campfire pad: bare packed earth and ash
        for (const fi of fires) { const dd = Math.hypot(wx - fi.x - 0.5, wy - fi.y - 0.5) + (n1 - 0.5) * 0.5; if (dd < 1.7) { const a = 1 - smooth(0.9, 1.7, dd); rampTo(PD, dd < 0.6 ? 0.15 : 0.45 + (f - 0.5) * 0.3, OUT); r = lerp(r, OUT[0], a); gg = lerp(gg, OUT[1], a); b = lerp(b, OUT[2], a); } }
        // river from the smooth stream-distance field: deep teal -> shallow -> foam -> wet bank
        const sdv = bil(w.sd, wx + (n1 - 0.5) * 0.3, wy + (n2 - 0.5) * 0.3);
        let river = false;
        if (sdv < 4.1 && (t <= T.SAND || veg)) {
          let rr, rg, rb;
          if (sdv < 2.7) { const u = smooth(0, 2.7, sdv); const dpt = 0.12 + u * 0.55 + (m - 0.5) * 0.12; rampTo(PW, dpt, OUT); rr = OUT[0]; rg = OUT[1]; rb = OUT[2]; river = true;
            const foam = 1 - Math.abs(sdv - 2.55) / 0.18; if (foam > 0) { const a = foam * (0.45 + f * 0.4); rr = lerp(rr, 196, a); rg = lerp(rg, 222, a); rb = lerp(rb, 212, a); } }
          else { rampTo(SAND, 0.08 + smooth(2.7, 3.6, sdv) * 0.45 + (f - 0.5) * 0.2, OUT); rr = OUT[0]; rg = OUT[1]; rb = OUT[2]; }
          const bl = 1 - smooth(3.4, 4.1, sdv); r = lerp(r, rr, bl); gg = lerp(gg, rg, bl); b = lerp(b, rb, bl);
        }
        // rock hill (v0.3): large granite slabs (domain-warped Worley), shaded by the hill-scale slope so the massif
        // reads as raised; a tall cliff face wherever the ground drops away below; crevices with moss; lichen on lit tops
        if (t === T.ROCK) {
          const qx = wx + (n1 - 0.5) * 0.7, qy = wy + (n2 - 0.5) * 0.7;
          const cs = 1.55, cx0 = Math.floor(qx / cs), cy0 = Math.floor(qy / cs); let f1 = 9, f2 = 9, fx = 0, fy = 0, ccx1 = 0, ccy1 = 0;
          for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) { const ccx = cx0 + ox, ccy = cy0 + oy; const fpx = (ccx + 0.15 + hash2(ccx, ccy, seed + 41) * 0.7) * cs, fpy = (ccy + 0.15 + hash2(ccx, ccy, seed + 42) * 0.7) * cs; const dd = Math.hypot(qx - fpx, qy - fpy); if (dd < f1) { f2 = f1; f1 = dd; fx = fpx; fy = fpy; ccx1 = ccx; ccy1 = ccy; } else if (dd < f2) f2 = dd; }
          const hgt = bil(rd, wx, wy), hx = bil(rd, wx + 0.7, wy) - bil(rd, wx - 0.7, wy), hy = bil(rd, wx, wy + 0.7) - bil(rd, wx, wy - 0.7);
          const edge = f2 - f1, dxp = qx - fx, dyp = qy - fy, dl = Math.hypot(dxp, dyp) + 1e-3;
          const bev = 1 - smooth(0.03, 0.3, edge), facing = -(dxp * 0.52 + dyp * 0.62) / dl;
          let lit = 0.36 + (hx * 0.52 + hy * 0.62) * 0.3 + Math.min(hgt, 4) * 0.07 + (hash2(ccx1, ccy1, seed + 48) - 0.5) * 0.18 + bev * facing * 0.4 + (f - 0.5) * 0.16 + (m - 0.5) * 0.1;
          rampTo(PS, lit, OUT); r = OUT[0]; gg = OUT[1]; b = OUT[2];
          if (edge < 0.06) { const a = (1 - edge / 0.06) * 0.85; const moss = valueNoise(wx * 2.2, wy * 2.2, seed + 49) > 0.55; r = lerp(r, moss ? 44 : 34, a); gg = lerp(gg, moss ? 58 : 33, a); b = lerp(b, moss ? 28 : 30, a); }
          const lich = valueNoise(wx * 3.1, wy * 3.1, seed + 43); if (lich > 0.64 && lit > 0.5 && edge > 0.08) { const a = Math.min(1, (lich - 0.64) * 4) * 0.6; r = lerp(r, 154, a); gg = lerp(gg, 160, a); b = lerp(b, 90, a); }
          let drop = -1; for (let s2 = 0.15; s2 <= 0.76; s2 += 0.15) if (tAt(tx, Math.floor(jy + s2)) !== T.ROCK) { drop = s2; break; }
          if (drop < 0) { // interior ledges: noisy height contours that step down toward the south read as terraces
            const Lh = (yy) => (bil(rd, wx, yy) + (valueNoise(wx * 0.45, yy * 0.45, seed + 51) - 0.5) * 2.2) / 1.5;
            const l0 = Math.floor(Lh(wy)); for (let s2 = 0.12; s2 <= 0.49; s2 += 0.12) if (Math.floor(Lh(wy + s2)) < l0) { drop = s2 + 0.27; break; }
          }
          if (drop > 0) { // cliff face: vertical joints, darkening toward the foot, a lit lip at the top
            const u = 1 - (drop - 0.15) / 0.6; const stri = valueNoise(wx * 7, wy * 0.7, seed + 44), joint = Math.abs(valueNoise(wx * 2.6, 3.3, seed + 45) - 0.5);
            rampTo(PS, 0.34 - u * 0.26 + (stri - 0.5) * 0.22 + (hash2(Math.floor(wx * 2.6), 1, seed + 50) - 0.5) * 0.08, OUT); r = OUT[0] * 0.88; gg = OUT[1] * 0.9; b = OUT[2] * 1.0;
            if (joint < 0.03) { r *= 0.55; gg *= 0.55; b *= 0.58; }
            if (u < 0.12) { const a = 1 - u / 0.12; rampTo(PS, 0.92, OUT); r = lerp(r, OUT[0], a * 0.8); gg = lerp(gg, OUT[1], a * 0.8); b = lerp(b, OUT[2], a * 0.8); }
          }
        } else if (t === T.ROUGH) { const cr = Math.abs(valueNoise(wx * 2.4, wy * 2.4, seed + 16) - 0.5); if (cr < 0.025) k *= 0.72; }
        // v0.19 #4: worn dirt footpath where colonists walk often (feathered organic blend onto grass/lush)
        const ti = cl(Math.floor(wy), H) * W + cl(Math.floor(wx), W);
        if (w.path[ti] > 0 && !river && (t === T.GRASS || t === T.LUSH) && !w.roof[ti]) {
          const px2 = (wx % 1) - 0.5, py2 = (wy % 1) - 0.5;
          const dist = Math.hypot(px2, py2) + (n1 - 0.5) * 0.25;
          const edge = 1 - smooth(0.28, 0.68, dist);
          const pa = (w.path[ti] >= 2 ? 0.82 : 0.44) * Math.max(0.35, edge);
          rampTo(PD, 0.46 + (f - 0.5) * 0.3 + (m - 0.5) * 0.18, OUT);
          r = lerp(r, OUT[0], pa); gg = lerp(gg, OUT[1], pa); b = lerp(b, OUT[2], pa);
        }
        // tilled potato field (hard edge, furrow rows)
        if (w.zone[ti] === 2 && !river) { const row = (wy * 3) % 1; const fr = Math.sin(row * Math.PI * 2); rampTo(PT, 0.5 + fr * 0.35 + (f - 0.5) * 0.25, OUT); const ex = Math.min(wx % 1, 1 - wx % 1, wy % 1, 1 - wy % 1); const a = smooth(0, 0.08, ex) * 0.3 + 0.7; r = lerp(r, OUT[0], a); gg = lerp(gg, OUT[1], a); b = lerp(b, OUT[2], a); }
        // interior floor: staggered timber boards
        if (w.roof[ti]) { const by2 = wy * 4, bi = Math.floor(by2), bf = by2 - bi, seam = (wx + hash2(bi, 0, seed) * 3) % 1.5; rampTo(PTim, 0.48 + (hash2(Math.floor((wx + hash2(bi, 0, seed) * 3) / 1.5), bi, seed + 3) - 0.5) * 0.3 + (valueNoise(wx * 7, by2 * 0.6, seed) - 0.5) * 0.15, OUT); r = OUT[0]; gg = OUT[1]; b = OUT[2]; if (bf < 0.07 || seam < 0.02) k *= 0.62; }

        { const SE = LOOK; if (SE) { // SEASON (art/seasons.md §3-5): ice, frost, snow cover
          if (SE.ice && river) { const e = 2.7 - SE.ice * 1.1; const a = smooth(e, e + 0.3, sdv + (n1 - 0.5) * 0.35); if (a > 0) { rampTo(SE._ICE, 0.45 + (f - 0.5) * 0.5 + smooth(e, 2.7, sdv) * 0.3, OUT); const cr = Math.abs(valueNoise(wx * 3.2, wy * 3.2, seed + 95) - 0.5) < 0.02 ? 0.8 : 1; r = lerp(r, OUT[0] * cr, a); gg = lerp(gg, OUT[1] * cr, a); b = lerp(b, OUT[2] * cr, a); } }
          if (SE.frost && (t === T.GRASS || t === T.LUSH) && !river && !w.roof[ti] && w.zone[ti] !== 2) { const sh2 = bil(w.shade, wx, wy) + bil(w.path, wx, wy) * 0.5; const fq = valueNoise(wx * 0.9, wy * 0.9, seed + 97) * 0.6 + f * 0.4; const a = SE.frost * smooth(0.38, 0.72, fq) * (1 - sh2 * 0.8) * 0.5; r = lerp(r, SE._FROST[0], a); gg = lerp(gg, SE._FROST[1], a); b = lerp(b, SE._FROST[2], a); }
          const SN = SE.snow || 0;
          if (SN > 0 && !river && !w.roof[ti]) {
            const sh2 = bil(w.shade, wx, wy), pth = bil(w.path, wx, wy); let fd = 9; for (const fi of fires) fd = Math.min(fd, Math.hypot(wx - fi.x - 0.5, wy - fi.y - 0.5));
            const nz = valueNoise(wx * 0.55, wy * 0.55, seed + 90) * 0.7 + valueNoise(wx * 2.3, wy * 2.3, seed + 91) * 0.3;
            let cov = SN * 1.35 - 0.33 + (nz - 0.5) * 0.8 + (f - 0.5) * 0.2 - sh2 * 0.4 - pth * 0.22 - Math.max(0, 2.3 - fd) * 0.45 - (t === T.ROCK ? 0.12 : 0) - (sdv < 4.1 ? (4.1 - sdv) * 0.06 : 0);
            if (w.zone[ti] === 2) cov -= Math.sin(((wy * 3) % 1) * Math.PI * 2) * 0.12;
            const a = smooth(0.4, 0.56, cov);
            if (a > 0) { rampTo(SE._SNOW, 0.58 + (f - 0.5) * 0.28 + (m - 0.5) * 0.2 - sh2 * 0.3 + smooth(0.56, 0.9, cov) * 0.12, OUT); const lip = a < 0.9 ? 0.93 : 1; r = lerp(r, OUT[0] * lip, a); gg = lerp(gg, OUT[1] * lip, a); b = lerp(b, OUT[2] * lip, a); }
          } } }
        // gentle hillshade + occlusion cast lower-right by rock and walls
        const e = (a, bb) => w.elev[cl(bb, H) * W + cl(a, W)];
        const fx3 = wx - 0.5, fy3 = wy - 0.5, ix = Math.floor(fx3), iy = Math.floor(fy3), ax = fx3 - ix, ay = fy3 - iy;
        const dx = lerp(e(ix + 1, iy) - e(ix, iy), e(ix + 1, iy + 1) - e(ix, iy + 1), ay), dy = lerp(e(ix, iy + 1) - e(ix, iy), e(ix + 1, iy + 1) - e(ix + 1, iy), ax);
        if (t !== T.ROCK) k *= 1 - (dx + dy) * 0.8;
        if (t !== T.ROCK && (tAt(Math.floor(jx - 0.35), Math.floor(jy - 0.6)) === T.ROCK || tAt(tx, Math.floor(jy - 0.35)) === T.ROCK)) k *= 0.58;
        if (t !== T.ROCK) { const ex = Math.floor(wx), ey = Math.floor(wy), lx = wx - ex, ly = wy - ey; if (occ(ex, ey - 1) && !occ(ex, ey)) k *= 0.6 + 0.4 * smooth(0, 0.45, ly); if (occ(ex - 1, ey) && !occ(ex, ey)) k *= 0.72 + 0.28 * smooth(0, 0.35, lx); }
        k *= 0.94 + f * 0.1;
        const o = (py * c.width + px) * 4; d[o] = r * k; d[o + 1] = gg * k; d[o + 2] = b * k; d[o + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    if (decor) this.bakeDecor(g, x0, y0, tw, th, ts);
    else for (let y = y0; y < y0 + th; y++) for (let x = x0; x < x0 + tw; x++) if (w.inb(x, y) && w.terrain[w.idx(x, y)] === T.ROCK) this.bakeGranite(g, x, y, (x - x0) * ts, (y - y0) * ts, ts);
    if (into) into.drawImage(c, 0, oy);
    else if (this.fogArtD) applyFog(this, this.fogField, c, x0, y0, tw, th, this.fogArtD);
    return c;
  }
  bakeDecor(g, x0, y0, tw, th, ts, ya = y0 - 1, yb = y0 + th + 1) {
    const w = this.w, seed = w.seed;
    const isW = (x, y) => { if (!w.inb(x, y)) return false; const t = w.thing(x, y); return !!t && (t.kind === K.WALL || t.kind === K.DOOR); };
    g.lineCap = 'round';
    for (let y = ya; y < yb; y++) for (let x = x0 - 1; x < x0 + tw + 1; x++) {
      if (!w.inb(x, y)) continue; const i = w.idx(x, y), t = w.terrain[i], th0 = w.thing(x, y); const bx = (x - x0) * ts, by = (y - y0) * ts;
      if (w.roof[i] || w.zone[i] === 2) continue;
      const blocked = th0 && (th0.kind === K.WALL || th0.kind === K.DOOR || th0.kind === K.FIRE);
      const sh = w.shade[i], sd = w.sd[i], path = w.path[i];
      if (!blocked && (t === T.GRASS || t === T.LUSH) && sd > 3.3 && path < 2 && !(LOOK && hash2(x, y, 93) < (LOOK.snow || 0) * 0.93)) {
        // grass: clumps of blades with lit tips; clover dots
        const mac = valueNoise(x * 0.42, y * 0.42, seed + 15); const n = path ? 1 : Math.floor(mac * mac * 6 + (hash2(x, y, 24) > 0.7 ? 2 : 0));
        if (!path && hash2(x, y, 25) > 0.82) { // darker tussock of long grass
          const cx = bx + hash2(x, y, 26) * ts * 0.6 + ts * 0.2, cy = by + hash2(y, x, 27) * ts * 0.6 + ts * 0.3;
          g.fillStyle = sw('rgba(30,48,18,0.35)'); g.beginPath(); g.ellipse(cx + ts * 0.04, cy + ts * 0.02, ts * 0.22, ts * 0.1, 0, 0, 7); g.fill();
          for (let b = 0; b < 11; b++) { const a = -1.57 + (b - 5) * 0.15; g.strokeStyle = b % 3 === 0 ? sw('rgba(170,186,92,0.8)') : b % 2 ? sw('rgba(52,80,28,0.85)') : sw('rgba(86,116,44,0.85)'); g.lineWidth = Math.max(1, ts * 0.03); g.beginPath(); g.moveTo(cx + (b - 5) * ts * 0.02, cy); g.quadraticCurveTo(cx + Math.cos(a) * ts * 0.15, cy + Math.sin(a) * ts * 0.2, cx + Math.cos(a) * ts * 0.3, cy + Math.sin(a) * ts * 0.34); g.stroke(); }
        }
        for (let k = 0; k < n; k++) {
          if (sh > 0.45 && k % 3 === 0) { const lx = bx + hash2(x * 3 + k, y * 7, 21) * ts, ly = by + hash2(x * 5, y * 3 + k, 22) * ts; for (let q = 0; q < 3; q++) { const a = hash2(x + q, y + k, 31) * 3.14; g.strokeStyle = q % 2 ? 'rgba(120,78,42,0.55)' : 'rgba(150,104,58,0.5)'; g.lineWidth = 1; g.beginPath(); g.moveTo(lx + q * ts * 0.04, ly); g.lineTo(lx + q * ts * 0.04 + Math.cos(a) * ts * 0.09, ly + Math.sin(a) * ts * 0.09); g.stroke(); } continue; } // v0.16 #8c: needle litter instead of a grass tuft
          const hx = hash2(x * 3 + k, y * 7, 21), hy = hash2(x * 5, y * 3 + k, 22), hl = hash2(x + k, y - k, 23); const px = bx + hx * ts, py = by + hy * ts; const L = ts * (0.13 + hl * 0.13);
          const nb = 3 + Math.floor(hl * 3), lean = (hx - 0.5) * 0.8, tone = hash2(x + k, y + k, 29);
          const deep = sw(sh > 0.4 ? 'rgba(18,30,12,0.62)' : 'rgba(34,56,20,0.62)'), mid = sw(sh > 0.4 ? 'rgba(58,84,34,0.6)' : tone > 0.5 ? 'rgba(82,116,40,0.6)' : 'rgba(66,100,44,0.6)'), tip = sw(sh > 0.4 ? 'rgba(104,132,62,0.5)' : tone > 0.7 ? 'rgba(206,204,118,0.55)' : 'rgba(176,200,104,0.5)');
          for (let b = 0; b < nb; b++) { const u = b / (nb - 1) - 0.5, bl = L * (0.75 + hash2(x * 7 + b, y + k, 30) * 0.5); g.strokeStyle = b === nb - 1 ? tip : b === 0 ? deep : mid; g.lineWidth = Math.max(0.8, ts * (0.022 + 0.012 * (1 - Math.abs(u)))); g.beginPath(); g.moveTo(px + u * ts * 0.07, py); g.quadraticCurveTo(px + (u + lean) * bl * 0.35, py - bl * 0.6, px + (u * 1.3 + lean) * bl * 0.6, py - bl); g.stroke(); }
        }
        if (sh > 0.45) { // ferns on forest floor
          if (hash2(x, y, 61) > 0.55) { const cx = bx + ts * (0.3 + hash2(x, y, 62) * 0.4), cy = by + ts * (0.3 + hash2(x, y, 63) * 0.4); for (let fr = 0; fr < 5; fr++) { const a = -2.6 + fr * 0.55 + hash2(x, fr, 64) * 0.3, len = ts * (0.28 + hash2(fr, y, 65) * 0.12); const ex = cx + Math.cos(a) * len, ey = cy + Math.sin(a) * len * 0.8; g.strokeStyle = fr % 2 ? sw('#2f4a1e') : sw('#4a6a2a'); g.lineWidth = Math.max(1, ts * 0.025); g.beginPath(); g.moveTo(cx, cy); g.lineTo(ex, ey); g.stroke(); g.lineWidth = Math.max(0.8, ts * 0.02); g.strokeStyle = fr % 2 ? sw('#3d5c25') : sw('#5f8236'); for (let j = 1; j < 5; j++) { const qx = cx + (ex - cx) * j / 5, qy = cy + (ey - cy) * j / 5, pl = ts * 0.07 * (1 - j / 6); g.beginPath(); g.moveTo(qx, qy); g.lineTo(qx + Math.cos(a - 1.3) * pl, qy + Math.sin(a - 1.3) * pl); g.moveTo(qx, qy); g.lineTo(qx + Math.cos(a + 1.3) * pl, qy + Math.sin(a + 1.3) * pl); g.stroke(); } } }
          if (hash2(x, y, 66) > 0.7) for (let k = 0; k < 4; k++) { g.fillStyle = k % 2 ? 'rgba(150,96,40,0.6)' : 'rgba(110,80,40,0.55)'; g.beginPath(); g.ellipse(bx + hash2(x, k, 67) * ts, by + hash2(k, y, 68) * ts, ts * 0.04, ts * 0.025, k, 0, 7); g.fill(); }
        }
        const dcr = w.decor[i];
        if (dcr && sh < 0.6 && (!LOOK?.noFlowers || (dcr === 4 && !(LOOK.snow > 0.6)))) { // wildflowers: yarrow, harebell, buttercup clusters; tall-grass clumps
          const cols = [null, '#F2F0E6', '#B9A0D6', '#E8D9A0', null][dcr];
          const cx = bx + hash2(x, y, 71) * ts * 0.6 + ts * 0.2, cy = by + hash2(y, x, 72) * ts * 0.6 + ts * 0.2;
          if (dcr === 4) { for (let k = 0; k < 9; k++) { const a = -1.57 + (k - 4) * 0.16; g.strokeStyle = k % 3 ? sw('#4f6a28') : sw('#93a855'); g.lineWidth = Math.max(1, ts * 0.03); g.beginPath(); g.moveTo(cx + (k - 4) * ts * 0.02, cy + ts * 0.1); g.quadraticCurveTo(cx + Math.cos(a) * ts * 0.2, cy + Math.sin(a) * ts * 0.25, cx + Math.cos(a) * ts * 0.34, cy + Math.sin(a) * ts * 0.4); g.stroke(); } }
          else for (let k = 0; k < 6; k++) { const fx = cx + (hash2(x * 9 + k, y, 73) - 0.5) * ts * 0.4, fy = cy + (hash2(x, y * 9 + k, 74) - 0.5) * ts * 0.35; g.strokeStyle = 'rgba(50,80,30,0.7)'; g.lineWidth = 1; g.beginPath(); g.moveTo(fx, fy); g.lineTo(fx, fy + ts * 0.1); g.stroke(); g.fillStyle = cols; g.beginPath(); g.arc(fx, fy, ts * (dcr === 1 ? 0.035 : 0.04), 0, 7); g.fill(); if (dcr !== 1) { g.fillStyle = 'rgba(80,60,20,0.6)'; g.fillRect(fx - 0.5, fy - 0.5, 1, 1); } }
        }
      }
      // v0.4 ground life (baked, zero per-frame cost): meadow flower drifts, low undergrowth at wood edges,
      // leaf / needle litter by species, scattered stones, fallen branches, mushrooms in deep shade
      if (!blocked && (t === T.GRASS || t === T.LUSH) && sd > 3.3 && path < 1) {
        const hv = hash2(x, y, 101);
        const drift = valueNoise(x * 0.16, y * 0.16, seed + 102);
        if (sh < 0.4 && drift > 0.52 && !LOOK?.noFlowers) { const nF = Math.floor((drift - 0.52) * 20); const pal = drift > 0.66 ? ['#E8D9A0', '#F7E27A', '#F2F0E6'] : ['#B9A0D6', '#D98AA0', '#B9A0D6'];
          for (let k = 0; k < nF; k++) { const fx = bx + hash2(x * 13 + k, y, 103) * ts, fy = by + hash2(x, y * 13 + k, 104) * ts; g.fillStyle = 'rgba(40,64,24,0.6)'; g.fillRect(fx, fy, 1, ts * 0.07); g.fillStyle = pal[k % 3]; g.beginPath(); g.arc(fx, fy, Math.max(1, ts * 0.03), 0, 7); g.fill(); } }
        if (((sh > 0.08 && sh < 0.7 && hv > 0.7) || hv > 0.975) && !(hash2(x, y, 94) < (LOOK?.snow || 0) * 0.7)) { // undergrowth: low leafy clump (bramble / young sapling)
          const cx = bx + ts * (0.25 + hash2(x, y, 105) * 0.5), cy = by + ts * (0.3 + hash2(y, x, 106) * 0.5), r = ts * (0.16 + hash2(x, y, 107) * 0.1);
          g.fillStyle = 'rgba(14,24,10,0.35)'; g.beginPath(); g.ellipse(cx + r * 0.3, cy + r * 0.35, r * 1.1, r * 0.6, 0, 0, 7); g.fill();
          for (let k = 0; k < 14; k++) { const a = hash2(x * 3 + k, y, 108) * 6.28, d = hash2(x, y * 3 + k, 109) * r; const lx = Math.cos(a) * d, ly = Math.sin(a) * d * 0.85; const lit = (-lx - ly) / (r * 1.4) + 0.5;
            g.fillStyle = lit > 0.62 ? sw('rgba(126,160,72,0.95)') : lit > 0.38 ? sw('rgba(66,100,40,0.95)') : sw('rgba(34,58,24,0.95)'); g.beginPath(); g.ellipse(cx + lx, cy + ly, ts * 0.06, ts * 0.04, a, 0, 7); g.fill(); } }
        if (sh > 0.25) { // litter by the species overhead
          let pine = 0, broad = 0; for (let oy = -2; oy <= 2; oy++) for (let ox = -2; ox <= 2; ox++) { const tt = w.inb(x + ox, y + oy) && w.thing(x + ox, y + oy); if (tt && tt.kind === K.TREE) { if (tt.variant === 1) pine++; else broad++; } }
          const nL = Math.floor(sh * 7);
          for (let k = 0; k < nL; k++) { const lx = bx + hash2(x * 17 + k, y, 110) * ts, ly = by + hash2(x, y * 17 + k, 111) * ts, a = hash2(k, x * y, 112) * 3.14;
            if (pine > broad || sh > 0.45) { g.strokeStyle = k % 2 ? 'rgba(120,78,42,0.55)' : 'rgba(150,104,58,0.5)'; g.lineWidth = 1; g.beginPath(); g.moveTo(lx, ly); g.lineTo(lx + Math.cos(a) * ts * 0.09, ly + Math.sin(a) * ts * 0.09); g.stroke(); }
            else { g.fillStyle = ['rgba(170,120,52,0.6)', 'rgba(132,96,44,0.6)', 'rgba(150,140,60,0.55)'][k % 3]; g.beginPath(); g.ellipse(lx, ly, ts * 0.045, ts * 0.026, a, 0, 7); g.fill(); } } }
        if (hv < 0.05) { // scattered stone
          const cx = bx + ts * (0.3 + hash2(x, y, 113) * 0.4), cy = by + ts * (0.3 + hash2(y, x, 114) * 0.4), r = ts * (0.09 + hash2(x, y, 115) * 0.07);
          g.fillStyle = 'rgba(16,22,12,0.4)'; g.beginPath(); g.ellipse(cx + r * 0.35, cy + r * 0.4, r, r * 0.65, 0, 0, 7); g.fill();
          const gr = g.createLinearGradient(cx - r, cy - r, cx + r, cy + r); gr.addColorStop(0, '#B4AE9C'); gr.addColorStop(1, '#47453F'); g.fillStyle = gr; g.beginPath(); g.ellipse(cx, cy, r, r * 0.72, hv * 40, 0, 7); g.fill(); }
        else if (sh > 0.3 && hv > 0.985) { // fallen branch
          const cx = bx + ts * 0.5, cy = by + ts * 0.5, a = hash2(x, y, 116) * 3.14, L = ts * 0.42, dx = Math.cos(a) * L, dy = Math.sin(a) * L;
          g.lineCap = 'round'; g.strokeStyle = 'rgba(14,20,10,0.4)'; g.lineWidth = ts * 0.1; g.beginPath(); g.moveTo(cx - dx + 2, cy - dy + 3); g.lineTo(cx + dx + 2, cy + dy + 3); g.stroke();
          g.strokeStyle = '#5A422E'; g.lineWidth = ts * 0.085; g.beginPath(); g.moveTo(cx - dx, cy - dy); g.lineTo(cx + dx, cy + dy); g.stroke();
          g.strokeStyle = 'rgba(200,170,120,0.45)'; g.lineWidth = ts * 0.025; g.beginPath(); g.moveTo(cx - dx, cy - dy - ts * 0.02); g.lineTo(cx + dx, cy + dy - ts * 0.02); g.stroke();
          g.strokeStyle = '#5A422E'; g.lineWidth = ts * 0.035; g.beginPath(); g.moveTo(cx + dx * 0.3, cy + dy * 0.3); g.lineTo(cx + dx * 0.3 + Math.cos(a + 0.8) * ts * 0.18, cy + dy * 0.3 + Math.sin(a + 0.8) * ts * 0.18); g.stroke(); }
        else if (sh > 0.55 && hv > 0.95) { // mushrooms
          for (let k = 0; k < 3; k++) { const mx = bx + ts * (0.3 + hash2(x + k, y, 117) * 0.4), my = by + ts * (0.3 + hash2(x, y + k, 118) * 0.4); g.fillStyle = '#E6D8B8'; g.fillRect(mx - 0.5, my, 1.2, ts * 0.05); g.fillStyle = k ? '#C8A878' : '#B85A3A'; g.beginPath(); g.ellipse(mx, my, ts * 0.04, ts * 0.025, 0, 3.14, 6.29); g.fill(); } }
      }
      // v0.18 #2: seasonal ground detail (baked into chunks, zero per-frame cost)
      if (!blocked && sd > 2.8) {
        const sn = (LOOK ? LOOK.name : 'Spring').toLowerCase();
        // Spring & summer wildflowers: fuller daisy/buttercup/bluebell/poppy clusters on sunny grass
        if ((t === T.GRASS || t === T.LUSH) && sh < 0.45 && path < 1 && (sn.includes('spring') || sn.includes('summer') || sn.includes('thaw'))) {
          const fh = hash2(x, y, 141);
          if (fh > 0.62) {
            const pal = sn.includes('summer') ? ['#F4C948', '#7FAEE8', '#E67A5A', '#F6F2E4'] : ['#F7F4E8', '#F2D66A', '#B69CE0', '#E8A8C2'];
            const cnt = 3 + ((fh * 10) | 0) % 4;
            for (let k = 0; k < cnt; k++) {
              const fx = bx + ts * (0.14 + hash2(x * 7 + k, y, 142) * 0.72), fy = by + ts * (0.14 + hash2(x, y * 7 + k, 143) * 0.72);
              g.strokeStyle = 'rgba(42,74,26,0.75)'; g.lineWidth = 1; g.beginPath(); g.moveTo(fx, fy); g.lineTo(fx, fy + ts * 0.085); g.stroke();
              const r = Math.max(1.2, ts * 0.038);
              g.fillStyle = pal[(k + x + y) & 3]; g.beginPath(); g.arc(fx, fy, r, 0, 7); g.fill();
              g.fillStyle = '#5a4218'; g.fillRect(fx - 0.5, fy - 0.5, 1.1, 1.1);
            }
          }
        }
        // Autumn fallen leaves: burnt orange, russet, gold, amber across grass/dirt/paths (denser under canopy)
        if ((t === T.GRASS || t === T.LUSH || t === T.DIRT || t === T.MUD) && (sn.includes('turning') || sn.includes('autumn') || sn.includes('frost'))) {
          const lh = hash2(x, y, 145), thresh = sh > 0.12 ? 0.25 : 0.58;
          if (lh > thresh) {
            const pal = ['#C96828', '#A84224', '#DDA334', '#B87A2E', '#964820'];
            const cnt = (sh > 0.2 ? 5 : 3) + ((lh * 10) | 0) % 4;
            for (let k = 0; k < cnt; k++) {
              const lx = bx + ts * (0.1 + hash2(x * 11 + k, y, 146) * 0.8), ly = by + ts * (0.1 + hash2(x, y * 11 + k, 147) * 0.8);
              const a = hash2(k, x * 3 + y, 148) * 3.14, rx = Math.max(1.3, ts * 0.048), ry = rx * 0.56;
              g.fillStyle = 'rgba(28,16,8,0.28)'; g.beginPath(); g.ellipse(lx + 0.7, ly + 0.8, rx, ry, a, 0, 7); g.fill();
              g.fillStyle = pal[(k + x * 3 + y) % pal.length]; g.beginPath(); g.ellipse(lx, ly, rx, ry, a, 0, 7); g.fill();
            }
          }
        }
        // Winter frost / snow sparkle: crisp 4-point crystalline glints on frosted/snowy ground
        if (LOOK && (sn.includes('winter') || LOOK.frost > 0.2 || LOOK.snow > 0.2) && t !== T.DEEP && t !== T.SHALLOW) {
          const wh = hash2(x, y, 151);
          if (wh > 0.52) {
            const cnt = 2 + ((wh * 10) | 0) % 3;
            for (let k = 0; k < cnt; k++) {
              const gx = bx + ts * (0.12 + hash2(x * 13 + k, y, 152) * 0.76), gy = by + ts * (0.12 + hash2(x, y * 13 + k, 153) * 0.76);
              const sp = Math.max(1.4, ts * (0.045 + hash2(x + k, y, 154) * 0.03));
              g.strokeStyle = k % 2 ? 'rgba(244,250,255,0.88)' : 'rgba(182,216,246,0.78)'; g.lineWidth = 1;
              g.beginPath(); g.moveTo(gx - sp, gy); g.lineTo(gx + sp, gy); g.moveTo(gx, gy - sp); g.lineTo(gx, gy + sp); g.stroke();
              g.fillStyle = '#FFFFFF'; g.fillRect(gx - 0.6, gy - 0.6, 1.2, 1.2);
            }
          }
        }
      }
      // reeds along the bank
      if (!blocked && sd > 2.4 && sd < 3.8 && t !== T.DEEP && hash2(x, y, 81) > 0.5) { const cx = bx + hash2(x, y, 82) * ts, cy = by + hash2(y, x, 83) * ts; for (let k = 0; k < 6; k++) { const a = -1.57 + (k - 2.5) * 0.12; g.strokeStyle = k % 2 ? sw('#6d7a3a') : sw('#495a26'); g.lineWidth = Math.max(1, ts * 0.028); g.beginPath(); g.moveTo(cx + (k - 2.5) * ts * 0.025, cy); g.lineTo(cx + Math.cos(a) * ts * 0.4, cy + Math.sin(a) * ts * 0.45); g.stroke(); } g.fillStyle = '#5a3a22'; g.fillRect(cx - ts * 0.02, cy - ts * 0.42, ts * 0.04, ts * 0.1); }
      // bank cobbles (style frame: grey stones lining the stream)
      if (sd > 1.9 && sd < 3.3 && !(hash2(x, y, 96) < (LOOK?.snow || 0) * 0.6)) { const n = 2 + Math.floor(hash2(x, y, 91) * 3); for (let k = 0; k < n; k++) { const cx = bx + hash2(x * 7 + k, y, 92) * ts, cy = by + hash2(x, y * 7 + k, 93) * ts, rr = ts * (0.1 + hash2(k, x + y, 94) * 0.12); g.fillStyle = 'rgba(14,22,20,0.45)'; g.beginPath(); g.ellipse(cx + rr * 0.25, cy + rr * 0.3, rr, rr * 0.7, 0, 0, 7); g.fill(); const gr = g.createLinearGradient(cx - rr, cy - rr, cx + rr, cy + rr); gr.addColorStop(0, P.stone[2]); gr.addColorStop(0.55, P.stone[1]); gr.addColorStop(1, P.stone[0]); g.fillStyle = gr; g.beginPath(); g.ellipse(cx, cy, rr, rr * 0.72, hash2(x, k, 95), 0, 7); g.fill(); if (hash2(k, y, 96) > 0.6) { g.fillStyle = 'rgba(80,110,50,0.6)'; g.beginPath(); g.arc(cx - rr * 0.3, cy - rr * 0.2, rr * 0.35, 0, 7); g.fill(); } } }
      if ((t === T.GRAVEL || t === T.ROUGH) && !blocked) for (let k = 0; k < 4; k++) { const px = bx + hash2(x, y * 3 + k, 8) * ts, py = by + hash2(x * 5 + k, y, 9) * ts, rr = ts * (0.05 + hash2(k, x, 10) * 0.05); g.fillStyle = 'rgba(40,36,30,0.5)'; g.beginPath(); g.ellipse(px + 1, py + 1, rr, rr * 0.7, 0, 0, 7); g.fill(); g.fillStyle = k % 2 ? P.stone[1] : P.stone[2]; g.beginPath(); g.ellipse(px, py, rr, rr * 0.7, 0, 0, 7); g.fill(); }
      if (t === T.ROCK) this.bakeGranite(g, x, y, bx, by, ts);
      if (w.stumps.has(i) && !th0) { const st = this.trees.stump[(x + y) & 1]; g.drawImage(st.canvas, bx, by, ts, ts); }
      if (th0 && th0.kind === K.FIRE) this.bakeFireRing(g, bx, by, ts, x, y);
      if (th0 && (th0.kind === K.WALL || th0.kind === K.DOOR)) this.bakeWall(g, bx, by, ts, { n: isW(x, y - 1), e: isW(x + 1, y), s: isW(x, y + 1), w: isW(x - 1, y) }, th0.kind === K.DOOR);
    }
    // v0.19 #4: small cozy camp clutter (baskets, barrels, drying herbs) along stockpile edges, baked into chunks
    for (let y = ya; y < yb; y++) for (let x = x0; x < x0 + tw; x++) {
      if (!w.inb(x, y)) continue;
      const i = w.idx(x, y), t = w.terrain[i];
      if (w.zone[i] !== 0 || w.thingAt[i] >= 0 || w.roof[i] || t <= T.SHALLOW || t === T.ROCK) continue;
      const adjStock = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([ox, oy]) => w.inb(x + ox, y + oy) && w.zone[w.idx(x + ox, y + oy)] === 1);
      if (!adjStock || hash2(x, y, 161) < 0.72) continue;
      const bx = (x - x0) * ts, by = (y - y0) * ts, cx = bx + ts * (0.28 + hash2(x, y, 162) * 0.44), cy = by + ts * (0.3 + hash2(y, x, 163) * 0.42);
      const kind = ((hash2(x, y, 164) * 3) | 0) % 3, OL = 'rgba(26,18,10,0.82)';
      g.fillStyle = 'rgba(14,20,10,0.34)'; g.beginPath(); g.ellipse(cx + ts * 0.03, cy + ts * 0.1, ts * 0.2, ts * 0.1, 0, 0, 7); g.fill();
      if (kind === 0) { // woven wicker basket
        const r = ts * 0.17;
        g.fillStyle = '#b68c4e'; g.beginPath(); g.ellipse(cx, cy, r, r * 0.78, 0, 0, 7); g.fill();
        g.fillStyle = '#6e4e26'; g.beginPath(); g.ellipse(cx, cy - r * 0.16, r * 0.7, r * 0.45, 0, 0, 7); g.fill();
        g.strokeStyle = '#8a6432'; g.lineWidth = 1; g.beginPath(); g.moveTo(cx - r * 0.85, cy + r * 0.15); g.lineTo(cx + r * 0.85, cy + r * 0.15); g.stroke();
        g.strokeStyle = OL; g.lineWidth = Math.max(1, ts * 0.025); g.beginPath(); g.ellipse(cx, cy, r, r * 0.78, 0, 0, 7); g.stroke();
      } else if (kind === 1) { // banded wooden barrel
        const rw = ts * 0.15, rh = ts * 0.22;
        g.fillStyle = '#8c5e32'; g.beginPath(); g.roundRect(cx - rw, cy - rh * 0.65, rw * 2, rh * 1.3, ts * 0.06); g.fill();
        g.fillStyle = '#3c3e42'; g.fillRect(cx - rw, cy - rh * 0.22, rw * 2, Math.max(1.2, ts * 0.035)); g.fillRect(cx - rw, cy + rh * 0.22, rw * 2, Math.max(1.2, ts * 0.035));
        g.fillStyle = '#b8864c'; g.beginPath(); g.ellipse(cx, cy - rh * 0.56, rw * 0.92, rw * 0.45, 0, 0, 7); g.fill();
        g.strokeStyle = OL; g.lineWidth = Math.max(1, ts * 0.025); g.beginPath(); g.roundRect(cx - rw, cy - rh * 0.65, rw * 2, rh * 1.3, ts * 0.06); g.stroke();
      } else { // small drying-herb rack with hanging sage & lavender bundles
        const hw = ts * 0.22, hh = ts * 0.2;
        g.strokeStyle = '#6c4824'; g.lineWidth = Math.max(1.2, ts * 0.035); g.lineCap = 'round';
        g.beginPath(); g.moveTo(cx - hw, cy + hh * 0.5); g.lineTo(cx - hw * 0.7, cy - hh * 0.6); g.lineTo(cx + hw * 0.7, cy - hh * 0.6); g.lineTo(cx + hw, cy + hh * 0.5); g.stroke();
        for (let k = -1; k <= 1; k++) {
          const hx = cx + k * ts * 0.09, hy = cy - hh * 0.52;
          g.fillStyle = k === 0 ? '#9c7eb8' : '#588248';
          g.beginPath(); g.ellipse(hx, hy + ts * 0.1, ts * 0.04, ts * 0.09, 0, 0, 7); g.fill();
        }
      }
    }
    this.bakeCampProps(g, x0, y0, tw, ts, ya, yb);
  }
  // v0.16: two log seats and a woodpile around the first fire (world.start), baked into the chunk ground (decor, not things: no pathing cost).
  // A prop is drawn by the slice that holds its anchor row, in every chunk whose 1-tile margin reaches its column.
  bakeCampProps(g, x0, y0, tw, ts, ya, yb) {
    const st = this.w.start; if (!st) return; const fx = st.x + 0.5, fy = st.y + 0.55;
    for (const [dx, dy, kind, a] of CAMP_PROPS) { const px = fx + dx, py = fy + dy, ax = Math.floor(px), ay = Math.floor(py);
      if (ay < ya || ay >= yb || ax < x0 - 1 || ax >= x0 + tw + 1) continue;
      const X = (px - x0) * ts, Y = (py - y0) * ts; if (kind === 0) POL.logSeat(g, X, Y, ts, a); else POL.woodpile(g, X, Y, ts); }
  }
  // Log wall: cap (top 0.55) + short vertical face (bottom 0.45) where the row below is open (ART-SPEC §0.2)
  bakeWall(g, bx, by, ts, c, door) {
    const face = !c.s, capH = face ? ts * 0.55 : ts, fh = ts - capH;
    const log = (x, y, w, h, horiz, pal) => { const gr = horiz ? g.createLinearGradient(0, y, 0, y + h) : g.createLinearGradient(x, 0, x + w, 0); gr.addColorStop(0, pal[2]); gr.addColorStop(0.35, pal[1]); gr.addColorStop(1, pal[0]); g.fillStyle = gr; g.fillRect(x, y, w, h); g.strokeStyle = 'rgba(40,24,12,0.35)'; g.lineWidth = 1; g.beginPath(); for (let k = 1; k < 3; k++) { if (horiz) { g.moveTo(x + w * (k / 3 + 0.05), y + h * 0.5); g.lineTo(x + w * (k / 3 + 0.2), y + h * 0.5); } else { g.moveTo(x + w * 0.5, y + h * (k / 3)); g.lineTo(x + w * 0.5, y + h * (k / 3 + 0.15)); } } g.stroke(); };
    const end = (cx, cy, r) => { g.fillStyle = '#B08A58'; g.beginPath(); g.arc(cx, cy, r, 0, 7); g.fill(); g.strokeStyle = 'rgba(90,60,30,0.7)'; g.lineWidth = 1; g.beginPath(); g.arc(cx, cy, r * 0.55, 0, 7); g.stroke(); g.strokeStyle = 'rgba(40,24,12,0.6)'; g.beginPath(); g.arc(cx, cy, r, 0, 7); g.stroke(); };
    const horiz = c.e || c.w || !(c.n || c.s);
    if (door && horiz) {
      // v0.17 #6: bake threshold & jambs only; drawDoor animates the swinging leaf live
      g.fillStyle = '#735334'; g.fillRect(bx, by, ts, ts);
      g.fillStyle = '#5c4026'; g.fillRect(bx + ts * 0.12, by + ts * 0.1, ts * 0.76, ts * 0.8);
      g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(bx + ts * 0.12, by + capH * 0.45, ts * 0.76, ts * 0.08);
      g.fillStyle = '#5a3b20'; g.fillRect(bx, by, ts * 0.12, ts); g.fillRect(bx + ts * 0.88, by, ts * 0.12, ts);
      g.fillStyle = 'rgba(232,200,140,0.25)'; g.fillRect(bx, by, ts * 0.12, Math.max(1, ts * 0.04)); g.fillRect(bx + ts * 0.88, by, ts * 0.12, Math.max(1, ts * 0.04));
      return;
    }
    if (door) {
      g.fillStyle = '#735334'; g.fillRect(bx, by, ts, ts);
      g.fillStyle = '#5c4026'; g.fillRect(bx + ts * 0.12, by + ts * 0.12, ts * 0.76, ts * 0.76);
      g.fillStyle = '#5a3b20'; g.fillRect(bx, by, ts, ts * 0.12); g.fillRect(bx, by + ts * 0.88, ts, ts * 0.12);
      return;
    }
    // cap: two parallel logs seen from above, running along the wall
    const pal = ['#5c3d22', '#8C6236', '#C99D63'];
    g.fillStyle = '#3e2a17'; g.fillRect(bx, by, ts, capH);
    if (horiz) { log(bx, by + capH * 0.06, ts, capH * 0.44, true, pal); log(bx, by + capH * 0.5, ts, capH * 0.44, true, pal); }
    if (c.n || c.s || !horiz) { // vertical run: a slimmer pair of logs, with a baked shadow strip east (sun upper-left)
      const ww = ts * 0.36, x0 = bx + ts * 0.14; if (!horiz) { g.fillStyle = 'rgba(16,24,12,0.38)'; g.fillRect(x0 + ww * 2, by, ts * 0.12, capH); }
      if (!horiz) { g.fillStyle = '#3e2a17'; g.fillRect(x0 - 1, by, ww * 2 + 2, capH); }
      log(x0, by, ww, capH, false, pal); log(x0 + ww, by, ww, capH, false, pal);
      if (horiz) { // corner: saddle-notched crossing, horizontal logs ride over the vertical pair
        g.fillStyle = 'rgba(30,18,8,0.45)'; g.fillRect(x0, by + capH * 0.47, ww * 2, capH * 0.06);
        log(bx + (c.w ? 0 : ts * 0.06), by + capH * 0.06, ts - (c.w ? 0 : ts * 0.06) - (c.e ? 0 : ts * 0.06), capH * 0.44, true, pal); log(bx + (c.w ? 0 : ts * 0.06), by + capH * 0.5, ts - (c.w ? 0 : ts * 0.06) - (c.e ? 0 : ts * 0.06), capH * 0.44, true, pal);
        if (!c.w) { end(bx + ts * 0.08, by + capH * 0.28, capH * 0.14); end(bx + ts * 0.08, by + capH * 0.72, capH * 0.14); }
        if (!c.e) { end(bx + ts * 0.92, by + capH * 0.28, capH * 0.14); end(bx + ts * 0.92, by + capH * 0.72, capH * 0.14); }
      }
    }
    if (horiz && !c.w && !c.n && !c.s) end(bx + capH * 0.18, by + capH * 0.5, capH * 0.2);
    if (horiz && !c.e && !c.n && !c.s) end(bx + ts - capH * 0.18, by + capH * 0.5, capH * 0.2);
    if (face) { // face: stacked logs, darker (faces away from the sun), lit lip, log ends at open sides
      const fy = by + capH; const fp = ['#3a2614', '#664427', '#9c7344'];
      for (let k = 0; k < 3; k++) log(bx, fy + k * fh / 3, ts, fh / 3, true, fp);
      g.fillStyle = 'rgba(232,200,140,0.6)'; g.fillRect(bx, fy, ts, Math.max(1, ts * 0.025));
      if (!c.w) for (let k = 0; k < 3; k++) end(bx + fh * 0.12, fy + (k + 0.5) * fh / 3, fh / 9);
      if (!c.e) for (let k = 0; k < 3; k++) end(bx + ts - fh * 0.12, fy + (k + 0.5) * fh / 3, fh / 9);
      g.fillStyle = 'rgba(10,14,8,0.4)'; g.fillRect(bx, by + ts - Math.max(1, ts * 0.04), ts, Math.max(1, ts * 0.04));
    }
    if (LOOK && LOOK.snow) snowWall(g, bx, by, ts, c, door, SNOW_PAL, LOOK.snow, (bx * 7 + by * 13) | 0);
  }
  // hill-top boulders (render-only, no sim effect): big granite domes on interior rock tiles, so the massif reads as a
  // raised boulder hill like style-day rather than a paved patch; also drawn into the far map so the overview keeps them
  bakeGranite(g, x, y, bx, by, ts) {
    const w = this.w, R = (dx, dy) => w.inb(x + dx, y + dy) && w.terrain[w.idx(x + dx, y + dy)] === T.ROCK;
    if (!(R(0, -1) && R(-1, 0) && R(1, 0) && R(0, 1))) return; const hv = hash2(x, y, 141); if (hv > 0.42) return;
    const deep = R(0, -2) && R(0, 2) && R(-2, 0) && R(2, 0); const set = this.hillRocks || this.granite, c = set[Math.floor(hash2(y, x, 142) * set.length)], sc = ts / 64 * (deep ? 1.4 + hv * 1.5 : 0.95 + hv * 1.15);
    g.drawImage(c, bx + ts * (0.5 + (hash2(x, y, 143) - 0.5) * 0.4) - c.width * sc * 0.46, by + ts * (0.55 + (hash2(x, y, 144) - 0.5) * 0.3) - c.height * sc * 0.55, c.width * sc, c.height * sc);
  }
  bakeFireRing(g, bx, by, ts, x, y) {
    const cx = bx + ts / 2, cy = by + ts / 2;
    g.fillStyle = '#2a2018'; g.beginPath(); g.ellipse(cx, cy, ts * 0.3, ts * 0.24, 0, 0, 7); g.fill();
    for (let k = 0; k < 10; k++) { const a = k / 10 * 6.28 + 0.2, rr = ts * (0.085 + hash2(x + k, y, 51) * 0.03); const sx = cx + Math.cos(a) * ts * 0.38, sy = cy + Math.sin(a) * ts * 0.32; g.fillStyle = 'rgba(10,10,8,0.5)'; g.beginPath(); g.ellipse(sx + 1.5, sy + 1.5, rr, rr * 0.8, 0, 0, 7); g.fill(); const gr = g.createLinearGradient(sx - rr, sy - rr, sx + rr, sy + rr); gr.addColorStop(0, P.stone[2]); gr.addColorStop(1, P.stone[0]); g.fillStyle = gr; g.beginPath(); g.ellipse(sx, sy, rr, rr * 0.8, a, 0, 7); g.fill(); }
  }
  // Chunks bake time-sliced in 1-tile strips under a per-frame ms budget (the far map stands in until done),
  // so panning onto new ground never stalls a frame for a whole 512x512 bake.
  chunk(cx, cy) {
    const key = cx + ',' + cy; let e = this.chunks.get(key);
    if (e && !e.stale) { e.used = this.time; return e.c; }
    let pd = this.pending.get(key);
    if (!pd) { if (this.pending.size >= 4) return e ? (e.used = this.time, e.c) : null; const c = document.createElement('canvas'); c.width = c.height = CH * this.TS; pd = { c, row: 0 }; this.pending.set(key, pd); }
    const TS = this.TS, unlimited = !this.warm;
    while (pd.row < CH && (unlimited || this.bakedThisFrame === 0 || performance.now() - this.frameT0 < this.bakeBudget)) {
      this.bake(cx * CH, cy * CH + pd.row, CH, 1, TS, true, false, pd.c.getContext("2d"), pd.row * TS); pd.row += 1; this.bakedThisFrame++;
    }
    if (pd.row < CH) return e ? e.c : null;
    // decor is time-sliced too (2 tile rows per step, incl. the 1-row margins), so a busy chunk can't spike a frame
    if (pd.drow === undefined) pd.drow = cy * CH - 1;
    while (pd.drow < cy * CH + CH + 1 && (unlimited || this.bakedThisFrame === 0 || performance.now() - this.frameT0 < this.bakeBudget)) {
      const yb = Math.min(pd.drow + 2, cy * CH + CH + 1); this.bakeDecor(pd.c.getContext('2d'), cx * CH, cy * CH, CH, CH, TS, pd.drow, yb); pd.drow = yb; this.bakedThisFrame++;
    }
    if (pd.drow < cy * CH + CH + 1) return e ? e.c : null;
    if (this.fogArtD) applyFog(this, this.fogField, pd.c, cx * CH, cy * CH, CH, CH, this.fogArtD);
    this.pending.delete(key); this.chunks.set(key, { c: pd.c, used: this.time, stale: false });
    if (this.chunks.size > this.maxChunks) { let old = null, ou = 1e18; for (const [k, v] of this.chunks) if (v.used < ou) { ou = v.used; old = k; } this.chunks.delete(old); }
    return pd.c;
  }
  processDirty() {
    const d = this.w.dirtyChunks, dt = this.w.dirtyTiles;
    if (d.size) { this.chunks.clear(); this.pending.clear(); d.clear(); dt.clear(); this.farDirty = true; return; }
    if (!dt.size) return;
    this.pending.clear(); // a partly baked chunk may straddle the change: restart it
    // Coalesce changed tiles per cached chunk into one bounding-box patch (+1 tile margin for soft edges).
    const W = this.w.W, H = this.w.H, TS = this.TS; const boxes = new Map();
    for (const i of dt) { const x = i % W, y = (i / W) | 0;
      for (let cy = Math.floor((y - 1) / CH); cy <= Math.floor((y + 1) / CH); cy++) for (let cx = Math.floor((x - 1) / CH); cx <= Math.floor((x + 1) / CH); cx++) {
        const key = cx + ',' + cy; if (!this.chunks.has(key) || this.chunks.get(key).stale) continue; const b = boxes.get(key); if (!b) boxes.set(key, [x, y, x, y, cx, cy]); else { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); } } }
    for (const [key, [ax, ay, bx, by, cx, cy]] of boxes) {
      const x0 = Math.max(cx * CH, ax - 1), y0 = Math.max(cy * CH, ay - 1), x1 = Math.min(cx * CH + CH - 1, bx + 1, W - 1), y1 = Math.min(cy * CH + CH - 1, by + 1, H - 1);
      if (x1 < x0 || y1 < y0) continue;
      const patch = this.bake(x0, y0, x1 - x0 + 1, y1 - y0 + 1, TS, true);
      this.chunks.get(key).c.getContext('2d').drawImage(patch, (x0 - cx * CH) * TS, (y0 - cy * CH) * TS);
    }
    dt.clear(); this.farDirty = true;
  }

  // ================= season look (palette step + snow stage; nearest-first rebake, no markAllDirty) =================
  syncLook(force = false) {
    const st = paletteStep(this.sim.yearDay), sn = snowStageOf(this.sim.snowCover, this._sn >= 0 ? this._sn : 0);
    const D = this.sim.fogD(), fs = fogStage(D, this._fogSt || 0);
    if (!force && this._step === st && this._sn === sn && fs === this._fogSt) return false;
    this._step = st; this._sn = sn; this._fogSt = fs; this.fogArtD = STAGE_D[fs];
    this.look = lookFor(st, sn);
    this.rebuildSprites(this.look);
    if (!force) this.staleLook();
    return true;
  }
  staleLook() {
    for (const e of this.chunks.values()) e.stale = true;
    this.pending.clear(); this.farStale = true; this._roofs = null;
  }
  rebuildSprites(look) {
    const S = this.S, SN = look.snow || 0;
    applyPalette(look); syncRamps(look);
    const trees = makeTrees(S);
    if (look.bare) {
      trees.oak = trees.oak.map((f, i) => bareTree(f, 'oak', S, P.bark, SNOW_PAL, SN, 11 + i));
      trees.birch = trees.birch.map((f, i) => bareTree(f, 'birch', S, P.bark, SNOW_PAL, SN, 31 + i));
    }
    if (SN) {
      trees.pine.forEach((f, i) => snowCap(f.canvas, SNOW_PAL, SN * 0.9, 41 + i));
      trees.stump.forEach((f, i) => snowCap(f.canvas, SNOW_PAL, SN, 51 + i));
    }
    this.trees = trees;
    this.bushV = [0, 1, 2].map(v => makeBush(S, false, v));
    this.bushB = [0, 1].map(v => makeBush(S, true, v));
    if (SN) [...this.bushV, ...this.bushB].forEach((c, i) => snowCap(c, SNOW_PAL, SN * 0.85, 61 + i));
    if (look.noBerries) this.bushB = this.bushV.slice(0, 2);
    this.bush = [this.bushV[0], look.noBerries ? this.bushV[0] : this.bushB[0]];
    this.boulders = [0, 1, 2, 3, 4, 5].map(i => makeBoulder(S, i));
    if (SN) this.boulders.forEach((c, i) => snowCap(c, SNOW_PAL, SN, 71 + i));
    this.granite = [0, 1, 2, 3].map(i => makeGranite(S, i));
    this.hillRocks = [0, 1, 2, 3, 4, 5, 6, 7].map(i => makeHillRock(S, i));
    if (SN) this.hillRocks.forEach((c, i) => snowCap(c, SNOW_PAL, SN, 81 + i));
    this.crops = makeCrops(S);
    const FD = this.fogArtD || 0, SS = this.S;
    if (FD) {
      this.trees.oak = this.trees.oak.map(f => fogTree(f, FD, SS));
      this.trees.birch = this.trees.birch.map(f => fogTree(f, FD, SS));
      this.trees.pine = this.trees.pine.map(f => fogTree(f, FD, SS));
      this.trees.stump = this.trees.stump.map(f => fogTree(f, FD, SS));
      this.bushV = this.bushV.map(c => fogLow(c, FD));
      this.bushB = this.bushB.map(c => fogLow(c, FD));
      this.bush = [this.bushV[0], this.bushB[0] || this.bushV[0]];
      this.boulders = this.boulders.map(c => fogLow(c, FD));
      this.crops = this.crops.map(c => fogLow(c, FD));
    }
    { const tint = (set, fill) => set.map(f => { const c = document.createElement('canvas'); c.width = f.canvas.width; c.height = f.canvas.height; const cg = c.getContext('2d'); cg.drawImage(f.canvas, 0, 0); cg.globalCompositeOperation = 'source-atop'; cg.fillStyle = fill; cg.fillRect(0, 0, c.width, c.height); return { canvas: c, ox: f.ox, oy: f.oy, w: f.w, h: f.h }; });
      const T3 = this.trees; this.treeTints = { warm: { pine: tint(T3.pine, 'rgba(200,170,60,0.10)'), oak: tint(T3.oak, 'rgba(200,170,60,0.10)') }, cool: { pine: tint(T3.pine, 'rgba(40,80,110,0.12)'), oak: tint(T3.oak, 'rgba(40,80,110,0.12)') } }; } // v0.16 #8b: warm / cool stand tints (snow and fog variants included, they are built from the final frames)
    this.canopy = makeCanopyPattern(512, this.trees);
    this.canopyPat = this.g.createPattern(this.canopy, 'repeat');
    this.canopyPat2 = this.g.createPattern(makeCanopyPattern(352, this.trees, true), 'repeat');
  }
  clockHour(h = this.sim.hour) {
    const v = this.sim.seasonVals();
    const rise = v.sunrise, len = v.dayLen;
    let hs = h - rise; if (hs < 0) hs += 24;
    if (hs <= len) return 6 + hs / len * 14;            // daylight → 6..20
    const c = 20 + (hs - len) / (24 - len) * 10;         // night → 20..30
    return c < 24 ? c : c - 24;                          // 20..24 and 0..6
  }

  // ================= grade =================
  ambient(ver = 1) {
    const s = this.sim, h = this.clockHour(), AMB = LV[ver].amb; let a = AMB[0], b = AMB[1];
    for (let i = 0; i < AMB.length - 1; i++) if (h >= AMB[i][0] && h < AMB[i + 1][0]) { a = AMB[i]; b = AMB[i + 1]; break; }
    const t = smooth(0, 1, (h - a[0]) / (b[0] - a[0])); let r = lerp(a[1], b[1], t), g = lerp(a[2], b[2], t), bl = lerp(a[3], b[3], t);
    const wet = clamp(s.weather.rain * 1.1 + s.weather.cloud * 0.35, 0, 1); const night = 1 - s.daylight();
    const nk = AMB[0]; const rr = lerp(RAIN_AMB[0], nk[1], night), rg = lerp(RAIN_AMB[1], nk[2], night), rb = lerp(RAIN_AMB[2], nk[3] + 4, night);
    r = lerp(r, Math.min(r, rr), wet); g = lerp(g, Math.min(g, rg), wet); bl = lerp(bl, Math.min(bl, rb) + 4, wet);
    if (LOOK) {
      const n = 1 - s.daylight(), t = LOOK._tint, nt = LOOK._ntint;
      r *= (t[0] + (nt[0] - t[0]) * n) / 255; g *= (t[1] + (nt[1] - t[1]) * n) / 255; bl *= (t[2] + (nt[2] - t[2]) * n) / 255;
      if (s.snowing) { const SF = Math.min(1, s.weather.rain), sfg = LOOK._sfg; r *= 1 - SF * (1 - sfg[0] / 255); g *= 1 - SF * (1 - sfg[1] / 255); bl *= 1 - SF * (1 - sfg[2] / 255); }
    }
    const D = s.fogD();
    if (D) {
      const fg = [0xEE, 0xF0, 0xF0];
      r *= 1 - D * (1 - fg[0] / 255); g *= 1 - D * (1 - fg[1] / 255); bl *= 1 - D * (1 - fg[2] / 255);
      const n = 1 - s.daylight(), m = (r + g + bl) / 3, q = nightGrey(D, n);
      r = (r + (m - r) * q) * (1 - 0.2 * q); g = (g + (m - g) * q) * (1 - 0.2 * q); bl = (bl + (m - bl) * q) * (1 - 0.2 * q);
    }
    return [r, g, bl];
  }
  golden(ver = 1) { const h = this.clockHour(), D = this.sim.fogD(), w = LV[ver].gold; return (smooth(w[0], w[1], h) * (1 - smooth(w[2], w[3], h)) + smooth(5.4, 6.3, h) * (1 - smooth(6.8, 7.8, h))) * (1 - this.sim.weather.cloud * 0.7) * (1 - 0.5 * D); }

  // v0.20 #3: seasonal life, render-only and deterministic (hash of index + time; no sim RNG, no saves).
  //  - Autumn: up to 14 small leaves drifting down across the view, swaying as they fall, tumbling (width oscillates).
  //  - Winter / cold snaps: a faint breath puff from each awake colonist outdoors when the air is below 3 C.
  drawSeasonLife(g, x0, y0, x1, y1) {
    const s = this.sim, Z = this.cam.zoom, tm = this.time, vis = this.vision;
    const sn = (LOOK ? LOOK.name : 'Spring').toLowerCase();
    if ((sn.includes('autumn') || sn.includes('turning')) && s.weather.rain < 0.3 && !(s.snowCover > 0.3)) {
      const cols = ['#c8702e', '#d8a23a', '#a8482a', '#c9b04a'];
      const spanX = x1 - x0 + 2, spanY = y1 - y0 + 2, N = 14;
      for (let i = 0; i < N; i++) {
        const h1 = hash2(i, 3, 911), h2 = hash2(i, 7, 913), h3 = hash2(i, 11, 917);
        const speed = 0.55 + h3 * 0.35; // tiles per second downward
        const fall = (tm * speed + h2 * spanY) % spanY;
        const wx = x0 - 1 + ((h1 * spanX + tm * (0.25 + h2 * 0.3) + Math.sin(tm * 1.3 + i) * 0.6) % spanX + spanX) % spanX;
        const wy = y0 - 1 + fall;
        if (vis.enabled && vis.at(wx, wy) < 0.3) continue;
        const [sx, sy] = this.toScreen(wx, wy);
        const r = Math.max(1.6, Z * 0.075), tumble = Math.abs(Math.cos(tm * 2.2 + i * 1.7));
        g.save(); g.translate(sx, sy); g.rotate(tm * (0.8 + h1) + i);
        g.globalAlpha = 0.85; g.fillStyle = cols[i % 4];
        g.beginPath(); g.ellipse(0, 0, r * (0.35 + 0.65 * tumble), r * 0.55, 0, 0, 7); g.fill();
        g.strokeStyle = 'rgba(60,30,12,0.55)'; g.lineWidth = Math.max(0.7, r * 0.18); g.stroke();
        g.restore();
      }
      g.globalAlpha = 1;
    }
    const cold = s.outdoorTemp() < 3;
    if (cold) {
      const w = this.w;
      for (const p of s.pawns) {
        if (p.dead || p.asleep || p.downed) continue;
        const px = lerp(p.px ?? p.x, p.x, 1), py = lerp(p.py ?? p.y, p.y, 1);
        if (w.roof[w.idx(p.tx, p.ty)]) continue;
        if (vis.enabled && vis.at(px + 0.5, py + 0.5) < 0.3) continue;
        const pid = typeof p.id === 'number' ? p.id : 0;
        const cyc = (tm * 0.42 + pid * 0.37) % 1; if (cyc > 0.6) continue; // a breath every ~2.4 s, visible for ~1.4 s
        const u = cyc / 0.6, dir = p.dir || 'S';
        const k = Math.max(Z, 30) / this.S;
        const [sx, sy] = this.toScreen(px + 0.5, py + 0.5);
        // mouth: sprite row ~40 -> about 0.36 tile above the tile centre
        const mx = sx + (dir === 'E' ? 9 : dir === 'W' ? -9 : 0) * k, my = sy + Z * 0.3 - 42 * k;
        const dx = dir === 'E' ? 1 : dir === 'W' ? -1 : dir === 'N' ? 0.25 : 0.55;
        for (let j = 0; j < 3; j++) {
          const uu = u - j * 0.14; if (uu <= 0) continue;
          const bx = mx + dx * uu * 16 * k, by = my - uu * 9 * k - j * 1.5 * k;
          const r = (2.8 + uu * 6.4) * k * (1 - j * 0.15);
          g.fillStyle = `rgba(244,248,252,${(0.78 * (1 - uu * 0.8)).toFixed(3)})`;
          g.beginPath(); g.arc(bx, by, r, 0, 7); g.fill();
        }
      }
    }
  }

  // ================= frame =================
  frame(dt, alpha) {
    const t0 = performance.now(); this.frameT0 = t0; this.time += dt; this.bakedThisFrame = 0; this.syncLook(); this.processDirty();
    this.sound.update(dt, alpha); this.vision.update(dt, alpha); this.notice.update(dt); this.stats.vis = this.vision.cost;
    // smoke drifts once per frame (v0.9 fix: it used to age inside drawFire, so 2 fires = 2x speed and none = frozen); fires only emit
    for (const p of this.smoke) { p.age += dt; p.y -= dt * 0.55; p.x += dt * this.sim.wind * 0.35; } this.smoke = this.smoke.filter(p => p.age < p.life);
    if (this.vel.x || this.vel.y) { this.cam.x += this.vel.x; this.cam.y += this.vel.y; const f = Math.pow(0.92, dt * 60); this.vel.x *= f; this.vel.y *= f; if (Math.hypot(this.vel.x, this.vel.y) < 0.004) this.vel.x = this.vel.y = 0; this.clampCam(); }
    this.updateOrigin();
    const g = this.g, w = this.w, Z = this.cam.zoom, sc = this.scale;
    g.setTransform(sc, 0, 0, sc, 0, 0); g.imageSmoothingEnabled = true; g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
    const [wx0, wy0] = this.toWorld(0, 0), [wx1, wy1] = this.toWorld(this.vw, this.vh);
    const x0 = Math.max(0, Math.floor(wx0) - 2), y0 = Math.max(0, Math.floor(wy0) - 2), x1 = Math.min(w.W - 1, Math.ceil(wx1) + 2), y1 = Math.min(w.H - 1, Math.ceil(wy1) + 3);
    this.drawBorder(g);
    if (this.farStale) { this.far = this.bake(0, 0, w.W, w.H, 6, false); this.farStale = false; this.farDirty = false; this.farAt = this.time; }
    else if (!this.far || (this.farDirty && Z < 14 && this.time - (this.farAt || 0) > 2)) { this.far = this.bake(0, 0, w.W, w.H, 6, false); this.farDirty = false; this.farAt = this.time; }
    const [fx, fy] = this.toScreen(0, 0);
    if (Z < 14) g.drawImage(this.far, fx, fy, w.W * Z, w.H * Z);
    else {
      let n = 0;
      for (let cy = Math.floor(y0 / CH); cy <= Math.floor(y1 / CH); cy++) for (let cx = Math.floor(x0 / CH); cx <= Math.floor(x1 / CH); cx++) {
        const c = this.chunk(cx, cy); const [sx, sy] = this.toScreen(cx * CH, cy * CH);
        if (c) { g.drawImage(c, sx, sy, CH * Z + 0.6, CH * Z + 0.6); n++; } else g.drawImage(this.far, cx * CH * 6, cy * CH * 6, CH * 6, CH * 6, sx, sy, CH * Z, CH * Z);
      }
      this.stats.chunks = n; this.warm = true;
    }
    { // soft shade where the clearing meets the outer wood (only the visible edges; a few small gradient rects)
      const [ax, ay] = this.toScreen(0, 0), [bx2, by2] = this.toScreen(w.W, w.H), d = Z * 1.6;
      const band = (x, y, ww, hh, gx0, gy0, gx1, gy1) => { const gr = g.createLinearGradient(gx0, gy0, gx1, gy1); gr.addColorStop(0, 'rgba(10,18,10,0.5)'); gr.addColorStop(1, 'rgba(10,18,10,0)'); g.fillStyle = gr; g.fillRect(x, y, ww, hh); };
      if (ax > -d) band(ax, ay, d, by2 - ay, ax, 0, ax + d, 0); if (bx2 < this.vw + d) band(bx2 - d, ay, d, by2 - ay, bx2, 0, bx2 - d, 0);
      if (ay > -d) band(ax, ay, bx2 - ax, d, 0, ay, 0, ay + d); if (by2 < this.vh + d) band(ax, by2 - d, bx2 - ax, d, 0, by2, 0, by2 - d);
    }
    this.drawWaterFx(g, x0, y0, x1, y1);
    this.drawStockpiles(g, x0, y0, x1, y1);
    { const D = this.sim.fogD(); if (D > 0 && !this.sim.snowing && this.sim.weather.rain < 0.1) drawWisps(this, g, dt, D); }
    this.drawObjects(g, x0, y0, x1, y1, alpha, dt);
    this.drawRoofs(g);
    this.drawWildlife(g, dt, x0, y0, x1, y1);
    this.drawSeasonLife(g, x0, y0, x1, y1); // v0.20 #3: autumn drifting leaves + winter breath puffs (before the veil, so never-seen land stays veiled)
    this.vision.drawVeil(g); this.vision.drawLandmarks(g); // never-seen land: veil + landmarks, lit by the composite below (v0.5.2)
    this.drawLight(g);
    this.drawThreats(g); // v0.10: wolf eye-shine + hostile ring, after the grade (art/animals.md §3)
    this.drawEmissive(g); // v0.11: a lit hearth mouth
    this.sound.draw(g); this.notice.draw(g, alpha);
    this.drawRain(g, dt);
    this.drawFlies(g, dt, x0, y0, x1, y1);
    this.drawUIWorld(g, x0, y0, x1, y1);
    this.drawLabels(g, alpha);
    this.drawOverlay(g);
    this.stats.frameMs = performance.now() - t0;
  }
  drawBorder(g) { // endless wood past the map edge
    const Z = this.cam.zoom, [ax, ay] = this.toScreen(0, 0), [bx, by] = this.toScreen(this.w.W, this.w.H);
    // overview (Z < 14, URL zoom only): a unique, non-repeating baked ring of forest, built lazily over a few frames
    if (Z < 14) { const ring = this.edgeRing(); if (ring && ring.done) { const M = ring.M, [rx, ry] = this.toScreen(-M, -M), rw = (this.w.W + 2 * M) * Z, rh = (this.w.H + 2 * M) * Z;
      if (rx <= 0 && ry <= 0 && rx + rw >= this.vw && ry + rh >= this.vh) { g.drawImage(ring.c, rx, ry, rw, rh); return; } } }
    const m = new DOMMatrix([Z / 32, 0, 0, Z / 32, ax, ay]); this.canopyPat.setTransform(m); g.fillStyle = this.canopyPat;
    const strips = (f) => { if (ay > 0) f(0, 0, this.vw, ay + 1); if (by < this.vh) f(0, by - 1, this.vw, this.vh - by + 1); if (ax > 0) f(0, Math.max(0, ay), ax + 1, Math.min(this.vh, by) - Math.max(0, ay)); if (bx < this.vw) f(bx - 1, Math.max(0, ay), this.vw - bx + 1, Math.min(this.vh, by) - Math.max(0, ay)); };
    strips((x, y, w, h) => g.fillRect(x, y, w, h));
    // second sparse layer with a different period (11 tiles vs 16) so the repeat doesn't line up
    const m2 = new DOMMatrix([Z / 32, 0, 0, Z / 32, ax + Z * 5.3, ay + Z * 2.7]); this.canopyPat2.setTransform(m2); g.fillStyle = this.canopyPat2; strips((x, y, w, h) => g.fillRect(x, y, w, h));
  }
  edgeRing() {
    const w = this.w; let r = this._ring; const ts = 6, M = 40;
    if (!r) { const c = document.createElement('canvas'); c.width = (w.W + 2 * M) * ts; c.height = (w.H + 2 * M) * ts; const g = c.getContext('2d'); g.fillStyle = '#2c4220'; g.fillRect(0, 0, c.width, c.height); r = this._ring = { c, g, M, row: -M, done: false }; }
    if (r.done) return r; const t0 = performance.now(), g = r.g, seed = w.seed, k = ts * 0.9 / 64;
    while (r.row < w.H + M && performance.now() - t0 < 4) { const y = r.row++;
      for (let x = -M; x < w.W + M; x++) { if (x >= 0 && x < w.W && y >= 0 && y < w.H) continue;
        const dens = valueNoise(x * 0.09, y * 0.09, seed + 201), hv = hash2(x, y, 202); if (hv > 0.45 + dens * 0.55) continue; // clearings where density is low
        const sp = valueNoise(x * 0.05 + 40, y * 0.05, seed + 203), set = sp > 0.55 ? this.trees.pine : sp < 0.3 && hv < 0.3 ? this.trees.birch : this.trees.oak;
        const f = set[Math.floor(hash2(y, x, 204) * set.length)], sc = k * (0.85 + hash2(x, y, 205) * 0.35), px = (x + M + 0.5 + (hash2(x, y, 206) - 0.5) * 0.6) * ts, py = (y + M + 0.85) * ts;
        g.drawImage(f.canvas, px - f.ox * sc, py - f.oy * sc, f.w * sc, f.h * sc); } }
    if (r.row >= w.H + M) { // deeper woods get darker away from the clearing
      const c = r.c, gr = g.createRadialGradient(c.width / 2, c.height / 2, c.width * 0.3, c.width / 2, c.height / 2, c.width * 0.72); gr.addColorStop(0, 'rgba(10,18,12,0)'); gr.addColorStop(1, 'rgba(10,18,12,0.55)'); g.fillStyle = gr; g.fillRect(0, 0, c.width, c.height); r.done = true; }
    return r;
  }

  drawWaterFx(g, x0, y0, x1, y1) {
    const w = this.w, Z = this.cam.zoom, s = this.sim, tm = this.time; const dl = s.daylight();
    // sparkles (cap 24) and rain puddles on bare ground (cap 12)
    g.lineCap = 'round'; g.lineWidth = Math.max(1, Z * 0.035); g.beginPath(); let n = 0;
    for (let y = y0; y <= y1 && n < 24; y++) for (let x = x0; x <= x1 && n < 24; x++) {
      if (w.sd[w.idx(x, y)] > 2.3) continue; const ph = hash2(x, y, 3) * 6.28, k = Math.sin(tm * 1.4 + ph); if (k < 0.55 || hash2(x, y, 6) < 0.55) continue; n++;
      const [sx, sy] = this.toScreen(x + hash2(x, y, 4) * 0.7, y + 0.2 + ((tm * 0.22 + hash2(x, y, 5)) % 1) * 0.6); g.moveTo(sx, sy); g.lineTo(sx + Z * 0.22 * k, sy);
    }
    g.strokeStyle = `rgba(${lerp(190, 214, dl) | 0},${lerp(206, 236, dl) | 0},${lerp(240, 226, dl) | 0},${0.25 + dl * 0.3})`; g.stroke(); // v0.16 #9d: moonlit glints at night
    this.drawWaterSky(g, x0, y0, x1, y1, dl); this.drawFlowStreaks(g, x0, y0, x1, y1, dl); this.drawShoreRipples(g, x0, y0, x1, y1, dl); this.drawJumpingFish(g, x0, y0, x1, y1, dl);
    const wet = s.wetness; if (wet > 0.08) { let c = 0;
      for (let y = y0; y <= y1 && c < 12; y++) for (let x = x0; x <= x1 && c < 12; x++) { const i = w.idx(x, y), t = w.terrain[i]; if (!(t === T.DIRT || t === T.MUD || w.path[i] || w.zone[i] === 2) || w.roof[i] || w.thingAt[i] >= 0 || hash2(x, y, 33) < 0.72) continue; c++;
        const [sx, sy] = this.toScreen(x + 0.5, y + 0.5); const rx = Z * (0.25 + hash2(x, y, 34) * 0.25) * Math.min(1, wet * 1.6), ry = rx * 0.55;
        g.fillStyle = `rgba(40,52,52,${wet * 0.35})`; g.beginPath(); g.ellipse(sx + 1, sy + 1, rx, ry, 0, 0, 7); g.fill();
        g.fillStyle = `rgba(${lerp(52, 150, dl) | 0},${lerp(62, 176, dl) | 0},${lerp(74, 184, dl) | 0},${wet * (0.4 + dl * 0.2)})`; g.beginPath(); g.ellipse(sx, sy, rx * 0.9, ry * 0.85, 0, 0, 7); g.fill();
        g.fillStyle = `rgba(220,232,236,${wet * 0.35 * dl})`; g.beginPath(); g.ellipse(sx - rx * 0.3, sy - ry * 0.3, rx * 0.35, ry * 0.25, 0, 0, 7); g.fill(); }
    }
    if (s.weather.rain > 0.15) { g.strokeStyle = 'rgba(210,230,236,0.4)'; g.lineWidth = 1; g.beginPath(); const nr = Math.min(20, Math.floor(s.weather.rain * 24)); let c = 0;
      for (let i = 0; i < 60 && c < nr; i++) { const x = x0 + Math.floor(Math.random() * (x1 - x0 + 1)), y = y0 + Math.floor(Math.random() * (y1 - y0 + 1)); if (w.sd[w.idx(x, y)] > 2.3) continue; c++; const [sx, sy] = this.toScreen(x + Math.random(), y + Math.random()); const r = Z * (0.05 + Math.random() * 0.12); g.moveTo(sx + r, sy); g.ellipse(sx, sy, r, r * 0.6, 0, 0, 7); }
      g.stroke(); }
  }
  // v0.16 #9a: one soft-light fill over the explored river tiles in view, tinted by the current ambient key, so dusk water takes the sky
  drawWaterSky(g, x0, y0, x1, y1, dl) {
    const w = this.w, Z = this.cam.zoom, v = this.vision, SS = v.SS, on = v.enabled; let n = 0;
    g.beginPath();
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { if (!w.inb(x, y)) continue; const i = w.idx(x, y), t = w.terrain[i]; if (t !== T.DEEP && t !== T.SHALLOW) continue; if (on && !(SS[i] > 0.5)) continue; const [sx, sy] = this.toScreen(x, y); g.rect(sx, sy, Z + 0.5, Z + 0.5); n++; }
    if (!n) return; const [r, gg, b] = this.ambient(1);
    g.globalCompositeOperation = 'soft-light'; g.fillStyle = `rgba(${Math.min(255, r * 1.15) | 0},${Math.min(255, gg * 1.15) | 0},${Math.min(255, b * 1.15) | 0},0.18)`; g.fill(); g.globalCompositeOperation = 'source-over';
  }
  // v0.16 #9b: up to 10 thin flow streaks on the deep channel, drifting along the stream (rotated gradient of the bank distance), one stroke
  drawFlowStreaks(g, x0, y0, x1, y1, dl) {
    const w = this.w, Z = this.cam.zoom, tm = this.time, v = this.vision, SS = v.SS, on = v.enabled, sd = w.sd, W = w.W; let n = 0;
    g.lineCap = 'round'; g.lineWidth = Math.max(1, Z * 0.025); g.strokeStyle = `rgba(220,240,236,${0.14 * dl + 0.06})`; g.beginPath();
    for (let y = y0; y <= y1 && n < 10; y++) for (let x = x0; x <= x1 && n < 10; x++) {
      if (!w.inb(x, y) || x < 1 || y < 1 || x >= W - 1 || y >= w.H - 1) continue; const i = y * W + x; if (sd[i] >= 1.6 || hash2(x, y, 36) > 0.22) continue; if (on && !(SS[i] > 0.5)) continue;
      const gx = sd[i + 1] - sd[i - 1], gy = sd[i + W] - sd[i - W]; let tx = -gy, ty = gx; const m = Math.hypot(tx, ty); if (m < 1e-3) continue; tx /= m; ty /= m; if (ty < 0 || (ty === 0 && tx < 0)) { tx = -tx; ty = -ty; }
      const p = (tm / 3 + hash2(x, y, 37)) % 1, env = Math.sin(p * Math.PI); if (env < 0.08) continue; n++;
      const len = (0.6 + hash2(x, y, 38) * 0.4) * env, cx = x + 0.2 + hash2(x, y, 39) * 0.6 + tx * (p - 0.5) * 1.2, cy = y + 0.2 + hash2(x, y, 40) * 0.6 + ty * (p - 0.5) * 1.2;
      const [sx, sy] = this.toScreen(cx, cy); g.moveTo(sx - tx * len * Z * 0.5, sy - ty * len * Z * 0.5); g.lineTo(sx + tx * len * Z * 0.5, sy + ty * len * Z * 0.5);
    }
    g.stroke();
  }
  // v0.18 #4a: gentle pulsing shoreline ripples along shallow water bordering the bank (explored tiles only)
  drawShoreRipples(g, x0, y0, x1, y1, dl) {
    if (LOOK && LOOK.ice > 0.5) return; // frozen shore in winter
    const w = this.w, Z = this.cam.zoom, tm = this.time, v = this.vision, SS = v.SS, on = v.enabled, W = w.W; let n = 0;
    g.lineCap = 'round'; g.lineWidth = Math.max(1, Z * 0.028);
    g.strokeStyle = `rgba(222,240,242,${0.14 + dl * 0.16})`; g.beginPath();
    for (let y = y0; y <= y1 && n < 18; y++) for (let x = x0; x <= x1 && n < 18; x++) {
      if (x < 1 || y < 1 || x >= W - 1 || y >= w.H - 1) continue;
      const i = y * W + x; if (w.terrain[i] !== T.SHALLOW || hash2(x, y, 41) > 0.42) continue;
      if (on && !(SS[i] > 0.5)) continue;
      const eLand = w.terrain[i + 1] > T.SHALLOW, wLand = w.terrain[i - 1] > T.SHALLOW;
      if (!eLand && !wLand) continue;
      const dir = eLand ? 1 : -1, p = (tm * 0.42 + hash2(x, y, 42)) % 1, env = Math.sin(p * Math.PI);
      if (env < 0.12) continue; n++;
      const [sx, sy] = this.toScreen(x + 0.5 + dir * (0.18 + p * 0.24), y + 0.25 + hash2(x, y, 43) * 0.5);
      const len = Z * (0.18 + 0.12 * env);
      g.moveTo(sx, sy - len); g.quadraticCurveTo(sx + dir * Z * 0.05 * env, sy, sx, sy + len);
    }
    g.stroke();
  }
  // v0.18 #4b: occasional silver fish leaping in an arc out of explored river tiles with splash rings
  drawJumpingFish(g, x0, y0, x1, y1, dl) {
    if ((LOOK && LOOK.ice > 0.5) || this.cam.zoom < 18) return;
    const w = this.w, Z = this.cam.zoom, tm = this.time, v = this.vision, SS = v.SS, on = v.enabled, W = w.W; let n = 0;
    for (let y = y0; y <= y1 && n < 2; y++) for (let x = x0; x <= x1 && n < 2; x++) {
      if (!w.inb(x, y)) continue; const i = y * W + x, t = w.terrain[i];
      if (t !== T.DEEP && t !== T.SHALLOW) continue;
      if (hash2(x, y, 46) > 0.09) continue;
      if (on && !(SS[i] > 0.5)) continue;
      const u = (tm * 0.55 + hash2(x, y, 47) * 19) % 7.5;
      if (u > 1.25) continue;
      n++;
      const fx0 = x + 0.3 + hash2(x, y, 48) * 0.4, fy0 = y + 0.3 + hash2(x, y, 49) * 0.4;
      const dir = hash2(x, y, 50) > 0.5 ? 1 : -1;
      const [sx0, sy0] = this.toScreen(fx0, fy0);
      if (u < 0.72) {
        const q = u / 0.72, arcX = sx0 + dir * (q - 0.5) * Z * 0.55, arcY = sy0 - Math.sin(q * Math.PI) * Z * 0.48;
        const ang = Math.atan2(-Math.cos(q * Math.PI) * 0.85, dir * 0.55);
        g.save(); g.translate(arcX, arcY); g.rotate(ang);
        const fl = Math.max(3.5, Z * 0.16), fw = fl * 0.38;
        g.fillStyle = '#c8e0ec'; g.beginPath(); g.ellipse(0, 0, fl * 0.55, fw * 0.5, 0, 0, 7); g.fill();
        g.fillStyle = '#5c7f92'; g.beginPath(); g.ellipse(0, -fw * 0.16, fl * 0.48, fw * 0.24, 0, 0, 7); g.fill();
        g.fillStyle = '#9ab8c8'; g.beginPath(); g.moveTo(-fl * 0.45, 0); g.lineTo(-fl * 0.82, -fw * 0.55); g.lineTo(-fl * 0.82, fw * 0.55); g.closePath(); g.fill();
        g.restore();
      }
      if (u > 0.58) {
        const sq = (u - 0.58) / 0.67, ex = sx0 + dir * 0.5 * Z * 0.55, r = Z * (0.06 + sq * 0.28);
        g.strokeStyle = `rgba(224,242,248,${(1 - sq) * (0.35 + dl * 0.35)})`; g.lineWidth = Math.max(1, Z * 0.025);
        g.beginPath(); g.ellipse(ex, sy0, r, r * 0.52, 0, 0, 7); g.stroke();
      }
    }
  }
  drawStockpiles(g, x0, y0, x1, y1) {
    const w = this.w, Z = this.cam.zoom; g.strokeStyle = 'rgba(242,235,221,0.28)'; g.lineWidth = 1; g.setLineDash([3, 3]); g.beginPath();
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { if (w.zone[w.idx(x, y)] !== 1) continue; const [sx, sy] = this.toScreen(x, y);
      if (y === 0 || w.zone[w.idx(x, y - 1)] !== 1) { g.moveTo(sx, sy + 1); g.lineTo(sx + Z, sy + 1); } if (y === w.H - 1 || w.zone[w.idx(x, y + 1)] !== 1) { g.moveTo(sx, sy + Z - 1); g.lineTo(sx + Z, sy + Z - 1); }
      if (x === 0 || w.zone[w.idx(x - 1, y)] !== 1) { g.moveTo(sx + 1, sy); g.lineTo(sx + 1, sy + Z); } if (x === w.W - 1 || w.zone[w.idx(x + 1, y)] !== 1) { g.moveTo(sx + Z - 1, sy); g.lineTo(sx + Z - 1, sy + Z); } }
    g.stroke(); g.setLineDash([]);
  }
  drawSprite(g, f, X, Y, k, flip, skew) { // anchor (f.ox,f.oy) at screen (X,Y)
    const sc = this.scale; g.setTransform(sc * k * flip, 0, sc * k * skew, sc * k, sc * (X - k * flip * f.ox - k * skew * f.oy), sc * (Y - k * f.oy)); g.drawImage(f.canvas, 0, 0);
  }
  // v0.20 perf: the v0.19 herb tuft (shadow, 5 stroked leaves, 3 blossoms) is rasterised once per zoom/growth/variant
  // bucket into a small sprite and blitted with drawImage, instead of ~12 paths + saves per herb per frame.
  herbSprite(Z, gr, h, sc) {
    const gb = Math.round(Math.max(0, Math.min(1, gr)) * 12), zq = Math.round(Z * 2) / 2, hv = h > 0.45 ? 1 : 0, hr = Math.round(h * 8) / 8;
    const key = zq + '|' + gb + '|' + hv + '|' + hr + '|' + sc.toFixed(3);
    const cache = this._herbSprites || (this._herbSprites = new Map());
    let sp = cache.get(key); if (sp) return sp;
    if (cache.size > 400) cache.clear();
    const gq = gb / 12, Zq = zq, s = (0.55 + gq * 0.55) * Zq;
    const pad = s * 0.7 + 3;
    const W = pad * 2, Hh = pad * 2;
    const c = document.createElement('canvas'); c.width = Math.ceil(W * sc); c.height = Math.ceil(Hh * sc);
    const q = c.getContext('2d'); q.setTransform(sc, 0, 0, sc, 0, 0);
    const cx = pad, cy = pad;
    q.fillStyle = 'rgba(18,28,12,0.34)'; q.beginPath(); q.ellipse(cx + Zq * 0.03, cy + Zq * 0.07, s * 0.34, s * 0.14, 0, 0, 7); q.fill();
    const leaves = [-0.95, -0.5, -0.1, 0.3, 0.75];
    for (let li = 0; li < leaves.length; li++) {
      const ang = leaves[li] + (hr - 0.5) * 0.25, len = s * (0.3 + (li % 2) * 0.08);
      q.save(); q.translate(cx, cy); q.rotate(ang);
      q.fillStyle = li % 2 ? '#5a8852' : '#78a66c'; q.strokeStyle = 'rgba(20,34,16,0.72)'; q.lineWidth = Math.max(0.8, Zq * 0.02);
      q.beginPath(); q.ellipse(0, -len * 0.5, s * 0.08, len * 0.52, 0, 0, 7); q.fill(); q.stroke();
      q.restore();
    }
    if (gq >= 0.55) {
      for (let bi = -1; bi <= 1; bi++) {
        const bx = cx + bi * s * 0.15, by = cy - s * (0.3 + (bi === 0 ? 0.1 : 0.02));
        q.fillStyle = (hv || bi !== 0) ? '#b28ce0' : '#ebd070';
        q.beginPath(); q.arc(bx, by, Math.max(1.5, s * 0.075), 0, 7); q.fill();
        q.fillStyle = '#efe2ff'; q.beginPath(); q.arc(bx - s * 0.02, by - s * 0.02, Math.max(0.8, s * 0.03), 0, 7); q.fill();
      }
    }
    sp = { c, ax: pad, ay: pad, w: W, h: Hh };
    cache.set(key, sp); return sp;
  }
  drawObjects(g, x0, y0, x1, y1, alpha, dt) {
    this._openDoors = null;
    const w = this.w, s = this.sim, Z = this.cam.zoom, S = this.S, tm = this.time, sc = this.scale; const k = Z / S;
    this.syncVisitorFrames();
    const pawnsByRow = new Map();
    const pushRow = (p) => { const py = lerp(p.py ?? p.y, p.y, alpha); const row = Math.round(py); if (!pawnsByRow.has(row)) pawnsByRow.set(row, []); pawnsByRow.get(row).push(p); };
    for (const p of s.pawns) pushRow(p);
    if (s.visitors) for (const v of s.visitors.list) if (v.kind !== 'pack' && this.visitorVisible(v)) pushRow(v);
    const corpsesByRow = new Map();
    for (const c of (s.corpses || [])) if (!c.buried && !c.carried) { const row = Math.round(c.fy ?? c.y); if (!corpsesByRow.has(row)) corpsesByRow.set(row, []); corpsesByRow.get(row).push(c); }
    const pitsByRow = new Map();
    for (const gr of (s.graves || [])) if ((gr.dug || 0) > 0 && !this.w.thing(gr.x, gr.y)) { if (!pitsByRow.has(gr.y)) pitsByRow.set(gr.y, []); pitsByRow.get(gr.y).push(gr); }
    const packsByRow = new Map();
    if (s.visitors) for (const v of s.visitors.list) if (v.kind === 'pack' && this.visitorVisible(v)) { const py = lerp(v.py ?? v.y, v.y, alpha), row = Math.round(py); if (!packsByRow.has(row)) packsByRow.set(row, []); packsByRow.get(row).push(v); }
    // v0.10: critters y-sort with trees and pawns by their foot row (they used to draw after everything, over tree crowns)
    const critRow = this.critRow || (this.critRow = new Map()); critRow.clear();
    for (const o of (s.critters ? s.critters.list : [])) { const e = this.sound.cr.get(o.id); if (!e) continue; const row = Math.floor(e.y + 0.16); let a = critRow.get(row); if (!a) critRow.set(row, a = []); a.push(o); }
    const wind = s.wind; let drawn = 0; const tr = this.trees;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const i = w.idx(x, y); const it = w.itemAt[i] >= 0 ? w.items[w.itemAt[i]] : null;
        if (it && it.alive) this.drawItem(g, it, x, y);
        const th = w.thingAt[i] >= 0 ? w.things[w.thingAt[i]] : null; if (!th) continue;
        if ((th.w > 1 || th.h > 1) && (th.x !== x || th.y !== y) && !(x === x0 && th.x < x0 && th.y === y)) continue; // v0.11: multi-tile things draw once, from their anchor (or the first column when the anchor is off-screen)
        if ((th.kind === K.TREE || th.kind === K.BUSH || th.kind === K.BOULDER || th.kind === K.HERB) && this.vision.hidden(x, y)) continue; // fully under the veil, which draws that land
        const [sx, sy] = this.toScreen(th.x, th.y); drawn++;
        switch (th.kind) {
          case K.TREE: {
            const hv = hash2(x, y, 7); const set = th.variant === 1 ? tr.pine : th.variant === 2 ? tr.birch : tr.oak;
            // v0.16 #8: wider size spread (a few veterans tower over the canopy), sunlit forest edge, tint stands by noise (made once at sprite build)
            let nb = 0; for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) if ((ox || oy) && w.inb(x + ox, y + oy)) { const tt = w.thing(x + ox, y + oy); if (tt && tt.kind === K.TREE) nb++; }
            const edge = nb < 3, tn = valueNoise(x * 0.12, y * 0.12, w.seed + 77), tk = th.variant === 2 ? null : edge || tn > 0.66 ? this.treeTints.warm : tn < 0.34 ? this.treeTints.cool : null;
            const gs = (0.62 + th.growth * 0.45) * (0.84 + hash2(y, x, 8) * 0.32 + (th.growth > 0.85 && hash2(x, y, 12) > 0.85 ? 0.12 : 0)) * (edge ? 1.06 : 1); const flip = hv > 0.5 ? 1 : -1;
            const f = (tk ? (th.variant === 1 ? tk.pine : tk.oak) : set)[Math.floor(hv * set.length)];
            const skew = Math.sin(tm * (1.0 + wind * 0.5) + hv * 20) * (0.012 + wind * 0.018);
            this.drawSprite(g, f, sx + Z * (0.5 + (hash2(x, y, 9) - 0.5) * 0.25), sy + Z * (0.82 + (hash2(x, y, 10) - 0.5) * 0.2), k * gs, flip, skew);
            g.setTransform(sc, 0, 0, sc, 0, 0); break; }
          case K.BUSH: { const hv = hash2(x, y, 33), ripe = th.berries > 0.6; const c = ripe ? this.bushB[hv > 0.5 ? 1 : 0] : this.bushV[Math.floor(hv * 3)]; const bs = k * (0.85 + hash2(y, x, 34) * 0.3); const fl = hv * 7 % 1 > 0.5 ? -1 : 1; g.save(); g.translate(sx + Z * 0.5, sy + Z * 0.55); g.scale(fl, 1); g.drawImage(c, -c.width * bs * 0.46, -c.height * bs * 0.46, c.width * bs, c.height * bs); g.restore(); break; }
          case K.BOULDER: { const c = this.boulders[(th.variant + th.x * 3 + th.y * 5) % this.boulders.length]; g.drawImage(c, sx + Z * 0.5 - c.width * k * 0.45, sy + Z * 0.55 - c.height * k * 0.52, c.width * k, c.height * k); break; }
          case K.DOOR: this.drawDoor(g, th, sx, sy, Z, dt); break;
          case K.BED: this.drawBed(g, th, sx, sy, Z); break;
          case K.FIRE: if (th.cook) { drawCookfireBack(g, sx, sy, Z); this.drawFire(g, sx, sy, Z, tm, x, y, dt); drawCookfireFront(g, sx, sy, Z, s.stats.ticks - (th.cooking || -99) < 4); } else this.drawFire(g, sx, sy, Z, tm, x, y, dt); break;
          case K.HEARTH: this.drawHearth(g, th, sx, sy, Z, tm, dt); break;
          case K.BUTCHER: { const paint = (cg, x, y) => { drawButcherBlock(cg, x, y, Z, { used: !!th.used }); drawHideRack(cg, x + Z, y, Z, th.hide ? {} : { hide: null }); }; this.foodSprite('butcher' + (th.used ? 1 : 0) + (th.hide ? 1 : 0), g, sx, sy, Z, 2.2, 1.5, 0.1, 0.4, paint, () => paint(g, sx, sy)); break; } // v0.11 (art/food.md)
          case K.CROP: { if (LOOK && LOOK.fallow) break; const st = th.growth >= 1 ? 3 : th.growth > 0.55 ? 2 : th.growth > 0.2 ? 1 : 0; const c = this.crops[st]; if (th.health < 0.5) g.globalAlpha = 0.6; g.drawImage(c, sx, sy, Z, Z); g.globalAlpha = 1; break; }
          case K.GRAVE: { const gr = (s.graves || []).find(q => q.id === th.graveId) || { race: th.race, dug: 1, name: th.name }; const snow = (s.snowCover || 0) > 0.25; drawGrave(g, gr, sx, sy, Z, snow, true); break; }
          case K.TABLE: POL.drawTable(g, sx, sy, Z); break;
          case K.CHEST: POL.drawChest(g, sx, sy, Z, w.itemAt[w.idx(x, y)] >= 0); break;
          case K.TORCH: POL.drawLantern(g, sx, sy, Z, 1 - s.daylight() > 0.2, tm); break;
          case K.HERB: { // v0.19 #6: wild sage & lavender herb tuft (v0.20: drawn from a cached sprite; same look, far cheaper)
            const gr = th.growth ?? 1, h = hash2(x, y, 79);
            const sp = this.herbSprite(Z, gr, h, this.scale);
            g.drawImage(sp.c, sx + Z * 0.5 - sp.ax, sy + Z * 0.62 - sp.ay, sp.w, sp.h);
            break;
          }
        }
      }
      const pits = pitsByRow.get(y); if (pits) for (const gr of pits) { const [gx, gy] = this.toScreen(gr.x, gr.y); drawGrave(g, gr, gx, gy, Z, (s.snowCover || 0) > 0.25, false); }
      const bodies = corpsesByRow.get(y); if (bodies) for (const c of bodies) this.drawWorldCorpse(g, c);
      const ps = pawnsByRow.get(y); if (ps) for (const p of ps) this.drawPawn(g, p, alpha);
      if (this._openDoors) this.drawOpenDoors(g, y);
      const packs = packsByRow.get(y); if (packs) for (const v of packs) this.drawPack(g, v, alpha);
      const cs = critRow.get(y); if (cs) for (const o of cs) this.sound.drawCritter(g, o);
    }
    this.stats.drawn = drawn;
    // smoke (≤12), lit by the grade
    for (const p of this.smoke) { const [sx, sy] = this.toScreen(p.x, p.y); const r = Z * (0.25 + p.age * 0.5); g.globalAlpha = Math.max(0, 0.5 * (1 - p.age / p.life)); g.drawImage(this.puff, sx - r, sy - r, r * 2, r * 2); }
    g.globalAlpha = 1;
    s.fx = s.fx.filter(f => s.minute - f.t0 < 60);
    for (const f of s.fx) { const age = (s.minute - f.t0) / 60; const [sx, sy] = this.toScreen(f.x + 0.5, f.y + 0.5);
      if (f.type === 'pod') { g.fillStyle = `rgba(255,200,120,${(1 - age) * 0.5})`; g.beginPath(); g.arc(sx, sy, Z * (0.5 + age * 2), 0, 7); g.fill(); g.fillStyle = '#6d7275'; g.fillRect(sx - Z * 0.4, sy - Z * 0.3, Z * 0.8, Z * 0.6); g.fillStyle = '#9aa0a3'; g.fillRect(sx - Z * 0.4, sy - Z * 0.3, Z * 0.8, Z * 0.1); }
      if (f.type === 'fall') { g.fillStyle = `rgba(120,160,70,${(1 - age) * 0.6})`; for (let k2 = 0; k2 < 10; k2++) g.fillRect(sx + Math.cos(k2) * Z * age * 1.5, sy + Math.sin(k2 * 1.7) * Z * age, Z * 0.07, Z * 0.05); } }
  }
  // v0.11 stone hearth (art/food.md): mouth flames + chimney smoke only while someone cooks; no light pool (Colony
  // Systems: the stove gives no light or warmth), just the mouth's own glow redrawn after the grade (drawEmissive)
  // v0.17 #6: animated swinging door leaf (render-only, opens smoothly as colonists or visitors walk through)
  drawDoor(g, th, sx, sy, Z, dt) {
    const w = this.w, s = this.sim;
    const isW = (x, y) => { if (!w.inb(x, y)) return false; const t = w.thing(x, y); return !!t && (t.kind === K.WALL || t.kind === K.DOOR); };
    const horiz = isW(th.x - 1, th.y) || isW(th.x + 1, th.y) || !(isW(th.x, th.y - 1) || isW(th.x, th.y + 1));
    const dcx = th.x + 0.5, dcy = th.y + 0.5;
    let want = 0;
    for (const p of s.pawns) { if (!p.dead && Math.hypot(p.x + 0.5 - dcx, p.y + 0.5 - dcy) < 1.25) { want = 1; break; } }
    if (!want && s.visitors) {
      for (const v of s.visitors.list) { if (!v.dead && !v.gone && v.st !== 'dead' && Math.hypot(v.x - dcx, v.y - dcy) < 1.25) { want = 1; break; } }
    }
    // First sight of a door snaps to its state; after that it swings over ~0.25 s of real time (render clock, so paused views still settle).
    const now = this.time; let e = this._doorOpen.get(th.id);
    if (!e) { e = { v: want, t: now }; this._doorOpen.set(th.id, e); }
    const step = Math.min(0.1, Math.max(0, now - e.t)) * 4.5; e.t = now;
    e.v = Math.abs(want - e.v) <= step ? want : e.v + Math.sign(want - e.v) * step;
    const open = e.v;
    const OL = 'rgba(24,14,6,0.9)';
    // plank leaf drawn in its own frame: origin at the hinge, +x toward the free edge, +y across the leaf thickness
    const leaf = (len, wid, verticalPlanks) => {
      g.fillStyle = 'rgba(10,8,4,0.35)'; g.fillRect(Z * 0.04, Z * 0.05, len, wid); // drop shadow
      g.fillStyle = '#3a2412'; g.fillRect(-Z * 0.02, -Z * 0.03, len + Z * 0.04, wid + Z * 0.06); // dark frame
      const n = 4;
      for (let k = 0; k < n; k++) {
        g.fillStyle = k % 2 ? '#B07C44' : '#C8924F';
        if (verticalPlanks) g.fillRect(k * len / n + len * 0.012, 0, len / n - len * 0.024, wid);
        else g.fillRect(0, k * wid / n + wid * 0.03, len, wid / n - wid * 0.06);
      }
      g.fillStyle = 'rgba(255,226,170,0.28)'; g.fillRect(0, 0, len, Math.max(1, wid * 0.08)); // lit top edge
      g.fillStyle = '#2b2a27';
      if (verticalPlanks) { g.fillRect(0, wid * 0.18, len, Math.max(1.5, wid * 0.09)); g.fillRect(0, wid * 0.74, len, Math.max(1.5, wid * 0.09)); }
      else { g.fillRect(len * 0.18, 0, Math.max(1.5, len * 0.08), wid); g.fillRect(len * 0.74, 0, Math.max(1.5, len * 0.08), wid); }
      g.fillStyle = '#F0CC78'; g.beginPath(); g.arc(len * 0.84, wid * 0.5, Math.max(1.6, Z * 0.045), 0, 7); g.fill();
      g.strokeStyle = OL; g.lineWidth = Math.max(1.2, Z * 0.035); g.strokeRect(0, 0, len, wid);
    };
    if (horiz) {
      // doorway opening spans the tile; jambs at both sides
      const jw = Z * 0.14, x0 = sx + jw, len = Z - 2 * jw;
      g.fillStyle = '#4a3018'; g.fillRect(sx, sy, jw, Z); g.fillRect(sx + Z - jw, sy, jw, Z);
      g.fillStyle = 'rgba(232,200,140,0.35)'; g.fillRect(sx, sy, jw, Math.max(1, Z * 0.04)); g.fillRect(sx + Z - jw, sy, jw, Math.max(1, Z * 0.04));
      if (open < 0.02) {
        g.save(); g.translate(x0, sy + Z * 0.08); leaf(len, Z * 0.84, true); g.restore();
      } else {
        // swings inward (into the room, upward on screen) around the left jamb: seen from above it foreshortens
        // seen from above, a door swung open stands out from the wall: draw the leaf swung outward (south) beside the
        // left jamb, angled, so it reads next to whoever is walking through instead of hiding under them
        // The leaf itself is drawn after the pawns (drawOpenDoors) so the colonist in the doorway doesn't hide it.
        (this._openDoors ||= []).push([th, sx, sy, Z, open]);
        // open doorway floor shadow line
        g.fillStyle = 'rgba(12,8,4,0.25)'; g.fillRect(x0, sy + Z * 0.9, len, Z * 0.08);
      }
    } else {
      const jh = Z * 0.12, y0 = sy + jh, len = Z - 2 * jh;
      g.fillStyle = '#4a3018'; g.fillRect(sx, sy, Z, jh); g.fillRect(sx, sy + Z - jh, Z, jh);
      if (open < 0.02) {
        g.save(); g.translate(sx + Z * 0.3, y0); g.rotate(Math.PI / 2); leaf(len, Z * 0.4, true); g.restore();
      } else {
        // open leaf is drawn after the pawns (drawOpenDoors), like the horizontal door
        (this._openDoors ||= []).push([th, sx, sy, Z, open]);
      }
    }
  }
  // v0.17 fix: open door leaves, drawn after the pawns of the door's row (and, for a leaf swung south, over the row below)
  drawOpenDoors(g, y) {
    const keep = [];
    for (const [th, sx, sy, Z, open] of this._openDoors) {
      if (th.y !== y) { keep.push([th, sx, sy, Z, open]); continue; }
      const w = this.w;
      const isW = (x, yy) => { if (!w.inb(x, yy)) return false; const t = w.thing(x, yy); return !!t && (t.kind === K.WALL || t.kind === K.DOOR); };
      const horiz = isW(th.x - 1, th.y) || isW(th.x + 1, th.y) || !(isW(th.x, th.y - 1) || isW(th.x, th.y + 1));
      const OL = 'rgba(24,14,6,0.9)';
      const leaf = (len, wid) => {
        g.fillStyle = 'rgba(10,8,4,0.35)'; g.fillRect(Z * 0.04, Z * 0.05, len, wid);
        g.fillStyle = '#3a2412'; g.fillRect(-Z * 0.02, -Z * 0.03, len + Z * 0.04, wid + Z * 0.06);
        const n = 4; for (let k = 0; k < n; k++) { g.fillStyle = k % 2 ? '#B07C44' : '#C8924F'; g.fillRect(0, k * wid / n + wid * 0.03, len, wid / n - wid * 0.06); }
        g.fillStyle = 'rgba(255,226,170,0.28)'; g.fillRect(0, 0, len, Math.max(1, wid * 0.08));
        g.fillStyle = '#2b2a27'; g.fillRect(len * 0.18, 0, Math.max(1.5, len * 0.08), wid); g.fillRect(len * 0.74, 0, Math.max(1.5, len * 0.08), wid);
        g.fillStyle = '#F0CC78'; g.beginPath(); g.arc(len * 0.84, wid * 0.5, Math.max(1.6, Z * 0.045), 0, 7); g.fill();
        g.strokeStyle = OL; g.lineWidth = Math.max(1.2, Z * 0.035); g.strokeRect(0, 0, len, wid);
      };
      if (horiz) {
        const jw = Z * 0.14, x0 = sx + jw, len = Z - 2 * jw;
        const ang = open * 1.2, c = Math.cos(ang), sn = Math.sin(ang);
        g.save(); g.translate(x0, sy + Z * 0.5);
        g.transform(-c * 0.8, sn * 0.8, 0, 1, 0, 0); // leaf runs left from the hinge, angled down toward the viewer
        leaf(len, Z * 0.5);
        g.restore();
      } else {
        const jh = Z * 0.12, y0 = sy + jh, len = Z - 2 * jh;
        const ang = open * 1.2, c = Math.cos(ang), sn = Math.sin(ang);
        g.save(); g.translate(sx + Z * 0.5, y0);
        g.transform(0.95, 0.3, 0, 0.8, 0, 0); // leaf runs right (outward) from the hinge, angled slightly down
        leaf(len, Z * 0.5);
        g.restore();
      }
    }
    this._openDoors = keep;
  }
  drawHearth(g, th, sx, sy, Z, tm, dt) {
    const s = this.sim, lit = s.stats.ticks - (th.cooking || -99) < 4;
    this.foodSprite('hearth' + (lit ? 1 : 0), g, sx, sy, Z, 2.1, 1.45, 0.05, 0.35, (cg, x, y) => drawHearth(cg, x, y, Z, 0, { lit: false, food: lit }), () => drawHearth(g, sx, sy, Z, tm, { lit: false, food: lit }));
    const r = lit ? drawHearthFlames(g, sx, sy, Z, tm) : null;
    if (lit) { (this.emissive ||= []).push([r.lx, r.ly]); if (Math.random() < dt * 3.5 && this.smoke.length < 12) this.smoke.push({ x: th.x + 0.33, y: th.y - 0.3, age: 0, life: 2.2 + Math.random() * 1.2 }); }
  }
  // v0.11: the food painters (gradients, many ellipses) cached as bitmaps per zoom; drawn live while the zoom is changing
  // (pinch) so a gesture never re-bakes every frame. Box w x h tiles, the paint origin at (ox, oy) tiles inside it.
  foodSprite(key, g, x, y, Z, w, h, ox, oy, paint, live) {
    const sc = this.scale, zk = Z + ':' + sc; if (this._fzK !== zk) { this._fzK = zk; this._fzT = this.time; (this._fz ||= new Map()).clear(); }
    if (this.time - this._fzT < 0.3) return live();
    let c = this._fz.get(key);
    if (!c) { c = document.createElement('canvas'); c.width = Math.ceil(w * Z * sc); c.height = Math.ceil(h * Z * sc); const cg = c.getContext('2d'); cg.scale(sc, sc); paint(cg, ox * Z, oy * Z); this._fz.set(key, c); }
    g.drawImage(c, x - ox * Z, y - oy * Z, w * Z, h * Z);
  }
  drawEmissive(g) {
    const e = this.emissive; if (!e || !e.length) return; const Z = this.cam.zoom, a = 0.25 + 0.6 * smooth(0.2, 0.7, 1 - this.sim.daylight());
    g.globalCompositeOperation = 'lighter'; g.globalAlpha = a; for (const [x, y] of e) { const R = Z * 0.32; g.drawImage(this.fireGlow, x - R, y - R, R * 2, R * 2); }
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; e.length = 0;
  }
  drawBed(g, th, sx, sy, Z) { // v0.16: a rolled-out bedroll (polishart.bedroll), pillow toward the nearest fire, one of 3 wool palettes
    const own = this.sim.pawns.find(p => p.bed === th); const sleeper = this.sim.pawns.find(p => p.asleep && p.tx === th.x && p.ty === th.y);
    const bd = this._bedDir || (this._bedDir = new WeakMap()); let ent = bd.get(th), dir = ent && ent.dir; // heading toward the nearest living fire within 4.5 tiles (else N); fires change rarely, so re-check every 2 s, not per frame
    if (dir === undefined || this.time - ent.t > 2 || this.time < ent.t) { dir = 'N'; let best = 16;
      for (const t of this.w.things) if (t.alive && t.kind === K.FIRE) { const d = Math.hypot(t.x - th.x, t.y - th.y); if (d < best && d < 4.5) { best = d; dir = Math.abs(t.x - th.x) >= Math.abs(t.y - th.y) ? (t.x < th.x ? 'W' : 'E') : (t.y < th.y ? 'N' : 'S'); } }
      bd.set(th, { dir, t: this.time }); }
    const pal = POL.BEDROLL_KEYS[(hash2(th.x, th.y, 41) * 3) | 0];
    let f = null; const fr = sleeper && this.pawnFrames[sleeper.id];
    if (fr) { if (!fr.sleepBed && sleeper.look) fr.sleepBed = lyingFrame(sleeper.look, 'sleep', this.S, { blanket: false }); f = fr.sleepBed || fr.sleep; } // bed paints its own blanket
    // the rolled bag is painted once per (palette, coat, heading, occupied, zoom) into a small canvas; only the sleeper, blanket and z are drawn live
    const dp = this.scale, Zd = Math.round(Z * dp), coat = own && own.shirt || '', fur = th.fur ? 1 : 0, key = pal + '|' + coat + '|' + dir + '|' + (sleeper ? 1 : 0) + '|' + fur + '|' + Zd;
    const bc = this._bedC || (this._bedC = new Map()); let e = bc.get(key);
    if (!e) { if (bc.size > 48) bc.clear(); const pad = Math.ceil(Zd * 0.2), side = Zd + 2 * pad, c = document.createElement('canvas'); c.width = c.height = side;
      POL.bedroll(c.getContext('2d'), pad, pad, Zd, { dir, pal, occupied: !!sleeper, coat: own && own.shirt, fur: !!fur, stage: 'base' }); e = { c, pad: pad / dp, side: side / dp }; bc.set(key, e); }
    g.drawImage(e.c, sx - e.pad, sy - e.pad, e.side, e.side);
    if (sleeper) POL.bedroll(g, sx, sy, Z, { dir, pal, occupied: true, coat: own && own.shirt, sleepFrame: f, S: this.S, time: this.time, pid: sleeper.id, stage: 'top' });
  }
  drawFire(g, sx, sy, Z, tm, x, y, dt) {
    const s = this.sim; const roofed = this.w.roof[this.w.idx(x, y)]; const smolder = s.weather.rain > 0.3 && !roofed ? 0.5 : 1;
    const cx = sx + Z * 0.5, cy = sy + Z * 0.52;
    g.strokeStyle = '#3a2412'; g.lineWidth = Z * 0.08; g.lineCap = 'round'; g.beginPath(); g.moveTo(cx - Z * 0.2, cy + Z * 0.08); g.lineTo(cx + Z * 0.18, cy - Z * 0.06); g.moveTo(cx - Z * 0.18, cy - Z * 0.06); g.lineTo(cx + Z * 0.2, cy + Z * 0.08); g.stroke();
    g.fillStyle = 'rgba(255,120,40,0.7)'; g.beginPath(); g.ellipse(cx, cy + Z * 0.02, Z * 0.14, Z * 0.07, 0, 0, 7); g.fill();
    const fl = [0, 1, 2].map(k => 0.8 + 0.2 * Math.sin(tm * (8 + k * 1.7) + k * 2.1));
    const flame = (ox, h, wdt, c0, c1) => { g.fillStyle = c0; g.beginPath(); g.moveTo(cx + ox - wdt, cy); g.quadraticCurveTo(cx + ox - wdt * 0.8, cy - h * 0.55, cx + ox + Math.sin(tm * 6 + ox) * wdt * 0.4, cy - h); g.quadraticCurveTo(cx + ox + wdt * 0.8, cy - h * 0.55, cx + ox + wdt, cy); g.fill(); if (c1) { g.fillStyle = c1; g.beginPath(); g.ellipse(cx + ox, cy - h * 0.2, wdt * 0.5, h * 0.28, 0, 0, 7); g.fill(); } };
    flame(-Z * 0.07, Z * 0.36 * fl[0] * smolder, Z * 0.09, '#E8641E', null); flame(Z * 0.07, Z * 0.32 * fl[1] * smolder, Z * 0.085, '#E8641E', null);
    flame(0, Z * 0.48 * fl[2] * smolder, Z * 0.12, '#FFA63E', '#FFE7A8');
    if (Math.random() < dt * (smolder < 1 ? 7 : 3.5) && this.smoke.length < 12) this.smoke.push({ x: x + 0.5, y: y + 0.3, age: 0, life: 2.2 + Math.random() * 1.2 });
    for (let k = 0; k < 4; k++) { const ph = (tm * 0.8 + k * 0.27) % 1; g.fillStyle = `rgba(255,190,90,${(1 - ph) * smolder})`; g.fillRect(cx + Math.sin(k * 3 + tm * 2) * Z * 0.15, cy - Z * (0.25 + ph * 0.9), Math.max(1.2, Z * 0.03), Math.max(1.2, Z * 0.03)); }
  }
  drawItem(g, it, x, y) {
    const Z = this.cam.zoom; const [sx, sy] = this.toScreen(x, y); const cx = sx + Z / 2, cy = sy + Z / 2;
    const n = Math.min(4, 1 + Math.floor(it.count / 15));
    g.fillStyle = 'rgba(20,14,8,0.35)'; g.beginPath(); g.ellipse(cx + Z * 0.05, cy + Z * 0.2, Z * 0.36, Z * 0.13, 0, 0, 7); g.fill();
    if (it.type === 'wood') { for (let k = 0; k < n; k++) { const yy = cy + Z * (0.14 - k * 0.11), xo = (k % 2) * Z * 0.05; const gr = g.createLinearGradient(0, yy - Z * 0.07, 0, yy + Z * 0.07); gr.addColorStop(0, '#9c7344'); gr.addColorStop(1, '#4e331c'); g.fillStyle = gr; g.fillRect(cx - Z * 0.32 + xo, yy - Z * 0.07, Z * 0.6, Z * 0.14); g.fillStyle = '#C99D63'; g.beginPath(); g.arc(cx + Z * 0.28 + xo, yy, Z * 0.07, 0, 7); g.fill(); g.strokeStyle = 'rgba(90,60,30,0.7)'; g.lineWidth = 1; g.beginPath(); g.arc(cx + Z * 0.28 + xo, yy, Z * 0.035, 0, 7); g.stroke(); } }
    else if (it.type === 'meals') { for (let k = 0; k < n; k++) { const ox = cx - Z * 0.22 + k * Z * 0.07, oy = cy - Z * 0.12 - k * Z * 0.05; g.fillStyle = '#4D6A58'; g.fillRect(ox, oy, Z * 0.34, Z * 0.24); g.fillStyle = '#CDBB93'; g.fillRect(ox + Z * 0.04, oy + Z * 0.08, Z * 0.26, Z * 0.06); g.fillStyle = 'rgba(255,255,255,0.15)'; g.fillRect(ox, oy, Z * 0.34, Z * 0.04); } }
    else if (it.type === 'meat') drawMeat(g, cx, cy, Z, n);
    else if (it.type === 'meal_simple' || it.type === 'stew') { const m = Math.min(4, it.count), f = it.type === 'stew' ? drawStew : drawMealSimple; this.foodSprite(it.type + m, g, cx, cy, Z, 1, 1.2, 0.5, 0.7, (cg, x, y) => f(cg, x, y, Z, m), () => f(g, cx, cy, Z, m)); }
    else if (it.type === 'carcass') drawCarcass(g, this.animalSet('doe'), 'deer', cx, cy, Z, (it.x + it.y) & 1);
    else if (it.type === 'stone') { g.fillStyle = P.stone[1]; g.beginPath(); g.ellipse(cx, cy, Z * 0.22, Z * 0.15, 0.3, 0, 7); g.fill(); g.fillStyle = P.stone[2]; g.beginPath(); g.ellipse(cx - Z * 0.06, cy - Z * 0.04, Z * 0.1, Z * 0.06, 0.3, 0, 7); g.fill(); }
    else if (it.type === 'fish') {
      const cnt = Math.min(2, it.count);
      for (let k = 0; k < cnt; k++) {
        const fx = cx + (k ? Z * 0.06 : -Z * 0.05), fy = cy + (k ? -Z * 0.06 : Z * 0.06), ang = k ? -0.25 : 0.2;
        g.save(); g.translate(fx, fy); g.rotate(ang);
        const fl = Z * 0.24, fw = Z * 0.1;
        g.fillStyle = '#a8cad8'; g.beginPath(); g.ellipse(0, 0, fl, fw, 0, 0, 7); g.fill();
        g.fillStyle = '#4e7284'; g.beginPath(); g.ellipse(0, -fw * 0.35, fl * 0.85, fw * 0.45, 0, 0, 7); g.fill();
        g.fillStyle = '#7ea6b8'; g.beginPath(); g.moveTo(-fl * 0.85, 0); g.lineTo(-fl * 1.35, -fw * 0.9); g.lineTo(-fl * 1.35, fw * 0.9); g.closePath(); g.fill();
        g.fillStyle = '#1d2830'; g.beginPath(); g.arc(fl * 0.55, -fw * 0.15, Math.max(1, Z * 0.022), 0, 7); g.fill();
        g.restore();
      }
    }
    else if (it.type === 'herbs') { // v0.19 #6: tied sage & lavender herb bundle
      const cnt = Math.min(2, it.count);
      for (let k = 0; k < cnt; k++) {
        const hx = cx + (k ? Z * 0.06 : -Z * 0.05), hy = cy + (k ? -Z * 0.05 : Z * 0.05);
        g.save(); g.translate(hx, hy); g.rotate(k ? -0.35 : 0.25);
        g.fillStyle = '#5e8c54'; g.strokeStyle = 'rgba(20,32,16,0.75)'; g.lineWidth = Math.max(1, Z * 0.022);
        g.beginPath(); g.ellipse(0, 0, Z * 0.24, Z * 0.09, 0, 0, 7); g.fill(); g.stroke();
        g.fillStyle = '#b48ee0'; g.beginPath(); g.arc(Z * 0.18, -Z * 0.02, Z * 0.055, 0, 7); g.arc(Z * 0.14, Z * 0.04, Z * 0.045, 0, 7); g.fill();
        g.strokeStyle = '#c8a264'; g.lineWidth = Math.max(1.4, Z * 0.04); g.beginPath(); g.moveTo(-Z * 0.04, -Z * 0.09); g.lineTo(-Z * 0.04, Z * 0.09); g.stroke();
        g.restore();
      }
    }
    else if (it.type === 'hide') { for (let k = 0; k < Math.min(3, it.count); k++) { const yy = cy + Z * (0.08 - k * 0.09); g.fillStyle = '#9C7046'; g.beginPath(); g.roundRect(cx - Z * 0.28, yy - Z * 0.11, Z * 0.56, Z * 0.2, Z * 0.08); g.fill(); g.strokeStyle = 'rgba(42,26,14,0.7)'; g.lineWidth = Math.max(1, Z * 0.025); g.stroke(); g.fillStyle = '#DEC8A2'; g.beginPath(); g.ellipse(cx + Z * 0.22, yy - Z * 0.01, Z * 0.06, Z * 0.085, 0, 0, 7); g.fill(); g.strokeStyle = '#5c3d22'; g.lineWidth = Math.max(1, Z * 0.028); g.beginPath(); g.moveTo(cx - Z * 0.04, yy - Z * 0.11); g.lineTo(cx - Z * 0.04, yy + Z * 0.09); g.stroke(); } }
    else { // basket of berries / potatoes
      g.fillStyle = '#8a6236'; g.beginPath(); g.ellipse(cx, cy + Z * 0.05, Z * 0.27, Z * 0.18, 0, 0, 7); g.fill(); g.strokeStyle = 'rgba(60,40,20,0.6)'; g.lineWidth = 1; g.stroke();
      const col = ITEM_INFO[it.type].color; for (let k = 0; k < 5 + n * 2; k++) { g.fillStyle = k % 3 ? col : '#ffffff22'; g.beginPath(); g.arc(cx + Math.cos(k * 2.4) * Z * 0.16 * ((k % 3) / 2), cy + Math.sin(k * 2.4) * Z * 0.08 - Z * 0.02, Z * (it.type === 'potatoes' ? 0.07 : 0.05), 0, 7); g.fill(); } }
    if (it.fresh < 0.25 && it.type !== 'carcass') drawStale(g, cx, cy, Z); // v0.11: going off
  }
  drawPawn(g, p, alpha) {
    const Z = this.cam.zoom, S = this.S, fr = this.framesFor(p); const px = lerp(p.px ?? p.x, p.x, alpha), py = lerp(p.py ?? p.y, p.y, alpha);
    const [cx, cy] = this.toScreen(px + 0.5, py + 0.5);
    if (p.downed) {
      const bleed = (p.injuries || []).some(i => i.bleeding && !i.tended);
      if (!fr || !fr.downed || fr._bleed !== bleed) { if (fr) { fr.downed = lyingFrame(p.look, 'downed', S, { bleeding: bleed }); fr._bleed = bleed; } }
      const f = fr && fr.downed, k = Z / S, ay = cy + Z * 0.05;
      if (!(this.sim.fogD() > 0)) { g.fillStyle = sw('rgba(20,32,15,0.42)'); g.beginPath(); g.ellipse(cx + Z * 0.05, cy + Z * 0.14, Z * 0.52, Z * 0.15, 0, 0, 7); g.fill(); }
      if (f) g.drawImage(f, cx - (LIE.AX * k + 2), ay - (LIE.AY * k + 2), f.width * k, f.height * k);
      if (p === this.selected && !p.kind) { g.strokeStyle = 'rgba(255,242,194,0.95)'; g.lineWidth = 2; g.beginPath(); g.ellipse(cx, cy, Z * 0.42, Z * 0.17, 0, 0, 7); g.stroke(); }
      if (this.sim.fogD() > 0) footMist(g, cx, cy + Z * 0.14, Z, this.sim.fogD());
      return;
    }
    // visitor ids are strings ('raider3'); a string here makes step NaN and crashes drawImage
    const pid = typeof p.id === 'number' ? p.id : (p.n || 0);
    if (p.asleep) { const th = this.w.thing(p.tx, p.ty); if (th && th.kind === K.BED) return; const f = fr.sleep, k = Math.max(Z, 30) / S; g.drawImage(f, cx - f.width * k / 2, cy - f.height * k / 2, f.width * k, f.height * k); const zz = (this.time * 0.6 + pid * 0.3) % 1; g.fillStyle = `rgba(230,240,255,${1 - zz})`; g.font = `700 ${Math.round(Z * 0.28)}px system-ui`; g.fillText('z', cx + Z * 0.2 + zz * Z * 0.15, cy - Z * 0.25 - zz * Z * 0.35); return; }
    const moving = p.moving > 0; const step = moving ? (Math.floor(this.time * 7 + pid) % 2) + 1 : 0;
    const seated = !!p.sitting && !moving;
    // v0.18 #3: subtle idle life (gentle breathing, occasional look-around glance, brief stretch) + seated posture on log seats / stools
    const idleFree = !moving && !p.workAnim && !seated;
    const cyc = (this.time + pid * 4.3) % 13, stretch = idleFree && cyc < 1.5 ? Math.sin((cyc / 1.5) * Math.PI) : 0;
    const lookCyc = (this.time + pid * 2.9) % 7.5;
    const lookDir = idleFree && stretch < 0.05 && lookCyc > 5.4 ? (Math.floor((this.time + pid) / 7.5) & 1 ? 'E' : 'W') : null;
    const bob = moving ? Math.abs(Math.sin(this.time * 14 + pid)) * Z * 0.03 : seated ? Math.sin(this.time * 1.8 + pid) * Z * 0.01 : Math.sin(this.time * 2.3 + pid * 1.7) * Z * 0.012 + stretch * Z * 0.055;
    const k = Math.max(Z, 30) / S; const idle = idleFree && this.vision.enabled ? this.vision.idleDir(p) : null; const f = fr[idle || lookDir || p.dir || 'S'][step]; if (!f) return;
    const fogD = this.sim.fogD();
    if (!(fogD > 0)) { const Zs = Math.max(Z, 30); g.fillStyle = sw('rgba(20,32,15,0.5)'); g.beginPath(); g.ellipse(cx + Zs * 0.04, cy + Z * (seated ? 0.28 : 0.32), Zs * (seated ? 0.26 : 0.29), Zs * 0.1, 0, 0, 7); g.fill(); }
    if (p === this.selected && !p.kind) { g.strokeStyle = 'rgba(255,242,194,0.95)'; g.lineWidth = 2; g.beginPath(); g.ellipse(cx, cy + Z * 0.32, Z * 0.42, Z * 0.17, 0, 0, 7); g.stroke(); }
    // frame: 64×90 (+2px outline pad); feet at (32,80) -> tile centre + 0.3 tile (v0.8: +10 units headroom for race crests)
    const sitDrop = seated ? Z * 0.1 : 0;
    const fx = cx - (2 + 32) * k, fy = cy + Z * 0.3 + sitDrop - (2 + 70 + PAWN_OY) * k - bob;
    if (p.tool && p.workAnim && p.tool !== 'eat') this.drawTool(g, p, cx, fy + PAWN_OY * k, k, true);
    if (seated) {
      // Seated posture: tuck lower legs slightly so the colonist sits cleanly on the log seat or stool
      g.drawImage(f, 0, 0, f.width, f.height * 0.88, fx, fy + f.height * k * 0.08, f.width * k, f.height * k * 0.82);
    } else {
      g.drawImage(f, fx, fy, f.width * k, f.height * k * (1 + stretch * 0.04));
      if (stretch > 0.25) { // brief raised-arms stretch accent
        const armY = fy + (44 + PAWN_OY) * k, lift = stretch * 14 * k;
        g.strokeStyle = 'rgba(24,18,12,0.85)'; g.lineWidth = Math.max(2, 4.2 * k); g.lineCap = 'round';
        g.beginPath(); g.moveTo(cx - 10 * k, armY); g.lineTo(cx - 15 * k, armY - lift); g.moveTo(cx + 10 * k, armY); g.lineTo(cx + 15 * k, armY - lift); g.stroke();
        g.strokeStyle = p.shirt || '#5B6B78'; g.lineWidth = Math.max(1.4, 2.8 * k);
        g.beginPath(); g.moveTo(cx - 10 * k, armY); g.lineTo(cx - 15 * k, armY - lift); g.moveTo(cx + 10 * k, armY); g.lineTo(cx + 15 * k, armY - lift); g.stroke();
      }
    }
    if (p.cloak && !p.kind) { // v0.20 #2: fur cloak. v0.19's oval sat at sprite rows ~50-64 (mid-torso, read as a bowl in the hands);
      // anchor on sprite rows instead: chestnut shoulder mantle + side panels, cream fur ruff around the neck (rows ~42-50).
      const fyT = fy + (seated ? f.height * k * 0.08 : 0);
      const Y = r => fyT + r * k, OL = 'rgba(26,18,12,0.9)';
      const dir = p.dir || 'S', side = dir === 'E' ? 1 : dir === 'W' ? -1 : 0;
      const X = u => cx + u * k * (side || 1) * (side ? 1 : 1);
      g.lineJoin = 'round'; g.strokeStyle = OL; g.lineWidth = Math.max(1.1, 1.7 * k);
      // chestnut mantle over the shoulders and down both sides to the hips
      g.fillStyle = '#6e472b';
      g.beginPath();
      g.moveTo(cx - 15.5 * k, Y(66)); g.lineTo(cx - 15.5 * k, Y(52));
      g.quadraticCurveTo(cx - 15 * k, Y(46), cx - 7 * k, Y(44.5)); g.lineTo(cx + 7 * k, Y(44.5));
      g.quadraticCurveTo(cx + 15 * k, Y(46), cx + 15.5 * k, Y(52)); g.lineTo(cx + 15.5 * k, Y(66));
      g.lineTo(cx + 9.5 * k, Y(66)); g.lineTo(cx + 9.5 * k, Y(52)); g.lineTo(cx - 9.5 * k, Y(52)); g.lineTo(cx - 9.5 * k, Y(66));
      g.closePath(); g.fill(); g.stroke();
      if (dir !== 'N') { // front clasp
        g.fillStyle = '#caa25a'; g.beginPath(); g.arc(cx, Y(51.5), Math.max(1, 1.8 * k), 0, 7); g.fill();
      }
      // cream fur ruff around the neck: a bumpy ring of tufts
      g.fillStyle = '#e6d3aa';
      g.beginPath();
      const tufts = 9, rx = 11.5 * k, ry = 4.6 * k, ny = Y(46.2);
      for (let i = 0; i <= tufts * 2; i++) {
        const a = Math.PI * i / tufts, rr = i % 2 ? 0.82 : 1.08;
        const px = cx + Math.cos(a) * rx * rr, py = ny + Math.sin(a) * ry * rr;
        if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
      }
      g.closePath(); g.fill(); g.stroke();
      g.fillStyle = '#f3e6c6';
      g.beginPath(); g.ellipse(cx - 5.5 * k, ny - 0.6 * k, 3.4 * k, 1.8 * k, -0.2, 0, 7); g.ellipse(cx + 5.5 * k, ny - 0.6 * k, 3.4 * k, 1.8 * k, 0.2, 0, 7); g.fill();
    }
    if (p.tool && p.workAnim && p.tool !== 'eat') this.drawTool(g, p, cx, fy + PAWN_OY * k, k, false);
    const cv = p.carry || (p.bag && p.bag.length ? p.bag[p.bag.length - 1] : null); // v0.11: a cook's ingredient bag shows as the last thing picked up
    if (cv && (cv.type === 'corpse' || cv.type === 'person')) {
      const body = cv.type === 'corpse' && this.sim.corpses ? this.sim.corpses.find(c => c.id === cv.cid) : null;
      const fr = body ? this.shroudFor(body) : null;
      if (fr) { const sk = k * 0.55; g.drawImage(fr, cx - fr.width * sk * 0.35, fy + (40 + PAWN_OY) * k - fr.height * sk * 0.45, fr.width * sk, fr.height * sk); }
    } else if (cv && ITEM_INFO[cv.type]) { const col = ITEM_INFO[cv.type].color; g.fillStyle = 'rgba(28,20,14,0.8)'; g.fillRect(cx - Z * 0.2 - 1, fy + (47 + PAWN_OY) * k - 1, Z * 0.4 + 2, Z * 0.16 + 2); g.fillStyle = col; g.fillRect(cx - Z * 0.2, fy + (47 + PAWN_OY) * k, Z * 0.4, Z * 0.16); }
    if (fogD > 0) footMist(g, cx, cy + Z * 0.32, Z, fogD);
  }
  // ---- v0.10 animals (art/animals.md §4): baked frames, k = Z/64, feet at the critter's y + 0.16 tile ----
  prebakeAnimals() { // v0.10: each set is ~20-35 ms at CPU x4 (box); bake them in idle time after start-up, not at the first sighting
    const names = ['doe', 'stag', 'wolf', 'wolfH']; let i = 0; const idle = typeof requestIdleCallback === 'function' ? f => requestIdleCallback(f, { timeout: 4000 }) : f => setTimeout(f, 300);
    const step = () => { if (i < names.length) { this.animalSet(names[i++]); idle(step); } }; setTimeout(() => idle(step), 2500);
  }
  animalSet(name) { const A = this.animalFrames || (this.animalFrames = {}); return A[name] || (A[name] = name === 'doe' ? makeAnimal('deer') : name === 'stag' ? makeAnimal('deer', { stag: true }) : makeAnimal('wolf', { hostile: name === 'wolfH' })); }
  drawAnimal(g, o, e) {
    const v = this.vision ? this.vision.at(e.x, e.y) : 1; e.vis = v; if (v < 0.08) return;
    const Z = this.cam.zoom, [cx, sy] = this.toScreen(e.x, e.y), footY = sy + Z * 0.16, k = Z / 64;
    if (cx < -Z * 2 || cx > this.vw + Z * 2) return;
    const A = this.animalSet(o.kind === 'deer' ? (o.stag ? 'stag' : 'doe') : (o.hostile ? 'wolfH' : 'wolf'));
    if (o.vx || o.vy) e.dir = Math.abs(o.vy) > Math.abs(o.vx) ? (o.vy > 0 ? 'S' : 'N') : (o.vx > 0 ? 'E' : 'W'); const dir = e.dir || 'S';
    let f; if (o.dead || o.lie) f = dir === 'W' ? A.lieW : A.lie; else f = A[dir][o.moved ? 1 + (Math.floor(e.step * (o.kind === 'deer' ? 3.5 : 4.5)) & 1) : 0];
    e.A = A; e.dir = dir; e.lieNow = !!o.lie; e.fx = cx; e.fy = footY;
    const sh = o.kind === 'deer' ? [0.5, 0.14] : [0.4, 0.12];
    g.globalAlpha = Math.min(1, v * 1.4);
    const fogD = this.sim.fogD();
    if (!(fogD > 0)) { g.fillStyle = 'rgba(16,22,12,0.4)'; g.beginPath(); g.ellipse(cx + Z * 0.04, footY + Z * 0.02, Z * sh[0], Z * sh[1], 0, 0, 7); g.fill(); }
    g.drawImage(f, cx - A.ax * k, footY - A.ay * k, f.width * k, f.height * k);
    if (fogD > 0) footMist(g, cx, footY, Z * 1.3, fogD);
    if (o.kind === 'deer' && this.sim.animals.herdOf(o)?.hunt) { // hunt mark: a small ochre chevron over marked deer
      const hy = footY - A.ay * k + Z * 0.1; g.strokeStyle = 'rgba(240,196,110,0.95)'; g.lineWidth = Math.max(1.5, Z * 0.04); g.lineCap = 'round';
      g.beginPath(); g.moveTo(cx - Z * 0.1, hy - Z * 0.08); g.lineTo(cx, hy); g.lineTo(cx + Z * 0.1, hy - Z * 0.08); g.stroke(); }
    g.globalAlpha = 1;
  }
  drawThreats(g) {
    const A = this.sim.animals; if (!A || !A.wolves.length) return; const Z = this.cam.zoom, k = Z / 64, dark = 1 - this.sim.daylight(), night = smooth(0.3, 0.6, dark);
    for (const o of A.wolves) { if (o.dead) continue; const e = this.sound.cr.get(o.id); if (!e || e.fx === undefined || (e.vis ?? 0) < 0.08) continue; const v = e.vis, a = Math.min(1, v * 2.2);
      if (o.hostile) { g.strokeStyle = `rgba(214,74,50,${0.85 * a})`; g.lineWidth = Math.max(1.5, Z * 0.035); g.beginPath(); g.ellipse(e.fx, e.fy, Z * 0.52, Z * 0.2, 0, 0, 7); g.stroke(); }
      if (night > 0.01 && !e.lieNow && e.A) { const ea = a * night, r = Math.max(1, Z * 0.018), x0 = e.fx - e.A.ax * k, y0 = e.fy - e.A.ay * k;
        for (const [ex, ey] of e.A.eyes[e.dir] || []) { const x = x0 + ex * k, y = y0 + ey * k; g.fillStyle = `rgba(250,240,180,${0.3 * ea})`; g.beginPath(); g.arc(x, y, r * 2.4, 0, 7); g.fill(); g.fillStyle = `rgba(250,240,180,${ea})`; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); } }
      e.fx = undefined; // only drawn this frame if the object pass drew it
    }
  }
  drawTool(g, p, cx, fy, k, behind) {
    const dir = p.dir; if ((dir === 'N') !== behind) return; // tool behind the body when facing away
    if (p.tool === 'rod') { // v0.18 #7: willow fishing rod, taut line, and red-white bobber on the river
      const dx = dir === 'E' ? 1 : dir === 'W' ? -1 : 0, dy = dir === 'S' ? 1 : dir === 'N' ? -1 : 0;
      const hx = cx + (dx ? dx * 12 * k : 10 * k), hy = fy + 48 * k;
      const tx = hx + (dx ? dx * 42 * k : 16 * k), ty = hy + (dy ? dy * 30 * k : -18 * k);
      const bx = tx + (dx ? dx * 18 * k : 0), by = ty + (dy > 0 ? 28 * k : dy < 0 ? -12 * k : 38 * k) + Math.sin(this.time * 4.5) * 2 * k;
      g.strokeStyle = '#6c4a28'; g.lineWidth = Math.max(1.5, 2.5 * k); g.lineCap = 'round';
      g.beginPath(); g.moveTo(hx, hy); g.quadraticCurveTo((hx + tx) * 0.5, Math.min(hy, ty) - 10 * k, tx, ty); g.stroke();
      g.strokeStyle = 'rgba(232,242,246,0.75)'; g.lineWidth = Math.max(0.8, 1.1 * k);
      g.beginPath(); g.moveTo(tx, ty); g.lineTo(bx, by); g.stroke();
      const br = Math.max(2, 3.2 * k), rr = (6 + ((this.time * 12) % 10)) * k;
      g.strokeStyle = 'rgba(220,242,248,0.45)'; g.lineWidth = Math.max(0.8, k); g.beginPath(); g.ellipse(bx, by + 1 * k, rr, rr * 0.5, 0, 0, 7); g.stroke();
      g.fillStyle = '#e04a38'; g.beginPath(); g.arc(bx, by, br, Math.PI, 0); g.fill();
      g.fillStyle = '#f6f2e8'; g.beginPath(); g.arc(bx, by, br, 0, Math.PI); g.fill();
      return;
    }
    if (p.tool === 'bow') { // v0.10: a short bow held out toward the deer, drawn taut while aiming (no swing)
      const side = dir === 'W' ? -1 : 1, hx = cx + side * 18 * k, hy = fy + 48 * k, R = 15 * k, c0 = hx - side * R * 0.55, a0 = side > 0 ? 0 : Math.PI;
      const tipx = c0 + side * R * Math.cos(0.95), tipy = R * Math.sin(0.95), nx = tipx - side * (3 + 5 * Math.min(1, (p.workAnim % 48) / 30)) * k;
      g.strokeStyle = '#6b4a2b'; g.lineWidth = Math.max(1.5, 2.6 * k); g.lineCap = 'round'; g.beginPath(); g.arc(c0, hy, R, a0 - 0.95, a0 + 0.95); g.stroke();
      g.strokeStyle = 'rgba(230,220,196,0.85)'; g.lineWidth = Math.max(1, k); g.beginPath(); g.moveTo(tipx, hy - tipy); g.lineTo(nx, hy); g.lineTo(tipx, hy + tipy); g.stroke();
      g.strokeStyle = '#8a6a44'; g.lineWidth = Math.max(1, 1.4 * k); g.beginPath(); g.moveTo(nx, hy); g.lineTo(hx + side * 6 * k, hy); g.stroke(); return; }
    const a = Math.sin(p.workAnim * 0.5) * 0.9; const side = dir === 'W' ? -1 : 1; const hx = cx + side * 15 * k, hy = fy + 52 * k;
    const L = 22 * k, ex = hx + side * Math.cos(a - 0.6) * L, ey = hy - Math.sin(a + 0.4) * L;
    g.strokeStyle = '#6b4a2b'; g.lineWidth = Math.max(1.5, 2.6 * k); g.lineCap = 'round'; g.beginPath(); g.moveTo(hx, hy); g.lineTo(ex, ey); g.stroke();
    g.fillStyle = p.tool === 'hoe' ? '#8a8a84' : p.tool === 'pick' ? '#6f9a3a' : '#b0b0aa';
    if (p.tool === 'pick') { g.beginPath(); g.arc(ex, ey, 3.5 * k, 0, 7); g.fill(); } else { g.save(); g.translate(ex, ey); g.rotate(Math.atan2(ey - hy, ex - hx)); g.fillRect(-2 * k, -4.5 * k, 6 * k, 9 * k); g.restore(); }
  }
  litFires(R) {
    const cx = this.vw / 2, cy = this.vh / 2, out = [];
    for (const f of this.sim.fires) { const [sx, sy] = this.toScreen(f.x + 0.5, f.y + 0.5); if (sx < -R || sy < -R || sx > this.vw + R || sy > this.vh + R) continue; out.push([Math.hypot(sx - cx, sy - cy), f]); }
    out.sort((a, b) => a[0] - b[0]); return out.slice(0, 4).map(a => a[1]);
  }
  // v0.16: soft cloud shadows drifting over the explored ground by day. The tileable texture (polishart.makeCloudTex, 14 tiles per
  // repeat, moving 0.25/0.10 tiles/s) is painted into a light-map-sized scratch canvas, then the veil's own 'unknown-ness' mask
  // (vision.ac, the same texture that cuts the mist out) is subtracted so the mist, the far ring and never-seen land are never
  // shadowed; the rest is multiplied into the light map. All at quarter res: 1 fill + 2 drawImage, no per-frame allocation.
  cloudShadows(lg, L, ls, ca) {
    const cl = this._cloudC || (this._cloudC = document.createElement('canvas')); let cg = this._cloudG;
    if (!cg || cl.width !== L.width || cl.height !== L.height) { cl.width = L.width; cl.height = L.height; cg = this._cloudG = cl.getContext('2d'); this._cloudPat = null; this._cloudKey = ''; }
    // the shadows drift ~0.25 tile/s, so the scratch is repainted when the camera moves or every 1/6 s (not every frame); the blit below is per frame
    const key = this.cam.x.toFixed(3) + ',' + this.cam.y.toFixed(3) + ',' + this.cam.zoom.toFixed(3) + ',' + L.width + ',' + Math.floor(this.time * 6) + (this.vision.veilOn ? 'v' : '');
    if (key !== this._cloudKey) { this._cloudKey = key;
      if (!this._cloudPat) this._cloudPat = cg.createPattern(this._cloudTex || (this._cloudTex = POL.makeCloudTex()), 'repeat');
      const Zl = this.cam.zoom * ls, tile = 14 * Zl / 128, [ox, oy] = this.toScreen(0, 0);
      this._cloudPat.setTransform(new DOMMatrix([tile, 0, 0, tile, ox * ls + this.time * 0.25 * Zl, oy * ls + this.time * 0.1 * Zl]));
      cg.globalCompositeOperation = 'source-over'; cg.globalAlpha = 1; cg.fillStyle = this._cloudPat; cg.fillRect(0, 0, cl.width, cl.height);
      const v = this.vision; if (v.enabled && v.veilOn) this.maskVeil(cg, ls, 'destination-out');
    }
    lg.globalAlpha = ca; lg.drawImage(cl, 0, 0); lg.globalAlpha = 1;
  }
  // ambient grade with the golden-hour ±8% horizontal sun term baked in (no separate gold pass)
  fillAmbient(c, w, h, [r, gg, b], gold, sunLeft) {
    c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1;
    if (gold > 0.02) { const gr = c.createLinearGradient(0, 0, w, 0); const a = 1 + 0.08 * gold * sunLeft, k = 1 - 0.08 * gold * sunLeft; gr.addColorStop(0, `rgb(${Math.min(255, r * a) | 0},${Math.min(255, gg * a) | 0},${Math.min(255, b * a) | 0})`); gr.addColorStop(1, `rgb(${r * k | 0},${gg * k | 0},${b * k | 0})`); c.fillStyle = gr; }
    else c.fillStyle = `rgb(${r | 0},${gg | 0},${b | 0})`;
    c.fillRect(0, 0, w, h);
  }
  // reusable light-map-sized scratch contexts (slot 0: ambient, 1: key layers)
  scratchL(i) {
    const L = this.light, a = this._scr || (this._scr = []); let c = a[i];
    if (!c) { const cv = document.createElement('canvas'); c = a[i] = cv.getContext('2d'); }
    if (c.canvas.width !== L.width || c.canvas.height !== L.height) { c.canvas.width = L.width; c.canvas.height = L.height; }
    c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1; return c;
  }
  // multiply the scratch's alpha by (destination-in) or cut out (destination-out) the veil's unknown-ness mask, in light-map pixels
  maskVeil(c, ls, op) {
    const v = this.vision, Z = this.cam.zoom, [mx, my] = this.toScreen(-MG_V, -MG_V);
    c.globalCompositeOperation = op; c.imageSmoothingEnabled = true; c.drawImage(v.ac, mx * ls, my * ls, v.mc.width * Z * ls, v.mc.height * Z * ls); c.globalCompositeOperation = 'source-over';
  }
  // dusk/dawn key layers on the composed frame. sel 0: the whole frame; 1: explored ground only; 2: never-seen land only (see drawLight)
  keyLayers(g, ver, sel) {
    const s = this.sim, V = LV[ver], h = this.clockHour(), clear = (1 - s.weather.rain) * (1 - s.weather.cloud * 0.7), dawn = h < 12;
    const rose = (!dawn ? smooth(V.rose[0], V.rose[1], h) * (1 - smooth(V.rose[2], V.rose[3], h)) : smooth(4.9, 5.5, h) * (1 - smooth(5.9, 6.6, h))) * clear;
    const amber = this.golden(ver) * (1 - s.weather.rain) * (!dawn ? 1 - smooth(V.fade[0], V.fade[1], h) : smooth(5.8, 6.4, h)) * (dawn ? V.dawn[0] : 1);
    if (!(amber > 0.02 || rose > 0.02)) return;
    const ls = this.lightScale, L = this.light, sc = sel ? ls : 1, W = sel ? L.width : this.vw, H = sel ? L.height : this.vh;
    const x0 = (dawn ? 0 : this.vw) * sc, x1 = (dawn ? this.vw : 0) * sc;
    for (let kind = 0; kind < 2; kind++) {
      const a = kind ? rose : amber; if (!(a > 0.02)) continue;
      const c = sel ? this.scratchL(1) : g, op = kind ? 'lighter' : 'soft-light';
      if (sel) { c.globalCompositeOperation = 'source-over'; c.clearRect(0, 0, W, H); }
      if (kind) { const gr = c.createLinearGradient(x0, 0, x1, this.vh * 0.5 * sc); gr.addColorStop(0, `rgba(255,140,176,${0.17 * a})`); gr.addColorStop(1, `rgba(236,130,190,${0.08 * a})`); c.fillStyle = gr; }
      else { const gr = c.createLinearGradient(x0, 0, x1, this.vh * 0.4 * sc), rgb = dawn ? `${V.dawn[1]},${V.dawn[2]},${V.dawn[3]}` : '255,150,78'; // amber key: soft-light keeps contrast and turns olive into warm yellow-green
        gr.addColorStop(0, `rgba(${rgb},${0.42 * a})`); gr.addColorStop(1, `rgba(${rgb},${0.24 * a})`); c.fillStyle = gr; }
      c.globalCompositeOperation = sel ? 'source-over' : op; c.fillRect(0, 0, W, H);
      if (sel) { this.maskVeil(c, ls, sel === 2 ? 'destination-in' : 'destination-out'); g.globalCompositeOperation = op; g.drawImage(c.canvas, 0, 0, this.vw, this.vh); }
    }
    g.globalCompositeOperation = 'source-over';
  }
  drawLight(g) {
    const s = this.sim, lg = this.lg, L = this.light, ls = this.lightScale, vis = this.vision, sunLeft = s.hour < 12 ? 1 : -1;
    // v0.16 fog lock: while the light keys differ (dawn/dusk) and never-seen land is on screen, that land is lit by LV[0] exactly as in
    // v0.16-a and explored ground by LV[1]: the veil's own mask (vision.ac) blends the two at quarter res (1 fill + 1 mask + 1 blit).
    const lv = !!(vis.enabled && vis.veilOn && keyWindow(this.clockHour())); this.keyBlend = lv;
    this.fillAmbient(lg, L.width, L.height, this.ambient(1), this.golden(1), sunLeft);
    if (lv) { const sc = this.scratchL(0); this.fillAmbient(sc, L.width, L.height, this.ambient(0), this.golden(0), sunLeft); this.maskVeil(sc, ls, 'destination-in'); lg.drawImage(sc.canvas, 0, 0); }
    lg.globalCompositeOperation = 'multiply'; lg.drawImage(this.vigL, 0, 0, L.width, L.height);
    { const ca = this.cloudOn ? s.daylight() * (0.35 + 0.65 * (1 - s.weather.cloud)) * (1 - s.weather.rain) : 0; if (ca > 0.05) this.cloudShadows(lg, L, ls, ca); }
    const dark = 1 - s.daylight(); const Z = this.cam.zoom;
    lg.globalCompositeOperation = 'lighter';
    let lights = 0;
    // v0.10: the 4 lit fires are the ones nearest the screen centre among those whose glow reaches the screen (was: first 4 in array order)
    const lit = this.litFires(Z * 7.6); this.lit = lit;
    for (const f of lit) { lights++;
      const [sx, sy] = this.toScreen(f.x + 0.5, f.y + 0.5); const fl = 1 + 0.04 * Math.sin(this.time * 50) * Math.sin(this.time * 31); const sm = s.weather.rain > 0.3 && !this.w.roof[this.w.idx(f.x, f.y)] ? 0.7 : 1;
      const R = Z * 7.6 * fl * ls * sm; const dk = dark * dark; lg.globalAlpha = (0.05 + dk * 0.95) * sm; lg.drawImage(this.fireGlow, sx * ls - R, sy * ls - R, R * 2, R * 2);
      lg.globalAlpha = (0.04 + dk * 0.66) * sm; const R2 = R * 0.45; lg.drawImage(this.fireGlow, sx * ls - R2, sy * ls - R2, R2 * 2, R2 * 2);
      lg.globalAlpha = 0.35 * dk * sm; const R3 = R * 0.35; lg.drawImage(this.fireGlow, sx * ls - R3, sy * ls - R3, R3 * 2, R3 * 2); } // v0.16 #11: wider pool + a hot core
    // v0.19 #3: player-placed lantern posts glow warmly at dusk and night (on lg before vision.apply -> masked off unseen land)
    const torches = [];
    if (dark > 0.2) {
      for (const t of this.w.things) {
        if (!t.alive || t.kind !== K.TORCH) continue;
        const [sx, sy] = this.toScreen(t.x + 0.5, t.y + 0.45);
        if (sx < -Z * 5 || sx > this.vw + Z * 5 || sy < -Z * 5 || sy > this.vh + Z * 5) continue;
        torches.push([t, sx, sy]); if (torches.length >= 8) break;
        const fl = 1 + 0.03 * Math.sin(this.time * 9 + t.id);
        const R = Z * 4.8 * fl * ls; lg.globalAlpha = (0.18 + dark * dark * 0.82);
        lg.drawImage(this.lampGlow, sx * ls - R, sy * ls - R, R * 2, R * 2);
      }
    }
    // shelter: warm evening interior glow + doorway spill from roofed rooms (ART-SPEC §7 rooms, enhanced v0.19 #3)
    const eve = dark > 0.22 && (this.clockHour() >= 16.5 || this.clockHour() < 1.5);
    const room = this.roomInfo();
    if (room && eve) {
      const [sx, sy] = this.toScreen(room.cx, room.cy); const R = Z * Math.max(room.r, 3.2) * ls;
      lg.globalAlpha = 0.8 * dark * dark; lg.drawImage(this.lampGlow, sx * ls - R, sy * ls - R, R * 2, R * 2);
      for (const d of this.w.things) {
        if (!d.alive || d.kind !== K.DOOR) continue;
        const adjRoof = [[0, -1], [0, 1], [-1, 0], [1, 0]].some(([ox, oy]) => this.w.inb(d.x + ox, d.y + oy) && this.w.roof[this.w.idx(d.x + ox, d.y + oy)]);
        if (!adjRoof) continue;
        const [dx, dy] = this.toScreen(d.x + 0.5, d.y + 1.05); const R3 = Z * 2.8 * ls;
        lg.globalAlpha = 0.65 * dark * dark; lg.drawImage(this.lampGlow, dx * ls - R3, dy * ls - R3, R3 * 2, R3 * 2);
      }
    }
    lg.globalAlpha = 1;
    this.vision.apply(lg, ls); lg.globalCompositeOperation = 'source-over';
    g.globalCompositeOperation = 'multiply'; g.drawImage(L, 0, 0, this.vw, this.vh); g.globalCompositeOperation = 'source-over';
    // low-sun key light (palettes.md golden-hour additive key #FFC77A, rosier as the sun sets): a faint additive wash,
    // stronger on the sun side, only while the sun is low and the sky clear. Multiply alone turns green into olive.
    if (this.keyBlend) { this.keyLayers(g, 1, 1); this.keyLayers(g, 0, 2); } else this.keyLayers(g, 1, 0);
    // additive cores so hot things stay hot after the grade (fires, lanterns, and evening cabin windows/doorways; gated on vision)
    if (dark > 0.22) {
      g.globalCompositeOperation = 'lighter';
      for (const f of (this.lit || s.fires)) { const [sx, sy] = this.toScreen(f.x + 0.5, f.y + 0.35); const R = Z * 0.55; g.globalAlpha = 0.55 * dark; g.drawImage(this.core, sx - R, sy - R, R * 2, R * 2); }
      for (const [t, sx, sy] of torches) { if (vis.enabled && vis.at(t.x + 0.5, t.y + 0.5) < 0.2) continue; const R = Z * 0.48; g.globalAlpha = 0.65 * dark; g.drawImage(this.core, sx + Z * 0.22 - R, sy - Z * 0.14 - R, R * 2, R * 2); }
      if (room && eve) {
        const w = this.w;
        for (const t of w.things) {
          if (!t.alive || (t.kind !== K.WALL && t.kind !== K.DOOR)) continue;
          if (vis.enabled && vis.at(t.x + 0.5, t.y + 0.5) < 0.25) continue;
          const nRoof = w.inb(t.x, t.y - 1) && w.roof[w.idx(t.x, t.y - 1)];
          const sOpen = w.inb(t.x, t.y + 1) && !w.roof[w.idx(t.x, t.y + 1)];
          if (!nRoof || !sOpen) continue;
          const [sx, sy] = this.toScreen(t.x, t.y);
          if (t.kind === K.DOOR) {
            // Warm doorway spill trapezoid onto the ground outside
            const gr = g.createLinearGradient(0, sy + Z * 0.8, 0, sy + Z * 2.0);
            gr.addColorStop(0, `rgba(255,204,112,${0.36 * dark})`); gr.addColorStop(1, 'rgba(255,180,80,0)');
            g.globalAlpha = 1; g.fillStyle = gr;
            g.beginPath(); g.moveTo(sx + Z * 0.16, sy + Z * 0.85); g.lineTo(sx + Z * 0.84, sy + Z * 0.85); g.lineTo(sx + Z * 1.18, sy + Z * 2.0); g.lineTo(sx - Z * 0.18, sy + Z * 2.0); g.closePath(); g.fill();
          } else if (w.inb(t.x - 1, t.y) && w.inb(t.x + 1, t.y) && (w.thing(t.x - 1, t.y)?.kind === K.WALL || w.thing(t.x - 1, t.y)?.kind === K.DOOR) && (w.thing(t.x + 1, t.y)?.kind === K.WALL || w.thing(t.x + 1, t.y)?.kind === K.DOOR) && ((t.x & 1) === 0 || w.thing(t.x - 1, t.y)?.kind === K.DOOR || w.thing(t.x + 1, t.y)?.kind === K.DOOR)) {
            // Cozy lit window pane on south-facing exterior cabin wall + warm glow halo
            const wx = sx + Z * 0.26, wy = sy + Z * 0.58, ww = Z * 0.48, wh = Z * 0.28;
            g.globalAlpha = 0.82 * dark; g.fillStyle = '#ffd67a'; g.fillRect(wx, wy, ww, wh);
            g.strokeStyle = 'rgba(70,40,16,0.85)'; g.lineWidth = Math.max(1, Z * 0.03);
            g.strokeRect(wx, wy, ww, wh);
            g.beginPath(); g.moveTo(wx + ww * 0.5, wy); g.lineTo(wx + ww * 0.5, wy + wh); g.stroke();
            const R = Z * 0.65; g.globalAlpha = 0.35 * dark; g.drawImage(this.core, wx + ww * 0.5 - R, wy + wh * 0.5 - R, R * 2, R * 2);
          }
        }
      }
      g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
    }
  }
  // ================= roofs =================
  // Each roofed room gets two baked canvases: a full shingle roof (shown when zoomed out) and a cut-away
  // (eave band over the north wall + ridge beam + rafters) shown at play zoom so the interior stays visible.
  // Rebuilt only when roofs change; drawing is 1-2 drawImage per room.
  roofRegions() {
    const w = this.w; if (this._roofs && this._roofV === w.dirtyStamp) return this._roofs; this._roofV = w.dirtyStamp;
    const seen = new Uint8Array(w.W * w.H), out = [];
    for (let i = 0; i < w.roof.length; i++) if (w.roof[i] && !seen[i]) {
      let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1, n = 0; const q = [i]; seen[i] = 1;
      while (q.length) { const j = q.pop(), x = j % w.W, y = (j / w.W) | 0; n++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
        for (const k of [j - 1, j + 1, j - w.W, j + w.W]) if (k >= 0 && k < w.roof.length && w.roof[k] && !seen[k]) { seen[k] = 1; q.push(k); } }
      if (n < 2 || n > 400) continue;
      out.push(this.bakeRoof(x0 - 1, y0 - 1, x1 - x0 + 3, y1 - y0 + 3));
    }
    this._roofs = out; return out;
  }
  bakeRoof(rx, ry, rw, rh) {
    const S = 32, ov = 0.18, W = Math.ceil((rw + ov * 2) * S), Hh = Math.ceil((rh + ov * 2) * S), ridge = Hh * 0.47, R = (a, b) => hash2(a, b, 61);
    const mkc = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
    const shingles = (g, yA, yB, north) => {
      const ch = S * 0.24; for (let y = yA, row = 0; y < yB; y += ch, row++) {
        const off = (row % 2) * S * 0.2;
        for (let x = -off, k = 0; x < W; x += S * 0.4, k++) { const j = R(k, row + (north ? 0 : 50)); const base = north ? 0.62 : 0.34; const t = base + (j - 0.5) * 0.18 + (north ? (1 - (y - yA) / (yB - yA)) * -0.1 : ((y - yA) / (yB - yA)) * -0.12);
          rampTo(PTim, t, OUT); g.fillStyle = `rgb(${OUT[0] * 0.86 | 0},${OUT[1] * 0.8 | 0},${OUT[2] * 0.7 | 0})`; g.fillRect(x + 1, y, S * 0.4 - 1, Math.min(ch, yB - y)); }
        g.fillStyle = 'rgba(30,18,10,0.55)'; g.fillRect(0, Math.min(y + ch - 1.5, yB - 1.5), W, 1.5);
      }
    };
    const beam = (g, x, y, w, h) => { g.fillStyle = 'rgba(12,8,4,0.35)'; g.fillRect(x + 3, y + 4, w, h); const gr = w > h ? g.createLinearGradient(0, y, 0, y + h) : g.createLinearGradient(x, 0, x + w, 0); gr.addColorStop(0, PTim[2] ? `rgb(${PTim[2].join(',')})` : '#C99D63'); gr.addColorStop(0.4, `rgb(${PTim[1].join(',')})`); gr.addColorStop(1, `rgb(${PTim[0].join(',')})`); g.fillStyle = gr; g.fillRect(x, y, w, h); };
    // full roof
    const full = mkc(W + 12, Hh + 14), fg = full.getContext('2d');
    fg.fillStyle = sw('rgba(20,32,15,0.38)'); fg.fillRect(10, 12, W, Hh); // cast shadow lower-right
    shingles(fg, 0, ridge, true); shingles(fg, ridge, Hh - S * 0.18, false);
    fg.fillStyle = '#3a2614'; fg.fillRect(0, Hh - S * 0.18, W, S * 0.18); fg.fillStyle = 'rgba(232,200,140,0.35)'; fg.fillRect(0, Hh - S * 0.18, W, 1.5); // fascia
    beam(fg, 0, ridge - S * 0.09, W, S * 0.18);
    fg.fillStyle = 'rgba(255,236,190,0.18)'; fg.fillRect(0, 0, 2, ridge); // lit west eave
    // cut-away: eave band over the north wall, gable rafters and ridge beam (interior visible between them)
    const cut = mkc(W + 12, Hh + 14), cg = cut.getContext('2d');
    const eave = S * (ov + 0.62);
    cg.fillStyle = sw('rgba(20,32,15,0.35)'); cg.fillRect(6, eave, W - 6, S * 0.22); // eave shadow on the wall face
    shingles(cg, 0, eave, true); cg.fillStyle = 'rgba(30,18,10,0.8)'; cg.fillRect(0, eave - 2, W, 2.5);
    // close-zoom variant: eave + ridge + gable-end rafters only (over the side walls), nothing across the room
    const lite = mkc(W + 12, Hh + 14), lg2 = lite.getContext('2d'); lg2.drawImage(cut, 0, 0);
    beam(lg2, S * (ov + 0.4), ridge - S * 0.05, W - S * (ov * 2 + 0.8), S * 0.1);
    for (const x of [S * (ov + 0.42), W - S * (ov + 0.52)]) beam(lg2, x, eave - 2, S * 0.1, Hh - eave - S * (ov + 0.7));
    const nR = Math.max(1, Math.round((rw - 1) / 2.6)); for (let k = 0; k <= nR; k++) { const x = S * ov + S * 0.55 + (W - S * (ov * 2 + 1.1)) * k / nR - S * 0.07; beam(cg, x, eave - 2, S * 0.1, Hh - eave - S * (ov + 0.7)); }
    beam(cg, S * (ov + 0.4), ridge - S * 0.07, W - S * (ov * 2 + 0.8), S * 0.14);
    const reg = { x: rx - ov, y: ry - ov, full, cut, lite }; if (LOOK && LOOK.snow) snowRoof(reg, rw, rh, SNOW_PAL, LOOK.snow); return reg;
  }
  drawRoofs(g) {
    const regs = this.roofRegions(); if (!regs.length) return; const Z = this.cam.zoom, k = Z / 32;
    const fullA = 1 - smooth(23, 27, Z);
    for (const r of regs) { const [sx, sy] = this.toScreen(r.x, r.y);
      if (fullA < 1) { g.globalAlpha = 1; const c = Z > 44 ? r.lite : r.cut; g.drawImage(c, sx, sy, c.width * k, c.height * k); }
      if (fullA > 0) { g.globalAlpha = fullA; g.drawImage(r.full, sx, sy, r.full.width * k, r.full.height * k); }
    }
    g.globalAlpha = 1;
  }
  roomInfo() {
    const w = this.w; if (this._roomV === w.things.length + ':' + w.dirtyStamp) return this._room;
    let n = 0, sx = 0, sy = 0; for (let i = 0; i < w.roof.length; i++) if (w.roof[i]) { n++; sx += i % w.W; sy += (i / w.W) | 0; }
    let door = null; if (n) door = w.things.find(t => t.alive && t.kind === K.DOOR) || null;
    this._room = n ? { cx: sx / n + 0.5, cy: sy / n + 0.5, r: Math.max(2.5, Math.sqrt(n) * 1.1), door } : null; this._roomV = w.things.length + ':' + w.dirtyStamp; return this._room;
  }
  clipOutRoofs(g) {
    // v0.17 #2: exclude roofed interiors from rain & snowfall. The hole path is traced CCW, opposite to g.rect's CW outer rect.
    const regs = this.roofRegions(); if (!regs.length) return false;
    // Each roof is clipped out on its own (outer rect + one CCW hole, clip 'nonzero'). Clips intersect, so the result is
    // the screen minus the UNION of the roof rects: roofs that overlap or touch stay excluded. Putting every hole in one
    // path would let two overlapping CCW holes wind to -1 and paint precipitation back into the overlap.
    const k = this.cam.zoom / 32; let n = 0;
    g.save();
    for (const r of regs) {
      const [sx, sy] = this.toScreen(r.x, r.y), w2 = (r.full.width - 12) * k, h2 = (r.full.height - 14) * k;
      if (sx > this.vw || sy > this.vh || sx + w2 < 0 || sy + h2 < 0) continue;
      g.beginPath(); g.rect(0, 0, this.vw, this.vh);
      g.moveTo(sx, sy); g.lineTo(sx, sy + h2); g.lineTo(sx + w2, sy + h2); g.lineTo(sx + w2, sy); g.closePath();
      g.clip('nonzero'); n++;
    }
    if (n) { this._roofClipN = n; return true; }
    g.restore(); return false;
  }
  drawRain(g, dt) {
    const s = this.sim;
    if (s.snowing && LOOK) {
      const clipped = this.clipOutRoofs(g);
      drawSnowfall(this, g, dt, Math.min(1, s.weather.rain), FLAKE_HEX, FAR_FLAKE_HEX, this.ambient());
      if (clipped) g.restore();
      return;
    }
    const R = s.weather.rain; const area = this.vw * this.vh;
    const tN = Math.floor(R * Math.min(260, area / 2200)), tF = Math.floor(R * Math.min(320, area / 1800));
    const fill = (arr, t) => { while (arr.length < t) arr.push({ x: Math.random() * this.vw, y: Math.random() * this.vh, v: 0.85 + Math.random() * 0.3 }); if (arr.length > t) arr.length = t; };
    fill(this.rain, tN); fill(this.rainFar, tF); if (!tN && !tF) return;
    const wx = s.wind * 0.22;
    const clipped = this.clipOutRoofs(g);
    const layer = (arr, speed, len, alpha, lw, splash) => {
      g.strokeStyle = `rgba(200,214,226,${alpha})`; g.lineWidth = lw; g.beginPath();
      for (const d of arr) { d.y += speed * d.v * dt; d.x += speed * wx * d.v * dt; if (d.y > this.vh) { d.y -= this.vh + 20; d.x = Math.random() * this.vw; if (splash && this.splash.length < 40) this.splash.push({ x: Math.random() * this.vw, y: Math.random() * this.vh, t: 0 }); } if (d.x > this.vw) d.x -= this.vw; g.moveTo(d.x, d.y); g.lineTo(d.x - wx * len, d.y - len); }
      g.stroke(); };
    layer(this.rainFar, 600, 10, 0.18 + R * 0.07, 0.8, false); layer(this.rain, 900, 18, 0.24 + R * 0.1, 1.2, true);
    g.strokeStyle = 'rgba(210,222,232,0.35)'; g.lineWidth = 1; g.beginPath();
    for (const sp of this.splash) { sp.t += dt * 3; const r = 1 + sp.t * 4; g.moveTo(sp.x + r, sp.y); g.ellipse(sp.x, sp.y, r, r * 0.4, 0, 0, 7); }
    g.stroke(); this.splash = this.splash.filter(sp => sp.t < 1);
    if (clipped) g.restore();
  }
  // v0.18 #1: purely visual, cheap ambient wildlife (birds + butterflies). Respects fog-of-war (never drawn over unseen land).
  initWildlife() {
    const w = this.w, st = w.start || { x: w.W >> 1, y: w.H >> 1 }, trees = [];
    for (let y = Math.max(1, st.y - 18); y < Math.min(w.H - 1, st.y + 18); y++)
      for (let x = Math.max(1, st.x - 18); x < Math.min(w.W - 1, st.x + 18); x++) {
        const th = w.thing(x, y); if (th && th.kind === K.TREE) trees.push([x + 0.5, y + 0.35]);
      }
    const bCols = [['#6e523a', '#b69066'], ['#46709a', '#c46c40'], ['#504642', '#c85c3a'], ['#7a6b38', '#e0c668'], ['#5a4c3e', '#d6c8b0']];
    this._birds = [];
    for (let i = 0; i < 5; i++) {
      const a = hash2(i, 1, w.seed + 501) * 6.283, r = 2 + hash2(i, 2, w.seed + 501) * 7;
      const sx = st.x + Math.cos(a) * r, sy = st.y + Math.sin(a) * r;
      const tgt = trees.length ? trees[Math.floor(hash2(i, 3, w.seed + 501) * trees.length)] : [st.x + 5, st.y - 3];
      this._birds.push({ x: sx, y: sy, tx: tgt[0], ty: tgt[1], z: i % 2 ? 0.85 : 0.08, state: i % 2 ? 'fly' : 'perch', t: hash2(i, 4, w.seed + 501) * 3, dur: 3.5 + hash2(i, 5, w.seed + 501) * 3, col: bCols[i % bCols.length], ph: i * 1.7 });
    }
    const bfCols = ['#f4cc58', '#f6f1dc', '#9ac6ec', '#ec9454', '#f2b8d0', '#f4cc58'];
    this._butterflies = [];
    const flowers = [];
    for (let y = Math.max(1, st.y - 12); y < Math.min(w.H - 1, st.y + 12); y++)
      for (let x = Math.max(1, st.x - 12); x < Math.min(w.W - 1, st.x + 12); x++) {
        const idx = w.idx(x, y); if ((w.decor[idx] >= 1 && w.decor[idx] <= 3) || (w.terrain[idx] === T.GRASS && hash2(x, y, 509) > 0.92)) flowers.push([x + 0.5, y + 0.5]);
      }
    for (let i = 0; i < 6; i++) {
      const f = flowers.length ? flowers[Math.floor(hash2(i, 7, w.seed + 511) * flowers.length)] : [st.x + (i - 2.5) * 1.8, st.y + ((i % 2) ? 2.4 : -2.2)];
      this._butterflies.push({ hx: f[0], hy: f[1], ph: i * 1.15 + hash2(i, 8, 512) * 3, col: bfCols[i % bfCols.length], r: 0.9 + hash2(i, 9, 513) * 0.9 });
    }
    this._wildTrees = trees;
  }
  drawWildlife(g, dt, x0, y0, x1, y1) {
    const s = this.sim, Z = this.cam.zoom; if (Z < 18) return;
    const dl = s.daylight(), rain = s.weather.rain;
    if (dl < 0.2 || rain > 0.45 || s.snowing) return;
    if (!this._birds) this.initWildlife();
    const v = this.vision, tm = this.time, w = this.w, st = w.start || { x: w.W >> 1, y: w.H >> 1 };
    const vis = (wx, wy) => !v || !v.enabled || v.at(wx, wy) > 0.22;
    const step = Math.min(dt, 0.1);
    // Birds: gliding across the clearing and perching on trees or grass
    for (let i = 0; i < this._birds.length; i++) {
      const b = this._birds[i];
      if (step > 0) {
        b.t += step;
        if (b.state === 'fly') {
          const dx = b.tx - b.x, dy = b.ty - b.y, d = Math.hypot(dx, dy);
          if (d < 0.22) { b.x = b.tx; b.y = b.ty; b.z = 0.05; b.state = 'perch'; b.t = 0; b.dur = 3 + ((i * 1.37 + tm) % 4); }
          else { const spd = 2.6 * step; b.x += dx / d * Math.min(d, spd); b.y += dy / d * Math.min(d, spd); b.z = Math.min(1.05, Math.max(0.15, Math.min(d * 0.45, 0.95) + Math.sin(tm * 3 + b.ph) * 0.06)); }
        } else if (b.t >= b.dur) {
          b.state = 'fly'; b.t = 0;
          const trees = this._wildTrees;
          if (trees && trees.length && ((i + Math.floor(tm)) & 1)) {
            const pick = trees[Math.floor((Math.abs(Math.sin(tm * 1.3 + i * 2.1)) * 997) % trees.length)];
            b.tx = pick[0]; b.ty = pick[1];
          } else {
            const a = (tm * 0.7 + i * 2.3) % 6.283, r = 2.5 + ((i * 3.1 + tm * 0.4) % 9);
            b.tx = Math.max(2, Math.min(w.W - 2, st.x + Math.cos(a) * r)); b.ty = Math.max(2, Math.min(w.H - 2, st.y + Math.sin(a) * r));
          }
        }
      }
      if (b.x < x0 - 1 || b.x > x1 + 1 || b.y < y0 - 1 || b.y > y1 + 1 || !vis(b.x, b.y)) continue;
      // v0.19 #1: larger, clearer bird silhouettes with crisp outlines and expressive wingbeats
      const [sx, sy] = this.toScreen(b.x, b.y), by = sy - b.z * Z, sz = Math.max(4.4, Z * 0.19);
      const facing = (b.tx >= b.x) ? 1 : -1;
      if (b.state === 'fly') {
        g.fillStyle = 'rgba(14,22,10,0.26)'; g.beginPath(); g.ellipse(sx, sy + Z * 0.05, sz * 0.78, sz * 0.3, 0, 0, 7); g.fill();
        const fl = Math.sin(tm * 13 + b.ph);
        // dark outline under wings so birds read cleanly over grass and roofs
        g.lineCap = 'round';
        g.strokeStyle = 'rgba(20,16,12,0.75)'; g.lineWidth = Math.max(2.6, sz * 0.44);
        g.beginPath(); g.moveTo(sx - sz * 1.45, by - fl * sz * 0.82); g.quadraticCurveTo(sx - sz * 0.45, by - sz * 0.42, sx, by);
        g.quadraticCurveTo(sx + sz * 0.45, by - sz * 0.42, sx + sz * 1.45, by - fl * sz * 0.82); g.stroke();
        g.strokeStyle = b.col[0]; g.lineWidth = Math.max(1.8, sz * 0.3);
        g.beginPath(); g.moveTo(sx - sz * 1.45, by - fl * sz * 0.82); g.quadraticCurveTo(sx - sz * 0.45, by - sz * 0.42, sx, by);
        g.quadraticCurveTo(sx + sz * 0.45, by - sz * 0.42, sx + sz * 1.45, by - fl * sz * 0.82); g.stroke();
        // body + contrasting breast
        g.fillStyle = 'rgba(20,16,12,0.7)'; g.beginPath(); g.ellipse(sx, by + sz * 0.08, sz * 0.64, sz * 0.42, 0, 0, 7); g.fill();
        g.fillStyle = b.col[1]; g.beginPath(); g.ellipse(sx, by + sz * 0.08, sz * 0.54, sz * 0.34, 0, 0, 7); g.fill();
      } else {
        const hop = Math.abs(Math.sin(tm * 4 + b.ph)) < 0.15 ? sz * 0.32 : 0;
        g.fillStyle = 'rgba(14,22,10,0.32)'; g.beginPath(); g.ellipse(sx, sy + sz * 0.25, sz * 0.65, sz * 0.24, 0, 0, 7); g.fill();
        // tail
        g.strokeStyle = b.col[0]; g.lineWidth = Math.max(1.6, sz * 0.24); g.lineCap = 'round';
        g.beginPath(); g.moveTo(sx - facing * sz * 0.35, by - hop + sz * 0.04); g.lineTo(sx - facing * sz * 0.92, by - hop - sz * 0.12); g.stroke();
        // body + head + beak with crisp outline
        g.fillStyle = b.col[0]; g.beginPath(); g.ellipse(sx, by - hop, sz * 0.64, sz * 0.42, -facing * 0.18, 0, 7); g.fill();
        g.strokeStyle = 'rgba(20,16,12,0.75)'; g.lineWidth = 1.2; g.stroke();
        g.fillStyle = b.col[1]; g.beginPath(); g.arc(sx + facing * sz * 0.46, by - hop - sz * 0.26, sz * 0.34, 0, 7); g.fill(); g.stroke();
        g.fillStyle = '#f2cc64'; g.beginPath(); g.moveTo(sx + facing * sz * 0.72, by - hop - sz * 0.3); g.lineTo(sx + facing * sz * 1.08, by - hop - sz * 0.2); g.lineTo(sx + facing * sz * 0.72, by - hop - sz * 0.12); g.closePath(); g.fill();
      }
    }
    // v0.19 #1: larger, more readable butterflies with paired upper/lower wing lobes and crisp dark margins
    if (dl > 0.35 && rain < 0.15 && (!LOOK || !LOOK.noFlowers)) {
      for (const bf of this._butterflies) {
        const bx = bf.hx + Math.sin(tm * 0.75 + bf.ph) * bf.r + Math.cos(tm * 1.4 + bf.ph * 2) * 0.3;
        const by = bf.hy + Math.cos(tm * 0.58 + bf.ph * 1.3) * bf.r * 0.75;
        if (bx < x0 - 1 || bx > x1 + 1 || by < y0 - 1 || by > y1 + 1 || !vis(bx, by)) continue;
        const [sx, sy] = this.toScreen(bx, by), lift = (0.3 + Math.sin(tm * 3.5 + bf.ph) * 0.12) * Z;
        const flap = 0.24 + Math.abs(Math.sin(tm * 10 + bf.ph)) * 0.76, r = Math.max(3.2, Z * 0.115);
        g.fillStyle = 'rgba(20,28,12,0.22)'; g.beginPath(); g.ellipse(sx, sy + Z * 0.05, r * 0.65, r * 0.28, 0, 0, 7); g.fill();
        g.fillStyle = bf.col; g.strokeStyle = 'rgba(28,20,12,0.72)'; g.lineWidth = Math.max(0.9, r * 0.16);
        // upper wings
        g.beginPath(); g.ellipse(sx - r * 0.68 * flap, sy - lift - r * 0.16, r * 0.82 * flap, r * 0.56, -0.35, 0, 7); g.fill(); g.stroke();
        g.beginPath(); g.ellipse(sx + r * 0.68 * flap, sy - lift - r * 0.16, r * 0.82 * flap, r * 0.56, 0.35, 0, 7); g.fill(); g.stroke();
        // lower wings
        g.beginPath(); g.ellipse(sx - r * 0.5 * flap, sy - lift + r * 0.3, r * 0.56 * flap, r * 0.42, 0.25, 0, 7); g.fill();
        g.beginPath(); g.ellipse(sx + r * 0.5 * flap, sy - lift + r * 0.3, r * 0.56 * flap, r * 0.42, -0.25, 0, 7); g.fill();
        g.fillStyle = 'rgba(28,20,12,0.9)'; g.fillRect(sx - 0.8, sy - lift - r * 0.48, 1.6, r * 1.05);
      }
    }
  }
  drawFlies(g, dt, x0, y0, x1, y1) {
    const s = this.sim, dark = 1 - s.daylight(); if (dark < 0.6 || s.weather.rain > 0.2) { this.flies.length = 0; return; }
    const w = this.w; if (this.flies.length < 16 && Math.random() < 0.3) { const x = x0 + Math.random() * (x1 - x0), y = y0 + Math.random() * (y1 - y0); const i = w.idx(Math.min(w.W - 1, x | 0), Math.min(w.H - 1, y | 0)); if ((w.sd[i] < 6 || w.shade[i] > 0.3) && this.vision.at(x, y) > 0.3) this.flies.push({ x, y, ph: Math.random() * 6, life: 0 }); }
    g.globalCompositeOperation = 'lighter'; const Z = this.cam.zoom;
    for (const f of this.flies) { f.life += dt; f.x += Math.sin(this.time * 0.9 + f.ph) * dt * 0.3; f.y += Math.cos(this.time * 0.7 + f.ph) * dt * 0.25; const a = Math.max(0, Math.sin(this.time * 2 + f.ph)) * (dark - 0.5) * 2; const [sx, sy] = this.toScreen(f.x, f.y); if (a > 0.02) { g.globalAlpha = a; g.drawImage(this.fly, sx - Z * 0.2, sy - Z * 0.2, Z * 0.4, Z * 0.4); } }
    g.globalAlpha = 1; this.flies = this.flies.filter(f => f.life < 12); g.globalCompositeOperation = 'source-over';
  }
  drawUIWorld(g, x0, y0, x1, y1) { // blueprints + designations after the grade so they read at night
    const w = this.w, Z = this.cam.zoom;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = w.idx(x, y), d = w.desig[i], id = w.thingAt[i]; const th = id >= 0 ? w.things[id] : null; if (!d && !(th && th.kind === K.BP)) continue;
      const [sx, sy] = this.toScreen(x, y);
      if (th && th.kind === K.BP) { g.fillStyle = 'rgba(246,232,196,0.10)'; g.strokeStyle = 'rgba(246,226,176,0.62)'; g.lineWidth = Math.max(1.2, Z * 0.03); g.setLineDash([Z * 0.14, Z * 0.1]); g.fillRect(sx + 2, sy + 2, Z - 4, Z - 4); g.strokeRect(sx + 2, sy + 2, Z - 4, Z - 4); g.setLineDash([]);
        const pr = th.have / th.need; g.fillStyle = 'rgba(201,157,99,0.95)'; g.fillRect(sx + 3, sy + Z - 6, (Z - 6) * pr, 3); if (th.progress > 0) { g.fillStyle = 'rgba(190,235,255,0.95)'; g.fillRect(sx + 3, sy + 3, (Z - 6) * th.progress / th.work, 3); } }
      if (d) { const col = d === 1 ? '#E0A646' : d === 2 ? '#c9c4ff' : d === 4 ? '#78d2e8' : '#ff8ab8'; g.strokeStyle = col; g.lineWidth = Math.max(1.5, Z * 0.05); g.globalAlpha = 0.9;
        if (d === 2) { g.strokeRect(sx + 3, sy + 3, Z - 6, Z - 6); g.beginPath(); g.moveTo(sx + 3, sy + Z - 3); g.lineTo(sx + Z - 3, sy + 3); g.stroke(); }
        else { g.fillStyle = 'rgba(30,36,32,0.7)'; g.beginPath(); g.arc(sx + Z * 0.78, sy + Z * 0.08, Z * 0.13, 0, 7); g.fill(); g.beginPath(); g.arc(sx + Z * 0.78, sy + Z * 0.08, Z * 0.13, 0, 7); g.stroke(); g.fillStyle = col; g.beginPath(); g.arc(sx + Z * 0.78, sy + Z * 0.08, Z * 0.05, 0, 7); g.fill(); }
        g.globalAlpha = 1; }
    }
    { const st = this.selTile; drawGraveyardZone(g, w, (x, y) => this.toScreen(x, y), Z, x0, y0, x1, y1, this.tool === 'grave' || !!(st && w.zone[w.idx(st.x, st.y)] === 3)); }
    this.drawClockBadges(g);
  }
  drawWorldCorpse(g, c) {
    const Z = this.cam.zoom, S = this.S, [sx, sy] = this.toScreen(c.fx ?? c.x, c.fy ?? c.y);
    const map = this.corpseFrames || (this.corpseFrames = new Map());
    let fr = map.get(c.id); if (!fr) { fr = corpseFrame(c.look, S); map.set(c.id, fr); }
    drawCorpse(g, c, sx - Z * 0.5, sy - Z * 0.5, Z, S, fr);
  }
  shroudFor(c) {
    const map = this.shroudFrames || (this.shroudFrames = new Map());
    let fr = map.get(c.id); if (!fr) { fr = shroudFrame(c.look, this.S); map.set(c.id, fr); }
    return fr;
  }
  drawClockBadges(g) { // art/death.md §2: post-grade, even at low zoom
    const Z = this.cam.zoom, s = this.sim;
    for (const p of s.pawns) if (p.downed) {
      const [cx, cy] = this.toScreen((p.px ?? p.x) + 0.5, (p.py ?? p.y) + 0.5);
      const bx = cx - Z * 0.32, by = cy - Z * 0.40, r = Math.max(7, Z * 0.17);
      const paused = !!(p.beingTended || p.beingCarried);
      const full = p.deathClockFull || 1920;
      const frac = p.deathClock == null ? 1 : Math.max(0, Math.min(1, p.deathClock / full));
      const col = p.deathClock == null ? '#A8A390' : (p.deathClock <= 480 ? '#C8553D' : '#E0A646');
      g.save(); if (paused) g.globalAlpha = 0.55;
      g.fillStyle = 'rgba(30,20,10,0.35)'; g.beginPath(); g.arc(bx, by, r + 2.5, 0, 7); g.fill();
      g.fillStyle = 'rgba(30,24,18,0.82)'; g.beginPath(); g.arc(bx, by, r + 1.5, 0, 7); g.fill();
      g.strokeStyle = 'rgba(255,255,255,0.12)'; g.lineWidth = Math.max(2, Z * 0.06); g.beginPath(); g.arc(bx, by, r, 0, 7); g.stroke();
      g.strokeStyle = col; g.lineWidth = Math.max(2, Z * 0.06); g.lineCap = 'round';
      g.beginPath(); g.arc(bx, by, r, -Math.PI / 2, -Math.PI / 2 + frac * Math.PI * 2, false); g.stroke();
      g.fillStyle = col; g.font = `700 ${Math.max(8, Math.round(r * 1.1))}px system-ui`; g.textAlign = 'center'; g.textBaseline = 'middle';
      const glyph = p.deathClock == null ? '–' : (p.deathCause === 'cold' ? '❄' : '◆');
      g.fillText(glyph === '◆' ? '•' : glyph, bx, by + 0.5);
      // drop glyph: a small teardrop when bleeding
      if (glyph === '◆') { g.beginPath(); g.moveTo(bx, by - r * 0.45); g.quadraticCurveTo(bx + r * 0.35, by, bx, by + r * 0.4); g.quadraticCurveTo(bx - r * 0.35, by, bx, by - r * 0.45); g.fill(); }
      g.restore(); g.textAlign = 'start'; g.textBaseline = 'alphabetic';
    }
  }
  framesFor(p) { return p.kind ? this.visitorFrames.get(p.id) : this.pawnFrames[p.id]; }
  visitorVisible(v) { return (this.vision ? this.vision.at(v.x + 0.5, v.y + 0.5) : 1) >= 0.08; }
  syncVisitorFrames() {
    const V = this.sim.visitors, live = new Set();
    if (V) for (const v of V.list) if (v.kind !== 'pack' && v.look) { live.add(v.id); if (!this.visitorFrames.has(v.id)) this.visitorFrames.set(v.id, makePawn(v.look, this.S)); }
    for (const id of [...this.visitorFrames.keys()]) if (!live.has(id)) this.visitorFrames.delete(id);
    for (const p of this.sim.pawns) if (!this.pawnFrames[p.id] && p.look) this.pawnFrames[p.id] = makePawn(p.look, this.S);
  }
  drawPack(g, v, alpha) {
    const Z = this.cam.zoom, k = Z / 64;
    const px = lerp(v.px ?? v.x, v.x, alpha), py = lerp(v.py ?? v.y, v.y, alpha);
    const [cx, sy] = this.toScreen(px, py), footY = sy + Z * 0.16;
    const A = this.animalSet('doe'); const dir = v.dir || 'S';
    const f = A[dir][v.moving ? 1 : 0];
    const fogD = this.sim.fogD();
    g.globalAlpha = 1;
    if (!(fogD > 0)) { g.fillStyle = 'rgba(16,22,12,0.4)'; g.beginPath(); g.ellipse(cx + Z * 0.04, footY + Z * 0.02, Z * 0.5, Z * 0.14, 0, 0, 7); g.fill(); }
    g.drawImage(f, cx - A.ax * k, footY - A.ay * k, f.width * k, f.height * k);
    // saffron pack bundle on the back (render-only pack animal, art/visitors.md §2)
    const bx = cx + (dir === 'E' ? -Z * 0.12 : dir === 'W' ? Z * 0.12 : 0), by = footY - Z * 0.28;
    g.fillStyle = '#5A3A1C'; g.beginPath(); g.roundRect(bx - Z * 0.16, by - Z * 0.06, Z * 0.32, Z * 0.16, 2); g.fill();
    g.fillStyle = '#C7862A'; g.beginPath(); g.roundRect(bx - Z * 0.14, by - Z * 0.04, Z * 0.28, Z * 0.12, 2); g.fill();
    g.fillStyle = '#EBDDB6'; g.fillRect(bx - Z * 0.14, by + Z * 0.01, Z * 0.28, Z * 0.03);
    if (fogD > 0) footMist(g, cx, footY, Z * 1.3, fogD);
  }
  drawLabels(g, alpha) {
    const Z = this.cam.zoom;
    if (Z > 22) for (const p of this.sim.pawns) {
      const px = lerp(p.px ?? p.x, p.x, alpha), py = lerp(p.py ?? p.y, p.y, alpha); const [sx, sy] = this.toScreen(px + 0.5, py + 0.5);
      const bw = Z * 0.6, by = sy + Z * 0.48;
      if (!p.downed) {
        const mood = p.mood; g.fillStyle = 'rgba(0,0,0,0.5)'; g.fillRect(sx - bw / 2, by, bw, 3);
        g.fillStyle = mood > 0.5 ? '#7FB069' : mood > 0.3 ? '#E0A646' : '#C8553D'; g.fillRect(sx - bw / 2, by, bw * mood, 3);
      }
      g.font = `600 ${Math.max(10, Math.round(Z * 0.24))}px system-ui,sans-serif`; g.textAlign = 'center';
      { const nm = p.name.split(' ')[0], fs = Math.max(10, Math.round(Z * 0.24)), tw = g.measureText(nm).width; g.fillStyle = 'rgba(18,22,20,0.62)'; g.beginPath(); g.roundRect(sx - tw / 2 - 4, by + Z * 0.3 - fs * 0.86, tw + 8, fs * 1.18, fs * 0.59); g.fill(); } g.fillStyle = '#F2EBDD'; g.fillText(p.name.split(' ')[0], sx, by + Z * 0.3); g.textAlign = 'start';
    }
    if (Z > 22) for (const c of (this.sim.corpses || [])) if (!c.buried && !c.carried) {
      const [sx, sy] = this.toScreen((c.fx ?? c.x) + 0.5, (c.fy ?? c.y) + 0.5);
      drawDeadName(g, c.name, sx, sy + Z * 0.72, Z);
    }
    for (const gr of (this.sim.graves || [])) if ((gr.dug || 0) >= 1) {
      const sel = this.selTile && this.selTile.x === gr.x && this.selTile.y === gr.y;
      const zone = this.selTile && this.w.zone[this.w.idx(this.selTile.x, this.selTile.y)] === 3;
      if (Z >= 40 || sel || zone) {
        const [sx, sy] = this.toScreen(gr.x + 0.5, gr.y + 0.5);
        drawDeadName(g, gr.name, sx, sy + Z * 0.92, Z);
      }
    }
    this.drawVisitorMarks(g, alpha, Z > 22);
  }
  // art/visitors.md §5: rings after the grade (not night-darkened); no mood bar; raider ring only while seen
  drawVisitorMarks(g, alpha, labels) {
    const V = this.sim.visitors; if (!V) return; const Z = this.cam.zoom;
    for (const v of V.list) {
      if (v.kind === 'pack' || v.dead || v.st === 'dead' || v.gone) continue; if (!this.visitorVisible(v)) continue;
      const corpses = this.sim.corpses || [];
      if (v.kind === 'raider' && corpses.some(c => c.kind === 'raider' && Math.hypot((c.x + 0.5) - v.x, (c.y + 0.5) - v.y) < 0.7)) continue;
      const M = MARK[v.kind]; if (!M) continue;
      const px = lerp(v.px ?? v.x, v.x, alpha), py = lerp(v.py ?? v.y, v.y, alpha); const [sx, sy] = this.toScreen(px + 0.5, py + 0.5);
      const cx = sx, cy = sy + Z * 0.32;
      g.beginPath(); g.ellipse(cx, cy, Z * 0.42, Z * 0.17, 0, 0, 7);
      g.strokeStyle = 'rgba(30,20,10,0.4)'; g.lineWidth = Math.max(3, Z * (M.w + 0.06)); g.stroke();
      g.strokeStyle = M.ring; g.lineWidth = Math.max(1.5, Z * M.w); if (M.dash) g.setLineDash(M.dash.map(d => d * Z));
      g.beginPath(); g.ellipse(cx, cy, Z * 0.42, Z * 0.17, 0, 0, 7); g.stroke(); g.setLineDash([]);
      if (this.selected === v) { g.strokeStyle = 'rgba(255,242,194,0.95)'; g.lineWidth = 2; g.beginPath(); g.ellipse(cx, cy, Z * 0.5, Z * 0.21, 0, 0, 7); g.stroke(); }
      if (!labels) continue;
      const fs = Math.max(10, Math.round(Z * 0.24)); g.font = `600 ${fs}px system-ui,sans-serif`; g.textAlign = 'center';
      const ly = sy + Z * 0.48 + Z * 0.3;
      if (M.label === 'Raider') {
        const tw = g.measureText('Raider').width, pad = 5, h = fs + 4;
        g.fillStyle = '#C8553D'; g.beginPath(); g.roundRect(sx - tw / 2 - pad, ly - fs + 2, tw + pad * 2, h, 4); g.fill();
        g.fillStyle = '#F2EBDD'; g.fillText('Raider', sx, ly);
      } else {
        const name = (v.name || 'Visitor').split(' ')[0], gr = fs * 0.3, tw = g.measureText(name).width, pad = 5;
        const gx = sx - tw / 2 - gr * 1.4, pw = tw + gr * 2.6 + pad * 2, px0 = sx - pw / 2;
        g.fillStyle = 'rgba(18,22,20,0.62)'; g.beginPath(); g.roundRect(px0, ly - fs + 2, pw, fs + 4, 4); g.fill();
        g.fillStyle = M.ring;
        if (M.glyph === 'diamond') { g.beginPath(); g.moveTo(gx, ly - fs * 0.55); g.lineTo(gx + gr, ly - fs * 0.2); g.lineTo(gx, ly + fs * 0.15); g.lineTo(gx - gr, ly - fs * 0.2); g.closePath(); g.fill(); }
        else { g.strokeStyle = M.ring; g.lineWidth = Math.max(1.2, Z * 0.03); g.beginPath(); g.arc(gx, ly - fs * 0.2, gr, 0, 7); g.stroke(); }
        g.fillStyle = '#F2EBDD'; g.fillText(name, sx + gr * 1.1, ly);
      }
      g.textAlign = 'start';
    }
  }
  drawOverlay(g) {
    const Z = this.cam.zoom;
    if (this.dragRect) { const r = this.dragRect; const [ax, ay] = this.toScreen(Math.min(r.x0, r.x1), Math.min(r.y0, r.y1)); const wd = (Math.abs(r.x1 - r.x0) + 1) * Z, ht = (Math.abs(r.y1 - r.y0) + 1) * Z; g.fillStyle = 'rgba(255,242,194,0.15)'; g.fillRect(ax, ay, wd, ht); g.strokeStyle = 'rgba(255,242,194,0.9)'; g.lineWidth = 2; g.strokeRect(ax, ay, wd, ht); }
    if (this.selTile) { const [sx, sy] = this.toScreen(this.selTile.x, this.selTile.y); g.strokeStyle = 'rgba(255,255,255,0.7)'; g.lineWidth = 2; g.strokeRect(sx + 1, sy + 1, Z - 2, Z - 2); }
  }
}
