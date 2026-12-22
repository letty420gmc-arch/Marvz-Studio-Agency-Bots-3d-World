/** Finding a way around the campus: a walkability grid, A* over it, and straightened paths. */
export type P2 = { x: number; z: number };

const CELL = 0.5;
export const REACH = 0.42; // a robot's elbow room

export class Nav {
  private cols: number;
  private rows: number;
  private open: Uint8Array;

  constructor(private x0: number, private z0: number, x1: number, z1: number, ground: (x: number, z: number) => boolean) {
    this.cols = Math.ceil((x1 - x0) / CELL);
    this.rows = Math.ceil((z1 - z0) / CELL);
    this.open = new Uint8Array(this.cols * this.rows);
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
    const cos = Math.cos(yaw), sin = Math.sin(yaw), reach = Math.hypot(hw, hd) + REACH + CELL;
    const [c0, r0] = this.cell({ x: x - reach, z: z - reach }), [c1, r1] = this.cell({ x: x + reach, z: z + reach });
    for (let r = Math.max(0, r0); r <= Math.min(this.rows - 1, r1); r++) for (let c = Math.max(0, c0); c <= Math.min(this.cols - 1, c1); c++) {
      const p = this.at(c, r), dx = p.x - x, dz = p.z - z;
      const lx = dx * cos - dz * sin, lz = dx * sin + dz * cos;
      if (round ? Math.hypot(dx, dz) < hw + REACH : Math.abs(lx) < hw + REACH && Math.abs(lz) < hd + REACH) this.open[r * this.cols + c] = 0;
    }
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
    const cost = new Map<number, number>([[start, 0]]), from = new Map<number, number>();
    const h = (i: number) => Math.hypot((i % cols) - g[0], Math.floor(i / cols) - g[1]);
    const heap: [number, number][] = [[h(start), start]];
    const push = (v: [number, number]) => {
      let i = heap.push(v) - 1;
      while (i && heap[(i - 1) >> 1][0] > heap[i][0]) { const j = (i - 1) >> 1; [heap[i], heap[j]] = [heap[j], heap[i]]; i = j; }
    };
    const pop = () => {
      const top = heap[0], last = heap.pop()!;
      if (heap.length) {
        heap[0] = last;
        for (let i = 0; ;) {
          let m = i; const l = 2 * i + 1;
          if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
          if (l + 1 < heap.length && heap[l + 1][0] < heap[m][0]) m = l + 1;
          if (m === i) break;
          [heap[i], heap[m]] = [heap[m], heap[i]]; i = m;
        }
      }
      return top;
    };
    const done = new Uint8Array(cols * rows);
    while (heap.length) {
      const i = pop()[1];
      if (i === goal) break;
      if (done[i]) continue;
      done[i] = 1;
      const c = i % cols, r = Math.floor(i / cols);
      for (let dc = -1; dc <= 1; dc++) for (let dr = -1; dr <= 1; dr++) {
        if (!dc && !dr) continue;
        const nc = c + dc, nr = r + dr, j = nr * cols + nc;
        if (nc < 0 || nr < 0 || nc >= cols || nr >= rows || !open[j]) continue;
        if (dc && dr && (!open[r * cols + nc] || !open[nr * cols + c])) continue; // no cutting corners
        const w = cost.get(i)! + (dc && dr ? Math.SQRT2 : 1);
        if (w < (cost.get(j) ?? Infinity)) { cost.set(j, w); from.set(j, i); push([w + h(j), j]); }
      }
    }
    if (start !== goal && !from.has(goal)) return null;
    const cells: P2[] = [];
    for (let i: number | undefined = goal; i !== undefined; i = from.get(i)) cells.unshift(this.at(i % cols, Math.floor(i / cols)));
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
