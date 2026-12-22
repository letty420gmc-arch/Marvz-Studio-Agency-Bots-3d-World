/** Everything around the square except the cathedral: palace, arcades, colonial rows, and the city behind them.
 *  All of it shares one material and one trim sheet (horizontal strips that repeat along u), merged into a few chunks. */
import * as THREE from "three";
import { FACADE, rand, type Ctx } from "./layout";

// ---------------------------------------------------------------- trim sheet: strip = [top px, height px]
const S = 1024;
type Strip = [number, number];
const UP: Strip = [0, 196], SHOP: Strip = [200, 196], CITY_G: Strip = [400, 76], CITY_U: Strip = [480, 76], MODERN: Strip = [560, 60], BALCONY: Strip = [624, 60],
  TILE: Strip = [688, 120], METAL: Strip = [814, 54], PLASTER: Strip = [872, 76], BALUSTER: Strip = [952, 68];
const TILE_U = 19, TILE_V = 2.4; // world size of one repeat of the roof strip

function sheet(high: boolean) {
  const make = (fill: string) => { const c = document.createElement("canvas"); c.width = c.height = S; const g = c.getContext("2d")!; g.fillStyle = fill; g.fillRect(0, 0, S, S); return g; };
  const c = make("#efe9dc"), r = make("rgb(230,230,230)"), h = make("rgb(128,128,128)"), rnd = rand(77);
  const box = (x: number, y: number, w: number, d: number, col: string, rough = 0.9, height = 0.5) => {
    c.fillStyle = col; c.fillRect(x, y, w, d);
    r.fillStyle = `rgb(0,${rough * 255 | 0},0)`; r.fillRect(x, y, w, d);
    h.fillStyle = `rgb(${height * 255 | 0},0,0)`; h.fillRect(x, y, w, d);
  };
  const shade = (x: number, y: number, w: number, d: number, a: number, light = false) => { c.fillStyle = light ? `rgba(255,255,255,${a})` : `rgba(40,28,20,${a})`; c.fillRect(x, y, w, d); };
  const plaster = ([y, d]: Strip) => {
    box(0, y - 2, S, d + 4, "#f6f2e8");
    for (let i = 0; i < 260; i++) shade(rnd() * S, y + rnd() * d, 4 + rnd() * 40, 1 + rnd() * 5, 0.012 + rnd() * 0.02, rnd() > 0.6);
    for (let i = 0; i < 60; i++) { const w = 1 + rnd() * 4; shade(rnd() * S, y, w, d * (0.15 + rnd() * 0.5), 0.02 + rnd() * 0.03); } // rain streaks
  };
  const glass = (x: number, y: number, w: number, d: number, nx: number, ny: number, frame = "#efe8da") => {
    box(x, y, w, d, "#2b3a44", 0.18, 0.2);
    const g = c.createLinearGradient(x, y, x + w * 0.6, y + d); g.addColorStop(0, "#5f7d8e"); g.addColorStop(0.5, "#2f414c"); g.addColorStop(1, "#1d262c"); c.fillStyle = g; c.fillRect(x, y, w, d);
    const t = Math.max(1, Math.round(w / 26));
    for (let i = 0; i <= nx; i++) box(x + (w - t) * i / nx, y, t, d, frame, 0.7, 0.45);
    for (let i = 0; i <= ny; i++) box(x, y + (d - t) * i / ny, w, t, frame, 0.7, 0.45);
  };
  const louvre = (x: number, y: number, w: number, d: number, col: string) => {
    box(x, y, w, d, col, 0.65, 0.65);
    for (let k = y + 5; k < y + d - 5; k += 5) { shade(x + 4, k, w - 8, 2, 0.35); shade(x + 4, k + 2, w - 8, 1, 0.12, true); }
    shade(x, y, 1, d, 0.4); shade(x + w - 1, y, 1, d, 0.4);
  };
  const panel = (x: number, y: number, w: number, d: number, col: string, n: number) => {
    box(x, y, w, d, col, 0.6, 0.35);
    for (let i = 0; i < 2; i++) for (let k = 0; k < n; k++) {
      const px = x + w / 2 * i + 6, py = y + d / n * k + 6, pw = w / 2 - 12, pd = d / n - 12;
      shade(px, py, pw, pd, 0.28); shade(px + 3, py + 3, pw - 4, pd - 4, 0.13, true);
    }
    shade(x + w / 2 - 1, y, 2, d, 0.6);
  };
  // upper-floor bays: tall french windows with shutters, surround and lintel
  plaster(UP);
  ["#6b4128", "#3f5a48", "#6b4128", "#55382a"].forEach((wood, i) => {
    const x = i * 256, y = UP[0];
    shade(x + 60, y + 24, 140, 172, 0.12); box(x + 64, y + 28, 128, 168, "#fffaf0", 0.85, 0.7);
    shade(x + 52, y + 26, 152, 6, 0.3); box(x + 52, y + 14, 152, 12, "#fffaf0", 0.85, 0.9);
    if (i % 2) { glass(x + 98, y + 42, 60, 154, 2, 5); louvre(x + 70, y + 40, 28, 156, wood); louvre(x + 158, y + 40, 28, 156, wood); }
    else { louvre(x + 78, y + 42, 50, 154, wood); louvre(x + 128, y + 42, 50, 154, wood); }
    shade(x + 72, y + 40, 112, 7, 0.4);
  });
  // ground-floor bays: arched doors and shop windows
  plaster(SHOP); box(0, SHOP[0] + 172, S, 24, "#cfc4b2", 0.9, 0.62);
  for (let i = 0; i < 4; i++) {
    const x = i * 256, y = SHOP[0], arch = i % 2 === 0;
    const l = x + 52, w = 152, top = y + (arch ? 86 : 44);
    if (arch) {
      for (const [k, rad, col] of [[0, 88, "#fffaf0"], [1, 76, "#241811"]] as const) for (const g of [c, h]) { g.fillStyle = g === h ? (k ? "rgb(50,0,0)" : "rgb(185,0,0)") : col; g.beginPath(); g.arc(x + 128, y + 90, rad, Math.PI, 0); g.fill(); }
      box(l - 12, y + 90, 12, 106, "#fffaf0", 0.85, 0.72); box(l + w, y + 90, 12, 106, "#fffaf0", 0.85, 0.72);
      c.strokeStyle = "#7a5237"; c.lineWidth = 5; for (let a = 1; a < 6; a++) { c.beginPath(); c.moveTo(x + 128, y + 90); c.lineTo(x + 128 - Math.cos(a * Math.PI / 6) * 74, y + 90 - Math.sin(a * Math.PI / 6) * 74); c.stroke(); }
      if (i) panel(l, y + 92, w, 104, "#7a4a2b", 3);
      else { glass(l, y + 92, w, 104, 4, 2, "#6b4429"); panel(l + 50, y + 92, 54, 104, "#7a4a2b", 2); }
    } else {
      box(l - 10, top - 10, w + 20, 162, "#fffaf0", 0.85, 0.72); box(l, top, w, 152, "#2a1c13", 0.3, 0.2);
      const g = c.createLinearGradient(0, top, 0, y + 196); g.addColorStop(0, "#e2a75a"); g.addColorStop(0.5, "#8a5a30"); g.addColorStop(1, "#38261a"); c.fillStyle = g; c.fillRect(l + 4, top + 4, w - 8, 146);
      const goods = ["#b8452f", "#d9b23e", "#3d6d7c", "#efe0c4", "#51753f"];
      for (let k = 0; k < 26; k++) { c.fillStyle = goods[k % 5]; const s = 6 + rnd() * 9; c.fillRect(l + 8 + rnd() * (w - 26), top + 40 + 34 * (k % 3) - s + 24, s, s); }
      for (const k of [0, 1, 2, 3]) box(l + (w - 5) * k / 3, top, 5, 152, "#5c3a25", 0.6, 0.5);
      box(l, top + 28, w, 5, "#5c3a25", 0.6, 0.5); box(l, top + 134, w, 18, "#6f4429", 0.6, 0.5);
      shade(l, top, w, 10, 0.5);
    }
  }
  // city: eight small bays per repeat
  plaster(CITY_G); box(0, CITY_G[0] + 66, S, 12, "#b9ab98", 0.9, 0.55);
  for (let i = 0; i < 8; i++) {
    const x = i * 128, y = CITY_G[0];
    if (i % 3 === 0) { box(x + 36, y + 16, 48, 60, "#e4d9c6"); panel(x + 41, y + 21, 38, 55, ["#7a4a2b", "#465a4a", "#5a3a28"][i / 3], 2); }
    else if (i % 3 === 1) { box(x + 32, y + 18, 62, 42, "#fffaf0"); glass(x + 37, y + 22, 52, 34, 2, 2); shade(x + 37, y + 22, 52, 4, 0.4); }
    else { box(x + 20, y + 14, 88, 62, "#4a3a30", 0.5); for (let k = 0; k < 11; k++) shade(x + 22, y + 17 + k * 5.4, 84, 1.5, 0.22, true); }
  }
  plaster(CITY_U); shade(0, CITY_U[0] + 70, S, 4, 0.2);
  for (let i = 0; i < 8; i++) {
    const x = i * 128, y = CITY_U[0]; box(x + 34, y + 12, 58, 58, "#fffaf0", 0.9, 0.65);
    if (i % 2) glass(x + 40, y + 17, 46, 50, 2, 3); else { louvre(x + 40, y + 17, 23, 50, "#6b4128"); louvre(x + 63, y + 17, 23, 50, "#6b4128"); }
    shade(x + 34, y + 70, 58, 3, 0.25);
  }
  plaster(MODERN); box(0, MODERN[0] + 52, S, 10, "#dcd6ca");
  for (let i = 0; i < 16; i++) { glass(i * 64 + 7, MODERN[0] + 12, 50, 34, 2, 1, "#d8d8d4"); shade(i * 64 + 7, MODERN[0] + 12, 50, 5, 0.35); if (rnd() > 0.6) shade(i * 64 + 9, MODERN[0] + 15, 22, 28, 0.35, true); }
  plaster(BALCONY);
  for (let i = 0; i < 8; i++) { const x = i * 128, y = BALCONY[0]; box(x + 10, y + 8, 108, 52, "#3a2c25", 0.5, 0.2); glass(x + 18, y + 12, 60, 32, 3, 1); box(x + 10, y + 38, 108, 22, "#f2e6d4", 0.9, 0.7); shade(x + 10, y + 8, 108, 8, 0.4); }
  // roof tiles: 64 half-round columns
  for (let i = 0; i < 64; i++) for (let k = 0; k < 8; k++) {
    const x = i * 16, y = TILE[0] + k * 15, l = 58 + rnd() * 13, hue = 11 + rnd() * 9;
    box(x, k ? y : y - 3, 16, k ? 15 : 18, `hsl(${hue} 27% ${l - 22}%)`, 0.85, 0.15);
    for (const [o, w, dl, hh] of [[2, 12, -6, 0.5], [4, 8, 0, 0.75], [6, 3, 7, 0.9]] as const) box(x + o, y, w, 15, `hsl(${hue} 27% ${l + dl}%)`, 0.85, hh);
    shade(x + 2, y + 12, 12, 3, 0.2); if (rnd() < 0.09) shade(x + 2, y, 12, 13, 0.22);
  }
  box(0, METAL[0] - 3, S, METAL[1] + 6, "#d3d4d2", 0.6);
  for (let x = 0; x < S; x += 16) { shade(x, METAL[0] - 3, 3, METAL[1] + 6, 0.16); shade(x + 4, METAL[0] - 3, 3, METAL[1] + 6, 0.3, true); }
  for (let i = 0; i < 70; i++) shade(rnd() * S, METAL[0] + rnd() * METAL[1], 10 + rnd() * 60, 2 + rnd() * 8, 0.05);
  plaster(PLASTER);
  // balustrade: turned balusters in front of shade, 32 per repeat
  box(0, BALUSTER[0] - 2, S, BALUSTER[1] + 4, "#5e554b", 0.95, 0.1);
  for (let i = 0; i < 32; i++) for (const [o, w, y, d] of [[9, 14, 0, 6], [12, 8, 6, 14], [8, 16, 20, 22], [11, 10, 42, 14], [8, 16, 56, 12]]) { box(i * 32 + o, BALUSTER[0] + y, w, d, "#f8f4ea", 0.85, 0.8); shade(i * 32 + o + w - 4, BALUSTER[0] + y, 4, d, 0.16); }
  const tex = (g: CanvasRenderingContext2D, color = false) => { const t = new THREE.CanvasTexture(g.canvas); t.wrapS = THREE.RepeatWrapping; t.anisotropy = high ? 8 : 4; if (color) t.colorSpace = THREE.SRGBColorSpace; return t; };
  return { map: tex(c, true), roughnessMap: tex(r), bumpMap: high ? tex(h) : null };
}

// ---------------------------------------------------------------- mesh builder: local x along a façade, y up, z out of it
type V3 = [number, number, number];
type Tint = THREE.Color;
const tint = (hex: number) => new THREE.Color(hex);
const dim = (c: Tint, k: number) => c.clone().multiplyScalar(k);
class Mesher {
  pos: number[] = []; nor: number[] = []; uv: number[] = []; col: number[] = []; idx: number[] = [];
  private o = [0, 0, 0, 1]; // origin x, z; outward x, z
  /** Local origin at (x, z), façade looking towards (ox, oz). */
  at(x: number, z: number, ox = 0, oz = 1) { this.o = [x, z, ox, oz]; return this; }
  vert(p: V3, n: V3, u: number, v: number, c: Tint) {
    const [x, z, ox, oz] = this.o;
    this.pos.push(x + p[0] * oz + p[2] * ox, p[1], z - p[0] * ox + p[2] * oz);
    this.nor.push(n[0] * oz + n[2] * ox, n[1], -n[0] * ox + n[2] * oz);
    this.uv.push(u, v); this.col.push(c.r, c.g, c.b);
  }
  /** Counter-clockwise a b c d from the lower left; u in repeats of the sheet, v0..v1 inside the strip. */
  quad(a: V3, b: V3, c: V3, d: V3, s: Strip, u: [number, number, number, number], t: Tint, v0 = 0, v1 = 1, tTop = t) {
    const e = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], f = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    if (Math.hypot(f[0], f[1], f[2]) < 1e-5) { f[0] = c[0] - a[0]; f[1] = c[1] - a[1]; f[2] = c[2] - a[2]; }
    const n: V3 = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]], l = Math.hypot(...n) || 1; n[0] /= l; n[1] /= l; n[2] /= l;
    const y = (v: number) => 1 - (s[0] + 1.5 + (s[1] - 3) * (1 - v)) / S, i = this.pos.length / 3;
    this.vert(a, n, u[0], y(v0), t); this.vert(b, n, u[1], y(v0), t); this.vert(c, n, u[2], y(v1), tTop); this.vert(d, n, u[3], y(v1), tTop);
    this.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }
  /** Flat panel facing out at depth z. `u` = repeats along it. */
  wall(x0: number, x1: number, y0: number, y1: number, z: number, s: Strip, u: number, t: Tint, u0 = 0, tTop = t) { this.quad([x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z], s, [u0, u0 + u, u0 + u, u0], t, 0, 1, tTop); }
  /** Box with only the faces named (f b l r t u). */
  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, t: Tint, faces = "flrt", s = PLASTER) {
    const k = 1 / 12, ux: [number, number, number, number] = [x0 * k, x1 * k, x1 * k, x0 * k], uz: [number, number, number, number] = [z0 * k, z1 * k, z1 * k, z0 * k], v = Math.min(1, (y1 - y0) / 2), vz = Math.min(1, (z1 - z0) / 2);
    for (const f of faces) {
      if (f === "f") this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], s, ux, t, 0, v);
      else if (f === "b") this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], s, ux, t, 0, v);
      else if (f === "l") this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], s, uz, t, 0, v);
      else if (f === "r") this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], s, uz, t, 0, v);
      else if (f === "t") this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], s, ux, t, 0, vz);
      else this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], s, ux, dim(t, 0.6), 0, vz);
    }
  }
  /** Pitched plane from eave a→b up to ridge d→c, tiled in rows. */
  slope(a: V3, b: V3, c: V3, d: V3, s: Strip, t: Tint, coarse = false) {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), dir = [(b[0] - a[0]) / len, (b[1] - a[1]) / len, (b[2] - a[2]) / len];
    const rise = Math.hypot((c[0] + d[0] - a[0] - b[0]) / 2, (c[1] + d[1] - a[1] - b[1]) / 2, (c[2] + d[2] - a[2] - b[2]) / 2), rows = Math.max(1, Math.round(rise / TILE_V / (coarse ? 2 : 1)));
    const mix = (p: V3, q: V3, k: number): V3 => [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k, p[2] + (q[2] - p[2]) * k];
    const u = (p: V3) => ((p[0] - a[0]) * dir[0] + (p[1] - a[1]) * dir[1] + (p[2] - a[2]) * dir[2]) / TILE_U + a[0] * 0.13;
    for (let i = 0; i < rows; i++) {
      const p = mix(a, d, i / rows), q = mix(b, c, i / rows), r = mix(b, c, (i + 1) / rows), w = mix(a, d, (i + 1) / rows);
      this.quad(p, q, r, w, s, [u(p), u(q), u(r), u(w)], dim(t, 0.93 + 0.1 * ((i * 7) % 3) / 2));
    }
  }
  column(x: number, y0: number, y1: number, z: number, r: number, seg: number, t: Tint) {
    const v = 1 - (PLASTER[0] + 4) / S, v0 = 1 - (PLASTER[0] + PLASTER[1] - 4) / S, i = this.pos.length / 3;
    for (let k = 0; k <= seg; k++) { const a = k / seg * Math.PI * 2, n: V3 = [Math.sin(a), 0, Math.cos(a)]; this.vert([x + n[0] * r, y0, z + n[2] * r], n, k / seg * 0.1, v0, t); this.vert([x + n[0] * r * 0.86, y1, z + n[2] * r * 0.86], n, k / seg * 0.1, v, t); }
    for (let k = 0; k < seg; k++) { const j = i + k * 2; this.idx.push(j, j + 2, j + 3, j, j + 3, j + 1); }
    this.box(x - r * 1.35, x + r * 1.35, y0, y0 + r * 0.7, z - r * 1.35, z + r * 1.35, t); this.box(x - r * 1.3, x + r * 1.3, y1 - r * 0.7, y1, z - r * 1.3, z + r * 1.3, t, "flru");
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2)); g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3)); g.setIndex(this.idx); return g;
  }
}

const WHITE = tint(0xf4f1ea), CREAM = tint(0xf1e4c6), TRIM = tint(0xffffff), STONE = tint(0xb9ae9f), RED = tint(0xe2806a), DARK = tint(0x8a6a64), WOOD = tint(0x6d4630);

export function buildBuildings(ctx: Ctx): THREE.Group {
  const out = new THREE.Group(), high = ctx.quality === "high", low = ctx.quality === "low";
  const arcSeg = high ? 14 : low ? 5 : 8, colSeg = high ? 12 : low ? 5 : 8;

  // ---------------------------------------------------------------- parts
  /** Row of real arches with thickness; the wall's face is at z. */
  const arches = (m: Mesher, x0: number, x1: number, n: number, y0: number, y1: number, z: number, t: Tint, pier = 0.42, thick = 0.55) => {
    const w = (x1 - x0) / n, r = w / 2 - pier, ry = Math.min(r, (y1 - y0) * 0.42), spring = y1 - 0.45 - ry, inner = dim(t, 0.72), u = 1 / 12;
    for (let i = 0; i < n; i++) {
      const a = x0 + i * w, c = a + w / 2, b = a + w;
      for (const [p, q] of [[a, c - r], [c + r, b]]) m.wall(p, q, y0, y1, z, PLASTER, (q - p) * u, dim(t, 0.93), p * u, t);
      m.quad([c - r, y0, z], [c - r, y0, z - thick], [c - r, spring, z - thick], [c - r, spring, z], PLASTER, [0, 0.05, 0.05, 0], inner);
      m.quad([c + r, y0, z - thick], [c + r, y0, z], [c + r, spring, z], [c + r, spring, z - thick], PLASTER, [0, 0.05, 0.05, 0], inner);
      for (let k = 0; k < arcSeg; k++) {
        const p = Math.PI * (1 - k / arcSeg), q = Math.PI * (1 - (k + 1) / arcSeg), px = c + Math.cos(p) * r, py = spring + Math.sin(p) * ry, qx = c + Math.cos(q) * r, qy = spring + Math.sin(q) * ry;
        m.quad([px, py, z], [qx, qy, z], [qx, y1, z], [px, y1, z], PLASTER, [px * u, qx * u, qx * u, px * u], t, 0.6, 1);
        m.quad([px, py, z - thick], [qx, qy, z - thick], [qx, qy, z], [px, py, z], PLASTER, [0, 0.05, 0.05, 0], inner);
        if (!low) { // archivolt
          const k2 = 1 + 0.2 / r, f = z + 0.07, P: V3 = [c + Math.cos(p) * r * k2, spring + Math.sin(p) * ry * k2, f], Q: V3 = [c + Math.cos(q) * r * k2, spring + Math.sin(q) * ry * k2, f];
          m.quad([px, py, f], [qx, qy, f], Q, P, PLASTER, [0, 0.03, 0.03, 0], TRIM, 0.6, 0.8);
          if (high) { m.quad(P, Q, [Q[0], Q[1], z], [P[0], P[1], z], PLASTER, [0, 0.03, 0.03, 0], TRIM, 0.6, 0.8); m.quad([px, py, z], [qx, qy, z], [qx, qy, f], [px, py, f], PLASTER, [0, 0.03, 0.03, 0], inner, 0.6, 0.8); }
        }
      }
      if (!low) m.box(c + r - 0.06, b, spring - 0.12, spring + 0.1, z, z + 0.12, TRIM, "fltu"), m.box(a, c - r + 0.06, spring - 0.12, spring + 0.1, z, z + 0.12, TRIM, "frtu");
      m.box(a, c - r + 0.04, y0, y0 + 0.5, z, z + 0.08, y0 > 1 ? TRIM : STONE, "frt"); m.box(c + r - 0.04, b, y0, y0 + 0.5, z, z + 0.08, y0 > 1 ? TRIM : STONE, "flt");
      if (high) m.box(c - 0.16, c + 0.16, spring + ry - 0.05, y1 - 0.12, z, z + 0.15, TRIM, "flru"); // keystone
    }
  };
  /** The shaded room behind an arcade: back wall with doors, ceiling, floor, ends. */
  const recess = (m: Mesher, x0: number, x1: number, n: number, y0: number, y1: number, z: number, depth: number, s: Strip, t: Tint) => {
    const b = z - depth, k = dim(t, 0.62);
    m.wall(x0, x1, y0, y1, b, s, n / 4, k, 0, dim(t, 0.42));
    m.quad([x0, y1, b], [x1, y1, b], [x1, y1, z], [x0, y1, z], PLASTER, [0, n / 4, n / 4, 0], dim(t, 0.4));
    m.quad([x0, y0, z], [x1, y0, z], [x1, y0, b], [x0, y0, b], PLASTER, [0, n / 4, n / 4, 0], dim(tint(0xc08a66), 0.8));
    m.quad([x0, y0, z], [x0, y0, b], [x0, y1, b], [x0, y1, z], PLASTER, [0, 0.2, 0.2, 0], k); m.quad([x1, y0, b], [x1, y0, z], [x1, y1, z], [x1, y1, b], PLASTER, [0, 0.2, 0.2, 0], k);
  };
  const cornice = (m: Mesher, x0: number, x1: number, y: number, z: number, k = 1, t = TRIM, ends = "lr") => {
    m.box(x0 - 0.1 * k, x1 + 0.1 * k, y - 0.42 * k, y - 0.2 * k, z - 0.2, z + 0.12 * k, t, "fu" + ends); m.box(x0 - 0.3 * k, x1 + 0.3 * k, y - 0.2 * k, y, z - 0.2, z + 0.34 * k, t, "fut" + ends);
    if (high) for (let x = x0 + 0.15, n = Math.floor((x1 - x0) / 0.55), i = 0; i < n; i++) m.box(x + i * 0.55, x + i * 0.55 + 0.22, y - 0.36 * k, y - 0.2 * k, z + 0.1 * k, z + 0.27 * k, t, "flr"); // dentils
  };
  const rail = (m: Mesher, x0: number, x1: number, y: number, z: number, h = 0.95) => {
    m.wall(x0, x1, y + 0.08, y + h - 0.12, z, BALUSTER, (x1 - x0) / 9, TRIM); m.quad([x1, y, z - 0.12], [x0, y, z - 0.12], [x0, y + h, z - 0.12], [x1, y + h, z - 0.12], BALUSTER, [0, (x1 - x0) / 9, (x1 - x0) / 9, 0], TRIM);
    m.box(x0, x1, y + h - 0.12, y + h, z - 0.18, z + 0.07, TRIM, "fbtlru"); m.box(x0, x1, y, y + 0.1, z - 0.15, z + 0.05, TRIM, "ft");
  };
  /** Upper gallery: columns with a straight beam and balustrades between them. */
  const loggia = (m: Mesher, x0: number, x1: number, n: number, y0: number, y1: number, z: number, t: Tint, r = 0.17) => {
    const w = (x1 - x0) / n, c = z - 0.25;
    for (let i = 0; i <= n; i++) { const x = x0 + i * w + (i ? (i === n ? -r * 1.4 : 0) : r * 1.4); m.box(x - 0.24, x + 0.24, y0, y0 + 0.95, c - 0.24, c + 0.24, t, "flrtb"); m.column(x, y0 + 0.95, y1 - 0.45, c, r, colSeg, t); if (i < n) rail(m, x0 + i * w + 0.2, x0 + (i + 1) * w - 0.2, y0, z - 0.18); }
    m.box(x0, x1, y1 - 0.45, y1, z - 0.5, z, t, "fub");
  };
  /** Tiled roof over local x0..x1, z back..front. hip: sloped ends, otherwise gables. */
  const roof = (m: Mesher, x0: number, x1: number, back: number, front: number, y: number, h: number, t: Tint, hip = true, over = 0.55, wallTint = WHITE, coarse = false) => {
    const a = x0 - over, b = x1 + over, f = front + over, k = back - over, d = f - k, w = b - a, H = y + h;
    if (w >= d) {
      const mid = (f + k) / 2, i = hip ? d / 2 : 0;
      m.slope([a, y, f], [b, y, f], [b - i, H, mid], [a + i, H, mid], TILE, t, coarse); m.slope([b, y, k], [a, y, k], [a + i, H, mid], [b - i, H, mid], TILE, t, coarse);
      if (hip) { m.slope([a, y, k], [a, y, f], [a + i, H, mid], [a + i, H, mid], TILE, t, coarse); m.slope([b, y, f], [b, y, k], [b - i, H, mid], [b - i, H, mid], TILE, t, coarse); }
      else for (const [x, p, q] of [[x0, k, f], [x1, f, k]]) m.quad([x, y, p], [x, y, q], [x, H - 0.05, mid], [x, H - 0.05, mid], PLASTER, [0, 0.6, 0.3, 0.3], wallTint);
      if (high && !coarse) m.box(a + i, b - i, H - 0.08, H + 0.12, mid - 0.16, mid + 0.16, dim(t, 0.8), "fbtlr", TILE);
    } else {
      const mid = (a + b) / 2, i = hip ? w / 2 : 0;
      m.slope([b, y, f], [b, y, k], [mid, H, k + i], [mid, H, f - i], TILE, t, coarse); m.slope([a, y, k], [a, y, f], [mid, H, f - i], [mid, H, k + i], TILE, t, coarse);
      if (hip) { m.slope([a, y, f], [b, y, f], [mid, H, f - i], [mid, H, f - i], TILE, t, coarse); m.slope([b, y, k], [a, y, k], [mid, H, k + i], [mid, H, k + i], TILE, t, coarse); }
      else for (const [z, p, q] of [[front, a, b], [back, b, a]]) m.quad([p, y, z], [q, y, z], [mid, H - 0.05, z], [mid, H - 0.05, z], PLASTER, [0, 0.6, 0.3, 0.3], wallTint);
      if (high && !coarse) m.box(mid - 0.16, mid + 0.16, H - 0.08, H + 0.12, k + i, f - i, dim(t, 0.8), "fbtlr", TILE);
    }
    if (!coarse) { m.quad([a, y, k], [b, y, k], [b, y, f], [a, y, f], PLASTER, [0, 1, 1, 0], dim(WOOD, 0.6)); m.box(a, b, y - 0.12, y + 0.02, k, f, dim(t, 0.6), "fblr"); }
  };
  /** Sides and back of a building, windowed, floor by floor. */
  const shell = (m: Mesher, x0: number, x1: number, back: number, front: number, floors: number[], t: Tint, faces = "lrb", strips: Strip[] = [CITY_G, CITY_U, CITY_U]) => {
    let y = 0;
    floors.forEach((h, i) => {
      const nz = Math.max(1, Math.round((front - back) / 2.7)) / 8, nx = Math.max(1, Math.round((x1 - x0) / 2.7)) / 8, s = strips[Math.min(i, strips.length - 1)], o = i * 0.375, Y = y + h;
      if (faces.includes("l")) m.quad([x0, y, back], [x0, y, front], [x0, Y, front], [x0, Y, back], s, [o, o + nz, o + nz, o], t);
      if (faces.includes("r")) m.quad([x1, y, front], [x1, y, back], [x1, Y, back], [x1, Y, front], s, [o, o + nz, o + nz, o], t);
      if (faces.includes("b")) m.quad([x1, y, back], [x0, y, back], [x0, Y, back], [x1, Y, back], s, [o, o + nx, o + nx, o], t);
      if (faces.includes("f")) m.wall(x0, x1, y, Y, front, s, nx, t, o);
      y = Y;
    });
  };
  /** A colonial street front without an arcade: painted bays plus real cornice, balconies and awnings. */
  const front = (m: Mesher, x0: number, x1: number, back: number, floors: number[], t: Tint, awning: number | null, roofTint: Tint, rise = 2.2, hip = false, u0 = 0) => {
    const n = Math.max(2, Math.round((x1 - x0) / 3.3)), w = (x1 - x0) / n, top = floors.reduce((a, b) => a + b, 0);
    m.wall(x0, x1, 0, floors[0], 0, SHOP, n / 4, t, u0 / 4); shell(m, x0, x1, back, 0, floors, t);
    let y = floors[0];
    for (let f = 1; f < floors.length; f++) {
      m.wall(x0, x1, y, y + floors[f], 0, UP, n / 4, t, (u0 + f) / 4); m.box(x0, x1, y - 0.14, y + 0.06, 0, 0.14, TRIM, "ftulr");
      if (f === 1 && !low) for (let i = 0; i < n; i++) { const c = x0 + (i + 0.5) * w; m.box(c - 1.05, c + 1.05, y - 0.02, y + 0.12, 0, 0.72, TRIM, "ftulr"); // iron balconies
        m.box(c - 1.02, c + 1.02, y + 0.92, y + 0.98, 0.64, 0.7, dim(WOOD, 0.3), "fbtu"); const bars = high ? 11 : 6; for (let k = 0; k <= bars; k++) { const bx = c - 1 + k * 2 / bars; m.box(bx - 0.018, bx + 0.018, y + 0.12, y + 0.92, 0.65, 0.69, dim(WOOD, 0.3), high ? "fblr" : "f"); }
        for (const s of [-1.02, 1.0]) m.box(c + s, c + s + 0.03, y + 0.92, y + 0.98, 0, 0.69, dim(WOOD, 0.3), "tlr"); }
      y += floors[f];
    }
    cornice(m, x0 + 0.05, x1 - 0.05, top, 0);
    for (const x of [x0, x1 - 0.35]) m.box(x, x + 0.35, 0, top - 0.4, 0, 0.1, TRIM, "flr");
    if (awning !== null) for (let i = 0; i < n; i++) if ((i + u0) % 2 === 1) { // sloping cloth with a valance
      const a = x0 + i * w + w * 0.14, b = x0 + (i + 1) * w - w * 0.14, h = floors[0] * 0.8, c = tint(awning), st = low ? 1 : 6;
      for (let k = 0; k < st; k++) { const p = a + (b - a) * k / st, q = a + (b - a) * (k + 1) / st, s = k % 2 ? TRIM : c; m.quad([p, h - 0.65, 1.25], [q, h - 0.65, 1.25], [q, h, 0.02], [p, h, 0.02], PLASTER, [0, 0.05, 0.05, 0], s); m.wall(p, q, h - 0.88, h - 0.65, 1.25, PLASTER, 0.05, s); m.quad([q, h - 0.66, 1.24], [p, h - 0.66, 1.24], [p, h - 0.01, 0.02], [q, h - 0.01, 0.02], PLASTER, [0, 0.05, 0.05, 0], dim(s, 0.5)); }
    }
    roof(m, x0, x1, back, 0, top, rise, roofTint, hip, 0.4, t);
  };
  /** Two-storey arcade building: arches below, gallery above, tiled roof. Origin = front line. */
  const arcaded = (m: Mesher, x0: number, x1: number, back: number, n: number, y1: number, y2: number, t: Tint, roofTint: Tint, upperArches: boolean, depth = 2.6) => {
    recess(m, x0, x1, n, 0.14, y1 - 0.2, -0.1, depth, SHOP, t); arches(m, x0, x1, n, 0, y1 - 0.1, 0, t);
    recess(m, x0, x1, n, y1, y2 - 0.3, -0.1, depth, UP, t);
    if (upperArches) { arches(m, x0, x1, n, y1, y2, 0, t, 0.34, 0.4); for (let i = 0, w = (x1 - x0) / n; i < n; i++) rail(m, x0 + i * w + 0.32, x0 + (i + 1) * w - 0.32, y1, -0.1, 0.85); }
    else loggia(m, x0, x1, n, y1, y2, 0, t);
    m.box(x0, x1, y1 - 0.24, y1 + 0.04, 0, 0.2, TRIM, "ftulr"); shell(m, x0, x1, back, 0, [y1, y2 - y1], t);
    cornice(m, x0 + 0.05, x1 - 0.05, y2 + 0.3, 0); m.box(x0, x1, y2 - 0.1, y2 + 0.3, back, 0, t, "blr"); roof(m, x0, x1, back, -0.1, y2 + 0.3, (0.1 - back) * 0.2 + 0.4, roofTint, true, 0.5);
  };

  // ---------------------------------------------------------------- the palace and the north side
  const N = new Mesher();
  {
    const m = N.at(22, FACADE.north), L = 48, y1 = 4.3, y2 = 8, back = -12, mid0 = 20.4, mid1 = 30.6;
    m.box(0, L, 0, 0.14, -0.2, 0.5, STONE, "flrt");
    // closed end pavilions, as on the real one, with the arcades between
    for (const [a, b] of [[0, 4.8], [L - 4.8, L]]) {
      m.wall(a, b, 0, y1, 0.12, SHOP, 0.5, WHITE, 0.5); m.wall(a, b, y1, y2, 0.12, UP, 0.5, WHITE);
      for (const x of [a, b - 0.45]) m.box(x, x + 0.45, 0, y2, 0.12, 0.26, TRIM, "flr"); m.box(a, b, 0, y2, -2.7, 0.12, WHITE, a ? "l" : "r");
    }
    for (const [a, b, n] of [[4.8, mid0, 5], [mid1, L - 4.8, 4]] as const) { recess(m, a, b, n, 0.14, y1 - 0.2, -0.1, 2.6, SHOP, WHITE); arches(m, a, b, n, 0.1, y1 - 0.1, 0, WHITE); recess(m, a, b, n, y1, y2 - 0.3, -0.1, 2.6, UP, WHITE); loggia(m, a, b, n * 2, y1, y2, 0, WHITE); }
    // centre: portico stepping forward under the pediment
    recess(m, mid0, mid1, 3, 0.14, y1 - 0.2, 0.7, 3.4, SHOP, WHITE); arches(m, mid0, mid1, 3, 0.1, y1 - 0.1, 0.8, WHITE); recess(m, mid0, mid1, 3, y1, y2 - 0.3, 0.7, 3.4, UP, WHITE); loggia(m, mid0, mid1, 4, y1, y2, 0.8, WHITE, 0.24);
    m.box(mid0, mid1, 0, y1, -0.1, 0.8, WHITE, "lr"); m.box(mid0, mid1, y2 - 0.1, y2 + 0.8, -0.2, 0.8, WHITE, "flrt");
    m.box(0, L, y1 - 0.24, y1 + 0.05, 0, 0.3, TRIM, "ftulr"); m.box(mid0 - 0.1, mid1 + 0.1, y1 - 0.24, y1 + 0.05, 0.3, 1.02, TRIM, "ftulr");
    m.box(0, L, y2 - 0.1, y2 + 0.8, -0.2, 0.06, WHITE, "flrt"); cornice(m, 0, L, y2 + 0.8, 0.06); cornice(m, mid0, mid1, y2 + 0.8, 0.8);
    const y = y2 + 0.8, c = (mid0 + mid1) / 2, p = y + 2.1, f = 0.95, tri = (a: number, b: number, top: number, z: number, t: Tint) => m.quad([a, y, z], [b, y, z], [c, top, z], [c, top, z], PLASTER, [0, 0.8, 0.4, 0.4], t);
    tri(mid0, mid1, p - 0.2, f - 0.2, dim(WHITE, 0.9));
    for (const s of [-1, 1]) { // raking cornices and the little roof behind them
      const e = c + s * (c - mid0 + 0.45), A: V3 = [e, y, f + 0.25], B: V3 = [c, p, f + 0.25], th = 0.38, q = (a: V3, b: V3, d: V3, g: V3, t: Tint, st = PLASTER) => s < 0 ? m.quad(a, b, d, g, st, [0, 0.5, 0.5, 0], t) : m.quad(b, a, g, d, st, [0, 0.5, 0.5, 0], t);
      q(A, B, [B[0], B[1] + th, B[2]], [A[0], A[1] + th, A[2]], TRIM); q([A[0], A[1], f - 0.2], [B[0], B[1], f - 0.2], B, A, dim(TRIM, 0.7));
      q([A[0], A[1] + th, A[2]], [B[0], B[1] + th, B[2]], [B[0], B[1] + th, -4.5], [A[0], A[1] + th, -4.5], RED, TILE);
    }
    if (!low) { m.at(22 + c, FACADE.north); const z = f - 0.17, n = colSeg * 2; for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2, b = (i + 1) / n * Math.PI * 2; m.quad([0, y + 0.85, z + 0.06], [Math.cos(a) * 0.55, y + 0.85 + Math.sin(a) * 0.55, z], [Math.cos(b) * 0.55, y + 0.85 + Math.sin(b) * 0.55, z], [Math.cos(b) * 0.55, y + 0.85 + Math.sin(b) * 0.55, z], PLASTER, [0, 0.1, 0.1, 0.1], tint(0xd8c79a)); } m.at(22, FACADE.north); }
    shell(m, 0, L, back, 0.1, [y1, y2 - y1], WHITE, "lrb", [SHOP, UP]); m.box(0, L, y2 - 0.1, y2 + 0.8, back, 0, WHITE, "blr"); roof(m, 0, L, back, -0.25, y2 + 0.8, 2.7, RED, true, 0.1);
    // the long white arcade behind the palace, across the little park
    arcaded(N.at(57, -84, -1, 0), 0, 27, -11, low ? 7 : 9, 4.4, 8.4, WHITE, RED, true, 2.4);
    // corner house left of the cathedral, and its row up the street
    front(N.at(-52, FACADE.north), 0, 12.5, -12, [4, 3.4], CREAM, 0x9a3b2c, DARK, 2.4, false, 2); front(N, 12.5, 26, -12, [4.1, 3.8], WHITE, 0xa8432f, DARK, 2.6, true);
    front(N.at(-26, FACADE.north, 1, 0), 0.01, 12, -10, [4.1, 3.8], WHITE, null, DARK, 0.4, true, 1);
    front(N, 12, 24, -11, [3.9, 3.2], CREAM, 0x8d5a34, DARK, 2.2, false, 1); front(N, 24, 35, -11, [4.2], WHITE, null, RED, 2.3, false, 0); front(N, 35, 48, -11, [4, 3.6], WHITE, 0x9a3b2c, DARK, 2.3, false, 2);
  }

  // ---------------------------------------------------------------- west: terrace building, then colonial fronts. Local x runs from z=26 to z=-26
  const W = new Mesher();
  {
    const m = W.at(FACADE.west, 26, 1, 0), a = 28, b = 52, back = -18, h = [4.3, 7.9, 11.3], n = 7;
    recess(m, a, b, n, 0.14, h[0] - 0.2, -0.1, 2.6, SHOP, WHITE); arches(m, a, b, n, 0, h[0] - 0.1, 0, WHITE);
    recess(m, a, b, n, h[0], h[1] - 0.2, -0.1, 2.2, UP, WHITE); arches(m, a, b, n, h[0], h[1] - 0.1, 0, WHITE, 0.36, 0.4); for (let i = 0, w = (b - a) / n; i < n; i++) rail(m, a + i * w + 0.34, a + (i + 1) * w - 0.34, h[0], -0.1, 0.85);
    recess(m, a, b, n, h[1], h[2] - 0.3, -0.1, 2.2, UP, WHITE); loggia(m, a, b, n, h[1], h[2], 0, WHITE);
    for (const y of [h[0], h[1]]) m.box(a, b, y - 0.24, y + 0.04, 0, 0.22, TRIM, "ftulr");
    cornice(m, a + 0.05, b - 0.05, h[2] + 0.3, 0, 1.1); shell(m, a, b, back, 0, [h[0], h[1] - h[0], h[2] - h[1]], WHITE, "lrb", [SHOP, UP, UP]); m.box(a, b, h[2] - 0.05, h[2] + 0.3, back, 0, WHITE, "lrb");
    const y = h[2] + 0.3, brick = tint(0x9c6650), deck = tint(0xa9714e);
    rail(m, a + 0.1, b - 0.1, y, -0.15); for (let i = 0; i <= n; i++) { const x = a + 0.25 + i * (b - a - 0.5) / n; m.box(x - 0.22, x + 0.22, y, y + 1.1, -0.42, 0.02, TRIM, "fblrt"); }
    m.box(a, b, y - 0.1, y, -10.5, 0, deck, "t"); m.box(b - 0.25, b, y, y + 1, -10.5, -0.4, brick, "lrtb"); m.box(a, a + 0.25, y, y + 1.6, -10.5, -0.4, brick, "lrtb"); m.box(a, b, y, y + 2.7, back, -10.5, brick, "flrb");
    m.slope([a - 0.3, y + 2.55, -9.6], [b + 0.3, y + 2.55, -9.6], [b + 0.3, y + 3.3, back - 0.3], [a - 0.3, y + 3.3, back - 0.3], METAL, tint(0xdfe6ea)); m.quad([a - 0.3, y + 3.3, back - 0.3], [b + 0.3, y + 3.3, back - 0.3], [b + 0.3, y + 2.54, -9.6], [a - 0.3, y + 2.54, -9.6], METAL, [0, 1, 1, 0], dim(STONE, 0.5));
    for (let i = 0; i < 6; i++) m.wall(a + 2 + i * 3.6, a + 4.2 + i * 3.6, y, y + 2.2, -10.46, SHOP, 0.14, WHITE, 0.55 + 0.02);
    const cloth = [tint(0xffc21c), tint(0xffaa14), tint(0xf58a1a)], cols = low ? 5 : 8, seg = high ? 10 : low ? 4 : 7, r = low ? 1.5 : 1.22;
    for (let k = 0; k < 3; k++) for (let i = 0; i < cols; i++) { // parasols with their tables
      const x = a + 1.8 + i * (b - a - 3.6) / (cols - 1), z = -2 - k * 3.05, t = cloth[(i + k * 2) % 3], top = y + 2.75;
      for (let s = 0; s < seg; s++) { const p = s / seg * Math.PI * 2, q = (s + 1) / seg * Math.PI * 2, P: V3 = [x + Math.sin(p) * r, top - 0.6, z + Math.cos(p) * r], Q: V3 = [x + Math.sin(q) * r, top - 0.6, z + Math.cos(q) * r]; m.quad(P, Q, [x, top, z], [x, top, z], PLASTER, [0, 0.05, 0.02, 0.02], s % 2 && high ? dim(t, 0.9) : t); if (!low) m.quad([P[0], P[1] - 0.2, P[2]], [Q[0], Q[1] - 0.2, Q[2]], Q, P, PLASTER, [0, 0.05, 0.05, 0], dim(t, 0.85)); }
      if (low) continue;
      m.box(x - 0.04, x + 0.04, y, top - 0.1, z - 0.04, z + 0.04, TRIM, "flr"); m.box(x - 0.42, x + 0.42, y + 0.7, y + 0.76, z - 0.42, z + 0.42, WOOD, "flrt");
      for (const s of [-1, 1]) { m.box(x + s * 0.8 - 0.2, x + s * 0.8 + 0.2, y, y + 0.45, z - 0.2, z + 0.2, cloth[0], "flrt"); m.box(x + s * 0.98 - 0.03, x + s * 0.98 + 0.03, y + 0.45, y + 0.9, z - 0.2, z + 0.2, cloth[0], "flrt"); }
    }
    front(m, 0, 9.2, -14, [4.1, 3.6], CREAM, 0x7c3a2a, RED, 2.6, false, 0); arcaded(m, 9.2, 28, -14, 6, 4.2, 8, WHITE, RED, false);
  }

  // ---------------------------------------------------------------- east: white arcades. Local x runs from z=-26 to z=26
  const E = new Mesher();
  {
    const m = E.at(FACADE.east, -26, -1, 0);
    arcaded(m, 0, 21, -14, 7, 4.3, 8.3, WHITE, RED, true); front(m, 21, 31, -14, [4, 3.5], tint(0xeed9ae), 0x9a3b2c, DARK, 2.5, false, 1); arcaded(m, 31, 52, -14, 7, 4.2, 8, WHITE, RED, false);
  }

  // ---------------------------------------------------------------- south: low houses with timber galleries, under 6 high. Local x runs from x=27 to x=-27
  const Z = new Mesher();
  {
    const m = Z.at(27, 46, 0, -1); let x = 0;
    [[14, 0], [12, 1], [15, 0], [13, 1]].forEach(([w, s], i) => {
      const t = [WHITE, tint(0xf0d9a4), CREAM, WHITE][i], r = i % 2 ? DARK : RED, n = Math.round(w / 3.2), y = 3.5 + s * 0.2;
      m.wall(x, x + w, 0, y, 0, SHOP, n / 4, t, i / 4); shell(m, x, x + w, -11, 0, [y], t); cornice(m, x + 0.05, x + w - 0.05, y, 0, 0.8); roof(m, x, x + w, -11, 0, y, 2.1, r, false, 0.35, t);
      m.slope([x + 0.1, y - 0.75, 2.2], [x + w - 0.1, y - 0.75, 2.2], [x + w - 0.1, y - 0.3, 0.05], [x + 0.1, y - 0.3, 0.05], TILE, r); m.quad([x + w - 0.1, y - 0.78, 2.2], [x + 0.1, y - 0.78, 2.2], [x + 0.1, y - 0.33, 0.05], [x + w - 0.1, y - 0.33, 0.05], PLASTER, [0, 1, 1, 0], dim(WOOD, 0.6));
      m.box(x + 0.1, x + w - 0.1, y - 0.95, y - 0.76, 1.95, 2.1, WOOD, "fublr"); for (let k = 0; k <= n; k++) { const p = x + 0.25 + k * (w - 0.5) / n; m.box(p - 0.09, p + 0.09, 0, y - 0.9, 1.93, 2.11, WOOD, "fblr"); }
      x += w;
    });
  }

  // ---------------------------------------------------------------- the city: plain merged houses, one chunk per side
  const rnd = rand(4711), trees: [number, number, number][] = [], grow = low ? 1.75 : high ? 1 : 1.25;
  const cityN = new Mesher(), cityS = new Mesher(), cityW = new Mesher(), cityE = new Mesher();
  const walls = [0xf6f2e8, 0xf6f2e8, 0xefe2c4, 0xe9e4da, 0xf0cf9a, 0xe0b79a, 0xd9dcd6, 0xffffff].map(tint), roofs = [0xe2806a, 0xd0705a, 0xb8685a, 0x9c6e64, 0x856a66, 0xea9a80].map(tint), pales = [0xe8e4da, 0xcfd4d6, 0xb8b6ae, 0xf4f0e6].map(tint);
  const pick = <T>(a: T[]) => a[Math.floor(rnd() * a.length)];
  const block = (m: Mesher, x0: number, z0: number, x1: number, z1: number, maxFloors = 4) => {
    const w = x1 - x0, d = z1 - z0, far = Math.hypot((x0 + x1) / 2, (z0 + z1) / 2) / 130, size = (13 + rnd() * 9) * grow * Math.max(1, Math.min(1.35, far));
    if (Math.max(w, d) > size) { const k = 0.38 + rnd() * 0.24; if (w > d) { block(m, x0, z0, x0 + w * k, z1, maxFloors); block(m, x0 + w * k, z0, x1, z1, maxFloors); } else { block(m, x0, z0, x1, z0 + d * k, maxFloors); block(m, x0, z0 + d * k, x1, z1, maxFloors); } return; }
    if (Math.min(w, d) < 3) return;
    if (rnd() < 0.13) { trees.push([(x0 + x1) / 2, (z0 + z1) / 2, 2.6 + rnd() * 2]); if (rnd() < 0.6) trees.push([x0 + 2, z0 + 2 + rnd() * (d - 3), 2 + rnd() * 1.6]); return; }
    const g = rnd() * 0.5, W2 = (w - g) / 2, D2 = (d - g) / 2, floors = Math.min(maxFloors, rnd() < 0.5 ? 1 : rnd() < 0.86 ? 2 : 3 + Math.floor(rnd() * 2)), modern = floors > 2, hs = Array.from({ length: floors }, (_, i) => i ? 3 : 3.5), top = floors * 3 + 0.5, t = pick(walls);
    m.at((x0 + x1) / 2, (z0 + z1) / 2); shell(m, -W2, W2, -D2, D2, hs, t, "flrb", modern ? [CITY_G, MODERN] : [CITY_G, CITY_U]);
    if (!modern && rnd() < 0.74) roof(m, -W2, W2, -D2, D2, top, Math.min(maxFloors === 1 ? 2.4 : 9, Math.min(W2, D2) * (0.32 + rnd() * 0.12)), pick(roofs), rnd() < 0.3, 0.25, t, true);
    else { // flat roof with a parapet and a stair head or tank
      m.box(-W2, W2, top, top + 0.5, -D2, D2, t, "flrb"); const p = pick(pales); m.quad([-W2, top + 0.2, D2], [W2, top + 0.2, D2], [W2, top + 0.2, -D2], [-W2, top + 0.2, -D2], METAL, [0, W2 / 8, W2 / 8, 0], p);
      if (rnd() < 0.5 && maxFloors > 1) { const a = (rnd() - 0.5) * W2, b = (rnd() - 0.5) * D2; m.box(a - 1.3, a + 1.3, top, top + 1.9, b - 1.2, b + 1.2, t, "flrbt"); }
    }
  };
  const END = low ? 210 : 275, xs = [36, 100, 164, 228].map((x) => [x, x + 56]), nw = [[-86, -26], [-150, -94], [-214, -158], [-278, -222]], ne = [[-20, 72], [80, 136], [144, 200], [208, 264]];
  // blocks touching the square, around the hand-made buildings
  block(cityN, -86, -86, -37.5, -50.5, 3); block(cityN, -86, -50, -52.5, -38.5, 2); block(cityN, -18, -86, 14, -78, 1); block(cityN, 68.5, -86, 72, -52, 2);
  block(cityW, -92, -26, -56, 26, 3); block(cityE, 52, -26, 92, 26, 3); block(cityS, -28, 58, 28, 86, 1); block(cityS, -92, 46, -36, 86, 1); block(cityS, 36, 46, 92, 86, 1);
  for (let i = 0; i < 9; i++) trees.push([26 + (i % 3) * 9 + rnd() * 4, -56 - Math.floor(i / 3) * 11 - rnd() * 4, 2.6 + rnd() * 1.6]); // the little park behind the palace
  for (const [z1, z0] of [[-94, -146], [-154, -206], [-214, -266]]) if (-z1 < END) for (const [a, b] of [...nw, ...ne]) if (Math.max(a, -b) < END) block(cityN, a, z0, b, z1, 5);
  for (const [z0, z1] of [[94, 146], [154, 206]]) if (z0 < END) for (const [a, b] of [[-28, 28], ...xs.flatMap(([a, b]) => [[a, b], [-b, -a]])]) if (Math.max(a, -b) < END - 60) block(cityS, a, z0, b, z1, 3);
  for (const [a, b] of xs) if (a < END) for (const s of [0, 1]) { const m = s ? cityW : cityE, x0 = s ? -b : a, x1 = s ? -a : b; if (a > 36) { block(m, x0, -26, x1, 26, 4); block(m, x0, 34, x1, 86, 3); } if (a === 100) block(m, x0, 34, x1, 60, 3); }
  for (const [a, b] of [...nw.slice(1), ...ne.slice(1)]) if (Math.max(a, -b) < END) block(a < 0 ? cityW : cityE, a, -86, b, -34, 4);
  // mid-rises towards the horizon
  const tower = (m: Mesher, x: number, z: number, w: number, d: number, n: number, s: Strip, t: Tint, band?: Tint) => {
    const H = 3.3 * n; m.at(x, z);
    for (let i = 0; i < n; i++) { const y = i * 3.3, a = w / 2, b = d / 2, u = Math.round(w / 3) / (s === MODERN ? 16 : 8), v = Math.round(d / 3) / (s === MODERN ? 16 : 8), Y = y + 3.3; m.wall(-a, a, y, Y, b, s, u, t); m.quad([a, y, b], [a, y, -b], [a, Y, -b], [a, Y, b], s, [0, v, v, 0], t); m.quad([-a, y, -b], [-a, y, b], [-a, Y, b], [-a, Y, -b], s, [0, v, v, 0], t); m.quad([a, y, -b], [-a, y, -b], [-a, Y, -b], [a, Y, -b], s, [0, u, u, 0], t); }
    m.box(-w / 2 - 0.2, w / 2 + 0.2, H, H + 0.9, -d / 2 - 0.2, d / 2 + 0.2, TRIM, "flrbt"); m.box(-w / 5, w / 5, H + 0.9, H + 4, -d / 5, d / 5, t, "flrbt");
    if (band) for (const k of [-0.5, 0.36]) m.box(w * k - 0.15, w * (k + 0.14) + 0.15, 0, H + 1.6, -d / 2 - 0.35, d / 2 + 0.35, band, "flrbt");
  };
  const BROWN = tint(0x8f6353), OCHRE = tint(0xc99a58);
  tower(cityN, -58, -152, 17, 14, 11, BALCONY, BROWN, OCHRE); tower(cityN, -40, -176, 13, 13, 9, MODERN, WHITE); tower(cityN, -8, -160, 22, 14, 7, MODERN, WHITE); tower(cityN, 60, -202, 14, 14, 12, MODERN, WHITE);
  tower(cityN, 96, -170, 16, 13, 8, BALCONY, CREAM); tower(cityN, -112, -190, 15, 14, 12, MODERN, WHITE, BROWN); tower(cityN, 34, -118, 16, 11, 3, MODERN, tint(0xa5564a)); tower(cityN, 128, -232, 16, 16, 14, BALCONY, WHITE);
  if (!low) { tower(cityN, -30, -236, 15, 14, 13, BALCONY, BROWN); tower(cityN, -165, -240, 17, 14, 14, MODERN, WHITE); tower(cityN, 22, -250, 18, 13, 11, MODERN, CREAM); tower(cityN, 78, -128, 15, 12, 5, MODERN, WHITE); }
  tower(cityW, -150, -60, 15, 15, 9, MODERN, WHITE); tower(cityW, -178, 20, 14, 14, 12, BALCONY, BROWN); tower(cityE, 152, -48, 15, 14, 10, BALCONY, WHITE); tower(cityE, 186, 12, 14, 16, 12, MODERN, WHITE, BROWN); tower(cityS, 60, 182, 15, 14, 10, MODERN, WHITE); tower(cityS, -90, 176, 14, 14, 11, BALCONY, BROWN);
  // parked cars up the street beside the cathedral
  if (!low) for (let i = 0; i < 9; i++) { const t = tint([0xe9e9e6, 0x9b2f2a, 0x3d6f96, 0x2a2d31, 0xc9c9c4][i * 3 % 5]), z = -43 - i * 5.2; cityN.at(-24.9, z, 1, 0); cityN.box(-1.9, 1.9, 0.25, 0.85, -0.8, 0.8, t, "flrbt", METAL); cityN.box(-1.1, 1, 0.85, 1.35, -0.68, 0.68, tint(0x20272c), "flrb"); cityN.box(-1, 0.9, 1.35, 1.42, -0.66, 0.66, t, "flrbt"); }

  // ---------------------------------------------------------------- ground beyond the square's streets: blocks and streets as non-overlapping rectangles
  const G = new Mesher(), FAR = 700, asphalt = tint(0x6a6a6b), pave = tint(0xc9beac), open = tint(0x6d7a56), y = -0.06;
  const flat = (x0: number, x1: number, z0: number, z1: number, t: Tint) => { G.at(0, 0); G.quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], PLASTER, [x0 / 14, x1 / 14, x1 / 14, x0 / 14], t); };
  const row = (z0: number, z1: number, cuts: number[][]) => { // cuts = streets [from, to]; [-36, 36] is the square, left to the ground module
    let x = -FAR; for (const [a, b] of [...cuts, [FAR, FAR]]) { if (a > x) { const e = 278; if (x < -e) { flat(x, Math.min(a, -e), z0, z1, open); if (a > -e) flat(-e, a, z0, z1, pave); } else if (a > e) { flat(x, e, z0, z1, pave); flat(e, a, z0, z1, open); } else flat(x, a, z0, z1, pave); } if (b > a && b - a < 20) flat(a, b, z0, z1, asphalt); x = b; }
  };
  const north = [[-222, -214], [-158, -150], [-94, -86], [-26, -20], [72, 80], [136, 144], [200, 208], [264, 272]], south = [[-228, -220], [-164, -156], [-100, -92], [-36, -28], [28, 36], [92, 100], [156, 164], [220, 228]];
  const mid = south.filter(([a]) => a !== -36 && a !== 28);
  flat(-FAR, FAR, -FAR, -274, open); flat(-FAR, FAR, 206, FAR, open);
  for (const z of [-274, -214, -154, -94, 86, 146]) flat(-278, 278, z, z + 8, asphalt), flat(-FAR, -278, z, z + 8, open), flat(278, FAR, z, z + 8, open);
  for (const [a, b] of [[-266, -214], [-206, -154], [-146, -94], [-86, -34]]) row(a, b, north);
  for (const [a, b] of [[34, 86], [94, 146], [154, 206]]) row(a, b, south);
  for (const [a, b] of [[-34, -26], [26, 34]]) flat(-FAR, -36, a, b, asphalt), flat(36, FAR, a, b, asphalt);
  row(-26, 26, [...mid.slice(0, 3), [-36, 36], ...mid.slice(3)]);

  // ---------------------------------------------------------------- meshes
  const { map, roughnessMap, bumpMap } = sheet(high);
  const mat = new THREE.MeshStandardMaterial({ map, roughnessMap, bumpMap, bumpScale: 2, roughness: 1, vertexColors: true, envMapIntensity: 0.9 });
  const add = (m: Mesher, name: string, cast: boolean) => { const mesh = new THREE.Mesh(m.geometry(), mat); mesh.name = name; mesh.castShadow = cast; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false; out.add(mesh); };
  add(N, "north", true); add(W, "west", true); add(E, "east", true); add(Z, "south", false);
  add(cityN, "city-north", false); add(cityW, "city-west", false); add(cityE, "city-east", false); add(cityS, "city-south", false); add(G, "city-ground", false);

  // tree clumps: lumpy blobs, darker underneath
  for (let i = 0, n = high ? 150 : low ? 40 : 80; i < n; i++) { const a = rnd() * Math.PI * 2, d = 285 + rnd() * 60; trees.push([Math.cos(a) * d, Math.sin(a) * d - 10, 4 + rnd() * 4]); }
  const blob = new THREE.IcosahedronGeometry(1, low ? 0 : 1), p = blob.attributes.position as THREE.BufferAttribute, nrm = blob.attributes.normal as THREE.BufferAttribute, shades = new Float32Array(p.count * 3), v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i); const k = 1 + 0.16 * Math.sin(v.x * 5.1 + v.y * 3) + 0.14 * Math.sin(v.z * 5.7 - v.y * 4.2) + 0.08 * Math.sin(v.x * 11 + v.z * 9), s = (0.45 + 0.4 * (v.y * 0.5 + 0.5)) * (0.55 + 0.5 * k);
    p.setXYZ(i, v.x * k, Math.max(-0.75, v.y * k * 0.85), v.z * k); nrm.setXYZ(i, v.x * k, v.y * k + 0.3, v.z * k); shades.set([s, s, s], i * 3);
  }
  blob.normalizeNormals(); blob.setAttribute("color", new THREE.BufferAttribute(shades, 3));
  const wood = new THREE.InstancedMesh(blob, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, envMapIntensity: 0.6 }), trees.length), q = new THREE.Object3D(), green = new THREE.Color();
  trees.forEach(([x, z, s], i) => { q.position.set(x, s * (low ? 0.55 : 0.75), z); q.rotation.y = rnd() * 6; q.scale.set(s, s * (0.8 + rnd() * 0.3), s); q.updateMatrix(); wood.setMatrixAt(i, q.matrix); wood.setColorAt(i, green.setHSL(0.24 + rnd() * 0.06, 0.5, 0.055 + rnd() * 0.045)); });
  wood.name = "city-trees"; wood.computeBoundingSphere(); out.add(wood);
  return out;
}
