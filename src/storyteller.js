// Storyteller pacing (v0.13, sim/visitors.md §5): two rolls a day, at 08:00 and 20:00, with a tension budget,
// cooldowns and a mercy rule. Replaces the old 1.2–2.5-day random gap. Visitor-schedule hooks are optional so
// this module runs before traders and wanderers exist.
import { mulberry32 } from './noise.js';
import { WOLF } from './animals.js';

export const TENSION = { wolves: 25, raid: 40, cold: 20, hot: 15, trader: -10, wanderer: -5, pod: -15 };
const BAD_W = {
  wolves: [0.30, 0.15, 0.40, 0.50],
  raid:   [0.20, 0.25, 0.30, 0.20],
  cold:   [0.40, 0.00, 0.30, 0.30],
  hot:    [0.10, 0.60, 0.00, 0.00],
};

export function storyInit(sim, seed) {
  sim.tension = 0;
  sim.lastBad = -1e9;
  sim.lastRaid = -1e9;
  sim._storyKey = '';
  sim.storyRng = mulberry32((seed ?? sim.world.seed) * 223 + 43);
}

export function bumpTension(sim, kind, amt) {
  const d = amt != null ? amt : (TENSION[kind] || 0);
  sim.tension = Math.max(0, Math.min(100, (sim.tension || 0) + d));
}

export function budget(sim) {
  const b = Math.min(80, 15 + 4 * sim.day);
  return b * (sim.seasonVals().si === 3 ? 1.2 : 1);
}

export function mercy(sim) {
  if (sim.pawns.some(p => p.downed || p.health < 0.5)) return 'hurt';
  if (sim.foodDays(0, true) < 1) return 'food';
  return null;
}

export function canBad(sim) {
  if (sim.day <= 2) return false;
  if (mercy(sim)) return false;
  if (sim.minute - sim.lastBad < 1.5 * 1440) return false;
  return (sim.tension || 0) < budget(sim);
}

function wolfOk(sim) {
  const A = sim.animals; if (!A) return false;
  return sim.day >= WOLF.firstDay && sim.day - A.wolfDay >= WOLF.gapDays && !A.pack && A.wolfAt < 0;
}
function raidOk(sim) {
  if (sim.day < 12 || (sim.wealth || 0) < 400) return false;
  if (sim.minute - (sim.lastRaid || -1e9) < 3 * 1440) return false;
  if (!(sim.visitors && sim.visitors.canRaid && sim.visitors.canRaid())) return false;
  return true;
}
function snapOk(sim) { return !!sim.seasonVals().snap; }
function heatOk(sim) { return sim.seasonVals().si === 1 || sim.seasonVals().si === 0; }

function pickBad(sim, r) {
  const si = sim.seasonVals().si;
  const opts = [];
  if (wolfOk(sim)) opts.push(['wolves', BAD_W.wolves[si]]);
  if (raidOk(sim)) opts.push(['raid', BAD_W.raid[si] * (si === 3 ? 0.5 : 1)]);
  if (snapOk(sim)) opts.push(['cold', BAD_W.cold[si]]);
  if (heatOk(sim)) opts.push(['hot', BAD_W.hot[si]]);
  const tot = opts.reduce((a, [, w]) => a + w, 0); if (!tot) return null;
  let x = r() * tot; for (const [k, w] of opts) { x -= w; if (x <= 0) return k; }
  return opts[opts.length - 1][0];
}

function firePod(sim) {
  const s = sim.world.start;
  const r = sim.storyRng;
  const x = s.x + Math.floor(r() * 10 - 5), y = s.y + 6 + Math.floor(r() * 4);
  sim.fx.push({ type: 'pod', x, y, t0: sim.minute });
  sim.world.addItem('meals', x, y, 8); sim.world.addItem('wood', x + 1, y, 30);
  sim.letter('Supply pod', 'A battered cargo pod streaks down near camp. Inside: survival meals and lumber. Someone out there is looking out for you.', 'good', 'pod');
  for (const p of sim.pawns) sim.addThought(p, 'hope', 'Supplies from the sky', 6, 720);
  bumpTension(sim, 'pod');
}

function fireBeauty(sim) {
  const A = sim.animals;
  if (A && A.herds.length < A.herdCap() && A.deer.length < 6) { A.spawnHerd(true); sim.letter('Quiet valley', 'A herd of deer drifts into the meadow. For a moment the valley is still.', 'good', 'deer'); }
  else sim.letter('Quiet valley', 'The light sits on the grass and the valley is still. A good, quiet moment.', 'good', 'info');
}

function fireBad(sim, kind) {
  if (kind === 'wolves') {
    const r = sim.storyRng;
    sim.animals.scheduleWolves(sim.minute + 60 + Math.floor(r() * 240));
    bumpTension(sim, 'wolves'); sim.lastBad = sim.minute;
    return;
  }
  if (kind === 'raid') {
    if (sim.visitors && sim.visitors.startRaid) sim.visitors.startRaid();
    bumpTension(sim, 'raid'); sim.lastBad = sim.minute; sim.lastRaid = sim.minute;
    return;
  }
  if (kind === 'cold') {
    sim.coldSnapUntil = sim.minute + 900;
    sim.letter('Cold snap', 'The air turns sharp and still. Temperatures will plunge for most of a day. Tender crops may die; colonists will want warmth.', 'bad', 'cold');
    bumpTension(sim, 'cold'); sim.lastBad = sim.minute;
    return;
  }
  sim.heatWaveUntil = sim.minute + 900;
  sim.letter('Heat wave', 'The air hangs heavy and still. It will stay hot for most of a day. Colonists will want shade and water.', 'bad', 'hot');
  bumpTension(sim, 'hot'); sim.lastBad = sim.minute;
}

function fireGood(sim, slot) {
  const r = sim.storyRng, hungry = mercy(sim) === 'food';
  const V = sim.visitors;
  const wanderDue = V && V.wanderDue && V.wanderDue();
  // when cooked food is short, a pod is the likely good event
  const podW = hungry ? 0.7 : 0.4, wanW = wanderDue ? 0.3 : 0, beauW = 0.3;
  const tot = podW + wanW + beauW; let x = r() * tot;
  if (x < podW) return firePod(sim);
  x -= podW;
  if (wanderDue && x < wanW && V.spawnWanderer) return V.spawnWanderer();
  fireBeauty(sim);
}

export function fixedDue(sim, slot) {
  const V = sim.visitors;
  if (V && V.fixedDue) return V.fixedDue(slot);
  return false;
}

export function storyTick(sim) {
  const tod = ((sim.minute % 1440) + 1440) % 1440;
  if (tod === 0 && sim.minute > 0) sim.tension = Math.max(0, (sim.tension || 0) - 12);
  const slot = tod === 480 ? 'day' : tod === 1200 ? 'night' : null;
  if (!slot) return;
  const key = sim.day + slot;
  if (sim._storyKey === key) return;
  sim._storyKey = key;
  const r = sim.storyRng;
  if (fixedDue(sim, slot)) return;
  if (canBad(sim) && r() < 0.35) {
    const k = pickBad(sim, r); if (k) { fireBad(sim, k); return; }
  }
  const goodChance = mercy(sim) === 'food' ? 0.55 : 0.25;
  if (r() < goodChance) fireGood(sim, slot);
}

export function storySave(sim) {
  return { tension: sim.tension || 0, lastBad: sim.lastBad ?? -1e9, lastRaid: sim.lastRaid ?? -1e9, storyKey: sim._storyKey || '', rng: sim.storyRng ? sim.storyRng.state() : 0 };
}
export function storyLoad(sim, d) {
  if (!d) return;
  sim.tension = d.tension || 0; sim.lastBad = d.lastBad ?? -1e9; sim.lastRaid = d.lastRaid ?? -1e9; sim._storyKey = d.storyKey || '';
  if (d.rng != null && sim.storyRng) sim.storyRng.setState(d.rng);
}
