import * as THREE from "three";
import { Sky } from "three/examples/jsm/objects/Sky.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { Nav, type P2 } from "./nav";

export type Quality = "high" | "medium" | "low";

/** Main island and Claude's islet: centre and radius of the lawn; the beach and the sea bed fall away from there. */
const ISLANDS = [{ x: 0, z: 0, r: 22.5 }, { x: 36, z: -11, r: 5.6 }];
export const LAB: P2 = { x: 36, z: -11 };
const LAB_ANGLE = Math.atan2(LAB.z, LAB.x), LAB_DIST = Math.hypot(LAB.x, LAB.z);
const BRIDGE = { from: 21.6, to: LAB_DIST - 4.4, half: 0.95, y: 0.2 };
export const SEA = -0.62;
const RING = 6.4; // the paved ring road between the hub and the stations

const wobble = (a: number) => Math.sin(a * 3 + 1) * 0.7 + Math.sin(a * 5 + 4) * 0.5 + Math.sin(a * 9) * 0.25;
/** How far a point is outside the nearest lawn (negative = on it). */
const shore = (x: number, z: number) => Math.min(...ISLANDS.map((i) => Math.hypot(x - i.x, z - i.z) - i.r - wobble(Math.atan2(z - i.z, x - i.x)) * (i.r > 10 ? 1 : 0.35)));
export function height(x: number, z: number) {
  const d = shore(x, z);
  return d < 0 ? 0 : Math.max(-5, -0.02 * d - 0.045 * d * d);
}
const rand = (seed: number) => () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

export interface Spot extends P2 { yaw: number; kind: "sit" | "view" | "coffee"; seat?: P2; by?: string }
export interface Pad extends P2 { r: number }

/** Mood of each office's day: where the sun stands, and how the air looks. */
const DAYS = [
  { elevation: 33, azimuth: 62, rayleigh: 1.1, turbidity: 2, clouds: 0.46, sun: 0xffe9cb, power: 4.2, gain: 0.36, haze: 0xa9c0d4 }, // warm afternoon
  { elevation: 17, azimuth: -64, rayleigh: 1.8, turbidity: 3, clouds: 0.42, sun: 0xffcf9c, power: 4, gain: 0.42, haze: 0xc2bdb4 }, // early morning
  { elevation: 7, azimuth: 205, rayleigh: 2.6, turbidity: 6, clouds: 0.5, sun: 0xffa566, power: 3.4, gain: 0.4, haze: 0xcfa387 }, // sunset over the sea
  { elevation: 55, azimuth: 30, rayleigh: 0.8, turbidity: 3, clouds: 0.62, sun: 0xffffff, power: 3.6, gain: 0.33, haze: 0xb6c4cf }, // bright, cloudy noon
];

export class Scenery {
  readonly group = new THREE.Group();
  readonly nav: Nav;
  readonly spots: Spot[] = [];
  readonly ready: Promise<void>;
  private sky = new Sky();
  private sun = new THREE.DirectionalLight(0xffffff, 3);
  private fill = new THREE.HemisphereLight(0xcfe2ff, 0x6b6a4f, 0.35);
  private time = { value: 0 };
  private models: Record<string, THREE.Object3D> = {};
  private tex = new THREE.TextureLoader();
  private maxAniso: number;

  constructor(private scene: THREE.Scene, private renderer: THREE.WebGLRenderer, private quality: Quality, private pads: Pad[]) {
    this.maxAniso = quality === "low" ? 1 : Math.min(quality === "high" ? 8 : 4, renderer.capabilities.getMaxAnisotropy());
    scene.add(this.group);
    scene.fog = new THREE.Fog(0xffffff, 70, 480);
    this.sky.scale.setScalar(900);
    // The sky comes out many times brighter than the ground; bring it (and the sun's disc) into the camera's range.
    const m = this.sky.material; m.uniforms.gain = { value: 1 };
    m.fragmentShader = m.fragmentShader.replace("void main() {", "uniform float gain;\nvoid main() {").replace(/gl_FragColor = vec4\( texColor, 1\.0 \)/, "gl_FragColor = vec4( min( texColor * gain, vec3( 5.0 ) ), 1.0 )");
    this.group.add(this.sky, this.sun, this.sun.target, this.fill);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.setScalar(quality === "high" ? 4096 : quality === "medium" ? 2048 : 1024);
    this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.03; this.sun.shadow.radius = 3;
    Object.assign(this.sun.shadow.camera, { left: -30, right: 46, top: 32, bottom: -32, near: 1, far: 170 });

    this.nav = new Nav(-25, -25, 43, 25, (x, z) => this.onBridge(x, z) || shore(x, z) < -0.3);
    this.setDay(0);
    this.terrain(); this.sea(); this.bridge(); this.hills();
    this.ready = this.load();
  }

  // ---------------------------------------------------------------- light and air
  setDay(i: number) {
    const d = DAYS[i % DAYS.length], u = this.sky.material.uniforms;
    const dir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - d.elevation), THREE.MathUtils.degToRad(d.azimuth));
    u.sunPosition.value.copy(dir); u.rayleigh.value = d.rayleigh; u.turbidity.value = d.turbidity;
    u.cloudCoverage.value = d.clouds; u.gain.value = d.gain; u.mieCoefficient.value = 0.004; u.mieDirectionalG.value = 0.8; u.cloudDensity.value = 0.45;
    this.sun.color.setHex(d.sun); this.sun.intensity = d.power;
    this.sun.position.copy(dir).multiplyScalar(80).add(this.sun.target.position);
    (this.scene.fog as THREE.Fog).color.setHex(d.haze);
    if (this.quality === "low") { this.fill.intensity = 2.4; return; } // no graphics card: plain sky light instead of reflections
    // Reflections and soft light come from this same sky.
    const pmrem = new THREE.PMREMGenerator(this.renderer), room = new THREE.Scene();
    u.showSunDisc.value = 0; room.add(this.sky);
    const ground = new THREE.Mesh(new THREE.CircleGeometry(400, 24), new THREE.MeshBasicMaterial({ color: 0x4e5b46 }));
    ground.rotation.x = -Math.PI / 2; ground.position.y = -6; room.add(ground);
    const old = this.scene.environment;
    this.scene.environment = pmrem.fromScene(room, 0.02, 0.1, 2000).texture;
    this.scene.environmentIntensity = 1.05;
    old?.dispose(); pmrem.dispose(); ground.geometry.dispose();
    u.showSunDisc.value = 1; this.group.add(this.sky);
  }

  tick(t: number) { this.time.value = t; this.sky.material.uniforms.time.value = t; }

  private onBridge(x: number, z: number) {
    const along = x * Math.cos(LAB_ANGLE) + z * Math.sin(LAB_ANGLE), across = -x * Math.sin(LAB_ANGLE) + z * Math.cos(LAB_ANGLE);
    return along > BRIDGE.from && along < BRIDGE.to && Math.abs(across) < BRIDGE.half - 0.25;
  }
  /** Height of the floor you stand on: lawn, wooden deck or bridge. */
  floor(x: number, z: number) {
    let y = this.onBridge(x, z) ? BRIDGE.y : Math.max(0, height(x, z));
    for (const p of this.pads) { const d = p.r - Math.hypot(x - p.x, z - p.z); if (d > -0.15) y = Math.max(y, DECK * THREE.MathUtils.clamp((d + 0.15) / 0.3, 0, 1)); }
    return y;
  }

  map(name: string, repeat = 1, color = false) {
    const t = this.tex.load(`/world/tex/${name}.webp`);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.setScalar(repeat); t.anisotropy = this.maxAniso;
    if (color) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  /** Paths drawn from above: white where paving shows. The same picture keeps grass off the paths. */
  private paths() {
    const S = 1024, W = 64, c = document.createElement("canvas"); c.width = c.height = S;
    const g = c.getContext("2d", { willReadFrequently: true })!, px = (v: number) => (v / W + 0.5) * S;
    g.fillStyle = "#000"; g.fillRect(0, 0, S, S);
    g.strokeStyle = g.fillStyle = "#fff"; g.lineCap = "round";
    g.lineWidth = (2.3 / W) * S; g.beginPath(); g.arc(px(0), px(0), (RING / W) * S, 0, 7); g.stroke();
    g.lineWidth = (1.7 / W) * S;
    const line = (...p: [number, number][]) => { g.beginPath(); p.forEach(([x, z], i) => (i ? g.lineTo(px(x), px(z)) : g.moveTo(px(x), px(z)))); g.stroke(); };
    for (const p of this.pads) if (Math.hypot(p.x, p.z) < 25) line([0, 0], [p.x, p.z]);
    line([0, 0], [Math.cos(LAB_ANGLE) * 22, Math.sin(LAB_ANGLE) * 22]);
    for (const s of SEATS) line([s.x, s.z], [s.x * (RING / Math.hypot(s.x, s.z)), s.z * (RING / Math.hypot(s.x, s.z))]);
    const data = g.getImageData(0, 0, S, S).data;
    const paved = (x: number, z: number) => { const i = Math.round(px(z)) * S + Math.round(px(x)); return Math.abs(x) < W / 2 && Math.abs(z) < W / 2 && data[i * 4] > 100; };
    const tex = new THREE.CanvasTexture(c); tex.flipY = false;
    return { tex, paved, W };
  }
  private paved: (x: number, z: number) => boolean = () => false;

  private terrain() {
    const geo = new THREE.PlaneGeometry(110, 90, 220, 180).rotateX(-Math.PI / 2).translate(12, 0, 0);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) pos.setY(i, height(pos.getX(i), pos.getZ(i)));
    geo.computeVertexNormals();
    const { tex, paved, W } = this.paths(); this.paved = paved;
    const mat = new THREE.MeshStandardMaterial({ roughness: 1 });
    const t = { mask: tex, gC: this.map("grass_diff", 1, true), gN: this.map("grass_nor"), pC: this.map("pavers_diff", 1, true), pN: this.map("pavers_nor"), pA: this.map("pavers_arm"), sC: this.map("sand_diff", 1, true), sN: this.map("sand_nor") };
    mat.onBeforeCompile = (s) => {
      for (const [k, v] of Object.entries(t)) s.uniforms[k] = { value: v };
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vW; varying vec3 vWN;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvW = (modelMatrix * vec4(position,1.0)).xyz; vWN = normal;");
      s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>
        varying vec3 vW; varying vec3 vWN; uniform sampler2D mask, gC, gN, pC, pN, pA, sC, sN; vec3 blend; float macro;
        float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
        float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x),f.y); }`)
        .replace("#include <map_fragment>", `
          vec2 q = vW.xz; float n1 = vn(q*1.7), n2 = vn(q*0.21+7.0); macro = n2;
          float road = smoothstep(0.42, 0.58, texture2D(mask, q/${W.toFixed(1)}+0.5).r + (n1-0.5)*0.16);
          float beach = smoothstep(-0.02, -0.16, vW.y + (n1-0.5)*0.07);
          blend = vec3(road*(1.0-beach), beach, 0.0);
          vec3 grass = ${this.quality === "low" ? "texture2D(gC, q*0.36).rgb" : "mix(texture2D(gC, q*0.36).rgb, texture2D(gC, q*0.13+0.4).rgb, 0.45)"} * mix(vec3(0.66,0.86,0.42), vec3(1.05,1.08,0.62), n2*0.75+n1*0.25);
          vec3 sand = texture2D(sC, q*0.22).rgb * mix(vec3(0.42,0.38,0.33), vec3(1.25,1.18,1.05), smoothstep(${(SEA - 0.05).toFixed(2)}, ${(SEA + 0.28).toFixed(2)}, vW.y));
          vec3 pave = texture2D(pC, q*0.34).rgb * (0.86+0.3*n2);
          diffuseColor.rgb *= mix(mix(grass, pave, blend.x), sand, blend.y);`)
        .replace("#include <roughnessmap_fragment>", "float roughnessFactor = mix(0.95, texture2D(pA, vW.xz*0.34).g, blend.x); roughnessFactor = mix(roughnessFactor, mix(0.35, 0.95, smoothstep(-0.62,-0.3,vW.y)), blend.y);")
        .replace("#include <normal_fragment_maps>", this.quality === "low" ? "" : `
          vec3 tn = mix(mix(texture2D(gN, vW.xz*0.36).xyz, texture2D(pN, vW.xz*0.34).xyz, blend.x), texture2D(sN, vW.xz*0.22).xyz, blend.y)*2.0-1.0;
          normal = normalize((viewMatrix * vec4(normalize(vWN + vec3(tn.x, 0.0, -tn.y)*0.9), 0.0)).xyz);`);
    };
    const m = new THREE.Mesh(geo, mat); m.receiveShadow = true; m.name = "ground"; this.group.add(m);
  }

  private sea() {
    const geo = new THREE.PlaneGeometry(1200, 1200, 1, 1).rotateX(-Math.PI / 2);
    const mat = new THREE.MeshPhysicalMaterial({ color: 0x0d4a5c, roughness: 0.09, transparent: true, envMapIntensity: 1.5, specularIntensity: 1 });
    const normals = this.map("water");
    // Depth of the sea bed, so the water can turn clear and foamy at the beach
    const N = 256, x0 = -43, z0 = -45, sx = 110, sz = 90, depth = new Uint8Array(N * N * 4);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      depth[(j * N + i) * 4] = THREE.MathUtils.clamp((SEA - height(x0 + ((i + 0.5) / N) * sx, z0 + ((j + 0.5) / N) * sz)) / 4, 0, 1) * 255; depth[(j * N + i) * 4 + 3] = 255;
    }
    const dt = new THREE.DataTexture(depth, N, N); dt.magFilter = dt.minFilter = THREE.LinearFilter; dt.needsUpdate = true;
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { uT: this.time, wN: { value: normals }, bed: { value: dt } });
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vW;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvW = (modelMatrix * vec4(position,1.0)).xyz;");
      s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vW; uniform float uT; uniform sampler2D wN, bed; vec3 wn; float deep;")
        .replace("#include <map_fragment>", `
          vec2 q = vW.xz; float far = clamp(length(cameraPosition - vW)/260.0, 0.0, 1.0);
          wn = (texture2D(wN, q*0.11+vec2(uT*0.018,uT*0.011)).xyz + texture2D(wN, q*0.047-vec2(uT*0.009,uT*-0.013)).xyz + texture2D(wN, q*0.013+uT*0.002).xyz)/1.5 - 1.0;
          vec2 b = (q - vec2(${x0}.0,${z0}.0))/vec2(${sx}.0,${sz}.0); vec2 e = step(vec2(0.0),b)*step(b,vec2(1.0));
          deep = mix(1.0, texture2D(bed, b).r, e.x*e.y);
          vec3 tone = mix(vec3(0.10,0.42,0.42), diffuseColor.rgb, smoothstep(0.0,0.6,deep));
          float wave = sin(deep*120.0 - uT*1.1 + wn.x*3.0);
          float foam = smoothstep(0.055, 0.0, deep) * smoothstep(0.1, 0.9, wave*0.5+0.5 + wn.y*0.5);
          diffuseColor.rgb = mix(tone, vec3(0.93), foam);
          diffuseColor.a = max(smoothstep(0.0, 0.34, deep)*0.86+0.1, foam*0.85) * smoothstep(0.0, 0.012, deep);`)
        .replace("#include <normal_fragment_maps>", "normal = normalize((viewMatrix * vec4(normalize(vec3(wn.x*mix(0.34,0.12,far), 1.0, wn.y*mix(0.34,0.12,far))), 0.0)).xyz);");
    };
    const m = new THREE.Mesh(geo, mat); m.position.y = SEA; m.receiveShadow = true; m.renderOrder = 1; this.group.add(m);
  }

  private wood?: THREE.MeshStandardMaterial;
  woodMat() {
    return this.wood ??= new THREE.MeshStandardMaterial({ map: this.map("deck_diff", 1, true), normalMap: this.map("deck_nor"), roughnessMap: this.map("deck_arm"), color: 0xffffff });
  }

  private bridge() {
    const len = BRIDGE.to - BRIDGE.from, g = new THREE.Group(), wood = this.woodMat();
    const post = new THREE.MeshStandardMaterial({ color: 0x5d4632, roughness: 0.85 }), rope = new THREE.MeshStandardMaterial({ color: 0xb59c74, roughness: 1 });
    const deck = new THREE.BoxGeometry(len, 0.1, BRIDGE.half * 2), uv = deck.attributes.uv, p = deck.attributes.position;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, p.getZ(i) / 2.2, p.getX(i) / 2.2);
    const d = new THREE.Mesh(deck, wood); d.position.y = BRIDGE.y - 0.05; d.castShadow = d.receiveShadow = true; g.add(d);
    const posts: THREE.BufferGeometry[] = [], ropes: THREE.BufferGeometry[] = [], n = Math.round(len / 2.2);
    for (const s of [-1, 1]) for (let i = 0; i <= n; i++) {
      const x = -len / 2 + (i / n) * len, z = s * (BRIDGE.half - 0.04);
      posts.push(new THREE.CylinderGeometry(0.055, 0.065, 3.4, 10).translate(x, BRIDGE.y - 0.75, z));
      if (i < n) ropes.push(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(new THREE.Vector3(x, BRIDGE.y + 0.86, z), new THREE.Vector3(x + len / n / 2, BRIDGE.y + 0.58, z), new THREE.Vector3(x + len / n, BRIDGE.y + 0.86, z)), 8, 0.022, 6));
    }
    for (const [list, m] of [[posts, post], [ropes, rope]] as const) { const mesh = new THREE.Mesh(mergeGeometries(list), m); mesh.castShadow = mesh.receiveShadow = true; g.add(mesh); }
    const mid = (BRIDGE.from + BRIDGE.to) / 2;
    g.position.set(Math.cos(LAB_ANGLE) * mid, 0, Math.sin(LAB_ANGLE) * mid); g.rotation.y = -LAB_ANGLE;
    this.group.add(g);
    for (const s of [-1, 1]) this.nav.block(g.position.x - Math.sin(LAB_ANGLE) * s * 1.45, g.position.z + Math.cos(LAB_ANGLE) * s * 1.45, len / 2, 0.03, -LAB_ANGLE);
  }

  /** Hazy headlands on the horizon, so the sea has a far side. */
  private hills() {
    const r = rand(9), list: THREE.BufferGeometry[] = [];
    for (let k = 0; k < 7; k++) {
      const a = -2.9 + k * 0.52 + r() * 0.25, dist = 190 + r() * 90, w = 46 + r() * 60, h = 9 + r() * 17;
      const g = new THREE.PlaneGeometry(2, 2, 42, 20).rotateX(-Math.PI / 2), p = g.attributes.position, s1 = r() * 9, s2 = r() * 9;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), z = p.getZ(i), e = Math.max(0, 1 - x * x) * Math.max(0, 1 - z * z);
        p.setXYZ(i, x * w, -3 + h * e * (0.75 + 0.35 * Math.sin(x * 4 + s1) + 0.18 * Math.sin(x * 11 + z * 6 + s2) + 0.08 * Math.sin(x * 27 + z * 19)), z * w * 0.35);
      }
      list.push(g.rotateY(-a - Math.PI / 2).translate(Math.cos(a) * dist, 0, Math.sin(a) * dist));
    }
    const g = mergeGeometries(list); g.computeVertexNormals();
    this.group.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x4d6341, roughness: 1 })));
  }

  // ---------------------------------------------------------------- models
  private async load() {
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    const names = ["tree1", "tree2", "tree3", "bush", "desk", "laptop", "armchair", "plant", "bench", "table", "cart", "lamp", "boulder"];
    await Promise.all(names.map(async (n) => {
      const { scene } = await loader.loadAsync(`/world/${n}.glb`);
      scene.updateMatrixWorld(true);
      scene.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = m.receiveShadow = true; const mat = m.material as THREE.MeshStandardMaterial; if (mat.map) mat.map.anisotropy = this.maxAniso; } });
      this.models[n] = scene;
    }));
    this.plant();
  }

  /** A copy of a loaded model, standing at x/z. */
  place(name: string, parent: THREE.Object3D, x: number, z: number, { y = 0, yaw = 0, scale = 1.2 } = {}) {
    const src = this.models[name]; if (!src) return null;
    const o = src.clone(true); const g = new THREE.Group(); g.add(o);
    g.position.set(x, y, z); g.rotation.y = yaw; g.scale.setScalar(scale); parent.add(g);
    return g;
  }

  /** Many copies of one model in one draw call per material. */
  private scatter(name: string, at: { x: number; z: number; s: number; a: number; y?: number }[], wind = 0) {
    const src = this.models[name], m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    if (!at.length) return;
    src.traverse((o) => {
      const mesh = o as THREE.Mesh; if (!mesh.isMesh) return;
      let mat = mesh.material as THREE.MeshStandardMaterial;
      if (wind && mat.name === "Leaf") { mat = mat.clone(); mat.color.setRGB(1.5, 1.42, 0.8); this.sway(mat, wind); }
      // The files store compressed whole-number coordinates; unpack them before moving anything.
      const geo = mesh.geometry.clone();
      for (const k of ["position", "normal"]) {
        const a = geo.attributes[k], f = new Float32Array(a.count * 3);
        for (let i = 0; i < a.count; i++) { f[i * 3] = a.getX(i); f[i * 3 + 1] = a.getY(i); f[i * 3 + 2] = a.getZ(i); }
        geo.setAttribute(k, new THREE.BufferAttribute(f, 3));
      }
      geo.applyMatrix4(mesh.matrixWorld);
      const inst = new THREE.InstancedMesh(geo, mat, at.length);
      at.forEach((p, i) => inst.setMatrixAt(i, m4.compose(new THREE.Vector3(p.x, p.y ?? height(p.x, p.z), p.z), q.setFromAxisAngle(up, p.a), new THREE.Vector3(p.s, p.s, p.s))));
      if (mat.name === "Leaf") { const c = new THREE.Color(); at.forEach((p, i) => inst.setColorAt(i, c.setHSL(0.2 + (p.a % 1) * 0.07, 0.3, 0.72 + (p.a % 0.7) * 0.3))); }
      inst.castShadow = inst.receiveShadow = true; this.group.add(inst);
    });
  }

  private sway(mat: THREE.Material, amount: number) {
    mat.onBeforeCompile = (s) => {
      s.uniforms.uT = this.time;
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nuniform float uT;").replace("#include <begin_vertex>", `#include <begin_vertex>
        vec4 wp = instanceMatrix * vec4(position,1.0); float g = max(0.0, position.y);
        transformed.x += (sin(uT*1.1+wp.x*0.35)+0.4*sin(uT*3.1+wp.z*1.7+wp.y))*g*g*${amount.toFixed(4)};
        transformed.z += (cos(uT*0.9+wp.z*0.4)+0.4*sin(uT*2.7+wp.x*1.9))*g*g*${amount.toFixed(4)};`);
    };
  }

  private plant() {
    const r = rand(4242), away = (x: number, z: number, d: number) => this.pads.every((p) => Math.hypot(p.x - x, p.z - z) > p.r + d) && SEATS.every((s) => Math.hypot(s.x - x, s.z - z) > d + 0.9);
    // Benches, coffee cart, lamps
    for (const s of SEATS) {
      const yaw = s.yaw, fx = -Math.sin(yaw), fz = -Math.cos(yaw);
      if (s.kind === "coffee") {
        this.place("cart", this.group, s.x, s.z, { yaw, scale: 1.25 });
        this.nav.block(s.x - Math.cos(yaw) * 0.35, s.z + Math.sin(yaw) * 0.35, 1.5, 0.75, yaw);
        for (const o of [-0.5, 0.5]) this.spots.push({ kind: "coffee", x: s.x + fx * 1.75 + Math.cos(yaw) * o * 1.6, z: s.z + fz * 1.75 - Math.sin(yaw) * o * 1.6, yaw: yaw + Math.PI });
        continue;
      }
      this.place("bench", this.group, s.x, s.z, { yaw: yaw + Math.PI, scale: 1.25 });
      this.nav.block(s.x, s.z, 1.0, 0.35, yaw);
      for (const o of [-0.45, 0.45]) this.spots.push({ kind: "sit", x: s.x + fx * 0.95 + Math.cos(yaw) * o, z: s.z + fz * 0.95 - Math.sin(yaw) * o, yaw, seat: { x: s.x + fx * 0.02 + Math.cos(yaw) * o, z: s.z + fz * 0.02 - Math.sin(yaw) * o } });
    }
    for (const a of [0.35, 1.25, 1.9, 2.75, 3.6, 4.7, 5.6]) {
      const x = Math.cos(a) * (RING + 1.55), z = Math.sin(a) * (RING + 1.55);
      if (!away(x, z, 0.3)) continue;
      // The lantern is a wall lamp, so it gets a post to hang on, reaching over the path
      const iron = new THREE.MeshStandardMaterial({ color: 0x22262a, roughness: 0.5, metalness: 0.7 });
      const post = new THREE.Mesh(mergeGeometries([
        new THREE.CylinderGeometry(0.035, 0.055, 3.5, 14).translate(0, 1.75, 0), new THREE.CylinderGeometry(0.09, 0.13, 0.32, 16).translate(0, 0.16, 0), new THREE.SphereGeometry(0.06, 14, 10).translate(0, 3.52, 0),
      ]), iron);
      post.position.set(x, 0, z); post.castShadow = true; this.group.add(post);
      this.place("lamp", this.group, x, z, { y: 2.35, yaw: Math.atan2(-Math.cos(a), -Math.sin(a)), scale: 0.72 }); this.nav.block(x, z, 0.12, 0.12, 0, true);
    }
    for (const a of [0.55, 1.35, 1.8, 2.6, 3.7, 4.3, 5.1]) this.spots.push({ kind: "view", x: Math.cos(a) * 20.2, z: Math.sin(a) * 20.2, yaw: Math.atan2(-Math.cos(a), -Math.sin(a)) });

    // Trees around the rim, clear of the stations, the bridge and the view from the front
    const trees: { x: number; z: number; s: number; a: number; k: number }[] = [];
    for (let i = 0; i < 1500 && trees.length < (this.quality === "low" ? 18 : 30); i++) {
      const a = r() * Math.PI * 2, d = 14 + r() * 7.4, x = Math.cos(a) * d, z = Math.sin(a) * d;
      if (z > 5 && Math.abs(x) < 15) continue;
      if (!away(x, z, 1.3) || this.paved(x, z) || this.spots.some((s) => Math.hypot(s.x - x, s.z - z) < 1.8)) continue;
      if (Math.abs(Math.atan2(Math.sin(a - LAB_ANGLE), Math.cos(a - LAB_ANGLE))) < 0.17 || trees.some((t) => Math.hypot(t.x - x, t.z - z) < 2.7)) continue;
      trees.push({ x, z, s: 4.2 + r() * 3, a: r() * 6, k: Math.floor(r() * 3) });
    }
    trees.push({ x: LAB.x + 3.6, z: LAB.z - 2.9, s: 5.2, a: 1, k: 0 }, { x: LAB.x - 1.6, z: LAB.z - 4.5, s: 4.4, a: 3, k: 2 });
    for (let k = 0; k < 3; k++) this.scatter(`tree${k + 1}`, trees.filter((t) => t.k === k), 0.02);
    for (const t of trees) this.nav.block(t.x, t.z, 0.28, 0.28, 0, true);

    const near = (n: number, dMin: number, dMax: number, s0: number, s1: number, gap: number, solid = 0) => {
      const out: { x: number; z: number; s: number; a: number }[] = [];
      for (let i = 0; i < n * 40 && out.length < n; i++) {
        const a = r() * Math.PI * 2, d = dMin + r() * (dMax - dMin), x = Math.cos(a) * d, z = Math.sin(a) * d;
        if (!away(x, z, gap) || this.paved(x, z) || this.spots.some((s) => Math.hypot(s.x - x, s.z - z) < 1.3) || Math.abs(Math.atan2(Math.sin(a - LAB_ANGLE), Math.cos(a - LAB_ANGLE))) < 0.12) continue;
        out.push({ x, z, s: s0 + r() * (s1 - s0), a: r() * 6 });
        if (solid) this.nav.block(x, z, solid, solid, 0, true);
      }
      return out;
    };
    this.scatter("bush", near(this.quality === "low" ? 8 : 16, 9, 21, 0.8, 1.4, 0.5, 0.4), 0.03);
    this.scatter("bush", near(this.quality === "low" ? 0 : 34, 8.6, 21.5, 0.25, 0.5, 0.2), 0.03);
    this.scatter("boulder", near(20, 21.8, 25.5, 0.35, 1.25, 0.5, 0.5).map((b) => ({ ...b, y: height(b.x, b.z) - 0.12 })));
    this.grass(r);
  }

  private grass(r: () => number) {
    const n = { high: 90000, medium: 34000, low: 0 }[this.quality]; if (!n) return;
    const blade = (a: number, ox: number, oz: number, h: number) => new THREE.PlaneGeometry(0.02, h, 1, 2).translate(0, h / 2, 0).rotateX(0.22).rotateY(a).translate(ox, 0, oz);
    const g = mergeGeometries([blade(0, 0, 0, 0.13), blade(2.1, 0.06, 0.03, 0.09), blade(4.2, -0.05, 0.06, 0.11), blade(5.3, 0.02, -0.07, 0.1)]);
    const p = g.attributes.position; // taper to a tip; normals up, so blades are lit like the lawn
    for (let i = 0; i < p.count; i++) { const k = (i % 6) < 2 ? 0.12 : 1; if (k < 1) { const j = i - (i % 6), cx = (p.getX(j) + p.getX(j + 1)) / 2, cz = (p.getZ(j) + p.getZ(j + 1)) / 2; p.setX(i, cx + (p.getX(i) - cx) * k); p.setZ(i, cz + (p.getZ(i) - cz) * k); } g.attributes.normal.setXYZ(i, 0, 1, 0); }
    const mat = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 1, envMapIntensity: 0.45 }); this.sway(mat, 1.6);
    const wind = mat.onBeforeCompile; // blades are seen from both sides, but always lit like the lawn they stand on
    mat.onBeforeCompile = (s, r) => { wind.call(mat, s, r); s.fragmentShader = s.fragmentShader.replace("#include <normal_fragment_begin>", "#include <normal_fragment_begin>\nnormal = normalize(vNormal);"); };
    const inst = new THREE.InstancedMesh(g, mat, n), m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), c = new THREE.Color();
    let k = 0;
    for (let i = 0; i < n * 3 && k < n; i++) {
      const isl = r() < 0.94 ? ISLANDS[0] : ISLANDS[1], a = r() * Math.PI * 2, d = Math.sqrt(r()) * (isl.r + 1), x = isl.x + Math.cos(a) * d, z = isl.z + Math.sin(a) * d;
      if (shore(x, z) > -0.2 || this.paved(x, z) || this.pads.some((o) => Math.hypot(o.x - x, o.z - z) < o.r + 0.12)) continue;
      const s = 0.55 + r() * 0.75;
      inst.setMatrixAt(k, m.compose(new THREE.Vector3(x, 0, z), q.setFromAxisAngle(up, r() * 6), new THREE.Vector3(s, s, s)));
      inst.setColorAt(k++, c.setHSL(0.2 + r() * 0.07, 0.55 + r() * 0.12, 0.15 + r() * 0.1));
    }
    inst.count = k; inst.receiveShadow = true; inst.frustumCulled = false; this.group.add(inst);
  }
}

export const DECK = 0.14;
/** Benches and the coffee cart. `yaw` 0 faces −z. */
const SEATS: { x: number; z: number; yaw: number; kind: "sit" | "coffee" }[] = [
  { x: 0, z: -9.6, yaw: Math.PI, kind: "sit" },
  { x: -9.2, z: 9.0, yaw: -Math.PI / 4, kind: "sit" }, { x: 9.2, z: 9.0, yaw: Math.PI / 4, kind: "sit" },
  { x: -13.8, z: -4.6, yaw: -Math.PI / 2 - 0.3, kind: "coffee" },
  { x: 14.5, z: 10.5, yaw: Math.PI + 0.9, kind: "sit" }, { x: -17.5, z: 5.5, yaw: Math.PI / 2, kind: "sit" },
];
