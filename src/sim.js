// Colony simulation: time, weather, temperature, plants, pawns, jobs, storyteller.
// One tick = one in-game minute. The loop runs a fixed number of ticks per real second
// (speed setting) and every per-tick system is budgeted so cost stays flat as the map grows.
import { Critters } from './critters.js';
import { Animals } from './animals.js';
import { Hearing } from './hearing.js';
import { Watch } from './watch.js';
import { DEFAULT_COLONISTS, SKILL_KEYS, TOOL_SKILL, XP, SKILLS, derive, gainXP, hasTrait, workOrder, raceLook, RACE_ALIAS, startLevels, owlWork, seededColonyName } from './people.js';
import { World, T, K, ITEM, ITEM_INFO, BUILD, TERRAIN_INFO, FOOD_DAY, BUILDING_KINDS } from './world.js';
import { Pathfinder } from './path.js';
import { mulberry32, clamp, lerp, hash2, smooth } from './noise.js';
import { yearPos, yearDayOf, seasonValues, daylightAt, outdoorTempAt, fogDensity, canSow, seasonName, TBL } from './seasons.js';
import { storyInit, storyTick } from './storyteller.js';
import { Visitors } from './visitors.js';
import { healthFields, addInjury, setHealth as setHealthH, hourTick as healthHour, clockTick, tryGetUp, onInjured, anyDeathClock, tendInjuries, TEND_TICKS, makeCorpse, pickGraveTile, deathMoods, laidToRest, visitGraves, daysWithColony } from './health.js';

export const MIN_PER_DAY = 1440;
// v0.10: Hunting goes in the work list right after Plants (sim/animals.md §5); older saved orders get it added
export const withHunt = w => { if (w.includes('hunt')) return w; const o = [...w], i = o.indexOf('forage'); o.splice(i < 0 ? o.length : i + 1, 0, 'hunt'); return o; };
// v0.11: the food jobs go in the work list right after Hauling (sim/food.md §2); older saved orders get them added
const FOOD_WORK = ['butcher', 'cook'];
export const withFood = w => { const o = [...w]; let at = o.indexOf('haul'); for (const k of FOOD_WORK) { if (!o.includes(k)) o.splice(at < 0 ? o.length : at + 1, 0, k); at = o.indexOf(k); } return o; };
export const withFish = w => w.includes('fish') ? [...w] : [...w, 'fish'];
export const MPT = 0.25;            // in-game minutes per tick (12 ticks/s at 1x => 8 real minutes per day)
const PATHS_PER_TICK = 2;          // A* budget per tick (design: scales to 20+ pawns)
const PLANT_SLICES = 60;           // each plant updated once per in-game hour

// colonists come from people.js (v0.8): DEFAULT_COLONISTS (Mara, Teo, Ilse) or the ones made on the creation screen

export class Sim {
  constructor(seed = 1, opts = {}) {
    this.world = new World(seed);
    this.pf = new Pathfinder(this.world);
    this.rng = mulberry32(seed * 31 + 3);
    this.minute = 6 * 60 + 30;          // day 1, 06:30
    this.weather = { rain: 0, rainTarget: 0, cloud: 0.15, cloudTarget: 0.15, next: 240, forced: opts.rain ?? null, fog: 0 };
    this.wetness = 0; this.wind = 0.6;
    this.coldSnapUntil = -1; this.heatWaveUntil = -1; this.events = []; this.nextEvent = 60 * 15 + Math.floor(this.rng() * 300);
    this.wealth = 0; this.snowCover = 0; this.firstSnowYear = -1; this.firstSnowOn = false; this._fogDay = 0; this._letterYear = {}; this.slowTo = 0;
    this._svHour = -1; this._sv = null;
    this.res = new Map();
    this.pathBudget = PATHS_PER_TICK;
    this.pendingBP = [];
    this.fx = []; // transient visual effects queued for the renderer
    this.stats = { ticks: 0, pathNodes: 0 };
    const s = this.world.start;
    this.levelUps = []; // v0.8: { id, skill, level, tick } for the renderer to celebrate
    this.pawns = (opts.colonists || DEFAULT_COLONISTS).slice(0, 3).map((n, i) => this.makePawn(n, i, s.x - 1 + i, s.y + 1));
    this.setupStartingOrders();
    this.hearing = new Hearing(this); // v0.7: sim-side sound field (colony noise) that critters listen to
    this.watch = new Watch(this); // v0.7: colonists stop briefly to watch a critter they spot
    this.critters = new Critters(this, seed); // v0.6: wild things colonists can notice (own RNG stream)
    this.animals = new Animals(this, seed); // v0.10: deer herds and night wolves (own RNG streams; sim/animals.md)
    this.visitors = new Visitors(this, seed); // v0.13: traders, wanderers, raiders (own RNG stream; sim/visitors.md)
    this.combatRng = mulberry32(seed * 211 + 37); // v0.10: colonists' own swings (health.md §3: rolls come from the attacker's stream)
    storyInit(this, seed);
    this.computeWealth();
    this.corpses = []; this.graves = []; this.memorial = []; this.fallen = []; this.lost = false; this.colonyName = (opts.colonyName && String(opts.colonyName).trim().slice(0, 24)) || this.defaultColonyName();
    this.log('Three colonists make camp in a quiet clearing by the stream.');
  }

  makePawn(n, i, x, y) {
    const lv = n.levels || startLevels(n), sk = {}; for (const k of SKILL_KEYS) sk[k] = { lvl: lv[k] || 0, xp: 0 }; // starting level = that level's cumulative XP; progress starts at 0
    const look = raceLook({ ...n, race: RACE_ALIAS[n.race] || n.race || 'human' });
    return derive({ id: i, name: n.name, race: RACE_ALIAS[n.race] || n.race || 'human', traits: [...(n.traits || [])], look, shirt: look.coat, work: n.workRaw ? [...n.work] : withFish(withFood(withHunt(n.work || workOrder(lv)))), sk, x, y, tx: x, ty: y, food: 0.75 - i * 0.08, rest: 0.8 - i * 0.05, joy: 0.6, mood: 0.6, thoughts: [],
      job: null, jobName: 'Idle', carry: null, health: 1, injuries: [], downed: false, fight: null, huntNext: 0, stalking: false, asleep: false, speed: 0.13, facing: 1, dir: 'S', moving: 0, bed: null, thinkIn: i * 3, workAnim: 0, breakUntil: -1, ...healthFields(this.day) });
  }

  // ---- time & environment ----
  get day() { return Math.floor(this.minute / MIN_PER_DAY) + 1; }
  get hour() { return (this.minute % MIN_PER_DAY) / 60; }
  get yearDay() { return yearDayOf(this.day); }
  seasonVals(m = this.minute) {
    const hr = Math.floor(m / 60);
    if (this._sv && this._svHour === hr) return this._sv;
    this._svHour = hr; return this._sv = seasonValues(yearPos(hr * 60));
  }
  daylight(h = this.hour) { return daylightAt(h, this.seasonVals().dayLen); }
  outdoorTemp(m = this.minute) {
    const v = this.seasonVals(m);
    return outdoorTempAt(m, this.weather, v, { coldSnapUntil: this.coldSnapUntil, heatWaveUntil: this.heatWaveUntil, snap: v.snap });
  }
  tempAt(x, y) {
    const w = this.world; let t = this.outdoorTemp();
    if (w.roof[w.idx(x, y)]) t = lerp(t, 18, 0.65);
    for (const f of this.fires) { const d = Math.hypot(f.x - x, f.y - y); if (d < 4) t += (4 - d) * 2.2; }
    return t;
  }
  // v0.12: D = weather.fog × (1 − smoothstep(0.5, burnH, hour − sunrise)); burnH and sunrise follow the season.
  fogD() { if (this.fogOff) return 0; const v = this.seasonVals(); return fogDensity(this.weather.fog || 0, this.hour, v.sunrise, v.burnH); }
  get snowing() { return this.weather.rain > 0.05 && this.outdoorTemp() < 1; }
  get fires() { return this.world.things.filter(t => t.alive && t.kind === K.FIRE); }

  updateWeather() {
    const W = this.weather;
    const v = this.seasonVals();
    if (this.day !== this._fogDay && this.hour >= 3) { // roll once a day at (or just after) 03:00
      this._fogDay = this.day;
      W.fog = hash2(this.day, 91, this.world.seed) < v.fogChance ? 0.6 + hash2(this.day, 92, this.world.seed) * 0.3 : 0;
    }
    if (this.minute >= W.next) {
      const r = this.rng(); const wasRain = W.rainTarget > 0; const mul = v.rainMul;
      if (wasRain ? r < 0.45 * mul : r < 0.22 * mul) {
        W.rainTarget = 0.4 + this.rng() * 0.6; W.cloudTarget = 0.85;
        if (!wasRain) this.log(this.outdoorTemp() < 1 ? 'Snow is falling over the forest.' : 'Rain clouds roll in over the forest.', 'weather');
      }
      else if (r < 0.5) { W.rainTarget = 0; W.cloudTarget = 0.45 + this.rng() * 0.3; }
      else { W.rainTarget = 0; W.cloudTarget = 0.05 + this.rng() * 0.25; }
      W.next = this.minute + 180 + Math.floor(this.rng() * 420);
    }
    if (W.forced != null) { W.rainTarget = W.forced; W.cloudTarget = W.forced > 0 ? 0.9 : 0.15; }
    W.rain += (W.rainTarget - W.rain) * 0.01 * MPT; W.cloud += (W.cloudTarget - W.cloud) * 0.006 * MPT;
    const snowing = W.rain > 0.1 && this.outdoorTemp() < 1;
    this.wetness = clamp(this.wetness + MPT * (!snowing && W.rain > 0.1 ? W.rain * 0.004 : -0.0012 * (0.3 + this.daylight())), 0, 1);
    this.wind = 0.5 + W.rain * 0.8 + Math.sin(this.minute / 97) * 0.2;
    const hours = MPT / 60, temp = this.outdoorTemp();
    const wasSnow = this.snowCover;
    if (snowing) this.snowCover = clamp(this.snowCover + 0.06 * W.rain * hours, 0, 1);
    else if (temp > 1) this.snowCover = clamp(this.snowCover - 0.02 * (temp - 1) * hours, 0, 1);
    if (wasSnow === 0 && this.snowCover > 0) this.onFirstSnow();
  }
  yearIndex() { return Math.floor((this.day - 1 + 2) / 24); }
  forageOk() { return this.snowCover <= 0.3; }
  onFirstSnow() {
    const y = this.yearIndex();
    if (this.firstSnowYear === y) return;
    this.firstSnowYear = y; this.firstSnowOn = true;
    let ripe = 0;
    for (const t of this.world.things) if (t.alive && t.kind === K.BUSH && t.berries > 0) { if (t.berries >= 0.3) ripe++; t.berries = 0; }
    for (const t of this.world.things) if (t.alive && t.kind === K.HERB) t.growth = Math.min(t.growth ?? 1, 0.2);
    if (ripe) this.log('The last berries are gone under the snow.', 'season');
    for (const p of this.pawns) if (!p.asleep) this.addThought(p, 'firstsnow', 'First snow', 3, 720);
    this.log('The first snow of the year.', 'season');
  }
  updateSeasonLetters() {
    const yd = this.yearDay, key = this.yearIndex() + ':' + yd;
    if (this._letterYear[key] || this.hour < 6.5) return;
    const si = (yd / 6) | 0, d = yd % 6;
    if (si === 2 && d === 0) this.letter('Autumn', 'The air smells of leaves. Winter is six days off.', 'neutral', 'season');
    else if (si === 2 && d === 3) this.letter('First frost', 'First frost tonight. Bring in the potatoes.', 'neutral', 'season', { slow: true });
    else if (si === 3 && d === 0) this.letter('Winter', 'Winter has come.', 'neutral', 'season');
    else if (si === 0 && d === 0) {
      this.letter('Thaw', 'Thaw. The ground is soft again.', 'good', 'season');
      for (const p of this.pawns) this.addThought(p, 'spring', 'Spring', 4, 1440);
    } else return;
    this._letterYear[key] = 1;
  }

  // ---- plants (budgeted: 1/60 of things per tick => each once per in-game hour) ----
  updatePlants() {
    const things = this.world.things; const n = things.length; if (!n) return;
    const slice = this.stats.ticks % PLANT_SLICES; const temp = this.outdoorTemp();
    const v = this.seasonVals();
    const tf = temp < 1 ? 0 : temp < 10 ? (temp - 1) / 9 : temp < 35 ? 1 : Math.max(0, 1 - (temp - 35) / 10);
    const lf = this.daylight() > 0.15 ? 1 : 0; const moist = (1 + this.wetness * 0.25) * (PLANT_SLICES * MPT / 60);
    for (let i = slice; i < n; i += PLANT_SLICES) {
      const t = things[i]; if (!t.alive) continue;
      if (t.kind === K.CROP) {
        if (temp < -1) { t.health = Math.max(0, t.health - 0.08 * PLANT_SLICES * MPT / 60); if (t.health <= 0) { this.world.removeThing(t); this.log('A potato plant froze and died.', 'cold'); } continue; }
        const fert = TERRAIN_INFO[this.world.terrain[this.world.idx(t.x, t.y)]].fertile;
        t.growth = Math.min(1, t.growth + tf * lf * fert * moist * v.crop / (1.7 * 24));
      } else if (t.kind === K.BUSH) { t.berries = Math.min(1, t.berries + tf * lf * moist * v.berry / (2 * 24)); } else if (t.kind === K.HERB) { t.growth = Math.min(1, (t.growth ?? 1) + tf * lf * moist / (2.5 * 24)); }
      else if (t.kind === K.TREE) { t.growth = Math.min(1, t.growth + tf * lf * v.tree / (20 * 24)); }
      else if (t.kind === K.FIRE) { t.fuel = 1; }
    }
  }

  // v0.13 colony wealth (sim/visitors.md §1): stockpiled count × value + 40 per building + 5 per wall, once a game hour.
  computeWealth() {
    const w = this.world; let goods = 0, builds = 0, walls = 0;
    for (const it of w.items) if (it.alive && w.zone[w.idx(it.x, it.y)] === 1) goods += it.count * (ITEM_INFO[it.type].value || 0);
    for (const t of w.things) if (t.alive) { if (t.kind === K.WALL) walls++; else if (BUILDING_KINDS.has(t.kind)) builds++; }
    this.wealth = goods + builds * 40 + walls * 5; return this.wealth;
  }
  // nutrition in stock (all live food items). cookedOnly: stew, simple meals and survival meals (mercy rule).
  foodStock(cookedOnly = false) {
    let n = 0; for (const it of this.world.items) if (it.alive) { const I = ITEM_INFO[it.type]; if (!I.food) continue; if (cookedOnly && !(I.cooked || it.type === 'meals')) continue; n += I.food * it.count; }
    return n;
  }
  foodDays(extraHeads = 0, cookedOnly = false) { const heads = this.pawns.length + extraHeads; return heads ? this.foodStock(cookedOnly) / (FOOD_DAY * heads) : 99; }
  assignCloaks() {
    let n = 0; for (const it of this.world.items) if (it.alive && it.type === 'cloak') n += it.count;
    const need = this.pawns.filter(p => !p.cloak);
    for (const p of need) { if (n <= 0) break; if (!this.takeCloak()) break; p.cloak = true; n--; this.log(p.name.split(' ')[0] + ' puts on a warm cloak.', 'trade'); }
  }
  takeCloak() {
    for (const it of this.world.items) if (it.alive && it.type === 'cloak' && it.count > 0) { this.world.takeItem(it, 1); return true; }
    return false;
  }

  // ---- storyteller ----
  updateStoryteller() { storyTick(this); }
  // v0.9 colony log: each entry has a kind (sight, level, build, pod, cold, weather, mood, info) for its icon; last 40 kept (and saved)
  log(msg, k = 'info') { (this.logs ||= []).push({ m: this.minute, msg, k }); if (this.logs.length > 40) this.logs.shift(); }
  letter(title, body, tone, k, extra) { const e = { title, body, tone, m: this.minute, ...extra }; (this.letters ||= []).push(e); this.log(title + '.', k || tone); }

  // ---- starting orders so the slice is alive from second one ----
  setupStartingOrders() {
    const w = this.world, s = w.start;
    this.placeShelter(s.x + 1, s.y - 5);
    for (let y = s.y + 2; y <= s.y + 4; y++) for (let x = s.x - 5; x <= s.x - 1; x++) if (w.walkable(x, y) && !w.thing(x, y)) w.zone[w.idx(x, y)] = 2;
    const trees = w.things.filter(t => t.alive && t.kind === K.TREE).sort((a, b) => Math.hypot(a.x - s.x, a.y - s.y) - Math.hypot(b.x - s.x, b.y - s.y)).slice(0, 6);
    for (const t of trees) w.desig[w.idx(t.x, t.y)] = 1;
    const bushes = w.things.filter(t => t.alive && t.kind === K.BUSH).sort((a, b) => Math.hypot(a.x - s.x, a.y - s.y) - Math.hypot(b.x - s.x, b.y - s.y)).slice(0, 3);
    for (const b of bushes) w.desig[w.idx(b.x, b.y)] = 3;
  }
  placeShelter(x0, y0, wdt = 6, hgt = 5) {
    const doorX = x0 + Math.floor(wdt / 2), doorY = y0 + hgt - 1;
    for (let y = y0; y < y0 + hgt; y++) for (let x = x0; x < x0 + wdt; x++) {
      const edge = x === x0 || y === y0 || x === x0 + wdt - 1 || y === y0 + hgt - 1;
      if (edge) this.placeBlueprint(x === doorX && y === doorY ? 'door' : 'wall', x, y);
    }
    this.placeBlueprint('bed', x0 + 1, y0 + 1); this.placeBlueprint('bed', x0 + 2, y0 + 1); this.placeBlueprint('bed', x0 + wdt - 2, y0 + 1);
  }
  placeBlueprint(type, x, y) {
    const w = this.world; if (!w.inb(x, y)) return false;
    const t = w.terrain[w.idx(x, y)]; if (t === T.DEEP || t === T.SHALLOW || t === T.ROCK) return false;
    const b = BUILD[type], W = b.w || 1;
    if (W > 1) { // v0.11 multi-tile: every tile must be buildable ground; bushes and crops are cleared, anything else refuses
      for (let k = 0; k < W; k++) { const xx = x + k; if (!w.inb(xx, y)) return false; const tt = w.terrain[w.idx(xx, y)], o = w.thing(xx, y); if (tt === T.DEEP || tt === T.SHALLOW || tt === T.ROCK) return false; if (o && o.kind !== K.BUSH && o.kind !== K.CROP) return false; }
      for (let k = 0; k < W; k++) { const o = w.thing(x + k, y); if (o) w.removeThing(o); }
      return !!w.addThing({ kind: K.BP, build: type, x, y, w: W, h: 1, need: b.cost, have: 0, needS: b.stone || 0, haveS: 0, work: b.work, progress: 0 });
    }
    const th = w.thing(x, y);
    if (th) {
      if (th.kind === K.TREE) { w.desig[w.idx(x, y)] = 1; this.pendingBP.push({ type, x, y }); return true; }
      if (th.kind === K.BUSH || th.kind === K.CROP) w.removeThing(th); else return false;
    }
    w.addThing({ kind: K.BP, build: type, x, y, need: b.cost, have: 0, work: b.work, progress: 0 });
    return true;
  }

  // ---- reservations ----
  reserve(key, p) { const r = this.res.get(key); if (r != null && r !== p.id) return false; this.res.set(key, p.id); return true; }
  reserved(key, p) { const r = this.res.get(key); return r != null && r !== p.id; }
  releaseAll(p) { for (const [k, v] of this.res) if (v === p.id) this.res.delete(k); }

  // ---- thoughts & needs ----
  addThought(p, id, label, val, dur) { const ex = p.thoughts.find(t => t.id === id); const until = dur ? this.minute + dur : -1; if (ex) { ex.until = until; ex.val = val; ex.label = label; } else p.thoughts.push({ id, label, val, until }); }
  dropThought(p, id) { p.thoughts = p.thoughts.filter(t => t.id !== id); }
  // v0.11 food thoughts (food.md §3): one at a time, the newest replaces the old one
  foodThought(p, type, fresh = 1, qual = 0) {
    this.dropThought(p, 'raw'); const I = ITEM_INFO[type];
    if (fresh < 0.15) return this.addThought(p, 'food', 'Ate spoiled-ish food', -4, 240);
    if (I.meat) return this.addThought(p, 'food', 'Ate raw meat', -6, 240);
    if (I.raw) return this.addThought(p, 'food', 'Ate raw food', -3, 120);
    if (type === ITEM.STEW) return this.addThought(p, 'food', qual >= 2 ? 'Ate a fine hearty stew' : qual === 1 ? 'Ate a tasty stew' : 'Ate a hot stew', qual >= 2 ? 8 : qual === 1 ? 6 : 4, 480);
    if (type === ITEM.SIMPLE && qual >= 1) return this.addThought(p, 'food', qual >= 2 ? 'Ate a fine meal' : 'Ate a tasty meal', qual >= 2 ? 6 : 3, 480);
    this.dropThought(p, 'food'); // a simple or survival meal: no thought, and it clears the last one
  }
  // v0.11 save section ext.food: item freshness (items themselves are saved generically)
  foodSave() { return { fresh: this.world.items.filter(it => it.alive && it.fresh != null).map(it => [it.id, it.fresh]), qual: this.world.items.filter(it => it.alive && it.qual).map(it => [it.id, it.qual]), first: { ...(this.foodFirst || {}) }, cards: structuredClone(this.cards || []), cardSeq: this.cardSeq || 0 }; }
  foodLoad(f) { const w = this.world; for (const it of w.items) if (it.alive && ITEM_INFO[it.type] && ITEM_INFO[it.type].spoil) it.fresh = 1;
    if (f) { for (const [id, v] of f.fresh || []) if (w.items[id]) w.items[id].fresh = v; for (const [id, q] of f.qual || []) if (w.items[id]) w.items[id].qual = q; }
    this.foodFirst = f && f.first ? { ...f.first } : {}; this.cards = f && f.cards ? structuredClone(f.cards) : []; this.cardSeq = f ? f.cardSeq || 0 : 0; }
  // v0.17 #8: line a bedroll with 1 deer hide (better bedding: +25% rest rate and +3 warm fur bedding thought)
  lineBedWithHide(th) {
    if (!th || !th.alive || th.kind !== K.BED || th.fur) return false;
    const w = this.world;
    const hides = w.items.filter(it => it.alive && it.type === ITEM.HIDE && it.count > 0);
    if (!hides.length) return false;
    hides.sort((a, b) => (w.zone[w.idx(b.x, b.y)] === 1 ? 1 : 0) - (w.zone[w.idx(a.x, a.y)] === 1 ? 1 : 0));
    w.takeItem(hides[0], 1); th.fur = 1; w.markDirty(th.x, th.y);
    this.log('Lined a bedroll with deer hide.', 'build'); return true;
  }
  // v0.19 #5: craft a warm fur cloak from 2 deer hides (winter gear: lowers cold/freeze thresholds + +2 thought in chilly weather)
  craftFurCloak(p) {
    if (!p || p.dead || p.cloak) return false;
    const w = this.world;
    const hides = w.items.filter(it => it.alive && it.type === ITEM.HIDE && it.count > 0);
    const total = hides.reduce((sum, it) => sum + it.count, 0);
    if (total < 2) return false;
    hides.sort((a, b) => (w.zone[w.idx(b.x, b.y)] === 1 ? 1 : 0) - (w.zone[w.idx(a.x, a.y)] === 1 ? 1 : 0));
    let need = 2;
    for (const it of hides) { const take = Math.min(need, it.count); w.takeItem(it, take); need -= take; if (need <= 0) break; }
    p.cloak = true;
    this.log(p.name.split(' ')[0] + ' crafted a warm fur cloak from deer hides.', 'build');
    return true;
  }
  // v0.19 #6: bind 2 wild herbs into a healing poultice
  craftPoultice(p) {
    if (!p || p.dead) return false;
    const w = this.world;
    const herbs = w.items.filter(it => it.alive && it.type === ITEM.HERB && it.count > 0);
    const total = herbs.reduce((sum, it) => sum + it.count, 0);
    if (total < 2) return false;
    herbs.sort((a, b) => (w.zone[w.idx(b.x, b.y)] === 1 ? 1 : 0) - (w.zone[w.idx(a.x, a.y)] === 1 ? 1 : 0));
    let need = 2;
    for (const it of herbs) { const take = Math.min(need, it.count); w.takeItem(it, take); need -= take; if (need <= 0) break; }
    w.addItem(ITEM.POULTICE, p.tx, p.ty, 1);
    this.log(p.name.split(' ')[0] + ' bound wild herbs into a healing poultice.', 'build');
    return true;
  }
  // v0.11 alert cards (render: notice.js reads cards past its cardSeq): a carcass waiting with no butcher spot, once
  // per stretch; it clears when there's a spot (built or planned) or no carcass left
  card(kind, title, body, x, y) { (this.cards ||= []).push({ kind, title, body, x, y, m: this.minute }); if (this.cards.length > 10) this.cards.shift(); this.cardSeq = (this.cardSeq || 0) + 1; }
  carcassCheck() {
    const w = this.world, c = w.items.find(it => it.alive && it.type === ITEM.CARCASS) || (this.pawns.find(p => p.carry && p.carry.type === ITEM.CARCASS) ? { x: -1 } : null);
    const spot = c && w.things.some(t => t.alive && (t.kind === K.BUTCHER || (t.kind === K.BP && t.build === 'butcher')));
    const F = this.foodFirst ||= {};
    if (!c || spot) { F.waitCard = 0; return; }
    if (!F.waitCard && c.x >= 0) { F.waitCard = 1; this.card('carcass', 'A carcass is waiting', 'Build a butcher spot (Butcher) so someone can cut it into meat. It rots in about 2 days.', c.x + 0.5, c.y + 0.5); this.log('A deer carcass is waiting for a butcher spot.', 'butcher'); }
  }
  // v0.11 spoilage (food.md §4): once per game hour, every food stack loses 1/(spoil days) per day, x0.67 under a roof,
  // x0 below 0 C (frozen), x2 above 25 C. At 0 the stack rots away (no rotten item).
  spoilTick() {
    this.carcassCheck(); const w = this.world, t = this.outdoorTemp(), tm = t < 0 ? 0 : t > 25 ? 2 : 1; if (!tm) return; const rot = new Set();
    for (const it of w.items) { if (!it.alive) continue; const d = ITEM_INFO[it.type].spoil; if (!d) continue;
      const thC = w.thing(it.x, it.y), chestMul = thC && thC.kind === K.CHEST ? 0.65 : 1;
      it.fresh = (it.fresh ?? 1) - tm * (w.roof[w.idx(it.x, it.y)] ? 0.67 : 1) * chestMul / (d * 24);
      if (it.fresh <= 0) { this.res.delete('i' + it.id); w.takeItem(it, it.count); rot.add(it.type); } }
    for (const k of rot) this.log(ROT_MSG[k] || 'Some food has rotted.', 'rot');
  }
  updateNeeds(p) {
    p.food = clamp(p.food - MPT / (1.15 * MIN_PER_DAY), 0, 1);
    if (!p.asleep) p.rest = clamp(p.rest - MPT / (17 * 60) * p.restMul, 0, 1);
    p.joy = clamp(p.joy - MPT / (1.4 * MIN_PER_DAY), 0, 1);
    if (this.stats.ticks % 30 !== p.id) return; // situational thoughts every 15 ticks
    const w = this.world, i = w.idx(p.tx, p.ty), indoor = !!w.roof[i];
    const st = (c, id, label, val) => c ? this.addThought(p, id, label, val) : this.dropThought(p, id);
    st(p.food < 0.25 && p.food >= 0.08, 'hungry', 'Hungry', -8); st(p.food < 0.08, 'starving', 'Ravenous', -20);
    st(p.rest < 0.2, 'tired', 'Exhausted', -8); st(p.joy < 0.2, 'bored', 'Starved for recreation', -6);
    st(!indoor && this.weather.rain > 0.3 && !p.asleep, 'soaked', 'Soaking wet', -4);
    const temp = this.tempAt(p.tx, p.ty);
    const coldAt = p.cloak ? 3 : 6, freezeAt = p.cloak ? -8 : -5;
    st(temp < coldAt, 'cold', temp < freezeAt ? 'Freezing' : 'Cold', temp < freezeAt ? -12 : -5);
    st(p.cloak && temp < 10, 'furcloak', 'Warm fur cloak', 2);
    st(temp > 33, 'hot', 'Too hot', -5);
    const nature = w.countNear(p.tx, p.ty, 3, (x, y) => { const t = w.thing(x, y); return (t && (t.kind === K.TREE || t.kind === K.BUSH || t.kind === K.HERB)) || w.decor[w.idx(x, y)] > 0; });
    st(nature >= 6 && !indoor, 'scenery', 'Lush surroundings', 3);
    st(indoor, 'shelter', 'Under a roof', 2);
    const fireNear = this.fires.some(f => Math.hypot(f.x - p.tx, f.y - p.ty) < 3.5);
    st(fireNear && this.daylight() < 0.3, 'fire', 'Warm firelight', 3);
    p.thoughts = p.thoughts.filter(t => t.until < 0 || t.until > this.minute);
    const target = clamp(0.56 + p.thoughts.reduce((a, t) => a + t.val, 0) / 100, 0, 1);
    p.mood += (target - p.mood) * 0.03;
  }

  // ---- job selection ----
  think(p) {
    const h = this.hour, night = h >= 22 || h < 6, owl = hasTrait(p, 'owl');
    const dying = this.offerRescue(p, true); if (dying) return dying; // death-clock rescue is the top job (§5)
    const bury = this.offerBury(p); if (bury) return bury;
    const mercy = this.offerMercy(p); if (mercy) return mercy;
    const stable = this.offerRescue(p, false); if (stable) return stable;
    if (!p.downed && bleedingUntendedSafe(p) && p.health >= 0.25) return this.startJob(p, 'Tending own wounds', { k: 'rescue', pid: p.id, self: true });
    if (p.health < 0.6 && !p.downed) return this.startJob(p, 'Resting', { k: 'sleep' });
    if (p.mood < 0.2 && this.rng() < 0.002 && p.breakUntil < this.minute) { p.breakUntil = this.minute + 150; this.log(p.name.split(' ')[0] + ' is having a minor mood break and wanders off, sulking.', 'mood'); return this.startJob(p, 'Sad wandering', { k: 'wander', rad: 14, sad: true }); }
    if (p.food < 0.3) { const j = this.tryEat(p); if (j) return j; }
    if (p.rest < 0.22 || (night && !owl && p.rest < 0.75) || (owl && h >= 1 && h < 9 && p.rest < 0.75)) return this.startJob(p, 'Sleeping', { k: 'sleep' });
    if (p.joy < 0.28) return this.startJob(p, 'Recreation', { k: 'joy' });
    const work = this.findWork(p); if (work) return work;
    if (p.food < 0.55) { const j = this.tryEat(p); if (j) return j; }
    if (p.joy < 0.75) return this.startJob(p, 'Recreation', { k: 'joy' });
    return this.startJob(p, 'Wandering', { k: 'wander', rad: 6 });
  }
  // ---- v0.14 injuries and the death clock (sim/health.md) ----
  injure(p, kind, sev, src) {
    const rec = addInjury(p, kind, sev);
    if (src && src.kind === 'wolf') p.deathSource = 'wolves';
    else if (src && src.kind === 'raider') p.deathSource = 'raiders';
    const who = (p.name || 'Someone').split(' ')[0];
    this.log((src && src.kind === 'wolf' ? 'A wolf bit ' : src && src.kind === 'raider' ? 'A raider struck ' : 'Something hurt ') + who + '.', src && src.kind === 'raider' ? 'raid' : 'wolf');
    onInjured(this, p, rec, src);
    this.attacked(p, src);
  }
  attacked(p, src) { // scared + mood; wakes them and makes them fight back (health.md §3)
    this.addThought(p, src && src.kind === 'raider' ? 'raidhit' : 'wolfbite', src && src.kind === 'raider' ? 'Attacked by a raider' : 'Attacked by a wolf', -8, 1440);
    if (p.downed) return; if (p.asleep || (p.js && p.js.k !== 'flee')) { this.endJob(p); }
    if (src && src.kind === 'wolf') p.fight = { o: src.id, next: this.stats.ticks + 20 };
    if (src && src.kind === 'raider') { p.fight = { v: src.id, next: this.stats.ticks + 20 }; this.visitors.startFight(src, p); }
  }
  setHealth(p) { setHealthH(this, p); }
  heal(p) { healthHour(this, p); } // per game hour: exposure, frost, bleed growth, tend/bed/awake rates
  anyDeathClock() { return anyDeathClock(this); }
  corpseScent() {
    const hr = this.hour, w = this.world;
    if (!(hr >= 20 || hr < 5)) return;
    for (const c of this.corpses) if (!c.buried && !c.carried && !w.roof[w.idx(c.x, c.y)]) this.hearing.emit(c.fx + 0.5, c.fy + 0.5, 0.6, 'scent', null);
  }

  defaultColonyName() { return seededColonyName(this.world.seed); }
  restartHere(colonists, colonyName) {
    const s = this.world.start;
    this.lost = false; this.watchingLost = false;
    this.pawns = (colonists || DEFAULT_COLONISTS).slice(0, 3).map((n, i) => this.makePawn(n, i, s.x - 1 + i, s.y + 1));
    this.world.ensureStartingBeds(this.pawns.length);
    this.fallen = []; this.corpses = (this.corpses || []).filter(c => c.buried);
    this.res.clear(); this.letters = []; this.levelUps = []; this.pendingBP = [];
    if (this.visitors) this.visitors.list = this.visitors.list.filter(v => false);
    this.colonyName = (colonyName && String(colonyName).trim().slice(0, 24)) || this.colonyName || this.defaultColonyName();
    this.setupStartingOrders();
    this.log('A new band makes camp at ' + this.colonyName + '. The old graves remain.');
  }
  die(p) {
    if (p.dead) return;
    p.dead = true; p.downed = true; p.deathClock = 0; p.beingTended = false; p.beingCarried = false;
    if (p.kind) {
      p.st = 'dead'; p.moving = 0; p.fight = null;
      const c = makeCorpse(this, { ...p, name: 'a raider', id: null, kind: 'raider', look: p.look, race: p.race || 'human', x: p.x, y: p.y }, p.deathCause === 'cold' ? 'cold' : p.deathCause === 'wounds' ? 'wounds' : 'blood loss');
      c.pawnId = null; c.name = 'a raider'; c.kind = 'raider';
      if (this.visitors) {
        for (const q of this.visitors.living('raider')) if (q !== p && Math.hypot(q.x - p.x, q.y - p.y) < 0.9) { q.x += 1.1; q.px = q.x; q.tx = Math.floor(q.x); }
        this.visitors.drop(p);
      }
      this.log('A raider died.', 'raid');
      deathMoods(this);
      return;
    }
    this.endJob(p);
    const who = p.name.split(' ')[0];
    const days = Math.max(0, this.day - (p.joinedDay || 1));
    const cause = p.deathCause === 'cold' ? 'cold' : p.deathCause === 'wounds' ? 'wounds' : 'blood loss';
    const src = p.deathCause === 'cold' ? 'winter' : (p.deathSource === 'raiders' ? 'a raider attack' : 'a wolf attack');
    const hh = Math.floor(this.hour), mm = Math.floor((this.hour - hh) * 60);
    const line = 'Day ' + this.day + ', ' + String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0') + ': ' + p.name + ' died of ' + cause + ' after ' + src + '. ' + who + ' had been with the colony for ' + daysWithColony(days) + '.';
    this.memorial.push({ name: p.name, race: p.race, day: this.day, hour: this.hour, cause, daysInColony: days, pawnId: p.id, look: { ...p.look } });
    p.diedAt = this.minute; p.diedDay = this.day;
    makeCorpse(this, p, cause); deathMoods(this);
    this.fallen.push(p);
    this.pawns = this.pawns.filter(q => q !== p);
    if (!this.pawns.length) {
      this.lost = true;
      this.letter('The fire goes out', 'The fire goes out at ' + this.colonyName + '.', 'bad', 'hurt', { pause: true, slow: true, lost: true });
    } else {
      this.letter('The fire flickers', line, 'bad', 'hurt', { pause: true, slow: true, jump: p.id });
    }
    this.log(line, 'hurt');
  }
  fightTick(p) {
    if (p.fight.v) {
      const v = this.visitors.find(p.fight.v); if (!v || v.gone || v.downed || Math.hypot(v.x - p.x - 0.5, v.y - p.y - 0.5) > 1.6) { p.fight = null; return false; }
      face(p, Math.floor(v.x), Math.floor(v.y)); p.jobName = 'Fighting a raider'; p.workAnim = (p.workAnim || 0) + 1; p.tool = 'fight'; p.moving = 0;
      if (this.stats.ticks >= p.fight.next) { p.fight.next = this.stats.ticks + 60; if (this.combatRng() < (p.race === 'cairnfolk' ? 0.55 : 0.5)) this.injureVisitor(v, 'cut', 0.20, p); }
      return true;
    }
    const o = this.critters.list.find(c => c.id === p.fight.o); if (!o || o.st === 'leave' || Math.hypot(o.x - p.x - 0.5, o.y - p.y - 0.5) > 1.6) { p.fight = null; return false; }
    face(p, Math.floor(o.x), Math.floor(o.y)); p.jobName = 'Fighting a wolf'; p.workAnim = (p.workAnim || 0) + 1; p.tool = 'fight'; p.moving = 0;
    if (this.stats.ticks >= p.fight.next) { p.fight.next = this.stats.ticks + 60; if (this.combatRng() < (p.race === 'cairnfolk' ? 0.55 : 0.5)) { o.health = Math.max(0, o.health - 0.25); this.log(p.name.split(' ')[0] + ' strikes a wolf.', 'wolf'); if (o.health <= 0) this.animals.killWolf(o); } }
    return true;
  }
  injureVisitor(v, kind, sev, src) {
    if (!v || v.kind !== 'raider' || v.dead || v.gone) return;
    const rec = addInjury(v, kind, sev);
    this.log((src && src.name ? src.name.split(' ')[0] + ' strikes a raider.' : 'A raider is hurt.'), 'raid');
    const was = v.downed;
    onInjured(this, v, rec, src);
    if (v.downed && !was) { v.fight = null; v.st = 'down'; v.moving = 0; this.log('A raider is down.', 'raid'); }
    else if (!v.downed && src && src.id != null) this.visitors.startFight(v, src);
  }
  // a hostile wolf within 8 tiles that the colonist can see: run to the nearest fire or roof (health.md §3)
  threatCheck(p) {
    if (p.asleep || p.fight || (p.js && p.js.k === 'flee' && !this.rallying())) return false; const w = this.world;
    const range = 8 * (p.sight || 1); let threat = null;
    for (const o of this.critters.list) if (o.kind === 'wolf' && o.hostile && !o.dead && Math.hypot(o.x - p.x - 0.5, o.y - p.y - 0.5) < range && this.animals.ray(p.x + 0.5, p.y + 0.5, o.x, o.y)) { threat = o; break; }
    if (!threat && this.visitors) for (const o of this.visitors.living('raider')) if (o.detected && !o.downed && Math.hypot(o.x - p.x - 0.5, o.y - p.y - 0.5) < range && this.animals.ray(p.x + 0.5, p.y + 0.5, o.x, o.y)) { threat = o; break; }
    if (!threat) return false;
    if (p.fight) return false;
    if (this.rallying()) {
      if (threat.kind === 'raider') { this.endJob(p); p.fight = { v: threat.id, next: this.stats.ticks + 20 }; this.visitors.startFight(threat, p); }
      else { this.endJob(p); p.fight = { o: threat.id, next: this.stats.ticks + 20 }; }
      p.jobName = threat.kind === 'raider' ? 'Fighting a raider' : 'Fighting a wolf';
      return true;
    }
    if (w.roof[w.idx(p.tx, p.ty)] || this.animals.nearFire(p.tx + 0.5, p.ty + 0.5)) return false; // already safe
    const wasAsleep = p.asleep; const raid = threat.kind === 'raider'; this.endJob(p); if (!this.fleeLog || this.stats.ticks - this.fleeLog > 240) { this.fleeLog = this.stats.ticks; this.log(p.name.split(' ')[0] + (wasAsleep ? (raid ? ' wakes to raiders and runs for safety.' : ' wakes to wolves and runs for safety.') : (raid ? ' sees a raider and runs for safety.' : ' sees a wolf and runs for safety.')), raid ? 'raid' : 'wolf'); }
    return this.startJob(p, 'Fleeing to safety', { k: 'flee' });
  }
  rallying() { return (this.rallyUntil || 0) > this.minute; }
  nearestThreat(p, range = 8) {
    const r = range * (p.sight || 1); let best = null, bd = r;
    for (const o of this.critters.list) if (o.kind === 'wolf' && o.hostile && !o.dead && Math.hypot(o.x - p.x - 0.5, o.y - p.y - 0.5) < bd && this.animals.ray(p.x + 0.5, p.y + 0.5, o.x, o.y)) { bd = Math.hypot(o.x - p.x - 0.5, o.y - p.y - 0.5); best = o; }
    if (this.visitors) for (const o of this.visitors.living('raider')) if (o.detected && !o.downed && Math.hypot(o.x - p.x - 0.5, o.y - p.y - 0.5) < bd && this.animals.ray(p.x + 0.5, p.y + 0.5, o.x, o.y)) { bd = Math.hypot(o.x - p.x - 0.5, o.y - p.y - 0.5); best = o; }
    return best;
  }
  rallyNow() {
    this.rallyUntil = this.minute + 720; // 12 game hours
    let n = 0;
    for (const p of this.pawns) {
      if (p.downed || p.asleep) continue;
      if (p.js && p.js.k === 'flee') this.endJob(p);
      const t = this.nearestThreat(p, 12);
      if (!t) continue;
      if (t.kind === 'raider') { p.fight = { v: t.id, next: this.stats.ticks + 20 }; this.visitors.startFight(t, p); }
      else p.fight = { o: t.id, next: this.stats.ticks + 20 };
      p.jobName = t.kind === 'raider' ? 'Fighting a raider' : 'Fighting a wolf';
      n++;
    }
    if (n) this.log('The colony rallies.', 'raid');
    return n > 0;
  }
  hasThreatNear(p, range = 8) {
    const w = this.world, r = range * (p.sight || 1);
    for (const o of this.critters.list) if (o.kind === 'wolf' && o.hostile && !o.dead && Math.hypot(o.x - p.x - 0.5, o.y - p.y - 0.5) < r && this.animals.ray(p.x + 0.5, p.y + 0.5, o.x, o.y)) return true;
    if (this.visitors) for (const o of this.visitors.living('raider')) if (o.detected && !o.downed && Math.hypot(o.x - p.x - 0.5, o.y - p.y - 0.5) < r && this.animals.ray(p.x + 0.5, p.y + 0.5, o.x, o.y)) return true;
    return false;
  }
  offerRescue(p, dyingOnly, force) {
    if (p.downed || p.asleep) return false;
    if (!force && this.hasThreatNear(p)) return false;
    const need = this.pawns.filter(q => q.downed && (dyingOnly ? q.deathClock != null : q.deathClock == null) && !q.beingTended && !q.beingCarried && (force || q !== p));
    const t = this.nearest(p, need.map(q => ({ id: q.id, x: q.tx, y: q.ty })), o => 'r' + o.id);
    if (!t) return false;
    const q = this.pawns.find(x => x.id === t.id);
    if (!this.reserve('r' + q.id, p)) return false;
    return this.startJob(p, 'Rescuing ' + q.name.split(' ')[0], { k: 'rescue', pid: q.id });
  }
  offerMercy(p) {
    if (p.downed || p.asleep) return false;
    if (this.hasThreatNear(p)) return false;
    const V = this.visitors; if (!V) return false;
    const need = V.living('raider').filter(v => v.downed && !v.dead && !v.beingTended && !v.beingCarried && !this.reserved('mcy' + v.id, p));
    const t = this.nearest(p, need.map(v => ({ id: v.id, x: Math.floor(v.x), y: Math.floor(v.y) })), o => 'mcy' + o.id);
    if (!t) return false;
    if (!this.reserve('mcy' + t.id, p)) return false;
    return this.startJob(p, 'Tending a raider', { k: 'mercy', vid: t.id });
  }
  tendRaiderNow(v) {
    const cand = this.pawns.filter(p => !p.downed && !p.asleep);
    if (!cand.length) return false;
    cand.sort((a, b) => Math.hypot(a.x - v.x, a.y - v.y) - Math.hypot(b.x - v.x, b.y - v.y));
    return !!this.offerMercy(cand[0]);
  }
  offerBury(p) {
    if (p.downed || p.asleep) return false;
    if (this.hasThreatNear(p)) return false;
    const body = (this.corpses || []).find(c => !c.buried && !c.carried && !this.reserved('c' + c.id, p));
    if (!body) return false;
    if (!this.reserve('c' + body.id, p)) return false;
    const who = (body.name || 'the dead').split(' ')[0];
    return this.startJob(p, 'Burying ' + who, { k: 'bury', cid: body.id });
  }
  rescueNow(target) {
    const cand = this.pawns.filter(p => !p.downed && !p.asleep && p !== target);
    if (!cand.length) return false;
    cand.sort((a, b) => Math.abs(a.tx - target.tx) + Math.abs(a.ty - target.ty) - (Math.abs(b.tx - target.tx) + Math.abs(b.ty - target.ty)));
    const p = cand[0];
    this.endJob(p);
    return this.startJob(p, 'Rescuing ' + target.name.split(' ')[0], { k: 'rescue', pid: target.id, force: true });
  }
  resumeJob(p) { return JOBS[p.js.k](this, p, p.js); } // v0.9: rebuild a running job from its saved state
  startJob(p, name, st) { st.ph = 0; p.js = st; p.job = JOBS[st.k](this, p, st); p.jobName = name; return true; } // v0.9: job state lives in p.js (plain data) so a save can resume it exactly
  xp(p, skill, amt) { // v0.8 (sim/skills-races.md §2-3): level-up -> log line, 'Learned something' +3 for 12 h, and an event for the renderer
    const L = gainXP(p, skill, amt); if (!L) return;
    this.levelUps.push({ id: p.id, skill, level: L, tick: this.stats.ticks }); if (this.levelUps.length > 30) this.levelUps.shift(); this.levelSeq = (this.levelSeq || 0) + 1;
    this.log(p.name.split(' ')[0] + ' is getting better at ' + SKILLS[skill].label + ' (' + L + ').', 'level'); this.addThought(p, 'learned', 'Learned something', 3, 720);
  }
  endJob(p) { if (p.watch) this.watch.end(p);
    if (p.js && p.js.k === 'rescue') { const q = this.pawns.find(x => x.id === p.js.pid); if (q) { q.beingTended = false; if (q.beingCarried) { q.beingCarried = false; q.tx = p.tx; q.ty = p.ty; q.x = p.x; q.y = p.y; q.px = p.x; q.py = p.y; } } }
    p.stalking = false; const js = p.js; p.job = null; p.js = null; p.jobName = 'Idle'; p.asleep = false; p.sitting = false; p.workAnim = 0; p.tool = null; this.releaseAll(p);
    if (p.carry && p.carry.type === 'person') p.carry = null;
    else if (p.carry && p.carry.type === 'corpse') { const c = this.corpses.find(x => x.id === p.carry.cid); if (c) { c.carried = false; c.x = p.tx; c.y = p.ty; c.fx = p.x; c.fy = p.y; } p.carry = null; }
    else if (p.carry) { this.world.addItem(p.carry.type, p.tx, p.ty, p.carry.count, p.carry.fresh ?? 1); p.carry = null; }
    if (p.bag) { for (const b of p.bag) this.world.addItem(b.type, p.tx, p.ty, b.n, b.fresh); p.bag = null; } } // v0.11: a cook's gathered ingredients go back down

  nearest(p, list, keyFn) {
    let best = null, bd = 1e9;
    for (const o of list) { if (keyFn && this.reserved(keyFn(o), p)) continue; const d = Math.abs(o.x - p.tx) + Math.abs(o.y - p.ty); if (d < bd) { bd = d; best = o; } }
    return best;
  }
  tryEat(p) {
    const w = this.world;
    const foods = w.items.filter(it => it.alive && ITEM_INFO[it.type].food > 0);
    // v0.11 (food.md §2): stew > simple meal > survival meal (they keep) > raw plants > raw meat; the best kind within
    // 40 tiles wins, else the nearest food of any kind
    let pick = null;
    for (const r of EAT_RANK) { const f = this.nearest(p, foods.filter(r), o => 'i' + o.id); if (f && Math.abs(f.x - p.tx) + Math.abs(f.y - p.ty) < 40) { pick = f; break; } }
    if (!pick) pick = this.nearest(p, foods, o => 'i' + o.id);
    if (pick) return this.startJob(p, 'Eating', { k: 'eat', it: pick.id });
    const bush = this.forageOk() ? this.nearest(p, w.things.filter(t => t.alive && t.kind === K.BUSH && t.berries > 0.5), o => 't' + o.id) : null;
    if (bush) return this.startJob(p, 'Foraging', { k: 'forage', t: bush.id, eat: true });
    return false;
  }
  findWork(p) {
    for (const kind of p.work) { const j = this.work[kind].call(this, p); if (j) return j; }
    return this.work.selfDirected.call(this, p);
  }
  get work() { return WORK; }
  findStockCell(p, type) {
    const w = this.world; let best = null, bd = 1e9;
    // v0.18 #6: storage chests act as preferred storage cells
    if (type !== ITEM.CARCASS) {
      for (const t of w.things) {
        if (!t.alive || t.kind !== K.CHEST) continue;
        const i = w.idx(t.x, t.y); if (this.reserved('s' + i, p)) continue;
        const it = w.itemAt[i] >= 0 ? w.items[w.itemAt[i]] : null; if (it && (it.type !== type || it.count >= 75)) continue;
        const d = Math.abs(t.x - p.tx) + Math.abs(t.y - p.ty) - (it ? 6 : 4);
        if (d < bd) { bd = d; best = { x: t.x, y: t.y, i }; }
      }
    }
    for (let i = 0; i < w.zone.length; i++) {
      if (w.zone[i] !== 1 || this.reserved('s' + i, p)) continue; const th = w.thingAt[i]; if (th >= 0) continue;
      const it = w.itemAt[i] >= 0 ? w.items[w.itemAt[i]] : null; if (it && (it.type !== type || it.count >= 75 || type === ITEM.CARCASS)) continue; // carcasses never share a tile
      const x = i % w.W, y = (i / w.W) | 0, d = Math.abs(x - p.tx) + Math.abs(y - p.ty) - (it ? 3 : 0);
      if (d < bd) { bd = d; best = { x, y, i }; }
    }
    return best;
  }

  // Player orders a selected pawn
  orderPawn(p, x, y) {
    this.endJob(p); const w = this.world; const th = w.thing(x, y);
    if (th && th.kind === K.TREE) return this.startJob(p, 'Chopping wood (ordered)', { k: 'chop', t: th.id });
    if (th && th.kind === K.BP) return this.startJob(p, 'Building (ordered)', { k: 'build', t: th.id });
    if (th && th.kind === K.BUSH && th.berries > 0.3 && this.forageOk()) return this.startJob(p, 'Foraging (ordered)', { k: 'forage', t: th.id, eat: false });
    if (th && th.kind === K.HERB && (th.growth ?? 1) > 0.3 && this.forageOk()) return this.startJob(p, 'Gathering herbs (ordered)', { k: 'forage', t: th.id, eat: false });
    if (th && th.kind === K.CROP && th.growth >= 1) return this.startJob(p, 'Harvesting (ordered)', { k: 'harvest', t: th.id });
    return this.startJob(p, 'Moving', { k: 'goto', x: x, y: y });
  }

  // ---- main tick ----
  tick() {
    this.minute += MPT; this.stats.ticks++; this.pathBudget = PATHS_PER_TICK;
    this.updateWeather(); this.updatePlants(); this.updateStoryteller(); this.updateSeasonLetters(); if (this.stats.ticks % 240 === 120) this.spoilTick(); if (this.stats.ticks % 240 === 0) { this.computeWealth(); this.assignCloaks(); } this.hearing.tick(); this.critters.tick(); this.animals.tick(); this.visitors.tick(); this.watch.tick(); if (this.stats.ticks % 12 === 0) { this.corpseScent(); if (this.stats.ticks % 240 === 0) { deathMoods(this); visitGraves(this); } }
    if (this.stats.ticks % 240 === 0 && this.pendingBP.length) {
      const pend = this.pendingBP; this.pendingBP = [];
      for (const b of pend) { const th = this.world.thing(b.x, b.y); if (th && th.kind === K.TREE) this.pendingBP.push(b); else this.placeBlueprint(b.type, b.x, b.y); }
    }
    for (const p of this.pawns) {
      if (p.moving) p.moving--;
      this.updateNeeds(p);
      if (this.stats.ticks % 12 === p.id && !p.asleep && !this.world.roof[this.world.idx(p.tx, p.ty)]) this.xp(p, 'awareness', XP.awarePerTick * 12); // v0.8: awake outdoors (0.05/tick, booked once a second)
      if (this.stats.ticks % 240 === 60 + (p.id % 12)) this.heal(p); // exposure, frost, bleed growth, heal rates (§7, §9)
      if (p.downed || p.deathClock != null) { if (clockTick(this, p) === 'die') { this.die(p); continue; } tryGetUp(this, p); if (p.downed) continue; }
      if (p.fight && this.fightTick(p)) continue; // v0.10: fighting back a wolf that bit them
      if (this.stats.ticks % 12 === (p.id * 4) % 12 && this.threatCheck(p)) continue;
      if (!p.job) { if (--p.thinkIn <= 0) { p.thinkIn = 4; this.think(p); } continue; }
      if (p.watch && this.watch.hold(p)) continue; // paused: watching something (job resumes exactly where it was)
      const r = p.job.next();
      if (r.done) this.endJob(p);
    }
    this.stats.pathNodes = this.pf.expanded;
  }
}

// Work givers: each returns a started job or false. Pawns try them in their own priority order.
const WORK = {
  build(p) {
    const w = this.world; const wood = w.items.some(it => it.alive && it.type === ITEM.WOOD && !this.reserved('i' + it.id, p));
    let stone = null; const hasStone = () => stone ??= w.items.some(it => it.alive && it.type === ITEM.STONE && !this.reserved('i' + it.id, p));
    const bps = w.things.filter(t => t.alive && t.kind === K.BP && (t.have < t.need ? wood : (t.haveS || 0) < (t.needS || 0) ? hasStone() : true));
    const t = this.nearest(p, bps, o => 't' + o.id); return t ? this.startJob(p, 'Building ' + BUILD[t.build].name.toLowerCase(), { k: 'build', t: t.id }) : false;
  },
  grow(p) {
    const w = this.world;
    const t = this.nearest(p, w.things.filter(c => c.alive && c.kind === K.CROP && c.growth >= 1), o => 't' + o.id); if (t) return this.startJob(p, 'Harvesting potatoes', { k: 'harvest', t: t.id });
    if (this.outdoorTemp() <= 3 || !canSow(this.yearDay)) return false;
    const cells = []; for (let i = 0; i < w.zone.length; i++) if (w.zone[i] === 2 && w.thingAt[i] < 0 && w.itemAt[i] < 0) cells.push({ x: i % w.W, y: (i / w.W) | 0, i });
    const c = this.nearest(p, cells, o => 'z' + o.i); return c ? this.startJob(p, 'Sowing potatoes', { k: 'sow', c: { x: c.x, y: c.y, i: c.i } }) : false;
  },
  chop(p) {
    const w = this.world; const t = this.nearest(p, w.things.filter(c => c.alive && c.kind === K.TREE && w.desig[w.idx(c.x, c.y)] === 1), o => 't' + o.id);
    return t ? this.startJob(p, 'Chopping wood', { k: 'chop', t: t.id }) : false;
  },
  forage(p) {
    if (!this.forageOk()) return false;
    const w = this.world; const t = this.nearest(p, w.things.filter(c => c.alive && w.desig[w.idx(c.x, c.y)] === 3 && ((c.kind === K.BUSH && c.berries >= 0.8) || (c.kind === K.HERB && (c.growth ?? 1) >= 0.65))), o => 't' + o.id);
    return t ? this.startJob(p, 'Foraging berries', { k: 'forage', t: t.id, eat: false }) : false;
  },
  mine(p) {
    const w = this.world; const mines = []; for (let i = 0; i < w.desig.length; i++) if (w.desig[i] === 2 && w.terrain[i] === T.ROCK) mines.push({ x: i % w.W, y: (i / w.W) | 0, i });
    const m = this.nearest(p, mines, o => 'm' + o.i); return m ? this.startJob(p, 'Mining granite', { k: 'mine', c: { x: m.x, y: m.y, i: m.i } }) : false;
  },
  // v0.10 hunting (sim/animals.md §5): a herd the player marked, one hunter per herd, a 2 h break after giving up
  hunt(p) {
    const A = this.animals; if (this.stats.ticks < (p.huntNext || 0) || p.health < 0.6 || this.daylight() < 0.25 || A.pack) return false; // daylight hunts only, never with wolves about
    let best = null, bd = 1e9; for (const h of A.herds) { if (!h.hunt || this.reserved('h' + h.id, p)) continue; const d = A.deer.find(o => o.herd === h.id); if (!d) continue; const dd = Math.hypot(d.x - p.x, d.y - p.y); if (dd < bd) { bd = dd; best = h; } }
    return best ? this.startJob(p, 'Hunting deer', { k: 'hunt', h: best.id, shots: 0, t0: this.stats.ticks }) : false;
  },
  // When the player's orders run out, colonists keep the camp going on their own.
  selfDirected(p) {
    const w = this.world, s = w.start; const stock = (type) => w.items.reduce((a, it) => a + (it.alive && it.type === type ? it.count : 0), 0);
    if (stock(ITEM.WOOD) < 70 && this.rng() < 0.5) {
      const tree = this.nearest(p, w.things.filter(t => t.alive && t.kind === K.TREE && Math.hypot(t.x - s.x, t.y - s.y) < 16), o => 't' + o.id);
      if (tree) { w.desig[w.idx(tree.x, tree.y)] = 1; return this.startJob(p, 'Gathering firewood', { k: 'chop', t: tree.id }); }
    }
    const food = stock(ITEM.MEAL) * 4 + stock(ITEM.SIMPLE) * 3 + stock(ITEM.STEW) * 4 + stock(ITEM.BERRY) + stock(ITEM.POTATO) + stock(ITEM.MEAT);
    if (food < 60 && this.forageOk()) { const b = this.nearest(p, w.things.filter(t => t.alive && t.kind === K.BUSH && t.berries >= 0.8 && Math.hypot(t.x - s.x, t.y - s.y) < 22), o => 't' + o.id); if (b) return this.startJob(p, 'Foraging berries', { k: 'forage', t: b.id, eat: false }); }
    if (hasTrait(p, 'green') || this.rng() < 0.3) { const c = this.nearest(p, w.things.filter(t => t.alive && t.kind === K.CROP && t.growth < 1 && (t.tended || 0) < this.day), o => 't' + o.id); if (c) return this.startJob(p, 'Tending potatoes', { k: 'tend', t: c.id }); }
    return false;
  },
  haul(p) {
    const w = this.world; const loose = w.items.filter(it => { if (!it.alive || w.zone[w.idx(it.x, it.y)] === 1) return false; const th = w.thing(it.x, it.y); return !(th && th.kind === K.CHEST); });
    const it = this.nearest(p, loose, o => 'i' + o.id); return it && this.findStockCell(p, stockType(it.type)) ? this.startJob(p, 'Hauling ' + ITEM_INFO[it.type].name.toLowerCase(), { k: 'haul', it: it.id }) : false;
  },
  // v0.11 butchering: a whole carcass, carried to a free butcher spot and cut into raw meat
  butcher(p) {
    const w = this.world; const spots = w.things.filter(t => t.alive && t.kind === K.BUTCHER); if (!spots.length) return false;
    const c = this.nearest(p, w.items.filter(it => it.alive && it.type === ITEM.CARCASS), o => 'i' + o.id); if (!c) return false;
    const t = this.nearest({ tx: c.x, ty: c.y }, spots.filter(s => !this.reserved('c' + s.id, p))); if (!t) return false;
    return this.startJob(p, 'Butchering a deer', { k: 'butcher', t: t.id, it: c.id });
  },
  // v0.18 #7: fishing at designated riverbank / shallow water tiles
  fish(p) {
    const w = this.world; let best = null, bd = 1e9;
    const isW = (x, y) => w.inb(x, y) && (w.terrain[w.idx(x, y)] === T.SHALLOW || w.terrain[w.idx(x, y)] === T.DEEP);
    const isBank = (x, y) => w.inb(x, y) && w.walkable(x, y) && w.terrain[w.idx(x, y)] > T.SHALLOW;
    for (let i = 0; i < w.desig.length; i++) {
      if (w.desig[i] !== 4 || this.reserved('f' + i, p)) continue;
      const dx = i % w.W, dy = (i / w.W) | 0;
      let bx = -1, by = -1, wx = dx, wy = dy;
      if (isBank(dx, dy)) {
        for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (isW(dx + ox, dy + oy)) { bx = dx; by = dy; wx = dx + ox; wy = dy + oy; break; }
      } else if (isW(dx, dy)) {
        for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (isBank(dx + ox, dy + oy)) { bx = dx + ox; by = dy + oy; wx = dx; wy = dy; break; }
      }
      if (bx < 0) continue;
      const d = Math.abs(bx - p.tx) + Math.abs(by - p.ty);
      if (d < bd) { bd = d; best = { i, x: bx, y: by, wx, wy }; }
    }
    return best ? this.startJob(p, 'Fishing at the river', { k: 'fish', i: best.i, x: best.x, y: best.y, wx: best.wx, wy: best.wy }) : false;
  },
  // v0.11 cooking (sim/food.md §2): keep 2 cooked meals per colonist in stock. Any campfire is a cook spot, a roofed
  // stone hearth a faster one. Stew if there is meat + a potato + 2 more raw, else a simple meal from any 3 raw.
  cook(p) {
    const w = this.world; let cooked = 0, tot = 0; const raw = [];
    for (const it of w.items) { if (!it.alive) continue; if (it.type === ITEM.SIMPLE || it.type === ITEM.STEW) cooked += it.count; else if (ITEM_INFO[it.type].raw && !this.reserved('i' + it.id, p)) { raw.push(it); tot += it.count; } }
    if (cooked >= 2 * this.pawns.length || tot < 3) return false;
    const t = this.nearest(p, w.things.filter(o => cookSpeed(this, o) > 0), o => 'c' + o.id); if (!t) return false;
    const plan = cookPlan(raw, t); if (!plan) return false;
    return this.startJob(p, plan.r === ITEM.STEW ? 'Cooking stew' : 'Cooking a simple meal', { k: 'cook', t: t.id, r: plan.r, take: plan.take });
  },
};
// v0.11: cook spot speed (0 = can't cook there): campfire x1, x0.6 smoldering in rain; stone hearth x1.3, roofed only
function cookSpeed(sim, t) {
  if (!t.alive) return 0; const w = sim.world, roof = w.roof[w.idx(t.x, t.y)];
  if (t.kind === K.FIRE) return sim.weather.rain > 0.3 && !roof ? 0.6 : 1;
  return t.kind === K.HEARTH && roof ? 1.3 : 0;
}
const RAW_ORDER = { meat: 0, berries: 1, potatoes: 2 };
// ingredients: the stalest first (meat, then berries, then potatoes on a tie), the nearer stack on a tie
function cookPlan(raw, t) {
  const has = ty => raw.some(i => i.type === ty), tot = raw.reduce((a, i) => a + i.count, 0);
  const r = has(ITEM.MEAT) && has(ITEM.POTATO) && tot >= 4 ? ITEM.STEW : ITEM.SIMPLE;
  const order = [...raw].sort((a, b) => Math.round((a.fresh ?? 1) * 10) - Math.round((b.fresh ?? 1) * 10) || (RAW_ORDER[a.type] ?? 3) - (RAW_ORDER[b.type] ?? 3) || (Math.abs(a.x - t.x) + Math.abs(a.y - t.y)) - (Math.abs(b.x - t.x) + Math.abs(b.y - t.y)) || a.id - b.id);
  const left = new Map(order.map(i => [i.id, i.count])), take = [];
  const grab = (pred, n) => { for (const i of order) { if (n <= 0) break; if (!pred(i)) continue; const k = Math.min(n, left.get(i.id)); if (k <= 0) continue; left.set(i.id, left.get(i.id) - k); n -= k; const e = take.find(e => e.it === i.id); if (e) e.n += k; else take.push({ it: i.id, n: k }); } return n <= 0; };
  if (r === ITEM.STEW && !(grab(i => i.type === ITEM.MEAT, 1) && grab(i => i.type === ITEM.POTATO, 1) && grab(() => true, 2))) return null;
  if (r === ITEM.SIMPLE && !grab(() => true, 3)) return null;
  return { r, take };
}

// ================= Jobs as generators (toil sequences). yield = wait one tick. =================
// v0.9: every job keeps ALL of its progress in a plain object st (= p.js): a phase number st.ph, the walk state st.go,
// the work timer st.wk and any choices it made (targets by id, random picks). A generator rebuilt from st after a load
// carries on exactly where the old one stopped, so a loaded game continues tick-for-tick like one that never stopped.
// Rule: state is updated before each yield, so resuming after any yield needs nothing but st.
const step = st => { st.ph++; st.go = null; st.wk = null; };
function* goTo(sim, p, goal, tx, ty, st) {
  let g = st.go;
  if (!g) {
    if (goal(p.tx, p.ty)) return true;
    while (sim.pathBudget <= 0) yield;
    sim.pathBudget--;
    const path = sim.pf.find(p.tx, p.ty, tx, ty, goal);
    if (!path) return false;
    g = st.go = { path: path.flat(), k: 0, s: 0, n: 0, fx: 0, fy: 0 };
  }
  const w = sim.world;
  while (g.k < g.path.length) {
    const nx = g.path[g.k], ny = g.path[g.k + 1];
    if (g.s === 0) {
      const c = w.walkCost(nx, ny); if (!c) return false;
      const snow = (!w.roof[w.idx(nx, ny)] && sim.snowCover) ? (1 - 0.25 * sim.snowCover) : 1;
      const diag = nx !== p.tx && ny !== p.ty; g.n = Math.max(1, Math.round(c * (diag ? 1.414 : 1) / (p.speed * (p.carry ? p.carrySpeed : 1) * (p.health < 1 ? 0.6 + 0.4 * p.health : 1) * (p.stalking ? 0.6 : 1) * snow)));
      g.fx = p.tx; g.fy = p.ty; if (nx !== g.fx) p.facing = nx > g.fx ? 1 : -1;
      p.dir = nx !== g.fx ? (nx > g.fx ? 'E' : 'W') : (ny > g.fy ? 'S' : 'N');
      g.s = 1;
    }
    while (g.s <= g.n) { p.x = g.fx + (nx - g.fx) * g.s / g.n; p.y = g.fy + (ny - g.fy) * g.s / g.n; p.moving = 2; if (p.carry) sim.xp(p, 'haul', XP.haulStep); g.s++; yield; }
    p.tx = nx; p.ty = ny; p.x = nx; p.y = ny; w.step(nx, ny); g.k += 2; g.s = 0;
  }
  return true;
}
function face(p, x, y) { const dx = x - p.tx, dy = y - p.ty; p.dir = dx && Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'E' : 'W') : (dy >= 0 ? 'S' : 'N'); if (dx) p.facing = dx > 0 ? 1 : -1; }
const onTile = (x, y) => (a, b) => a === x && b === y;
const adj = (x, y) => (a, b) => Math.max(Math.abs(a - x), Math.abs(b - y)) === 1;
// v0.11: next to any tile of a (possibly multi-tile) thing, outside its footprint
const adjT = t => { const W = t.w || 1, H = t.h || 1; if (W === 1 && H === 1) return adj(t.x, t.y); return (a, b) => Math.max(a < t.x ? t.x - a : a >= t.x + W ? a - t.x - W + 1 : 0, b < t.y ? t.y - b : b >= t.y + H ? b - t.y - H + 1 : 0) === 1; };
function* work(sim, p, ticks, label, onTick, st) {
  let k = st.wk; const sk = TOOL_SKILL[label], xp = sk === 'plants' ? XP.plantsWork : XP.work;
  if (!k) { p.tool = label || null; k = st.wk = { t: ticks, prog: 0, i: 0, r: 0 }; }
  for (;;) {
    if (k.r) { k.prog += (sk ? owlWork(p, sim.hour) : 1) * (p.health < 1 ? 0.5 + 0.5 * p.health : 1); k.i++; k.r = 0; }
    if (!(k.prog < k.t)) break;
    p.workAnim = k.i; if (sk) sim.xp(p, sk, xp); if (onTick && onTick(k.i) === false) return false; k.r = 1; yield;
  }
  p.workAnim = 0; p.tool = null; return true;
}
const thing = (sim, id) => sim.world.things[id], item = (sim, id) => sim.world.items[id];
const stockType = t => t; // v0.11: a carcass is stored whole (v0.10 turned it into meat at the stockpile) until butchered
const EAT_RANK = [f => f.type === ITEM.STEW, f => f.type === ITEM.SIMPLE, f => f.type === ITEM.MEAL, f => ITEM_INFO[f.type].raw && !ITEM_INFO[f.type].meat, f => ITEM_INFO[f.type].meat];
const ROT_MSG = { meat: 'Some meat has rotted.', carcass: 'A deer carcass has rotted.', berries: 'Some berries have rotted.', potatoes: 'Some potatoes have rotted.', meal_simple: 'Some simple meals have spoiled.', stew: 'Some stew has spoiled.' };

function* jobGoto(sim, p, st) {
  if (st.ph === 0) { if (!(yield* goTo(sim, p, onTile(st.x, st.y), st.x, st.y, st))) return; p.jobName = 'Waiting'; step(st); }
  yield* work(sim, p, 90, undefined, null, st);
}
function* jobWander(sim, p, st) {
  const w = sim.world;
  if (st.ph === 0) {
    st.go = null; st.dest = null;
    for (let tries = 0; tries < 8; tries++) {
      const x = p.tx + Math.round((sim.rng() - 0.5) * 2 * st.rad), y = p.ty + Math.round((sim.rng() - 0.5) * 2 * st.rad);
      if (w.inb(x, y) && w.walkable(x, y) && w.terrain[w.idx(x, y)] !== T.SHALLOW) { st.dest = [x, y]; break; }
    }
    st.ph = 1;
  }
  if (st.ph === 1) { if (st.dest) { const [x, y] = st.dest; yield* goTo(sim, p, onTile(x, y), x, y, st); } step(st); }
  if (st.ph === 2) { if (st.t == null) st.t = 40 + Math.floor(sim.rng() * 60); yield* work(sim, p, st.t, undefined, null, st); }
  if (st.sad) p.joy = Math.min(1, p.joy + 0.05);
}
function* jobEat(sim, p, st) {
  const it = item(sim, st.it), w = sim.world;
  if (st.ph === 0) { if (!sim.reserve('i' + it.id, p)) return; step(st); }
  if (st.ph === 1) {
    if (!(yield* goTo(sim, p, onTile(it.x, it.y), it.x, it.y, st)) || !it.alive) return;
    const per = ITEM_INFO[it.type].food; st.n = Math.max(1, Math.min(it.count, Math.ceil((0.98 - p.food) / per)));
    const tb = sim.nearest(p, w.things.filter(t => t.alive && t.kind === K.TABLE && Math.hypot(t.x - p.tx, t.y - p.ty) < 12));
    if (tb) { st.tb = { x: tb.x, y: tb.y }; }
    step(st);
  }
  if (st.ph === 2 && st.tb) { if (yield* goTo(sim, p, onTile(st.tb.x, st.tb.y), st.tb.x, st.tb.y, st)) { p.sitting = true; p.dir = 'S'; st.ateTable = 1; } step(st); }
  yield* work(sim, p, 30, 'eat', null, st);
  p.sitting = false;
  if (!it.alive) return;
  const per = ITEM_INFO[it.type].food, fresh = it.fresh ?? 1, qual = it.qual || 0, got = sim.world.takeItem(it, st.n); p.food = Math.min(1, p.food + got * per * (qual >= 2 ? 1.2 : qual === 1 ? 1.1 : 1));
  sim.foodThought(p, it.type, fresh, qual);
  if (st.ateTable) sim.addThought(p, 'table', 'Ate at a table', 3, 480);
}
function* jobSleep(sim, p, st) {
  const w = sim.world;
  if (st.ph === 0) {
    let spot = null;
    const beds = w.things.filter(t => t.alive && t.kind === K.BED);
    if (p.bed && p.bed.alive) spot = p.bed; else { spot = sim.nearest(p, beds, o => 't' + o.id); if (spot) p.bed = spot; }
    if (spot && !sim.reserve('t' + spot.id, p)) spot = null;
    if (!spot) { const f = sim.fires[0] || w.start; for (let k = 0; k < 20 && !spot; k++) { const x = f.x + Math.round((sim.rng() - 0.5) * 6), y = f.y + Math.round((sim.rng() - 0.5) * 6); if ((x !== f.x || y !== f.y) && w.walkable(x, y) && !w.thing(x, y)) spot = { x, y }; } }
    if (!spot) spot = { x: p.tx, y: p.ty };
    st.spot = { x: spot.x, y: spot.y, bed: spot.kind === K.BED }; step(st);
  }
  const sp = st.spot;
  if (st.ph === 1) {
    if (!(yield* goTo(sim, p, onTile(sp.x, sp.y), sp.x, sp.y, st))) return;
    p.asleep = true; st.roofed = !!w.roof[w.idx(sp.x, sp.y)]; const bth = sp.bed ? w.thing(sp.x, sp.y) : null; st.fur = !!(bth && bth.fur); st.rate = (MPT / (7 * 60)) * (sp.bed ? (st.fur ? 1.44 : 1.15) : 0.85) * (st.roofed ? 1.1 : 1); step(st);
  }
  while (p.rest < 1) { p.rest += st.rate; const h = sim.hour; if (p.food < 0.1 || (p.rest > 0.85 && h >= 6 && h < 21 && !hasTrait(p, 'owl'))) break; yield; }
  p.asleep = false;
  if (st.fur) sim.addThought(p, 'furbed', 'Warm fur bedding', 3, 720);
  if (sp.bed && st.roofed) {
    sim.addThought(p, 'slept', 'Slept in a sheltered bed', 4, 720);
    if (sim.tempAt(Math.floor(p.x), Math.floor(p.y)) < 6) sim.addThought(p, 'sleptcold', 'Slept cold', -3, 360);
  }
  else if (sp.bed) sim.addThought(p, 'slept', 'Slept in a bedroll', 0, 720);
  else sim.addThought(p, 'slept', 'Slept on the ground', -4, 720);
}
function* jobJoy(sim, p, st) {
  const w = sim.world;
  if (st.ph === 0) {
    const h = sim.hour, f = sim.fires[0]; let label, x, y;
    if (f && (h >= 17 || h < 6)) {
      label = 'Relaxing by the fire';
      // v0.18 #3: prefer the two log seats north-west / north-east of the starting campfire
      if (w.start && f.x === w.start.x && f.y === w.start.y) {
        const seats = [[f.x - 1, f.y - 1], [f.x + 1, f.y - 1]];
        for (let si = 0; si < seats.length; si++) {
          const [sx, sy] = seats[si], key = 'seat' + si;
          if (w.inb(sx, sy) && w.walkable(sx, sy) && !sim.reserved(key, p) && sim.reserve(key, p)) { x = sx; y = sy; st.seat = 1; label = 'Sitting by the fire'; break; }
        }
      }
      if (!st.seat) for (let k = 0; k < 12; k++) { x = f.x + Math.round((sim.rng() - 0.5) * 4); y = f.y + Math.round((sim.rng() - 0.5) * 4); if ((x !== f.x || y !== f.y) && w.walkable(x, y)) break; }
    }
    else if (sim.daylight() < 0.1 && sim.weather.cloud < 0.5) { label = 'Stargazing'; x = p.tx + Math.round((sim.rng() - 0.5) * 8); y = p.ty + Math.round((sim.rng() - 0.5) * 8); }
    else { label = sim.weather.rain > 0.3 ? 'Listening to the rain' : 'Cloudwatching'; x = p.tx + Math.round((sim.rng() - 0.5) * 12); y = p.ty + Math.round((sim.rng() - 0.5) * 12); }
    if (!w.inb(x, y) || !w.walkable(x, y)) { x = p.tx; y = p.ty; }
    p.jobName = label; st.x = x; st.y = y; st.i = 0; step(st);
  }
  if (st.ph === 1) { if (!(yield* goTo(sim, p, onTile(st.x, st.y), st.x, st.y, st))) return; if (st.seat) { p.sitting = true; p.dir = 'S'; } step(st); }
  while (st.i < 110 && p.joy < 1) { if (st.seat) { p.sitting = true; p.dir = 'S'; } p.joy = Math.min(1, p.joy + 0.0045); st.i++; yield; }
  p.sitting = false;
}
function* fetchWood(sim, p, need, f, type = ITEM.WOOD) { // f: its own resumable state (st.fw); v0.11: or stone
  const w = sim.world;
  if (!f.it && f.it !== 0) {
    const it = sim.nearest(p, w.items.filter(i => i.alive && i.type === type), o => 'i' + o.id);
    if (!it || !sim.reserve('i' + it.id, p)) return false;
    f.it = it.id;
  }
  const it = item(sim, f.it);
  if (!(yield* goTo(sim, p, onTile(it.x, it.y), it.x, it.y, f)) || !it.alive) return false;
  const got = w.takeItem(it, Math.min(need, 45)); sim.res.delete('i' + it.id);
  p.carry = { type, count: got }; return got > 0;
}
function* jobBuild(sim, p, st) {
  const w = sim.world, bp = thing(sim, st.t);
  const near = () => w.things.filter(t => t.alive && t.kind === K.BP && t !== bp && t.have < t.need && Math.max(Math.abs(t.x - bp.x), Math.abs(t.y - bp.y)) <= 4 && !sim.reserved('t' + t.id, p));
  if (st.ph === 0) { if (!sim.reserve('t' + bp.id, p)) return; step(st); }
  while (st.ph >= 1 && st.ph <= 4) {
    if (st.ph === 1) { // v0.11: wood first, then stone for the blueprints that need it (one material per trip)
      if (!bp.alive || (bp.have >= bp.need && (bp.haveS || 0) >= (bp.needS || 0))) { st.ph = 5; break; }
      if (bp.have < bp.need) { st.ty = ITEM.WOOD; st.need = bp.need - bp.have + near().reduce((a, t) => a + t.need - t.have, 0); } else { st.ty = ITEM.STONE; st.need = bp.needS - bp.haveS; }
      st.fw = {}; step(st); }
    if (st.ph === 2) { if (!(yield* fetchWood(sim, p, st.need, st.fw, st.ty || ITEM.WOOD))) return; st.fw = null; step(st); }
    if (st.ph === 3) {
      if (!(yield* goTo(sim, p, adjT(bp), bp.x, bp.y, st)) || !bp.alive) return;
      if (st.ty === ITEM.STONE) { const add = Math.min(p.carry.count, bp.needS - bp.haveS); bp.haveS += add; p.carry.count -= add; st.list = []; }
      else { const add = Math.min(p.carry.count, bp.need - bp.have); bp.have += add; p.carry.count -= add; st.list = near().map(t => t.id); } // one trip feeds several blueprints
      st.li = 0; step(st);
    }
    if (st.ph === 4) {
      while (st.li < st.list.length) { const t = thing(sim, st.list[st.li]); if (!p.carry || p.carry.count <= 0) break; if (!(yield* goTo(sim, p, adj(t.x, t.y), t.x, t.y, st))) break; const a = Math.min(p.carry.count, t.need - t.have); t.have += a; p.carry.count -= a; st.li++; st.go = null; }
      st.go = null; st.list = null;
      if (p.carry && p.carry.count <= 0) p.carry = null;
      st.ph = 1;
    }
  }
  if (st.ph === 5) { if (p.carry) { w.addItem(p.carry.type, p.tx, p.ty, p.carry.count); p.carry = null; } step(st); }
  if (st.ph === 6) { if (!(yield* goTo(sim, p, adjT(bp), bp.x, bp.y, st)) || !bp.alive) return; face(p, bp.x, bp.y); p.tool = 'hammer'; step(st); }
  while (bp.alive && bp.progress < bp.work) { bp.progress += p.skills.build * owlWork(p, sim.hour) * (p.health < 1 ? 0.5 + 0.5 * p.health : 1); p.workAnim++; sim.xp(p, 'build', XP.work); yield; }
  if (!bp.alive) return;
  w.removeThing(bp);
  const t = w.addThing(bp.w > 1 ? { kind: BUILD[bp.build].kind, x: bp.x, y: bp.y, w: bp.w, h: bp.h, hp: 1 } : { kind: BUILD[bp.build].kind, x: bp.x, y: bp.y, hp: 1 });
  if (t && t.kind === K.FIRE) t.fuel = 1;
  w.markDirty(bp.x, bp.y);
  if (bp.build === 'wall' || bp.build === 'door') { if (w.recomputeRoofs()) { const rooms = w.roof.reduce((a, b) => a + b, 0); if (rooms) sim.log('The shelter is enclosed. A roof goes up over ' + rooms + ' tiles.', 'build'); } }
  if (bp.build !== 'wall') sim.log(BUILD[bp.build].name + ' built.', 'build');
}
// v0.11 butchering: carry the whole carcass to the spot (the drop keeps its freshness if interrupted), cut it, and put
// the meat down beside the spot with the carcass's freshness. No hides in v1: the rack just shows one.
function* jobButcher(sim, p, st) {
  const w = sim.world, t = thing(sim, st.t), c = item(sim, st.it);
  if (st.ph === 0) { if (!sim.reserve('c' + t.id, p) || !sim.reserve('i' + c.id, p)) return; step(st); }
  if (st.ph === 1) { if (!(yield* goTo(sim, p, onTile(c.x, c.y), c.x, c.y, st)) || !c.alive) return; const fresh = c.fresh ?? 1, n = w.takeItem(c, c.count); sim.res.delete('i' + c.id); p.carry = { type: ITEM.CARCASS, count: n, fresh }; step(st); }
  if (st.ph === 2) { if (!t.alive || !(yield* goTo(sim, p, adjT(t), t.x, t.y, st)) || !t.alive) return; face(p, t.x, t.y); step(st); }
  if (!(yield* work(sim, p, 180, 'cleaver', i => { if (!t.alive) return false; t.busy = sim.stats.ticks; if (i % 40 === 1) sim.hearing.emit(t.x + 0.5, t.y + 0.5, 0.3, 'chop', p); }, st))) return;
  const n = p.carry.count, fresh = p.carry.fresh ?? 1; p.carry = null; w.addItem(ITEM.MEAT, p.tx, p.ty, n, fresh); w.addItem(ITEM.HIDE, p.tx, p.ty, 1); t.used = 1; t.hide = 1;
  sim.log(p.name.split(' ')[0] + ' butchered a deer: ' + n + ' raw meat and 1 hide.', 'butcher');
}
// v0.11 cooking: reserve the spot and the ingredient stacks, gather them into a bag (p.bag, so an interrupted cook
// drops them back), cook at the spot (no skill), put the meal down beside it.
function* jobCook(sim, p, st) {
  const w = sim.world, t = thing(sim, st.t);
  if (st.ph === 0) { if (!sim.reserve('c' + t.id, p)) return; for (const k of st.take) if (!sim.reserve('i' + k.it, p)) return; st.i = 0; p.bag = []; step(st); }
  while (st.ph === 1) {
    if (st.i >= st.take.length) { step(st); break; }
    const k = st.take[st.i], it = item(sim, k.it);
    if (!(yield* goTo(sim, p, onTile(it.x, it.y), it.x, it.y, st)) || !it.alive || it.count < k.n) return;
    const fresh = it.fresh ?? 1; w.takeItem(it, k.n); sim.res.delete('i' + it.id); p.bag.push({ type: it.type, n: k.n, fresh }); st.i++; st.go = null;
  }
  if (st.ph === 2) { if (!cookSpeed(sim, t) || !(yield* goTo(sim, p, adjT(t), t.x, t.y, st)) || !cookSpeed(sim, t)) return; face(p, t.x, t.y); if (t.kind === K.FIRE) t.cook = 1; step(st); }
  if (!(yield* work(sim, p, Math.round((st.r === ITEM.STEW ? 150 : 120) / (cookSpeed(sim, t) * (p.skills.cook || 1))), 'cook', i => { if (!cookSpeed(sim, t)) return false; t.cooking = sim.stats.ticks; if (i % 48 === 1) sim.hearing.emit(t.x + 0.5, t.y + 0.5, 0.15, 'cook', p); }, st))) return;
  p.bag = null; sim.xp(p, 'cook', XP.cookMeal);
  const cLvl = (p.sk && p.sk.cook ? p.sk.cook.lvl : 0), qual = cLvl >= 6 ? 2 : cLvl >= 3 ? 1 : 0;
  const meal = w.addItem(st.r, p.tx, p.ty, 1); if (meal && qual) meal.qual = Math.max(meal.qual || 0, qual);
  const F = sim.foodFirst ||= {}; if (!F[st.r]) { F[st.r] = 1; sim.log(p.name.split(' ')[0] + (st.r === ITEM.STEW ? ' cooked the first hearty stew.' : ' cooked the colony\'s first hot meal.'), 'cook'); } // first of each kind only: cooking is routine
}
function* jobChop(sim, p, st) {
  const tree = thing(sim, st.t);
  if (st.ph === 0) { if (!sim.reserve('t' + tree.id, p)) return; step(st); }
  if (st.ph === 1) { if (!(yield* goTo(sim, p, adj(tree.x, tree.y), tree.x, tree.y, st)) || !tree.alive) return; face(p, tree.x, tree.y); step(st); }
  if (!(yield* work(sim, p, Math.round(140 / p.skills.chop), 'chop', () => tree.alive, st))) return;
  sim.world.removeThing(tree); sim.fx.push({ type: 'fall', x: tree.x, y: tree.y, variant: tree.variant, t0: sim.minute });
  sim.world.addItem(ITEM.WOOD, tree.x, tree.y, Math.round((8 + tree.growth * 10) * p.skills.woodYield));
}
function* jobForage(sim, p, st) {
  const bush = thing(sim, st.t);
  if (st.ph === 0) { if (!sim.reserve('t' + bush.id, p)) return; step(st); }
  if (st.ph === 1) { if (!(yield* goTo(sim, p, adj(bush.x, bush.y), bush.x, bush.y, st)) || !bush.alive) return; face(p, bush.x, bush.y); step(st); }
  yield* work(sim, p, 50, 'pick', null, st);
  if (bush.kind === K.HERB) {
    const n = Math.max(1, Math.round((bush.growth ?? 1) * 4 * p.skills.plantYield));
    bush.growth = 0.05;
    sim.world.desig[sim.world.idx(bush.x, bush.y)] = 0;
    sim.world.addItem(ITEM.HERB, p.tx, p.ty, n);
  } else {
    const n = Math.round(bush.berries * 9 * p.skills.plantYield); bush.berries = 0;
    if (st.eat) { p.food = Math.min(1, p.food + n * ITEM_INFO.berries.food * 0.5); sim.foodThought(p, ITEM.BERRY); n > 4 && sim.world.addItem(ITEM.BERRY, p.tx, p.ty, n - 4); }
    else sim.world.addItem(ITEM.BERRY, p.tx, p.ty, n);
  }
}
function* jobSow(sim, p, st) {
  const w = sim.world, c = st.c;
  if (st.ph === 0) { if (!sim.reserve('z' + c.i, p)) return; step(st); }
  if (st.ph === 1) { if (!(yield* goTo(sim, p, onTile(c.x, c.y), c.x, c.y, st))) return; if (w.thingAt[c.i] >= 0) return; step(st); }
  yield* work(sim, p, Math.round(35 / p.skills.grow), 'hoe', null, st);
  w.addThing({ kind: K.CROP, x: c.x, y: c.y, growth: 0.02, health: 1 });
}
function* jobTend(sim, p, st) {
  const crop = thing(sim, st.t);
  if (st.ph === 0) { if (!sim.reserve('t' + crop.id, p)) return; step(st); }
  if (st.ph === 1) { if (!(yield* goTo(sim, p, onTile(crop.x, crop.y), crop.x, crop.y, st)) || !crop.alive) return; step(st); }
  yield* work(sim, p, 60, 'pick', null, st);
  if (crop.alive) { crop.tended = sim.day; crop.growth = Math.min(1, crop.growth + 0.03 * p.skills.plantYield); crop.health = Math.min(1, crop.health + 0.2); }
}
function* jobHarvest(sim, p, st) {
  const crop = thing(sim, st.t);
  if (st.ph === 0) { if (!sim.reserve('t' + crop.id, p)) return; step(st); }
  if (st.ph === 1) { if (!(yield* goTo(sim, p, onTile(crop.x, crop.y), crop.x, crop.y, st)) || !crop.alive) return; step(st); }
  yield* work(sim, p, Math.round(45 / p.skills.grow), 'hoe', null, st);
  if (!crop.alive) return;
  sim.world.removeThing(crop); sim.world.addItem(ITEM.POTATO, crop.x, crop.y, Math.max(1, Math.round(7 * crop.health * p.skills.plantYield))); sim.xp(p, 'plants', XP.harvest); // speed and yield split (spec §4)
}
function* jobMine(sim, p, st) {
  const w = sim.world, m = st.c;
  const card = (a, b) => Math.abs(a - m.x) + Math.abs(b - m.y) === 1;
  if (st.ph === 0) { if (!sim.reserve('m' + m.i, p)) return; step(st); }
  if (st.ph === 1) { if (!(yield* goTo(sim, p, card, m.x, m.y, st))) return; face(p, m.x, m.y); step(st); }
  if (!(yield* work(sim, p, Math.round(220 / p.skills.mine), 'mine', () => w.terrain[m.i] === T.ROCK, st))) return;
  w.terrain[m.i] = T.ROUGH; w.desig[m.i] = 0; w.markDirty(m.x, m.y); w.recomputeRoofs();
  w.addItem(ITEM.STONE, m.x, m.y, 1);
}
function* jobHaul(sim, p, st) {
  const w = sim.world, it = item(sim, st.it);
  if (st.ph === 0) { if (!sim.reserve('i' + it.id, p)) return; const cell = sim.findStockCell(p, stockType(it.type)); if (!cell || !sim.reserve('s' + cell.i, p)) return; st.cell = { x: cell.x, y: cell.y, i: cell.i }; step(st); }
  const cell = st.cell;
  if (st.ph === 1) { if (!(yield* goTo(sim, p, onTile(it.x, it.y), it.x, it.y, st)) || !it.alive) return; const fresh = it.fresh, got = w.takeItem(it, it.type === ITEM.CARCASS ? it.count : p.carryMax); p.carry = { type: it.type, count: got }; if (fresh != null) p.carry.fresh = fresh; step(st); }
  if (!(yield* goTo(sim, p, onTile(cell.x, cell.y), cell.x, cell.y, st))) return;
  const ex = w.item(cell.x, cell.y);
  const cf = p.carry.fresh ?? 1;
  if (ex && ex.type === p.carry.type && ex.type !== ITEM.CARCASS) { const add = Math.min(75 - ex.count, p.carry.count); if (ITEM_INFO[ex.type].spoil) ex.fresh = ((ex.fresh ?? 1) * ex.count + cf * add) / (ex.count + add); ex.count += add; p.carry.count -= add; }
  if (p.carry.count > 0) w.addItem(p.carry.type, cell.x, cell.y, p.carry.count, cf);
  p.carry = null;
}
function* jobFlee(sim, p, st) { // v0.10: run to the nearest fire (within 2 tiles) or roofed tile, then wait there a moment
  const w = sim.world, A = sim.animals;
  if (st.ph === 0) {
    let best = null, bd = 1e9; for (const f of sim.fires) { const d = Math.hypot(f.x - p.tx, f.y - p.ty); if (d < bd) { bd = d; best = { x: f.x, y: f.y, r: 2 }; } }
    for (let i = 0; i < w.roof.length; i++) if (w.roof[i] && w.walkable(i % w.W, (i / w.W) | 0)) { const x = i % w.W, y = (i / w.W) | 0, d = Math.hypot(x - p.tx, y - p.ty); if (d < bd) { bd = d; best = { x, y, r: 0 }; } }
    if (!best) return; st.to = best; step(st);
  }
  const t = st.to;
  if (st.ph === 1) { const goal = t.r ? (a, b) => Math.max(Math.abs(a - t.x), Math.abs(b - t.y)) <= t.r && !(a === t.x && b === t.y) : onTile(t.x, t.y); if (!(yield* goTo(sim, p, goal, t.x, t.y, st))) return; step(st); }
  yield* work(sim, p, 120, undefined, null, st);
}
function* jobHunt(sim, p, st) { // v0.10 (sim/animals.md §5): stalk a marked herd, aim 48 ticks from 5-8 tiles, at most 2 shots
  const A = sim.animals, w = sim.world;
  const herd = () => A.herds.find(h => h.id === st.h), deer = () => { const h = herd(); if (!h || !h.hunt) return null; let b = null, bd = 1e9; for (const o of A.deer) if (o.herd === st.h) { const d = Math.hypot(o.x - p.x - 0.5, o.y - p.y - 0.5); if (d < bd) { bd = d; b = o; } } return b; };
  const done = (giveUp) => { p.stalking = false; p.tool = null; p.workAnim = 0; if (giveUp) { p.huntNext = sim.stats.ticks + 480; } };
  if (st.ph === 0) { if (!sim.reserve('h' + st.h, p)) return; step(st); }
  for (;;) {
    const o = deer(); if (!o) return done(false);
    if (sim.stats.ticks - st.t0 > 720 || st.shots >= 2) { if (st.shots < 2) sim.log(p.name.split(' ')[0] + ' gives up the hunt for now.', 'hunt'); return done(true); }
    const d = Math.hypot(o.x - p.x - 0.5, o.y - p.y - 0.5);
    // mid-leg (st.go), a live job does not re-check the 14-tile stalking range; keep the saved flag on resume
    if (!(st.ph === 1 && st.go)) { const was = p.stalking; p.stalking = d < 14; if (p.stalking && !was && !st.said) { st.said = 1; sim.log(p.name.split(' ')[0] + ' is stalking deer.', 'hunt'); } }
    if (st.ph === 1) {
      if (d <= 8 && d >= 4 && o.st !== 'flee' && A.ray(p.x + 0.5, p.y + 0.5, o.x, o.y)) { st.ph = 2; st.aim = 0; st.go = null; continue; }
      // walk a short leg toward a spot ~6.5 tiles from the deer, then look again (the herd moves)
      if (st.wait > 0) { st.wait--; if (p.stalking) sim.xp(p, 'awareness', 1); yield; continue; }
      if (!st.go) { // any reachable tile 5-7 tiles from the deer (shooting across water is fine)
        const ox = o.x, oy = o.y;
        while (sim.pathBudget <= 0) { if (p.stalking) sim.xp(p, 'awareness', 1); yield; }
        sim.pathBudget--; const path = sim.pf.find(p.tx, p.ty, Math.floor(ox), Math.floor(oy), (a, b) => { const d = Math.hypot(a + 0.5 - ox, b + 0.5 - oy); return d <= 7 && d >= 4.5; });
        if (!path) { st.fails = (st.fails || 0) + 1; if (st.fails > 3) { sim.log(p.name.split(' ')[0] + ' can\'t find a way to the deer.', 'hunt'); return done(true); } st.wait = 48; continue; }
        if (!path.length) { st.wait = 12; continue; } // in place: wait for a clear shot
        st.go = { path: path.flat().slice(0, 12), k: 0, s: 0, n: 0, fx: 0, fy: 0 };
      }
      if (st.go) { const g = st.go; const it = goTo(sim, p, () => false, 0, 0, st); for (;;) { const r = it.next(); if (r.done) break; if (p.stalking) sim.xp(p, 'awareness', 1); yield; } st.go = null; }
      continue;
    }
    if (st.ph === 2) { // aim, then one shot
      if (d > 9 || o.st === 'flee') { st.ph = 1; p.tool = null; p.workAnim = 0; continue; }
      face(p, Math.floor(o.x), Math.floor(o.y)); p.tool = 'bow'; p.workAnim = 1 + (st.aim >> 3); sim.xp(p, 'awareness', 1);
      if (!st.drew) { sim.hearing.emit(p.x + 0.5, p.y + 0.5, 0.35, 'draw', p); st.drew = true; }
      if (++st.aim < 48) { yield; continue; }
      st.drew = false;
      const hit = A.huntRng() < A.hitChance(p), who = p.name.split(' ')[0]; st.shots++;
      sim.hearing.emit(p.x + 0.5, p.y + 0.5, 0.7, 'twang', p); p.tool = null; p.workAnim = 0;
      const h = herd();
      if (hit) {
        const n = A.meat(p), x = Math.floor(o.x), y = Math.floor(o.y); A.killDeer(o); w.addItem(ITEM.CARCASS, x, y, n); sim.hearing.emit(o.x, o.y, 0.7, 'fall', null);
        sim.xp(p, 'awareness', 60); sim.log(who + ' shot ' + (o.stag ? 'a stag' : 'a deer') + '.', 'hunt'); sim.addThought(p, 'hunted', 'Good hunt', 4, 720);
        if (h) { h.hunt = false; A.herdFlee(h, p.x + 0.5, p.y + 0.5); } return done(false);
      }
      sim.log(who + '\'s arrow missed.', 'hunt'); if (h) A.herdFlee(h, p.x + 0.5, p.y + 0.5); st.ph = 1; st.go = null; yield; continue;
    }
    return done(false);
  }
}

function* jobMercy(sim, p, st) {
  const V = sim.visitors, vis = () => V && V.find(st.vid);
  if (st.ph === 0) { const q = vis(); if (!q || q.gone || !q.downed) return; if (!(yield* goTo(sim, p, onTile(Math.floor(q.x), Math.floor(q.y)), Math.floor(q.x), Math.floor(q.y), st))) return; step(st); }
  if (st.ph === 1) {
    const q = vis(); if (!q || q.gone) return;
    q.beingTended = true; p.jobName = 'Tending a raider';
    const hasP = sim.world.items.some(it => it.alive && it.type === ITEM.POULTICE && it.count > 0);
    if (!(yield* work(sim, p, TEND_TICKS, 'pick', null, st))) { q.beingTended = false; return; }
    tendInjuries(q, hasP); q.beingTended = false;
    if (q.health <= 0.30) q.health = 0.31;
    sim.addThought(p, 'mercy', 'Showed mercy', 3, 1440);
    q.downed = false; sim.log('A raider is tended and limps away.', 'raid'); V.leave(q);
  }
}

function* jobBury(sim, p, st) {
  const body = () => (sim.corpses || []).find(c => c.id === st.cid);
  if (st.ph === 0) {
    const c = body(); if (!c || c.buried) return;
    let tile = null;
    if (st.gx != null) tile = { x: st.gx, y: st.gy };
    else {
      const existing = (sim.graves || []).find(g => g.corpseId === c.id) || (sim.graves || []).find(g => g.dug < 1 && g.corpseId == null);
      if (existing) tile = { x: existing.x, y: existing.y };
      else tile = pickGraveTile(sim);
    }
    if (!tile) return;
    st.gx = tile.x; st.gy = tile.y;
    if (!sim.graves) sim.graves = [];
    let g = sim.graves.find(q => q.x === tile.x && q.y === tile.y);
    if (!g) { g = { id: (sim.nextGraveId = (sim.nextGraveId || 0) + 1), x: tile.x, y: tile.y, name: c.name, race: c.race, diedAt: c.diedAt, corpseId: c.id, dug: 0 }; sim.graves.push(g); }
    st.gid = g.id;
    if (!sim.reserve('g' + g.id, p)) return;
    step(st);
  }
  const g = () => sim.graves.find(q => q.id === st.gid);
  if (st.ph === 1) { if (!(yield* goTo(sim, p, onTile(st.gx, st.gy), st.gx, st.gy, st))) return; step(st); }
  if (st.ph === 2) {
    const gr = g(); if (!gr) return;
    const frozen = sim.tempAt(st.gx, st.gy) < 0 && !sim.world.roof[sim.world.idx(st.gx, st.gy)];
    const ticks = Math.round(240 * (frozen ? 1.5 : 1) * (1 - (gr.dug || 0)));
    p.jobName = 'Digging a grave'; p.tool = 'mine';
    const start = gr.dug || 0;
    if (!(yield* work(sim, p, Math.max(1, ticks), 'mine', i => { gr.dug = start + (1 - start) * Math.min(1, i / Math.max(1, ticks)); if (i % 40 === 1) sim.hearing.emit(p.x + 0.5, p.y + 0.5, 0.36, 'mine', p); }, st))) return;
    gr.dug = 1; step(st);
  }
  if (st.ph === 3) {
    const c = body(); if (!c || c.buried) return;
    if (!(yield* goTo(sim, p, onTile(c.x, c.y), c.x, c.y, st))) return;
    c.shrouded = true; c.carried = true; p.carry = { type: 'corpse', count: 1, cid: c.id }; p.jobName = 'Carrying ' + c.name.split(' ')[0];
    step(st);
  }
  if (st.ph === 4) {
    const c = body(); if (!c) return;
    if (!(yield* goTo(sim, p, onTile(st.gx, st.gy), st.gx, st.gy, st))) { if (c) { c.carried = false; c.x = p.tx; c.y = p.ty; c.fx = p.x; c.fy = p.y; } p.carry = null; return; }
    c.carried = false; c.x = st.gx; c.y = st.gy; c.fx = st.gx + 0.5; c.fy = st.gy + 0.5; p.carry = null;
    const gr = g(); if (gr) { gr.dug = 1; gr.corpseId = c.id; gr.name = c.kind === 'raider' ? 'Stranger' : c.name; gr.race = c.race; gr.diedAt = c.diedAt; }
    if (!sim.world.thing(st.gx, st.gy)) sim.world.addThing({ kind: K.GRAVE, x: st.gx, y: st.gy, graveId: st.gid, name: c.kind === 'raider' ? 'Stranger' : c.name, race: c.race });
    laidToRest(sim, c, st.gx, st.gy);
    sim.log((c.name || 'The dead').split(' ')[0] + ' was laid to rest.', 'hurt');
  }
}

function bleedingUntendedSafe(p) { return (p.injuries || []).some(i => i.bleeding && !i.tended); }
function* followCarry(sim, p, q, gen) {
  let r = gen.next();
  while (!r.done) {
    if (q && q.downed) { q.x = p.x; q.y = p.y; q.tx = p.tx; q.ty = p.ty; q.px = p.px ?? p.x; q.py = p.py ?? p.y; q.beingCarried = true; }
    yield r.value; r = gen.next();
  }
  return r.value;
}
function* jobRescue(sim, p, st) {
  const pat = () => sim.pawns.find(q => q.id === st.pid) || (st.self ? p : null);
  if (st.ph === 0) {
    const q = pat(); if (!q || (!q.downed && !st.self)) return;
    if (!st.self && !sim.reserve('r' + q.id, p)) return;
    step(st);
  }
  if (st.ph === 1 && !st.self) {
    const q = pat(); if (!q || !q.downed) return;
    if (!(yield* goTo(sim, p, onTile(q.tx, q.ty), q.tx, q.ty, st))) return;
    q.beingTended = true; step(st);
  } else if (st.ph === 1 && st.self) step(st);
  if (st.ph === 2) {
    const q = pat(); if (!q) return;
    if (!st.self) q.beingTended = true;
    p.jobName = st.self ? 'Tending own wounds' : 'Tending ' + q.name.split(' ')[0]; p.tool = 'tend';
    if (!(yield* work(sim, p, st.self ? TEND_TICKS * 2 : TEND_TICKS, 'tend', null, st))) { if (q) q.beingTended = false; return; }
    let poultice = false; const it = sim.world.items.find(i => i.alive && i.type === ITEM.POULTICE);
    if (it) { sim.world.takeItem(it, 1); poultice = true; }
    tendInjuries(q, poultice);
    if (!st.self && q.deathClock != null) sim.addThought(p, 'saved', 'Saved ' + q.name.split(' ')[0] + "'s life", 6, 1440);
    if (!st.self) sim.addThought(q, 'cared', 'Being cared for', 3, 720);
    if (q) q.beingTended = false;
    if (st.self) return;
    step(st);
  }
  if (st.ph === 3) {
    const q = pat(); if (!q || !q.downed) return;
    if (st.bed == null) {
      const beds = sim.world.things.filter(t => t.alive && t.kind === K.BED);
      let bed = (q.bed && q.bed.alive) ? q.bed : sim.nearest(p, beds, o => 't' + o.id);
      if (bed && sim.reserve('t' + bed.id, p)) st.bed = bed.id; else st.bed = -1;
    }
    const bed = st.bed >= 0 ? sim.world.things[st.bed] : null;
    q.beingCarried = true; p.carry = { type: 'person', count: 1 }; p.jobName = 'Carrying ' + q.name.split(' ')[0];
    const dest = bed || sim.fires[0];
    if (dest) {
      const ok = yield* followCarry(sim, p, q, goTo(sim, p, onTile(dest.x, dest.y), dest.x, dest.y, st));
      if (!ok) { q.beingCarried = false; p.carry = null; return; }
      q.x = q.px = dest.x + 0.5; q.y = q.py = dest.y + 0.5; q.tx = dest.x; q.ty = dest.y;
      if (bed) { q.inBed = true; q.bed = bed; q.js = { spot: { x: bed.x, y: bed.y, bed: true } }; }
    }
    q.beingCarried = false; p.carry = null;
  }
}

function* jobFish(sim, p, st) {
  const w = sim.world;
  if (st.ph === 0) { if (!sim.reserve('f' + st.i, p)) return; step(st); }
  if (st.ph === 1) { if (!(yield* goTo(sim, p, onTile(st.x, st.y), st.x, st.y, st))) return; face(p, st.wx, st.wy); step(st); }
  if (!(yield* work(sim, p, 150, 'rod', () => w.desig[st.i] === 4, st))) return;
  w.desig[st.i] = 0;
  const n = 1 + (sim.rng() < 0.45 ? 1 : 0);
  w.addItem(ITEM.FISH, st.x, st.y, n, 1);
  sim.xp(p, 'awareness', 12);
  const F = sim.foodFirst ||= {};
  if (!F.fish) { F.fish = 1; sim.log(p.name.split(' ')[0] + ' caught the colony\'s first fish from the river.', 'cook'); }
}
export const JOBS = { fish: jobFish, cook: jobCook, butcher: jobButcher, flee: jobFlee, hunt: jobHunt, goto: jobGoto, wander: jobWander, eat: jobEat, sleep: jobSleep, joy: jobJoy, build: jobBuild, chop: jobChop, forage: jobForage, sow: jobSow, tend: jobTend, harvest: jobHarvest, mine: jobMine, haul: jobHaul, rescue: jobRescue, bury: jobBury, mercy: jobMercy };
