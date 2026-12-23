// Health, downed and the death clock (v0.14, sim/health.md §§1–5, 7, 9).
// Health = 1 − sum(sev). Downed at < 0.25. A running deathClock is the only thing that kills;
// bleeding sev growth only changes health. The clock pauses while someone is tending or carrying.
import { K, T } from './world.js';
import { clamp } from './noise.js';

export const BLEED_TICKS = 1920; // 8 game hours
export const COLD_TICKS = 2880;  // 12 game hours
export const FLOOR_TICKS = 480;  // 2 h floor from a new cause (does not change deathClockFull)
export const WARN_4H = 960;
export const WARN_2H = 480;
export const TEND_TICKS = 120;
export const BLEED_KINDS = new Set(['bite', 'cut']);

export function healthFields(day = 1) {
  return { exposure: 0, deathClock: null, deathClockFull: null, deathCause: null, clockWarned: 0, downedAt: 0, joinedDay: day, beingTended: false, beingCarried: false };
}

export function nearFire(sim, x, y, r = 4) {
  for (const f of sim.fires) if (Math.hypot(f.x + 0.5 - x, f.y + 0.5 - y) < r) return true;
  return false;
}

export function isColdExposed(sim, p) {
  const w = sim.world, x = p.tx, y = p.ty;
  if (w.roof[w.idx(x, y)]) return false;
  if (sim.tempAt(x, y) >= 0) return false;
  if (nearFire(sim, x + 0.5, y + 0.5, 4)) return false;
  return true;
}

export function isFrosting(sim, p) {
  const w = sim.world, x = p.tx, y = p.ty;
  if (w.roof[w.idx(x, y)]) return false;
  if (sim.tempAt(x, y) >= -8) return false;
  if (nearFire(sim, x + 0.5, y + 0.5, 4)) return false;
  return true;
}

export function bleedingUntended(p) {
  return (p.injuries || []).some(i => i.bleeding && !i.tended);
}

// Blood loss, cold, or wounds (both). Null if neither cause is true.
export function clockCause(sim, p) {
  const bleed = bleedingUntended(p), cold = isColdExposed(sim, p);
  if (bleed && cold) return 'wounds';
  if (bleed) return 'blood';
  if (cold) return 'cold';
  return null;
}

export function clockPaused(p) { return !!(p.beingTended || p.beingCarried); }

export function anyDeathClock(sim) {
  return sim.pawns.some(p => p.deathClock != null) || (sim.visitors && sim.visitors.list.some(v => v.kind === 'raider' && v.deathClock != null));
}

export function addInjury(p, kind, sev) {
  const inj = p.injuries || (p.injuries = []);
  const rec = { kind, sev: Math.round(sev * 1000) / 1000, bleeding: BLEED_KINDS.has(kind), tended: !BLEED_KINDS.has(kind) };
  if (inj.length >= 3) { const worst = inj.reduce((a, b) => b.sev > a.sev ? b : a); worst.sev += rec.sev; if (rec.bleeding) { worst.bleeding = true; worst.tended = false; } }
  else inj.push(rec);
  return rec;
}

export function setHealth(sim, p) {
  p.health = clamp(1 - (p.injuries || []).reduce((a, i) => a + i.sev, 0), 0, 1);
  if (sim && p.name && !p.kind) {
    const n = p.injuries.length;
    if (n) sim.addThought(p, 'pain', 'In pain', -Math.min(10, 4 * n));
    else sim.dropThought(p, 'pain');
  }
}

export function tendInjuries(p, poultice) {
  for (const i of p.injuries) { i.bleeding = false; i.tended = true; if (poultice) i.poultice = true; }
}

export function healRate(p, inBed, byFire = false) {
  // §9: bed 0.012 tended / 0.004 untended; downed by campfire 0.008 / 0.003; awake 0.004 / 0.001. Frost heals as tended. Poultice ×2.
  return (i) => {
    const tended = i.tended || i.kind === 'frost';
    let r = inBed ? (tended ? 0.012 : 0.004) : byFire ? (tended ? 0.008 : 0.003) : (tended ? 0.004 : 0.001);
    if (i.poultice) r *= 2;
    return r;
  };
}

export function inBed(p) {
  return !!(p.asleep && p.js && p.js.spot && p.js.spot.bed) || !!(p.downed && p.js && p.js.spot && p.js.spot.bed) || !!(p.inBed);
}

// Once per game hour.
export function hourTick(sim, p) {
  if (isFrosting(sim, p)) p.exposure = (p.exposure || 0) + 1;
  else p.exposure = Math.max(0, (p.exposure || 0) - 2);

  if ((p.exposure || 0) > 1 && !p.kind) {
    const frost = (p.injuries || []).find(i => i.kind === 'frost');
    if (frost) frost.sev = Math.round((frost.sev + 0.05) * 1000) / 1000;
    else addInjury(p, 'frost', 0.05);
  }

  for (const i of p.injuries || []) {
    if (i.bleeding && !i.tended) i.sev = Math.round((i.sev + 0.02) * 1000) / 1000; // affects health only; the clock is what kills
  }

  if (p.injuries && p.injuries.length) {
    const byFire = !!(p.downed && !inBed(p) && nearFire(sim, p.x + 0.5, p.y + 0.5, 4));
    const rate = healRate(p, inBed(p), byFire);
    for (const i of p.injuries) i.sev = Math.max(0, i.sev - rate(i));
    p.injuries = p.injuries.filter(i => i.sev > 0.0005);
  }
  setHealth(sim, p);
}

export function goDown(sim, p, src) {
  if (p.downed) return;
  sim.endJob && sim.endJob(p);
  p.downed = true; p.asleep = false; p.fight = null; p.jobName = 'Downed'; p.downedAt = sim.stats.ticks;
  startClock(sim, p);
  if (p.kind) return; // raiders: letter/log is the caller's job
  const who = p.name.split(' ')[0];
  const cause = p.deathCause;
  const why = cause === 'cold' ? ' and freezing.' : cause === 'blood' || cause === 'wounds' ? ' and bleeding.' : '.';
  sim.letter(who + ' is down', who + ' is down' + why, 'bad', src && src.kind === 'raider' ? 'raid' : 'wolf', { slow: true, jump: p.id, rescue: true });
}

export function startClock(sim, p, fromNewCause) {
  const cause = clockCause(sim, p);
  if (!cause) return;
  if (p.deathClock == null) {
    const full = cause === 'cold' ? COLD_TICKS : BLEED_TICKS;
    p.deathClock = full; p.deathClockFull = full; p.deathCause = cause; p.clockWarned = 0;
  } else {
    p.deathCause = cause;
    if (fromNewCause) p.deathClock = Math.max(p.deathClock, FLOOR_TICKS); // 2 h floor; deathClockFull stays
  }
}

export function getUp(sim, p) {
  if (!p.downed) return;
  p.downed = false; p.jobName = 'Idle'; p.beingTended = false; p.beingCarried = false;
  if (p.deathClock != null && p.deathClock > 0 && !p.kind) sim.addThought(p, 'nearlydied', 'Nearly died', -5, 2880);
  // clock value is kept so a later re-bleed continues from here
  if (p.kind) return;
  sim.log(p.name.split(' ')[0] + ' gets back up.', 'hurt');
}

// Per tick for a downed (or clock-holding) pawn. Returns 'die' when the clock hits 0.
export function clockTick(sim, p) {
  const cause = clockCause(sim, p);
  if (cause) startClock(sim, p, false);
  if (p.deathClock == null) return null;
  if (cause) p.deathCause = cause;
  if (!cause || clockPaused(p) || !p.downed) return null; // only counts down while downed and the cause is still true, and not paused
  p.deathClock--;
  if (!p.kind && p.clockWarned < 1 && p.deathClock <= WARN_4H) {
    p.clockWarned = 1;
    const who = p.name.split(' ')[0];
    const msg = p.deathCause === 'cold' ? who + ' is freezing. About 4 hours left.' : who + ' is losing blood. About 4 hours left.';
    sim.log(msg, 'hurt');
  }
  if (!p.kind && p.clockWarned < 2 && p.deathClock <= WARN_2H) {
    p.clockWarned = 2;
    const who = p.name.split(' ')[0];
    const msg = p.deathCause === 'cold' ? who + ' is freezing. About 2 hours left.' : who + ' is losing blood. About 2 hours left.';
    sim.letter(who + ' is fading', msg, 'bad', 'hurt', { slow: true, jump: p.id, rescue: true });
  }
  if (p.deathClock <= 0) { p.deathClock = 0; return 'die'; }
  return null;
}

export function tryGetUp(sim, p) {
  // v0.17 #7: a downed colonist recovers once health is back above 0.30 either in a bed or beside a lit campfire
  if (p.downed && p.health > 0.30 && (inBed(p) || nearFire(sim, p.x + 0.5, p.y + 0.5, 4))) getUp(sim, p);
}

export function onInjured(sim, p, rec, src) {
  setHealth(sim, p);
  if (p.health < 0.25) goDown(sim, p, src);
  else if (rec && rec.bleeding && p.deathClock != null) startClock(sim, p, true);
}

export function pickGraveTile(sim) {
  const w = sim.world, c = w.start, cells = [];
  for (let i = 0; i < w.zone.length; i++) if (w.zone[i] === 3 && w.thingAt[i] < 0 && w.walkable(i % w.W, (i / w.W) | 0)) cells.push({ x: i % w.W, y: (i / w.W) | 0 });
  if (cells.length) return cells[0];
  const meadow = (x, y) => w.inb(x, y) && w.walkable(x, y) && w.thingAt[w.idx(x, y)] < 0 && (w.terrain[w.idx(x, y)] === T.GRASS || w.terrain[w.idx(x, y)] === T.LUSH) && !w.path[w.idx(x, y)];
  const cands = [];
  for (let y = c.y - 12; y <= c.y + 12; y++) for (let x = c.x - 12; x <= c.x + 12; x++) {
    const d = Math.hypot(x - c.x, y - c.y); if (d < 6 || d > 12) continue;
    if (meadow(x, y)) cands.push({ x, y, d });
  }
  cands.sort((a, b) => a.d - b.d);
  if (cands[0]) return cands[0];
  for (let r = 6; r <= 16; r++) for (let y = c.y - r; y <= c.y + r; y++) for (let x = c.x - r; x <= c.x + r; x++) {
    const d = Math.hypot(x - c.x, y - c.y); if (d < 6 || d > 16) continue;
    if (w.inb(x, y) && w.walkable(x, y) && w.thingAt[w.idx(x, y)] < 0) return { x, y };
  }
  return null;
}

export function makeCorpse(sim, p, cause) {
  const days = Math.max(0, sim.day - (p.joinedDay || 1));
  const id = (sim.nextCorpseId = (sim.nextCorpseId || 1));
  sim.nextCorpseId++;
  const c = { id, pawnId: p.id ?? null, name: p.name || 'a raider', race: p.race || 'human', look: { ...(p.look || {}) }, x: Math.floor(p.x), y: Math.floor(p.y), fx: p.x, fy: p.y, diedAt: sim.minute, cause, daysInColony: days, shrouded: false, buried: false, kind: p.kind || null };
  sim.corpses.push(c);
  return c;
}

export function deathMoods(sim) {
  const now = sim.minute;
  const diedN = (p) => p.thoughts.filter(t => String(t.id).startsWith('died:')).reduce((a, t) => a + t.val, 0);
  for (const c of sim.corpses) {
    if (c.buried) continue;
    const key = c.pawnId != null ? c.pawnId : 's' + c.id;
    for (const p of sim.pawns) {
      if (c.kind === 'raider') continue;
      if (diedN(p) > -20 && !p.thoughts.some(t => t.id === 'died:' + key)) sim.addThought(p, 'died:' + key, c.name.split(' ')[0] + ' died', -10, 3 * 1440);
      if (now >= c.diedAt + 1440) sim.addThought(p, 'unburied:' + key, c.name.split(' ')[0] + ' lies unburied', -4); // until buried
      if (Math.hypot((p.x + 0.5) - (c.fx + 0.5), (p.y + 0.5) - (c.fy + 0.5)) <= 6 && sim.animals.ray(p.x + 0.5, p.y + 0.5, c.fx + 0.5, c.fy + 0.5))
        sim.addThought(p, 'sawbody:' + key, 'Saw ' + c.name.split(' ')[0] + "'s body", -6, 720);
    }
    if (c.kind === 'raider') for (const p of sim.pawns) {
      if (Math.hypot((p.x + 0.5) - (c.fx + 0.5), (p.y + 0.5) - (c.fy + 0.5)) <= 6 && sim.animals.ray(p.x + 0.5, p.y + 0.5, c.fx + 0.5, c.fy + 0.5))
        sim.addThought(p, 'sawstranger:' + c.id, 'Saw a dead stranger', -2, 360);
    }
  }
}

export function visitGraves(sim) {
  for (const gr of sim.graves || []) {
    if ((gr.dug || 0) < 1) continue;
    for (const p of sim.pawns) {
      if (p.asleep || p.downed) continue;
      if (Math.hypot(p.x - gr.x, p.y - gr.y) > 2) continue;
      if (p.thoughts.some(t => String(t.id).startsWith('remember:') && t._day === sim.day)) continue;
      const who = (gr.name || 'them').split(' ')[0];
      sim.addThought(p, 'remember:' + (gr.corpseId || gr.id), 'Remembering ' + who, 1, 360);
      const th = p.thoughts.find(t => t.id === 'remember:' + (gr.corpseId || gr.id)); if (th) th._day = sim.day;
    }
  }
}

export function laidToRest(sim, corpse, x, y) {
  const key = corpse.pawnId != null ? corpse.pawnId : 's' + corpse.id;
  for (const p of sim.pawns) {
    sim.dropThought(p, 'unburied:' + key);
    if (!p.asleep && Math.hypot(p.x - x, p.y - y) <= 10) sim.addThought(p, 'rest:' + key, 'Laid ' + corpse.name.split(' ')[0] + ' to rest', 4, 1440);
  }
  corpse.buried = true; corpse.buriedAt = sim.minute;
}

export function chipStillShown(sim, fallen) {
  const dur = 3 * 1440, after = 12 * 60;
  const until = (fallen.diedAt || 0) + dur;
  const buried = (sim.corpses.find(c => c.pawnId === fallen.id) || {}).buriedAt;
  const hold = buried != null ? Math.max(until, buried + after) : until;
  return sim.minute < hold;
}

export function daysWithColony(n) { return !(n > 0) ? '<1 day' : (n + ' day' + (n === 1 ? '' : 's')); }
