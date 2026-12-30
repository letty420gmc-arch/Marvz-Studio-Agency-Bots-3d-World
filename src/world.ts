import { t } from "./i18n";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import type { AgentState, Activity, Status } from "./data";
import { STATUS_LABEL, duration, verb } from "./data";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { P2 } from "./nav";
import { indexed, look, Paint, paintMaterial, type Look } from "./paint";
import { FACADE, keepIn, PADS, PARK, SPARE_PADS, steps } from "./plaza/layout";
import { groundHeight } from "./plaza/ground";
import { Character, setDetail, type Pose } from "./robot";
import { DECK, type Placement, type Quality, Scenery, type Spot } from "./scenery";
import { mark } from "./shadows";

const STATUS_COLOR: Record<Status, number> = {
  working: 0x34d399, recent: 0x60a5fa, idle: 0x9ca3af, blocked: 0xf87171, waiting: 0xf5b84b,
};

// Where each station sits on the square. The pipeline runs clockwise around Top G at the hub:
// Hunter → Jordan → Quinn → Dana, with Letty and Marvin at the front and Claude by the east garden.
const at = (i: number): [number, number] => [PADS[i].x, PADS[i].z];
const LAYOUT: Record<string, [number, number]> = {
  top_g: at(0), hunter: at(1), jordan: at(2), quinn: at(3), dana: at(4), letty: at(5), marvin: at(6), claude: at(7),
  // The gigs office reuses the ring: Gig Lead at the hub, then Scout → Qualifier → Bidder clockwise.
  gig_lead: at(0), gig_scout: at(1), gig_qualifier: at(2), gig_bidder: at(3),
};
/** Gig agents borrow the agency station that matches their job (hub, radar, meeting table, mailbox). */
const ROLE: Record<string, string> = { gig_lead: "top_g", gig_scout: "hunter", gig_qualifier: "quinn", gig_bidder: "jordan" };
const role = (code: string) => ROLE[code] ?? code;
const SPARE = SPARE_PADS.map((p): [number, number] => [p.x, p.z]);
const radiusOf = (code: string) => (role(code) === "top_g" ? 3.4 : 2.7);

const WALK = 1.15, CARRY = 1.7;
/** You, walking the plaza: pace, running pace, and how close is close enough to talk. */
const STROLL = 2.5, RUN = 4.6, NEAR = 3.2;
/** The agent panel is a sheet at the bottom (upright phones) rather than at the side. */
const sheet = () => document.documentElement.dataset.size === "phone";
/** The stations in front, the cathedral towering behind them, both clear of the panels at the edges of the screen. */
const HOME_VIEW = { pos: new THREE.Vector3(-2.5, 16.5, 41), target: new THREE.Vector3(-3, 6.5, -3) };
/** Upright phones: closer in, with a wider lens. */
const HOME_PHONE = { pos: new THREE.Vector3(1, 17, 40), target: new THREE.Vector3(0, 5.5, -3) };
const ROOFS = 15; // above this the camera may look in from over the houses

/** Everything that stands still at the stations of one team, drawn together. */
interface Fittings { group: THREE.Group; wood: THREE.BufferGeometry[]; paint: Paint; furniture: Record<string, Placement[]>; furnished: boolean }
/** An HTML label pinned to a character. */
interface Label { el: HTMLDivElement; x: number; y: number; z: number; shown: boolean }

type Doing =
  | { kind: "desk" }
  | { kind: "stroll"; at: P2; until: number }
  | { kind: "spot"; spot: Spot; until: number }
  | { kind: "visit"; to: Station; until: number };

interface Station {
  code: string;
  group: THREE.Group;
  char: Character;
  /** The character's root: lives in the scene, so it can walk anywhere. */
  bot: THREE.Group;
  ring: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  screen: { canvas: HTMLCanvasElement; tex: THREE.CanvasTexture; cursor: THREE.Mesh; drawn: string };
  tag: HTMLDivElement;
  bubble: HTMLDivElement;
  labels: { tag: Label; bubble: Label };
  bubbleTimer?: number;
  home: P2;
  state: AgentState;
  doing: Doing;
  path: P2[] | null;
  goal: P2 | null;
  speed: number;
  stuck: number;
  /** Someone is coming with a delivery (or the agent just acted): be at the desk until then. */
  summoned: number;
  waveUntil: number;
  thinking: boolean;
  trips: { to: Station; phase: "go" | "hand"; until: number; parcel: THREE.Object3D }[];
  color: THREE.Color;
  /** Who stands here to hand something over, and who dropped by for a chat. */
  courier: Station | null;
  guest: Station | null;
  spins: THREE.Object3D[];
}

export class World {
  private renderer: THREE.WebGLRenderer;
  private overlay = document.createElement("div");
  private size = { w: 1, h: 1 };
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private stations = new Map<string, Station>();
  private packets: { mesh: THREE.Object3D; from: THREE.Vector3; to: Station; t0: number; dur: number }[] = [];
  /** The stations again, as a list that is quick to go through. */
  private crew: Station[] = [];
  private fittings: Fittings[] = [];
  private quality: Quality;
  private ratio: number;
  private maxRatio: number;
  /** The world's clock (ms): everyone's plans are timed by it. */
  private now = performance.now();
  private lastInteraction = this.now;
  private selected: string | null = null;
  private attending: string | null = null;
  private timer = new THREE.Timer();
  private ray = new THREE.Raycaster();
  private camGoal: { pos: THREE.Vector3; target: THREE.Vector3 } | null = null;
  private followed = new THREE.Vector3();
  private speed = { ms: 0, n: 0, dropped: false, good: 0, wait: 4, since: 99, before: 0, stuck: 0 };
  private lastDrawn = 0;
  private lastMotion = 0;
  private lastRank = 0;
  private seen = { pos: new THREE.Vector3(), quat: new THREE.Quaternion() };
  private scenery: Scenery;
  /** The person you are while you walk the plaza yourself. */
  private me: Station | null = null;
  private input = { x: 0, y: 0, run: false };
  /** Where your character is walking by itself: to an agent, or to a point you clicked. */
  private errand: { code: string } | { at: P2 } | null = null;
  private near: string | null = null;
  /** Who you last went to: they come first when several people stand around you. */
  private partner: string | null = null;
  /** You stood free of everything a moment ago. */
  private clear = false;
  /** The camera behind you. `held` = when you last turned it yourself, `blend` = how far it has flown in. */
  private rig = { yaw: 0, pitch: 0.3, dist: 5, held: 0, blend: 1, focus: new THREE.Vector3(), drop: 0, lift: 0 };
  /** Walking started or stopped. */
  onWalk: (on: boolean) => void = () => {};
  /** Somebody is close enough to talk to (or nobody any more). */
  onNear: (code: string | null) => void = () => {};
  onSelect: (code: string | null) => void = () => {};
  /** Resolves once trees, furniture and textures are loaded. */
  readonly ready: Promise<void>;
  private loaded = false;

  constructor(private host: HTMLElement) {
    this.quality = pickQuality();
    // Drawn straight to the screen, with the graphics card's own smooth edges: no post-processing to pay for.
    this.renderer = new THREE.WebGLRenderer({ antialias: this.quality !== "low", powerPreference: "high-performance", stencil: false });
    this.maxRatio = this.ratio = Math.min(devicePixelRatio, this.quality === "high" ? 1.75 : this.quality === "medium" ? 1.5 : 0.6);
    setDetail(this.quality === "high" ? 1 : 0.65);
    document.body.dataset.quality = this.quality;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.92;
    host.appendChild(this.renderer.domElement);
    this.overlay.className = "labels"; this.overlay.style.overflow = "hidden";
    host.appendChild(this.overlay);

    this.camera = new THREE.PerspectiveCamera(38, 1, 0.3, 1400);
    this.camera.position.copy(HOME_VIEW.pos);
    this.controls = new OrbitControls(this.camera, this.overlay);
    this.controls.target.copy(HOME_VIEW.target);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI * 0.53; // from low down you can look up at the towers
    this.controls.minDistance = 3;
    this.controls.maxDistance = 48;
    this.controls.addEventListener("start", () => { this.camGoal = null; this.controls.autoRotate = false; });
    this.controls.addEventListener("end", () => { this.lastInteraction = this.now; });
    this.controls.autoRotateSpeed = 0.25;

    this.scenery = new Scenery(this.scene, this.renderer, this.quality, (g) => this.renderer.compileAsync(g, this.camera, this.scene));
    // Desks stand in the same place whichever team is in, so one map of the square serves every office.
    for (const p of PADS) this.scenery.nav.block(p.x, p.z - p.r * 0.45, 1.25, 0.42);
    for (const [c, [x, z]] of Object.entries(LAYOUT)) for (const o of PROP_SPACE[role(c)] ?? []) this.scenery.nav.block(x + o[0], z + o[1], o[2], o[2], 0, true);

    this.ready = this.scenery.ready
      .catch((e) => console.warn("Some scenery failed to load", e))
      .then(() => { this.loaded = true; for (const f of this.fittings) this.furnish(f); });
    this.resize();
    addEventListener("resize", () => this.resize());
    let down = [0, 0];
    this.overlay.addEventListener("pointerdown", (e) => { down = [e.clientX, e.clientY]; });
    this.overlay.addEventListener("click", (e) => { if (Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 6) this.pick(e); });
    this.lookAround();
    this.timer.connect(document);
    const loop = (t: number) => this.tick(t), run = () => this.renderer.setAnimationLoop(document.hidden ? null : loop);
    document.addEventListener("visibilitychange", run); run();
  }

  // ---------------------------------------------------------------- scene
  /** Clear every station so another office can move in. */
  reset() {
    this.leave();
    for (const st of this.stations.values()) {
      clearTimeout(st.bubbleTimer);
      this.leaveSpot(st);
      st.labels.tag.el.remove(); st.labels.bubble.el.remove();
      st.group.traverse((o) => { const m = o as THREE.Mesh; if (!m.isMesh) return; if (m.geometry !== PLANE) m.geometry.dispose(); if (m.material !== PAINT && m.material !== PAINT_BOTH) (m.material as THREE.Material).dispose(); });
      st.bot.removeFromParent(); st.group.removeFromParent();
      st.char.dispose(); st.screen.tex.dispose();
    }
    this.stations.clear(); this.crew = [];
    for (const f of this.fittings) { f.group.removeFromParent(); f.group.traverse((o) => { const m = o as THREE.Mesh; if (o instanceof THREE.InstancedMesh) o.dispose(); else if (m.isMesh) m.geometry.dispose(); }); }
    this.fittings = [];
    this.scenery.shadows.invalidate();
    for (const p of this.packets) p.mesh.removeFromParent();
    this.packets = [];
    this.attending = null;
    this.select(null);
  }

  /** Each office gets its own time of day, so you always know whose team you are watching. */
  setTheme(i: number) { this.scenery.setDay(Math.max(0, i)); }

  private resize() {
    const w = this.size.w = this.host.clientWidth || 1, h = this.size.h = this.host.clientHeight || 1;
    this.renderer.setPixelRatio(this.ratio);
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.fov = w / h < 1 ? 73 : 51; // portrait phones need a wider lens to fit the square
    this.camera.updateProjectionMatrix();
    this.lastMotion = performance.now();
  }

  // ---------------------------------------------------------------- agents
  setAgents(states: AgentState[]) {
    let spare = 0, fit: Fittings | null = null;
    for (const st of states) {
      let station = this.stations.get(st.agent.code);
      if (!LAYOUT[st.agent.code]) spare++;
      if (!station) {
        fit ??= { group: new THREE.Group(), wood: [], paint: new Paint(), furniture: {}, furnished: false };
        station = this.buildStation(st, LAYOUT[st.agent.code] ?? SPARE[(spare - 1) % SPARE.length], fit);
        this.stations.set(st.agent.code, station);
      }
      station.state = st;
      this.applyState(station);
    }
    this.crew = [...this.stations.values()];
    if (!fit) return;
    for (const [geo, mat] of [[mergeGeometries(fit.wood), this.scenery.woodMat()], [fit.paint.build(), PAINT]] as const) {
      const m = new THREE.Mesh(geo, mat); m.castShadow = m.receiveShadow = true; fit.group.add(m);
    }
    this.scene.add(mark(fit.group, false)); this.fittings.push(fit); this.scenery.shadows.invalidate();
    if (this.loaded) this.furnish(fit);
  }

  private buildStation(state: AgentState, [x, z]: [number, number], fit: Fittings): Station {
    const { agent } = state, color = new THREE.Color(agent.color), r = radiusOf(agent.code), round = this.quality === "high" ? 72 : 40;
    if (!LAYOUT[agent.code]) this.scenery.nav.block(x, z - r * 0.45, 1.25, 0.42);
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    this.scene.add(group);
    const here = new THREE.Matrix4().makeTranslation(x, 0, z), paint = (g: THREE.BufferGeometry, l: Look, px: number, py: number, pz: number) => { fit.paint.add(g.translate(px, py, pz), l, here); };

    // Round timber deck with a painted edge in the agent's colour
    const deck = new THREE.CylinderGeometry(r, r, DECK, round);
    const uv = deck.attributes.uv, p = deck.attributes.position;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, p.getX(i) / 2.4, p.getZ(i) / 2.4);
    fit.wood.push(deck.translate(x, DECK / 2 - 0.005, z));
    paint(new THREE.CylinderGeometry(r + 0.045, r + 0.045, DECK * 0.8, round, 1, true), look(color, 0.5), 0, DECK * 0.4, 0);

    // A display that shows what the agent is doing
    const canvas = document.createElement("canvas");
    canvas.width = 512; canvas.height = 288;
    const tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    const black = look(0x15171b, 0.45, 0.4), dy = DECK + 0.94, dz = -r * 0.45 - 0.22;
    paint(new RoundedBoxGeometry(1.9, 1.09, 0.05, 3, 0.02), black, 0, dy + 0.78, dz);
    paint(new THREE.BoxGeometry(0.09, 0.34, 0.05), black, 0, dy + 0.17, dz - 0.04);
    paint(new RoundedBoxGeometry(0.6, 0.025, 0.28, 2, 0.01), black, 0, dy + 0.012, dz);
    const face = new THREE.Mesh(PLANE, new THREE.MeshBasicMaterial({ map: tex, color: 0xd8d8d8 })); face.scale.set(1.84, 1.035, 1); face.position.set(0, dy + 0.78, dz + 0.0265);
    // The blinking cursor is its own little shape, so the picture needn't be sent to the graphics card for every blink.
    const cursor = new THREE.Mesh(PLANE, new THREE.MeshBasicMaterial({ color })); cursor.visible = false;
    cursor.scale.set(11 / 512, 20 / 288, 1); cursor.position.set(25.5 / 512 - 0.5, 0.5 - 253 / 288, 0.002); face.add(cursor);
    group.add(face);

    const spins = this.addProp(agent.code, group, color, r, fit, here);

    const char = new Character(role(agent.code), agent.kind === "human", color);
    const home = { x, z: z - r * 0.45 + 1.12 };
    const scale = role(agent.code) === "top_g" ? 1.14 : agent.code === "letty" ? 1.02 : 1.07;
    char.root.scale.setScalar(scale);
    char.root.position.set(home.x, DECK, home.z);
    this.scene.add(mark(char.root, true));

    const ring = new THREE.Mesh(RING, new THREE.MeshBasicMaterial({ color: 0x9ca3af, transparent: true, opacity: 0.85, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.025; char.root.add(ring);

    // Floating name tag + speech bubble (HTML, always readable)
    const tag = document.createElement("div");
    tag.className = "tag"; tag.dataset.code = agent.code;
    tag.addEventListener("click", (e) => { e.stopPropagation(); this.select(agent.code); });
    const bubble = document.createElement("div");
    bubble.className = "bubble";
    const pin = (el: HTMLDivElement): Label => { const box = document.createElement("div"); box.style.cssText = "position:absolute;left:0;top:0;display:none;will-change:transform"; box.append(el); this.overlay.append(box); return { el: box, x: NaN, y: NaN, z: -1, shown: false }; };

    // Real furniture, brought in once it has loaded
    const fz = z - r * 0.45, put = (name: string, p: Placement) => { (fit.furniture[name] ??= []).push(p); };
    put("desk", { x, z: fz, y: DECK, scale: 1.2 });
    put("laptop", { x: x + 0.72, z: fz + 0.18, y: DECK + 0.945, yaw: -0.25, scale: 1.2 });
    put("plant", { x: x - r * 0.72, z: fz - 0.1, y: DECK, yaw: r, scale: 3.6 });
    if (role(agent.code) === "quinn") put("table", { x: x + r * 0.5, z: z + r * 0.36, y: DECK, yaw: 0.6, scale: 1.05 });
    if (agent.code === "letty" || agent.code === "marvin") put("armchair", { x: x - r * 0.62, z: z + r * 0.38, y: DECK, yaw: 2.2, scale: 1.15 });

    return {
      code: agent.code, group, char, bot: char.root, ring, screen: { canvas, tex, cursor, drawn: "" }, tag, bubble, labels: { tag: pin(tag), bubble: pin(bubble) }, home, state, color, spins,
      doing: { kind: "desk" }, path: null, goal: null, speed: 0, stuck: 0, summoned: this.now + Math.random() * 5000, waveUntil: 0, thinking: false, trips: [], courier: null, guest: null,
    };
  }

  private furnish(f: Fittings) {
    if (f.furnished) return;
    f.furnished = true;
    for (const [name, at] of Object.entries(f.furniture)) for (const m of this.scenery.copies(name, at)) f.group.add(mark(m, false));
    this.scenery.shadows.invalidate();
  }

  /** What tells the jobs apart. Returns the parts that turn. */
  private addProp(agentCode: string, group: THREE.Group, color: THREE.Color, r: number, fit: Fittings, here: THREE.Matrix4): THREE.Object3D[] {
    const code = role(agentCode), spins: THREE.Object3D[] = [];
    const box = (w: number, h: number, d: number, e = 0) => (e ? new RoundedBoxGeometry(w, h, d, 2, e) : new THREE.BoxGeometry(w, h, d)), cyl = (a: number, b: number, h: number, n: number) => new THREE.CylinderGeometry(a, b, h, n);
    /** Adds a shape, turned by rx/ry, to the station or to a part that moves. */
    const add = (g: THREE.BufferGeometry, l: Look, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, to?: Paint) => {
      g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(x, y, z));
      if (to) to.add(g, l); else fit.paint.add(g, l, here);
    };
    const turning = (parts: Paint, x: number, y: number, z: number, side: THREE.Side = THREE.FrontSide) => {
      const m = new THREE.Mesh(parts.build(), side === THREE.DoubleSide ? PAINT_BOTH : PAINT); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; group.add(mark(m, true)); spins.push(m);
    };
    const steel = look(0xa7abb2, 0.35, 0.9), paint = look(color, 0.4);
    if (code === "hunter") {
      // Satellite dish scanning for leads
      const x = r * 0.62, z = r * 0.3, head = new Paint();
      add(cyl(0.05, 0.07, 1.5, 16), steel, x, DECK + 0.75, z); add(cyl(0.24, 0.28, 0.06, 24), steel, x, DECK + 0.03, z);
      add(new THREE.SphereGeometry(0.75, 36, 14, 0, Math.PI * 2, 0, Math.PI / 4.2), look(0xe6e7e9, 0.45), 0, 0.45, 0.42, -2.25, 0, 0, head);
      add(cyl(0.018, 0.018, 0.6, 8), steel, 0, 0.27, -0.24, 0.95, 0, 0, head); add(new THREE.SphereGeometry(0.06, 16, 12), paint, 0, 0.45, -0.5, 0, 0, 0, head);
      turning(head, x, DECK + 1.6, z, THREE.DoubleSide);
    } else if (code === "jordan") {
      const x = r * 0.62, z = r * 0.22;
      add(cyl(0.045, 0.045, 1, 12), look(0x5a4330, 0.9), x, DECK + 0.5, z);
      add(new THREE.CapsuleGeometry(0.22, 0.42, 6, 20).rotateX(Math.PI / 2), paint, x, DECK + 1.14, z); add(box(0.44, 0.22, 0.62), paint, x, DECK + 1.03, z);
      add(box(0.02, 0.24, 0.06), look(0xc43d2f, 0.4), x + 0.235, DECK + 1.25, z + 0.1); add(box(0.26, 0.012, 0.18), look(0xf4f1ea, 0.9), x, DECK + 1.1, z + 0.36);
    } else if (code === "dana") {
      // Crates: projects being put together
      const at: [number, number, number, number][] = [[0.42, 0.3, 0.55, 0.1], [0.66, 0.34, 0.5, 0.5], [0.52, 0.31, 0.42, 0.3]];
      at.forEach(([x, z, s, a], i) => {
        const y = DECK + (i === 2 ? 0.55 + s / 2 : s / 2);
        fit.wood.push(indexed(box(s, s, s, 0.015)).rotateY(a).translate(r * x, y, r * z).applyMatrix4(here));
        add(box(s + 0.012, 0.05, s + 0.012), paint, r * x, y, r * z, 0, a);
      });
    } else if (code === "top_g") {
      // Planning table with a globe
      const z = r * 0.45, wood = look(0x4b3424, 0.5), globe = new Paint();
      add(cyl(0.95, 0.95, 0.06, 48), wood, 0, DECK + 0.92, z); add(cyl(0.09, 0.09, 0.9, 20), steel, 0, DECK + 0.45, z); add(cyl(0.42, 0.46, 0.04, 32), steel, 0, DECK + 0.02, z);
      add(new THREE.SphereGeometry(0.24, 32, 24), look(0x1d4f73, 0.2), 0, 0, 0, 0, 0, 0, globe);
      for (let i = 0; i < 9; i++) { const p = new THREE.Vector3().setFromSphericalCoords(0.195, 0.6 + ((i * 0.73) % 1.9), i * 2.1); add(new THREE.SphereGeometry(0.07 + (i % 3) * 0.025, 12, 10), look(0x6f8f4e, 0.8), p.x, p.y, p.z, 0, 0, 0, globe); }
      turning(globe, 0, DECK + 1.3, z);
      add(new THREE.TorusGeometry(0.275, 0.012, 8, 40, Math.PI), steel, 0, DECK + 1.3, z, 0, 0, -Math.PI / 2 + 0.35);
      add(cyl(0.02, 0.13, 0.1, 20), steel, 0, DECK + 0.99, z);
      for (const [x, dz, a] of [[-0.5, 0.15, 0.4], [0.48, -0.1, -0.5], [0.1, 0.52, 0.1]]) add(box(0.24, 0.006, 0.33), look(0xf2efe8, 0.95), x, DECK + 0.955, z + dz, 0, a);
    } else if (code === "letty" || code === "marvin") {
      // In-tray for approvals
      const x = r * 0.62, z = r * 0.18;
      add(box(0.6, 0.72, 0.5, 0.02), look(0x6b4a30, 0.55), x, DECK + 0.36, z); add(box(0.42, 0.05, 0.34, 0.01), look(0x23262c, 0.4, 0.5), x, DECK + 0.745, z);
      for (let i = 0; i < 6; i++) add(box(0.26, 0.012, 0.34), look(0xf4f1ea, 0.95), x, DECK + 0.778 + i * 0.013, z, 0, Math.sin(i * 7) * 0.12);
    } else if (code === "claude") {
      // Server rack
      const x = r * 0.66, z = r * 0.2;
      add(box(0.75, 1.9, 0.75, 0.02), look(0x1b1d21, 0.5, 0.5), x, DECK + 0.95, z);
      for (let i = 0; i < 9; i++) {
        add(box(0.64, 0.15, 0.02), look(0x3a3e45, 0.4, 0.8), x, DECK + 0.26 + i * 0.18, z + 0.375);
        add(box(0.02, 0.02, 0.01), look(i % 3 ? 0x43e08a : color, 0.5, 0, 3), x + 0.26, DECK + 0.26 + i * 0.18, z + 0.39);
      }
    }
    return spins;
  }

  private applyState(st: Station) {
    const { state } = st, c = STATUS_COLOR[state.status];
    st.ring.material.color.setHex(c);
    const html = `<b style="--c:${state.agent.color}">${esc(state.agent.name)}</b>`
      + `<span class="dot" style="background:#${c.toString(16).padStart(6, "0")}"></span>`
      + `<small>${esc(STATUS_LABEL[state.status])}${state.onTaskSince && state.status === "working" ? " · " + duration(state.onTaskSince) : ""}</small>`;
    if (st.tag.innerHTML !== html) st.tag.innerHTML = html;
    st.tag.classList.toggle("alert", state.status === "blocked" || state.status === "waiting");
    this.drawScreen(st);
  }

  private drawScreen(st: Station) {
    const { canvas, tex, cursor } = st.screen, { state } = st, since = state.onTaskSince ? duration(state.onTaskSince) : "", rows = state.recent.slice(0, 5);
    if (state.status !== "working") cursor.visible = false;
    // Drawn, and sent to the graphics card, only when something on it has changed.
    const key = [state.agent.name, state.agent.title, state.agent.color, state.status, state.statusText, since, ...rows.map((a) => a.summary)].join("\n");
    if (key === st.screen.drawn) return;
    st.screen.drawn = key;
    const g = canvas.getContext("2d")!;
    g.fillStyle = "#0d1120"; g.fillRect(0, 0, 512, 288);
    g.fillStyle = state.agent.color; g.fillRect(0, 0, 512, 6);
    g.font = "600 26px system-ui, sans-serif"; g.fillStyle = "#e8eaf2";
    g.fillText(clip(g, `${state.agent.name} · ${t(state.agent.title)}`, since ? 340 : 470), 20, 44);
    g.font = "500 22px system-ui, sans-serif";
    g.fillStyle = "#" + STATUS_COLOR[state.status].toString(16).padStart(6, "0");
    g.fillText("● " + clip(g, state.statusText, 440), 20, 84);
    if (since) {
      g.font = "500 18px system-ui, sans-serif"; g.fillStyle = "#9aa3c0";
      g.fillText(t("On task {0}", since), 372, 44);
    }
    g.font = "18px ui-monospace, monospace"; g.fillStyle = "#9aa3c0";
    rows.forEach((a, i) => g.fillText(clip(g, "› " + a.summary, 472), 20, 124 + i * 27));
    tex.needsUpdate = true;
  }

  // ---------------------------------------------------------------- events
  /** A new activity row arrived: the agent waves, says what it did, and hands work on. */
  pulse(a: Activity, handoffTo: string | null) {
    const st = a.agent_code ? this.stations.get(a.agent_code) : undefined;
    if (!st) return;
    st.waveUntil = this.now + 1800;
    if (!st.thinking) this.bubble(st, `<i>${esc(verb(a.action))}</i><span>${esc(a.summary)}</span>`, 6500);
    const to = handoffTo ? this.stations.get(handoffTo) : undefined;
    if (to && to !== st && st !== this.me && st.trips.length < 2) this.startTrip(st, to);
  }

  private bubble(st: Station, html: string, ms: number) {
    st.bubble.innerHTML = html;
    st.bubble.classList.add("show");
    clearTimeout(st.bubbleTimer);
    if (ms) st.bubbleTimer = window.setTimeout(() => st.bubble.classList.remove("show"), ms);
  }

  /** While its owner is writing to it, an agent stops and turns to face them. */
  attend(code: string | null) { this.attending = code; }

  /** The agent is working out an answer. */
  think(code: string, on: boolean) {
    const st = this.stations.get(code);
    if (!st || st.thinking === on) return;
    st.thinking = on;
    if (on) this.bubble(st, `<i>${t("Thinking")}</i><span class="dots"><b></b><b></b><b></b></span>`, 0);
    else st.bubble.classList.remove("show");
  }

  say(code: string, text: string) {
    const st = this.stations.get(code);
    if (!st) return;
    st.waveUntil = this.now + 1800;
    this.bubble(st, `<i>${t("Answer")}</i><span>${esc(text)}</span>`, 9000);
  }

  /** The agent picks up a parcel and walks it over to the next station. */
  private startTrip(st: Station, to: Station) {
    const parcel = new THREE.Mesh(new Paint().add(new RoundedBoxGeometry(0.4, 0.28, 0.32, 2, 0.012), look(0xb58a5a, 0.9)).add(new THREE.BoxGeometry(0.07, 0.286, 0.326), look(st.color, 0.5)).build(), PAINT);
    parcel.castShadow = true; mark(parcel, true); parcel.position.set(0, 1.27, -0.46); parcel.visible = false;
    st.bot.add(parcel);
    st.trips.push({ to, phase: "go", until: 0, parcel });
  }

  // ---------------------------------------------------------------- behaviour
  private leaveSpot(st: Station) { if (st.doing.kind === "spot" && st.doing.spot.by === st.code) st.doing.spot.by = undefined; }
  private plan(st: Station, d: Doing) {
    this.leaveSpot(st);
    if (d.kind === "spot") d.spot.by = st.code;
    st.doing = d; st.path = null; st.goal = null;
  }

  /** What a free agent feels like doing next. */
  private decide(st: Station) {
    const nav = this.scenery.nav, roll = Math.random();
    if (roll < 0.4) {
      const free = this.scenery.spots.filter((s) => !s.by && nav.reachable(s.x, s.z) && Math.hypot(s.x - st.bot.position.x, s.z - st.bot.position.z) > 2);
      if (free.length) return this.plan(st, { kind: "spot", spot: free[Math.floor(Math.random() * free.length)], until: 0 });
    }
    if (roll < 0.62) {
      const others = this.crew.filter((o) => o !== st && o.speed < 0.1 && this.isFree(o) && o.doing.kind !== "visit" && !this.crew.some((v) => v.doing.kind === "visit" && v.doing.to === o));
      if (others.length) return this.plan(st, { kind: "visit", to: others[Math.floor(Math.random() * others.length)], until: 0 });
    }
    if (roll > 0.93) return this.plan(st, { kind: "desk" });
    // Anywhere on the square or in front of the cathedral, more often close by.
    for (let i = 0; i < 40; i++) {
      const at = { x: (Math.random() * 2 - 1) * (PARK.x - 1), z: -33 + Math.random() * (PARK.z + 32) };
      if (Math.random() * 45 > 8 && Math.hypot(at.x - st.bot.position.x, at.z - st.bot.position.z) > 6 + Math.random() * 40) continue;
      if (nav.free(at.x, at.z) && nav.reachable(at.x, at.z)) return this.plan(st, { kind: "stroll", at, until: 0 });
    }
  }

  private isFree(st: Station) {
    return st !== this.me && (st.state.status === "idle" || st.state.status === "recent") && !st.trips.length && !st.thinking && !this.listens(st) && this.now > st.summoned;
  }

  /** Whether an agent has stopped what it is doing because you are talking to it. */
  private listens(st: Station) {
    if (this.attending === st.code) return true;
    if (!this.me || this.selected !== st.code || st === this.me) return false;
    return (!!this.errand && "code" in this.errand) || this.me.bot.position.distanceTo(st.bot.position) < 6;
  }

  /** Walks towards a point around obstacles and other people. True once there. */
  private walk(st: Station, goal: P2, pace: number, dt: number, stop = 0.07): boolean {
    const p = st.bot.position, nav = this.scenery.nav;
    if (Math.hypot(goal.x - p.x, goal.z - p.z) < stop) { st.speed = 0; st.path = null; return true; }
    if (!st.path || !st.goal || Math.hypot(st.goal.x - goal.x, st.goal.z - goal.z) > 0.6) { if (!st.goal || Math.hypot(st.goal.x - goal.x, st.goal.z - goal.z) > 0.6) st.stuck = 0; st.goal = { ...goal }; st.path = nav.path(p, goal) ?? []; }
    const last = st.path.length <= 1, next = last ? goal : st.path[0];
    let dx = next.x - p.x, dz = next.z - p.z; const d = Math.hypot(dx, dz);
    if (!last && (d < 0.06 || (d < 0.6 && nav.clear(p, st.path[1])))) { st.path.shift(); return false; }
    dx /= d || 1; dz /= d || 1;
    // Step around whoever is close: away from them, and a little to the right.
    let ax = 0, az = 0;
    for (const o of this.crew) {
      if (o === st) continue;
      const ox = p.x - o.bot.position.x, oz = p.z - o.bot.position.z, od = Math.hypot(ox, oz);
      if (od > 1.25 || od < 0.01 || (ox * dx + oz * dz) / od > 0.35) continue;
      const k = ((1.25 - od) / 1.25) * 2.2; ax += (ox / od) * k + -dz * k * 0.9; az += (oz / od) * k + dx * k * 0.9;
    }
    let vx = dx + ax, vz = dz + az; const v = Math.hypot(vx, vz) || 1; vx /= v; vz /= v;
    const yaw = Math.atan2(-vx, -vz), turn = angleDelta(st.bot.rotation.y, yaw);
    st.bot.rotation.y += turn * (1 - Math.exp(-dt * 7));
    // Slow down for tight turns and when arriving.
    const want = pace * Math.max(0.15, Math.cos(Math.min(Math.abs(turn), 1.4))) * (last ? Math.min(1, 0.3 + (d - stop) * 1.6) : 1);
    st.speed += (want - st.speed) * (1 - Math.exp(-dt * 5));
    const step = Math.min(d, st.speed * dt), nx = p.x + vx * step, nz = p.z + vz * step;
    if (nav.free(nx, nz) || !nav.free(p.x, p.z) || last) { p.x = nx; p.z = nz; }
    else if (nav.free(p.x + dx * step, p.z + dz * step)) { p.x += dx * step; p.z += dz * step; }
    else if (nav.free(nx, p.z)) p.x = nx; // slide along whatever is in the way
    else if (nav.free(p.x, nz)) p.z = nz;
    else { st.stuck += dt * 10; if (Math.floor(st.stuck / 5) > Math.floor((st.stuck - dt * 10) / 5)) { st.path = null; return false; } } // pushed off course: plan again from here
    st.stuck += dt;
    if (st.stuck > 110) { // something odd: start over from the nearest open spot, or give up on a whim
      st.path = null; st.stuck = 0;
      if (st.doing.kind !== "desk") this.plan(st, { kind: "desk" });
      else { const o = nav.nearest(p); if (o) { p.x = o.x; p.z = o.z; } }
    }
    return false;
  }

  private face(st: Station, yaw: number, dt: number) { st.bot.rotation.y += angleDelta(st.bot.rotation.y, yaw) * (1 - Math.exp(-dt * 5)); }
  private faceTo(st: Station, x: number, z: number, dt: number) { this.face(st, Math.atan2(-(x - st.bot.position.x), -(z - st.bot.position.z)), dt); }

  private act(st: Station, dt: number, now: number) {
    if (st === this.me) return this.steer(st, dt, now);
    const p = st.bot.position; let pose: Pose = "stand", floor = this.scenery.floor(p.x, p.z);
    const cam = this.me && (this.selected === st.code || this.attending === st.code) ? this.me.bot.position : this.camera.position;
    st.char.gaze = 0;

    if (st.thinking || this.listens(st)) {
      st.speed = 0; st.path = null;
      this.faceTo(st, cam.x, cam.z, dt); pose = st.thinking ? "think" : "listen";
    } else if (st.trips.length) {
      const trip = st.trips[0], to = trip.to;
      this.leaveSpot(st); st.doing = { kind: "desk" };
      trip.parcel.visible = trip.phase === "go";
      if (trip.phase === "go") {
        to.summoned = now + 12_000; pose = "carry";
        const seen = to.doing.kind === "desk" && to.speed < 0.1, side = to.group.position;
        const goal = to === this.me ? { x: to.bot.position.x, z: to.bot.position.z } : seen ? { x: to.home.x + 0.95, z: to.home.z + 0.55 } : { x: side.x + 0.95, z: side.z + radiusOf(to.code) * 0.55 };
        if (this.walk(st, goal, CARRY, dt, to === this.me ? 1.5 : 0.2) && Math.hypot(to.bot.position.x - p.x, to.bot.position.z - p.z) < 3) {
          this.scene.attach(trip.parcel);
          this.packets.push({ mesh: trip.parcel, from: trip.parcel.position.clone(), to, t0: now, dur: 700 });
          trip.phase = "hand"; trip.until = now + 1600;
        }
      } else { this.faceTo(st, to.bot.position.x, to.bot.position.z, dt); pose = "talk"; if (now > trip.until) st.trips.shift(); }
    } else if (!this.isFree(st)) {
      // Working, stuck, waiting for a decision, or expecting a delivery: at the desk.
      if (st.doing.kind !== "desk") this.plan(st, { kind: "desk" });
      if (this.walk(st, st.home, WALK * 1.25, dt)) {
        const visitor = st.courier && Math.hypot(st.courier.bot.position.x - p.x, st.courier.bot.position.z - p.z) < 2.6 ? st.courier : null;
        if (visitor) { this.faceTo(st, visitor.bot.position.x, visitor.bot.position.z, dt); pose = "listen"; }
        else { this.face(st, 0, dt); pose = st.state.status === "working" ? "type" : st.state.status === "blocked" ? "think" : "stand"; }
      }
    } else {
      const d = st.doing;
      const stay = (ms: number) => { if (d.kind !== "desk" && !d.until) d.until = now + ms * (0.7 + Math.random() * 0.8); return d.kind !== "desk" && now > d.until; };
      const { guest } = st;
      if (d.kind === "desk") {
        if (this.walk(st, st.home, WALK, dt)) { this.face(st, 0, dt); pose = "type"; if (Math.random() < dt / 6) this.decide(st); }
      } else if (d.kind === "stroll") {
        if (this.walk(st, d.at, WALK, dt, 0.25) && stay(3500)) this.decide(st);
      } else if (d.kind === "spot") {
        const s = d.spot;
        if (d.until || this.walk(st, s, WALK, dt, 0.12)) {
          const over = stay(s.kind === "sit" ? 16_000 : 9_000);
          st.speed = 0; this.face(st, s.yaw, dt);
          if (s.seat) {
            const to = over ? s : s.seat, k = 1 - Math.exp(-dt * 4);
            p.x += (to.x - p.x) * k; p.z += (to.z - p.z) * k; pose = over ? "stand" : "sit";
            if (over && Math.hypot(s.x - p.x, s.z - p.z) < 0.1) this.decide(st);
          } else { pose = s.kind === "coffee" ? "sip" : "stand"; if (over) this.decide(st); }
        }
      } else {
        const o = d.to, op = o.bot.position;
        if (!this.isFree(o) || (o.doing.kind !== "desk" && o.doing.kind !== "stroll" && o.doing.kind !== "spot")) this.decide(st);
        else if (d.until || this.walk(st, op, WALK, dt, 1.35)) {
          if (stay(9000)) this.decide(st);
          st.speed = 0; this.faceTo(st, op.x, op.z, dt); pose = Math.floor(now / 2600) % 2 ? "talk" : "listen";
        }
      }
      // Company: turn to them and talk back (someone sitting only turns their head).
      if (guest && st.speed < 0.1 && d.kind !== "visit") {
        const g = guest.bot.position;
        if (d.kind !== "desk") d.until = Math.max(d.until, now + 1200);
        if (pose === "sit") st.char.gaze = angleDelta(st.bot.rotation.y, Math.atan2(-(g.x - p.x), -(g.z - p.z)));
        else { this.faceTo(st, g.x, g.z, dt); pose = Math.floor(now / 2600) % 2 ? "listen" : "talk"; }
      }
    }
    if (now < st.waveUntil && pose !== "carry" && pose !== "sit") pose = "wave";
    p.y += (floor - p.y) * (1 - Math.exp(-dt * 14));
    st.char.pose = pose;
    st.char.update(dt, now / 1000, st.speed);
  }

  // ---------------------------------------------------------------- walking the plaza yourself
  get walking() { return !!this.me; }

  /** Step into the plaza as one of the people who work here. False when nobody of that kind is around. */
  enter(code: string | null) {
    const st = [code, "letty", "marvin"].map((c) => (c ? this.stations.get(c) : undefined)).find((s) => s?.state.agent.kind === "human");
    if (!st) return false;
    if (st === this.me) return true;
    const again = !!this.me; if (again) this.leave();
    for (const t of st.trips) { t.parcel.removeFromParent(); (t.parcel as THREE.Mesh).geometry.dispose(); }
    st.trips = []; this.plan(st, { kind: "desk" }); st.speed = 0; st.waveUntil = 0;
    this.me = st; this.camGoal = null; this.controls.enabled = this.controls.autoRotate = false;
    if (this.selected === st.code) this.select(null);
    const r = this.rig; r.yaw = st.bot.rotation.y; r.pitch = 0.26; r.dist = 5; r.held = 0; r.blend = 0; r.focus.copy(st.bot.position);
    this.drive(0, 0, false); this.errand = this.selected ? { code: this.selected } : null;
    this.onWalk(true);
    return true;
  }

  /** Back to watching from above. */
  leave() {
    const st = this.me; if (!st) return;
    this.me = this.errand = this.partner = null; this.input = { x: 0, y: 0, run: false };
    st.speed = 0; this.plan(st, { kind: "desk" });
    if (this.near) { this.near = null; this.onNear(null); }
    this.rig.lift = 0; if (this.camera.view?.enabled) this.camera.clearViewOffset();
    this.controls.enabled = true; this.controls.target.copy(this.rig.focus).setY(1.2);
    this.lastInteraction = this.now;
    this.onWalk(false);
    this.select(this.selected);
  }

  /** Which way you push: x to the right, y ahead (−1 to 1), as seen by the camera. */
  drive(x: number, y: number, run: boolean) { this.input = { x, y, run }; if (x || y) this.errand = null; }

  /** How much of the bottom of the screen a panel covers (0 to 1), so you stay in view above it. */
  cover(share: number) { this.rig.drop = share; }

  private steer(st: Station, dt: number, now: number) {
    const p = st.bot.position, { x: x0, z: z0 } = p, { input, rig } = this, push = Math.min(1, Math.hypot(input.x, input.y)); let pose: Pose = "stand";
    const to = this.errand && ("code" in this.errand ? this.stations.get(this.errand.code)?.bot.position : this.errand.at);
    if (push > 0.05) {
      const a = Math.atan2(-input.x, input.y) + rig.yaw, pace = push * (input.run ? RUN : STROLL);
      st.bot.rotation.y += angleDelta(st.bot.rotation.y, a) * (1 - Math.exp(-dt * 10));
      st.speed += (pace - st.speed) * (1 - Math.exp(-dt * 9)); st.path = null;
      p.x += -Math.sin(a) * st.speed * dt; p.z += -Math.cos(a) * st.speed * dt;
      // The camera swings in behind you, unless you are holding it or walking towards it.
      const off = angleDelta(rig.yaw, a);
      if (now - rig.held > 1500 && Math.abs(off) < 2.2) rig.yaw += off * (1 - Math.exp(-dt * 0.9));
      if (this.selected && Math.hypot(this.at(this.selected).x - p.x, this.at(this.selected).z - p.z) > 7) this.select(null); // walked off
    } else if (to) {
      const far = Math.hypot(to.x - p.x, to.z - p.z);
      if (this.walk(st, to, far > 7 ? RUN : STROLL, dt, "code" in this.errand! ? 1.9 : 0.25)) this.errand = null;
      if (now - rig.held > 1500) rig.yaw += angleDelta(rig.yaw, st.bot.rotation.y) * (1 - Math.exp(-dt * 1.6));
    } else {
      st.speed += -st.speed * (1 - Math.exp(-dt * 12)); if (st.speed < 0.05) st.speed = 0;
      const s = this.selected ? this.stations.get(this.selected) : undefined;
      if (s) {
        const o = s.bot.position, yaw = Math.atan2(-(o.x - p.x), -(o.z - p.z));
        this.face(st, yaw, dt); pose = this.attending === s.code ? "talk" : "listen";
        if (now - rig.held > 1500) rig.yaw += angleDelta(rig.yaw, yaw + 0.62) * (1 - Math.exp(-dt * 2.2)); // over your shoulder
      }
    }
    if (!to || push > 0.05) {
      for (const o of this.crew) { // no walking through people
        if (o === st) continue;
        const dx = p.x - o.bot.position.x, dz = p.z - o.bot.position.z, d = Math.hypot(dx, dz);
        if (d < 0.62 && d > 1e-3) { p.x += (dx / d) * (0.62 - d); p.z += (dz / d) * (0.62 - d); }
      }
      const ok = this.scenery.nav.pushOut(p, 0.3); keepIn(p);
      if (!ok && this.clear) { p.x = x0; p.z = z0; } else this.clear = ok; // a gap too narrow for you: stay where you were
    }
    const floor = Math.max(this.scenery.floor(p.x, p.z), groundHeight(p.x, p.z), steps(p.x, p.z));
    p.y += (floor - p.y) * (1 - Math.exp(-dt * 14));
    st.char.gaze = 0; st.char.pose = pose; st.char.update(dt, now / 1000, st.speed);

    let best: Station | null = null, bd = NEAR;
    for (const o of this.crew) { if (o === st) continue; const away = Math.hypot(o.bot.position.x - p.x, o.bot.position.z - p.z); if (away > NEAR + 0.5) continue; const d = away - (o.code === this.near ? 0.5 : 0) - (o.code === this.partner ? 2 : 0); if (d < bd) { bd = d; best = o; } }
    if ((best?.code ?? null) !== this.near) {
      this.near = best?.code ?? null;
      if (best && !best.thinking && best.speed < 0.1) best.waveUntil = now + 1300;
      this.onNear(this.near);
    }
  }
  private at(code: string) { return this.stations.get(code)?.bot.position ?? V.set(0, 0, 0); }

  /** Turning and zooming the camera behind you with mouse or fingers. */
  private lookAround() {
    const held = new Map<number, [number, number]>(), { rig } = this, el = this.overlay;
    el.addEventListener("pointerdown", (e) => { if (this.me) held.set(e.pointerId, [e.clientX, e.clientY]); });
    addEventListener("pointermove", (e) => {
      const was = held.get(e.pointerId); if (!was || !this.me) return;
      const dx = e.clientX - was[0], dy = e.clientY - was[1];
      if (held.size === 1) {
        const k = e.pointerType === "touch" ? 0.0065 : 0.0045;
        rig.yaw -= dx * k; rig.pitch = clamp(rig.pitch + dy * k, -0.12, 1.15); if (Math.abs(dx) + Math.abs(dy) > 1) rig.held = this.now;
      } else {
        const other = [...held].find(([id]) => id !== e.pointerId)![1], d0 = Math.hypot(was[0] - other[0], was[1] - other[1]), d1 = Math.hypot(e.clientX - other[0], e.clientY - other[1]);
        rig.dist = clamp(rig.dist * (d0 / (d1 || 1)), 2.4, 12);
      }
      held.set(e.pointerId, [e.clientX, e.clientY]);
    });
    for (const n of ["pointerup", "pointercancel"] as const) addEventListener(n, (e) => { held.delete(e.pointerId); });
    el.addEventListener("wheel", (e) => { if (!this.me) return; e.preventDefault(); rig.dist = clamp(rig.dist * Math.exp(clamp(e.deltaY, -120, 120) * 0.0012), 2.4, 12); }, { passive: false });
  }

  private chase(dt: number) {
    const { rig, camera } = this, p = this.me!.bot.position, open = this.selected ? 1 : 0;
    rig.focus.lerp(p, 1 - Math.exp(-dt * 12)); rig.blend = Math.min(1, rig.blend + dt / 1.1);
    // With a panel open, aim beside the two of you (on phones: slide the picture up above it), so it doesn't cover anyone.
    const phone = sheet(), side = open && !phone ? 0.75 : 0, right = { x: Math.cos(rig.yaw), z: -Math.sin(rig.yaw) };
    const T = this.aimAt.set(rig.focus.x + right.x * side, rig.focus.y + 1.55, rig.focus.z + right.z * side), at = { x: 0, z: 0 };
    const up = phone ? open * rig.drop * 0.38 : 0; rig.lift += (up - rig.lift) * (1 - Math.exp(-dt * 5));
    if (rig.lift > 0.002) camera.setViewOffset(this.size.w, this.size.h, 0, this.size.h * rig.lift, this.size.w, this.size.h); else if (camera.view?.enabled) camera.clearViewOffset();
    let d = rig.dist * (phone ? 1.12 + open * 0.3 : 1), pitch = rig.pitch;
    for (let i = 0; i < 14; i++, d *= 0.975, pitch = Math.min(1.15, pitch + 0.07)) { // over your head rather than inside a wall
      const flat = Math.cos(pitch);
      at.x = T.x + Math.sin(rig.yaw) * flat * d; at.z = T.z + Math.cos(rig.yaw) * flat * d;
      const x = at.x, z = at.z; keepIn(at, 0.2); if (Math.hypot(at.x - x, at.z - z) < 0.02) break;
    }
    V.set(at.x, Math.max(0.45, T.y + Math.sin(pitch) * d), at.z);
    const e = rig.blend, k = e * e * (3 - 2 * e);
    camera.position.lerp(V, k < 1 ? Math.max(0.02, k) : 1);
    this.controls.target.lerp(T, k < 1 ? Math.max(0.02, k) : 1);
    camera.lookAt(this.controls.target);
  }
  private aimAt = new THREE.Vector3();

  // ---------------------------------------------------------------- camera
  private home() { const v = this.camera.aspect < 1 ? HOME_PHONE : HOME_VIEW; return { pos: v.pos.clone(), target: v.target.clone() }; }

  /** The camera stays over the square: not underground, not inside the houses or the cathedral. */
  private keepInside() {
    const p = this.camera.position, t = this.controls.target;
    t.set(clamp(t.x, -PARK.x, PARK.x), clamp(t.y, 0, 24), clamp(t.z, -34, PARK.z));
    p.y = Math.max(p.y, 0.7);
    const low = p.y < ROOFS, side = low ? FACADE.east - 1.5 : 60;
    p.x = clamp(p.x, -side, side); p.z = clamp(p.z, -33, low ? FACADE.south - 1 : 60);
  }

  select(code: string | null) {
    if (this.me && code === this.me.code) return;
    this.selected = code;
    this.controls.autoRotate = false;
    this.lastInteraction = this.now;
    document.querySelectorAll(".tag.sel").forEach((t) => t.classList.remove("sel"));
    const st = code ? this.stations.get(code) : undefined;
    if (code && !st) return;
    if (this.me) { this.errand = st ? { code: st.code } : null; if (st) { this.partner = st.code; st.tag.classList.add("sel"); st.waveUntil = this.now + 1500; } }
    else if (!st) this.camGoal = this.home();
    else {
      st.tag.classList.add("sel"); st.waveUntil = this.now + 1500;
      const p = st.bot.position; this.followed.copy(p);
      // Frame the agent left of centre so the detail panel doesn't cover it (above the sheet on phones).
      this.camGoal = !sheet()
        ? { pos: new THREE.Vector3(p.x + 1.8, 3.6, p.z + 7.2), target: new THREE.Vector3(p.x + 0.4, 1.1, p.z) }
        : { pos: new THREE.Vector3(p.x + 0.8, 3.4, p.z + 6.6), target: new THREE.Vector3(p.x, 0.05, p.z + 2.65) };
    }
    this.onSelect(code);
  }

  private pick(e: MouseEvent) {
    const m = new THREE.Vector2((e.clientX / this.size.w) * 2 - 1, -(e.clientY / this.size.h) * 2 + 1);
    this.ray.setFromCamera(m, this.camera);
    // Simple stand-ins (a box per person, desk and display, a disc per deck) instead of every triangle.
    let best: { code: string; d: number } | null = null;
    const box = new THREE.Box3(), hit = new THREE.Vector3(), { origin, direction } = this.ray.ray, deck = (DECK - origin.y) / direction.y;
    for (const st of this.stations.values()) {
      if (st === this.me) continue;
      const p = st.bot.position, { x, z } = st.group.position, r = radiusOf(st.code), dz = z - r * 0.45;
      const to = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => { box.min.set(x0, y0, z0); box.max.set(x1, y1, z1); return this.ray.ray.intersectBox(box, hit)?.distanceTo(origin) ?? Infinity; };
      const floor = !this.me && deck > 0 && Math.hypot(origin.x + direction.x * deck - x, origin.z + direction.z * deck - z) < r ? deck : Infinity;
      const d = Math.min(to(p.x - 0.42, p.y, p.z - 0.42, p.x + 0.42, p.y + 2, p.z + 0.42), to(x - 1.1, DECK, dz - 0.45, x + 1.1, DECK + 2.3, dz + 0.4) + 0.5, floor + 0.5);
      if (d < (best?.d ?? Infinity)) best = { code: st.code, d };
    }
    if (best) this.select(best.code);
    else if (this.me && direction.y < -0.02) { // walk to where you clicked
      const k = -origin.y / direction.y, at = { x: origin.x + direction.x * k, z: origin.z + direction.z * k };
      if (k < 60) { keepIn(at); this.errand = { at: this.scenery.nav.nearest(at) ?? at }; }
    }
  }

  /** Where everyone is (for tests and debugging). */
  whereabouts() {
    return [...this.stations.values()].map((s) => ({ code: s.code, x: s.bot.position.x, z: s.bot.position.z, home: s.home, me: s === this.me, doing: s.doing.kind, pose: s.char.pose, speed: s.speed, free: this.scenery.nav.free(s.bot.position.x, s.bot.position.z) }));
  }

  // ---------------------------------------------------------------- loop
  /** Everyone's next moment. Separate from drawing, so tests can run an hour of life on the square in a second. */
  step(dt: number, now: number) {
    this.now = now;
    const { crew } = this;
    for (const st of crew) st.courier = st.guest = null;
    for (const o of crew) {
      if (o.trips.length) o.trips[0].to.courier ??= o;
      if (o.doing.kind === "visit" && o.doing.until) o.doing.to.guest ??= o;
    }
    for (const st of crew) this.act(st, dt, now);
  }

  private tick(ms: number) {
    this.timer.update(ms);
    const real = this.timer.getDelta(), dt = Math.min(real, 0.1), t = this.timer.getElapsed(), now = performance.now();
    this.scenery.tick(t);
    this.step(dt, now);

    const blink = Math.floor(now / 500) % 2 === 1;
    for (const st of this.crew) {
      const working = st.state.status === "working";
      if (working) st.screen.cursor.visible = blink;
      st.ring.scale.setScalar(1 + (working || st.thinking ? Math.sin(t * 5) * 0.08 : 0));
      for (const o of st.spins) o.rotation.y = Math.sin(t * (working ? 0.7 : 0.25)) * 1.6;
      if (st.speed > 0.05) this.lastMotion = now;
    }

    this.packets = this.packets.filter((p) => {
      const k = Math.min(1, (now - p.t0) / p.dur), e = k * k * (3 - 2 * k);
      const to = p.to.bot.localToWorld(V.set(0, 1.2, -0.4));
      p.mesh.position.lerpVectors(p.from, to, e); p.mesh.position.y += Math.sin(e * Math.PI) * 0.15;
      if (now - p.t0 < p.dur + 700) return true;
      (p.mesh as THREE.Mesh).geometry.dispose();
      p.mesh.removeFromParent();
      return false;
    });

    // Drift into a slow cinematic orbit when nobody is looking at anything in particular.
    if (!this.me && !this.selected && !this.camGoal && !this.controls.autoRotate && now - this.lastInteraction > 25000) this.controls.autoRotate = true;

    // It swings from side to side rather than all the way round, where the houses would block the view.
    const swing = this.controls.getAzimuthalAngle();
    if (Math.abs(swing) > 0.45) this.controls.autoRotateSpeed = Math.abs(this.controls.autoRotateSpeed) * Math.sign(swing);

    // Walk along with the selected agent.
    const sel = this.selected && !this.me ? this.stations.get(this.selected) : undefined;
    if (sel) {
      const d = V.copy(sel.bot.position).sub(this.followed).setY(0); this.followed.add(d);
      this.camera.position.add(d); this.controls.target.add(d); this.camGoal?.pos.add(d); this.camGoal?.target.add(d);
    }
    if (this.camGoal) {
      const k = 1 - Math.exp(-dt * 2.6);
      this.camera.position.lerp(this.camGoal.pos, k);
      this.controls.target.lerp(this.camGoal.target, k);
      if (this.camera.position.distanceTo(this.camGoal.pos) < 0.05) this.camGoal = null;
    }
    if (this.me) this.chase(dt); else { this.controls.update(dt); this.keepInside(); }
    this.camera.updateMatrixWorld();

    // When nobody walks and the view rests, half as many pictures will do.
    const { pos, quat } = this.seen;
    if (this.packets.length || pos.distanceToSquared(this.camera.position) > 1e-7 || Math.abs(quat.dot(this.camera.quaternion)) < 1 - 1e-9) this.lastMotion = now;
    pos.copy(this.camera.position); quat.copy(this.camera.quaternion);
    const resting = now - this.lastMotion > 1000;
    if (resting && now - this.lastDrawn < 30) return;
    this.lastDrawn = now;
    this.scenery.shadows.before(now);
    this.renderer.render(this.scene, this.camera);
    this.pin(now);
    if (!resting) this.pace(real);
  }

  /** Puts the name tags and speech bubbles over their owners, touching the page only for those that moved. */
  private pin(now: number) {
    const { w, h } = this.size, fine = this.maxRatio >= 1 ? 2 : 1; // half-pixel steps on sharp screens
    const rank = now - this.lastRank > 300; if (rank) { this.lastRank = now; this.crew.sort((a, b) => b.bot.position.distanceToSquared(this.camera.position) - a.bot.position.distanceToSquared(this.camera.position)); }
    this.crew.forEach((st, i) => {
      V.copy(st.bot.position); V.y += 2.35 * st.bot.scale.y; V.project(this.camera);
      const inside = V.z < 1 && Math.abs(V.x) < 1.2 && Math.abs(V.y) < 1.2 && st !== this.me, x = Math.round((V.x * 0.5 + 0.5) * w * fine) / fine, y = Math.round((0.5 - V.y * 0.5) * h * fine) / fine;
      for (const [l, up, on] of [[st.labels.tag, "-75%", inside], [st.labels.bubble, "calc(-100% - 24px)", inside && !!st.bubble.firstChild]] as const) {
        if (on !== l.shown) { l.shown = on; l.el.style.display = on ? "" : "none"; }
        if (!on) continue;
        const lx = l === st.labels.bubble ? clamp(x, 128, Math.max(128, w - 128)) : x; // speech stays on the screen
        if (lx !== l.x || y !== l.y) { l.x = lx; l.y = y; l.el.style.transform = `translate(${lx}px,${y}px) translate(-50%,${up})`; }
        const z = l === st.labels.bubble ? i + 100 : i;
        if (rank && z !== l.z) { l.z = z; l.el.style.zIndex = String(z); }
      }
    });
  }

  /**
   * Keeps things smooth by trading sharpness for speed, within about a second, and takes the sharpness back once there is
   * room for it. Each time a step up turns out too much, it waits longer before trying again.
   */
  private pace(dt: number) {
    const f = this.speed;
    if (dt > 0.4 || this.quality === "low" || !this.loaded) { f.n = f.ms = 0; return; }
    f.n++; f.ms += dt * 1000; f.since += dt;
    if (f.ms < 700) return;
    const ms = f.ms / f.n; f.n = f.ms = 0;
    if (f.stuck > 0) { f.stuck--; return; }
    if (ms > 19.5) {
      f.good = 0;
      // Did the last step down help at all? If not, the pixels aren't what holds this device back (a 30 Hz power-saving mode, say): be sharp again.
      if (f.dropped && f.since < 3 && ms > f.before * 0.93) { f.dropped = false; f.stuck = 400; if (ms < 36) this.sharpen(this.maxRatio); return; }
      const least = Math.min(this.maxRatio, 0.75);
      if (this.ratio <= least) return;
      if (!f.dropped && f.since < 6) f.wait = Math.min(60, f.wait * 2.5); // that step up was one too many
      f.dropped = true; f.since = 0; f.before = ms;
      this.sharpen(Math.max(least, this.ratio * (ms > 30 ? 0.7 : 0.85)));
    } else {
      f.good += 0.7;
      if (ms < 17.6 && f.good > f.wait && this.ratio < this.maxRatio) { f.good = 0; f.since = 0; f.dropped = false; this.sharpen(Math.min(this.maxRatio, this.ratio * 1.15)); }
    }
  }
  private sharpen(ratio: number) { this.ratio = ratio; this.renderer.setPixelRatio(ratio); }
}

const V = new THREE.Vector3();
const clamp = THREE.MathUtils.clamp;
/** Shared by every station. */
const PLANE = new THREE.PlaneGeometry(1, 1), RING = new THREE.RingGeometry(0.4, 0.47, 48), PAINT = paintMaterial(), PAINT_BOTH = paintMaterial(); PAINT_BOTH.side = THREE.DoubleSide;

/** Round floor space taken by each job's props: [dx, dz, radius] from the station centre. */
const PROP_SPACE: Record<string, [number, number, number][]> = {
  top_g: [[0, 3.4 * 0.45, 0.95], [-2.4, -1.6, 0.25]], hunter: [[1.67, 0.81, 0.25], [-1.9, -1.3, 0.25]], jordan: [[1.67, 0.6, 0.25], [-1.9, -1.3, 0.25]],
  quinn: [[1.35, 0.97, 0.75], [-1.9, -1.3, 0.25]], dana: [[1.4, 0.85, 0.6], [-1.9, -1.3, 0.25]],
  letty: [[1.67, 0.49, 0.35], [-1.67, 1.03, 0.5]], marvin: [[1.67, 0.49, 0.35], [-1.67, 1.03, 0.5]], claude: [[1.78, 0.54, 0.5], [-1.9, -1.3, 0.25]],
};

/** `?quality=high|medium|low` overrides. Phones get medium; computers without a graphics card get low. */
function pickQuality(): Quality {
  const asked = new URLSearchParams(location.search).get("quality");
  if (asked === "high" || asked === "medium" || asked === "low") return asked;
  const gl = document.createElement("canvas").getContext("webgl2"), info = gl?.getExtension("WEBGL_debug_renderer_info"), card = gl && info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : "";
  gl?.getExtension("WEBGL_lose_context")?.loseContext();
  if (/swiftshader|llvmpipe|software|basic render/i.test(card)) return "low";
  return matchMedia("(pointer: coarse)").matches || (navigator.hardwareConcurrency ?? 8) <= 4 ? "medium" : "high";
}

function angleDelta(from: number, to: number) {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}
function clip(g: CanvasRenderingContext2D, s: string, w: number) {
  if (g.measureText(s).width <= w) return s;
  while (s.length && g.measureText(s + "…").width > w) s = s.slice(0, -1);
  return s + "…";
}
export function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}
