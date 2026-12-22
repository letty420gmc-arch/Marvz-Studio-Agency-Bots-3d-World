/** Catedral Basílica Menor de San Lorenzo. Everything is baked into four meshes: front brick, nave brick, roof tiles, plain (steps, doors, glass, clock). */
import * as THREE from "three";
import { CATHEDRAL as K, rand, type Ctx, type Quality } from "./layout";

type XY = [number, number];
const BRICK = 0xb68c73, TRIM = 0xc9a58b, DOME = 0xa36c5b, PANEL = 0xa07661, DARK = 0x17110f, SLATE = 0x3d3f45, WOOD = 0x43241b, WHITE = 0xf3efe4, INK = 0x1c1a1a, IRON = 0x2f2b2a;
const BASE = 0.8, EDGE = 32; // terrace height; range of the baked distance to a wall's top and bottom
const TILE = 8;              // metres covered by one repeat of the textures

/** Collects triangles in world space; works out brick UVs, grime and edge distances as it goes. */
class Bucket {
  pos: number[] = []; nor: number[] = []; uv: number[] = []; col: number[] = []; edge: number[] = [];
  private rnd = rand(7);
  add(g: THREE.BufferGeometry, m: THREE.Matrix4, hex: number, o: { edge?: XY; inner?: boolean } = {}) {
    if (g.index) g = g.toNonIndexed();
    const p = g.attributes.position, n = g.attributes.normal, nm = new THREE.Matrix3().getNormalMatrix(m), base = new THREE.Color(hex).multiplyScalar(0.95 + this.rnd() * 0.1);
    const v = [0, 1, 2].map(() => new THREE.Vector3()), w = new THREE.Vector3(), f = new THREE.Vector3(), e = new THREE.Vector3(), t = new THREE.Vector3(), b = new THREE.Vector3();
    for (let i = 0; i < p.count; i += 3) {
      const local = n.getZ(i);
      v.forEach((q, k) => q.fromBufferAttribute(p, i + k).applyMatrix4(m));
      f.subVectors(v[1], v[0]).cross(e.subVectors(v[2], v[0])); if (f.lengthSq() < 1e-12) continue; f.normalize();
      t.set(f.z, 0, -f.x); if (t.lengthSq() < 1e-4) t.set(1, 0, 0); else t.normalize();
      b.crossVectors(f, t); if (Math.abs(f.y) > 0.99) b.set(0, 0, 1);
      // soot and moss settle on ledges, undersides are dim, the inside of a hollow wall is dark
      const s = (f.y > 0.75 ? 0.66 : f.y < -0.5 ? 0.72 : 1) * (o.inner ? (local < -0.9 ? 0.3 : Math.abs(local) < 0.1 ? 0.72 : 1) : 1);
      for (let k = 0; k < 3; k++) {
        const q = v[k]; w.fromBufferAttribute(n, i + k).applyMatrix3(nm).normalize();
        this.pos.push(q.x, q.y, q.z); this.nor.push(w.x * 127, w.y * 127, w.z * 127, 0);
        this.uv.push(q.dot(t) / TILE, q.dot(b) / TILE);
        this.col.push(base.r * s * 255, base.g * s * 255, base.b * s * 255, 255);
        const [lo, hi] = o.edge ?? [q.y - 20, q.y + 20];
        this.edge.push(Math.max(-1, Math.min(1, (q.y - lo) / EDGE)) * 32767, Math.max(-1, Math.min(1, (hi - q.y) / EDGE)) * 32767);
      }
    }
  }
  mesh(mat: THREE.Material, cast: boolean) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(new Int8Array(this.nor), 4, true));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute("color", new THREE.BufferAttribute(new Uint8Array(this.col), 4, true));
    g.setAttribute("aEdge", new THREE.BufferAttribute(new Int16Array(this.edge), 2, true));
    const mesh = new THREE.Mesh(g, mat); mesh.castShadow = cast; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false;
    return mesh;
  }
}

const at = (x: number, y: number, z: number, ry = 0, rz = 0) => new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0, ry, rz, "YXZ")).setPosition(x, y, z);
const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
/** Rectangle (or chamfered rectangle) grown by o; edge 0 faces +z, then +x, −z, −x. */
function plan(h: number, d: number, c: number, o = 0): XY[] {
  h += o; d += o; if (!c) return [[-h, d], [h, d], [h, -d], [-h, -d]];
  c += o * (2 - Math.SQRT2); return [[-h + c, d], [h - c, d], [h, d - c], [h, -d + c], [h - c, -d], [-h + c, -d], [-h, -d + c], [-h, d - c]];
}
function geo(pos: number[]) { const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); return g; }
/** Sweeps a moulding [out, y] round a plan with mitred corners. */
function ring(h: number, d: number, c: number, prof: XY[], open = false) {
  const out: number[] = [];
  for (let j = 0; j + 1 < prof.length; j++) {
    const lo = plan(h, d, c, prof[j][0]), hi = plan(h, d, c, prof[j + 1][0]), y0 = prof[j][1], y1 = prof[j + 1][1];
    lo.forEach((a, i) => {
      if (open && i === lo.length / 2) return; // the side buried in the wall
      const k = (i + 1) % lo.length, b = lo[k], B = hi[k], A = hi[i];
      out.push(a[0], y0, a[1], b[0], y0, b[1], B[0], y1, B[1], a[0], y0, a[1], B[0], y1, B[1], A[0], y1, A[1]);
    });
  }
  return geo(out);
}
const cap = (h: number, d: number, c: number, y: number) => { const p = plan(h, d, c), o: number[] = []; for (let i = 1; i + 1 < p.length; i++) o.push(p[0][0], y, p[0][1], p[i][0], y, p[i][1], p[i + 1][0], y, p[i + 1][1]); return geo(o); };
const poly = (pts: XY[]) => new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
const arch = <T extends THREE.Path>(s: T, x: number, y: number, w: number, spring: number) => { s.moveTo(x - w / 2, y); s.lineTo(x + w / 2, y); s.lineTo(x + w / 2, spring); s.absarc(x, spring, w / 2, 0, Math.PI, false); s.closePath(); return s; };
const circle = <T extends THREE.Path>(s: T, x: number, y: number, r: number) => { s.absarc(x, y, r, 0, Math.PI * 2, false); return s; };
/** Panel outline with cut corners, as on the tower bases. */
const cut = (w: number, h: number, c: number): XY[] => [[-w + c, -h], [w - c, -h], [w - c, -h + c * 0.45], [w, -h + c], [w, h - c], [w - c, h - c * 0.45], [w - c, h], [-w + c, h], [-w + c, h - c * 0.45], [-w, h - c], [-w, -h + c], [-w + c, -h + c * 0.45]];

function canvas(size: number, draw: (c: CanvasRenderingContext2D, s: number) => void) {
  const el = document.createElement("canvas"); el.width = el.height = size; draw(el.getContext("2d")!, size);
  const t = new THREE.CanvasTexture(el); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
function blotches(c: CanvasRenderingContext2D, s: number, r: () => number, n: number, colors: string[], a: number) {
  for (let i = 0; i < n; i++) {
    const x = r() * s, y = r() * s, rx = s * (0.03 + r() * 0.12), ry = rx * (0.8 + r() * 1.6), col = colors[(r() * colors.length) | 0];
    for (const dx of [-s, 0, s]) for (const dy of [-s, 0, s]) {
      if (x + dx < -rx || x + dx > s + rx || y + dy < -ry || y + dy > s + ry) continue;
      c.save(); c.translate(x + dx, y + dy); c.scale(rx, ry); const g = c.createRadialGradient(0, 0, 0, 0, 0, 1); g.addColorStop(0, `rgba(${col},${a})`); g.addColorStop(1, `rgba(${col},0)`); c.fillStyle = g; c.fillRect(-1, -1, 2, 2); c.restore();
    }
  }
}
const brickMap = (q: Quality) => canvas(q === "high" ? 1024 : 512, (c, s) => {
  const r = rand(24), rows = 56, h = s / rows, n = 24, w = s / n;
  c.fillStyle = "#c9b8ac"; c.fillRect(0, 0, s, s);
  for (let j = 0; j < rows; j++) for (let i = -1; i <= n; i++) {
    const k = 212 + r() * 34, warm = r() * 12; c.fillStyle = `rgb(${k + 8},${k - warm * 0.5},${k - warm})`;
    c.fillRect((i + (j % 2) / 2) * w + 0.8, j * h + 0.8, w - 1.6, h - 1.6);
  }
  blotches(c, s, r, 34, ["70,48,40", "255,235,215", "92,60,48", "60,56,50"], 0.22);
});
const roofMap = (q: Quality) => canvas(q === "high" ? 512 : 256, (c, s) => {
  const r = rand(9), cols = 32, rows = 20, w = s / cols, h = s / rows;
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
    const k = 0.72 + r() * 0.28, g = c.createLinearGradient(i * w, 0, (i + 1) * w, 0);
    g.addColorStop(0, "#3d3129"); g.addColorStop(0.3, `rgb(${235 * k},${215 * k},${190 * k})`); g.addColorStop(0.6, `rgb(${215 * k},${190 * k},${165 * k})`); g.addColorStop(1, "#3d3129");
    c.fillStyle = g; c.fillRect(i * w, j * h, w + 1, h + 1); c.fillStyle = "rgba(30,20,14,.45)"; c.fillRect(i * w, j * h, w, Math.max(1, h * 0.12));
  }
  blotches(c, s, r, 24, ["60,54,40", "250,225,190", "96,62,44"], 0.24);
});

export function buildCathedral(ctx: Ctx): THREE.Group {
  const Q = ctx.quality, hi = Q === "high", low = Q === "low", seg = hi ? 8 : low ? 3 : 5, round = hi ? 20 : low ? 8 : 12;
  const front = new Bucket(), nave = new Bucket(), roof = new Bucket(), plain = new Bucket();
  const ex = (s: THREE.Shape, d: number) => new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false, curveSegments: seg });
  const face = (s: THREE.Shape) => new THREE.ShapeGeometry(s, Math.max(seg, 5));
  const lathe = (p: XY[], n = round) => new THREE.LatheGeometry(p.map(([x, y]) => new THREE.Vector2(x, y)), n);
  const sh = () => new THREE.Shape();
  /** Classical cornice of height h that sticks out by o. */
  const cornice = (o: number, h: number, y: number): XY[] => low ? [[0, y], [o * 0.4, y + h * 0.3], [o, y + h * 0.65], [o, y + h * 0.88], [-0.3, y + h]]
    : [[0, y], [o * 0.16, y], [o * 0.16, y + h * 0.2], [o * 0.3, y + h * 0.26], [o * 0.3, y + h * 0.4], [o * 0.72, y + h * 0.52], [o * 0.72, y + h * 0.66], [o * 0.86, y + h * 0.7], [o, y + h * 0.8], [o, y + h * 0.9], [-0.3, y + h]];
  const dentils = (half: number, len: number, y: number, m: (x: number) => THREE.Matrix4) => { if (hi) for (let x = -len / 2 + 0.2; x < len / 2; x += 0.42) front.add(box(0.2, 0.2, 0.24), m(x).multiply(at(0, y, half)), TRIM); };
  /** Frame round an arched opening, with imposts and keystone. */
  const surround = (m: THREE.Matrix4, x: number, y: number, w: number, spring: number, t: number, d: number) => {
    const s = sh(), R = w / 2; s.moveTo(x + R, y); s.lineTo(x + R + t, y); s.lineTo(x + R + t, spring); s.absarc(x, spring, R + t, 0, Math.PI, false); s.lineTo(x - R - t, y); s.lineTo(x - R, y); s.lineTo(x - R, spring); s.absarc(x, spring, R, Math.PI, 0, true); s.closePath();
    front.add(ex(s, d), m, TRIM);
    if (low) return;
    for (const k of [-1, 1]) front.add(box(t * 1.5, t * 0.8, d * 1.7), m.clone().multiply(at(x + k * (R + t * 0.5), spring, d * 0.7)), TRIM);
    front.add(box(t * 1.1, t * 1.9, d * 2), m.clone().multiply(at(x, spring + R + t * 0.6, d * 0.8)), TRIM);
  };
  const frame = (m: THREE.Matrix4, x: number, y: number, w: number, h: number, c: number, t: number, d: number) => { const s = poly(cut(w, h, c)); s.holes.push(new THREE.Path(poly(cut(w - t, h - t, c)).getPoints())); const o = m.clone().multiply(at(x, y, 0)); front.add(ex(s, d * 1.5), o, TRIM); front.add(face(poly(cut(w - t, h - t, c))), o.multiply(at(0, 0, 0.012)), PANEL, { edge: [y0(m, y - h), y0(m, y + h)] }); };
  const y0 = (m: THREE.Matrix4, y: number) => m.elements[13] + y;
  const hoop = (m: THREE.Matrix4, x: number, y: number, r: number, t: number, d: number) => { const s = circle(sh(), x, y, r); s.holes.push(circle(new THREE.Path(), x, y, r - t)); front.add(new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false, curveSegments: Math.max(seg, 5) }), m, TRIM); };
  const cross = (x: number, y: number, z: number, h: number) => { plain.add(box(h * 0.09, h, h * 0.09), at(x, y + h / 2, z), IRON); plain.add(box(h * 0.58, h * 0.09, h * 0.09), at(x, y + h * 0.66, z), IRON); };

  // ---- towers -------------------------------------------------------------
  const tz = K.front - K.towerW / 2;
  const tower = (tx: number, clock: boolean) => {
    const here = at(tx, 0, tz), side = (k: number, h: number, x = 0, y = 0) => here.clone().multiply(at(0, 0, 0, (k * Math.PI) / 2)).multiply(at(x, y, h));
    const body = (h: number, c: number, prof: XY[], color = BRICK, edge?: XY) => front.add(ring(h, h, c, prof), here, color, { edge });
    // base: plinth, framed panels, windows
    const H = K.towerW / 2 - 0.2, top = 7.9;
    body(H, 0, [[0.2, 0], [0.2, BASE + 0.75], [0.12, BASE + 0.9], [0, BASE + 0.95]], TRIM);
    body(H, 0, [[0, BASE + 0.9], [0, top]], BRICK, [BASE, top]);
    body(H, 0, cornice(0.62, 1.1, top), TRIM); front.add(cap(H - 0.2, H - 0.2, 0, top + 1.05), here, BRICK);
    for (let k = 0; k < 4; k++) {
      const m = side(k, H);
      for (const x of [-H + 0.42, 0, H - 0.42]) front.add(box(x ? 0.84 : 0.5, top - BASE - 0.9, 0.24), side(k, H, x, (top + BASE + 0.9) / 2), BRICK, { edge: [BASE, top] });
      dentils(H + 0.12, 2 * H, top + 0.14, (x) => side(k, 0, x));
      if (k === 2) continue; // behind the tower nobody sees the panels
      for (const x of [-1.62, 1.62]) {
        frame(m, x, 3.2, 1.2, 0.98, 0.4, 0.14, 0.13); frame(m, x, 6.1, 1.2, 1.12, 0.32, 0.14, 0.13);
        if (!low) { frame(m, x, 3.2, 0.9, 0.68, 0.3, 0.09, 0.07); frame(m, x, 6.1, 0.56, 0.74, 0.1, 0.14, 0.12); }
        plain.add(box(0.5, 0.86, 0.06), side(k, H, x, 6.1), DARK);
      }
    }
    // the two belfry stages: hollow, paired arches on every side
    const belfry = (h: number, c: number, y0: number, y1: number, ped: number, w: number, gap: number, rise: number) => {
      const sill = y0 + ped, eave = y1 - 1, W = 2 * (h - c), spring = sill + rise;
      body(h, c, [[0.28, y0], [0.28, y0 + 0.3], [0.1, y0 + 0.42], [0.1, sill - 0.24], [0.24, sill - 0.16], [0.24, sill - 0.04], [0, sill]], TRIM, [y0, sill]);
      front.add(cap(h, h, c, sill), here, BRICK);
      body(h, c, cornice(0.52, 1, eave), TRIM); front.add(cap(h - 0.2, h - 0.2, c, y1 - 0.04), here, BRICK);
      front.add(box(2 * h - 1, 0.2, 2 * h - 1), at(tx, eave - 0.1, tz), 0x4a2f26);
      for (let k = 0; k < 4; k++) {
        const s = poly([[-W / 2, sill], [W / 2, sill], [W / 2, eave], [-W / 2, eave]]), m = side(k, h);
        for (const x of [-gap, gap]) s.holes.push(arch(new THREE.Path(), x, sill + 0.12, w, spring));
        front.add(ex(s, 0.7), side(k, h - 0.7), BRICK, { inner: true, edge: [sill, eave] });
        dentils(h + 0.1, W, eave + 0.13, (x) => side(k, 0, x));
        for (const x of [-gap, gap]) { surround(m, x, sill + 0.05, w, spring, 0.17, 0.12); if (!low) frame(m, x, (y0 + sill) / 2 + 0.06, 0.95, ped * 0.24, 0.16, 0.09, 0.17); }
        for (const x of [-W / 2 + 0.3, 0, W / 2 - 0.3]) { // pilasters with base and capital
          front.add(box(0.46, eave - sill, 0.36), side(k, h, x, (sill + eave) / 2), TRIM, { edge: [sill, eave] });
          if (!low) for (const y of [sill + 0.12, eave - 0.3, eave - 0.12]) front.add(box(0.62, y > eave - 0.2 ? 0.2 : 0.14, 0.5), side(k, h, x, y), TRIM);
        }
        if (c) { // cut corners
          const r = (h - c / 2) * Math.SQRT2, cm = (d: number, y: number) => here.clone().multiply(at(0, 0, 0, ((k + 0.5) * Math.PI) / 2)).multiply(at(0, y, r - d));
          front.add(box(c * Math.SQRT2, eave - sill, 0.5), cm(0.25, (sill + eave) / 2), BRICK, { edge: [sill, eave] });
          front.add(box(c * 0.75, eave - sill, 0.3), cm(0.05, (sill + eave) / 2), TRIM, { edge: [sill, eave] });
        }
      }
      if (!low) plain.add(lathe([[0.02, 1.25], [0.24, 1.2], [0.34, 0.8], [0.42, 0.3], [0.62, 0], [0.5, 0]], 12), at(tx, spring - 0.35, tz), 0x5d5238);
    };
    belfry(3.5, 0, 8.95, 15, 1.35, 1.25, 1.4, 2.1);
    belfry(3.15, 0.75, 14.95, 20.7, 1.2, 1.12, 1.12, 2.1);
    // clock stage
    const c0 = 20.65, c1 = 23.5, ch = 2.75, cc = 1.15, cy = 22.05, W = 2 * (ch - cc), R = 0.78;
    body(ch, cc, [[0.3, c0], [0.3, c0 + 0.25], [0.08, c0 + 0.4], [0, c0 + 0.45]], TRIM);
    body(ch, cc, cornice(0.42, 0.75, c1), TRIM); front.add(cap(ch - 0.2, ch - 0.2, cc, c1 + 0.7), here, DOME);
    for (let k = 0; k < 4; k++) {
      const m = side(k, ch), face4 = clock && k !== 2, s = poly([[-W / 2, c0 + 0.4], [W / 2, c0 + 0.4], [W / 2, c1], [-W / 2, c1]]); s.holes.push(circle(new THREE.Path(), 0, cy, R));
      front.add(ex(s, 0.5), side(k, ch - 0.5), BRICK, { inner: true, edge: [c0 + 0.4, c1] });
      hoop(m, 0, cy, R + 0.24, 0.24, 0.13); if (!low) hoop(m, 0, cy, R + 0.4, 0.1, 0.07);
      const r = (ch - cc / 2) * Math.SQRT2, cm = here.clone().multiply(at(0, 0, 0, ((k + 0.5) * Math.PI) / 2));
      front.add(box(cc * Math.SQRT2, c1 - c0 - 0.3, 0.4), cm.clone().multiply(at(0, (c0 + c1 + 0.3) / 2, r - 0.2)), BRICK, { edge: [c0, c1] });
      if (!low) for (const x of [-0.62, 0.62]) front.add(box(0.26, c1 - c0 - 0.3, 0.2), cm.clone().multiply(at(x, (c0 + c1 + 0.3) / 2, r)), TRIM, { edge: [c0, c1] });
      if (face4) {
        plain.add(face(circle(sh(), 0, cy, R)), side(k, ch - 0.12), WHITE);
        const tick = (a: number, r0: number, r1: number, w: number, z: number) => plain.add(box(w, r1 - r0, 0.03), side(k, ch - z, 0, cy).multiply(at(0, 0, 0, 0, -a)).multiply(at(0, (r0 + r1) / 2, 0)), INK);
        for (let i = 0; i < 12; i++) tick((i * Math.PI) / 6, 0.56, 0.7, i % 3 ? 0.045 : 0.085, 0.11);
        tick((10.15 * Math.PI) / 6, -0.08, 0.4, 0.085, 0.09); tick((10 * Math.PI) / 30, -0.1, 0.6, 0.055, 0.07);
      } else plain.add(face(circle(sh(), 0, cy, R)), side(k, ch - 0.48), DARK);
    }
    // dome with ribs, lantern, cross
    const dy = c1 + 0.65, DR = 2.62, DH = 3.0, n = hi ? 10 : low ? 4 : 7, curve: XY[] = Array.from({ length: n + 1 }, (_, i) => { const a = (i / n) * 1.32; return [DR * Math.cos(a) ** 0.9, dy + 0.35 + DH * Math.sin(a)] as XY; });
    front.add(lathe([[DR + 0.16, dy], [DR + 0.16, dy + 0.24], [DR, dy + 0.35], ...curve], low ? 10 : Math.round(round * 1.6)), here, DOME, { edge: [dy, 99] });
    const rib: number[] = [];
    for (let i = 0; i < n; i++) { const a = curve[i], b = curve[i + 1], w = 0.13, o = 0.09; rib.push(-w, a[1], a[0] + o, w, a[1], a[0] + o, w * 0.8, b[1], b[0] + o, -w, a[1], a[0] + o, w * 0.8, b[1], b[0] + o, -w * 0.8, b[1], b[0] + o);
      for (const s of [-1, 1]) { const q = [[s * w, a[1], a[0] + o], [s * w, a[1], a[0] - 0.1], [s * w * 0.8, b[1], b[0] - 0.1], [s * w * 0.8, b[1], b[0] + o]], o2 = s > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]; for (const j of o2) rib.push(...q[j]); } }
    for (let k = 0; k < 8; k += low ? 2 : 1) front.add(geo(rib), here.clone().multiply(at(0, 0, 0, ((k + 0.5) * Math.PI) / 4)), 0xa87261);
    if (!low) for (let k = 0; k < 4; k++) { const m = side(k, DR - 0.3, 0, dy + 0.95); front.add(new THREE.CylinderGeometry(0.42, 0.42, 0.7, 12).rotateX(Math.PI / 2), m, DOME); plain.add(new THREE.CircleGeometry(0.27, 12), m.clone().multiply(at(0, 0, 0.36)), DARK); }
    const ly = dy + 0.35 + DH * Math.sin(1.32) - 0.05, lr = 0.52;
    front.add(lathe([[0.86, ly - 0.05], [0.86, ly + 0.14], [0.66, ly + 0.22], [0.62, ly + 0.3]], 8), here, TRIM); plain.add(lathe([[0.36, ly], [0.36, ly + 1.3]], 8), here, DARK);
    for (let k = 0; k < 8; k++) front.add(box(0.17, 1, 0.17), here.clone().multiply(at(0, 0, 0, (k * Math.PI) / 4)).multiply(at(0, ly + 0.75, lr)), TRIM);
    front.add(lathe([[0.5, ly + 1.1], [0.78, ly + 1.25], [0.78, ly + 1.36], [0.56, ly + 1.4], [0.5, ly + 1.62], [0.3, ly + 1.85], [0.08, ly + 1.97], [0.14, ly + 2.05], [0.14, ly + 2.15], [0, ly + 2.24]], low ? 5 : 12), here, DOME);
    cross(tx, ly + 2.15, tz, 0.95);
  };
  tower(-K.towerX, false); tower(K.towerX, true);

  // ---- recessed facade between the towers ----------------------------------
  const fz = K.front - 3, Fm = at(0, 0, fz), X = 5.6, E1 = 7.4, E2 = 13.9, wx = K.towerX - K.towerW / 2 + 0.4;
  const on = (x: number, y: number, z: number, ry = 0, rz = 0) => at(x, y, fz + z, ry, rz);
  const mould = (x: number, z: number, h: number, d: number, prof: XY[], color = TRIM) => front.add(ring(h, d, 0, [[0.02 - Math.min(h, d), prof[0][1]], ...prof], true), on(x, 0, z), color);
  { // centre block
    const s = poly([[-X, 0], [X, 0], [X, E2], [-X, E2]]); s.holes.push(arch(new THREE.Path(), 0, BASE, 2.8, 4.75), arch(new THREE.Path(), 0, 9.5, 2.1, 11.7));
    front.add(ex(s, 1), on(0, 0, -1), BRICK, { inner: true, edge: [BASE, E2] });
    surround(Fm, 0, BASE, 2.8, 4.75, 0.34, 0.2); surround(Fm, 0, 9.5, 2.1, 11.7, 0.26, 0.2); if (!low) surround(Fm, 0, BASE, 3.5, 4.75, 0.12, 0.08);
  }
  const door = (x: number, w: number, spring: number, z: number) => {
    plain.add(face(arch(sh(), x, BASE, w, spring)), on(0, 0, z), WOOD);
    if (low) return;
    plain.add(box(0.07, spring + w / 2 - BASE, 0.08), on(x, (spring + w / 2 + BASE) / 2, z), 0x341711); plain.add(box(w, 0.16, 0.12), on(x, spring - 0.1, z), 0x573026);
    const rows = 4, ph = (spring - 0.3 - BASE) / rows;
    for (const sx of [-1, 1]) for (let i = 0; i < rows; i++) for (const c of [-1, 1]) plain.add(box(w * 0.18, ph * 0.76, 0.07), on(x + sx * w * 0.25 + c * w * 0.11, BASE + ph * (i + 0.55), z), 0x53301f);
  };
  door(0, 2.8, 4.75, -0.8);
  // two-light window
  plain.add(face(arch(sh(), 0, 9.5, 2.1, 11.7)), on(0, 0, -0.75), DARK);
  { const s = arch(sh(), 0, 9.5, 2.1, 11.7); for (const x of [-0.48, 0.48]) s.holes.push(arch(new THREE.Path(), x, 9.6, 0.76, 11.35)); s.holes.push(circle(new THREE.Path(), 0, 12.15, 0.26)); front.add(ex(s, 0.2), on(0, 0, -0.65), TRIM); }
  mould(0, 0, 1.55, 0.05, [[0, 9.1], [0.2, 9.2], [0.24, 9.4], [0, 9.5]]);
  // relief above the window
  if (!low) { frame(Fm, 0, 13.4, 1.65, 0.3, 0.12, 0.09, 0.12); for (const x of [-0.95, 0, 0.95]) front.add(new THREE.SphereGeometry(0.3, 8, 6), on(x, 13.36, 0, 0, 0).multiply(new THREE.Matrix4().makeScale(x ? 1.1 : 1.2, 0.72, 0.4)), TRIM); }
  // orders: engaged columns below, pilasters above
  for (const s of [-1, 1]) {
    for (const x of [2.35, 5.0]) {
      const cx = s * x;
      mould(cx, 0.35, 0.52, 0.55, [[0.08, 0], [0.08, BASE + 0.35], [0, BASE + 0.45], [0, BASE + 1.25], [0.1, BASE + 1.32], [0.1, BASE + 1.45], [-0.4, BASE + 1.46]]);
      front.add(box(0.8, E1 - BASE - 1.3, 0.3), on(cx, (E1 + BASE + 1.3) / 2, 0), BRICK, { edge: [BASE, E1] });
      const b = BASE + 1.45;
      front.add(lathe([[0.48, b], [0.48, b + 0.14], [0.38, b + 0.2], [0.42, b + 0.28], [0.35, b + 0.36], [0.35, b + 1.6], [0.3, E1 - 0.55], [0.36, E1 - 0.5], [0.31, E1 - 0.44], [0.48, E1 - 0.12], [0.48, E1]], low ? 5 : 14), on(cx, 0, 0.45), TRIM, { edge: [BASE, E1] });
      mould(cx, 0.4, 0.55, 0.5, [[0, E1 - 0.1], ...cornice(0.38, 0.75, E1 + 0.55), [0, E1 + 1.3]]);
      mould(cx, 0.12, 0.42, 0.3, [[0.1, 8.7], [0.1, 9.2], [0, 9.3], [0, E2 - 0.55], [0.08, E2 - 0.5], [0.02, E2 - 0.42], [0.16, E2 - 0.12], [0.16, E2]]);
      if (!low) front.add(box(0.42, 3.4, 0.1), on(cx, 11.35, 0.45), BRICK);
    }
    // medallions and panels between the columns
    const mx = s * 3.68; hoop(Fm, mx, 4.7, 0.72, 0.14, 0.14);
    frame(Fm, mx, 11.3, 0.62, 1.7, 0.18, 0.12, 0.12);
    if (!low) { hoop(Fm, mx, 4.7, 0.46, 0.1, 0.1); front.add(new THREE.SphereGeometry(0.2, 8, 6), on(mx, 4.7, 0), TRIM); frame(Fm, mx, 2.7, 0.66, 0.62, 0.2, 0.1, 0.1); frame(Fm, mx, 6.35, 0.66, 0.5, 0.2, 0.1, 0.1); }
  }
  mould(0, 0, X, 0.1, [[0, E1], [0.1, E1], [0.1, E1 + 0.2], [0.05, E1 + 0.22], [0.05, E1 + 0.55], ...cornice(0.5, 0.75, E1 + 0.55)]);
  dentils(0.2, 2 * X, E1 + 0.66, (x) => on(x, 0, 0)); dentils(0.26, 2 * X, E2 + 0.12, (x) => on(x, 0, 0));
  mould(0, 0, X, 0.16, cornice(0.62, 0.85, E2));

  // pediment
  const py = E2 + 0.78, pw = X + 0.7, ph = 2.9;
  front.add(ex(poly([[-pw + 0.3, py - 0.1], [pw - 0.3, py - 0.1], [0, py + ph - 0.2]]), 1.1), on(0, 0, -1), PANEL);
  const rake = (t: number, up: number, d: number) => { const k = ph / pw; front.add(ex(poly([[-pw - 0.1, py + up], [-pw + t / k, py + up], [0, py + ph + up - t], [pw - t / k, py + up], [pw + 0.1, py + up], [0, py + ph + up + 0.1 * k]]), d + 1), on(0, 0, -1), TRIM); };
  rake(0.62, 0, 0.32); rake(0.4, 0.08, 0.56); rake(0.2, 0.16, 0.8);
  if (!low) { hoop(on(0, 0, 0.1), 0, py + 1.05, 0.5, 0.12, 0.1); front.add(new THREE.SphereGeometry(0.26, 8, 6), on(0, py + 1.05, 0.12), TRIM); }
  // stepped, scrolled gable that rises behind the pediment
  const gable = (k: number, y0: number): THREE.Shape => {
    const s = sh(), g = (x: number, y: number): XY => [x * k, y0 + (y - y0) * (0.12 + 0.88 * k)];
    s.moveTo(...g(-4.3, 15.3)); s.lineTo(...g(4.3, 15.3)); s.lineTo(...g(4.3, 15.9)); s.quadraticCurveTo(...g(2.5, 16.6), ...g(2.15, 18.2)); s.lineTo(...g(2.4, 18.2)); s.lineTo(...g(2.4, 18.55)); s.lineTo(...g(1.85, 18.55)); s.quadraticCurveTo(...g(1.05, 19), ...g(0.92, 20.2)); s.lineTo(...g(1.12, 20.2)); s.lineTo(...g(1.12, 20.45)); s.lineTo(...g(0, 21.25));
    s.lineTo(...g(-1.12, 20.45)); s.lineTo(...g(-1.12, 20.2)); s.lineTo(...g(-0.92, 20.2)); s.quadraticCurveTo(...g(-1.05, 19), ...g(-1.85, 18.55)); s.lineTo(...g(-2.4, 18.55)); s.lineTo(...g(-2.4, 18.2)); s.lineTo(...g(-2.15, 18.2)); s.quadraticCurveTo(...g(-2.5, 16.6), ...g(-4.3, 15.9)); s.closePath(); return s;
  };
  front.add(ex(gable(1, 15.3), 0.8), on(0, 0, -1.1), TRIM); front.add(ex(gable(0.8, 15.3), 0.16), on(0, 0, -0.3), PANEL); if (!low) front.add(ex(gable(0.55, 15.6), 0.14), on(0, 0, -0.14), TRIM);
  cross(0, 21.2, fz - 0.7, 1.5);
  if (!low) for (const s of [-1, 1]) for (const [x, y, r] of [[3.75, 16.35, 0.24], [3.0, 16.85, 0.22], [2.5, 17.55, 0.2], [2.2, 18.75, 0.24], [1.45, 19.15, 0.17], [1.12, 19.75, 0.15], [1.0, 20.65, 0.17]]) front.add(new THREE.OctahedronGeometry(r, 1), on(s * x, y, -0.7), TRIM);
  // finials on the pediment's ends
  for (const s of [-1, 1]) {
    mould(s * 5.35, -0.35, 0.42, 0.42, [[0.1, 14.6], [0.1, 15.2], [0, 15.25], [0, 16], [0.14, 16.08], [0.14, 16.2], [-0.42, 16.24]]);
    front.add(lathe([[0.16, 16.2], [0.2, 16.35], [0.38, 16.75], [0.36, 16.95], [0.16, 17.15], [0.24, 17.25], [0.1, 17.5], [0.2, 17.75], [0.12, 17.95], [0, 18.35]], low ? 5 : 10), on(s * 5.35, 0, -0.35), TRIM);
  }

  // side bays with the curved shoulders
  for (const s of [-1, 1]) {
    const b = -0.55, pts = sh(); // local x runs outwards; mirrored through the winding below
    const path = (o: number) => { const q: XY[] = []; const n = hi ? 12 : low ? 5 : 8; for (let i = 0; i <= n; i++) { const a = (i / n) * (Math.PI / 2); q.push([X - 0.1 + (wx - 1 - X) * (1 - Math.cos(a)), 13.2 - (13.2 - 10.1) * Math.sin(a) + o]); } return q; };
    const shoulder = path(0), pl: XY[] = [[X - 0.2, 0], [wx, 0], [wx, 10.1], ...shoulder.reverse()];
    (s > 0 ? pl : pl.map(([x, y]) => [-x, y] as XY).reverse()).forEach(([x, y], i) => (i ? pts.lineTo(x, y) : pts.moveTo(x, y)));
    const dx = s * 7.45; pts.holes.push(arch(new THREE.Path(), dx, BASE, 1.75, 3.6));
    front.add(ex(pts, 0.9), on(0, 0, b - 0.9), BRICK, { inner: true, edge: [BASE, 13.2] });
    // coping that follows the curve
    const lower = path(-0.32), upper = path(0.14), band = [...lower, [wx, 9.78] as XY, [wx, 10.24] as XY, ...upper.reverse()];
    front.add(ex(poly(s > 0 ? band : band.map(([x, y]) => [-x, y] as XY).reverse()), 1.35), on(0, 0, b - 1.05), TRIM);
    // volute where the curve meets the tower
    for (const [r, d] of [[0.85, 0.2], [0.55, 0.3], [0.24, 0.4]] as XY[]) hoop(on(0, 0, b), s * 8.05, 10.95 - 0.55, r, 0.17, d);
    front.add(new THREE.CylinderGeometry(0.84, 0.84, 1, round).rotateX(Math.PI / 2), on(s * 8.05, 10.4, b - 0.4), BRICK);
    door(dx, 1.75, 3.6, b - 0.65); surround(on(0, 0, b), dx, BASE, 1.75, 3.6, 0.24, 0.16);
    mould(s * 7.4, b, 1.9, 0.08, [[0, E1], [0.08, E1], [0.08, E1 + 0.55], ...cornice(0.4, 0.75, E1 + 0.55)]);
    if (!low) { mould(dx, b, 1.15, 0.05, cornice(0.25, 0.35, 5.0)); frame(on(0, 0, b), dx, 6.4, 0.85, 0.55, 0.2, 0.1, 0.1); for (const x of [6.15, 8.75]) mould(s * x, b, 0.26, 0.16, [[0.08, 0], [0.08, BASE + 0.5], [0, BASE + 0.6], [0, E1 - 0.45], [0.1, E1 - 0.2], [0.1, E1]]); }
  }

  // ---- steps and terrace ----------------------------------------------------
  const ns = 5, tw = K.towerX + K.towerW / 2 + 1, tread = (K.steps - K.front - 0.25) / ns;
  for (let i = 0; i < ns; i++) {
    const z = K.steps - i * tread, h = ((i + 1) * BASE) / ns, d = i === ns - 1 ? z + 47 : tread + 0.1;
    plain.add(box(2 * (tw - i * 0.12), h, d), at(0, h / 2, z - d / 2), SLATE);
    if (!low) plain.add(box(2 * (tw - i * 0.12), 0.035, 0.07), at(0, h - 0.01, z - 0.02), 0x6b6c70);
  }

  // ---- nave, aisles, roofs ----------------------------------------------------
  const nw = 5.5, aw = K.naveW / 2, z0 = fz - 0.9, z1 = K.back, L = z0 - z1, zc = (z0 + z1) / 2, eave = 13, ridge = 16.9, bays = low ? 5 : 7;
  nave.add(box(nw * 2, eave, L), at(0, eave / 2, zc), BRICK, { edge: [0, eave] });
  nave.add(ring(nw, L / 2, 0, cornice(0.4, 0.6, eave - 0.6)), at(0, 0, zc), TRIM);
  nave.add(ex(poly([[-nw, eave - 0.1], [nw, eave - 0.1], [0, ridge - 0.2]]), 0.6), at(0, 0, z1), BRICK);
  const slab = (x: number, y: number, x2: number, y2: number, za: number, zb: number, t: number, hex: number) => { // sloping roof between two lines
    const p = [[x, y + t], [x2, y2 + t], [x2, y2], [x, y]] as XY[], s = poly(x < x2 ? [...p].reverse() : p); roof.add(new THREE.ExtrudeGeometry(s, { depth: zb - za, bevelEnabled: false }), at(0, 0, za), hex); };
  const TAN = 0xc79a72;
  for (const s of [-1, 1]) {
    slab(0, ridge, s * (nw + 0.65), eave - 0.45, z1 - 0.4, z0 - 0.15, 0.22, TAN);
    nave.add(box(aw - nw, 8, L - 0.8), at((s * (aw + nw)) / 2, 4, zc - 0.4), BRICK, { edge: [0, 8] });
    nave.add(ring((aw - nw) / 2, L / 2 - 0.4, 0, cornice(0.35, 0.5, 7.6)), at((s * (aw + nw)) / 2, 0, zc - 0.4), TRIM);
    slab(s * nw, 10, s * (aw + 0.45), 7.95, z1 - 0.2, z0 - 0.15, 0.2, 0xb98560);
    for (let i = 0; i <= bays; i++) {
      const z = z1 + 0.5 + ((L - 2.2) * i) / bays, b = poly(s > 0 ? [[nw, 0], [aw + 0.9, 0], [aw + 0.9, 8], [nw, 12]] : [[-nw, 0], [-nw, 12], [-aw - 0.9, 8], [-aw - 0.9, 0]]);
      nave.add(ex(b, 0.8), at(0, 0, z - 0.4), BRICK, { edge: [0, 9] }); slab(s * nw, 12, s * (aw + 1.1), 7.86, z - 0.62, z + 0.62, 0.2, 0xb07c58);
      if (i === bays) continue;
      const m = at(0, 0, z + (L - 2.2) / bays / 2, (s * Math.PI) / 2);
      plain.add(face(arch(sh(), 0, 10.7, 1.1, 11.6)), m.clone().multiply(at(0, 0, nw + 0.02)), DARK); plain.add(face(arch(sh(), 0, 3.4, 1.3, 5.2)), m.clone().multiply(at(0, 0, aw + 0.02)), DARK);
    }
  }
  roof.add(new THREE.CylinderGeometry(0.2, 0.2, L, 6).rotateX(Math.PI / 2), at(0, ridge + 0.18, zc), 0xb07c58);

  // ---- materials ----------------------------------------------------------------
  const brick = new THREE.MeshStandardMaterial({ map: brickMap(Q), vertexColors: true, roughness: 0.92, metalness: 0 });
  brick.onBeforeCompile = (s) => { // soft occlusion under cornices and at the foot of walls, with rain streaks
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute vec2 aEdge; varying vec2 vEdge;").replace("#include <begin_vertex>", `#include <begin_vertex>\nvEdge = aEdge * ${EDGE}.;`);
    s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec2 vEdge;").replace("#include <color_fragment>", `#include <color_fragment>
      vec2 e = max(vEdge, 0.); float grime = .4 * exp(-e.y * 2.6) + .28 * exp(-e.x * 1.8);
      ${low ? "" : "float streak = texture2D(map, vec2(vMapUv.x * 1.3, vMapUv.y * .05)).g; grime += .9 * smoothstep(.86, .6, streak) * exp(-e.y * .55);"}
      diffuseColor.rgb *= mix(vec3(1.), vec3(.42, .38, .37), min(grime * 1.1, .7));`);
  };
  const tiles = new THREE.MeshStandardMaterial({ map: roofMap(Q), vertexColors: true, roughness: 0.95 });
  const flat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 });
  const group = new THREE.Group(); group.name = "cathedral";
  group.add(front.mesh(brick, true), nave.mesh(brick, false), roof.mesh(tiles, false), plain.mesh(flat, false));
  return group;
}
