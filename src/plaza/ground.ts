/** Everything flat in the plaza: slate walks, pale tile, garden beds, the streets around, and the stone kerbs between them. */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { ATRIUM, PARK, STREET, rand, region, type Ctx, type Quality } from "./layout";

const HALF = 40, BED = 0.09, KERB = { h: 0.18, w: 0.2 }, CROSS = { a: 22.7, b: 25.5 }; // CROSS: where the zebras lie, from the centre
/** Height of the ground: 0 on all paving and streets, a little higher in the garden beds. */
export const groundHeight = (x: number, z: number) => (region(x, z) === "garden" ? BED : 0);

type Pt = [number, number];
interface Mask { n: number; tex: THREE.DataTexture; garden: Float32Array }

/** Region picture, softly blurred: the shader cuts it at one half, which gives crisp edges at any distance.
 *  R slate, G street, B garden (rest = tile); A = wide blur of the garden, for contact shade beside the kerbs. */
function bakeMask(n: number, anisotropy: number): Mask {
  const px = (HALF * 2) / n, at = (i: number) => (i + 0.5) * px - HALF, id = new Uint8Array(n * n), step = 4;
  const kind = (i: number, j: number) => { const r = region(at(i), at(j)); return r === "slate" ? 0 : r === "garden" ? 2 : r === "street" ? 3 : 1; };
  for (let j = 0; j < n; j += step) for (let i = 0; i < n; i += step) { // whole blocks where nothing changes, single pixels along the edges
    const k = kind(i, j), e = step - 1, same = kind(i + e, j) === k && kind(i, j + e) === k && kind(i + e, j + e) === k;
    for (let b = 0; b < step; b++) for (let a = 0; a < step; a++) id[(j + b) * n + i + a] = same ? k : kind(i + a, j + b);
  }
  const seen = new Uint8Array(n * n), few = 3 / (px * px); // slivers of garden left between two walks are paved over
  for (let o = 0; o < n * n; o++) if (id[o] === 2 && !seen[o]) {
    const bed = [o]; seen[o] = 1;
    for (let k = 0; k < bed.length; k++) for (const d of [1, -1, n, -n]) { const t = bed[k] + d; if (id[t] === 2 && !seen[t]) { seen[t] = 1; bed.push(t); } }
    if (bed.length < few) for (const t of bed) id[t] = 1;
  }
  const sum = new Float32Array(n), spare = new Float32Array(n * n);
  const blur = (a: Float32Array, radius: number, passes: number) => { // box blur in place, row by row so that it stays quick
    const k = 1 / (radius * 2 + 1);
    for (let p = 0; p < passes; p++) {
      for (let j = 0; j < n; j++) {
        const o = j * n, last = o + n - 1; let s = a[o] * radius; for (let i = 0; i < radius; i++) s += a[o + i];
        for (let i = o; i <= last; i++) { s += a[i + radius > last ? last : i + radius]; spare[i] = s * k; s -= a[i - radius < o ? o : i - radius]; }
      }
      for (let i = 0; i < n; i++) sum[i] = spare[i] * radius;
      for (let j = 0; j < radius; j++) for (let i = 0; i < n; i++) sum[i] += spare[j * n + i];
      for (let j = 0; j < n; j++) {
        const o = j * n, add = Math.min(n - 1, j + radius) * n, sub = Math.max(0, j - radius) * n;
        for (let i = 0; i < n; i++) { const s = sum[i] + spare[add + i]; a[o + i] = s * k; sum[i] = s - spare[sub + i]; }
      }
    }
    return a;
  };
  const r = Math.max(1, Math.round(0.17 / px)), layer = (k: number) => { const f = new Float32Array(n * n); for (let i = 0; i < f.length; i++) if (id[i] === k) f[i] = 1; return f; };
  const sharp = Math.max(1, r - 1), slate = blur(layer(0), sharp, 2), street = blur(layer(3), sharp, 2), garden = blur(layer(2), r, 2), wide = blur(garden.slice(), Math.round(0.4 / px), 2);
  const data = new Uint8Array(n * n * 4), byte = (v: number) => (v >= 1 ? 255 : v <= 0 ? 0 : v * 255 + 0.5);
  for (let i = 0; i < n * n; i++) { const o = i * 4; data[o] = byte(slate[i]); data[o + 1] = byte(street[i]); data[o + 2] = byte(garden[i]); data[o + 3] = byte(wide[i]); }
  const tex = new THREE.DataTexture(data, n, n);
  tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.generateMipmaps = true; tex.anisotropy = anisotropy; tex.needsUpdate = true;
  return { n, tex, garden };
}

/** Small tiling noise: R coarse clouds, G fine clouds, B grain, A streaks along x. */
function noiseTexture() {
  const S = 256, r = rand(2409), data = new Uint8Array(S * S * 4), sum = new Float32Array(S * S * 4);
  const add = (ch: number, cx: number, cy: number, k: number) => {
    const g = Float32Array.from({ length: cx * cy }, () => r()), f = (t: number) => t * t * (3 - 2 * t);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const u = (x / S) * cx, v = (y / S) * cy, i = Math.floor(u), j = Math.floor(v), a = f(u - i), b = f(v - j), p = (m: number, l: number) => g[(l % cy) * cx + (m % cx)];
      sum[(y * S + x) * 4 + ch] += k * ((p(i, j) * (1 - a) + p(i + 1, j) * a) * (1 - b) + (p(i, j + 1) * (1 - a) + p(i + 1, j + 1) * a) * b);
    }
  };
  add(0, 4, 4, 0.5); add(0, 9, 9, 0.3); add(0, 21, 21, 0.2); add(1, 16, 16, 0.4); add(1, 37, 37, 0.35); add(1, 80, 80, 0.25);
  add(2, 128, 128, 0.5); add(2, 256, 256, 0.5); add(3, 6, 90, 0.6); add(3, 17, 170, 0.4);
  for (let i = 0; i < sum.length; i++) data[i] = Math.max(0, Math.min(1, (sum[i] - 0.5) * 1.5 + 0.5)) * 255;
  const t = new THREE.DataTexture(data, S, S); t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}

/** Outlines of the garden beds (marching squares on the blurred mask), closed loops with the bed on the left, simplified. */
function outlines(m: Mask, tolerance: number): Pt[][] {
  const { n, garden: g } = m, px = (HALF * 2) / n, next = new Map<number, number>(), pts = new Map<number, Pt>();
  const edge = (i: number, j: number, vertical: boolean) => { // the crossing on the grid edge that starts at (i, j)
    const key = (j * n + i) * 2 + (vertical ? 1 : 0);
    if (!pts.has(key)) { const a = g[j * n + i], b = vertical ? g[(j + 1) * n + i] : g[j * n + i + 1], t = (0.5 - a) / (b - a); pts.set(key, [(i + 0.5 + (vertical ? 0 : t)) * px - HALF, (j + 0.5 + (vertical ? t : 0)) * px - HALF]); }
    return key;
  };
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
    const o = j * n + i, c = (g[o] > 0.5 ? 1 : 0) | (g[o + 1] > 0.5 ? 2 : 0) | (g[o + n + 1] > 0.5 ? 4 : 0) | (g[o + n] > 0.5 ? 8 : 0);
    if (!c || c === 15) continue;
    // walk the four sides; the outline enters where inside turns to outside and leaves where outside turns to inside
    const side = [() => edge(i, j, false), () => edge(i + 1, j, true), () => edge(i, j + 1, false), () => edge(i, j, true)], ins: number[] = [], outs: number[] = [];
    for (let s = 0; s < 4; s++) { const a = (c >> s) & 1, b = (c >> ((s + 1) % 4)) & 1; if (a && !b) ins.push(side[s]()); else if (!a && b) outs.push(side[s]()); }
    ins.forEach((k, s) => next.set(k, outs[s]));
  }
  const loops: Pt[][] = [];
  while (next.size) {
    const start = next.keys().next().value as number, loop: Pt[] = []; let k: number | undefined = start;
    while (k !== undefined && next.has(k)) { loop.push(pts.get(k)!); const to: number = next.get(k)!; next.delete(k); k = to; }
    if (loop.length < 8) continue;
    const half = loop.length >> 1, out = [...thin(loop.slice(0, half + 1), tolerance).slice(0, -1), ...thin([...loop.slice(half), loop[0]], tolerance).slice(0, -1)];
    if (Math.abs(area(out)) > 0.4) loops.push(out);
  }
  return loops;
}
const area = (p: Pt[]) => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0) / 2;
function thin(p: Pt[], tol: number): Pt[] { // Douglas-Peucker
  if (p.length < 3) return p;
  const a = p[0], b = p[p.length - 1], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1; let far = 0, at = 0;
  for (let i = 1; i < p.length - 1; i++) { const d = Math.abs((p[i][0] - a[0]) * dz - (p[i][1] - a[1]) * dx) / l; if (d > far) { far = d; at = i; } }
  return far < tol ? [a, b] : [...thin(p.slice(0, at + 1), tol).slice(0, -1), ...thin(p.slice(at), tol)];
}

/** Bevelled stone strip along a line, lying on its right-hand side (in x,z seen from above). uv.x = metres along it, uv.y = 0 at the foot. */
function kerb(line: Pt[], closed: boolean, h: number, w: number, low: boolean): THREE.BufferGeometry {
  const n = line.length, prof: Pt[] = low ? [[0, 0], [0, h], [w, h], [w, 0]] : [[0, 0], [0, h - 0.03], [0.03, h], [w - 0.03, h], [w, h - 0.03], [w, 0]];
  const dir = (i: number): Pt => { const a = line[(i + n) % n], b = line[(i + 1) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
  const off = line.map((_, i): Pt => { // mitred normal
    const d1 = closed || i > 0 ? dir(i - 1) : dir(i), d2 = closed || i < n - 1 ? dir(i) : dir(i - 1), mx = -d1[1] - d2[1], mz = d1[0] + d2[0], l2 = mx * mx + mz * mz, k = 2 / Math.max(l2, 1.2);
    return [mx * k, mz * k];
  });
  const pos: number[] = [], uv: number[] = [], idx: number[] = []; let along = 0;
  const quad = (a: number[], b: number[], c: number[], d: number[], u0: number, u1: number, va: number, vb: number) => { const o = pos.length / 3; pos.push(...a, ...b, ...c, ...d); uv.push(u0, va, u1, va, u1, vb, u0, vb); idx.push(o, o + 1, o + 2, o, o + 2, o + 3); };
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const j = (i + 1) % n, P = line[i], Q = line[j], l = Math.hypot(Q[0] - P[0], Q[1] - P[1]);
    const pt = (p: Pt, o: Pt, s: Pt) => [p[0] + o[0] * s[0], s[1], p[1] + o[1] * s[0]];
    for (let s = 0; s < prof.length - 1; s++) quad(pt(Q, off[j], prof[s]), pt(P, off[i], prof[s]), pt(P, off[i], prof[s + 1]), pt(Q, off[j], prof[s + 1]), along + l, along, prof[s][1] / h, prof[s + 1][1] / h);
    along += l;
  }
  if (!closed) for (const [i, flip] of [[0, false], [n - 1, true]] as const) { // end caps
    const c = prof.map((s) => [line[i][0] + off[i][0] * s[0], s[1], line[i][1] + off[i][1] * s[0]]), a = c[0], b = c[1], d = c[c.length - 2], e = c[c.length - 1];
    if (flip) quad(a, b, d, e, 0.5, 0.5, 0, 1); else quad(e, d, b, a, 0.5, 0.5, 0, 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}

/** Kerbs between the square and the traffic, open at the zebra crossings and where the atrium joins the square. */
function streetKerbs(low: boolean) {
  const { x: X, z: Z } = PARK, { a, b } = CROSS, A = ATRIUM.x, out: THREE.BufferGeometry[] = [], h = 0.12, w = 0.24;
  const O = X + STREET, S = Z + STREET;
  const lines: Pt[][] = [
    [[-a, Z], [a, Z]], // south side of the square
    [[X, -CROSS_Z.a], [X, CROSS_Z.a]], [[-X, CROSS_Z.a], [-X, -CROSS_Z.a]],
    [[b, Z], [X, Z], [X, CROSS_Z.b]], [[-X, CROSS_Z.b], [-X, Z], [-b, Z]],
    [[X, -CROSS_Z.b], [X, -Z], [b, -Z]], [[-b, -Z], [-X, -Z], [-X, -CROSS_Z.b]],
    [[a, -Z], [A, -Z], [A, -S]], [[-A, -S], [-A, -Z], [-a, -Z]],
  ];
  for (const l of lines) out.push(kerb(l.slice().reverse(), false, h, w, low));
  // far side of the streets, in front of the buildings
  out.push(kerb([[-A, -S], [-O, -S], [-O, S], [O, S], [O, -S], [A, -S]].reverse() as Pt[], false, h, w, low));
  return out;
}
const CROSS_Z = { a: CROSS.a - 2, b: CROSS.b - 2 };

function paving(ctx: Ctx, mask: Mask, noise: THREE.Texture): THREE.MeshStandardMaterial {
  const q: Quality = ctx.quality, high = q === "high", low = q === "low", mat = new THREE.MeshStandardMaterial({ roughness: 0.8 });
  const u: Record<string, THREE.Texture> = { gMask: mask.tex, gNoise: noise, gGrass: ctx.map("grass_diff", 1, true) };
  if (high) u.gGrassN = ctx.map("grass_nor");
  mat.onBeforeCompile = (s) => {
    for (const [k, v] of Object.entries(u)) s.uniforms[k] = { value: v };
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vW;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvW = (modelMatrix * vec4(position,1.0)).xyz;");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>
      varying vec3 vW; ${Object.keys(u).map((k) => `uniform sampler2D ${k};`).join(" ")}
      float gRough; vec2 gTilt; vec4 gW;
      float hash2(vec2 p){ p = fract(p*vec2(0.1031,0.1137)); p += dot(p, p.yx+33.33); return fract((p.x+p.y)*p.x*7.13); }
      // lines of width w every c metres; far away they fade into their average instead of shimmering
      float lines(float x, float c, float w, float f){
        float d = abs(fract(x/c+0.5)-0.5)*c, dw = max(w, f), a = 1.0-smoothstep(dw*0.5-f*0.5, dw*0.5+f*0.5, d);
        return mix(a*min(1.0, w/dw), w/c, clamp(f/c*2.0-1.0, 0.0, 1.0)); }
      float box(float x, float a, float b, float f){ return smoothstep(a-f, a+f, x)*(1.0-smoothstep(b-f, b+f, x)); }`)
      .replace("#include <map_fragment>", `
        vec2 p = vW.xz, fw = max(fwidth(p), vec2(1e-4)); float f1 = max(fw.x, fw.y);
        vec4 m = texture2D(gMask, p/${(HALF * 2).toFixed(1)}+0.5);
        vec3 e = max(fwidth(m.rgb)*0.75, vec3(0.012)); gW.xyz = smoothstep(0.5-e, 0.5+e, m.rgb);
        gW.w = gW.y; gW.y = max(0.0, 1.0-gW.x-gW.w-gW.z); gW /= dot(gW, vec4(1.0));
        vec4 big = texture2D(gNoise, p*0.031), fine = ${low ? "big.gggg" : "texture2D(gNoise, p*0.43)"};
        float grain = fine.b-0.5;

        // dark honed slate: 0.64 wide columns running to the cathedral, broken every 0.96
        vec2 sc = vec2(0.64, 0.96), si = floor(p/sc); float sf = 1.0-smoothstep(0.25, 0.7, f1), sh = hash2(si+7.0);
        float sj = max(lines(p.x, sc.x, 0.012, fw.x), lines(p.y, sc.y, 0.012, fw.y));
        vec3 slate = vec3(0.038,0.043,0.051)*(1.0+(sh-0.5)*0.30*sf+(big.g-0.5)*0.34+grain*0.2);
        slate = mix(slate, vec3(0.052,0.049,0.046), smoothstep(0.55, 0.9, big.r)*0.5);
        slate = mix(slate, vec3(0.15,0.152,0.15), sj*0.75);

        // pale tile: 0.64 squares in 3.2 bays framed by grey bands
        vec2 ti = floor(p/0.64); float tf = 1.0-smoothstep(0.2, 0.6, f1), th = hash2(ti+91.0);
        vec2 bay = p+1.6; float tj = max(lines(p.x, 0.64, 0.011, fw.x), lines(p.y, 0.64, 0.011, fw.y)), tb = max(lines(bay.x, 3.2, 0.24, fw.x), lines(bay.y, 3.2, 0.24, fw.y));
        vec3 tile = mix(vec3(0.42,0.365,0.285), vec3(0.50,0.445,0.36), th*tf+(1.0-tf)*0.5)*(1.0+(big.r-0.5)*0.24+(big.g-0.5)*0.16+grain*0.12);
        tile = mix(tile, vec3(0.185,0.18,0.172)*(1.0+(big.g-0.5)*0.4), tb); tile = mix(tile, tile*0.42, tj*0.8*(1.0-tb*0.6));

        // lawn, worn to soil here and there and along the kerb
        vec3 grass = ${low ? "texture2D(gGrass, p*0.3).rgb" : "mix(texture2D(gGrass, p*0.36).rgb, texture2D(gGrass, p*0.13+0.4).rgb, 0.45)"}*mix(vec3(0.34,0.66,0.26), vec3(0.62,0.88,0.36), big.r);
        float bare = smoothstep(0.62, 0.86, big.r*0.55+fine.g*0.3+big.g*0.25+(1.0-smoothstep(0.45, 0.85, m.a))*0.22);
        grass = mix(grass, vec3(0.115,0.075,0.046)*(0.75+0.5*fine.g), bare*0.7);

        // asphalt: polished wheel tracks, oil down the lane middles, white paint
        vec2 a = abs(p); bool ns = a.x > ${PARK.x.toFixed(1)}; float across = ns ? a.x-${PARK.x.toFixed(1)} : a.y-${PARK.z.toFixed(1)}, along = ns ? p.y : p.x, fa = ns ? fw.x : fw.y, fl = ns ? fw.y : fw.x;
        float lane = abs(abs(across-4.0)-2.0), track = smoothstep(0.35, 0.75, lane)*(1.0-smoothstep(0.9, 1.35, lane)), oil = 1.0-smoothstep(0.0, 0.5, lane);
        vec3 road = vec3(0.105,0.103,0.10)*(1.0+(big.g-0.5)*0.35+(big.r-0.5)*0.35+grain*0.45+track*0.16-oil*0.2*big.g);
        road *= 1.0-0.35*(1.0-smoothstep(0.0, 0.5, min(across, 8.0-across)));
        float corner = step(${PARK.x.toFixed(1)}, a.x)*step(${PARK.z.toFixed(1)}, a.y), al = abs(along);
        float ca = ns ? ${CROSS_Z.a.toFixed(2)} : ${CROSS.a.toFixed(2)}, cb = ns ? ${CROSS_Z.b.toFixed(2)} : ${CROSS.b.toFixed(2)};
        float zebra = box(al, ca, cb, fl)*lines(across-0.45, 0.9, 0.45, fa)*box(across, 0.3, 7.7, fa);
        float stopLine = (ns || p.y > 0.0 ? 1.0 : 0.0)*box(al, ca-1.0, ca-0.7, fl)*box(across, 0.4, 7.6, fa);
        float dash = box(across, 3.94, 4.06, fa)*lines(along, 4.0, 1.9, fl)*step(al, 18.0);
        float paint = max(zebra, max(stopLine, dash))*(1.0-corner)*smoothstep(0.12, 0.42, fine.g*0.55+big.b*0.15+0.32-track*0.12);
        road = mix(road, vec3(0.58,0.57,0.54), paint*0.88);

        diffuseColor.rgb = slate*gW.x+tile*gW.y+grass*gW.z+road*gW.w;
        diffuseColor.rgb *= 1.0-0.45*(1.0-gW.z)*smoothstep(0.12, 0.6, m.a); // shade at the foot of the garden kerbs
        gRough = dot(gW, vec4(0.34+sh*0.10*sf+(big.g-0.5)*0.22+sj*0.4, 0.66+tj*0.2-tb*0.1+(big.g-0.5)*0.15, 0.95, 0.90-track*0.12-paint*0.2));
        gTilt = ((vec2(sh, fract(sh*57.0))-0.5)*0.014*sf + (fine.rg-0.5)*0.012)*gW.x + (vec2(th, fract(th*57.0))-0.5)*0.012*tf*gW.y;`)
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = clamp(gRough, 0.2, 1.0);")
      .replace("#include <normal_fragment_maps>", low ? "" : `
        vec3 wn = vec3(gTilt.x, 1.0, gTilt.y);
        ${high ? "vec2 gn = texture2D(gGrassN, vW.xz*0.36).xy*2.0-1.0; wn.xz += vec2(gn.x, -gn.y)*0.8*gW.z;" : ""}
        normal = normalize((viewMatrix*vec4(wn, 0.0)).xyz);`);
  };
  mat.customProgramCacheKey = () => `plaza-ground-${q}`;
  return mat;
}

function kerbStone(noise: THREE.Texture): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color: 0xcfc6b4, roughness: 0.82 });
  mat.onBeforeCompile = (s) => {
    s.uniforms.gNoise = { value: noise };
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec2 vK; varying vec3 vW;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvK = uv; vW = position;");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec2 vK; varying vec3 vW; uniform sampler2D gNoise;").replace("#include <map_fragment>", `
      float f = max(fwidth(vK.x), 1e-4), d = abs(fract(vK.x/0.9)-0.5)*0.9, j = (1.0-smoothstep(0.006, 0.006+f, d))*min(1.0, 0.03/f), id = fract(sin(floor(vK.x/0.9+0.5)*12.99)*43758.5);
      vec4 n = texture2D(gNoise, vW.xz*0.31+vW.y);
      diffuseColor.rgb *= (0.86+0.2*id*(1.0-smoothstep(0.2, 0.6, f)))*(0.82+0.36*n.g)*(1.0-0.55*j)*mix(0.62, 1.0, smoothstep(0.0, 0.7, vK.y));`);
  };
  return mat;
}

export function buildGround(ctx: Ctx): THREE.Group {
  const g = new THREE.Group(), low = ctx.quality === "low"; g.name = "ground";
  const mask = bakeMask(ctx.quality === "high" ? 1024 : 512, low ? 1 : 4), loops = outlines(mask, low ? 0.05 : ctx.quality === "medium" ? 0.03 : 0.015);

  // the flat sheet and the raised beds share one material and one mesh
  const flat = new THREE.PlaneGeometry(HALF * 2, HALF * 2, 1, 1).rotateX(-Math.PI / 2), parts: THREE.BufferGeometry[] = [];
  const strip = (b: THREE.BufferGeometry) => { b.deleteAttribute("uv"); parts.push(b.index ? b.toNonIndexed() : b); };
  strip(flat);
  const inner = (l: Pt[]) => l.map(([x, z]) => new THREE.Vector2(x, -z)), main = Math.sign(loops.reduce((s, l) => (Math.abs(area(l)) > Math.abs(s) ? area(l) : s), 0));
  const beds = loops.filter((l) => Math.sign(area(l)) === main).map((l) => new THREE.Shape(inner(l))), holes = loops.filter((l) => Math.sign(area(l)) !== main);
  for (const h of holes) { // a paved hole belongs to the bed around it
    const [x, z] = h[0], owner = loops.filter((l) => Math.sign(area(l)) === main).findIndex((l) => { let c = false; for (let i = 0, j = l.length - 1; i < l.length; j = i++) if (l[i][1] > z !== l[j][1] > z && x < ((l[j][0] - l[i][0]) * (z - l[i][1])) / (l[j][1] - l[i][1]) + l[i][0]) c = !c; return c; });
    if (owner >= 0) beds[owner].holes.push(new THREE.Path(inner(h)));
  }
  if (beds.length) strip(new THREE.ShapeGeometry(beds, 1).rotateX(-Math.PI / 2).translate(0, BED, 0));
  const noise = noiseTexture(), mat = paving(ctx, mask, noise), sheet = new THREE.Mesh(mergeGeometries(parts), mat);
  sheet.receiveShadow = true; sheet.name = "paving"; g.add(sheet);

  const stones = [...loops.map((l) => kerb(l, true, KERB.h, KERB.w, low)), ...streetKerbs(low)];
  const kerbs = new THREE.Mesh(mergeGeometries(stones), kerbStone(noise));
  kerbs.receiveShadow = true; kerbs.castShadow = !low; kerbs.name = "kerbs"; g.add(kerbs);
  return g;
}
