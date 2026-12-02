// Port of art/tools/seasons-data.mjs (World Art). src/ copy; art/ is not edited.
// Season look tables for art/seasons.md (World Art). Hex = DAY-authored palette (the light map grades it at runtime).
// Same shape as src/sprites.js P: 3-stop ramps [shadow, mid, light]. Numeric ramps match render.js LUSHP / sprites.js PINE5.
// Used by art/tools/render-seasons.mjs to drive the real v0.8 renderer (an in-memory copy, src/ untouched).
export const SNOW = ['#8C98A8', '#BCC6CE', '#DCE0DE'];   // snow ramp: blue-grey shadow, mid, lit (lit capped, see seasons.md §6)
export const ICE = ['#6F8C98', '#A9C0C6', '#D2DEDE'];    // shore ice on the stream
export const FROST = '#B7C2BC';                          // hoar-frost tint on grass tips (late autumn stage)
export const FLAKE = '#FFFFFF', FAR_FLAKE = '#8E9AAA';     // falling snow near / far layer, multiplied by the ambient grade before drawing
export const SNOWFALL_GRADE = '#E2E6EC';                 // extra overcast multiply while it snows (x snowfall intensity)

// literal colour swaps: decor strokes in render.js bakeDecor and a few sprite literals that are not in P today
const AUTUMN_SWAP = {
  "'rgba(170,186,92,0.8)'": 'rgba(198,172,96,0.8)', "'rgba(52,80,28,0.85)'": 'rgba(80,70,30,0.85)', "'rgba(86,116,44,0.85)'": 'rgba(128,110,48,0.85)',
  "'rgba(18,30,12,0.6)'": 'rgba(30,26,12,0.6)', "'rgba(40,62,22,0.6)'": 'rgba(70,60,24,0.6)', "'rgba(96,124,58,0.5)'": 'rgba(130,112,58,0.5)',
  "'rgba(178,198,104,0.55)'": 'rgba(210,186,110,0.55)', "'rgba(30,48,18,0.35)'": 'rgba(48,40,18,0.35)',
  "'#2f4a1e'": '#5a3a1a', "'#4a6a2a'": '#8a5a24', "'#3d5c25'": '#6e4a20', "'#5f8236'": '#a8702e',
  "'#4f6a28'": '#7a6a30', "'#93a855'": '#c4ac62',
  "'rgba(126,160,72,0.95)'": 'rgba(196,120,52,0.95)', "'rgba(66,100,40,0.95)'": 'rgba(140,70,34,0.95)', "'rgba(34,58,24,0.95)'": 'rgba(70,40,22,0.95)',
  "'#6d7a3a'": '#9a8a4a', "'#495a26'": '#6a5a2c', "'rgba(214,226,140,0.55)'": 'rgba(244,190,100,0.55)',
};
const WINTER_SWAP = {
  "'rgba(170,186,92,0.8)'": 'rgba(168,154,108,0.8)', "'rgba(52,80,28,0.85)'": 'rgba(66,60,40,0.85)', "'rgba(86,116,44,0.85)'": 'rgba(104,94,62,0.85)',
  "'rgba(18,30,12,0.6)'": 'rgba(26,26,20,0.6)', "'rgba(40,62,22,0.6)'": 'rgba(58,54,38,0.6)', "'rgba(96,124,58,0.5)'": 'rgba(104,98,74,0.5)',
  "'rgba(178,198,104,0.55)'": 'rgba(176,164,120,0.55)', "'rgba(30,48,18,0.35)'": 'rgba(40,46,64,0.3)',
  "'#2f4a1e'": '#3e2e1e', "'#4a6a2a'": '#5e4430', "'#3d5c25'": '#4e3a26', "'#5f8236'": '#7a5a3a',
  "'#4f6a28'": '#6a6046', "'#93a855'": '#a89a70',
  "'rgba(126,160,72,0.95)'": 'rgba(120,96,70,0.95)', "'rgba(66,100,40,0.95)'": 'rgba(80,62,46,0.95)', "'rgba(34,58,24,0.95)'": 'rgba(44,36,30,0.95)',
  "'#6d7a3a'": '#8a7e5a', "'#495a26'": '#5a5038',
};
const COOL_SHADOW = [["'rgba(20,32,15,", 'rgba(32,40,66,']]; // baked tree / pawn / roof shadows go blue on snow

const AUTUMN = {
  P: { grass: ['#434A20', '#7F7A36', '#B9A65A'], floor: ['#2A2213', '#4E3C1E', '#7A5C30'],
       oak: ['#3A1C10', '#8C3F1C', '#D58E3C'], birch: ['#4A3812', '#B48C24', '#EACB56'] },
  LUSH: [[62, 72, 32], [114, 118, 52], [170, 164, 88]],
  BUSH: [['#3A1E14', '#7C3A22', '#BC6E3C'], ['#262216', '#56482A', '#8A7A46'], ['#3C2E14', '#8A6826', '#CAA24A']],
  CROP: ['#3A3A1A', '#7C7A36', '#BCB25E'],
  swap: AUTUMN_SWAP, noFlowers: true,
};
const WINTER_BASE = {
  P: { grass: ['#3C3C26', '#666040', '#908A62'], floor: ['#24231A', '#3A3628', '#58533C'], water: ['#182F3A', '#335862', '#98BABE'],
       pine: ['#13261E', '#26402F', '#4A6448'], shadow: '#1E2436' },
  LUSH: [[60, 60, 38], [102, 96, 64], [144, 138, 98]],
  PINE5: [[12, 28, 22], [20, 40, 32], [38, 64, 50], [70, 98, 72], [112, 136, 96]],
  BUSH: [['#221C14', '#43382A', '#665844'], ['#1C1E18', '#363A2C', '#586048'], ['#262016', '#4C4030', '#72644A']],
  swap: WINTER_SWAP, prefix: COOL_SHADOW, noFlowers: true, bare: true, noBerries: true, fallow: true,
};

// tint: season grade, multiplied into the ambient (day/night/rain) grade in Renderer.ambient(). Summer = identity.
export const SEASONS = {
  spring: { name: 'Spring', tint: '#F8FFF4', crops: [0.08, 0.35],
    P: { grass: ['#355A20', '#669434', '#A8CC5E'], oak: ['#1E3818', '#44702C', '#9CC458'], birch: ['#2E541E', '#7AA840', '#BCD670'] },
    LUSH: [[40, 74, 26], [80, 126, 46], [140, 184, 86]], CROP: ['#24461A', '#54983A', '#A8D86A'] },
  summer: { name: 'Summer', tint: '#FFFFFF', crops: [0.4, 1.0] },                     // today's authored palette, unchanged
  autumn: { name: 'Autumn', tint: '#FFF1DE', crops: [1.0, 1.0], ...AUTUMN },
  frost:  { name: 'Late autumn (frost)', tint: '#F2F2F0', crops: null, ...AUTUMN, frost: 0.85, ice: 0.3,
    P: { ...AUTUMN.P, oak: ['#2E1A12', '#6A3420', '#A8683A'], birch: ['#3A3016', '#7A6A30', '#B4A060'] } },  // leaves thinning, browner
  snow1:  { name: 'Winter, first snow (stage 1 of 2)', tint: '#EDF1F8', nightTint: '#DCE2EE', crops: null, ...WINTER_BASE, snow: 0.45, ice: 0.55 },
  winter: { name: 'Winter (full cover)', tint: '#E8EEF8', nightTint: '#D2DAEA', crops: null, ...WINTER_BASE, snow: 1.0, ice: 0.95 },
};
export const NIGHT = '#5C6C9E', DAY = '#FFF6E6', GOLDEN = '#FFD39A', RAIN = '#A7B0AC';

import { lerp } from './noise.js';
import { snowStage as quantizeSnow } from './seasons.js';
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

const SUMMER_P = {
  dirt: ['#4E3824', '#7E6040', '#B08E5E'], tilled: ['#2F2116', '#4A3522', '#6B5034'],
  grass: ['#3A5420', '#6A8632', '#A2B65A'], floor: ['#1F2E17', '#34481F', '#566D33'],
  oak: ['#1E3318', '#3E6028', '#86A64C'], birch: ['#2E4A1C', '#6E8F3A', '#A6BC5C'], pine: ['#152A20', '#2A4632', '#4F6E4A'],
  water: ['#1B3A44', '#3A6B6C', '#A6D0C4'], bark: ['#33251A', '#5A422E', '#D8D1C1'], timber: ['#553820', '#8C6236', '#C99D63'],
  stone: ['#47453F', '#78756B', '#B4AE9C'], lichen: '#9AA05A', shadow: '#14200F', ink: '#241C16',
};
export const LUSH0 = [[44, 68, 26], [84, 116, 44], [138, 168, 80]];
export const PINE50 = [[13, 30, 22], [21, 42, 32], [42, 70, 50], [79, 110, 74], [128, 152, 96]];
export const BUSH0 = [['#1E3318', '#3F6A2E', '#7FA653'], ['#14261A', '#2E5232', '#5E8A54'], ['#2A4018', '#5C8030', '#A6BE5E']];
export const CROP0 = ['#24401A', '#4E8A34', '#9CCB62'];

export function lerpHex(a, b, t) {
  const A = hex(a), B = hex(b);
  return '#' + [0, 1, 2].map(i => Math.round(A[i] + (B[i] - A[i]) * t).toString(16).padStart(2, '0')).join('');
}
export function lerpRamp(a, b, t) { return a.map((h, i) => lerpHex(h, b[i], t)); }
function lerpRGB(a, b, t) { return a.map((v, i) => Math.round(v + (b[i] - v) * t)); }

function strip(q) { return q.replace(/^'|'$/g, ''); }
function packSwap(swap, prefix) {
  const _swap = {}; if (swap) for (const [a, b] of Object.entries(swap)) _swap[strip(a)] = b;
  const _prefix = (prefix || []).map(([a, b]) => [a.replace(/^'/, ''), b]);
  return { _swap, _prefix };
}

// Palette step name from integer yearDay (art/seasons.md §9.2).
export function paletteStep(yearDay) {
  const si = Math.floor((((yearDay % 24) + 24) % 24) / 6), d = (((yearDay % 24) + 24) % 24) % 6;
  if (si === 0) return d <= 1 ? 'thaw' : 'spring';
  if (si === 1) return 'summer';
  if (si === 2) return d <= 1 ? 'turning' : d <= 3 ? 'autumn' : 'frost';
  return 'winter';
}

function baseLook(name, extra = {}) {
  const src = SEASONS[name] || SEASONS.summer;
  const S = { name: src.name, tint: src.tint, nightTint: src.nightTint || src.tint, crops: src.crops,
    P: { ...SUMMER_P, ...(src.P || {}) }, LUSH: src.LUSH || LUSH0, PINE5: src.PINE5 || PINE50,
    BUSH: src.BUSH || BUSH0, CROP: src.CROP || CROP0, swap: src.swap, prefix: src.prefix,
    noFlowers: !!src.noFlowers, bare: !!src.bare, noBerries: !!src.noBerries, fallow: !!src.fallow,
    frost: src.frost || 0, ice: src.ice || 0, snow: src.snow || 0, ...extra };
  Object.assign(S, packSwap(S.swap, S.prefix));
  S._SNOW = SNOW.map(hex); S._ICE = ICE.map(hex); S._FROST = hex(FROST);
  S._tint = hex(S.tint); S._ntint = hex(S.nightTint); S._sfg = hex(SNOWFALL_GRADE);
  S.shadow = S.prefix ? '32,40,66' : '20,32,15';
  return S;
}

export function lookFor(step, snowSt = 0) {
  const amt = snowSt / 4;
  if (step === 'thaw') {
    const L = baseLook('spring', { name: 'Thaw' });
    L.P.grass = lerpRamp(SEASONS.winter.P.grass, SEASONS.spring.P.grass, 0.5);
    L.LUSH = [0, 1, 2].map(i => lerpRGB(SEASONS.winter.LUSH[i], SEASONS.spring.LUSH[i], 0.5));
    L.snow = amt; L.ice = Math.min(0.4, amt * 0.8);
    return L;
  }
  if (step === 'turning') {
    const A = baseLook('autumn', { name: 'Turning' });
    const P = { ...SUMMER_P };
    for (const k of Object.keys(SEASONS.autumn.P)) P[k] = lerpRamp(SUMMER_P[k] || SEASONS.autumn.P[k], SEASONS.autumn.P[k], 0.5);
    A.P = P;
    A.LUSH = SEASONS.autumn.LUSH.map((row, i) => lerpRGB(LUSH0[i], row, 0.5));
    A.CROP = lerpRamp(CROP0, SEASONS.autumn.CROP, 0.5);
    A.noFlowers = false; // flowers still out at the turn
    A.snow = 0; A.frost = 0; A.ice = 0;
    return A;
  }
  if (step === 'winter') {
    const first = snowSt <= 2;
    const L = baseLook(first && snowSt > 0 ? 'snow1' : 'winter');
    L.snow = amt;
    L.ice = Math.max(L.ice || 0, 0.4 + amt * 0.55);
    if (snowSt === 0) { L.tint = '#E8EEF8'; L.nightTint = '#D2DAEA'; L._tint = hex(L.tint); L._ntint = hex(L.nightTint); L.ice = 0.4; }
    return L;
  }
  if (step === 'spring') { const L = baseLook('spring'); L.snow = amt; return L; }
  if (step === 'autumn') { const L = baseLook('autumn'); L.snow = 0; return L; }
  if (step === 'frost') { const L = baseLook('frost'); return L; }
  const L = baseLook('summer'); L.snow = amt; return L; // summer identity; snow almost never
}

export { SUMMER_P, quantizeSnow as snowStageOf };
export const FLAKE_HEX = FLAKE, FAR_FLAKE_HEX = FAR_FLAKE;
