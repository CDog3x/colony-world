// People (v0.8): skills + XP, races, traits. ONE data table: numbers follow Colony Systems' sim/skills-races.md
// (adopted 2026-11-29); race names / palettes / silhouettes are placeholders until World Art's art/races.md lands.
// Plain data + small pure functions. The sim calls gainXP() and derive(); render + creation screen read the same tables.

// ---- skills (spec §1, §4) -----------------------------------------------------------------------------------------
export const SKILLS = {
  build:     { label: 'Building',    icon: '🔨', desc: 'Build speed' },
  mine:      { label: 'Mining',      icon: '⛏', desc: 'Mining speed' },
  wood:      { label: 'Woodcutting', icon: '🪓', desc: 'Chop speed and wood yield' },
  plants:    { label: 'Plants',      icon: '🌿', desc: 'Sow / harvest speed, crop and berry yield' },
  haul:      { label: 'Hauling',     icon: '📦', desc: 'Carry capacity and walk speed while carrying' },
  awareness: { label: 'Awareness',   icon: '👁', desc: 'Sight and hearing range' },
  cook:      { label: 'Cooking',     icon: '🍳', desc: 'Cook speed and meal quality' },
};
export const SKILL_KEYS = Object.keys(SKILLS);
export const MAX_LEVEL = 10;
export const xpTotal = L => 300 * L * L + 200 * L;               // cumulative XP to reach level L (spec §3)
export const xpNeed = L => xpTotal(L + 1) - xpTotal(L);           // XP from L to L+1
export const speedOf = L => 0.75 + 0.05 * L, yieldOf = L => 0.85 + 0.03 * L, carryOf = L => Math.round(40 + 2 * L);
export const carrySpeedOf = L => 0.88 + 0.024 * L, rangeOf = L => 0.85 + 0.03 * L;
export const TOOL_SKILL = { chop: 'wood', mine: 'mine', hammer: 'build', hoe: 'plants', pick: 'plants', cook: 'cook' };
export const XP = { work: 1, plantsWork: 1.5, harvest: 10, haulStep: 0.5, awarePerTick: 0.05, watch: 15, firstFoxToday: 40, cookMeal: 35 }; // spec §2

// ---- races: numbers from sim/skills-races.md §5a (one strength + one tradeoff per race, Colony Systems); names, palettes and bodies from art/races.md (World Art).
// One change agreed with World Art: Fernkin footsteps are normal (step 1, was 0.5); quiet feet live in the Quiet trait,
// which Fernkin take for free in creation. Keys: human, heronfolk, cairnfolk, fernkin (old placeholder keys are aliased).
// mul: work speed per skill; yield: per skill; vis / nightVis / treeAtt / hear: perception; carry: +items; walk; step / workNoise; rest: drain; xp
// body: makePawn params (tall, legs, neck, headW, headH, headFlat, garb, cue, mark); builds: creation build chips (absolute)
export const RACES = {
  heronfolk: { name: 'Heronfolk', blurb: 'Tall, thin stream-watchers with a swept plume. See far, sleep lightly.', short: 'Sight ×1.2 (×1.15 more at night) · light sleepers: rest drains ×1.15',
    vis: 1.2, nightVis: 1.15, treeAtt: 0.86, hear: 1, mul: {}, yield: {}, carry: 0, walk: 1, step: 1, workNoise: 1, rest: 1.15, xp: 1, free: 'awareness',
    skins: ['#EDE3D6', '#CDB9A6', '#9C887A', '#6A5650'], hairs: ['#EEE9DE', '#B9B9B2', '#6F7887', '#2C2D33'], coats: ['#5B6B78', '#2F5560', '#D9D2C2', '#3C4C6A'],
    pants: ['#D9D2C2', '#B9B9B2'], coat2: '#D9D2C2', boots: '#2C2D33', styles: [], fixedStyle: 'Plume', beard: false,
    body: { tall: 1.05, legs: 1.28, neck: 3, headW: 0.88, headH: 0.95, garb: 'tunic', cue: 'crest', mark: { kind: 'stripe', color: '#3A3236' } }, builds: { slight: 0.76, average: 0.8, broad: 0.86 } },
  cairnfolk: { name: 'Cairnfolk', blurb: 'Short, broad stone-builders in felt mantles. Build and mine fast, loud on their feet.', short: 'Build ×1.25 · mine ×1.3 · loud: steps ×1.6, work noise ×1.15',
    vis: 1, nightVis: 1, treeAtt: 0.86, hear: 1, mul: { build: 1.25, mine: 1.3 }, yield: {}, carry: 0, walk: 1, step: 1.6, workNoise: 1.15, rest: 1, xp: 1, free: 'build',
    skins: ['#C29A7E', '#9E7A62', '#7E6A5E', '#5A463C'], hairs: ['#A04A26', '#6A3A22', '#2A1E16', '#C9C2B2'], coats: ['#7A4A2C', '#5C4232', '#8C3A2D'], mantles: ['#8A8272', '#6E6656', '#6A5A3A', '#4A4E52'], // #8A8272 first: World Art's Teo fix (art/visitors.md §7)
    pants: ['#4A3E30'], coat2: '#C9A85A', boots: '#2A1F18', styles: ['crop', 'bald'], beard: true,
    body: { tall: 0.9, legs: 0.78, neck: -2, headW: 1.22, headH: 0.86, headFlat: 0.45, garb: 'mantle', cue: null, mark: { kind: 'flecks', color: '#D8CDB4' } }, builds: { slight: 1.3, average: 1.38, broad: 1.46 } },
  fernkin: { name: 'Fernkin', blurb: 'Bracken-cloaked forest folk with a fiddlehead crown. More from plants, poor miners.', short: 'Plants yield ×1.2 · build ×0.9, mine ×0.8 · Quiet is free',
    vis: 1, nightVis: 1, treeAtt: 0.86, hear: 1, mul: { build: 0.9, mine: 0.8 }, yield: { plants: 1.2 }, carry: 0, walk: 1, step: 1, workNoise: 1, rest: 1, xp: 1, free: 'plants', freeTrait: 'quiet',
    skins: ['#D8CBA0', '#B7A878', '#94855A', '#6E6244'], hairs: ['#7A6A34', '#8A4E26', '#C89A4A', '#3A3324'], coats: ['#8A4E2A', '#A0663A', '#6A5A3A'], mantles: ['#C9A85A', '#8A4E2A', '#D8CBA0'],
    pants: ['#4A3E2C'], coat2: '#C9A85A', boots: '#33251A', styles: [], fixedStyle: 'Fern crown', beard: false,
    body: { tall: 0.96, legs: 0.9, garb: 'bell', cue: 'fronds', mark: { kind: 'dapple', color: '#F0E6C4' } }, builds: { slight: 0.88, average: 0.95, broad: 1.0 } },
  human: { name: 'Human', blurb: 'The plain baseline. No specialty; learn everything faster.', short: 'All XP ×1.2 · +1 creation point',
    vis: 1, nightVis: 1, treeAtt: 0.86, hear: 1, mul: {}, yield: {}, carry: 0, walk: 1, step: 1, workNoise: 1, rest: 1, xp: 1.2, free: 'point',
    skins: ['#EFC6A2', '#D9A47A', '#C08A5E', '#8E5B3A', '#6E452D', '#4A2E1E'], hairs: ['#1A1513', '#3B2618', '#5A3A22', '#8A5A2E', '#D9B66A', '#B8442A', '#9A9A96'],
    coats: ['#4D6A58', '#8C3A2D', '#3C4C6A', '#6A5A3A', '#5A3F5E', '#2F5560', '#7A6A4E', '#3E3A34'], pants: ['#5C4232', '#3a3430', '#CDBB93', '#4A4A3A', '#2E3440'], coat2: '#CDBB93', boots: '#33251A',
    styles: ['short', 'long', 'braid', 'hat', 'bald'], beard: true, body: { garb: 'coat', cue: null }, builds: { slight: 0.88, average: 1, broad: 1.18 } },
};
export const RACE_KEYS = ['human', 'heronfolk', 'cairnfolk', 'fernkin'];
export const RACE_ALIAS = { keen: 'heronfolk', vael: 'heronfolk', sturdy: 'cairnfolk', hush: 'fernkin' }; // v0.8 placeholder keys in saves

// ---- traits (spec §6) -----------------------------------------------------------------------------------------------
export const TRAITS = {
  quiet: { name: 'Quiet',         desc: 'Steps and drops ×0.6, work noise ×0.9', cost: 1, step: 0.6, workNoise: 0.9, not: 'heavy' },
  keen:  { name: 'Keen Eyes',     desc: 'Sight ×1.15, Awareness XP ×1.25', cost: 1, vis: 1.15, awareXp: 1.25 },
  heavy: { name: 'Heavy-footed',  desc: 'Steps ×1.6, carry +5 (gives a point back)', cost: -1, step: 1.6, carry: 5, not: 'quiet' },
  owl:   { name: 'Night Owl',     desc: '21–06h: work ×1.15, night sight ×1.2 · 09–18h: work ×0.9', cost: 0, owl: true },
  quick: { name: 'Quick Learner', desc: 'All XP ×1.3', cost: 2, xp: 1.3 },
};
export const TRAIT_KEYS = Object.keys(TRAITS);
export const POINTS = 8, POINT_CAP = 4; // spec §8

// ---- look options ----------------------------------------------------------------------------------------------------
export const COATS = ['#4D6A58', '#8C3A2D', '#3C4C6A', '#6A5A3A', '#5A3F5E', '#2F5560', '#7A6A4E', '#3E3A34'];
export const PANTS = ['#5C4232', '#3a3430', '#CDBB93', '#4A4A3A', '#2E3440'];
export const STYLES = { short: 'Short', long: 'Long', braid: 'Braid', hat: 'Straw hat', bald: 'Shaved', crop: 'Cropped' };
export const BUILDS = { slight: 0.88, average: 1, broad: 1.18 }; // human; other races: RACES[r].builds

// ---- presets (spec §8): levels here are POINTS; the race's free level is added on top --------------------------------
export const DEFAULT_COLONISTS = [
  { name: 'Mara Voss', race: 'human', traits: [], points: { plants: 4, build: 2, haul: 2, wood: 1 }, work: ['grow', 'build', 'forage', 'haul', 'chop'],
    look: { skin: '#C08A5E', coat: '#4D6A58', coat2: '#CDBB93', pants: '#5C4232', boots: '#33251A', hair: '#5a3a22', style: 'hat', build: 1.0, satchel: true } },
  { name: 'Teo Okafor', race: 'cairnfolk', traits: ['heavy'], points: { build: 4, mine: 2, wood: 2, haul: 1 }, free: 'build', work: ['build', 'chop', 'haul', 'mine', 'grow'],
    look: { skin: '#5A463C', coat: '#8C3A2D', coat2: '#C9A85A', mantle: '#8A8272', pants: '#4A3E30', boots: '#2A1F18', hair: '#2A1E16', style: 'crop', beard: true, build: 1.38 } },
  { name: 'Ilse Brandt', race: 'heronfolk', traits: ['owl'], points: { wood: 3, haul: 2, awareness: 2, plants: 1 }, work: ['chop', 'haul', 'build', 'forage', 'grow', 'mine'],
    look: { skin: '#EDE3D6', coat: '#3C4C6A', coat2: '#D9D2C2', pants: '#D9D2C2', boots: '#2C2D33', hair: '#B9B9B2', style: 'short', build: 0.8 } },
];
// points + race free level -> starting levels
export function startLevels(c) {
  const lv = {}; for (const k of SKILL_KEYS) lv[k] = Math.min(POINT_CAP, (c.points && c.points[k]) || 0);
  const f = RACES[c.race]?.free; if (f && f !== 'point') { const k = f === 'build' ? (c.free === 'mine' ? 'mine' : 'build') : f; lv[k] = Math.min(MAX_LEVEL, lv[k] + 1); }
  return lv;
}
export const pointsBudget = c => POINTS + (RACES[c.race]?.free === 'point' ? 1 : 0);
export const pointsSpent = c => SKILL_KEYS.reduce((a, k) => a + ((c.points && c.points[k]) || 0), 0) + (c.traits || []).reduce((a, t) => a + traitCost(c, t), 0);
export const traitCost = (c, t) => RACES[c.race]?.freeTrait === t ? 0 : (TRAITS[t]?.cost || 0);

// ---- derived stats (cached on the colonist; spec §7 clamps) ------------------------------------------------------------
const cl = (v, a, b) => Math.max(a, Math.min(b, v));
export function derive(p) {
  const R = RACES[p.race] || RACES.human, T = (p.traits || []).map(k => TRAITS[k]).filter(Boolean), L = k => (p.sk[k] ? p.sk[k].lvl : 0);
  const prod = f => T.reduce((a, t) => a * (t[f] || 1), 1);
  const spd = k => cl(speedOf(L(k)) * (R.mul[k] || 1), 0.5, 2), yl = k => cl(yieldOf(L(k)) * (R.yield[k] || 1), 0.5, 1.6);
  p.skills = { build: spd('build'), mine: spd('mine'), chop: spd('wood'), grow: spd('plants'), cook: spd('cook'), woodYield: yl('wood'), plantYield: yl('plants') };
  p.carryMax = Math.round(carryOf(L('haul')) + R.carry + T.reduce((a, t) => a + (t.carry || 0), 0));
  p.carrySpeed = carrySpeedOf(L('haul'));
  p.sight = cl(rangeOf(L('awareness')) * R.vis * prod('vis'), 0.7, 1.5); p.nightVis = R.nightVis; p.treeAtt = R.treeAtt;
  p.hear = cl(rangeOf(L('awareness')) * R.hear, 0.7, 1.5);
  p.step = cl(R.step * prod('step'), 0.35, 2); p.workNoise = cl(R.workNoise * prod('workNoise'), 0.35, 2);
  p.xpMul = cl(R.xp * prod('xp'), 1, 1.6); p.awareXp = prod('awareXp'); p.restMul = R.rest; p.owl = T.some(t => t.owl);
  p.speed = 0.13 * R.walk;
  p.trait = T.map(t => t.name).join(', ') || 'No traits';
  return p;
}
export const hasTrait = (p, k) => !!(p.traits && p.traits.includes(k));
// Night Owl work-speed factor by clock hour (spec §6)
export const owlWork = (p, hour) => !p.owl ? 1 : (hour >= 21 || hour < 6) ? 1.15 : (hour >= 9 && hour < 18) ? 0.9 : 1;
export const owlSight = (p, hour) => p.owl && (hour >= 21 || hour < 6) ? 1.2 : 1;
// add XP; returns the new level if one was crossed
export function gainXP(p, skill, amt) {
  const s = p.sk[skill]; if (!s || s.lvl >= MAX_LEVEL) return 0;
  s.xp += amt * p.xpMul * (skill === 'awareness' ? p.awareXp : 1); let up = 0;
  while (s.lvl < MAX_LEVEL && s.xp >= xpNeed(s.lvl)) { s.xp -= xpNeed(s.lvl); s.lvl++; up = s.lvl; }
  if (s.lvl >= MAX_LEVEL) s.xp = 0; if (up) derive(p); return up;
}
export function workOrder(lv) {
  const jobs = [['build', ['build']], ['plants', ['grow', 'forage', 'hunt']], ['wood', ['chop']], ['mine', ['mine']]].sort((a, b) => (lv[b[0]] || 0) - (lv[a[0]] || 0));
  const out = []; jobs.forEach(([, j], i) => { out.push(...j); if (i === 0) out.push('haul'); }); return out;
}

// ---- random generation (creation screen; UI randomness, never the sim's RNG) ------------------------------------------
const FIRST = ['Ada', 'Bram', 'Cora', 'Dell', 'Edda', 'Finn', 'Greta', 'Hal', 'Isa', 'Jory', 'Kesta', 'Lio', 'Mira', 'Nils', 'Oona', 'Pell', 'Quill', 'Rhea', 'Sol', 'Tamsin', 'Uli', 'Vesna', 'Wren', 'Yara', 'Zev', 'Odo', 'Ansel', 'Brisa', 'Corin', 'Liesl'];
const LAST = ['Ashdown', 'Barrow', 'Crane', 'Dunmore', 'Ellery', 'Fennick', 'Gale', 'Hollis', 'Ivers', 'Juniper', 'Kettle', 'Lark', 'Marsh', 'Nettle', 'Orrin', 'Pike', 'Rook', 'Sedge', 'Thorne', 'Underhill', 'Vane', 'Wick', 'Yew', 'Bracken', 'Moss', 'Stonebeck'];
const pick = (a, r = Math.random) => a[Math.floor(r() * a.length)];
export const randomName = (r = Math.random) => pick(FIRST, r) + ' ' + pick(LAST, r);
export function randomTraits(r = Math.random) { const a = []; const n = r() < 0.5 ? 1 : r() < 0.5 ? 0 : 2; let guard = 0; while (a.length < n && guard++ < 20) { const k = pick(TRAIT_KEYS, r); if (!a.includes(k) && !a.some(x => TRAITS[x].not === k)) a.push(k); } return a; }
export function randomPoints(c, r = Math.random) { // spend exactly the remaining budget, max 4 per skill
  const pts = {}; for (const k of SKILL_KEYS) pts[k] = 0; c.points = pts; let left = pointsBudget(c) - pointsSpent(c), guard = 0;
  while (left > 0 && guard++ < 200) { const k = pick(SKILL_KEYS, r); if (pts[k] < POINT_CAP) { pts[k]++; left--; } }
  return pts;
}
export function randomLook(race, r = Math.random) {
  const R = RACES[race], style = R.styles.length ? pick(R.styles, r) : 'short';
  return fixCollar({ skin: pick(R.skins, r), hair: pick(R.hairs, r), coat: pick(R.coats, r), coat2: R.coat2, pants: pick(R.pants, r), boots: R.boots, mantle: R.mantles ? pick(R.mantles, r) : undefined, style,
    beard: R.beard && style !== 'braid' && r() < 0.3, build: pick(Object.values(R.builds), r), satchel: race === 'human' && r() < 0.3  }, race, true);
}
// Face vs collar contrast (art/visitors.md §7): the cloth around the face must sit at least 12 L* from the skin.
// Collar = mantle for Cairnfolk/Fernkin, coat for Heronfolk; humans also show the linen coat2 V-collar, so they only
// get the rule on Randomize. A failing pick moves the cloth to the nearest passing swatch, never the skin.
export function lstar(hex) { const v = parseInt(hex.slice(1), 16), c = [v >> 16, (v >> 8) & 255, v & 255].map(x => { x /= 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
  const Y = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; return Y > 216 / 24389 ? 116 * Math.cbrt(Y) - 16 : Y * 24389 / 27; }
export const collarKey = race => race === 'cairnfolk' || race === 'fernkin' ? 'mantle' : 'coat';
export const collarOk = (look, race) => { const k = collarKey(race), v = look[k]; return !v || Math.abs(lstar(look.skin) - lstar(v)) >= 12; };
export function fixCollar(look, race, strict = race !== 'human') {
  if (!strict || collarOk(look, race)) return look;
  const k = collarKey(race), R = RACES[race], list = k === 'mantle' ? R.mantles : R.coats; if (!list) return look;
  const i0 = Math.max(0, list.indexOf(look[k])); for (let d = 1; d < list.length; d++) for (const i of [i0 + d, i0 - d]) { const v = list[i]; if (v && Math.abs(lstar(look.skin) - lstar(v)) >= 12) { look[k] = v; return look; } }
  return look;
}
export function randomColonist(race, r = Math.random) {
  if (!race) race = pick(RACE_KEYS, r);
  const c = { name: randomName(r), race, traits: randomTraits(r), look: randomLook(race, r) };
  if (pointsSpent(c) > pointsBudget(c)) c.traits = []; randomPoints(c); c.work = workOrder(startLevels(c)); return c;
}
export function raceLook(c) { // colonist look + the race body (proportions, garb, cue, markings) for makePawn
  const R = RACES[c.race] || RACES.human, b = R.body, L = { ...c.look, ...b, build: c.look.build || R.builds.average };
  if (c.look.tall) L.tall = c.look.tall; if (!R.styles.length) { L.style = 'short'; L.beard = false; } else if (!R.styles.includes(L.style === 'beard' ? 'short' : L.style)) L.style = R.styles[0];
  if (!R.beard) L.beard = false; if (R.mantles && !L.mantle) L.mantle = R.mantles[0]; return L;
}

export const COLONY_NAMES = ['Willow Camp', 'Streamside', 'Pine Hollow', 'Fern Bank', 'Stoneford', 'Quiet Clearing'];
export function seededColonyName(seed) { return COLONY_NAMES[(seed >>> 0) % COLONY_NAMES.length]; }
