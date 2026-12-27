/** Everything that grows in the plaza. All of it is drawn by one material and one small texture atlas painted here. */
import * as THREE from "three";
import { ALL_PADS, rand, region, type Ctx, type Quality } from "./layout";

const BED = 0.09; // the garden soil lies this much above the paving (see ground.ts)
type V3 = [number, number, number];
/** Rectangles of the atlas in units of its size: x, y, width, height. */
const CELL = { frond: [0, 0, 1, 0.25], spray: [0, 0.25, 0.375, 0.375], bloom: [0.375, 0.25, 0.25, 0.25], pine: [0.625, 0.25, 0.375, 0.1875], leaf: [0.625, 0.4375, 0.375, 0.1875], bark: [0, 0.625, 0.25, 0.375], hedge: [0.25, 0.625, 0.375, 0.375], rings: [0.625, 0.625, 0.375, 0.375] } as const;
type Cell = keyof typeof CELL;

/** Pale, neutral leaves and bark; the colours come from the vertices. */
function atlas(size: number) {
  const cv = document.createElement("canvas"); cv.width = cv.height = size;
  const c = cv.getContext("2d", { willReadFrequently: true })!, r = rand(77);
  const grey = (l: number, warm = 0) => `rgb(${l + warm},${l},${l - 14 - warm})`;
  const cell = (n: Cell, draw: (w: number, h: number) => void) => { const [x, y, w, h] = CELL[n]; c.save(); c.beginPath(); c.rect(x * size + 1, y * size + 1, w * size - 2, h * size - 2); c.clip(); c.translate(x * size, y * size); c.scale(size / 1024, size / 1024); draw(w * 1024, h * 1024); c.restore(); };
  const leaf = (x: number, y: number, a: number, len: number, wid: number, l: number, vein = true) => {
    c.save(); c.translate(x, y); c.rotate(a);
    c.fillStyle = grey(l); c.beginPath(); c.moveTo(0, 0); c.quadraticCurveTo(len * 0.4, -wid, len, 0); c.quadraticCurveTo(len * 0.4, wid, 0, 0); c.fill();
    if (vein) { c.fillStyle = "rgba(0,0,0,0.16)"; c.beginPath(); c.moveTo(0, 0); c.quadraticCurveTo(len * 0.4, wid, len, 0); c.fill(); }
    c.restore();
  };
  cell("frond", (w, h) => { // leaflets on both sides of the rib, swept towards the tip
    for (let i = 0; i < 50; i++) for (const s of [-1, 1]) {
      const t = i / 49, x = 26 + t * (w - 120), reach = (h * 0.47) * Math.min(1, 0.32 + t * 3.2) * (1 - Math.pow(t, 5) * 0.62);
      leaf(x, h / 2, s * (1.18 - t * 0.62 + (r() - 0.5) * 0.12), reach / Math.sin(1.18 - t * 0.62) * (0.86 + r() * 0.16), 8, 165 + r() * 70);
    }
    c.fillStyle = grey(225, 12); c.beginPath(); c.moveTo(0, h / 2 - 7); c.lineTo(w - 30, h / 2 - 1); c.lineTo(w - 30, h / 2 + 1); c.lineTo(0, h / 2 + 7); c.fill();
  });
  cell("spray", (w) => { // a ragged clump of leaves, darker underneath
    for (let i = 0; i < 230; i++) { const t = i / 230, a = r() * 6.283, d = Math.sqrt(r()) * w * 0.33; leaf(w / 2 + Math.cos(a) * d, w / 2 + Math.sin(a) * d, a + (r() - 0.5) * 1.6, 44 + r() * 24, 13 + r() * 5, 105 + t * 105 + r() * 40); }
  });
  cell("bloom", (w) => { // five-petalled flowers with a warm heart
    for (let i = 0; i < 17; i++) { const a = r() * 6.283, d = Math.sqrt(r()) * w * 0.38, x = w / 2 + Math.cos(a) * d, y = w / 2 + Math.sin(a) * d, b = r() * 6, l = 195 + r() * 55; for (let k = 0; k < 5; k++) leaf(x, y, b + k * 1.2566, 27, 13, l - (k % 2) * 14, false); c.fillStyle = "rgb(255,225,120)"; c.beginPath(); c.arc(x, y, 4.5, 0, 7); c.fill(); }
  });
  cell("pine", (w, h) => { // a bough thick with short needles
    for (let i = 0; i < 620; i++) { const t = Math.pow(r(), 0.85), s = r() < 0.5 ? -1 : 1, len = h * 0.45 * (1 - t * 0.55) * (0.55 + r() * 0.45); leaf(8 + t * (w - 60), h / 2, s * (0.55 + r() * 0.75), len, 4.6, 125 + r() * 110, false); }
  });
  cell("leaf", (w, h) => { // one broad leaf with ribs
    leaf(4, h / 2, 0, w - 12, h * 0.92, 205, false); c.globalCompositeOperation = "source-atop";
    for (let i = 0; i < 15; i++) for (const s of [-1, 1]) { c.strokeStyle = i % 2 ? "rgba(255,255,240,0.35)" : "rgba(0,20,0,0.25)"; c.lineWidth = 5; c.beginPath(); c.moveTo(10 + i * 24, h / 2); c.quadraticCurveTo(40 + i * 24, h / 2 + s * 26, 78 + i * 24, h / 2 + s * 90); c.stroke(); }
    c.strokeStyle = grey(245); c.lineWidth = 6; c.beginPath(); c.moveTo(0, h / 2); c.lineTo(w, h / 2); c.stroke(); c.globalCompositeOperation = "source-over";
  });
  cell("bark", (w, h) => { c.fillStyle = grey(165, 6); c.fillRect(0, 0, w, h); for (let i = 0; i < 420; i++) { const l = 80 + r() * 150; c.strokeStyle = `rgba(${l + 8},${l},${l - 10},0.45)`; c.lineWidth = 2 + r() * 5; const x = r() * w, y = r() * h; c.beginPath(); c.moveTo(x, y); c.quadraticCurveTo(x + (r() - 0.5) * 22, y + 26, x + (r() - 0.5) * 14, y + 40 + r() * 50); c.stroke(); } });
  cell("hedge", (w, h) => { c.fillStyle = grey(95); c.fillRect(0, 0, w, h); for (let i = 0; i < 2300; i++) leaf(r() * w, r() * h, r() * 6.283, 17 + r() * 10, 7, 100 + (i / 2300) * 90 + r() * 45); });
  cell("rings", (w, h) => { c.fillStyle = grey(205, 4); c.fillRect(0, 0, w, h); for (let i = 0; i < 900; i++) { c.fillStyle = `rgba(${r() < 0.5 ? "60,50,40" : "255,250,240"},0.12)`; c.fillRect(r() * w, r() * h, 10 + r() * 40, 2 + r() * 6); } for (let i = 0; i < 20; i++) { const y = (i + 0.5) * h / 20 + (r() - 0.5) * 5; c.fillStyle = "rgba(50,42,34,0.55)"; c.fillRect(0, y, w, 4); c.fillStyle = "rgba(255,250,240,0.3)"; c.fillRect(0, y + 4, w, 3); } });
  // Clear texels take the average colour of their picture, or distant leaves would get dark rims.
  const px = c.getImageData(0, 0, size, size).data, out = new Uint8Array(px);
  for (const [x, y, w, h] of Object.values(CELL)) {
    const sum = [0, 0, 0]; let n = 0;
    for (const pass of [0, 1]) for (let j = Math.round(y * size); j < Math.round((y + h) * size); j++) for (let i = Math.round(x * size); i < Math.round((x + w) * size); i++) {
      const k = (j * size + i) * 4;
      if (!pass && px[k + 3] > 200) { n++; for (let m = 0; m < 3; m++) sum[m] += px[k + m]; }
      if (pass && px[k + 3] < 100) for (let m = 0; m < 3; m++) out[k + m] = sum[m] / n;
    }
  }
  const t = new THREE.DataTexture(out, size, size, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}

const col = (hex: number): V3 => new THREE.Color(hex).toArray() as V3;
const mix = (a: V3, b: V3, k: number): V3 => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const unit = (a: V3): V3 => mul(a, 1 / (Math.hypot(...a) || 1));
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Collects triangles. `s` says how far a point flutters in the wind (0 to 1); below 0 it is still and ignores the plant's own colour. */
class Build {
  p: number[] = []; n: number[] = []; t: number[] = []; c: number[] = []; s: number[] = []; i: number[] = [];
  v(p: V3, n: V3, cell: Cell, u: number, w: number, c: V3, s = 0) {
    const [x, y, cw, ch] = CELL[cell], e = 0.004;
    this.p.push(...p); this.n.push(...n); this.t.push(x + e + u * (cw - 2 * e), y + e + w * (ch - 2 * e)); this.c.push(...c); this.s.push(s);
    return this.s.length - 1;
  }
  quad(a: number, b: number, c: number, d: number) { this.i.push(a, b, c, a, c, d); }
  /** A tapering tube through the points. */
  tube(pts: V3[], rad: number[], sides: number, cell: Cell, c0: V3, c1 = c0) {
    const first = this.s.length;
    pts.forEach((p, k) => {
      const d = unit(add(pts[Math.min(k + 1, pts.length - 1)], pts[Math.max(k - 1, 0)], -1)), a = unit(cross(d, Math.abs(d[0]) > 0.9 ? [0, 0, 1] : [1, 0, 0])), b = cross(d, a), f = k / (pts.length - 1);
      for (let j = 0; j <= sides; j++) { const t = (j / sides) * Math.PI * 2, n = add(mul(a, Math.cos(t)), b, Math.sin(t)); this.v(add(p, n, rad[k]), n, cell, j / sides, f, mix(c0, c1, f)); }
    });
    for (let k = 0; k < pts.length - 1; k++) for (let j = 0; j < sides; j++) { const a = first + k * (sides + 1) + j; this.quad(a, a + sides + 1, a + sides + 2, a + 1); }
  }
  /** An arching strip folded along its rib: palm fronds, ferns, broad leaves, pine boughs. */
  frond(o: { at: V3; yaw: number; pitch: number; droop: number; len: number; wid: number; segs: number; fold: number; cell: Cell; c0: V3; c1: V3; s?: number }) {
    const { cell, segs } = o, first = this.s.length, dir = [Math.cos(o.yaw), Math.sin(o.yaw)], side: V3 = [-dir[1], 0, dir[0]]; let p = o.at;
    for (let k = 0; k <= segs; k++) {
      const f = k / segs, a = o.pitch - o.droop * Math.pow(f, 1.25), up: V3 = [-Math.sin(a) * dir[0], Math.cos(a), -Math.sin(a) * dir[1]], c = mix(o.c0, o.c1, f), sw = f * f * (o.s ?? 1);
      if (k) { const m = o.pitch - o.droop * Math.pow((k - 0.5) / segs, 1.25); p = add(p, [Math.cos(m) * dir[0], Math.sin(m), Math.cos(m) * dir[1]], o.len / segs); }
      const w = Math.cos(o.fold) * o.wid / 2, h = -Math.sin(o.fold) * o.wid / 2, lit = (q: number): V3 => unit(add(add(up, side, q * 0.55), [0, 0.5, 0]));
      this.v(add(add(p, side, -w), up, h), lit(-1), cell, f, 0, mul(c, 0.86), sw); this.v(p, lit(0), cell, f, 0.5, c, sw); this.v(add(add(p, side, w), up, h), lit(1), cell, f, 1, mul(c, 0.86), sw);
    }
    for (let k = 0; k < segs; k++) for (const j of [0, 1]) { const a = first + k * 3 + j; this.quad(a, a + 3, a + 4, a + 1); }
  }
  /** A flat picture facing `n`, lit as if it were part of the round crown. */
  card(p: V3, face: V3, spin: number, size: number, cell: Cell, lit: V3, c: V3, s: number) {
    const a0 = unit(cross(face, Math.abs(face[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])), b0 = cross(face, a0), a = add(mul(a0, Math.cos(spin)), b0, Math.sin(spin)), b = add(mul(b0, Math.cos(spin)), a0, -Math.sin(spin)), h = size / 2;
    const q = ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([x, y]) => this.v(add(add(p, a, x * h), b, y * h), unit(add(lit, add(mul(a, x), b, y), 0.3)), cell, (x + 1) / 2, (y + 1) / 2, c, s));
    this.quad(q[0], q[1], q[2], q[3]);
  }
  /** The dark, solid heart of a clump of leaves. */
  blob(c: V3, r: number, flat: number, colour: V3, detail: number) {
    const g = new THREE.IcosahedronGeometry(r, detail), a = g.attributes.position, first = this.s.length;
    for (let k = 0; k < a.count; k++) { const d: V3 = [a.getX(k), a.getY(k) * flat, a.getZ(k)], n = unit(d); this.v(add(c, d), n, "hedge", 0.5 + n[0] * 0.48, 0.5 + n[2] * 0.48, mul(colour, 0.75 + n[1] * 0.25)); this.i.push(first + k); }
    g.dispose();
  }
  done() {
    const g = new THREE.BufferGeometry(), f = (a: number[], n: number) => new THREE.Float32BufferAttribute(a, n);
    g.setAttribute("position", f(this.p, 3)); g.setAttribute("normal", f(this.n, 3)); g.setAttribute("uv", f(this.t, 2)); g.setAttribute("color", f(this.c, 3)); g.setAttribute("aS", f(this.s, 1)); g.setIndex(this.i);
    return g;
  }
}

const HIGH = (q: Quality) => q === "high", D = { high: 1, medium: 0.55, low: 0.3 };

/** Leaves spread over the outside of overlapping round clumps. */
function crown(b: Build, r: () => number, lobes: { c: V3; r: number }[], mid: V3, o: { cards: number; size: number; dark: V3; light: V3; heart?: number; cell?: Cell; detail: number; y0: number; y1: number }) {
  for (const l of lobes) if (o.heart !== 0) b.blob(l.c, l.r * (o.heart ?? 0.74), 0.8, mul(o.dark, 0.8), o.detail);
  const total = lobes.reduce((s, l) => s + l.r * l.r, 0);
  for (const l of lobes) for (let k = 0, n = Math.round(o.cards * l.r * l.r / total); k < n; k++) {
    let d: V3 = [0, 1, 0], p: V3 = l.c;
    for (let tries = 0; tries < 8; tries++) {
      const y = 1 - 2 * r(), a = r() * 6.283, h = Math.sqrt(1 - y * y); d = [Math.cos(a) * h, y, Math.sin(a) * h]; p = add(l.c, [d[0], d[1] * 0.8, d[2]], l.r * (0.82 + r() * 0.34));
      if (!lobes.some((m) => m !== l && Math.hypot(m.c[0] - p[0], (m.c[1] - p[1]) * 1.2, m.c[2] - p[2]) < m.r * 0.8)) break;
    }
    const face = unit(add(d, [r() - 0.5, r() - 0.35, r() - 0.5], 1.7)), lit = unit(add(add(d, unit(add(p, mid, -1)), 0.8), [0, 0.3, 0])), h = Math.max(0, Math.min(1, (p[1] - o.y0) / (o.y1 - o.y0)));
    // Shade where two clumps meet, sun on what stands proud
    const near = lobes.reduce((m, o2) => o2 === l ? m : Math.min(m, Math.hypot(o2.c[0] - p[0], o2.c[1] - p[1], o2.c[2] - p[2]) / o2.r), 2), ao = 0.62 + 0.38 * Math.min(1, Math.max(0, (near - 0.8) / 0.6));
    b.card(p, face, r() * 6.283, o.size * (0.8 + r() * 0.45), o.cell ?? "spray", lit, mul(mix(o.dark, o.light, h * 0.65 + (d[1] + 1) * 0.175), (0.85 + r() * 0.3) * ao), 0.5);
  }
}

const BARK = col(0x6b5a48);
/** A broad shade tree about 7 high. */
function shadeTree(q: Quality, seed: number, wide: number) {
  const b = new Build(), r = rand(seed), lobes: { c: V3; r: number }[] = [], turn = r() * 6;
  for (let i = 0; i < 7; i++) { const a = turn + (i / 7) * 6.283 + (r() - 0.5) * 0.5, d = wide * (0.56 + r() * 0.24); lobes.push({ c: [Math.cos(a) * d, 3.7 + r() * 1.3, Math.sin(a) * d], r: 1.05 + r() * 0.45 }); }
  for (let i = 0; i < 4; i++) { const a = turn + 0.6 + (i / 4) * 6.283, d = wide * (0.22 + r() * 0.16); lobes.push({ c: [Math.cos(a) * d, 5.1 + r() * 1.1, Math.sin(a) * d], r: 1.15 + r() * 0.35 }); }
  const fork: V3 = [0.16 * (r() - 0.5), 2, 0.3 * (r() - 0.5)], sides = q === "high" ? 9 : q === "medium" ? 7 : 5;
  b.tube([[0, -0.15, 0], [0.02, 0.25, 0], [0.06, 1.1, 0.03], fork, [fork[0], 2.5, fork[2]]], [0.42, 0.27, 0.22, 0.23, 0.12], sides, "bark", BARK);
  for (const l of lobes.slice(0, q === "low" ? 4 : 7)) b.tube([add(fork, [0, -0.15, 0]), add(mix(fork, l.c, 0.5), [0, 0.12, 0]), l.c], [0.15, 0.1, 0.05], q === "high" ? 6 : 4, "bark", BARK);
  crown(b, r, lobes, [0, 4.2, 0], { cards: { high: 720, medium: 360, low: 160 }[q], size: { high: 1.05, medium: 1.35, low: 1.85 }[q], dark: col(0x2f4a1c), light: col(0x86ad4a), detail: q === "low" ? 0 : 1, y0: 2.8, y1: 7 });
  return b.done();
}

/** Tall smooth trunk, green neck, arching crown. */
function royalPalm(q: Quality) {
  const b = new Build(), r = rand(5), H = 6.4, n = q === "low" ? 4 : 9, pts: V3[] = [], rad: number[] = [], at = (f: number): V3 => [Math.sin(f * 2.2) * 0.22, f * H, f * f * 0.12];
  for (let i = 0; i <= n; i++) { const f = i / n; pts.push(at(f)); rad.push(0.2 - 0.075 * f + 0.1 * Math.exp(-f * 14)); }
  b.tube(pts, rad, HIGH(q) ? 9 : 6, "rings", col(0xa09584), col(0xb5ab96));
  const top = at(1); b.tube([top, add(top, [0, 0.12, 0]), add(top, [0, 0.55, 0]), add(top, [0, 1, 0])], [0.13, 0.165, 0.13, 0.05], HIGH(q) ? 8 : 5, "hedge", col(0x9fc25a), col(0xa4c860));
  const m = { high: 19, medium: 15, low: 11 }[q];
  for (let i = 0; i < m; i++) { const f = i / (m - 1), age = 1 - f; b.frond({ at: add(top, [0, 0.78 + f * 0.2, 0]), yaw: i * 2.39996 + r() * 0.25, pitch: 1.25 - age * 1.25, droop: 1.55 + r() * 0.35 - age * 0.35, len: 2.75 + r() * 0.4 - f * 0.5, wid: 1.15, segs: { high: 7, medium: 5, low: 3 }[q], fold: 0.55, cell: "frond", c0: mix(col(0x5f8a35), col(0x8db04c), f), c1: mix(col(0x7d9c40), col(0xa9c45e), f) }); }
  return b.done();
}
/** Thick, rough trunk and a great round head of feathers. */
function datePalm(q: Quality) {
  const b = new Build(), r = rand(9), H = 3.9, n = q === "low" ? 4 : 14, pts: V3[] = [], rad: number[] = [], at = (f: number): V3 => [f * f * 0.3, f * H, 0];
  for (let i = 0; i <= n; i++) { const f = i / n; pts.push(at(f)); rad.push(0.29 + (i % 2 ? 0.045 : 0) + 0.12 * Math.exp(-f * 10) + 0.1 * f * f); }
  b.tube(pts, rad, HIGH(q) ? 9 : 6, "bark", col(0x7a6650), col(0x947a58));
  const top = at(1), m = { high: 32, medium: 22, low: 14 }[q];
  for (let i = 0; i < m; i++) { const f = i / (m - 1), age = 1 - f; b.frond({ at: add(top, [0, -0.1 + f * 0.35, 0]), yaw: i * 2.39996 + r() * 0.3, pitch: 1.35 - age * 1.7, droop: 1.15 + r() * 0.3 - age * 0.35, len: 3 + r() * 0.4 - f * 0.5, wid: 0.95, segs: { high: 6, medium: 4, low: 3 }[q], fold: 0.4, cell: "frond", c0: mix(col(0x55702f), col(0x80a34a), f), c1: mix(col(0x6d873c), col(0x9dba5c), f) }); }
  return b.done();
}

/** The tall narrow araucaria in front of the cathedral. */
function pine(b: Build, q: Quality, at: V3, H: number) {
  const r = rand(31), n = { high: 44, medium: 32, low: 22 }[q], per = q === "low" ? 6 : 8;
  b.tube([add(at, [0, -0.1, 0]), add(at, [0, 0.6, 0]), add(at, [0.1, H * 0.5, 0]), add(at, [0.05, H * 0.97, 0])], [0.42, 0.28, 0.17, 0.03], 8, "bark", col(0x6a5a4a));
  for (let i = 0; i < n; i++) {
    const f = i / (n - 1), y = 1.7 + f * (H - 1.9), len = (0.4 + 2 * Math.pow(1 - f, 0.7)) * (f < 0.08 ? 0.7 : 1);
    for (let k = 0; k < per; k++) {
      const yaw = i * 1.1 + (k / per) * 6.283 + (r() - 0.5) * 0.5, l = len * (0.72 + r() * 0.45), c = mul(mix(col(0x46632c), col(0x8fae50), 0.25 + f * 0.45 + r() * 0.3), 1);
      for (const fold of [0.1, 1.1]) b.frond({ at: add(at, [0.08, y + r() * 0.25, 0]), yaw, pitch: 0.1 + r() * 0.2 + f * 0.6, droop: 1.05 - f * 1.3 + r() * 0.4, len: l, wid: 0.6 + 0.35 * (1 - f), segs: q === "high" ? 3 : 2, fold, cell: "pine", c0: mul(c, 0.6), c1: c, s: 0.6 });
    }
  }
}

/** Toborochi, the city's own tree: a bottle for a trunk and a cloud of pink flowers. */
function toborochi(b: Build, q: Quality, at: V3, k: number, seed: number) {
  const r = rand(seed), up = (x: number, y: number, z: number): V3 => add(at, [x * k, y * k, z * k]), lobes: { c: V3; r: number }[] = [], bark = col(0x8a8a68);
  b.tube([up(0, -0.1, 0), up(0, 0.35, 0), up(0.03, 1.1, 0), up(0.06, 1.9, 0), up(0.1, 2.7, 0), up(0.1, 3.4, 0)], [0.5, 0.46, 0.66, 0.6, 0.32, 0.2].map((v) => v * k), HIGH(q) ? 12 : 8, "bark", bark, col(0x94906c));
  for (let i = 0; i < 7; i++) { const a = i * 2.4 + r(), d = i === 6 ? 0.2 : 1.35 + r() * 0.5, y = i === 6 ? 6 : 4.5 + r() * 0.9; lobes.push({ c: up(Math.cos(a) * d, y, Math.sin(a) * d), r: (0.95 + r() * 0.25) * k }); b.tube([up(0.1, 3, 0), up(Math.cos(a) * d * 0.55, 3.2 + (y - 3.2) * 0.5, Math.sin(a) * d * 0.55), up(Math.cos(a) * d, y, Math.sin(a) * d)], [0.16 * k, 0.09 * k, 0.03 * k], 5, "bark", bark); }
  const n = { high: 1, medium: 0.6, low: 0.35 }[q], big = 1 / Math.sqrt(n), mid = up(0, 4.4, 0);
  crown(b, r, lobes, mid, { cards: 150 * n, size: 0.95 * k * big, dark: col(0x4d6a2c), light: col(0x86a848), heart: 0.55, detail: 0, y0: at[1] + 3.6 * k, y1: at[1] + 6.8 * k });
  crown(b, r, lobes.map((l) => ({ c: l.c, r: l.r * 1.12 })), mid, { cards: 400 * n, size: 0.85 * k * big, dark: col(0xc4467c), light: col(0xffa3c4), heart: 0, detail: 0, cell: "bloom", y0: at[1] + 3.6 * k, y1: at[1] + 6.8 * k });
}

/** Clipped hedge: a soft-shouldered bar from a to b. */
function hedge(b: Build, r: () => number, x0: number, z0: number, x1: number, z1: number, step: number) {
  const len = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.round(len / step)), d: V3 = [(x1 - x0) / len, 0, (z1 - z0) / len], s: V3 = [-d[2], 0, d[0]];
  const ring: [number, number, number, number][] = [[-0.27, -0.03, -1, 0], [-0.29, 0.34, -1, 0.25], [-0.2, 0.47, -0.5, 1], [0.2, 0.47, 0.5, 1], [0.29, 0.34, 1, 0.25], [0.27, -0.03, 1, 0]], first = b.s.length, c = col(0x5d8636);
  const row = (k: number, sc: number, end: number, u: number) => ring.forEach(([w, h, nw, nh], j) => { const g = 1 + (r() - 0.5) * 0.09; b.v([x0 + d[0] * len * k + s[0] * w * sc * g, Math.max(h * (sc < 1 ? 0.85 : 1) * g, -0.05), z0 + d[2] * len * k + s[2] * w * sc * g], unit([s[0] * nw + d[0] * end, nh, s[2] * nw + d[2] * end]), "hedge", u, j / 5, mul(c, (0.45 + h * 1.15) * (0.9 + r() * 0.2))); });
  const wave = (i: number) => { const e = step > 0.8 ? 2 : 4; return Math.abs((((i % (2 * e)) + 2 * e) % (2 * e)) / e - 1); }; // the picture runs back and forth along the hedge
  row(0, 0.6, -1, 0.9); for (let i = 0; i <= n; i++) row((0.08 + (len - 0.16) * i / n) / len, 1, 0, wave(i)); row(1, 0.6, 1, wave(n + 0.4));
  for (let i = 0; i < n + 2; i++) for (let j = 0; j < 5; j++) { const a = first + i * 6 + j; b.quad(a, a + 1, a + 7, a + 6); }
  for (const e of [first, first + (n + 2) * 6]) { b.quad(e, e + 1, e + 4, e + 5); b.quad(e + 1, e + 2, e + 3, e + 4); }
}

/** Low plants of the understorey, each about 1 across. */
function fern(q: Quality) { const b = new Build(), r = rand(3), n = q === "high" ? 11 : 7; for (let i = 0; i < n; i++) b.frond({ at: [0, 0.02, 0], yaw: i * 2.4 + r(), pitch: 1.2 - r() * 0.5, droop: 1.5 + r() * 0.4, len: 0.75 + r() * 0.25, wid: 0.3, segs: q === "high" ? 4 : 3, fold: 0.25, cell: "frond", c0: col(0x4c7a2c), c1: col(0x8fbb4e), s: 0.3 }); return b.done(); }
function broadleaf(q: Quality) { const b = new Build(), r = rand(4), n = q === "high" ? 11 : 7; for (let i = 0; i < n; i++) b.frond({ at: [0, 0, 0], yaw: i * 2.4 + r() * 0.6, pitch: 1.45 - (1 - i / n) * 0.75, droop: 1.1 + r() * 0.5, len: 0.8 + r() * 0.35, wid: 0.36, segs: 3, fold: -0.35, cell: "leaf", c0: col(0x3e6b2a), c1: col(0x7fae48), s: 0.3 }); return b.done(); }
function shrub(q: Quality) { const b = new Build(); crown(b, rand(6), [{ c: [0, 0.32, 0], r: 0.44 }, { c: [0.26, 0.24, 0.12], r: 0.32 }, { c: [-0.2, 0.24, -0.2], r: 0.33 }], [0, 0, 0], { cards: q === "high" ? 42 : 24, size: q === "high" ? 0.42 : 0.52, dark: col(0x3a5a22), light: col(0x86ac48), detail: 0, y0: 0, y1: 0.7 }); return b.done(); }
/** Blossom over leaves; the instance colour paints only the flowers (see the shader). */
function flowers(q: Quality) {
  const b = new Build(), r = rand(8), n = q === "high" ? 9 : 5;
  for (let i = 0; i < n; i++) { const a = i * 2.4, d = 0.13 + (i / n) * 0.2; b.card([Math.cos(a) * d, 0.12, Math.sin(a) * d], unit([Math.cos(a), 1, Math.sin(a)]), r() * 6, 0.42, "spray", [0, 1, 0], col(0x5d8a34), -1); }
  for (let i = 0; i < n; i++) { const a = i * 2.4 + 1, d = (i / n) * 0.34; b.card([Math.cos(a) * d, 0.27 - d * 0.25, Math.sin(a) * d], unit([Math.cos(a) * 0.8, 1, Math.sin(a) * 0.8]), r() * 6, q === "high" ? 0.25 : 0.32, "bloom", [0, 1, 0], [1, 1, 1], 0.15); }
  return b.done();
}

export function buildFlora(ctx: Ctx): THREE.Group {
  const q = ctx.quality, group = new THREE.Group(), r = rand(2409), fine = HIGH(q); group.name = "flora";
  const size = q === "low" ? 512 : 1024;
  const mat = new THREE.MeshStandardMaterial({ map: atlas(size), alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.82, vertexColors: true, envMapIntensity: 0.75 });
  mat.onBeforeCompile = (s) => {
    s.uniforms.uT = ctx.time;
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute float aS; uniform float uT;").replace("#include <color_vertex>", `#include <color_vertex>
      #ifdef USE_INSTANCING_COLOR
        if (aS < 0.0) vColor.rgb = color.rgb; // leaves around flowers keep their own green
      #endif`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>
      #ifdef USE_INSTANCING
        vec3 wp = (instanceMatrix * vec4(position, 1.0)).xyz;
      #else
        vec3 wp = position;
      #endif
      float soft = max(aS, 0.0), tall = position.y * position.y * 0.0011, gust = 0.65 + 0.35 * sin(uT * 0.37 + wp.x * 0.09);
      transformed.x += gust * (tall * sin(uT * 0.9 + wp.x * 0.2) + soft * 0.07 * sin(uT * 2.1 + wp.x * 1.3 + wp.y));
      transformed.z += gust * tall * cos(uT * 0.8 + wp.z * 0.2);
      transformed.y += gust * soft * 0.09 * sin(uT * 1.7 + wp.z * 1.1 + wp.x);`);
    s.fragmentShader = s.fragmentShader
      // Keep the leaves' coverage as the texture shrinks, so crowns don't thin out far away.
      .replace("#include <alphatest_fragment>", `{ vec2 tx = vMapUv * ${size}.0; diffuseColor.a *= 1.0 + 0.17 * max(0.0, 0.5 * log2(max(dot(dFdx(tx), dFdx(tx)), dot(dFdy(tx), dFdy(tx))))); }\n#include <alphatest_fragment>`)
      // Leaves are lit like the crown they belong to, whichever side faces us.
      .replace("#include <normal_fragment_begin>", "#include <normal_fragment_begin>\nnormal = normalize(vNormal);")
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * 0.07;");
  };

  type At = { x: number; z: number; s: number; a: number; y?: number; w?: number; c?: THREE.Color };
  const m4 = new THREE.Matrix4(), quat = new THREE.Quaternion(), pos = new THREE.Vector3(), scl = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0);
  const spread = (name: string, geo: THREE.BufferGeometry, at: At[], shadow: boolean) => {
    if (!at.length) return;
    const inst = new THREE.InstancedMesh(geo, mat, at.length); inst.name = name; inst.castShadow = shadow; inst.receiveShadow = true;
    at.forEach((p, i) => { inst.setMatrixAt(i, m4.compose(pos.set(p.x, p.y ?? BED, p.z), quat.setFromAxisAngle(Y, p.a), scl.set(p.s * (p.w ?? 1), p.s, p.s * (p.w ?? 1)))); if (p.c) inst.setColorAt(i, p.c); });
    group.add(inst);
  };
  const green = (l = 0.82, d = 0.22) => new THREE.Color(l + (r() - 0.35) * d * 1.5, l + (r() - 0.3) * d, l - r() * d);
  const gap = (x: number, z: number, m: number) => { for (let k = 0; k < 8; k++) if (region(x + Math.cos(k * 0.785) * m, z + Math.sin(k * 0.785) * m) !== "garden") return false; return region(x, z) === "garden"; };

  // Would a crown hide a station from the home camera, or from where it swings to?
  const eyes = [-25, -12, 0, 12, 25].map((d) => { const a = Math.atan2(5 - 5.5, 34 + 2) + (d * Math.PI) / 180, l = Math.hypot(0.5, 36); return [5.5 + Math.sin(a) * l, 16, -2 + Math.cos(a) * l]; });
  const hides = (x: number, z: number, rad: number, low: number, high: number) => eyes.some((e) => ALL_PADS.some((p) => {
    for (let k = 0.3; k < 0.98; k += 0.01) { const y = e[1] + (0.6 - e[1]) * k; if (y > low && y < high && Math.hypot(e[0] + (p.x - e[0]) * k - x, e[2] + (p.z - e[2]) * k - z) < rad + 1.1) return true; }
    return false;
  }));

  const taken: { x: number; z: number; r: number }[] = [], free = (x: number, z: number, m: number) => taken.every((t) => Math.hypot(t.x - x, t.z - z) > t.r + m);
  const root = (x: number, z: number, rad: number, own: number) => { taken.push({ x, z, r: own }); ctx.nav.block(x, z, rad, rad, 0, true); };

  // One of a kind, and everything that follows the edges of the beds, in one mesh per side.
  const west = new Build(), east = new Build();
  for (const [x, z, k, seed] of [[-9.6, -13.8, 0.95, 12], [19.6, -6.2, 1, 14]]) if (region(x, z) === "garden") { toborochi(x < 0 ? west : east, q, [x, 0, z], k, seed); root(x, z, 0.65 * k, 2.3); }
  pine(east, q, [7, 0, -23.5], 15); ctx.nav.block(7, -23.5, 0.62);
  const planter = (b: Build, x: number, z: number, h: number, soil = true) => {
    const c = col(0xcfc4ae);
    for (const [w0, w1, y0, y1] of [[h, h, -0.02, 0.26], [h, h - 0.12, 0.26, 0.26], [h - 0.12, h - 0.12, 0.26, 0.16]]) for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2, d: V3 = [Math.cos(a), 0, Math.sin(a)], s: V3 = [-d[2], 0, d[0]], n: V3 = w0 !== w1 ? [0, 1, 0] : y1 > y0 ? d : mul(d, -1), P = (w: number, y: number, e: number): V3 => [x + d[0] * w + s[0] * w * e, y, z + d[2] * w + s[2] * w * e];
      b.quad(b.v(P(w0, y0, -1), n, "rings", 0.1, 0.03, c), b.v(P(w0, y0, 1), n, "rings", 0.5, 0.03, c), b.v(P(w1, y1, 1), n, "rings", 0.5, 0.045, c), b.v(P(w1, y1, -1), n, "rings", 0.1, 0.045, c));
    }
    if (soil) { const e = h - 0.12, g = col(0x54752f); b.quad(...([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => b.v([x + i * e, 0.2, z + j * e], [0, 1, 0], "hedge", 0.2 + i * 0.15, 0.2 + j * 0.15, g)) as [number, number, number, number])); }
  };
  planter(east, 7, -23.5, 0.62);

  const palms: At[] = [], dates: At[] = [], trees: At[][] = [[], []];
  for (const x of [-10, -6, 6, 10]) { palms.push({ x, z: -29, s: 1.02 + r() * 0.12, a: r() * 6, y: 0.05 }); planter(x < 0 ? west : east, x, -29, 0.5); ctx.nav.block(x, -29, 0.5); }
  // Palms in rows along the street sides and the walks
  const tryPalm = (list: At[], x: number, z: number, s: number, reach: number, top: number) => { if (!gap(x, z, 0.35) || !free(x, z, 0.9) || hides(x, z, reach * s, top * s - 2.2, top * s + 1.4)) return; list.push({ x, z, s, a: r() * 6, c: green(0.9, 0.15) }); root(x, z, 0.24, 0.7); };
  for (const x of [-21.6, 21.6]) for (const z of [-17, -12.6, -8.2, -1.4, 7.4, 12, 16.5]) if (x < 0 || z < 12) tryPalm(palms, x, z, 0.95 + r() * 0.25, 1.9, 7);
  for (const x of [-18, -14, 14, 18]) tryPalm(palms, x, -20.2, 0.95 + r() * 0.2, 1.9, 7);
  for (const [x, z] of [[-5.2, -19.4], [5.4, -13.8], [-5.4, -13.4], [-14.2, -0.8], [14.6, -0.6], [-13.4, 7.2], [18.4, 6.4], [-18.2, 6.6]]) tryPalm(dates, x, z, 0.85 + r() * 0.25, 2.2, 4.4);

  const goal = { high: 34, medium: 24, low: 12 }[q];
  for (let i = 0, n = 0; i < 6000 && n < goal; i++) {
    const x = (r() * 2 - 1) * 21, z = -20 + r() * 38, ax = Math.abs(x), wide = r() < 0.5 ? 0 : 1, s = (ax < 12 ? 0.68 : 0.82) + r() * 0.24;
    if (ax < 7.2 || (z > 5 && ax < 17.5) || (z > 11 && x > 0) || !gap(x, z, 0.7) || !free(x, z, 1.2) || hides(x, z, 3 * s, 2.4 * s, 7.1 * s)) continue;
    trees[wide].push({ x, z, s, a: r() * 6, w: 0.95 + r() * 0.2, c: green() }); root(x, z, 0.32, 1.75); n++;
  }
  spread("royal palms", royalPalm(q), palms, true); spread("date palms", datePalm(q), dates, true);
  spread("shade trees", shadeTree(q, 21, 2.75), trees[0], true); spread("wide trees", shadeTree(q, 42, 3.15), trees[1], true);

  // Hedges wherever a bed runs along one of the long walks
  const inBed = (x: number, z: number) => gap(x, z, 0.36) && ALL_PADS.every((p) => Math.hypot(p.x - x, p.z - z) > p.r + 1.4);
  const line = (fixed: number, alongX: boolean) => {
    let from: number | null = null;
    for (let t = -22.5; t <= 22.76; t += 0.25) {
      const x = alongX ? t : fixed, z = alongX ? fixed : t, ok = inBed(x, z) && free(x, z, -0.2);
      if (ok) from ??= t;
      else if (from !== null) { const to = t - 0.25; if (to - from > 1.4) { const mid = (from + to) / 2, half = (to - from) / 2; ctx.nav.solid(alongX ? mid : fixed, alongX ? fixed : mid, alongX ? half : 0.27, alongX ? 0.27 : half); hedge((alongX ? (from + to) / 2 : fixed) < 0 ? west : east, r, alongX ? from : fixed, alongX ? fixed : from, alongX ? to : fixed, alongX ? fixed : to, fine ? 0.5 : 1.1); } from = null; }
    }
  };
  for (const s of [-1, 1]) { line(s * 3.62, false); line(s * 22.1, false); line(s * 20.6, true); line(3 + s * 2.42, true); }
  for (const [n, b] of [["west beds", west], ["east beds", east]] as const) { const m = new THREE.Mesh(b.done(), mat); m.name = n; m.castShadow = m.receiveShadow = true; group.add(m); }

  // Understorey: drifts of the same plant, thickest under the trees
  const beds = (n: number, s0: number, s1: number, own: number, tint: () => THREE.Color, near = 0): At[] => {
    const out: At[] = [];
    for (let i = 0; i < n * 30 && out.length < n; i++) {
      const cx = (r() * 2 - 1) * 21.4, cz = (r() * 2 - 1) * 20, c = tint();
      if (region(cx, cz) !== "garden" || (near && !taken.some((t) => Math.hypot(t.x - cx, t.z - cz) < near))) continue;
      for (let k = 0; k < 4 && out.length < n; k++) { const x = cx + (r() - 0.5) * 2.4, z = cz + (r() - 0.5) * 2.4, s = s0 + r() * (s1 - s0); if (Math.abs(x) < 4.3 || Math.abs(Math.abs(z - 3) - 2.4) < 0.7 || !gap(x, z, s * 0.62) || !free(x, z, -0.9) || out.some((o) => Math.hypot(o.x - x, o.z - z) < own)) continue; out.push({ x, z, s, a: r() * 6, c }); }
    }
    return out;
  };
  const k = D[q], reds = [0xd8262c, 0xf0b51c, 0xf06a9a, 0xe8501e, 0xf4ead8, 0xd8262c];
  spread("ferns", fern(q), beds(Math.round(170 * k), 0.7, 1.05, 0.55, () => green(0.95), 3.2), false);
  spread("broad leaves", broadleaf(q), beds(Math.round(130 * k), 0.6, 0.95, 0.6, () => r() < 0.22 ? new THREE.Color(1.5, 0.5, 0.42) : green(0.95), 4), false);
  spread("shrubs", shrub(q), beds(Math.round(130 * k), 0.7, 1.15, 0.7, () => green(0.95, 0.3)), fine);
  spread("flowers", flowers(q), beds(Math.round(420 * k), 0.75, 1.2, 0.36, () => new THREE.Color(reds[Math.floor(r() * reds.length)])), false);

  if (fine) {
    const b = new Build();
    for (let i = 0; i < 2; i++) { const a = i * 1.7, x = Math.cos(a) * 0.035, z = Math.sin(a) * 0.035, n: V3 = [0, 1, 0]; b.i.push(b.v([-x, -0.01, -z], n, "hedge", 0.5, 0.5, [0.12, 0.2, 0.04]), b.v([x, -0.01, z], n, "hedge", 0.51, 0.5, [0.12, 0.2, 0.04]), b.v([z * 1.4, 0.15 - i * 0.03, x * 1.6], n, "hedge", 0.505, 0.51, [0.28, 0.42, 0.1], 0.12)); }
    const tufts: At[] = [];
    for (let i = 0; i < 90000 && tufts.length < 20000; i++) { const x = (r() * 2 - 1) * 22.4, z = (r() * 2 - 1) * 21; if (gap(x, z, 0.3)) tufts.push({ x, z, s: 0.7 + r() * 0.8, a: r() * 6, c: green(1, 0.3) }); }
    spread("grass", b.done(), tufts, false);
  }
  return group;
}
