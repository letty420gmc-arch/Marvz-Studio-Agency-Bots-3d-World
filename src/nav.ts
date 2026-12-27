/** Finding a way around the campus: a walkability grid, A* over it, and straightened paths. */
export type P2 = { x: number; z: number };

const CELL = 0.5;
export const REACH = 0.42; // a robot's elbow room

export class Nav {
  private cols: number;
  private rows: number;
  private open: Uint8Array;
  /** Ground connected to the hub, worked out when first asked for after a change. */
  private linked: Uint8Array | null = null;
  // Search state, reused by every search: a cell counts only if its stamp is the current one.
  private cost: Float32Array;
  private from: Int32Array;
  private stamp: Uint32Array;
  private done: Uint32Array;
  private run = 0;
  /** The same obstacles in their exact shape, and some that only matter off the paths (hedges, cars). */
  private solids: { x: number; z: number; hw: number; hd: number; cos: number; sin: number; round: boolean }[] = [];

  constructor(private x0: number, private z0: number, x1: number, z1: number, ground: (x: number, z: number) => boolean) {
    this.cols = Math.ceil((x1 - x0) / CELL);
    this.rows = Math.ceil((z1 - z0) / CELL);
    const n = this.cols * this.rows;
    this.open = new Uint8Array(n); this.cost = new Float32Array(n); this.from = new Int32Array(n); this.stamp = new Uint32Array(n); this.done = new Uint32Array(n);
    for (let r = 0; r < this.rows; r++) for (let c = 0; c < this.cols; c++) {
      const p = this.at(c, r);
      this.open[r * this.cols + c] = ground(p.x, p.z) ? 1 : 0;
    }
  }

  private at(c: number, r: number): P2 { return { x: this.x0 + (c + 0.5) * CELL, z: this.z0 + (r + 0.5) * CELL }; }
  private cell(p: P2): [number, number] { return [Math.floor((p.x - this.x0) / CELL), Math.floor((p.z - this.z0) / CELL)]; }

  free(x: number, z: number) {
    const [c, r] = this.cell({ x, z });
    return c >= 0 && r >= 0 && c < this.cols && r < this.rows && this.open[r * this.cols + c] === 1;
  }

  /** Marks a box (turned by `yaw`) or a circle as something to walk around. */
  block(x: number, z: number, hw: number, hd = hw, yaw = 0, round = false) {
    this.linked = null; this.solid(x, z, hw, hd, yaw, round);
    const cos = Math.cos(yaw), sin = Math.sin(yaw), reach = Math.hypot(hw, hd) + REACH + CELL;
    const [c0, r0] = this.cell({ x: x - reach, z: z - reach }), [c1, r1] = this.cell({ x: x + reach, z: z + reach });
    for (let r = Math.max(0, r0); r <= Math.min(this.rows - 1, r1); r++) for (let c = Math.max(0, c0); c <= Math.min(this.cols - 1, c1); c++) {
      const p = this.at(c, r), dx = p.x - x, dz = p.z - z;
      const lx = dx * cos - dz * sin, lz = dx * sin + dz * cos;
      if (round ? Math.hypot(dx, dz) < hw + REACH : Math.abs(lx) < hw + REACH && Math.abs(lz) < hd + REACH) this.open[r * this.cols + c] = 0;
    }
  }

  /** Something only a visitor who leaves the paths can bump into. */
  solid(x: number, z: number, hw: number, hd = hw, yaw = 0, round = false) { this.solids.push({ x, z, hw, hd, cos: Math.cos(yaw), sin: Math.sin(yaw), round }); }

  /** Moves a visitor of radius `r` out of whatever they walked into, so they slide along it. False when wedged between things. */
  pushOut(p: P2, r: number) {
    for (let i = 0; i < 4; i++) { const { x, z } = p; this.pushOnce(p, r); if (Math.hypot(p.x - x, p.z - z) < 0.005) return true; }
    return false;
  }
  private pushOnce(p: P2, r: number) {
    for (const s of this.solids) {
      const dx = p.x - s.x, dz = p.z - s.z;
      if (s.round) {
        const d = Math.hypot(dx, dz), min = s.hw + r;
        if (d < min) { const k = d > 1e-4 ? min / d : 0; p.x = s.x + (k ? dx * k : min); p.z = s.z + dz * k; }
        continue;
      }
      let lx = dx * s.cos - dz * s.sin, lz = dx * s.sin + dz * s.cos;
      const nx = Math.max(-s.hw, Math.min(s.hw, lx)), nz = Math.max(-s.hd, Math.min(s.hd, lz)), d = Math.hypot(lx - nx, lz - nz);
      if (d >= r) continue;
      if (d > 1e-4) { lx = nx + ((lx - nx) * r) / d; lz = nz + ((lz - nz) * r) / d; } // touching a side or a corner
      else if (s.hw - Math.abs(lx) < s.hd - Math.abs(lz)) lx = (lx < 0 ? -1 : 1) * (s.hw + r); // inside: out by the nearest side
      else lz = (lz < 0 ? -1 : 1) * (s.hd + r);
      p.x = s.x + lx * s.cos + lz * s.sin; p.z = s.z - lx * s.sin + lz * s.cos;
    }
  }

  /** Can you walk from the middle of the plaza to this point (or right next to it)? */
  reachable(x: number, z: number) {
    if (!this.linked) {
      this.linked = new Uint8Array(this.open.length);
      const s = this.snap({ x: 0, z: 5 }), todo = s ? [s[1] * this.cols + s[0]] : [];
      if (s) this.linked[todo[0]] = 1;
      while (todo.length) {
        const i = todo.pop()!, c = i % this.cols;
        for (const j of [c ? i - 1 : -1, c < this.cols - 1 ? i + 1 : -1, i - this.cols, i + this.cols]) if (j >= 0 && j < this.open.length && this.open[j] && !this.linked[j]) { this.linked[j] = 1; todo.push(j); }
      }
    }
    const s = this.snap({ x, z });
    return !!s && this.linked[s[1] * this.cols + s[0]] === 1;
  }

  /** The nearest walkable cell, searching outwards. */
  private snap(p: P2): [number, number] | null {
    const [c, r] = this.cell(p);
    for (let d = 0; d < 10; d++) {
      let best: [number, number] | null = null, bd = Infinity;
      for (let i = -d; i <= d; i++) for (let j = -d; j <= d; j++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== d) continue;
        const q = this.at(c + i, r + j);
        const far = Math.hypot(q.x - p.x, q.z - p.z);
        if (far < bd && this.free(q.x, q.z)) { bd = far; best = [c + i, r + j]; }
      }
      if (best) return best;
    }
    return null;
  }

  /** The nearest walkable point. */
  nearest(p: P2): P2 | null { const c = this.snap(p); return c && this.at(c[0], c[1]); }

  clear(a: P2, b: P2) {
    const d = Math.hypot(b.x - a.x, b.z - a.z), n = Math.ceil(d / (CELL * 0.4));
    for (let i = 1; i < n; i++) if (!this.free(a.x + ((b.x - a.x) * i) / n, a.z + ((b.z - a.z) * i) / n)) return false;
    return true;
  }

  /** Way-points from a to b (b included), or null when there is no way there. */
  path(a: P2, b: P2): P2[] | null {
    const s = this.snap(a), g = this.snap(b);
    if (!s || !g) return null;
    const { cols, rows, open } = this, start = s[1] * cols + s[0], goal = g[1] * cols + g[0];
    const { cost, from, stamp, done } = this, run = ++this.run;
    const h = (i: number) => Math.hypot((i % cols) - g[0], Math.floor(i / cols) - g[1]);
    const heap: number[] = [start], rank: number[] = [h(start)]; // a binary heap: cells, and how promising each is
    const push = (i: number, v: number) => {
      let k = heap.length; heap.push(i); rank.push(v);
      while (k) { const j = (k - 1) >> 1; if (rank[j] <= v) break; heap[k] = heap[j]; rank[k] = rank[j]; k = j; }
      heap[k] = i; rank[k] = v;
    };
    const pop = () => {
      const top = heap[0], i = heap.pop()!, v = rank.pop()!, n = heap.length;
      if (n) {
        let k = 0;
        for (;;) {
          let m = 2 * k + 1; if (m >= n) break;
          if (m + 1 < n && rank[m + 1] < rank[m]) m++;
          if (rank[m] >= v) break;
          heap[k] = heap[m]; rank[k] = rank[m]; k = m;
        }
        heap[k] = i; rank[k] = v;
      }
      return top;
    };
    cost[start] = 0; from[start] = -1; stamp[start] = run;
    while (heap.length) {
      const i = pop();
      if (i === goal) break;
      if (done[i] === run) continue;
      done[i] = run;
      const c = i % cols, r = Math.floor(i / cols);
      for (let dc = -1; dc <= 1; dc++) for (let dr = -1; dr <= 1; dr++) {
        if (!dc && !dr) continue;
        const nc = c + dc, nr = r + dr, j = nr * cols + nc;
        if (nc < 0 || nr < 0 || nc >= cols || nr >= rows || !open[j]) continue;
        if (dc && dr && (!open[r * cols + nc] || !open[nr * cols + c])) continue; // no cutting corners
        const w = cost[i] + (dc && dr ? Math.SQRT2 : 1);
        if (stamp[j] !== run || w < cost[j]) { stamp[j] = run; cost[j] = w; from[j] = i; push(j, w + h(j)); }
      }
    }
    if (stamp[goal] !== run) return null;
    const cells: P2[] = [];
    for (let i = goal; i >= 0; i = from[i]) cells.push(this.at(i % cols, Math.floor(i / cols)));
    cells.reverse();
    // Walk straight wherever nothing is in the way.
    const out: P2[] = [];
    let k = 0;
    while (k < cells.length - 1) {
      let j = cells.length - 1;
      while (j > k + 1 && !this.clear(cells[k], cells[j])) j--;
      out.push(cells[j]); k = j;
    }
    // From where you really stand, the first straight line may clip a corner: go by your own cell first.
    if (out.length && !this.clear(a, out[0])) out.unshift(cells[0]);
    if (this.free(b.x, b.z)) { out.pop(); out.push(b); }
    return out.length ? out : [b];
  }
}
