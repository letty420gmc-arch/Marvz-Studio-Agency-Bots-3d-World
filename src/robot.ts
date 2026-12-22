import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/** What a character is doing with its body. Walking is layered on top whenever it moves. */
export type Pose = "stand" | "type" | "carry" | "sit" | "talk" | "listen" | "think" | "wave" | "sip";

const HIP = 1.02, THIGH = 0.46, SHIN = 0.46;
const STRIDE = 1.5; // metres covered by one full walk cycle

/** Collects shapes for one moving part and merges them per material, so a whole robot costs few draw calls. */
class Part {
  node = new THREE.Group();
  private geo = new Map<THREE.Material, THREE.BufferGeometry[]>();
  constructor(parent: THREE.Object3D, x = 0, y = 0, z = 0, name = "") { this.node.position.set(x, y, z); this.node.name = name; parent.add(this.node); }
  add(g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
    const plain = g.index ? g.toNonIndexed() : g;
    plain.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz)));
    this.geo.set(m, [...(this.geo.get(m) ?? []), plain]);
    return this;
  }
  done() {
    for (const [m, list] of this.geo) {
      const mesh = new THREE.Mesh(list.length > 1 ? mergeGeometries(list) : list[0], m);
      mesh.castShadow = true; mesh.receiveShadow = true;
      this.node.add(mesh);
    }
    return this.node;
  }
}

const caps = (r: number, l: number) => new THREE.CapsuleGeometry(r, l, 6, 16);
const ball = (r: number) => new THREE.SphereGeometry(r, 20, 14);
const cyl = (a: number, b: number, h: number, s = 20) => new THREE.CylinderGeometry(a, b, h, s);
const box = (w: number, h: number, d: number, r = 0.04) => new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2.01, h / 2.01, d / 2.01));

export class Character {
  readonly root = new THREE.Group();
  pose: Pose = "stand";
  /** Where to look: extra head turn (radians, positive = to its left) that the head eases towards. */
  gaze = 0;
  private j: Record<"pelvis" | "spine" | "head" | "armL" | "armR" | "foreL" | "foreR" | "legL" | "legR" | "shinL" | "shinR" | "footL" | "footR", THREE.Object3D>;
  private eyes: THREE.Object3D;
  private lights: THREE.MeshStandardMaterial | null = null;
  private phase = 0;
  private walk = 0;
  private seed = Math.random() * 100;
  private blink = 2;

  /** `look` is the job, which decides the accessories. Characters face local −z. */
  constructor(look: string, human: boolean, color: THREE.Color) {
    const c = human ? this.person(look, color) : this.robot(look, color);
    this.j = c.joints; this.eyes = c.eyes;
  }

  private frame() {
    const pelvis = new Part(this.root, 0, HIP), spine = new Part(pelvis.node, 0, 0.1), head = new Part(spine.node, 0, 0.68);
    const limb = (s: number) => {
      const arm = new Part(spine.node, s * 0.33, 0.5), fore = new Part(arm.node, 0, -0.34);
      const leg = new Part(pelvis.node, s * 0.14, -0.02), shin = new Part(leg.node, 0, -THIGH), foot = new Part(shin.node, 0, -SHIN);
      return { arm, fore, leg, shin, foot };
    };
    const L = limb(-1), R = limb(1);
    const all = [pelvis, spine, head, ...Object.values(L), ...Object.values(R)];
    const joints = {
      pelvis: pelvis.node, spine: spine.node, head: head.node, armL: L.arm.node, armR: R.arm.node, foreL: L.fore.node, foreR: R.fore.node,
      legL: L.leg.node, legR: R.leg.node, shinL: L.shin.node, shinR: R.shin.node, footL: L.foot.node, footR: R.foot.node,
    };
    return { pelvis, spine, head, L, R, all, joints };
  }

  private robot(look: string, color: THREE.Color) {
    const shell = new THREE.MeshPhysicalMaterial({ color: 0xe9eaec, roughness: 0.38, clearcoat: 0.7, clearcoatRoughness: 0.18 });
    const paint = new THREE.MeshPhysicalMaterial({ color: color.clone().lerp(new THREE.Color(0x808080), 0.12), roughness: 0.36, metalness: 0.15, clearcoat: 0.8, clearcoatRoughness: 0.15 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1d1f23, roughness: 0.75 });
    const metal = new THREE.MeshStandardMaterial({ color: 0x9a9ea6, roughness: 0.28, metalness: 0.95 });
    const glass = new THREE.MeshPhysicalMaterial({ color: 0x050608, roughness: 0.06, clearcoat: 1, clearcoatRoughness: 0.03 });
    const light = this.lights = new THREE.MeshStandardMaterial({ color: 0x0, emissive: color.clone().lerp(new THREE.Color(0xffffff), 0.35), emissiveIntensity: 2.4 });
    const f = this.frame();

    f.pelvis.add(box(0.36, 0.17, 0.25, 0.07), shell, 0, 0, 0).add(cyl(0.11, 0.12, 0.13), dark, 0, 0.11, 0);
    // Ribbed waist, chest shell, painted chest plate, back pack
    for (let i = 0; i < 3; i++) f.spine.add(new THREE.TorusGeometry(0.115, 0.022, 8, 22), dark, 0, 0.03 + i * 0.045, 0, Math.PI / 2);
    f.spine.add(cyl(0.1, 0.1, 0.18), dark, 0, 0.06, 0)
      .add(box(0.52, 0.42, 0.31, 0.13), shell, 0, 0.37, 0)
      .add(box(0.4, 0.24, 0.05, 0.05), paint, 0, 0.41, -0.145)
      .add(box(0.3, 0.09, 0.26, 0.05), paint, 0, 0.175, 0)
      .add(box(0.32, 0.3, 0.11, 0.05), dark, 0, 0.38, 0.17).add(box(0.2, 0.02, 0.012, 0.005), light, 0, 0.47, 0.228)
      .add(cyl(0.028, 0.028, 0.012), light, 0.12, 0.47, -0.172, Math.PI / 2)
      .add(cyl(0.065, 0.075, 0.12), dark, 0, 0.62, 0);
    // Head: rounded shell, wrap-around glass face, ear discs
    f.head.add(box(0.37, 0.33, 0.34, 0.14), shell, 0, 0.17, 0)
      .add(box(0.31, 0.2, 0.08, 0.075), glass, 0, 0.175, -0.142)
      .add(cyl(0.065, 0.065, 0.4), paint, 0, 0.17, 0.01, 0, 0, Math.PI / 2).add(cyl(0.035, 0.035, 0.42), metal, 0, 0.17, 0.01, 0, 0, Math.PI / 2);
    const eyes = new Part(f.head.node, 0, 0.185, -0.184);
    for (const s of [-1, 1]) eyes.add(caps(0.017, 0.035), light, s * 0.062, 0, 0, 0, 0, 0, 1, 1, 0.35);
    for (const [s, l] of [[-1, f.L], [1, f.R]] as const) {
      l.arm.add(ball(0.092), paint, 0, 0, 0).add(cyl(0.05, 0.05, 0.1), metal, -s * 0.06, 0, 0, 0, 0, Math.PI / 2)
        .add(caps(0.058, 0.17), shell, s * 0.015, -0.17, 0).add(ball(0.056), dark, 0, -0.34, 0).add(cyl(0.032, 0.032, 0.13), metal, 0, -0.34, 0, 0, 0, Math.PI / 2);
      l.fore.add(cyl(0.062, 0.046, 0.21), shell, 0, -0.15, 0).add(cyl(0.064, 0.064, 0.03), paint, 0, -0.08, 0).add(ball(0.04), dark, 0, -0.27, 0)
        .add(box(0.075, 0.09, 0.045, 0.02), dark, 0, -0.325, 0);
      for (let i = -1; i <= 1; i++) l.fore.add(caps(0.012, 0.055), metal, i * 0.025, -0.4, -0.008, 0.25);
      l.fore.add(caps(0.012, 0.04), metal, -s * 0.045, -0.335, -0.02, 0.4, 0, -s * 0.6);
      l.leg.add(ball(0.085), dark).add(cyl(0.088, 0.066, 0.3), shell, 0, -0.21, 0).add(box(0.03, 0.18, 0.09, 0.012), paint, s * 0.078, -0.2, 0)
        .add(ball(0.066), dark, 0, -THIGH, 0).add(cyl(0.04, 0.04, 0.15), metal, 0, -THIGH, 0, 0, 0, Math.PI / 2);
      l.shin.add(cyl(0.058, 0.074, 0.3), shell, 0, -0.22, 0).add(box(0.08, 0.16, 0.03, 0.014), paint, 0, -0.17, -0.062).add(ball(0.05), dark, 0, -SHIN + 0.015, 0);
      l.foot.add(box(0.13, 0.075, 0.3, 0.035), shell, 0, -0.052, -0.05).add(box(0.138, 0.03, 0.31, 0.012), dark, 0, -0.085, -0.05);
    }
    this.accessories(look, f, { paint, dark, metal, light });
    f.all.forEach((p) => p.done()); eyes.done();
    return { joints: f.joints, eyes: eyes.node };
  }

  private person(look: string, color: THREE.Color) {
    const mat = (c: number, r = 0.8) => new THREE.MeshStandardMaterial({ color: c, roughness: r });
    const her = look === "letty";
    const skin = mat(0xc08a68, 0.55), hair = mat(her ? 0x2a1810 : 0x16151a, 0.45), trousers = mat(her ? 0x23262f : 0x2c3342, 0.9), shoes = mat(her ? 0x3a2a22 : 0xe4e1da, 0.5), lips = mat(0xa05a4e, 0.5), white = mat(0xf3f1ec, 0.35), dark = mat(0x1a1210, 0.2), belt = mat(0x17130f, 0.5);
    const shirt = new THREE.MeshStandardMaterial({ color: color.clone().lerp(new THREE.Color(0x6a6a6a), 0.3), roughness: 0.92 });
    const lathe = (pts: [number, number][]) => new THREE.LatheGeometry(new THREE.SplineCurve(pts.map(([r, y]) => new THREE.Vector2(r, y))).getPoints(28), 32);
    const f = this.frame();
    // People are narrower than robots at the shoulders and hips.
    f.L.arm.node.position.x = -0.205; f.R.arm.node.position.x = 0.205; f.L.leg.node.position.x = -0.088; f.R.leg.node.position.x = 0.088;
    f.head.node.position.y = 0.615; f.head.node.scale.setScalar(1.12);
    const w = her ? 0.92 : 1.06;
    f.pelvis.add(lathe([[0.02, -0.11], [0.12, -0.09], [0.155, 0], [0.142, 0.09], [0.13, 0.13]]), trousers, 0, 0, 0, 0, 0, 0, 1.14, 1, 0.8)
      .add(cyl(0.139, 0.142, 0.035, 32), belt, 0, 0.1, 0, 0, 0, 0, 1.14, 1, 0.8);
    f.spine.add(lathe([[0.142, 0], [her ? 0.122 : 0.136, 0.13], [0.142, 0.27], [0.158, 0.38], [0.15, 0.47], [0.1, 0.535], [0.062, 0.565], [0.054, 0.6]]), shirt, 0, 0, 0, 0, 0, 0, 1.2 * w, 1, 0.8)
      .add(cyl(0.046, 0.055, 0.17), skin, 0, 0.63, 0.005).add(new THREE.TorusGeometry(0.058, 0.014, 8, 24), white, 0, 0.592, 0, Math.PI / 2 + 0.12);
    // Head: a skull that narrows to the chin, with brows, eyes, nose, ears
    f.head.add(lathe([[0.004, 0.02], [0.05, 0.028], [0.088, 0.075], [0.108, 0.15], [0.112, 0.22], [0.092, 0.29], [0.045, 0.328], [0.004, 0.336]]), skin, 0, 0, 0, 0, 0, 0, 0.92, 1, 1.12)
      .add(new THREE.ConeGeometry(0.018, 0.055, 10), skin, 0, 0.152, -0.124, -0.25).add(box(0.046, 0.01, 0.012, 0.005), lips, 0, 0.092, -0.104);
    for (const s of [-1, 1]) f.head.add(ball(0.026), skin, s * 0.102, 0.16, 0.008, 0, 0, 0, 0.45, 1, 0.75).add(box(0.036, 0.007, 0.01, 0.003), hair, s * 0.042, 0.213, -0.113, 0, s * 0.25, s * -0.06);
    f.head.add(new THREE.SphereGeometry(0.124, 32, 18, 0, Math.PI * 2, 0, Math.PI * 0.56), hair, 0, 0.212, 0.014, 0.36, 0, 0, 0.94, 1.1, 1.1);
    if (her) f.head.add(lathe([[0.004, -0.17], [0.05, -0.165], [0.092, -0.08], [0.108, 0.06], [0.112, 0.18], [0.07, 0.28], [0.004, 0.3]]), hair, 0, 0, 0.052, 0.1, 0, 0, 1.12, 1, 0.74);
    else f.head.add(box(0.19, 0.075, 0.1, 0.035), hair, 0.008, 0.31, -0.06, -0.15, 0, 0.05).add(lathe([[0.03, 0.018], [0.06, 0.03], [0.093, 0.075], [0.1, 0.105]]), hair, 0, -0.002, 0.004, 0.06, 0, 0, 0.92, 1, 1.1);
    const eyes = new Part(f.head.node, 0, 0.183, -0.111);
    for (const s of [-1, 1]) eyes.add(ball(0.0135), white, s * 0.041, 0, 0, 0, 0, 0, 1.25, 0.85, 0.5).add(ball(0.0075), dark, s * 0.041, 0, -0.0045);
    for (const [s, l] of [[-1, f.L], [1, f.R]] as const) {
      l.arm.add(ball(0.066), shirt, -s * 0.012, -0.012, 0).add(cyl(0.062, 0.047, 0.34), shirt, 0, -0.17, 0).add(ball(0.047), shirt, 0, -0.34, 0);
      l.fore.add(cyl(0.047, 0.041, 0.13), shirt, 0, -0.065, 0).add(cyl(0.044, 0.044, 0.02), white, 0, -0.135, 0).add(cyl(0.036, 0.026, 0.13), skin, 0, -0.2, 0)
        .add(box(0.036, 0.085, 0.066, 0.017), skin, 0, -0.305, -0.004);
      for (let i = 0; i < 4; i++) l.fore.add(caps(0.0085, 0.05), skin, 0, -0.37, -0.03 + i * 0.018, 0.12);
      l.fore.add(caps(0.0095, 0.035), skin, 0, -0.305, -0.045, 0.6);
      l.leg.add(ball(0.09), trousers, 0, -0.01, 0).add(cyl(0.09, 0.066, 0.46), trousers, 0, -0.23, 0).add(ball(0.066), trousers, 0, -THIGH, 0);
      l.shin.add(cyl(0.066, 0.058, 0.4), trousers, 0, -0.2, 0);
      l.foot.add(box(0.092, 0.07, 0.25, 0.034), shoes, 0, -0.052, -0.045).add(box(0.096, 0.022, 0.256, 0.01), white, 0, -0.088, -0.045);
    }
    f.all.forEach((p) => p.done()); eyes.done();
    return { joints: f.joints, eyes: eyes.node };
  }

  private accessories(look: string, f: ReturnType<Character["frame"]>, m: Record<"paint" | "dark" | "metal" | "light", THREE.Material>) {
    const mat = (c: number, r: number, metalness = 0) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness });
    if (look === "top_g") {
      const gold = mat(0xe2b04a, 0.22, 1);
      f.spine.add(new THREE.TorusGeometry(0.17, 0.014, 8, 36), gold, 0, 0.5, -0.045, Math.PI / 2 - 0.62).add(cyl(0.035, 0.035, 0.014), gold, 0, 0.385, -0.178, Math.PI / 2);
      f.head.add(box(0.335, 0.075, 0.03, 0.02), mat(0x020203, 0.05, 0.4), 0, 0.262, -0.178);
    } else if (look === "dana") {
      const hat = mat(0xf2b01e, 0.42);
      f.head.add(new THREE.SphereGeometry(0.225, 26, 12, 0, Math.PI * 2, 0, Math.PI / 2), hat, 0, 0.27, 0.01, 0, 0, 0, 1, 0.72, 1.05)
        .add(cyl(0.265, 0.265, 0.014, 32), hat, 0, 0.275, -0.02).add(box(0.05, 0.03, 0.4, 0.012), hat, 0, 0.425, 0.01);
    } else if (look === "jordan") {
      const leather = mat(0x6d4526, 0.65);
      f.pelvis.add(box(0.12, 0.24, 0.3, 0.04), leather, 0.27, -0.06, 0.02).add(box(0.128, 0.11, 0.31, 0.03), mat(0x57361d, 0.6), 0.27, 0.0, 0.02);
      f.spine.add(new THREE.TorusGeometry(0.33, 0.014, 6, 40), leather, 0, 0.32, 0, 0, Math.PI / 2, 0, 1, 1, 1).add(box(0.0301, 0.01, 0.01), leather);
    } else if (look === "quinn") {
      f.spine.add(box(0.045, 0.05, 0.03, 0.012), m.dark, 0, 0.52, -0.178).add(box(0.06, 0.24, 0.016, 0.008), m.dark, 0, 0.38, -0.177);
    } else if (look === "hunter") {
      f.head.add(cyl(0.04, 0.032, 0.12), m.dark, 0.17, 0.3, -0.1, Math.PI / 2).add(cyl(0.03, 0.03, 0.01), m.light, 0.17, 0.3, -0.163, Math.PI / 2);
    } else if (look === "claude") {
      for (let i = 0; i < 4; i++) f.spine.add(box(0.018, 0.15, 0.01, 0.005), m.light, 0, 0.41, -0.176, 0, 0, (i / 4) * Math.PI);
    }
  }

  /** `speed` is how fast it is actually moving (m/s); the legs follow it, so feet don't slide. */
  update(dt: number, t: number, speed: number) {
    const { j } = this, ease = (o: THREE.Object3D, x: number, z = 0, y = 0, k = 9) => {
      const a = 1 - Math.exp(-dt * k);
      o.rotation.x += (x - o.rotation.x) * a; o.rotation.y += (y - o.rotation.y) * a; o.rotation.z += (z - o.rotation.z) * a;
    };
    const s = this.seed, moving = speed > 0.08;
    this.walk += ((moving ? Math.min(1, speed / 1.1) : 0) - this.walk) * (1 - Math.exp(-dt * 8));
    this.phase += (speed * dt / STRIDE) * Math.PI * 2;
    const w = this.walk, ph = this.phase, sit = this.pose === "sit" && !moving;

    // Legs
    for (const [leg, shin, foot, p] of [[j.legL, j.shinL, j.footL, ph], [j.legR, j.shinR, j.footR, ph + Math.PI]] as const) {
      const thigh = sit ? 1.5 : Math.sin(p) * 0.46 * w + 0.03, knee = sit ? -1.5 : -(0.06 + 0.95 * Math.max(0, Math.cos(p + 0.25)) * w);
      ease(leg, thigh, 0, 0, 22); ease(shin, knee, 0, 0, 22); ease(foot, sit ? 0 : -(thigh + knee) * 0.75, 0, 0, 22);
    }
    j.pelvis.position.y += ((sit ? 0.63 : HIP - 0.012 - Math.abs(Math.sin(ph)) * 0.035 * w) - j.pelvis.position.y) * (1 - Math.exp(-dt * 12));
    j.pelvis.rotation.y = Math.sin(ph) * -0.1 * w;
    const sway = Math.sin(t * 0.6 + s) * 0.018 * (1 - w);
    ease(j.spine, (sit ? 0.08 : -0.05 * w) + Math.sin(t * 1.7 + s) * 0.008 + (this.pose === "type" && !moving ? -0.1 : 0), sway, Math.sin(ph) * 0.16 * w);

    // Arms: [shoulder forward, shoulder out, elbow] for each side
    const swing = Math.sin(ph) * 0.5 * w, idle = Math.sin(t * 0.9 + s) * 0.03;
    let L = [-swing + idle, 0.09, 0.16 + 0.3 * w], R = [swing - idle, 0.09, 0.16 + 0.3 * w];
    if (this.pose === "carry") L = R = [0.62, 0.02, 1.05];
    else if (!moving) switch (this.pose) {
      case "type": L = [0.62, 0.04, 1.0 + Math.sin(t * 13 + s) * 0.05]; R = [0.62, 0.04, 1.0 + Math.sin(t * 11.3 + s + 2) * 0.05]; break;
      case "sit": L = R = [0.55, 0.06, 0.55]; break;
      case "talk": L = [0.35 + Math.sin(t * 1.9 + s) * 0.22, 0.16, 1.05 + Math.sin(t * 2.7 + s) * 0.3]; R = [0.3 + Math.sin(t * 2.3 + s + 1) * 0.25, 0.16, 1.0 + Math.sin(t * 2.1 + s) * 0.35]; break;
      case "think": L = [0.55, -0.12, 1.35]; R = [0.8, -0.1, 2.1]; break;
      case "wave": R = [0.3, 2.45, 0.45 + Math.sin(t * 9) * 0.35]; break;
      case "sip": R = [0.75, 0.0, 1.0 + 0.75 * Math.max(0, Math.sin(t * 0.9 + s)) ** 3]; break;
    }
    ease(j.armL, L[0], -L[1]); ease(j.foreL, L[2]); ease(j.armR, R[0], R[1]); ease(j.foreR, R[2]);

    // Head: looks around on its own, or where it was told to
    const look = this.gaze || (moving ? Math.sin(t * 0.5 + s) * 0.18 : this.pose === "type" ? Math.sin(t * 0.7 + s) * 0.1 : Math.sin(t * 0.37 + s) * 0.55 * Math.max(0, Math.sin(t * 0.23 + s)));
    const nod = this.pose === "listen" ? Math.max(0, Math.sin(t * 1.4 + s)) ** 6 * -0.16 : this.pose === "type" ? -0.1 : this.pose === "think" ? 0.16 : 0;
    ease(j.head, nod, this.pose === "think" ? 0.1 : 0, THREE.MathUtils.clamp(look, -1.1, 1.1), 5);

    this.blink -= dt;
    if (this.blink < 0) this.blink = 2.2 + Math.random() * 3.6;
    this.eyes.scale.y = this.blink < 0.12 ? 0.12 : 1;
    if (this.lights) this.lights.emissiveIntensity = this.pose === "think" ? 2.2 + Math.sin(t * 6) * 1.4 : 2.4;
  }

  dispose() {
    this.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } });
  }
}
