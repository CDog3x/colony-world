// World data: terrain grid, things (trees, bushes, buildings), items, zones, generation.
import { fbm, hash2, mulberry32, clamp } from './noise.js';

export const T = { DEEP: 0, SHALLOW: 1, SAND: 2, GRASS: 3, LUSH: 4, DIRT: 5, GRAVEL: 6, ROCK: 7, ROUGH: 8, WOODFLOOR: 9, MUD: 10 };
export const TERRAIN_INFO = [
  { name: 'Deep water', walk: 0, fertile: 0 },
  { name: 'Shallow water', walk: 4, fertile: 0 },
  { name: 'Sand', walk: 1.3, fertile: 0.3 },
  { name: 'Grass', walk: 1, fertile: 1 },
  { name: 'Rich soil', walk: 1, fertile: 1.4 },
  { name: 'Dirt', walk: 1, fertile: 0.8 },
  { name: 'Gravel', walk: 1.2, fertile: 0.2 },
  { name: 'Granite', walk: 0, fertile: 0 },
  { name: 'Rough granite', walk: 1.1, fertile: 0 },
  { name: 'Wood floor', walk: 0.9, fertile: 0 },
  { name: 'Mud', walk: 1.8, fertile: 1.0 },
];

// Thing kinds: blocking/standing objects, one per tile.
export const K = { TREE: 1, BUSH: 2, BOULDER: 3, WALL: 4, DOOR: 5, BED: 6, FIRE: 7, CROP: 8, BP: 9, HEARTH: 10, BUTCHER: 11, GRAVE: 13, TABLE: 14, CHEST: 15, TORCH: 16, HERB: 17 };
export const ITEM = { WOOD: 'wood', STONE: 'stone', BERRY: 'berries', POTATO: 'potatoes', MEAL: 'meals', MEAT: 'meat', CARCASS: 'carcass', SIMPLE: 'meal_simple', STEW: 'stew', POULTICE: 'poultice', CLOAK: 'cloak', HIDE: 'hide', FISH: 'fish', HERB: 'herbs' };
export const ITEM_INFO = {
  wood: { name: 'Wood', food: 0, color: '#a0703f', value: 1 },
  stone: { name: 'Granite chunk', food: 0, color: '#8a8a88', value: 1.5 },
  // v0.11 (sim/food.md §1): spoil = days until a fresh stack rots (none = keeps)
  berries: { name: 'Berries', food: 0.18, raw: true, spoil: 5, color: '#7b2f5a', value: 1.2 },
  potatoes: { name: 'Potatoes', food: 0.2, raw: true, spoil: 25, color: '#c9a35f', value: 1.0 },
  meals: { name: 'Survival meal', food: 0.6, raw: false, color: '#5f7d8f', value: 10 },
  // v0.10 hunting: a carcass's count is the meat it will give; it is one piece (never split or stacked).
  meat: { name: 'Raw meat', food: 0.15, raw: true, meat: true, spoil: 2, color: '#A23E33', value: 2 },
  carcass: { name: 'Deer carcass', food: 0, spoil: 2, color: '#9A6A3E', value: 2 },
  meal_simple: { name: 'Simple meal', food: 0.55, raw: false, cooked: true, spoil: 4, color: '#E6D3A0', value: 6 },
  stew: { name: 'Hearty stew', food: 0.75, raw: false, cooked: true, spoil: 3, color: '#8A4A2C', value: 9 },
  poultice: { name: 'Poultice', food: 0, color: '#C4B48A', value: 15 },
  cloak: { name: 'Warm cloak', food: 0, color: '#6A4A2A', value: 40 },
  hide: { name: 'Deer hide', food: 0, color: '#9C7046', value: 12 },
  fish: { name: 'Raw fish', food: 0.2, raw: true, meat: true, spoil: 2, color: '#7ea8ba', value: 2.5 },
  herbs: { name: 'Wild herbs', food: 0, color: '#7ea66e', value: 4 },
};
export const FOOD_DAY = 0.87; // 1 colonist-day of food (sim/visitors.md §3)
export const BUILDING_KINDS = new Set([K.BED, K.FIRE, K.HEARTH, K.BUTCHER, K.DOOR, K.TABLE, K.CHEST, K.TORCH]);

export const BUILD = {
  wall: { kind: K.WALL, cost: 3, work: 90, name: 'Wood wall' },
  door: { kind: K.DOOR, cost: 4, work: 110, name: 'Door' },
  bed: { kind: K.BED, cost: 4, work: 80, name: 'Bedroll' },
  fire: { kind: K.FIRE, cost: 2, work: 60, name: 'Campfire' },
  // v0.11: World Art's 2x1 stone hearth (art/food.md) with Colony Systems' stove numbers (sim/food.md): 20 wood + 20 stone, 900 work
  hearth: { kind: K.HEARTH, cost: 20, stone: 20, work: 900, w: 2, name: 'Stone hearth' },
  // v0.11: World Art's 2x1 butcher spot (block + hide rack). The parent's call, not in Colony Systems' specs: 15 wood, 200 work
  butcher: { kind: K.BUTCHER, cost: 15, work: 200, w: 2, name: 'Butcher spot' },
  table: { kind: K.TABLE, cost: 8, work: 140, w: 2, name: 'Table & stools' },
  chest: { kind: K.CHEST, cost: 6, work: 120, name: 'Storage chest' },
  torch: { kind: K.TORCH, cost: 3, work: 60, name: 'Lantern post' },
};

export class World {
  constructor(seed = 1, W = 96, H = 96) {
    this.seed = seed; this.W = W; this.H = H;
    const n = W * H;
    this.terrain = new Uint8Array(n);
    this.elev = new Float32Array(n); this.sd = new Float32Array(n);
    this.shade = new Float32Array(n);  // render-only: canopy density (forest floor under trees)
    this.wear = new Uint16Array(n); this.path = new Uint8Array(n); // footfall -> worn paths (0/1/2)
    this.stumps = new Set();
    this.thingAt = new Int32Array(n).fill(-1);
    this.itemAt = new Int32Array(n).fill(-1);
    this.zone = new Uint8Array(n); // 0 none, 1 stockpile, 2 grow, 3 graveyard
    this.roof = new Uint8Array(n);
    this.desig = new Uint8Array(n); // 0 none, 1 chop, 2 mine, 3 forage, 4 fish
    this.decor = new Uint8Array(n); // baked flowers/tall grass ids
    this.things = []; this.items = [];
    this.dirtyChunks = new Set(); this.dirtyTiles = new Set();
    this.rng = mulberry32(seed * 9973 + 7);
    this.generate(); this.generated = true;
  }
  idx(x, y) { return y * this.W + x; }
  inb(x, y) { return x >= 0 && y >= 0 && x < this.W && y < this.H; }

  generate() {
    const { W, H, seed } = this; const r = this.rng;
    // Meandering stream from north to south.
    const streamX = new Float32Array(H);
    const sx0 = W * (0.22 + r() * 0.12);
    for (let y = 0; y < H; y++) streamX[y] = sx0 + Math.sin(y / 11 + seed) * 4 + (fbm(y / 18, 3.3, seed + 50, 3) - 0.5) * 16;
    // Colony start in a clearing east of the stream.
    const sy0 = Math.round(H * 0.52); this.start = { x: Math.round(Math.min(W - 20, streamX[sy0] + 14)), y: sy0 };
    const hillC = { x: W * (0.78 + r() * 0.1), y: H * (0.18 + r() * 0.1) };
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = this.idx(x, y);
      let e = fbm(x / 26, y / 26, seed + 1, 5) * 0.55;
      const dh = Math.hypot((x - hillC.x) / 18, (y - hillC.y) / 14) * (1 + (fbm(x / 9, y / 9, seed + 12, 3) - 0.5) * 0.9); // lobed, irregular massif
      e += Math.max(0, 1 - dh) * 0.62 + (fbm(x / 7, y / 7, seed + 9, 3) - 0.5) * 0.12;
      const sd = Math.abs(x - streamX[y]); this.sd[i] = sd;
      e -= Math.max(0, 1 - sd / 6) * 0.18;
      this.elev[i] = e;
      const moist = fbm(x / 20, y / 20, seed + 2, 4);
      let t;
      if (sd < 1.3) t = T.DEEP; else if (sd < 2.6) t = T.SHALLOW; else if (sd < 3.6 + moist * 1.2) t = T.SAND;
      else if (e > 0.74) t = T.ROCK; else if (e > 0.66) t = T.GRAVEL;
      else if (moist > 0.58) t = T.LUSH; else if (fbm(x / 7, y / 7, seed + 3, 3) > 0.71) t = T.DIRT;
      else if (moist < 0.38 && sd < 6) t = T.MUD; else t = T.GRASS;
      this.terrain[i] = t;
    }
    // Pond widening.
    // Vegetation
    const sx = this.start.x, sy = this.start.y;
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      const i = this.idx(x, y); const t = this.terrain[i];
      if (t !== T.GRASS && t !== T.LUSH && t !== T.DIRT && t !== T.GRAVEL) continue;
      const dStart = Math.hypot(x - sx, y - sy);
      const forest = fbm(x / 16, y / 16, seed + 4, 4) + (t === T.LUSH ? 0.08 : 0) - Math.max(0, 1 - dStart / 13) * 0.6;
      const h = hash2(x, y, seed + 77);
      if (t !== T.GRAVEL && forest > 0.5 && h < (forest - 0.45) * 1.6) {
        const variant = fbm(x / 30, y / 30, seed + 5, 2) > 0.52 ? 1 : (h * 10 % 1 < 0.25 ? 2 : 0); // 0 oak,1 pine,2 birch
        this.addThing({ kind: K.TREE, x, y, variant, growth: 0.6 + hash2(x, y, seed + 8) * 0.4, hp: 1 });
      } else if (t !== T.GRAVEL && forest > 0.38 && h > 0.965) {
        this.addThing({ kind: K.BUSH, x, y, berries: 0.5 + h * 0.5, growth: 1 });
      } else if (t === T.GRAVEL && h > 0.93) {
        this.addThing({ kind: K.BOULDER, x, y, variant: (h * 100) | 0 });
      } else {
        const d = hash2(x, y, seed + 31);
        if (d > 0.86) this.decor[i] = 1 + ((d * 1000) | 0) % 4; // flowers/tall grass
      }
    }
    // Clear the colony site and lay down starting objects.
    for (let y = sy - 5; y <= sy + 5; y++) for (let x = sx - 6; x <= sx + 6; x++) {
      const i = this.idx(x, y); if (this.thingAt[i] >= 0) this.removeThing(this.things[this.thingAt[i]]);
      if (this.terrain[i] === T.ROCK || this.terrain[i] <= T.SHALLOW) this.terrain[i] = T.GRASS;
    }
    this.addThing({ kind: K.FIRE, x: sx, y: sy, fuel: 1 });
    this.ensureStartingBeds(3);
    // Starting stockpile.
    for (let y = sy - 3; y <= sy - 1; y++) for (let x = sx - 6; x <= sx - 3; x++) this.zone[this.idx(x, y)] = 1;
    this.addItem(ITEM.MEAL, sx - 6, sy - 3, 18);
    this.addItem(ITEM.WOOD, sx - 5, sy - 3, 25);
    this.addItem(ITEM.WOOD, sx - 4, sy - 3, 25);
    this.addItem(ITEM.BERRY, sx - 3, sy - 3, 10);
    // v0.19 #6: wild herb patches (hash2-seeded at end of generate so all prior thing IDs & rng stay identical)
    for (let y = 3; y < H - 3; y++) for (let x = 3; x < W - 3; x++) {
      const i = this.idx(x, y), t = this.terrain[i];
      if ((t !== T.GRASS && t !== T.LUSH) || this.thingAt[i] >= 0 || this.zone[i] !== 0) continue;
      if (Math.hypot(x - sx, y - sy) > 6.5 && hash2(x, y, seed + 79) > 0.968) {
        this.addThing({ kind: K.HERB, x, y, growth: 0.72 + hash2(y, x, seed + 83) * 0.28 });
      }
    }
    this.computeShade(0, 0, this.W - 1, this.H - 1);
    this.markAllDirty();
  }


  // v0.16-a: a bedroll per starting colonist, in a row just south of the fire.
  ensureStartingBeds(n = 3) {
    const have = this.things.filter(t => t.alive && t.kind === K.BED).length;
    if (have >= n) return;
    const sx = this.start.x, sy = this.start.y;
    // South-east of the fire: clear of the starting shelter (north, y <= sy-1),
    // the grow zone (west), the stockpile, and the granite drop at (sx, sy+2).
    const spots = [];
    for (let i = 0; i < n; i++) spots.push([sx + 2, sy + 1 + i]);
    for (let y = sy + 1; y <= sy + 4; y++) for (let x = sx + 2; x <= sx + 4; x++) spots.push([x, y]);
    for (const x of [sx, sx + 1, sx + 3]) spots.push([x, sy + 3]);
    let need = n - have;
    const seen = new Set();
    for (const [x, y] of spots) {
      if (need <= 0) break;
      const k = x + ',' + y;
      if (seen.has(k) || !this.inb(x, y)) continue;
      seen.add(k);
      if (this.addThing({ kind: K.BED, x, y })) need--;
    }
  }

  computeShade(x0, y0, x1, y1) {
    for (let y = Math.max(0, y0); y <= Math.min(this.H - 1, y1); y++) for (let x = Math.max(0, x0); x <= Math.min(this.W - 1, x1); x++) {
      let s = 0; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const nx = x + dx, ny = y + dy; if (!this.inb(nx, ny)) continue; const id = this.thingAt[ny * this.W + nx]; if (id >= 0 && this.things[id].kind === K.TREE && this.things[id].alive) s += (Math.abs(dx) + Math.abs(dy) <= 1 ? 1 : 0.5); }
      this.shade[y * this.W + x] = Math.min(1, s / 5);
    }
  }
  // Called by the sim for every step a colonist takes: frequently-walked tiles wear into dirt paths.
  step(x, y) {
    const i = y * this.W + x; const v = ++this.wear[i]; if (v === 3 || v === 9) { this.path[i] = v === 3 ? 1 : 2; this.markDirty(x, y); }
    if (v > 60000) this.wear[i] = 60000;
  }

  // v0.11: things can cover w x h tiles (t.w, t.h; default 1x1). Every covered tile's thingAt points at the same thing;
  // (t.x, t.y) is the top-left anchor tile, which is where it is drawn and what jobs walk up to.
  tilesOf(t) { const out = []; for (let dy = 0; dy < (t.h || 1); dy++) for (let dx = 0; dx < (t.w || 1); dx++) out.push(this.idx(t.x + dx, t.y + dy)); return out; }
  fits(x, y, w = 1, h = 1) { for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) { if (!this.inb(x + dx, y + dy) || this.thingAt[this.idx(x + dx, y + dy)] >= 0) return false; } return true; }
  addThing(t) {
    const i = this.idx(t.x, t.y);
    if (!this.fits(t.x, t.y, t.w || 1, t.h || 1)) return null;
    for (const j of this.tilesOf(t)) if (this.stumps.has(j) && t.kind !== K.CROP) { this.stumps.delete(j); this.markDirty(j % this.W, (j / this.W) | 0); }
    t.id = this.things.length; t.alive = true; this.things.push(t);
    if (t.w > 1 || t.h > 1) for (const j of this.tilesOf(t)) this.thingAt[j] = t.id; else this.thingAt[i] = t.id;
    return t;
  }
  removeThing(t) {
    if (!t || !t.alive) return; t.alive = false;
    const i = this.idx(t.x, t.y); if (t.w > 1 || t.h > 1) { for (const j of this.tilesOf(t)) if (this.thingAt[j] === t.id) this.thingAt[j] = -1; } else if (this.thingAt[i] === t.id) this.thingAt[i] = -1;
    this.desig[i] = 0;
    if (t.kind === K.TREE && this.generated) { this.stumps.add(i); this.computeShade(t.x - 2, t.y - 2, t.x + 2, t.y + 2); for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (this.inb(t.x + dx, t.y + dy)) this.markDirty(t.x + dx, t.y + dy); }
  }
  thing(x, y) { const id = this.thingAt[this.idx(x, y)]; return id >= 0 ? this.things[id] : null; }
  item(x, y) { const id = this.itemAt[this.idx(x, y)]; return id >= 0 ? this.items[id] : null; }
  addItem(type, x, y, count, fresh = 1) {
    const sp = ITEM_INFO[type] && ITEM_INFO[type].spoil, one = type === ITEM.CARCASS; // freshness: count-weighted on merge (food.md §4)
    // Drop on the tile or spill onto a nearby free tile.
    for (let r = 0; r < 6; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      const nx = x + dx, ny = y + dy; if (!this.inb(nx, ny) || !this.walkable(nx, ny)) continue;
      const ex = this.item(nx, ny);
      if (ex && !one && ex.type === type && ex.count < 75) { const add = Math.min(75 - ex.count, count); if (sp) ex.fresh = ((ex.fresh ?? 1) * ex.count + fresh * add) / (ex.count + add); ex.count += add; count -= add; if (count <= 0) return ex; continue; }
      if (ex) continue;
      const th = this.thing(nx, ny); if (th && (th.kind === K.BP || th.kind === K.BED || th.kind === K.FIRE || th.kind === K.BUTCHER || th.kind === K.TABLE || th.kind === K.TORCH)) continue;
      const it = { id: this.items.length, type, x: nx, y: ny, count, alive: true }; if (sp) it.fresh = fresh;
      this.items.push(it); this.itemAt[this.idx(nx, ny)] = it.id; return it;
    }
    return null;
  }
  takeItem(it, n) {
    const k = Math.min(n, it.count); it.count -= k;
    if (it.count <= 0) { it.alive = false; this.itemAt[this.idx(it.x, it.y)] = -1; }
    return k;
  }
  walkCost(x, y) {
    if (!this.inb(x, y)) return 0;
    const i = this.idx(x, y); let c = TERRAIN_INFO[this.terrain[i]].walk; if (!c) return 0;
    const id = this.thingAt[i];
    if (id >= 0) { const k = this.things[id].kind; if (k === K.WALL || k === K.BOULDER || k === K.HEARTH || k === K.GRAVE) return 0; if (k === K.TREE) c += 1.2; else if (k === K.BUSH) c += 0.6; else if (k === K.DOOR) c += 0.4; else if (k === K.BUTCHER) c += 1; else if (k === K.TABLE) c += 0.6; else if (k === K.CHEST) c += 0.4; else if (k === K.TORCH) c += 0.3; }
    return c;
  }
  walkable(x, y) { return this.walkCost(x, y) > 0; }

  markDirty(x, y) { this.dirtyTiles.add(y * this.W + x); }
  markAllDirty() { this.dirtyChunks.add('*'); }

  // Rooms: tiles not reachable from map edge without crossing walls/doors are roofed.
  recomputeRoofs() {
    this.dirtyStamp = (this.dirtyStamp || 0) + 1;
    const { W, H } = this; const seen = new Uint8Array(W * H); const q = [];
    const blocks = (i) => { const id = this.thingAt[i]; if (id < 0) return this.terrain[i] === T.ROCK; const k = this.things[id].kind; return k === K.WALL || k === K.DOOR; };
    for (let x = 0; x < W; x++) { q.push(x, (H - 1) * W + x); }
    for (let y = 0; y < H; y++) { q.push(y * W, y * W + W - 1); }
    for (const i of q) seen[i] = 1;
    while (q.length) { const i = q.pop(); if (blocks(i)) continue; const x = i % W, y = (i / W) | 0;
      if (x > 0 && !seen[i - 1]) { seen[i - 1] = 1; q.push(i - 1); } if (x < W - 1 && !seen[i + 1]) { seen[i + 1] = 1; q.push(i + 1); }
      if (y > 0 && !seen[i - W]) { seen[i - W] = 1; q.push(i - W); } if (y < H - 1 && !seen[i + W]) { seen[i + W] = 1; q.push(i + W); } }
    let changed = false;
    for (let i = 0; i < W * H; i++) { const r = !seen[i] && !blocks(i) && this.terrain[i] !== T.ROCK ? 1 : 0; if (r !== this.roof[i]) { this.roof[i] = r; changed = true; this.markDirty(i % W, (i / W) | 0); } }
    return changed;
  }
  countNear(x, y, rad, pred) { let n = 0; for (let dy = -rad; dy <= rad; dy++) for (let dx = -rad; dx <= rad; dx++) { const nx = x + dx, ny = y + dy; if (this.inb(nx, ny) && pred(nx, ny)) n++; } return n; }
}
