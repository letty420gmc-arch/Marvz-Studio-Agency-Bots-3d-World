import * as THREE from "three";
import { Sky } from "three/examples/jsm/objects/Sky.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { Nav, type P2 } from "./nav";
import { mark, SunShadow } from "./shadows";
import { ALL_PADS, ATRIUM, DECK, PADS, PARK, walkable, type Ctx, type Quality, type Spot } from "./plaza/layout";
import { buildGround } from "./plaza/ground";
import { buildCathedral } from "./plaza/cathedral";
import { buildBuildings } from "./plaza/buildings";
import { buildFurniture } from "./plaza/furniture";
import { buildFlora } from "./plaza/flora";

export { DECK, type Quality, type Spot };
/** Claude's corner of the square. */
export const LAB: P2 = PADS[7];

export interface Placement extends P2 { y?: number; yaw?: number; scale?: number }

/** Mood of each office's day. The cathedral's front faces +z, so the sun always stands on that side (azimuth 0 = straight in front of it). */
const DAYS = [
  { elevation: 40, azimuth: -40, rayleigh: 0.9, turbidity: 2, clouds: 0.44, sun: 0xffdcae, power: 5.6, gain: 0.36, haze: 0xb4cbdc }, // warm afternoon
  { elevation: 30, azimuth: 48, rayleigh: 1.5, turbidity: 3, clouds: 0.38, sun: 0xffd9ae, power: 4.9, gain: 0.38, haze: 0xc6cdcf }, // early morning
  { elevation: 25, azimuth: -34, rayleigh: 2.1, turbidity: 5, clouds: 0.46, sun: 0xffae6a, power: 5.4, gain: 0.42, haze: 0xd8bda0 }, // golden hour
  { elevation: 60, azimuth: 24, rayleigh: 0.7, turbidity: 2, clouds: 0.58, sun: 0xfffaf0, power: 4.4, gain: 0.34, haze: 0xbdd0de }, // bright noon with big clouds
];

export class Scenery {
  readonly group = new THREE.Group();
  readonly nav = new Nav(-PARK.x - 1, ATRIUM.z0 - 1, PARK.x + 1, PARK.z + 1, walkable);
  readonly spots: Spot[] = [];
  readonly ready: Promise<void>;
  readonly shadows: SunShadow;
  private sky = new Sky();
  private sun = new THREE.DirectionalLight(0xffffff, 3);
  private fill = new THREE.HemisphereLight(0xcfe2ff, 0x8a7f6a, 0.3);
  private time = { value: 0 };
  private models: Record<string, THREE.Object3D> = {};
  private tex = new THREE.TextureLoader();
  private maxAniso: number;
  private day = -1;
  private baked: THREE.WebGLRenderTarget[] = [];

  /** `prepare` gets shaders ready for a finished part of the plaza before it is shown. */
  constructor(private scene: THREE.Scene, private renderer: THREE.WebGLRenderer, private quality: Quality, private prepare: (g: THREE.Object3D) => Promise<unknown>) {
    this.maxAniso = quality === "low" ? 1 : Math.min(quality === "high" ? 8 : 4, renderer.capabilities.getMaxAnisotropy());
    scene.add(this.group);
    scene.fog = new THREE.Fog(0xffffff, 75, 420);
    this.sky.scale.setScalar(900);
    // The sky comes out many times brighter than the ground; bring it (and the sun's disc) into the camera's range.
    const m = this.sky.material; m.uniforms.gain = { value: 1 };
    m.fragmentShader = m.fragmentShader.replace("void main() {", "uniform float gain;\nvoid main() {").replace(/gl_FragColor = vec4\( texColor, 1\.0 \)/, "gl_FragColor = vec4( min( texColor * gain, vec3( 5.0 ) ), 1.0 )");
    this.group.add(this.sun, this.sun.target, this.fill);
    const { shadow } = this.sun;
    this.sun.castShadow = true;
    shadow.mapSize.setScalar(quality === "high" ? 3072 : quality === "medium" ? 2048 : 1024);
    shadow.bias = -0.0004; shadow.normalBias = 0.045; shadow.radius = quality === "high" ? 2 : 1.4;
    this.shadows = new SunShadow(renderer, scene, this.sun, quality === "high" ? 30 : quality === "medium" ? 48 : 300);
    this.setDay(0);
    // Something to stand on from the very first frame.
    this.show(buildGround(this.ctx()));
    this.ready = this.load();
  }

  private ctx(): Ctx {
    return { quality: this.quality, time: this.time, map: (n, r, c) => this.map(n, r, c), models: this.models, nav: this.nav, spots: this.spots };
  }

  private show(g: THREE.Group) {
    mark(g, false); g.updateMatrixWorld(true);
    g.traverse((o) => { o.matrixAutoUpdate = false; }); // nothing in the plaza moves: no need to work out where it is every frame
    this.group.add(g); this.shadows.invalidate();
  }

  // ---------------------------------------------------------------- light and air
  setDay(i: number) {
    i %= DAYS.length;
    if (i === this.day) return;
    this.day = i;
    const d = DAYS[i], u = this.sky.material.uniforms, r = this.renderer;
    const dir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - d.elevation), THREE.MathUtils.degToRad(d.azimuth));
    u.sunPosition.value.copy(dir); u.rayleigh.value = d.rayleigh; u.turbidity.value = d.turbidity; u.time.value = i * 900;
    u.cloudCoverage.value = d.clouds; u.gain.value = d.gain; u.mieCoefficient.value = 0.004; u.mieDirectionalG.value = 0.8; u.cloudDensity.value = 0.45;
    this.sun.color.setHex(d.sun); this.sun.intensity = d.power;
    this.aim(dir);
    (this.scene.fog as THREE.Fog).color.setHex(d.haze);
    this.fill.intensity = this.quality === "low" ? 1.7 : 0.12; // no graphics card: plain sky light instead of reflections

    // The sky's clouds are costly to work out for every pixel, so they are painted once, onto a cube around the world.
    const room = new THREE.Scene(), disc = new THREE.CircleGeometry(800, 32).rotateX(-Math.PI / 2);
    const land = new THREE.Mesh(disc, new THREE.MeshBasicMaterial({ color: d.haze })); land.position.y = -5; room.add(this.sky, land);
    const old = this.baked; this.baked = [];
    if (this.quality !== "low") {
      // Reflections and soft light come from this same sky, and from the sunlit paving below.
      u.showSunDisc.value = 0; land.material.color.setHex(0x8b8069);
      const pmrem = new THREE.PMREMGenerator(r), env = pmrem.fromScene(room, 0.02, 0.1, 2000); pmrem.dispose();
      this.scene.environment = env.texture; this.scene.environmentIntensity = 0.6; this.baked.push(env);
      u.showSunDisc.value = 1; land.material.color.setHex(d.haze);
    }
    const cube = new THREE.WebGLCubeRenderTarget(this.quality === "high" ? 1024 : 512, { type: THREE.HalfFloatType });
    new THREE.CubeCamera(1, 2000, cube).update(r, room);
    this.scene.background = cube.texture; this.baked.push(cube);
    old.forEach((t) => t.dispose()); disc.dispose(); land.material.dispose();
    this.shadows.invalidate();
  }

  /** Points the sun, with its shadow map cut to the square, the atrium and the cathedral's front. */
  private aim(dir: THREE.Vector3) {
    const { sun } = this, c = sun.shadow.camera, v = new THREE.Vector3();
    sun.target.position.set(0, 0, -4); sun.position.copy(dir).multiplyScalar(110).add(sun.target.position);
    sun.updateMatrixWorld(); sun.target.updateMatrixWorld();
    const view = new THREE.Matrix4().lookAt(sun.position, sun.target.position, c.up).setPosition(sun.position).invert(), box = new THREE.Box3();
    for (const x of [-29, 29]) for (const z of [ATRIUM.z0, PARK.z + 1]) box.expandByPoint(v.set(x, 0, z).applyMatrix4(view));
    for (const x of [-18, 18]) for (const z of [-46, -37]) for (const y of [0, 30]) box.expandByPoint(v.set(x, y, z).applyMatrix4(view));
    // Start at the houses around the square: whatever stands further out needn't be drawn into the map.
    let near = box.max.z;
    for (const x of [-44, 44]) for (const y of [0, 13]) near = Math.max(near, v.set(x, y, 43).applyMatrix4(view).z);
    Object.assign(c, { left: box.min.x - 1, right: box.max.x + 1, bottom: box.min.y - 1, top: box.max.y + 1, near: Math.max(1, -near), far: -box.min.z + 4 });
    c.updateProjectionMatrix();
  }

  tick(t: number) { this.time.value = t; }

  /** Height of the floor you stand on: paving or wooden deck. */
  floor(x: number, z: number) {
    for (const p of ALL_PADS) { const d = p.r - Math.hypot(x - p.x, z - p.z); if (d > -0.15) return DECK * THREE.MathUtils.clamp((d + 0.15) / 0.3, 0, 1); }
    return 0;
  }

  private maps = new Map<string, THREE.Texture>();
  map(name: string, repeat = 1, color = false) {
    const key = `${name}|${repeat}|${color}`; let t = this.maps.get(key);
    if (!t) {
      t = this.tex.load(`/world/tex/${name}.webp`);
      t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.setScalar(repeat); t.anisotropy = this.maxAniso;
      if (color) t.colorSpace = THREE.SRGBColorSpace;
      this.maps.set(key, t);
    }
    return t;
  }

  private wood?: THREE.MeshStandardMaterial;
  woodMat() {
    return this.wood ??= new THREE.MeshStandardMaterial({ map: this.map("deck_diff", 1, true), normalMap: this.map("deck_nor"), roughnessMap: this.map("deck_arm"), color: 0xffffff });
  }

  // ---------------------------------------------------------------- models
  private async load() {
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    const names = ["desk", "laptop", "armchair", "plant", "table", "cart"];
    await Promise.all(names.map(async (n) => {
      try {
        const { scene } = await loader.loadAsync(`/world/${n}.glb`);
        scene.updateMatrixWorld(true);
        scene.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = m.receiveShadow = true; const mat = m.material as THREE.MeshStandardMaterial; if (mat.map) mat.map.anisotropy = this.maxAniso; } });
        this.models[n] = scene;
      } catch (e) { console.warn(`Model ${n} failed to load`, e); }
    }));
    // One part at a time, so the page stays responsive while the plaza is put up. Trees keep clear of the furniture.
    for (const build of [buildCathedral, buildBuildings, buildFurniture, buildFlora]) {
      await breath();
      try {
        const g = build(this.ctx());
        await breath(); await this.prepare(g);
        this.show(g);
      } catch (e) { console.warn(`${build.name} failed`, e); }
    }
  }

  /** A copy of a loaded model, standing at x/z. */
  place(name: string, parent: THREE.Object3D, x: number, z: number, { y = 0, yaw = 0, scale = 1.2 } = {}) {
    const src = this.models[name]; if (!src) return null;
    const o = src.clone(true); const g = new THREE.Group(); g.add(o);
    g.position.set(x, y, z); g.rotation.y = yaw; g.scale.setScalar(scale); parent.add(g);
    return g;
  }

  private unpacked = new Map<string, { geo: THREE.BufferGeometry; mat: THREE.Material }[]>();
  /** Many copies of one model in one draw call per material. */
  copies(name: string, at: Placement[]): THREE.InstancedMesh[] {
    const src = this.models[name]; if (!src || !at.length) return [];
    let parts = this.unpacked.get(name);
    if (!parts) {
      this.unpacked.set(name, parts = []);
      src.traverse((o) => {
        const mesh = o as THREE.Mesh; if (!mesh.isMesh) return;
        // The files store compressed whole-number coordinates; unpack them before moving anything.
        const geo = mesh.geometry.clone();
        for (const k of ["position", "normal"]) {
          const a = geo.attributes[k], f = new Float32Array(a.count * 3);
          for (let i = 0; i < a.count; i++) { f[i * 3] = a.getX(i); f[i * 3 + 1] = a.getY(i); f[i * 3 + 2] = a.getZ(i); }
          geo.setAttribute(k, new THREE.BufferAttribute(f, 3));
        }
        parts!.push({ geo: geo.applyMatrix4(mesh.matrixWorld), mat: mesh.material as THREE.Material });
      });
    }
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    return parts.map(({ geo, mat }) => {
      const inst = new THREE.InstancedMesh(geo, mat, at.length);
      at.forEach((p, i) => { const s = p.scale ?? 1.2; inst.setMatrixAt(i, m.compose(new THREE.Vector3(p.x, p.y ?? 0, p.z), q.setFromAxisAngle(up, p.yaw ?? 0), new THREE.Vector3(s, s, s))); });
      inst.castShadow = inst.receiveShadow = true;
      return inst;
    });
  }
}

/** Lets the browser draw a frame (or simply go on, in a tab nobody is looking at). */
const breath = () => new Promise<void>((f) => { const t = setTimeout(done, 60); function done() { clearTimeout(t); f(); } requestAnimationFrame(() => setTimeout(done, 0)); });
