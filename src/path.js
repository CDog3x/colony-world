// Grid A* (8-dir, no corner cutting) with typed arrays and a reusable heap.
// Budgeted: callers go through PathService which caps searches per sim tick.
export class Pathfinder {
  constructor(world) {
    this.w = world; const n = world.W * world.H;
    this.g = new Float32Array(n); this.came = new Int32Array(n); this.stamp = new Uint32Array(n); this.closed = new Uint32Array(n);
    this.cur = 1; this.heap = new Int32Array(n * 2); this.f = new Float32Array(n);
    this.expanded = 0;
  }
  // goalFn(x,y) -> bool; tx,ty for heuristic. Returns array of [x,y] (excluding start) or null.
  find(sx, sy, tx, ty, goalFn, maxNodes = 6000) {
    const w = this.w, W = w.W; const cur = ++this.cur; const g = this.g, came = this.came, stamp = this.stamp, closed = this.closed, f = this.f;
    let hs = 0; const heap = this.heap;
    const push = (i) => { let k = hs++; heap[k] = i; while (k > 0) { const p = (k - 1) >> 1; if (f[heap[p]] <= f[heap[k]]) break; const t = heap[p]; heap[p] = heap[k]; heap[k] = t; k = p; } };
    const pop = () => { const top = heap[0]; heap[0] = heap[--hs]; let k = 0; for (;;) { const l = 2 * k + 1, r = l + 1; let m = k; if (l < hs && f[heap[l]] < f[heap[m]]) m = l; if (r < hs && f[heap[r]] < f[heap[m]]) m = r; if (m === k) break; const t = heap[m]; heap[m] = heap[k]; heap[k] = t; k = m; } return top; };
    const h = (x, y) => { const dx = Math.abs(x - tx), dy = Math.abs(y - ty); return (dx + dy) + (1.414 - 2) * Math.min(dx, dy); };
    const s = sy * W + sx; stamp[s] = cur; g[s] = 0; came[s] = -1; f[s] = h(sx, sy); push(s);
    let n = 0;
    while (hs > 0) {
      const i = pop(); if (closed[i] === cur) continue; closed[i] = cur;
      const x = i % W, y = (i / W) | 0;
      if (goalFn(x, y)) { const out = []; let k = i; while (k !== s) { out.push([k % W, (k / W) | 0]); k = came[k]; } this.expanded += n; return out.reverse(); }
      if (++n > maxNodes) break;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue; const nx = x + dx, ny = y + dy;
        const c = w.walkCost(nx, ny); if (!c) continue;
        if (dx && dy && (!w.walkCost(x + dx, y) || !w.walkCost(x, y + dy))) continue;
        const ni = ny * W + nx; if (closed[ni] === cur) continue;
        const ng = g[i] + c * (dx && dy ? 1.414 : 1);
        if (stamp[ni] !== cur || ng < g[ni]) { stamp[ni] = cur; g[ni] = ng; came[ni] = i; f[ni] = ng + h(nx, ny); push(ni); }
      }
    }
    this.expanded += n; return null;
  }
}
