/** What stands in the square: the Warnes monument, benches, lamps, coffee carts, chess tables, flags, pigeons, parked cars. */
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { type Ctx, type Quality, rand, STATUE, walkable } from "./layout";

// ------------------------------------------------------------------ one material for everything
/** Roughness, metalness, glow, grain (stone speckle; -1 = car paint, which takes the instance's colour). */
type Surf = [number, number, number, number];
const IRON: Surf = [0.5, 0.55, 0, 0], STONE: Surf = [0.82, 0, 0, 0.32], POLISHED: Surf = [0.32, 0, 0, 0.55], BRONZE: Surf = [0.5, 0.45, 0, 0.12], PLAIN: Surf = [0.7, 0, 0, 0], WOOD: Surf = [0.66, 0, 0, 0.3], PAINT: Surf = [0.28, 0.1, 0, -1];

/** Collects painted parts and merges them, so a whole object is one draw call. */
class Kit {
  private list: THREE.BufferGeometry[] = [];
  add(g: THREE.BufferGeometry, color: THREE.ColorRepresentation, surf: Surf, at?: THREE.Matrix4) {
    const n = g.attributes.position.count, out = new THREE.BufferGeometry(), c = new THREE.Color(color);
    for (const k of ["position", "normal"]) out.setAttribute(k, g.attributes[k].clone()); // copies: parts are moved below, and shapes get reused
    const own = g.attributes.color, col = new Float32Array(n * 3), s = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) { if (!own) c.toArray(col, i * 3); s.set(surf, i * 4); }
    out.setAttribute("color", own ?? new THREE.BufferAttribute(col, 3)); out.setAttribute("surf", new THREE.BufferAttribute(s, 4));
    out.setIndex(g.index ? Array.from(g.index.array) : Array.from({ length: n }, (_, i) => i));
    if (at) out.applyMatrix4(at);
    this.list.push(out); return this;
  }
  box(w: number, h: number, d: number, x: number, y: number, z: number, color: THREE.ColorRepresentation, surf: Surf) { return this.add(new THREE.BoxGeometry(w, h, d).translate(x, y, z), color, surf); }
  /** A round bar between two points. */
  bar(a: V3, b: V3, r: number, color: THREE.ColorRepresentation, surf: Surf, seg = 6, r2 = r) {
    const A = new THREE.Vector3(...a), d = new THREE.Vector3(...b).sub(A), l = d.length();
    const m = new THREE.Matrix4().compose(A.addScaledVector(d, 0.5), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()), new THREE.Vector3(1, 1, 1));
    return this.add(new THREE.CylinderGeometry(r2, r, l, seg, 1, true), color, surf, m);
  }
  build() { return mergeGeometries(this.list); }
}
type V3 = [number, number, number];
const lathe = (pts: [number, number][], seg: number) => new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), seg);
const at = (x: number, y: number, z: number, yaw = 0, s = 1) => new THREE.Matrix4().makeRotationY(yaw).scale(new THREE.Vector3(s, s, s)).setPosition(x, y, z);

function solid(ctx: Ctx, extra?: { key: string; vertex: string }) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true });
  m.onBeforeCompile = (s) => {
    s.uniforms.uT = ctx.time;
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute vec4 surf; varying vec4 vSurf; varying vec3 vOP; uniform float uT;")
      .replace("#include <color_vertex>", "vColor = vec4(color, 1.0);\n#ifdef USE_INSTANCING_COLOR\nif (surf.w < 0.0) vColor.rgb *= instanceColor.rgb;\n#endif")
      .replace("#include <begin_vertex>", `#include <begin_vertex>\nvSurf = surf; vOP = position;${extra?.vertex ?? ""}`);
    s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>
      varying vec4 vSurf; varying vec3 vOP;
      float fh(vec3 p){ p = fract(p*0.3183099+0.1); p *= 17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
      float fn(vec3 p){ vec3 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(mix(fh(i),fh(i+vec3(1,0,0)),f.x),mix(fh(i+vec3(0,1,0)),fh(i+vec3(1,1,0)),f.x),f.y),mix(mix(fh(i+vec3(0,0,1)),fh(i+vec3(1,0,1)),f.x),mix(fh(i+vec3(0,1,1)),fh(i+vec3(1,1,1)),f.x),f.y),f.z); }`)
      .replace("#include <color_fragment>", `#include <color_fragment>${ctx.quality === "low" ? "" : `
      if (vSurf.w > 0.01) { float near = clamp(1.6 - length(vViewPosition)*0.04, 0.0, 1.0); diffuseColor.rgb *= 1.0 + vSurf.w*((fn(vOP*2.7)-0.5)*0.7 + (near > 0.0 ? (fn(vOP*62.0)-0.5)*near*1.3 : 0.0)); }`}`)
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = vSurf.x;").replace("#include <metalnessmap_fragment>", "float metalnessFactor = vSurf.y;")
      .replace("#include <emissivemap_fragment>", "totalEmissiveRadiance += vColor.rgb * vSurf.z;");
  };
  m.customProgramCacheKey = () => `plaza-solid-${extra?.key ?? ""}-${ctx.quality}`;
  return m;
}

// ------------------------------------------------------------------ the colonel, sculpted as a distance field
const clamp = (v: number, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const step = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const smin = (a: number, b: number, k: number) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
const smax = (a: number, b: number, k: number) => -smin(-a, -b, k);
/** A limb: a capsule that changes thickness from a to b. */
function limb(x: number, y: number, z: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number, ra: number, rb: number) {
  const dx = bx - ax, dy = by - ay, dz = bz - az, h = clamp(((x - ax) * dx + (y - ay) * dy + (z - az) * dz) / (dx * dx + dy * dy + dz * dz));
  return Math.hypot(x - ax - dx * h, y - ay - dy * h, z - az - dz * h) - ra - (rb - ra) * h;
}
function egg(x: number, y: number, z: number, cx: number, cy: number, cz: number, rx: number, ry: number, rz: number) {
  const a = (x - cx) / rx, b = (y - cy) / ry, c = (z - cz) / rz, k = Math.hypot(a, b, c);
  return k < 1e-4 ? -Math.min(rx, ry, rz) : (k * (k - 1)) / Math.hypot(a / rx, b / ry, c / rz);
}
/** Coat, from the hem to the neck: height, half width, half depth, how far forward. */
const COAT = [[0.36, 0.262, 0.205, 0.0], [0.55, 0.238, 0.185, 0.0], [0.78, 0.2, 0.158, 0.0], [0.93, 0.17, 0.13, 0.005], [1.02, 0.158, 0.118, 0.01], [1.16, 0.178, 0.13, 0.014], [1.3, 0.2, 0.14, 0.014], [1.4, 0.198, 0.122, 0.004], [1.47, 0.14, 0.095, -0.004], [1.53, 0.075, 0.072, -0.004], [1.6, 0.06, 0.06, 0]];

function body(x: number, y: number, z: number) {
  let i = 0; while (i < COAT.length - 2 && y > COAT[i + 1][0]) i++;
  const A = COAT[i], B = COAT[i + 1], t = step(0, 1, (y - A[0]) / (B[0] - A[0])) * 0.5 + clamp((y - A[0]) / (B[0] - A[0])) * 0.5;
  const rx = A[1] + (B[1] - A[1]) * t, rz = A[2] + (B[2] - A[2]) * t, cz = A[3] + (B[3] - A[3]) * t;
  const u = x / rx, w = (z - cz) / rz, k = Math.hypot(u, w) || 1e-4, ang = Math.atan2(x, z);
  let d = (k * (k - 1)) / Math.max(1e-4, Math.hypot(u / rx, w / rz));
  // Heavy cloth: folds that open towards the hem, the front opening, plastron and sash
  const skirt = step(1.0, 0.42, y);
  d -= skirt * (0.017 * Math.sin(ang * 9 + Math.sin(y * 6) * 0.5) + 0.007 * Math.sin(ang * 17 + 1.3 + y * 3));
  if (z > 0) {
    const open = 0.09 * step(0.9, 0.3, y); // the skirts part below the sash
    if (y < 0.94) d += 0.06 * step(0.94, 0.8, y) * step(open + 0.02, open - 0.02, Math.abs(x - 0.01));
    else d -= 0.011 * step(0.012, -0.002, Math.abs(x) - 0.055 - (y - 1.0) * 0.13) * step(1.05, 1.07, y) * step(1.47, 1.44, y);
  }
  d -= 0.014 * step(0.045, 0.03, Math.abs(y - 1.015)); // sash
  d = smax(d, 0.36 + 0.02 * Math.sin(ang * 3) - y, 0.012); // hem
  // Legs in tall boots, the right one a step ahead
  const legs = Math.min(
    limb(x, y, z, 0.092, 0.72, -0.01, 0.1, 0.42, -0.012, 0.085, 0.064), limb(x, y, z, 0.1, 0.42, -0.012, 0.108, 0.09, -0.035, 0.066, 0.046),
    limb(x, y, z, -0.09, 0.72, 0.02, -0.1, 0.43, 0.07, 0.085, 0.064), limb(x, y, z, -0.1, 0.43, 0.07, -0.112, 0.09, 0.055, 0.066, 0.046));
  const feet = Math.min(limb(x, y, z, 0.108, 0.045, -0.055, 0.142, 0.034, 0.12, 0.046, 0.036), limb(x, y, z, -0.112, 0.045, 0.035, -0.16, 0.034, 0.205, 0.046, 0.036));
  d = Math.min(d, smax(smin(legs, feet, 0.05), -y, 0.004));
  // Arms: the right one hangs with a rolled order, the left rests on the sabre
  let arms = smin(limb(x, y, z, -0.196, 1.395, 0, -0.268, 1.14, -0.025, 0.074, 0.058), limb(x, y, z, -0.268, 1.14, -0.025, -0.262, 0.92, 0.075, 0.057, 0.046), 0.03);
  arms = Math.min(arms, smin(limb(x, y, z, 0.196, 1.395, 0, 0.3, 1.165, -0.07, 0.074, 0.058), limb(x, y, z, 0.3, 1.165, -0.07, 0.262, 1.0, 0.11, 0.057, 0.046), 0.03));
  arms += 0.004 * Math.sin(y * 62 + x * 40) * step(0.95, 1.05, y) * step(1.33, 1.2, y); // creased sleeves
  arms = Math.min(arms, limb(x, y, z, -0.262, 0.965, 0.052, -0.262, 0.92, 0.075, 0.06, 0.06), limb(x, y, z, 0.27, 1.03, 0.07, 0.262, 1.005, 0.102, 0.06, 0.06)); // cuffs
  arms = smin(arms, Math.min(limb(x, y, z, -0.262, 0.9, 0.085, -0.25, 0.82, 0.115, 0.036, 0.028), limb(x, y, z, 0.262, 1.0, 0.125, 0.235, 0.985, 0.19, 0.036, 0.028)), 0.012);
  d = smin(d, arms, 0.035);
  for (const s of [-1, 1]) d = smin(d, egg(x, y, z, 0.205 * s, 1.462, 0, 0.088, 0.024, 0.066), 0.01); // epaulettes
  return d;
}
const TURN = Math.cos(0.3), TURNS = Math.sin(0.3);
function head(X: number, y: number, Z: number) {
  const x0 = X * TURN - Z * TURNS, z = X * TURNS + Z * TURN, x = Math.abs(x0);
  let d = smin(egg(x, y, z, 0, 1.71, -0.008, 0.075, 0.1, 0.093), egg(x, y, z, 0, 1.645, 0.022, 0.056, 0.066, 0.068), 0.04);
  d = smin(d, egg(x, y, z, 0, 1.594, 0.066, 0.026, 0.019, 0.02), 0.03); // chin
  d = smin(d, limb(x, y, z, 0, 1.712, 0.083, 0, 1.672, 0.104, 0.007, 0.0135), 0.016); // nose
  d = smin(d, limb(x, y, z, 0.012, 1.725, 0.086, 0.048, 1.722, 0.068, 0.0085, 0.007), 0.012); // brows
  d = smax(d, -egg(x, y, z, 0.031, 1.703, 0.094, 0.019, 0.0115, 0.017), 0.012); // eye sockets
  d = smin(d, egg(x, y, z, 0.03, 1.702, 0.07, 0.013, 0.01, 0.013), 0.004);
  d = smin(d, egg(x, y, z, 0.034, 1.665, 0.066, 0.02, 0.016, 0.016), 0.03); // cheeks
  d = smin(d, egg(x, y, z, 0, 1.632, 0.084, 0.024, 0.0045, 0.012), 0.006); d = smin(d, egg(x, y, z, 0, 1.619, 0.081, 0.019, 0.0055, 0.012), 0.006); // lips
  d = smin(d, egg(x, y, z, 0.079, 1.69, -0.004, 0.01, 0.028, 0.018), 0.008); // ears
  // Swept hair and sideburns
  let hair = egg(x, y, z, 0, 1.732, -0.022, 0.09, 0.096, 0.104) - 0.0045 * Math.sin(z * 95 + y * 60 + x0 * 40) - 0.003 * Math.sin(x0 * 150 + y * 35);
  hair = smax(hair, z - 0.05 - (y - 1.752) * 1.4, 0.014); hair = smax(hair, 1.655 - y - z * 0.5, 0.02);
  hair = Math.min(hair, limb(x, y, z, 0.072, 1.7, 0.02, 0.061, 1.645, 0.032, 0.011, 0.012));
  d = smin(d, hair, 0.005);
  d = smin(d, limb(X, y, Z, 0, 1.6, 0, 0, 1.45, -0.006, 0.05, 0.056), 0.02);
  // Standing collar and stock
  const r = Math.hypot(X, Z), collar = Math.max(Math.abs(r - 0.069 - (y - 1.5) * 0.12) - 0.011, Math.abs(y - 1.545) - 0.042, Z > 0 ? 0.014 - Math.abs(X) : -1);
  return Math.max(Math.min(d, collar), 1.485 - y);
}

/** Turns a distance field into a smooth mesh (surface nets), coloured as weathered bronze. */
function sculpt(f: (x: number, y: number, z: number) => number, lo: V3, hi: V3, h: number) {
  const n = lo.map((v, i) => Math.ceil((hi[i] - v) / h) + 1), [nx, ny, nz] = n, v = new Float32Array(nx * ny * nz), id = (i: number, j: number, k: number) => i + nx * (j + ny * k);
  const B = 4; // far from the surface one sample stands for a whole block
  for (let k = 0; k < nz; k += B) for (let j = 0; j < ny; j += B) for (let i = 0; i < nx; i += B) {
    const c = f(lo[0] + (i + 1.5) * h, lo[1] + (j + 1.5) * h, lo[2] + (k + 1.5) * h), far = Math.abs(c) > h * 5.5;
    for (let c2 = k; c2 < Math.min(k + B, nz); c2++) for (let b = j; b < Math.min(j + B, ny); b++) for (let a = i; a < Math.min(i + B, nx); a++) v[id(a, b, c2)] = far ? c : f(lo[0] + a * h, lo[1] + b * h, lo[2] + c2 * h);
  }
  const vert = new Int32Array(v.length).fill(-1), pos: number[] = [], index: number[] = [];
  const E = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let m = 0; const c: number[] = [];
    for (let q = 0; q < 8; q++) { const w = v[id(i + (q & 1), j + ((q >> 1) & 1), k + (q >> 2))]; c.push(w); if (w < 0) m |= 1 << q; }
    if (m === 0 || m === 255) continue;
    let x = 0, y = 0, z = 0, e = 0;
    for (const [a, b] of E) {
      if ((c[a] < 0) === (c[b] < 0)) continue;
      const t = c[a] / (c[a] - c[b]);
      x += (a & 1) + ((b & 1) - (a & 1)) * t; y += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t; z += (a >> 2) + ((b >> 2) - (a >> 2)) * t; e++;
    }
    vert[id(i, j, k)] = pos.length / 3; pos.push(lo[0] + (i + x / e) * h, lo[1] + (j + y / e) * h, lo[2] + (k + z / e) * h);
  }
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; if (flip) index.push(a, c, b, a, d, c); else index.push(a, b, c, a, c, d); };
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const s = v[id(i, j, k)] < 0, V = (a: number, b: number, c: number) => vert[id(i - a, j - b, k - c)];
    if (s !== v[id(i + 1, j, k)] < 0) quad(V(0, 1, 1), V(0, 0, 1), V(0, 0, 0), V(0, 1, 0), !s);
    if (s !== v[id(i, j + 1, k)] < 0) quad(V(1, 0, 1), V(1, 0, 0), V(0, 0, 0), V(0, 0, 1), !s);
    if (s !== v[id(i, j, k + 1)] < 0) quad(V(1, 1, 0), V(0, 1, 0), V(0, 0, 0), V(1, 0, 0), !s);
  }
  const P = new Float32Array(pos), N = new Float32Array(P.length), C = new Float32Array(P.length), e = 0.0035, dark = new THREE.Color(0x2f3129), worn = new THREE.Color(0x5d5a45), green = new THREE.Color(0x466256), c = new THREE.Color();
  for (let i = 0; i < P.length; i += 3) {
    const x = P[i], y = P[i + 1], z = P[i + 2];
    const a = f(x + e, y - e, z - e), b = f(x - e, y - e, z + e), g = f(x - e, y + e, z - e), q = f(x + e, y + e, z + e);
    let u = a - b - g + q, w = -a - b + g + q, t = -a + b - g + q; const l = Math.hypot(u, w, t) || 1; u /= l; w /= l; t /= l;
    N[i] = u; N[i + 1] = w; N[i + 2] = t;
    const o = clamp(f(x + u * 0.035, y + w * 0.035, z + t * 0.035) / 0.035) * 0.6 + clamp(f(x + u * 0.09, y + w * 0.09, z + t * 0.09) / 0.09) * 0.4; // how open the spot is
    c.copy(dark).lerp(worn, step(0.55, 1, o) * 0.75).lerp(green, clamp(step(0.2, 0.95, w) * 0.55 + (1 - o) * 0.5)).multiplyScalar(0.3 + 0.7 * o).toArray(C, i);
  }
  const geo = new THREE.BufferGeometry(); geo.setIndex(index);
  geo.setAttribute("position", new THREE.BufferAttribute(P, 3)); geo.setAttribute("normal", new THREE.BufferAttribute(N, 3)); geo.setAttribute("color", new THREE.BufferAttribute(C, 3));
  return geo;
}

/** A square moulding: half-widths and heights, like a lathe with four sides. */
function square(pts: [number, number][]) {
  const pos: number[] = [];
  for (let s = 0; s < 4; s++) {
    const c = [1, 0, -1, 0][s], n = [0, 1, 0, -1][s], put = (u: number, r: number, y: number) => pos.push(u * c + r * n, y, -u * n + r * c);
    for (let i = 0; i < pts.length - 1; i++) { const [a, y0] = pts[i], [b, y1] = pts[i + 1]; put(-a, a, y0); put(a, a, y0); put(b, b, y1); put(-a, a, y0); put(b, b, y1); put(-b, b, y1); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); return g;
}

function monument(q: Quality) {
  const kit = new Kit(), seg = q === "high" ? 40 : q === "medium" ? 24 : 14, grey = 0x7b7b79, pale = 0x908f8b, bronze = 0x3b3a2d;
  // Steps with rounded nosings, then the pedestal: plinth, base mouldings, die, cornice, blocking course
  for (const [r, y] of [[1.44, 0], [1.2, 0.16], [0.98, 0.32]]) kit.add(square([[r, y], [r, y + 0.13], [r - 0.012, y + 0.152], [r - 0.035, y + 0.16], [r - 0.3, y + 0.16]]), y ? grey : 0x8a8883, STONE);
  kit.add(square([[0.78, 0.48], [0.78, 0.92], [0.755, 0.95], [0.74, 0.95], [0.75, 0.99], [0.74, 1.04], [0.7, 1.07], [0.665, 1.09], [0.645, 1.14], [0.6, 1.17], [0.585, 1.2]]), pale, STONE);
  kit.add(square([[0.585, 1.2], [0.57, 1.22], [0.57, 2.92], [0.585, 2.94]]), grey, STONE);
  kit.add(square([[0.585, 2.94], [0.62, 2.96], [0.62, 3.0], [0.59, 3.02], [0.59, 3.12], [0.63, 3.15], [0.66, 3.21], [0.72, 3.26], [0.79, 3.29], [0.79, 3.37], [0.76, 3.41], [0.62, 3.46], [0.52, 3.47], [0.52, 3.62], [0.49, 3.66], [0, 3.66]]), pale, STONE);
  for (let s = 0; s < 4; s++) { // raised frame on every side of the die, dentils under the cornice
    const m = new THREE.Matrix4().makeRotationY((s * Math.PI) / 2), part = (w: number, h: number, d: number, x: number, y: number, z: number, c = pale) => kit.add(new THREE.BoxGeometry(w, h, d).translate(x, y, z), c, STONE, m);
    for (const x of [-0.45, 0.45]) part(0.05, 1.42, 0.03, x, 2.07, 0.58);
    for (const y of [1.385, 2.755]) part(0.85, 0.05, 0.03, 0, y, 0.58);
    if (q !== "low") for (let i = 0; i < 9; i++) part(0.065, 0.06, 0.05, -0.52 + i * 0.13, 3.075, 0.61);
  }
  // Bronze on the front: a laurel wreath around a star, and the plate for the inscription
  const wreath = new Kit(), leaves = q === "low" ? 0 : 26;
  for (let i = 0; i < leaves; i++) {
    const s = i % 2 ? 1 : -1, a = -Math.PI / 2 + s * (0.12 + (Math.floor(i / 2) / 13) * 2.75);
    wreath.add(new THREE.OctahedronGeometry(1).scale(0.028, 0.068, 0.014).rotateZ(a + s * 0.45 - (s < 0 ? 0 : Math.PI)).translate(Math.cos(a) * 0.23, Math.sin(a) * 0.27, 0.02), 0x6b6340, BRONZE);
  }
  wreath.add(new THREE.TorusGeometry(0.235, 0.016, 5, seg).scale(1, 1.17, 1), bronze, BRONZE);
  const star = new THREE.Shape(); for (let i = 0; i < 10; i++) { const a = Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? 0.052 : 0.13; star[i ? "lineTo" : "moveTo"](Math.cos(a) * r, Math.sin(a) * r); }
  wreath.add(new THREE.ExtrudeGeometry(star, { depth: 0.012, bevelEnabled: true, bevelSize: 0.008, bevelThickness: 0.012, bevelSegments: 1 }), 0x756b45, BRONZE);
  kit.add(wreath.build(), 0, BRONZE, at(0, 2.33, 0.58));
  kit.add(new RoundedBoxGeometry(0.74, 0.42, 0.04, 1, 0.012).translate(0, 1.7, 0.585), bronze, BRONZE);
  // Low iron rail around the steps
  const R = 2.05, posts = 16;
  for (const [y, r] of [[0.72, 0.022], [0.2, 0.015]]) kit.add(new THREE.TorusGeometry(R, r, q === "low" ? 4 : 6, q === "low" ? 24 : 64).rotateX(Math.PI / 2).translate(0, y, 0), 0x17191b, IRON);
  for (let i = 0; i < posts; i++) {
    const a = ((i + 0.5) / posts) * Math.PI * 2;
    kit.add(lathe([[0.06, 0], [0.06, 0.03], [0.026, 0.06], [0.022, 0.72], [0.034, 0.75], [0.04, 0.785], [0.028, 0.82], [0, 0.85]], q === "low" ? 4 : 7), 0x17191b, IRON, at(Math.cos(a) * R, 0, Math.sin(a) * R));
    if (q !== "low") for (let k = 1; k < 4; k++) { const b = a + (k / 4) * ((Math.PI * 2) / posts); kit.bar([Math.cos(b) * R, 0.2, Math.sin(b) * R], [Math.cos(b) * R, 0.72, Math.sin(b) * R], 0.009, 0x17191b, IRON, 4); }
  }
  // The figure stands on its own bronze base
  const S = 1.53, fig = new THREE.Matrix4().makeScale(S, S, S).setPosition(0, 3.79, -0.03);
  kit.add(square([[0.44, 3.64], [0.44, 3.71], [0.4, 3.735], [0.39, 3.79], [0, 3.8]]), bronze, BRONZE);
  const [hb, hh] = q === "high" ? [0.0235, 0.0108] : q === "medium" ? [0.038, 0.0125] : [0.05, 0.026];
  kit.add(sculpt(body, [-0.4, -0.05, -0.32], [0.42, 1.57, 0.34], hb), 0, BRONZE, fig);
  kit.add(sculpt(head, [-0.13, 1.47, -0.16], [0.13, 1.86, 0.15], hh), 0, BRONZE, fig);
  // Fine work too thin for the sculpture: buttons, sabre, rolled order, epaulette fringes
  const add = (g: THREE.BufferGeometry, c = 0x5c573f) => kit.add(g, c, [0.36, 0.85, 0, 0], fig);
  if (q !== "low") for (const s of [-1, 1]) {
    for (let i = 0; i < 6; i++) { const y = 1.09 + i * 0.062; add(new THREE.SphereGeometry(0.0105, 6, 4).translate(s * (0.05 + (y - 1.02) * 0.105), y, 0.142 + Math.sin(((y - 1.03) / 0.44) * Math.PI) * 0.018 - (y > 1.32 ? (y - 1.32) * 0.17 : 0))); }
    for (let i = 0; i < 11; i++) { const a = -0.6 + (i / 10) * (Math.PI + 1.2) - Math.PI / 2; add(new THREE.CylinderGeometry(0.008, 0.006, 0.052, 4).translate(s * (0.21 + Math.cos(a) * 0.08), 1.428, Math.sin(a) * 0.062), 0x5d553a); }
  }
  const blade = new THREE.CatmullRomCurve3([[0.255, 1.0, 0.18], [0.285, 0.84, 0.07], [0.315, 0.62, -0.07], [0.325, 0.4, -0.23], [0.315, 0.24, -0.37]].map(([x, y, z]) => new THREE.Vector3(x, y, z)));
  add(new THREE.TubeGeometry(blade, q === "low" ? 6 : 14, 0.0165, 6).toNonIndexed(), 0x55503a);
  add(new THREE.TorusGeometry(0.036, 0.0075, 5, 12).rotateY(0.5).translate(0.25, 1.035, 0.215)); add(new THREE.SphereGeometry(0.022, 7, 5).translate(0.243, 1.05, 0.235));
  add(new THREE.CylinderGeometry(0.02, 0.02, 0.27, 9).rotateX(Math.PI / 2 - 0.25).translate(-0.245, 0.83, 0.135), 0x7a7254);
  return kit.build();
}

function plate() {
  const c = document.createElement("canvas"); c.width = 512; c.height = 256; const g = c.getContext("2d")!;
  g.fillStyle = "#4b4531"; g.fillRect(0, 0, 512, 256); g.strokeStyle = "#a3946a"; g.lineWidth = 5; g.strokeRect(14, 14, 484, 228);
  g.textAlign = "center"; const line = (t: string, y: number, f: string) => { g.font = f; g.fillStyle = "#1d1a12"; g.fillText(t, 257, y + 3); g.fillStyle = "#cbbb8a"; g.fillText(t, 256, y); };
  line("AL CORONEL", 72, "600 34px Georgia, serif"); line("IGNACIO WARNES", 136, "700 50px Georgia, serif"); line("SANTA CRUZ DE LA SIERRA", 200, "600 28px Georgia, serif");
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.38), new THREE.MeshStandardMaterial({ map: t, roughness: 0.45, metalness: 0.5 }));
}

// ------------------------------------------------------------------ repeated things (each one geometry)
/** Park bench, 1.75 long, facing −z like its sitters. */
function bench(q: Quality) {
  const k = new Kit(), iron = 0x141517, tones = [0x5a3a22, 0x66432a, 0x523420, 0x6e4a2e], n = q === "low" ? 4 : 8;
  const slat = (w: number, t: number, y: number, z: number, tilt: number, i: number) => k.add(new THREE.BoxGeometry(1.72, t, w).rotateX(tilt).translate(0, y, z), tones[(i * 7) % 4], WOOD);
  for (let i = 0; i < 6; i++) slat(0.062, 0.026, 0.515 + Math.pow((i - 2.6) / 6, 2) * 0.05, -0.23 + i * 0.076, i === 0 ? -0.35 : 0, i);
  for (let i = 0; i < 5; i++) slat(0.068, 0.024, 0.635 + i * 0.088, 0.235 + i * 0.024 + (i === 4 ? 0.012 : 0), Math.PI / 2 - 0.27, i + 2);
  const tube = (pts: [number, number][], x: number) => {
    const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(([z, y]) => new THREE.Vector3(0, y, z))), n, 0.022, 4).scale(1.5, 1, 1);
    k.add(g.translate(x, 0, 0), iron, IRON);
  };
  for (const x of [-0.84, 0.84]) {
    tube([[0.36, 0.02], [0.24, 0.25], [0.235, 0.5], [0.27, 0.75], [0.36, 1.06]], x); // back leg up into the back
    tube([[-0.3, 0.02], [-0.2, 0.22], [-0.25, 0.48], [-0.28, 0.66], [-0.2, 0.75], [0.0, 0.74], [0.27, 0.76]], x); // front leg into the arm rest
    tube([[-0.23, 0.485], [0.0, 0.47], [0.235, 0.485]], x);
    if (q === "high") k.add(new THREE.TorusGeometry(0.085, 0.014, 4, 12).rotateY(Math.PI / 2).translate(x, 0.34, 0.015), iron, IRON);
  }
  k.box(0.04, 0.03, 0.46, 0, 0.485, 0, iron, IRON);
  return k.build();
}

/** Tall dark lamp with a flat round head, like the ones along the walks. */
function lamp(q: Quality) {
  const k = new Kit(), s = q === "high" ? 18 : q === "medium" ? 11 : 8, dark = 0x24272a;
  k.add(lathe([[0.17, 0], [0.17, 0.05], [0.12, 0.09], [0.1, 0.55], [0.085, 0.62], [0.068, 0.66], [0.048, 4.55], [0.07, 4.58], [0.07, 4.68], [0, 4.7]], Math.max(7, s >> 1)), dark, IRON);
  k.add(lathe([[0.4, 4.95], [0.52, 4.96], [0.545, 5.0], [0.5, 5.06], [0.3, 5.12], [0.09, 5.15], [0.05, 5.2], [0, 5.21]], s), dark, IRON);
  k.add(new THREE.CircleGeometry(0.42, s).rotateX(Math.PI / 2).translate(0, 4.955, 0), 0xf2ead6, [0.4, 0, 0.35, 0]);
  for (let i = 0; i < 3; i++) { const a = (i / 3) * Math.PI * 2; k.bar([Math.cos(a) * 0.05, 4.6, Math.sin(a) * 0.05], [Math.cos(a) * 0.45, 4.97, Math.sin(a) * 0.45], 0.016, dark, IRON, 4); }
  return k.build();
}

/** Red granite chess table; players sit at ±x on stone stools, a game under way. */
function chess(q: Quality) {
  const k = new Kit(), granite = 0x643c31, s = q === "high" ? 7 : 4, sq = 0.088, top = 0.862;
  k.add(new RoundedBoxGeometry(0.98, 0.1, 0.98, q === "high" ? 2 : 1, 0.018).translate(0, 0.81, 0), granite, POLISHED);
  k.add(square([[0.34, 0], [0.34, 0.09], [0.3, 0.13], [0.2, 0.17], [0.17, 0.24], [0.17, 0.62], [0.22, 0.7], [0.32, 0.765]]), 0x8d8a83, STONE);
  for (const x of [-0.8, 0.8]) k.add(lathe([[0.2, 0], [0.2, 0.06], [0.15, 0.11], [0.135, 0.38], [0.2, 0.45], [0.215, 0.47], [0.215, 0.515], [0.2, 0.53], [0, 0.532]], q === "low" ? 9 : 16), 0x94918a, STONE, at(x, 0, 0));
  k.add(new THREE.PlaneGeometry(sq * 8 + 0.03, sq * 8 + 0.03).rotateX(-Math.PI / 2).translate(0, top + 0.0015, 0), 0x2a1a17, POLISHED);
  const spot = (f: number, r: number): [number, number] => [(r - 3.5) * sq, (f - 3.5) * sq];
  for (let f = 0; f < 8; f++) for (let r = 0; r < 8; r++) { const [x, z] = spot(f, r); k.add(new THREE.PlaneGeometry(sq, sq).rotateX(-Math.PI / 2).translate(x, top + 0.004, z), (f + r) % 2 ? 0xe6dcc6 : 0x1f1b1b, [0.3, 0, 0, 0]); }
  if (q === "low") return k.build();
  const big = 1.12, base: [number, number][] = [[0.029, 0], [0.029, 0.012], [0.016, 0.024]];
  const shapes: Record<string, THREE.BufferGeometry> = {
    p: lathe([...base, [0.011, 0.045], [0.018, 0.057], [0.012, 0.072], [0, 0.076]], s), r: lathe([...base, [0.015, 0.06], [0.022, 0.066], [0.022, 0.085], [0, 0.082]], s),
    b: lathe([...base, [0.011, 0.066], [0.02, 0.082], [0.008, 0.108], [0, 0.112]], s), q: lathe([...base, [0.012, 0.08], [0.024, 0.112], [0.01, 0.116], [0, 0.128]], s),
    k: mergeGeometries([lathe([...base, [0.013, 0.085], [0.023, 0.115], [0, 0.122]], s), new THREE.BoxGeometry(0.007, 0.034, 0.007).translate(0, 0.134, 0), new THREE.BoxGeometry(0.007, 0.007, 0.022).translate(0, 0.136, 0)]),
    n: mergeGeometries([lathe([...base, [0.014, 0.04], [0, 0.045]], s), new THREE.BoxGeometry(0.04, 0.02, 0.018).rotateZ(-0.35).translate(0.009, 0.078, 0), new THREE.BoxGeometry(0.02, 0.05, 0.018).rotateZ(0.2).translate(-0.003, 0.06, 0)]),
  };
  const put = (t: string, f: number, r: number, white: boolean) => { const [x, z] = spot(f, r); k.add(shapes[t], white ? 0xe9dcbc : 0x1b1817, [0.35, 0, 0, 0], at(x, top + 0.004, z, white ? 0 : Math.PI, big)); };
  // After some quiet opening moves (a = file 0)
  const back = "r.bqkb.r"; [...back].forEach((t, f) => { if (t !== ".") { if (!(t === "b" && f === 5)) put(t, f, 0, true); put(t, f, 7, false); } });
  for (const f of [0, 1, 2, 5, 6, 7]) put("p", f, 1, true); put("p", 3, 2, true); put("p", 4, 3, true); put("n", 5, 2, true); put("n", 2, 2, true); put("b", 2, 3, true);
  for (const f of [0, 1, 2, 3, 5, 6, 7]) put("p", f, 6, false); put("p", 4, 4, false); put("n", 2, 5, false); put("n", 5, 5, false);
  return k.build();
}

function pigeon() {
  const k = new Kit(), grey = 0x7f8790;
  k.add(new THREE.SphereGeometry(1, 8, 6).scale(0.068, 0.062, 0.115).rotateX(-0.25).translate(0, 0.125, 0), grey, PLAIN);
  k.add(new THREE.ConeGeometry(0.042, 0.13, 5).scale(1.2, 1, 0.35).rotateX(-Math.PI / 2 - 0.12).translate(0, 0.105, -0.15), 0x4c535c, PLAIN);
  k.add(new THREE.CylinderGeometry(0.024, 0.045, 0.1, 6).rotateX(0.35).translate(0, 0.19, 0.085), 0x4b6b62, [0.4, 0.3, 0, 0]);
  k.add(new THREE.SphereGeometry(0.031, 7, 5).translate(0, 0.245, 0.108), 0x59626c, PLAIN);
  k.add(new THREE.ConeGeometry(0.01, 0.035, 4).rotateX(Math.PI / 2 + 0.2).translate(0, 0.24, 0.148), 0x2e2b2a, PLAIN);
  for (const s of [-1, 1]) { k.add(new THREE.SphereGeometry(1, 5, 4).scale(0.018, 0.04, 0.1).rotateX(-0.2).translate(s * 0.06, 0.13, -0.02), 0x9aa2aa, PLAIN); k.bar([s * 0.025, 0, 0.01], [s * 0.025, 0.08, 0], 0.006, 0xb5524a, PLAIN, 3); }
  return k.build();
}

/** Parked car, 4.2 long along z, white paint that takes the instance colour. `van` = the boxy kind. */
function car(q: Quality, van: boolean) {
  const k = new Kit(), glass = 0x10171c, H = van ? 1.78 : 1.44, W = 1.72, arcs = q === "high" ? 8 : 5;
  const side = (pts: [number, number][], width: number, bevel: number) => {
    const s = new THREE.Shape(); let first = true;
    for (const [z, y] of pts) {
      if (y === -1) { s.absarc(z, 0.3, 0.37, Math.PI, 0, true); continue; } // wheel arch
      s[first ? "moveTo" : "lineTo"](z, y); first = false;
    }
    return new THREE.ExtrudeGeometry(s, { depth: width - bevel * 2, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: q === "high" ? 2 : 1, curveSegments: arcs }).translate(0, 0, -width / 2 + bevel).rotateY(-Math.PI / 2);
  };
  const low: [number, number][] = [[-2.02, 0.3], [-1.3, -1], [1.32, -1], [2.0, 0.3], [2.06, 0.55], [1.98, van ? 0.86 : 0.76], [1.05, 0.93], [-1.55, 0.95], [-2.04, 0.88], [-2.08, 0.55]];
  k.add(side(low, W, 0.05), 0xffffff, PAINT);
  const cabin: [number, number][] = van ? [[-1.92, 0.94], [1.3, 0.92], [0.72, H - 0.06], [-1.78, H - 0.06]] : [[-1.62, 0.94], [1.12, 0.92], [0.4, H - 0.05], [-1.02, H - 0.05]];
  const lean = (g: THREE.BufferGeometry) => { const p = g.attributes.position; for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) * (1 - Math.max(0, p.getY(i) - 0.92) * 0.3)); g.computeVertexNormals(); return g; };
  k.add(lean(side(cabin, W - 0.14, 0.02)), glass, [0.08, 0.2, 0, 0]);
  const [z0, z1] = [cabin[3][0], cabin[2][0]];
  k.add(lean(new RoundedBoxGeometry(W - 0.1, 0.07, z1 - z0 + 0.16, 1, 0.03).translate(0, H - 0.03, (z0 + z1) / 2)), 0xffffff, PAINT);
  for (const s of [-1, 1]) {
    const X = (y: number) => s * (W / 2 - 0.062) * (1 - (y - 0.92) * 0.3);
    const pillar = (za: number, zb: number) => k.bar([X(0.92), 0.92, za], [X(H - 0.05), H - 0.05, zb], 0.035, 0xffffff, PAINT, 4);
    pillar(cabin[1][0] - 0.03, z1); pillar(cabin[0][0] + 0.05, z0 + 0.03); pillar(-0.35, -0.35); if (van) pillar(-1.2, -1.2);
    for (const z of [-1.3, 1.32]) {
      k.add(new THREE.CylinderGeometry(0.31, 0.31, 0.2, q === "high" ? 16 : 10).rotateZ(Math.PI / 2).translate(s * 0.75, 0.31, z), 0x151515, [0.9, 0, 0, 0]);
      k.add(new THREE.CircleGeometry(0.2, q === "high" ? 12 : 8).rotateY((s * Math.PI) / 2).translate(s * 0.853, 0.31, z), 0xa9adb0, [0.35, 0.7, 0, 0]);
    }
    k.box(0.36, 0.13, 0.06, s * 0.6, 0.66, 2.055, 0xe9edf0, [0.1, 0.3, 0.12, 0]).box(0.3, 0.16, 0.06, s * 0.64, 0.72, -2.09, 0x9b1410, [0.2, 0, 0.12, 0]);
    k.box(0.16, 0.1, 0.08, s * 0.95, 0.98, 0.85, 0xffffff, PAINT);
  }
  k.box(0.7, 0.12, 0.05, 0, 0.46, 2.1, 0x17191b, IRON).box(0.42, 0.11, 0.02, 0, 0.5, -2.135, 0xe8e8e2, PLAIN).box(W - 0.2, 0.18, 3.6, 0, 0.27, 0, 0x101112, PLAIN);
  return k.build();
}

// ------------------------------------------------------------------ flags
function flags(ctx: Ctx, list: { x: number; z: number; y: number; kind: number }[]) {
  const seg = ctx.quality === "low" ? [8, 3] : [26, 9];
  const g = mergeGeometries(list.map((f, i) => {
    const p = new THREE.PlaneGeometry(2.7, 1.75, seg[0], seg[1]).translate(-1.35, 0, 0), n = p.attributes.position.count, uv = p.attributes.uv; // flying towards −x, clear of the pine
    for (let k = 0; k < n; k++) uv.setX(k, 1 - uv.getX(k));
    p.setAttribute("kind", new THREE.BufferAttribute(new Float32Array(n * 2).map((_, k) => (k % 2 ? i * 2.1 : f.kind)), 2));
    return p.translate(f.x - 0.06, f.y, f.z);
  }));
  const m = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.75, metalness: 0 });
  m.onBeforeCompile = (s) => {
    s.uniforms.uT = ctx.time;
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute vec2 kind; varying vec2 vF; varying float vKind; uniform float uT;")
      .replace("#include <beginnormal_vertex>", `float fx = uv.x, ph = uT*3.6 + kind.y, a1 = fx*8.0 - ph + uv.y*1.1, a2 = fx*15.0 - ph*1.7 - uv.y*2.0;
        float slope = (cos(a1)*8.0*0.2*fx + sin(a1)*0.2 + cos(a2)*15.0*0.035*fx)/2.7; vec3 objectNormal = normalize(vec3(slope, 0.12, 1.0)); vF = uv; vKind = kind.x;`)
      .replace("#include <begin_vertex>", "vec3 transformed = position; transformed.z += sin(a1)*0.2*fx + sin(a2)*0.035*fx; transformed.y -= fx*fx*0.34 + sin(ph*0.4)*0.05*fx; transformed.x += fx*0.16;");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec2 vF; varying float vKind;").replace("#include <color_fragment>", `
      float e = fwidth(vF.y); vec3 top = vKind < 0.5 ? vec3(0.0,0.24,0.075) : vec3(0.62,0.012,0.012), mid = vKind < 0.5 ? vec3(0.86) : vec3(0.93,0.62,0.0), low = vKind < 0.5 ? top : vec3(0.0,0.19,0.045);
      diffuseColor.rgb = mix(mix(low, mid, smoothstep(0.3333-e, 0.3333+e, vF.y)), top, smoothstep(0.6667-e, 0.6667+e, vF.y));`);
  };
  return new THREE.Mesh(g, m);
}

// ------------------------------------------------------------------ where things stand
const H = Math.PI / 2;
/** x, z, yaw (0 faces −z). In order of importance: weaker devices leave out the last ones. */
const BENCHES: V3[] = [
  [-5.05, 5.05, Math.PI / 4 - H], [5.05, 5.05, Math.PI / 4], [-2.83, -11.2, -H], [2.83, -11.2, H],
  [-16.6, 4.63, 0], [-20, 4.63, 0], [-18.3, 1.37, Math.PI], [18.1, 1.37, Math.PI],
  [-2.83, -22.7, -H], [2.83, -22.7, H], [-14, -21.45, 0], [14, -21.45, 0], [-22.95, -12, H], [22.95, -12, -H],
  [-22.95, 9, H], [22.95, 9, -H], [-5.6, 21.45, Math.PI], [5.6, 21.45, Math.PI], [-2.83, -25, -H], [2.83, -25, H], [-12, 21.45, Math.PI], [12, 21.45, Math.PI],
];
const LAMPS: [number, number][] = [
  [-3.75, 6.65], [3.75, 6.65], [-2.95, -13.0], [2.95, -13.0], [7.15, -1.7], [-14.5, 1.25], [14.5, 1.25], [-2.95, -20.9], [2.95, -20.9],
  [-22.8, -17], [22.8, -17], [-22.8, 6.2], [22.8, 6.2], [-22.8, 17], [22.8, 17], [-15, 21.3], [15, 21.3], [-11.4, -21.3], [11.4, -21.3], [-19.8, -27.2], [19.8, -27.2], [-22.8, -7.5], [22.8, -7.5],
];
/** Chess tables; players sit along x, or along z when turned. */
const TABLES: V3[] = [[16.1, 4.65, 0], [20, 4.65, 0], [23.6, -2.6, H], [-23.6, -2.6, H]];
const CARTS: V3[] = [[-6.45, -2.45, Math.atan2(-6.45, -2.45)], [-8.2, -23.1, 0]];
const BINS: [number, number][] = [[-14.6, 4.7], [13.9, 4.75], [-22.9, -14], [22.9, 11], [-3.0, -21.5], [7.6, 21.35], [-7.6, 21.35], [-16.2, -21.4]];
const POLES = [{ x: -3.9, z: -32.4, kind: 0 }, { x: 3.9, z: -32.4, kind: 1 }];
const VENDOR: V3 = [6.35, -2.75, -1.16];
/** x, z, and what they look at. */
const VIEWS: [number, number, number, number][] = [[-1.1, -12.2, 0, -16], [1.6, -20.4, 0, -38], [-8, -27.2, -13, -38], [8, -30.8, 0, -38], [-24.6, 2.6, -10, 3], [24.6, 14.5, 0, 0], [-9.2, 23.4, 0, 0], [21.0, -23.6, 0, -16]];

export function buildFurniture(ctx: Ctx): THREE.Group {
  const out = new THREE.Group(), q = ctx.quality, { nav, spots } = ctx, r = rand(24), mat = solid(ctx), pick = (h: number, m: number, l: number) => (q === "high" ? h : q === "medium" ? m : l);
  const mesh = (g: THREE.BufferGeometry, m: THREE.Material = mat, shadow = true) => { const o = new THREE.Mesh(g, m); o.castShadow = shadow; o.receiveShadow = true; out.add(o); return o; };
  const many = (g: THREE.BufferGeometry, list: THREE.Matrix4[], m: THREE.Material = mat, shadow = true) => {
    const o = new THREE.InstancedMesh(g, m, list.length); list.forEach((a, i) => o.setMatrixAt(i, a)); o.castShadow = shadow; o.receiveShadow = true; o.computeBoundingSphere(); out.add(o); return o;
  };
  const small = new Kit(); // single objects, all in one mesh

  // Monument
  const stand = mesh(monument(q)); stand.position.set(STATUE.x, 0, STATUE.z); stand.name = "monument"; nav.block(STATUE.x, STATUE.z, 2.1, 2.1, 0, true);
  if (q !== "low") { const p = plate(); p.position.set(STATUE.x, 1.7, STATUE.z + 0.607); out.add(p); }

  // Benches and their sitters
  const benches = BENCHES.slice(0, pick(22, 16, 14));
  many(bench(q), benches.map(([x, z, yaw]) => at(x, 0, z, yaw)));
  for (const [x, z, yaw] of benches) {
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw); nav.block(x, z, 1.0, 0.35, yaw);
    for (const o of [-0.45, 0.45]) spots.push({ kind: "sit", x: x + fx * 0.95 + Math.cos(yaw) * o, z: z + fz * 0.95 - Math.sin(yaw) * o, yaw, seat: { x: x + fx * 0.02 + Math.cos(yaw) * o, z: z + fz * 0.02 - Math.sin(yaw) * o } });
  }

  const lamps = LAMPS.slice(0, pick(23, 21, 15)); many(lamp(q), lamps.map(([x, z]) => at(x, 0, z)));
  for (const [x, z] of lamps) nav.block(x, z, 0.14, 0.14, 0, true);

  // Chess: you step in beside your stool and turn to the board
  const tables = TABLES.slice(0, pick(4, 3, 2)); many(chess(q), tables.map(([x, z, yaw]) => at(x, 0, z, yaw)));
  for (const [x, z, yaw] of tables) {
    nav.block(x, z, 1.0, 0.45, yaw);
    for (const s of [-1, 1]) {
      const side = yaw ? (x > 0 ? 1 : -1) : -1; // step out onto the walk, away from the garden
      const p = new THREE.Vector3(s * 0.8, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
      spots.push({ kind: "sit", x: x + p.x + (yaw ? side * 1.15 : 0), z: z + p.z + (yaw ? 0 : side * 1.15), yaw: Math.atan2(p.x, p.z), seat: { x: x + p.x, z: z + p.z } });
    }
  }

  // Coffee sellers
  const carts = CARTS.slice(0, pick(2, 2, 1));
  ctx.models.cart?.updateMatrixWorld(true);
  ctx.models.cart?.traverse((o) => {
    const src = o as THREE.Mesh; if (!src.isMesh || (q !== "high" && (src.material as THREE.Material).name.endsWith("mugs"))) return;
    const g = src.geometry.clone(); // the file stores whole numbers; unpack before moving anything
    for (const n of ["position", "normal"]) { const a = g.attributes[n], f = new Float32Array(a.count * 3); for (let i = 0; i < a.count; i++) f.set([a.getX(i), a.getY(i), a.getZ(i)], i * 3); g.setAttribute(n, new THREE.BufferAttribute(f, 3)); }
    many(g.applyMatrix4(src.matrixWorld), carts.map(([x, z, yaw]) => at(x, 0, z, yaw, 1.25)), src.material as THREE.Material, (src.material as THREE.Material).name.endsWith("cart"));
  });
  for (const [x, z, yaw] of carts) {
    nav.block(x - Math.cos(yaw) * 0.35, z + Math.sin(yaw) * 0.35, 1.5, 0.75, yaw);
    for (const o of [-0.8, 0.8]) spots.push({ kind: "coffee", x: x - Math.sin(yaw) * 1.75 + Math.cos(yaw) * o, z: z - Math.cos(yaw) * 1.75 - Math.sin(yaw) * o, yaw: yaw + Math.PI });
  }

  // Flags at the atrium
  const T = 11.6;
  for (const p of POLES) {
    small.add(lathe([[0.42, 0], [0.42, 0.22], [0.36, 0.26], [0.36, 0.42], [0.13, 0.46], [0.11, 0.5]], pick(20, 14, 8)), 0xa5a29a, STONE, at(p.x, 0, p.z));
    small.bar([p.x, 0.4, p.z], [p.x, T, p.z], 0.075, 0xc9ccce, [0.35, 0.7, 0, 0], pick(10, 8, 5), 0.04).add(new THREE.SphereGeometry(0.1, 8, 6).translate(p.x, T + 0.06, p.z), 0xc79a3a, [0.3, 0.9, 0, 0]);
    nav.block(p.x, p.z, 0.42, 0.42, 0, true);
  }
  out.add(flags(ctx, POLES.map((p) => ({ ...p, y: T - 1.0 }))));

  // Shoeshine stand: teal boxes with a little seat, as on the main walk
  {
    const [x, z, yaw] = VENDOR, k = new Kit(), teal = 0x147a6d, edge = 0x0d5d54, P: Surf = [0.5, 0, 0, 0];
    k.add(new RoundedBoxGeometry(0.62, 0.3, 0.5, 1, 0.015).translate(0, 0.17, 0.42), teal, P).add(new RoundedBoxGeometry(0.74, 0.62, 0.56, 1, 0.015).translate(0, 0.33, -0.1), teal, P);
    k.box(0.66, 0.025, 0.54, 0, 0.33, 0.42, edge, P).box(0.78, 0.03, 0.6, 0, 0.65, -0.1, edge, P).box(0.5, 0.2, 0.01, 0, 0.42, 0.185, edge, P).box(0.12, 0.02, 0.03, 0, 0.42, 0.195, 0xc9b36a, IRON);
    for (const s of [-1, 1]) { for (const d of [-0.34, 0.12]) k.bar([s * 0.34, 0.66, d], [s * 0.34, d < 0 ? 1.12 : 0.9, d], 0.016, teal, P, 5); k.bar([s * 0.34, 0.9, 0.12], [s * 0.34, 0.92, -0.34], 0.016, teal, P, 5); }
    k.bar([-0.34, 1.1, -0.34], [0.34, 1.1, -0.34], 0.016, teal, P, 5).bar([-0.34, 0.92, -0.34], [0.34, 0.92, -0.34], 0.016, teal, P, 5);
    k.add(lathe([[0.09, 0], [0.11, 0.06], [0.08, 0.14], [0.04, 0.2], [0.05, 0.25], [0, 0.29]], 10).translate(0.1, 0.665, -0.12), 0xeeeae0, PLAIN).box(0.09, 0.07, 0.24, 0, 0.38, 0.45, 0x3a2418, PLAIN);
    small.add(k.build(), 0, P, at(x, 0, z, yaw)); nav.block(x, z, 0.4, 0.6, yaw);
  }

  // Litter bins
  if (q !== "low") for (const [x, z] of BINS) {
    small.add(lathe([[0.2, 0.06], [0.235, 0.78], [0.25, 0.8], [0.25, 0.83], [0.21, 0.83], [0.2, 0.6], [0, 0.6]], 12), 0x23483c, IRON, at(x, 0, z)).add(lathe([[0.2, 0], [0.2, 0.06]], 8), 0x17191b, IRON, at(x, 0, z));
    small.add(lathe([[0.27, 1.0], [0.24, 1.06], [0.1, 1.11], [0, 1.12]], 12), 0x1c3a31, IRON, at(x, 0, z));
    for (const s of [-1, 1]) small.bar([x + s * 0.23, 0.8, z], [x + s * 0.23, 1.02, z], 0.014, 0x17191b, IRON, 4);
    nav.block(x, z, 0.25, 0.25, 0, true);
  }

  // Parked along the kerbs, clear of the corners and crossings; some are taxis
  if (q !== "low") {
    const kinds: { m: THREE.Matrix4; c: number }[][] = [[], []], paints = [0xe9e9e6, 0xb9bdc0, 0x8b1c1a, 0x33383d, 0x24405e, 0xe9e9e6, 0x6d7173], step = pick(5.6, 8.4, 0);
    const park = (x: number, z: number, yaw: number) => {
      if (r() < 0.2) return;
      const van = r() < 0.32, taxi = !van && r() < 0.35, s = van ? 1.02 : 0.98 + r() * 0.05, j = (r() - 0.5) * 0.5, X = x + Math.sin(yaw) * j, Z = z + Math.cos(yaw) * j;
      nav.solid(X, Z, 0.9, 2.15, yaw);
      kinds[van ? 1 : 0].push({ m: at(X, 0, Z, yaw + (r() - 0.5) * 0.03, s), c: taxi ? 0xf0efe9 : paints[Math.floor(r() * paints.length)] });
      if (taxi) small.add(new RoundedBoxGeometry(0.62, 0.17, 0.2, 1, 0.03).translate(0, 1.52 * s, -0.25), 0xf2c21a, [0.5, 0, 0.25, 0], at(X, 0, Z, yaw)).add(new THREE.BoxGeometry(1.79, 0.1, 2.2).translate(0, 0.72 * s, 0), 0xe0b012, [0.5, 0, 0, 0], at(X, 0, Z, yaw));
    };
    for (let z = -16; z <= 17; z += step) { park(29.25, z, Math.PI); park(-29.25, z, 0); }
    for (let x = -18; x <= 18; x += step) if (Math.abs(x) > 3) park(x, 27.25, H);
    if (q === "high") for (let z = -13; z <= 14; z += 9) park(-34.75, z, 0);
    kinds.forEach((list, i) => { if (!list.length) return; const o = many(car(q, i === 1), list.map((c) => c.m)), c = new THREE.Color(); list.forEach((v, k) => o.setColorAt(k, c.setHex(v.c))); });
  }

  // Pigeons, in little groups that peck and look about
  if (q !== "low") {
    const flocks: [number, number, number][] = [[-1.4, -28.4, 9], [2.6, -18.9, 4], [-3.3, -17.6, 5], [6.6, 1.6, 5], [-13.6, -23.8, 6], [-1.2, 22.8, 6]], list: THREE.Matrix4[] = [];
    for (const [x, z, n] of flocks) for (let i = 0; i < pick(n, Math.ceil(n * 0.2), 0); i++) {
      const a = r() * 7, d = 0.3 + r() * 1.3, X = x + Math.cos(a) * d, Z = z + Math.sin(a) * d;
      if (walkable(X, Z) && Math.hypot(X - STATUE.x, Z - STATUE.z) > 2.3) list.push(at(X, 0, Z, r() * 7, 1.0 + r() * 0.2));
    }
    many(pigeon(), list, solid(ctx, { key: "pigeon", vertex: `
      float bp = instanceMatrix[3].x*3.7 + instanceMatrix[3].z*5.3, peck = smoothstep(0.55, 0.9, sin(uT*0.9 + bp)) * (0.75 + 0.25*sin(uT*9.0 + bp)), up = smoothstep(0.12, 0.22, position.y) * smoothstep(-0.02, 0.07, position.z);
      transformed.y -= peck*up*0.17; transformed.z += peck*up*0.06 + up*0.012*sin(uT*2.3 + bp)*(1.0-peck); transformed.x += up*0.012*sin(uT*0.7 + bp*2.0);` }), false).name = "pigeons";
  }
  mesh(small.build()).name = "clutter";

  for (const [x, z, tx, tz] of VIEWS) spots.push({ kind: "view", x, z, yaw: Math.atan2(x - tx, z - tz) });
  return out;
}
