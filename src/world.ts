import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { CSS2DRenderer, CSS2DObject } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import type { AgentState, Activity, Status } from "./data";
import { STATUS_LABEL, duration, verb } from "./data";
import type { P2 } from "./nav";
import { Character, type Pose } from "./robot";
import { DECK, LAB, type Quality, Scenery, type Spot } from "./scenery";

const STATUS_COLOR: Record<Status, number> = {
  working: 0x34d399, recent: 0x60a5fa, idle: 0x9ca3af, blocked: 0xf87171, waiting: 0xf5b84b,
};

// Where each station sits. The pipeline runs clockwise around Top G:
// Hunter → Jordan → Quinn → Dana, with Letty and Marvin at the front and Claude's lab across the bridge.
const LAYOUT: Record<string, [number, number]> = {
  top_g: [0, 0],
  hunter: [-10.5, 3], jordan: [-6, -8.5], quinn: [6, -8.5], dana: [10.5, 3],
  letty: [-3.6, 10.5], marvin: [3.6, 10.5],
  claude: [LAB.x, LAB.z],
  // The gigs office reuses the ring: Gig Lead at the hub, then Scout → Qualifier → Bidder clockwise.
  gig_lead: [0, 0], gig_scout: [-10.5, 3], gig_qualifier: [-6, -8.5], gig_bidder: [6, -8.5],
};
/** Gig agents borrow the agency station that matches their job (hub, radar, meeting table, mailbox). */
const ROLE: Record<string, string> = { gig_lead: "top_g", gig_scout: "hunter", gig_qualifier: "quinn", gig_bidder: "jordan" };
const role = (code: string) => ROLE[code] ?? code;
const SPARE: [number, number][] = [[-15, -11], [15, -13], [-15.5, 11.5], [0, -16]];
const radiusOf = (code: string) => (role(code) === "top_g" ? 3.4 : 2.7);

const WALK = 1.15, CARRY = 1.7;
const HOME_VIEW = { pos: new THREE.Vector3(5, 16, 34), target: new THREE.Vector3(5.5, 0.4, -2) };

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
  deck: THREE.Mesh;
  ring: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  screen: { canvas: HTMLCanvasElement; tex: THREE.CanvasTexture };
  tag: HTMLDivElement;
  bubble: HTMLDivElement;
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
  lastDraw: number;
  spins: THREE.Object3D[];
}

export class World {
  private renderer: THREE.WebGLRenderer;
  private labels: CSS2DRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private stations = new Map<string, Station>();
  private packets: { mesh: THREE.Object3D; from: THREE.Vector3; to: Station; t0: number; dur: number }[] = [];
  private composer: EffectComposer;
  private ao: GTAOPass | null = null;
  private quality: Quality;
  private ratio: number;
  /** The world's clock (ms): everyone's plans are timed by it. */
  private now = performance.now();
  private lastInteraction = this.now;
  private selected: string | null = null;
  private attending: string | null = null;
  private timer = new THREE.Timer();
  private ray = new THREE.Raycaster();
  private camGoal: { pos: THREE.Vector3; target: THREE.Vector3 } | null = null;
  private followed = new THREE.Vector3();
  private frames = { n: 0, ms: 0, step: 0 };
  private scenery: Scenery;
  private shadowsAt = 0;
  onSelect: (code: string | null) => void = () => {};
  /** Resolves once trees, furniture and textures are loaded. */
  readonly ready: Promise<void>;

  constructor(private host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance" });
    this.quality = pickQuality(this.renderer);
    this.ratio = Math.min(devicePixelRatio, this.quality === "high" ? 2 : this.quality === "medium" ? 1.75 : 0.6);
    document.body.dataset.quality = this.quality;
    this.renderer.setPixelRatio(this.ratio);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.85;
    host.appendChild(this.renderer.domElement);

    this.labels = new CSS2DRenderer();
    this.labels.domElement.className = "labels";
    host.appendChild(this.labels.domElement);

    this.camera = new THREE.PerspectiveCamera(38, 1, 0.2, 1400);
    this.camera.position.copy(HOME_VIEW.pos);
    this.controls = new OrbitControls(this.camera, this.labels.domElement);
    this.controls.target.copy(HOME_VIEW.target);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI * 0.485;
    this.controls.minDistance = 3;
    this.controls.maxDistance = 75;
    this.controls.addEventListener("start", () => { this.camGoal = null; this.controls.autoRotate = false; });
    this.controls.addEventListener("end", () => { this.lastInteraction = this.now; });
    this.controls.autoRotateSpeed = 0.25;

    const pads = [...Object.entries(LAYOUT).filter(([c]) => !ROLE[c]).map(([c, [x, z]]) => ({ x, z, r: radiusOf(c) })), ...SPARE.map(([x, z]) => ({ x, z, r: 2.7 }))];
    this.scenery = new Scenery(this.scene, this.renderer, this.quality, pads.slice(0, 8));
    // Desks stand in the same place whichever team is in, so one map of the campus serves every office.
    for (const p of pads.slice(0, 8)) this.scenery.nav.block(p.x, p.z - p.r * 0.45, 1.25, 0.42);
    for (const [c, [x, z]] of Object.entries(LAYOUT)) for (const o of PROP_SPACE[role(c)] ?? []) this.scenery.nav.block(x + o[0], z + o[1], o[2], o[2], 0, true);

    // Multisampled target keeps edges smooth through the post-processing chain.
    this.composer = new EffectComposer(this.renderer, new THREE.WebGLRenderTarget(1, 1, { samples: this.quality === "low" ? 0 : 4, type: THREE.HalfFloatType }));
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    if (this.quality === "high") {
      this.ao = new GTAOPass(this.scene, this.camera, 1, 1);
      this.ao.updateGtaoMaterial({ radius: 0.45, distanceExponent: 1.4, thickness: 1, scale: 1.1 });
      this.ao.blendIntensity = 0.85;
      this.composer.addPass(this.ao);
    }
    if (this.quality === "low") this.renderer.shadowMap.autoUpdate = false; // refreshed a few times a second instead
    else this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(1, 1), 0.12, 0.4, 1.2));
    this.composer.addPass(new OutputPass());

    this.ready = this.scenery.ready
      .catch((e) => console.warn("Some scenery failed to load", e))
      .then(() => { for (const st of this.stations.values()) this.furnish(st); });
    this.resize();
    addEventListener("resize", () => this.resize());
    let down = [0, 0];
    this.labels.domElement.addEventListener("pointerdown", (e) => { down = [e.clientX, e.clientY]; });
    this.labels.domElement.addEventListener("click", (e) => { if (Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 6) this.pick(e); });
    this.timer.connect(document);
    this.renderer.setAnimationLoop((t) => this.tick(t));
  }

  // ---------------------------------------------------------------- scene
  /** Clear every station so another office can move in. */
  reset() {
    for (const st of this.stations.values()) {
      clearTimeout(st.bubbleTimer);
      this.leaveSpot(st);
      // CSS2D labels live in the DOM, so take their elements out too.
      st.bot.traverse((o) => { if (o instanceof CSS2DObject) o.element.remove(); });
      st.bot.removeFromParent(); st.group.removeFromParent();
      st.char.dispose(); st.screen.tex.dispose();
    }
    this.stations.clear();
    for (const p of this.packets) p.mesh.removeFromParent();
    this.packets = [];
    this.attending = null;
    this.select(null);
  }

  /** Each office gets its own time of day, so you always know whose team you are watching. */
  setTheme(i: number) { this.scenery.setDay(Math.max(0, i)); }

  private resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    this.renderer.setPixelRatio(this.ratio);
    this.renderer.setSize(w, h);
    this.composer.setPixelRatio(this.ratio);
    this.composer.setSize(w, h);
    this.labels.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.fov = w / h < 1 ? 58 : 38; // portrait phones need a wider lens to fit the island
    this.camera.updateProjectionMatrix();
  }

  // ---------------------------------------------------------------- agents
  setAgents(states: AgentState[]) {
    let spare = 0;
    for (const st of states) {
      let station = this.stations.get(st.agent.code);
      if (!station) {
        station = this.buildStation(st, LAYOUT[st.agent.code] ?? SPARE[spare++ % SPARE.length]);
        this.stations.set(st.agent.code, station);
        this.furnish(station);
      }
      station.state = st;
      this.applyState(station);
    }
  }

  private buildStation(state: AgentState, [x, z]: [number, number]): Station {
    const { agent } = state, color = new THREE.Color(agent.color), r = radiusOf(agent.code);
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    this.scene.add(group);

    // Round timber deck with a painted edge in the agent's colour
    const deckGeo = new THREE.CylinderGeometry(r, r, DECK, 72);
    const uv = deckGeo.attributes.uv, p = deckGeo.attributes.position;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, p.getX(i) / 2.4, p.getZ(i) / 2.4);
    const deck = new THREE.Mesh(deckGeo, this.scenery.woodMat());
    deck.position.y = DECK / 2 - 0.005; deck.receiveShadow = deck.castShadow = true; deck.userData.code = agent.code; group.add(deck);
    const trim = new THREE.Mesh(new THREE.CylinderGeometry(r + 0.045, r + 0.045, DECK * 0.8, 72, 1, true), new THREE.MeshStandardMaterial({ color, roughness: 0.5 }));
    trim.position.y = DECK * 0.4; trim.receiveShadow = true; group.add(trim);

    // A display that shows what the agent is doing
    const canvas = document.createElement("canvas");
    canvas.width = 512; canvas.height = 288;
    const tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    const black = new THREE.MeshStandardMaterial({ color: 0x15171b, roughness: 0.45, metalness: 0.4 });
    const display = new THREE.Group(); display.position.set(0, DECK + 0.94, -r * 0.45 - 0.22); group.add(display);
    const frame = new THREE.Mesh(new RoundedBoxGeometry(1.9, 1.09, 0.05, 3, 0.02), black); frame.position.y = 0.78; frame.castShadow = true;
    const neck = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.34, 0.05), black); neck.position.set(0, 0.17, -0.04);
    const foot = new THREE.Mesh(new RoundedBoxGeometry(0.6, 0.025, 0.28, 2, 0.01), black); foot.position.y = 0.012;
    const face = new THREE.Mesh(new THREE.PlaneGeometry(1.84, 1.035), new THREE.MeshBasicMaterial({ map: tex, color: 0xd8d8d8 })); face.position.set(0, 0.78, 0.0265);
    display.add(frame, neck, foot, face);

    const spins = this.addProp(agent.code, group, color, r);

    const char = new Character(role(agent.code), agent.kind === "human", color);
    const home = { x, z: z - r * 0.45 + 1.12 };
    const scale = role(agent.code) === "top_g" ? 1.14 : agent.code === "letty" ? 1.02 : 1.07;
    char.root.scale.setScalar(scale);
    char.root.position.set(home.x, DECK, home.z);
    this.scene.add(char.root);

    const ring = new THREE.Mesh(new THREE.RingGeometry(0.4, 0.47, 48), new THREE.MeshBasicMaterial({ color: 0x9ca3af, transparent: true, opacity: 0.85, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.025; char.root.add(ring);

    // Floating name tag + speech bubble (HTML, always readable)
    const tag = document.createElement("div");
    tag.className = "tag"; tag.dataset.code = agent.code;
    tag.addEventListener("click", (e) => { e.stopPropagation(); this.select(agent.code); });
    const tagObj = new CSS2DObject(tag); tagObj.position.set(0, 2.35, 0); char.root.add(tagObj);
    const bubble = document.createElement("div");
    bubble.className = "bubble";
    const bubObj = new CSS2DObject(bubble); bubObj.position.set(0, 2.35, 0); bubObj.center.set(0.5, 1); char.root.add(bubObj);

    return {
      code: agent.code, group, char, bot: char.root, deck, ring, screen: { canvas, tex }, tag, bubble, home, state, color, spins,
      doing: { kind: "desk" }, path: null, goal: null, speed: 0, stuck: 0, summoned: this.now + Math.random() * 5000, waveUntil: 0, thinking: false, trips: [], lastDraw: 0,
    };
  }

  /** Real furniture, once it has loaded. */
  private furnish(st: Station) {
    if (st.group.userData.furnished) return;
    const r = radiusOf(st.code), s = this.scenery, z = -r * 0.45;
    if (!s.place("desk", st.group, 0, z, { y: DECK, scale: 1.2 })) return;
    st.group.userData.furnished = true;
    s.place("laptop", st.group, 0.72, z + 0.18, { y: DECK + 0.945, yaw: -0.25, scale: 1.2 });
    s.place("plant", st.group, -r * 0.72, z - 0.1, { y: DECK, yaw: r, scale: 3.6 });
    if (role(st.code) === "quinn") s.place("table", st.group, r * 0.5, r * 0.36, { y: DECK, yaw: 0.6, scale: 1.05 });
    if (st.code === "letty" || st.code === "marvin") s.place("armchair", st.group, -r * 0.62, r * 0.38, { y: DECK, yaw: 2.2, scale: 1.15 });
  }

  /** What tells the jobs apart. Returns the parts that turn. */
  private addProp(agentCode: string, group: THREE.Group, color: THREE.Color, r: number): THREE.Object3D[] {
    const code = role(agentCode), spins: THREE.Object3D[] = [];
    const mat = (c: THREE.ColorRepresentation, roughness = 0.6, metalness = 0) => new THREE.MeshStandardMaterial({ color: c, roughness, metalness });
    const add = (g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, to: THREE.Object3D = group) => {
      const o = new THREE.Mesh(g, m); o.position.set(x, y, z); o.castShadow = o.receiveShadow = true; to.add(o); return o;
    };
    const steel = mat(0xa7abb2, 0.35, 0.9), paint = mat(color, 0.4);
    if (code === "hunter") {
      // Satellite dish scanning for leads
      const x = r * 0.62, z = r * 0.3;
      add(new THREE.CylinderGeometry(0.05, 0.07, 1.5, 16), steel, x, DECK + 0.75, z); add(new THREE.CylinderGeometry(0.24, 0.28, 0.06, 24), steel, x, DECK + 0.03, z);
      const head = new THREE.Group(); head.position.set(x, DECK + 1.6, z); group.add(head); spins.push(head);
      const dish = add(new THREE.SphereGeometry(0.75, 36, 14, 0, Math.PI * 2, 0, Math.PI / 4.2), new THREE.MeshStandardMaterial({ color: 0xe6e7e9, roughness: 0.45, side: THREE.DoubleSide }), 0, 0, 0, head);
      dish.rotation.x = -2.25; dish.position.set(0, 0.45, 0.42);
      const horn = add(new THREE.CylinderGeometry(0.018, 0.018, 0.6, 8), steel, 0, 0.27, -0.24, head); horn.rotation.x = 0.95;
      add(new THREE.SphereGeometry(0.06, 16, 12), paint, 0, 0.45, -0.5, head);
    } else if (code === "jordan") {
      const x = r * 0.62, z = r * 0.22;
      add(new THREE.CylinderGeometry(0.045, 0.045, 1, 12), mat(0x5a4330, 0.9), x, DECK + 0.5, z);
      const b = new THREE.CapsuleGeometry(0.22, 0.42, 6, 20).rotateX(Math.PI / 2); add(b, paint, x, DECK + 1.14, z); add(new THREE.BoxGeometry(0.44, 0.22, 0.62), paint, x, DECK + 1.03, z);
      add(new THREE.BoxGeometry(0.02, 0.24, 0.06), mat(0xc43d2f, 0.4), x + 0.235, DECK + 1.25, z + 0.1); add(new THREE.BoxGeometry(0.26, 0.012, 0.18), mat(0xf4f1ea, 0.9), x, DECK + 1.1, z + 0.36);
    } else if (code === "dana") {
      // Crates: projects being put together
      const pine = this.scenery.woodMat(), at: [number, number, number, number][] = [[0.42, 0.3, 0.55, 0.1], [0.66, 0.34, 0.5, 0.5], [0.52, 0.31, 0.42, 0.3]];
      at.forEach(([x, z, s, a], i) => { const c = add(new RoundedBoxGeometry(s, s, s, 2, 0.015), pine, r * x, DECK + (i === 2 ? 0.55 + s / 2 : s / 2), r * z); c.rotation.y = a; const band = add(new THREE.BoxGeometry(s + 0.012, 0.05, s + 0.012), paint, 0, 0, 0, c); band.receiveShadow = false; });
    } else if (code === "top_g") {
      // Planning table with a globe
      const z = r * 0.45, wood = mat(0x4b3424, 0.5);
      add(new THREE.CylinderGeometry(0.95, 0.95, 0.06, 48), wood, 0, DECK + 0.92, z); add(new THREE.CylinderGeometry(0.09, 0.09, 0.9, 20), steel, 0, DECK + 0.45, z); add(new THREE.CylinderGeometry(0.42, 0.46, 0.04, 32), steel, 0, DECK + 0.02, z);
      const globe = new THREE.Group(); globe.position.set(0, DECK + 1.3, z); group.add(globe); spins.push(globe);
      add(new THREE.SphereGeometry(0.24, 32, 24), new THREE.MeshPhysicalMaterial({ color: 0x1d4f73, roughness: 0.3, clearcoat: 1 }), 0, 0, 0, globe);
      for (let i = 0; i < 9; i++) { const land = add(new THREE.SphereGeometry(0.07 + (i % 3) * 0.025, 12, 10), mat(0x6f8f4e, 0.8), 0, 0, 0, globe); land.position.setFromSphericalCoords(0.195, 0.6 + ((i * 0.73) % 1.9), i * 2.1); land.castShadow = false; }
      const arc = new THREE.Mesh(new THREE.TorusGeometry(0.275, 0.012, 8, 40, Math.PI), steel); arc.position.set(0, DECK + 1.3, z); arc.rotation.z = -Math.PI / 2 + 0.35; group.add(arc);
      add(new THREE.CylinderGeometry(0.02, 0.13, 0.1, 20), steel, 0, DECK + 0.99, z);
      const page = mat(0xf2efe8, 0.95); for (const [x, dz, a] of [[-0.5, 0.15, 0.4], [0.48, -0.1, -0.5], [0.1, 0.52, 0.1]]) { const s = add(new THREE.BoxGeometry(0.24, 0.006, 0.33), page, x, DECK + 0.955, z + dz); s.rotation.y = a; }
    } else if (code === "letty" || code === "marvin") {
      // In-tray for approvals
      const x = r * 0.62, z = r * 0.18, wood = mat(0x6b4a30, 0.55);
      add(new RoundedBoxGeometry(0.6, 0.72, 0.5, 2, 0.02), wood, x, DECK + 0.36, z); add(new RoundedBoxGeometry(0.42, 0.05, 0.34, 2, 0.01), mat(0x23262c, 0.4, 0.5), x, DECK + 0.745, z);
      for (let i = 0; i < 6; i++) { const s = add(new THREE.BoxGeometry(0.26, 0.012, 0.34), mat(0xf4f1ea, 0.95), x, DECK + 0.778 + i * 0.013, z); s.rotation.y = Math.sin(i * 7) * 0.12; }
    } else if (code === "claude") {
      // Server rack
      const x = r * 0.66, z = r * 0.2, black = mat(0x1b1d21, 0.5, 0.5);
      add(new RoundedBoxGeometry(0.75, 1.9, 0.75, 2, 0.02), black, x, DECK + 0.95, z);
      for (let i = 0; i < 9; i++) {
        add(new THREE.BoxGeometry(0.64, 0.15, 0.02), mat(0x3a3e45, 0.4, 0.8), x, DECK + 0.26 + i * 0.18, z + 0.375);
        const led = add(new THREE.BoxGeometry(0.02, 0.02, 0.01), new THREE.MeshStandardMaterial({ color: 0, emissive: i % 3 ? 0x43e08a : color, emissiveIntensity: 3 }), x + 0.26, DECK + 0.26 + i * 0.18, z + 0.39);
        led.name = "blink"; led.castShadow = false;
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
    const { canvas, tex } = st.screen, g = canvas.getContext("2d")!, { state } = st;
    g.fillStyle = "#0d1120"; g.fillRect(0, 0, 512, 288);
    g.fillStyle = state.agent.color; g.fillRect(0, 0, 512, 6);
    g.font = "600 26px system-ui, sans-serif"; g.fillStyle = "#e8eaf2";
    g.fillText(clip(g, `${state.agent.name} · ${state.agent.title}`, state.onTaskSince ? 340 : 470), 20, 44);
    g.font = "500 22px system-ui, sans-serif";
    g.fillStyle = "#" + STATUS_COLOR[state.status].toString(16).padStart(6, "0");
    g.fillText("● " + clip(g, state.statusText, 440), 20, 84);
    if (state.onTaskSince) {
      g.font = "500 18px system-ui, sans-serif"; g.fillStyle = "#9aa3c0";
      g.fillText(`On task ${duration(state.onTaskSince)}`, 372, 44);
    }
    g.font = "18px ui-monospace, monospace"; g.fillStyle = "#9aa3c0";
    state.recent.slice(0, 5).forEach((a, i) => g.fillText(clip(g, "› " + a.summary, 472), 20, 124 + i * 27));
    if (state.status === "working" && Math.floor(this.now / 500) % 2) { g.fillStyle = state.agent.color; g.fillRect(20, 124 + 5 * 27 - 16, 11, 20); }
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
    if (to && to !== st && st.trips.length < 2) this.startTrip(st, to);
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
    if (on) this.bubble(st, `<i>Thinking</i><span class="dots"><b></b><b></b><b></b></span>`, 0);
    else st.bubble.classList.remove("show");
  }

  say(code: string, text: string) {
    const st = this.stations.get(code);
    if (!st) return;
    st.waveUntil = this.now + 1800;
    this.bubble(st, `<i>Answer</i><span>${esc(text)}</span>`, 9000);
  }

  /** The agent picks up a parcel and walks it over to the next station. */
  private startTrip(st: Station, to: Station) {
    const card = new THREE.MeshStandardMaterial({ color: 0xb58a5a, roughness: 0.9 }), tape = new THREE.MeshStandardMaterial({ color: st.color, roughness: 0.5 });
    const parcel = new THREE.Group();
    const b = new THREE.Mesh(new RoundedBoxGeometry(0.4, 0.28, 0.32, 2, 0.012), card), t = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.286, 0.326), tape);
    b.castShadow = true; parcel.add(b, t); parcel.position.set(0, 1.27, -0.46); parcel.visible = false;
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
      const free = this.scenery.spots.filter((s) => !s.by && Math.hypot(s.x - st.bot.position.x, s.z - st.bot.position.z) > 2);
      if (free.length) return this.plan(st, { kind: "spot", spot: free[Math.floor(Math.random() * free.length)], until: 0 });
    }
    if (roll < 0.62) {
      const others = [...this.stations.values()].filter((o) => o !== st && o.speed < 0.1 && this.isFree(o) && o.doing.kind !== "visit" && ![...this.stations.values()].some((v) => v.doing.kind === "visit" && v.doing.to === o));
      if (others.length) return this.plan(st, { kind: "visit", to: others[Math.floor(Math.random() * others.length)], until: 0 });
    }
    if (roll > 0.93) return this.plan(st, { kind: "desk" });
    for (let i = 0; i < 20; i++) {
      const a = Math.random() * Math.PI * 2, r = 4.5 + Math.sqrt(Math.random()) * 15.5, at = { x: Math.cos(a) * r, z: Math.sin(a) * r };
      if (nav.free(at.x, at.z)) return this.plan(st, { kind: "stroll", at, until: 0 });
    }
  }

  private isFree(st: Station) {
    return (st.state.status === "idle" || st.state.status === "recent") && !st.trips.length && !st.thinking && this.attending !== st.code && this.now > st.summoned;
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
    for (const o of this.stations.values()) {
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
    if (st.stuck > 40) { // something odd: start over from the nearest open spot, or give up on a whim
      st.path = null; st.stuck = 0;
      if (st.doing.kind !== "desk") this.plan(st, { kind: "desk" });
      else { const o = nav.nearest(p); if (o) { p.x = o.x; p.z = o.z; } }
    }
    return false;
  }

  private face(st: Station, yaw: number, dt: number) { st.bot.rotation.y += angleDelta(st.bot.rotation.y, yaw) * (1 - Math.exp(-dt * 5)); }
  private faceTo(st: Station, x: number, z: number, dt: number) { this.face(st, Math.atan2(-(x - st.bot.position.x), -(z - st.bot.position.z)), dt); }

  private act(st: Station, dt: number, now: number) {
    const p = st.bot.position; let pose: Pose = "stand", floor = this.scenery.floor(p.x, p.z);
    const cam = this.camera.position;
    st.char.gaze = 0;

    if (st.thinking || this.attending === st.code) {
      st.speed = 0; st.path = null;
      this.faceTo(st, cam.x, cam.z, dt); pose = st.thinking ? "think" : "listen";
    } else if (st.trips.length) {
      const trip = st.trips[0], to = trip.to;
      this.leaveSpot(st); st.doing = { kind: "desk" };
      trip.parcel.visible = trip.phase === "go";
      if (trip.phase === "go") {
        to.summoned = now + 12_000; pose = "carry";
        const seen = to.doing.kind === "desk" && to.speed < 0.1, side = to.group.position;
        const goal = seen ? { x: to.home.x + 0.95, z: to.home.z + 0.55 } : { x: side.x + 0.95, z: side.z + radiusOf(to.code) * 0.55 };
        if (this.walk(st, goal, CARRY, dt, 0.2) && Math.hypot(to.bot.position.x - p.x, to.bot.position.z - p.z) < 3) {
          this.scene.attach(trip.parcel);
          this.packets.push({ mesh: trip.parcel, from: trip.parcel.position.clone(), to, t0: now, dur: 700 });
          trip.phase = "hand"; trip.until = now + 1600;
        }
      } else { this.faceTo(st, to.bot.position.x, to.bot.position.z, dt); pose = "talk"; if (now > trip.until) st.trips.shift(); }
    } else if (!this.isFree(st)) {
      // Working, stuck, waiting for a decision, or expecting a delivery: at the desk.
      if (st.doing.kind !== "desk") this.plan(st, { kind: "desk" });
      if (this.walk(st, st.home, WALK * 1.25, dt)) {
        const visitor = [...this.stations.values()].find((o) => o.trips[0]?.to === st && Math.hypot(o.bot.position.x - p.x, o.bot.position.z - p.z) < 2.6);
        if (visitor) { this.faceTo(st, visitor.bot.position.x, visitor.bot.position.z, dt); pose = "listen"; }
        else { this.face(st, 0, dt); pose = st.state.status === "working" ? "type" : st.state.status === "blocked" ? "think" : "stand"; }
      }
    } else {
      const d = st.doing;
      const stay = (ms: number) => { if (d.kind !== "desk" && !d.until) d.until = now + ms * (0.7 + Math.random() * 0.8); return d.kind !== "desk" && now > d.until; };
      const guest = [...this.stations.values()].find((o) => o.doing.kind === "visit" && o.doing.to === st && o.doing.until);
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

  // ---------------------------------------------------------------- camera
  select(code: string | null) {
    this.selected = code;
    this.controls.autoRotate = false;
    this.lastInteraction = this.now;
    document.querySelectorAll(".tag.sel").forEach((t) => t.classList.remove("sel"));
    const st = code ? this.stations.get(code) : undefined;
    if (code && !st) return;
    if (!st) this.camGoal = { pos: HOME_VIEW.pos.clone(), target: HOME_VIEW.target.clone() };
    else {
      st.tag.classList.add("sel"); st.waveUntil = this.now + 1500;
      const p = st.bot.position; this.followed.copy(p);
      // Frame the agent left of centre so the detail panel doesn't cover it (above the sheet on phones).
      const wide = this.host.clientWidth > 760, side = wide ? 0.4 : 0, low = wide ? 1.1 : -0.7;
      this.camGoal = { pos: new THREE.Vector3(p.x + side + 1.4, 3.6, p.z + (wide ? 7.6 : 8.6)), target: new THREE.Vector3(p.x + side, low, p.z) };
    }
    this.onSelect(code);
  }

  private pick(e: MouseEvent) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const m = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.ray.setFromCamera(m, this.camera);
    let best: { code: string; d: number } | null = null;
    for (const st of this.stations.values()) {
      const a = this.ray.intersectObject(st.bot, true)[0]?.distance ?? Infinity, b = (this.ray.intersectObject(st.group, true)[0]?.distance ?? Infinity) + 0.5;
      const d = Math.min(a, b);
      if (d < (best?.d ?? Infinity)) best = { code: st.code, d };
    }
    if (best) this.select(best.code);
  }

  /** Where everyone is (for tests and debugging). */
  whereabouts() {
    return [...this.stations.values()].map((s) => ({ code: s.code, x: s.bot.position.x, z: s.bot.position.z, home: s.home, doing: s.doing.kind, pose: s.char.pose, speed: s.speed, free: this.scenery.nav.free(s.bot.position.x, s.bot.position.z) }));
  }

  // ---------------------------------------------------------------- loop
  /** Everyone's next moment. Separate from drawing, so tests can run an hour of island life in a second. */
  step(dt: number, now: number) {
    this.now = now;
    for (const st of this.stations.values()) this.act(st, dt, now);
  }

  private tick(ms: number) {
    this.timer.update(ms);
    const real = this.timer.getDelta(), dt = Math.min(real, 0.1), t = this.timer.getElapsed(), now = performance.now();
    this.scenery.tick(t);
    this.step(dt, now);

    for (const st of this.stations.values()) {
      const working = st.state.status === "working";
      if (working && now - st.lastDraw > 500) { st.lastDraw = now; this.drawScreen(st); }
      st.ring.scale.setScalar(1 + (working || st.thinking ? Math.sin(t * 5) * 0.08 : 0));
      for (const o of st.spins) o.rotation.y = Math.sin(t * (working ? 0.7 : 0.25)) * 1.6;
    }

    this.packets = this.packets.filter((p) => {
      const k = Math.min(1, (now - p.t0) / p.dur), e = k * k * (3 - 2 * k);
      const to = p.to.bot.localToWorld(new THREE.Vector3(0, 1.2, -0.4));
      p.mesh.position.lerpVectors(p.from, to, e); p.mesh.position.y += Math.sin(e * Math.PI) * 0.15;
      if (now - p.t0 < p.dur + 700) return true;
      p.mesh.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } });
      p.mesh.removeFromParent();
      return false;
    });

    // Drift into a slow cinematic orbit when nobody is looking at anything in particular.
    if (!this.selected && !this.camGoal && !this.controls.autoRotate && now - this.lastInteraction > 25000) this.controls.autoRotate = true;

    // It swings from side to side rather than all the way round, where the trees would block the view.
    const swing = this.controls.getAzimuthalAngle();
    if (Math.abs(swing) > 0.45) this.controls.autoRotateSpeed = Math.abs(this.controls.autoRotateSpeed) * Math.sign(swing);

    // Walk along with the selected agent.
    const sel = this.selected ? this.stations.get(this.selected) : undefined;
    if (sel) {
      const d = sel.bot.position.clone().sub(this.followed).setY(0); this.followed.add(d);
      this.camera.position.add(d); this.controls.target.add(d); this.camGoal?.pos.add(d); this.camGoal?.target.add(d);
    }
    if (this.camGoal) {
      const k = 1 - Math.exp(-dt * 2.6);
      this.camera.position.lerp(this.camGoal.pos, k);
      this.controls.target.lerp(this.camGoal.target, k);
      if (this.camera.position.distanceTo(this.camGoal.pos) < 0.05) this.camGoal = null;
    }
    this.controls.update(dt);
    if (this.camera.position.y < 0.5) this.camera.position.y = 0.5;
    if (this.quality === "low" && now - this.shadowsAt > 400) { this.shadowsAt = now; this.renderer.shadowMap.needsUpdate = true; }
    this.composer.render(dt);
    this.labels.render(this.scene, this.camera);
    this.pace(real);
  }

  /** If this device can't keep up, trade detail for smoothness, one step at a time. */
  private pace(dt: number) {
    const f = this.frames;
    if (document.hidden || dt > 0.5 || f.step >= 3 || this.quality === "low") return;
    f.n++; f.ms += dt * 1000;
    if (f.n < 90) return;
    if (f.ms / f.n > 36) {
      f.step++;
      if (this.ao?.enabled) this.ao.enabled = false;
      else if (this.ratio > 1) { this.ratio = 1; this.resize(); }
      else { this.ratio = 0.75; this.resize(); }
    }
    f.n = f.ms = 0;
  }
}

/** Round floor space taken by each job's props: [dx, dz, radius] from the station centre. */
const PROP_SPACE: Record<string, [number, number, number][]> = {
  top_g: [[0, 3.4 * 0.45, 0.95], [-2.4, -1.6, 0.25]], hunter: [[1.67, 0.81, 0.25], [-1.9, -1.3, 0.25]], jordan: [[1.67, 0.6, 0.25], [-1.9, -1.3, 0.25]],
  quinn: [[1.35, 0.97, 0.75], [-1.9, -1.3, 0.25]], dana: [[1.4, 0.85, 0.6], [-1.9, -1.3, 0.25]],
  letty: [[1.67, 0.49, 0.35], [-1.67, 1.03, 0.5]], marvin: [[1.67, 0.49, 0.35], [-1.67, 1.03, 0.5]], claude: [[1.78, 0.54, 0.5], [-1.9, -1.3, 0.25]],
};

/** `?quality=high|medium|low` overrides. Phones get medium; computers without a graphics card get low. */
function pickQuality(r: THREE.WebGLRenderer): Quality {
  const asked = new URLSearchParams(location.search).get("quality");
  if (asked === "high" || asked === "medium" || asked === "low") return asked;
  const gl = r.getContext(), info = gl.getExtension("WEBGL_debug_renderer_info");
  if (info && /swiftshader|llvmpipe|software|basic render/i.test(String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)))) return "low";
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
