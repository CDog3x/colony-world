// Season clock and tables from sim/seasons.md (Colony Systems).
// yearDay 0–23; game day 1 is yearDay 2 (spring, index 2). First winter is game day 17.
import { clamp, lerp, smooth } from './noise.js';

export const YEAR = 24;
export const SEASON_LEN = 6;
export const SEASON_NAMES = ['Spring', 'Summer', 'Autumn', 'Winter'];
export const SHIFT = 2; // added to floor(minute/1440) to get yearDay

// Mid-season anchors (yearDay). Values lerp with smoothstep between these.
const ANCHORS = [2.5, 8.5, 14.5, 20.5];

export const TBL = {
  dayLen: [13, 15, 11, 9],
  meanT: [12, 20, 10, -4],
  swing: [6.5, 7.5, 6.0, 4.5],
  rainMul: [1.2, 0.8, 1.3, 1.0],
  fogChance: [0.25, 0.10, 0.40, 0.15],
  burnH: [3.0, 2.5, 3.0, 4.0],
  crop: [1.0, 1.15, 0.75, 0],
  berry: [0.6, 1.0, 1.3, 0],
  tree: [1.0, 1.0, 0.5, 0],
  wolf: [0.10, 0.05, 0.20, 0.35],
  snap: [-17, 0, -17, -12],
};

export function yearDayOf(day) { return (((day - 1 + SHIFT) % YEAR) + YEAR) % YEAR; }

export function yearPos(minute) {
  let x = minute / 1440 + SHIFT;
  x %= YEAR; if (x < 0) x += YEAR;
  return x;
}

export function seasonIndex(yd) { return Math.floor((((yd % YEAR) + YEAR) % YEAR) / SEASON_LEN); }
export function dayInSeason(yd) { return (((yd % YEAR) + YEAR) % YEAR) % SEASON_LEN; }
export function seasonName(yd) { return SEASON_NAMES[seasonIndex(yd)]; }
export function sunriseOf(dayLen) { return 12 - dayLen / 2; }

export function canSow(yd) {
  const si = seasonIndex(yd), d = dayInSeason(yd);
  if (si === 0 || si === 1) return true;
  if (si === 2) return d <= 2;
  return false;
}

export function interp(yp, key) {
  const vals = TBL[key];
  let x = yp < ANCHORS[0] ? yp + YEAR : yp;
  const extA = [2.5, 8.5, 14.5, 20.5, 26.5], extS = [0, 1, 2, 3, 0];
  let i = 0; while (i < 3 && extA[i + 1] <= x) i++;
  const u = smooth(0, 1, (x - extA[i]) / (extA[i + 1] - extA[i]));
  return lerp(vals[extS[i]], vals[extS[i + 1]], u);
}

export function seasonValues(yp) {
  const yd = ((yp % YEAR) + YEAR) % YEAR;
  const si = seasonIndex(yd);
  const dayLen = interp(yp, 'dayLen');
  const rise = sunriseOf(dayLen);
  return {
    yp, yd, si, name: SEASON_NAMES[si], dayIn: dayInSeason(yd),
    dayLen, sunrise: rise, sunset: rise + dayLen,
    meanT: interp(yp, 'meanT'), swing: interp(yp, 'swing'),
    rainMul: interp(yp, 'rainMul'), fogChance: interp(yp, 'fogChance'), burnH: interp(yp, 'burnH'),
    crop: TBL.crop[si], berry: TBL.berry[si], tree: TBL.tree[si], wolf: TBL.wolf[si],
    snap: TBL.snap[si],
  };
}

export function daylightAt(h, dayLen) {
  const rise = sunriseOf(dayLen);
  return clamp(Math.sin(((h - rise) / dayLen) * Math.PI) * 1.3, 0, 1);
}

export function outdoorTempAt(minute, weather, vals, ev = {}) {
  const h = ((minute % 1440) + 1440) % 1440 / 60, d = minute / 1440;
  let t = vals.meanT + Math.sin(d * 0.35) * 3 + vals.swing * Math.sin(((h - 9) / 24) * Math.PI * 2);
  t -= (weather.rain || 0) * 4 + (weather.cloud || 0) * 1.5;
  if (minute < (ev.coldSnapUntil ?? -1)) t += ev.snap ?? vals.snap;
  if (minute < (ev.heatWaveUntil ?? -1)) t += ev.heat ?? 9;
  return t;
}

// D = fog × (1 − smoothstep(0.5, burnH, hoursAfterSunrise)). Full density until 0.5 h after sunrise.
export function fogDensity(fog, hour, sunrise, burnH) {
  if (!fog) return 0;
  let hs = hour - sunrise; if (hs < -6) hs += 24;
  return fog * (1 - smooth(0.5, burnH, hs));
}

export function snowStage(cover, prev = 0) {
  const raw = Math.max(0, Math.min(4, Math.round(cover * 4)));
  if (raw === prev) return prev;
  if (raw === prev + 1) { const b = (prev + 0.5) / 4; if (cover < b + 0.04) return prev; }
  else if (raw === prev - 1) { const b = (prev - 0.5) / 4; if (cover > b - 0.04) return prev; }
  return raw;
}
