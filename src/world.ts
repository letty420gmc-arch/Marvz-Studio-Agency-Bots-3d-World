import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { CSS2DRenderer, CSS2DObject } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { AgentState, Activity, Status } from "./data";
import { STATUS_LABEL, duration, verb } from "./data";

const STATUS_COLOR: Record<Status, number> = {
  working: 0x34d399, recent: 0x60a5fa, idle: 0x6b7280, blocked: 0xf87171, waiting: 0xf5b84b,
};

// Where each station sits. The pipeline runs clockwise around Top G:
// Hunter → Jordan → Quinn → Dana, with Letty's balcony at the front and Claude's lab off to the side.
const LAYOUT: Record<string, [number, number]> = {
  top_g: [0, 0],
  hunter: [-10.5, 3], jordan: [-6, -8.5], quinn: [6, -8.5], dana: [10.5, 3],
  letty: [-3.6, 10.5], marvin: [3.6, 10.5],
  claude: [29, -9],
  // The gigs office reuses the ring: Gig Lead at the hub, then Scout → Qualifier → Bidder clockwise.
  gig_lead: [0, 0], gig_scout: [-10.5, 3], gig_qualifier: [-6, -8.5], gig_bidder: [6, -8.5],
};
/** Gig agents borrow the agency station that matches their job (hub, radar, meeting table, mailbox). */
const ROLE: Record<string, string> = { gig_lead: "top_g", gig_scout: "hunter", gig_qualifier: "quinn", gig_bidder: "jordan" };
const role = (code: string) => ROLE[code] ?? code;
const SPARE: [number, number][] = [[-15, -12], [-16, 11], [16, 11], [0, -16]];

interface Station {
  code: string;
  group: THREE.Group;
  bot: THREE.Group;
  body: THREE.Object3D[];
  ring: THREE.Mesh;
  beam: THREE.Mesh;
  screen: { canvas: HTMLCanvasElement; tex: THREE.CanvasTexture };
  tag: HTMLDivElement;
  bubble: HTMLDivElement;
  bubbleTimer?: number;
  home: THREE.Vector3;
  desk: THREE.Vector3;
  state: AgentState;
  wander: { target: THREE.Vector3; until: number };
  jumpUntil: number;
  color: THREE.Color;
  radius: number;
  /** A delivery walk to another station: go, hand over, come back. */
  trip: { to: Station; phase: "go" | "hand" | "back"; until: number; crate: THREE.Mesh } | null;
  lastDraw: number;
}

export class World {
  private renderer: THREE.WebGLRenderer;
  private labels: CSS2DRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private stations = new Map<string, Station>();
  private packets: { mesh: THREE.Object3D; from: THREE.Vector3; to: THREE.Vector3; t0: number; dur: number; arc: number; onDone?: () => void }[] = [];
  private composer: EffectComposer;
  private motes!: THREE.Points;
  private lastInteraction = 0;
  private selected: string | null = null;
  private clock = new THREE.Clock();
  private ray = new THREE.Raycaster();
  private camGoal: { pos: THREE.Vector3; target: THREE.Vector3 } | null = null;
  onSelect: (code: string | null) => void = () => {};
  /** Resolves once the Blender-made models (island, robot, trees, rocks) are loaded. */
  readonly ready: Promise<void>;
  private models: Record<string, THREE.Group> = {};
  private trees: THREE.Object3D[] = [];
  private rocks: { obj: THREE.Object3D; base: number; phase: number }[] = [];
  private clouds: THREE.Sprite[] = [];

  constructor(private host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    host.appendChild(this.renderer.domElement);
    // Soft studio reflections on every glossy surface
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.25;

    this.labels = new CSS2DRenderer();
    this.labels.domElement.className = "labels";
    host.appendChild(this.labels.domElement);

    this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 400);
    this.camera.position.set(5, 27, 40);
    this.controls = new OrbitControls(this.camera, this.labels.domElement);
    this.controls.target.set(5, 0, -1);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI * 0.46;
    this.controls.minDistance = 8;
    this.controls.maxDistance = 70;
    this.controls.addEventListener("start", () => { this.camGoal = null; this.controls.autoRotate = false; });
    this.controls.addEventListener("end", () => { this.lastInteraction = performance.now(); });
    this.controls.autoRotateSpeed = 0.35;
    this.controls.autoRotate = true;

    // Bloom makes screens, visors, rims and packets glow.
    // Multisampled target keeps edges smooth through the post-processing chain.
    this.composer = new EffectComposer(this.renderer,
      new THREE.WebGLRenderTarget(1, 1, { samples: 4, type: THREE.HalfFloatType }));
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(1, 1), 0.6, 0.45, 0.92));
    this.composer.addPass(new OutputPass());

    this.buildEnvironment();
    this.ready = this.loadModels().catch((e) => { console.warn("Models failed to load; using simple shapes", e); });
    this.resize();
    addEventListener("resize", () => this.resize());
    this.labels.domElement.addEventListener("click", (e) => this.pick(e));
    this.renderer.setAnimationLoop(() => this.tick());
  }

  // ---------------------------------------------------------------- scene
  /** Clear every station so another office can move in. */
  reset() {
    for (const st of this.stations.values()) {
      clearTimeout(st.bubbleTimer);
      st.trip?.crate.removeFromParent();
      st.bot.removeFromParent();
      // CSS2D labels live in the DOM, so take their elements out too.
      for (const g of [st.group, st.bot]) g.traverse((o) => { if (o instanceof CSS2DObject) o.element.remove(); });
      st.group.removeFromParent();
    }
    this.stations.clear();
    for (const p of this.packets) p.mesh.removeFromParent();
    this.packets = [];
    this.select(null);
  }

  /** Each office gets its own sky so you always know whose team you are watching. */
  setTheme(i: number) {
    const themes = [
      [0x05060d, 0x1a1533, 0x2b1d3f], // violet night
      [0x03080c, 0x0f2630, 0x123a3a], // teal dusk
      [0x0b0604, 0x2a160f, 0x40210f], // ember
      [0x04060f, 0x101c3a, 0x1b2c55], // deep blue
    ][i % 4];
    const u = this.sky.material.uniforms;
    u.top.value.setHex(themes[0]); u.mid.value.setHex(themes[1]); u.low.value.setHex(themes[2]);
    (this.scene.fog as THREE.Fog).color.setHex(themes[1]).multiplyScalar(0.6);
  }

  private sky!: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;

  private buildEnvironment() {
    const s = this.scene;
    s.background = new THREE.Color(0x0b0d14);
    s.fog = new THREE.Fog(0x0e0f1c, 60, 150);
    // Gradient night sky: deep indigo overhead, a violet glow at the horizon.
    const sky = this.sky = new THREE.Mesh(new THREE.SphereGeometry(260, 32, 16), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { top: { value: new THREE.Color(0x05060d) }, mid: { value: new THREE.Color(0x1a1533) }, low: { value: new THREE.Color(0x2b1d3f) } },
      vertexShader: "varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
      fragmentShader: "uniform vec3 top; uniform vec3 mid; uniform vec3 low; varying vec3 vP;"
        + "void main(){ float h = vP.y; vec3 c = h > 0.0 ? mix(mid, top, pow(h, 0.6)) : mix(mid, low, pow(-h, 0.5));"
        + "gl_FragColor = vec4(c, 1.0); }",
    }));
    s.add(sky);

    s.add(new THREE.HemisphereLight(0x9aa7ff, 0x1a1208, 0.9));
    const sun = new THREE.DirectionalLight(0xfff1dc, 1.6);
    sun.position.set(14, 26, 12);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -38, right: 38, top: 38, bottom: -38, far: 120 });
    s.add(sun);

    // A plain floor until the Blender island streams in
    const top = new THREE.Mesh(new THREE.CircleGeometry(24, 64), new THREE.MeshStandardMaterial({ color: 0x1b2030, roughness: 0.9 }));
    top.rotation.x = -Math.PI / 2; top.position.y = -0.09; top.receiveShadow = true; top.name = "placeholder"; s.add(top);
    const grid = new THREE.PolarGridHelper(23.5, 12, 8, 64, 0x2a3046, 0x222738);
    grid.position.y = -0.07; s.add(grid);

    // The pipeline road connecting the stations
    const road = new THREE.Mesh(new THREE.TorusGeometry(11, 0.09, 8, 120),
      new THREE.MeshBasicMaterial({ color: 0x3b4466 }));
    road.rotation.x = Math.PI / 2; road.position.y = -0.04; s.add(road);

    // Claude's lab: its own little island, joined to the squad by a bridge
    const [lx, lz] = LAYOUT.claude;
    const dir = new THREE.Vector3(lx, 0, lz).normalize();
    const a = dir.clone().multiplyScalar(23), b = new THREE.Vector3(lx, 0, lz).addScaledVector(dir, -4.8);
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.18, a.distanceTo(b) + 0.6),
      new THREE.MeshStandardMaterial({ color: 0x3a302b, roughness: 0.8 }));
    bridge.position.copy(a.clone().add(b).multiplyScalar(0.5)).setY(-0.12);
    bridge.lookAt(b.x, -0.12, b.z); bridge.receiveShadow = true; s.add(bridge);

    // Stars
    const g = new THREE.BufferGeometry();
    const pts: number[] = [];
    for (let i = 0; i < 1400; i++) {
      const v = new THREE.Vector3().randomDirection().multiplyScalar(140 + Math.random() * 60);
      if (v.y < -10) v.y = -v.y;
      pts.push(v.x, v.y, v.z);
    }
    g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    s.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0x8c93b8, size: 0.6, fog: false })));

    // Drifting light motes above the island
    const mg = new THREE.BufferGeometry();
    const mp: number[] = [];
    for (let i = 0; i < 260; i++) {
      const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * 30;
      mp.push(Math.cos(a) * r + 4, Math.random() * 12, Math.sin(a) * r - 2);
    }
    mg.setAttribute("position", new THREE.Float32BufferAttribute(mp, 3));
    this.motes = new THREE.Points(mg, new THREE.PointsMaterial({
      color: 0xc4b5fd, size: 0.12, transparent: true, opacity: 0.7, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    s.add(this.motes);
  }

  private async loadModels() {
    const loader = new GLTFLoader();
    const names = ["island", "bot", "tree", "rocks"];
    const loaded = await Promise.all(names.map((n) => loader.loadAsync(`/models/${n}.glb`)));
    names.forEach((n, i) => { this.models[n] = loaded[i].scene; });
    const s = this.scene;

    const island = this.models.island;
    island.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.receiveShadow = true; m.castShadow = false;
        // Vertex colours carry the rock gradient; this tint sets the night-time brightness.
        (m.material as THREE.MeshStandardMaterial).color.setRGB(0.3, 0.3, 0.36);
      }
    });
    s.add(island);
    s.getObjectByName("placeholder")?.removeFromParent();

    // Trees around the rim, clear of the stations and the bridge to Claude's lab
    const tree = this.models.tree;
    tree.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.castShadow = true;
      const mat = m.material as THREE.MeshStandardMaterial;
      if (mat.name === "Leaf") mat.color.set(0x24504f);
      if (mat.name === "Bark") mat.color.set(0x2a1c16);
    });
    const stations = [...Object.values(LAYOUT), ...SPARE].map(([x, z]) => new THREE.Vector2(x, z));
    const bridgeDir = Math.atan2(LAYOUT.claude[1], LAYOUT.claude[0]);
    let placed = 0;
    for (let i = 0; i < 400 && placed < 34; i++) {
      const a = Math.random() * Math.PI * 2, r = 15.5 + Math.random() * 7.2;
      const p = new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r);
      if (stations.some((st) => st.distanceTo(p) < 4.6)) continue;
      if (Math.abs(angleDelta(a, bridgeDir)) < 0.16) continue;
      if (p.y > 6 && Math.abs(p.x) < 12) continue; // keep the front open towards the camera
      const t = tree.clone();
      t.position.set(p.x, 0, p.y);
      t.rotation.y = Math.random() * Math.PI * 2;
      t.scale.setScalar(0.8 + Math.random() * 0.8);
      t.userData.phase = Math.random() * 6;
      s.add(t); this.trees.push(t); placed++;
    }
    // A few on Claude's island too
    for (const [dx, dz] of [[-3, -2.6], [3.2, -2], [2.6, 3]]) {
      const t = tree.clone();
      t.position.set(LAYOUT.claude[0] + dx, 0, LAYOUT.claude[1] + dz);
      t.scale.setScalar(0.7); t.userData.phase = dx;
      s.add(t); this.trees.push(t);
    }

    // Rocks drifting around the island
    const rockSet = this.models.rocks.children;
    this.models.rocks.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) (m.material as THREE.MeshStandardMaterial).color.setRGB(0.32, 0.31, 0.38);
    });
    for (let i = 0; i < 9; i++) {
      const r = rockSet[i % rockSet.length].clone();
      const a = (i / 9) * Math.PI * 2 + Math.random() * 0.4, d = 31 + Math.random() * 12;
      r.position.set(Math.cos(a) * d + 4, -4 + Math.random() * 9, Math.sin(a) * d - 3);
      r.scale.setScalar(0.6 + Math.random() * 1.4);
      r.rotation.set(0, Math.random() * 6, 0);
      s.add(r);
      this.rocks.push({ obj: r, base: r.position.y, phase: Math.random() * 6 });
    }

    // Soft clouds drifting below the island
    const tex = cloudTexture();
    for (let i = 0; i < 16; i++) {
      const c = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: 0.22 + Math.random() * 0.2, depthWrite: false, color: 0x8b7fc7 }));
      const a = Math.random() * Math.PI * 2, d = 10 + Math.random() * 55;
      c.position.set(Math.cos(a) * d + 4, -18 - Math.random() * 14, Math.sin(a) * d);
      c.scale.set(30 + Math.random() * 30, 12 + Math.random() * 8, 1);
      s.add(c); this.clouds.push(c);
    }

    // Swap the stand-in robots for the Blender model
    for (const st of this.stations.values()) this.rebuildBot(st);
  }

  private resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
    this.composer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.labels.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.fov = w / h < 1 ? 62 : 42; // portrait phones need a wider lens to fit the island
    this.camera.updateProjectionMatrix();
  }

  // ---------------------------------------------------------------- agents
  setAgents(states: AgentState[]) {
    let spare = 0;
    for (const st of states) {
      let station = this.stations.get(st.agent.code);
      if (!station) {
        const at = LAYOUT[st.agent.code] ?? SPARE[spare++ % SPARE.length];
        station = this.buildStation(st, at);
        this.stations.set(st.agent.code, station);
      }
      station.state = st;
      this.applyState(station);
    }
  }

  private buildStation(state: AgentState, [x, z]: [number, number]): Station {
    const { agent } = state;
    const color = new THREE.Color(agent.color);
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    group.userData.code = agent.code;
    this.scene.add(group);
    const isHub = role(agent.code) === "top_g";
    const r = isHub ? 3.6 : 2.7;

    // Hex platform with a glowing rim in the agent's colour
    const plat = new THREE.Mesh(new THREE.CylinderGeometry(r, r + 0.15, 0.35, 6),
      new THREE.MeshStandardMaterial({ color: 0x23293a, roughness: 0.7 }));
    plat.position.y = 0.1; plat.receiveShadow = true; plat.castShadow = true; group.add(plat);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(r + 0.05, 0.06, 6, 6),
      new THREE.MeshBasicMaterial({ color }));
    rim.rotation.x = Math.PI / 2; rim.rotation.z = Math.PI / 6; rim.position.y = 0.29; group.add(rim);

    // Desk + monitor whose screen shows what the agent is doing
    const desk = new THREE.Group();
    desk.position.set(0, 0.28, -r * 0.45);
    group.add(desk);
    const deskMat = new THREE.MeshStandardMaterial({ color: 0x31394f, roughness: 0.6 });
    const top = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.12, 0.9), deskMat);
    top.position.y = 0.85; top.castShadow = true; desk.add(top);
    for (const dx of [-1.05, 1.05]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.85, 0.8), deskMat);
      leg.position.set(dx, 0.42, 0); desk.add(leg);
    }
    const canvas = document.createElement("canvas");
    canvas.width = 512; canvas.height = 288;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const frame = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.25, 0.08), new THREE.MeshStandardMaterial({ color: 0x0f1220 }));
    frame.position.set(0, 1.62, -0.25); frame.castShadow = true; desk.add(frame);
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(1.98, 1.12), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
    screen.position.set(0, 1.62, -0.205); desk.add(screen);
    const glow = new THREE.PointLight(color, 4, 5, 2);
    glow.position.set(0, 1.6, 0.4); desk.add(glow);

    this.addProp(agent.code, group, color, r);

    // The character
    const bot = this.buildBot(agent.code, color);
    const deskSpot = new THREE.Vector3(0, 0.28, -r * 0.45 + 0.95);
    bot.position.copy(deskSpot);
    group.add(bot);
    const body: THREE.Object3D[] = [];
    bot.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; body.push(o); o.userData.code = agent.code; } });
    plat.userData.code = agent.code; body.push(plat);

    const ring = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.72, 40),
      new THREE.MeshBasicMaterial({ color: 0x6b7280, transparent: true, opacity: 0.9, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.02; bot.add(ring);

    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.32, 14, 20, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xf87171, transparent: true, opacity: 0.08, depthWrite: false,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, toneMapped: false }));
    beam.position.y = 7.5; beam.visible = false; group.add(beam);

    // Floating name tag + speech bubble (HTML, always readable)
    const tag = document.createElement("div");
    tag.className = "tag";
    tag.dataset.code = agent.code;
    tag.addEventListener("click", (e) => { e.stopPropagation(); this.select(agent.code); });
    const tagObj = new CSS2DObject(tag);
    tagObj.position.set(0, isHub ? 3.6 : 3.1, 0);
    bot.add(tagObj);
    const bubble = document.createElement("div");
    bubble.className = "bubble";
    const bubObj = new CSS2DObject(bubble);
    bubObj.position.set(0, isHub ? 4.6 : 4.1, 0);
    bot.add(bubObj);

    return {
      code: agent.code, group, bot, body, ring, beam, screen: { canvas, tex }, tag, bubble,
      home: deskSpot.clone(), desk: deskSpot, state, color, radius: r,
      wander: { target: deskSpot.clone(), until: 0 }, jumpUntil: 0, trip: null, lastDraw: 0,
    };
  }

  /** A small original robot: capsule body, visor in the agent's colour, antenna light. */
  private buildBot(code: string, color: THREE.Color) {
    const human = code === "letty" || code === "marvin";
    if (!human && this.models.bot) return this.modelBot(code, color);
    const bot = new THREE.Group();
    const shell = new THREE.MeshStandardMaterial({ color: 0xe8eaf2, roughness: 0.35, metalness: 0.1 });
    const accent = new THREE.MeshStandardMaterial({ color, roughness: 0.4, emissive: color, emissiveIntensity: 0.25 });
    const visorMat = new THREE.MeshStandardMaterial({ color: 0x0b0d14, emissive: color, emissiveIntensity: 1.4, roughness: 0.2 });

    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.42, 0.55, 6, 16), human ? accent : shell);
    torso.position.y = 0.95; bot.add(torso);
    const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.14, 20), accent);
    belt.position.y = 0.78; bot.add(belt);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.42, 24, 18), human ? new THREE.MeshStandardMaterial({ color: 0xf1c7a3, roughness: 0.6 }) : shell);
    head.position.y = 1.85; head.name = "head"; bot.add(head);
    if (human) {
      const hair = new THREE.Mesh(new THREE.SphereGeometry(0.45, 24, 18, 0, Math.PI * 2, 0, Math.PI * 0.55),
        new THREE.MeshStandardMaterial({ color: code === "letty" ? 0x3a2418 : 0x1d1d22, roughness: 0.8 }));
      hair.position.y = 1.9; hair.rotation.x = 0.25; bot.add(hair);
      for (const dx of [-0.14, 0.14]) {
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 8), new THREE.MeshBasicMaterial({ color: 0x111111 }));
        eye.position.set(dx, 1.88, -0.38); bot.add(eye);
      }
    } else {
      const visor = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 0.42, 4, 12), visorMat);
      visor.rotation.z = Math.PI / 2; visor.position.set(0, 1.88, -0.33); bot.add(visor);
      const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.35), shell);
      stalk.position.y = 2.4; bot.add(stalk);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.09, 12, 10), visorMat);
      bulb.position.y = 2.6; bulb.name = "bulb"; bot.add(bulb);
    }
    for (const side of [-1, 1]) {
      const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.1, 0.45, 4, 8), human ? accent : shell);
      arm.position.set(side * 0.55, 1.05, -0.05); arm.rotation.z = side * 0.25;
      arm.name = side < 0 ? "armL" : "armR"; bot.add(arm);
      const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.12, 0.3, 4, 8), accent);
      leg.position.set(side * 0.2, 0.3, 0); bot.add(leg);
    }
    this.accessorize(bot, code, accent, visorMat);
    return bot; // front is local −z: facing the desk
  }

  /** The Blender robot, recoloured for this agent. */
  private modelBot(code: string, color: THREE.Color) {
    const bot = new THREE.Group();
    const model = this.models.bot.clone(true);
    model.rotation.y = Math.PI; // exported facing +z; the stations expect −z
    bot.add(model);
    const accent = new THREE.MeshStandardMaterial({ color, roughness: 0.35, emissive: color, emissiveIntensity: 0.2 });
    const visorMat = new THREE.MeshStandardMaterial({ color: 0x05060a, emissive: color, emissiveIntensity: 2.2, roughness: 0.08 });
    model.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const name = (m.material as THREE.Material).name;
      if (name === "Accent") m.material = accent;
      else if (name === "Visor") m.material = visorMat;
      else if (name === "Shell") {
        const mat = (m.material as THREE.MeshStandardMaterial);
        mat.color.set(0xb9bdcc); mat.envMapIntensity = 0.9;
      }
    });
    const rename: Record<string, string> = { ArmL: "armL", ArmR: "armR", Bulb: "bulb", Head: "head" };
    for (const [from, to] of Object.entries(rename)) { const o = model.getObjectByName(from); if (o) o.name = to; }
    this.accessorize(bot, code, accent, visorMat);
    return bot;
  }

  private rebuildBot(st: Station) {
    if (st.trip || st.code === "letty" || st.code === "marvin") return;
    const previous = st.bot;
    const fresh = this.buildBot(st.code, st.color);
    // Keep the labels and status ring; move them onto the new body.
    for (const child of [...st.bot.children]) {
      if (child instanceof CSS2DObject || child === st.ring) fresh.add(child);
    }
    fresh.position.copy(st.bot.position);
    fresh.rotation.copy(st.bot.rotation);
    st.group.remove(st.bot);
    st.group.add(fresh);
    st.bot = fresh;
    st.body = st.body.filter((o) => !isInside(o, previous));
    fresh.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.userData.code = st.code; st.body.push(o); } });
  }

  private accessorize(bot: THREE.Group, agentCode: string, accent: THREE.Material, visorMat: THREE.Material) {
    const code = role(agentCode);
    // Role accessories
    if (code === "top_g") {
      const shades = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.14, 0.05), new THREE.MeshStandardMaterial({ color: 0x050505, metalness: 0.8, roughness: 0.1 }));
      shades.position.set(0, 1.9, -0.42); bot.add(shades);
      const chain = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.045, 8, 28), new THREE.MeshStandardMaterial({ color: 0xf5c84b, metalness: 1, roughness: 0.25 }));
      const chainR = this.models.bot ? 0.47 : 0.36;
      chain.scale.setScalar(chainR / 0.36);
      chain.rotation.x = Math.PI / 2 - 0.35; chain.position.set(0, this.models.bot ? 1.42 : 1.35, -0.06); bot.add(chain);
      bot.scale.setScalar(1.18);
    } else if (code === "dana") {
      const hat = new THREE.Mesh(new THREE.SphereGeometry(0.46, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xfbbf24, roughness: 0.4 }));
      const hy = this.models.bot ? 2.02 : 1.95;
      hat.position.y = hy; bot.add(hat);
      const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.58, 0.04, 24), hat.material);
      brim.position.y = hy + 0.01; bot.add(brim);
    } else if (code === "jordan") {
      const bag = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.35, 0.18), new THREE.MeshStandardMaterial({ color: 0x8b5a2b, roughness: 0.8 }));
      bag.position.set(0.5, 0.75, 0.15); bot.add(bag);
    } else if (code === "quinn") {
      const tie = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.45, 4), accent);
      tie.rotation.x = Math.PI; tie.position.set(0, 1.15, this.models.bot ? -0.34 : -0.42); bot.add(tie);
    } else if (code === "hunter") {
      const scope = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 0.35, 12), accent);
      scope.rotation.x = Math.PI / 2; scope.position.set(0.28, 1.95, -0.42); bot.add(scope);
    } else if (code === "claude") {
      const spark = new THREE.Group();
      for (let i = 0; i < 6; i++) {
        const ray = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.32, 0.05), visorMat);
        ray.rotation.z = (i / 6) * Math.PI; spark.add(ray);
      }
      spark.position.y = this.models.bot ? 2.85 : 2.65; spark.name = "spark"; bot.add(spark);
    }
  }

  private addProp(agentCode: string, group: THREE.Group, color: THREE.Color, r: number) {
    const code = role(agentCode);
    const glowMat = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.8, transparent: true, opacity: 0.85 });
    if (code === "hunter") {
      // Radar dish scanning for leads
      const dish = new THREE.Mesh(new THREE.SphereGeometry(0.7, 20, 10, 0, Math.PI * 2, 0, Math.PI / 3), new THREE.MeshStandardMaterial({ color: 0xcfd6e6, side: THREE.DoubleSide, metalness: 0.4 }));
      dish.position.set(r * 0.62, 1.6, r * 0.25); dish.rotation.x = -0.9; dish.name = "spin";
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 1.4), new THREE.MeshStandardMaterial({ color: 0x5b6378 }));
      mast.position.set(r * 0.62, 0.95, r * 0.25);
      group.add(mast, dish);
    } else if (code === "jordan") {
      // Mailbox
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.6, 0.9), glowMat);
      box.position.set(r * 0.6, 0.9, r * 0.2);
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.6), new THREE.MeshStandardMaterial({ color: 0x5b6378 }));
      post.position.set(r * 0.6, 0.45, r * 0.2);
      group.add(post, box);
    } else if (code === "quinn") {
      // Meeting table with two chairs
      const t = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 0.08, 24), new THREE.MeshStandardMaterial({ color: 0x4a3b54 }));
      t.position.set(r * 0.55, 0.95, r * 0.3);
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.7), new THREE.MeshStandardMaterial({ color: 0x5b6378 }));
      stem.position.set(r * 0.55, 0.6, r * 0.3);
      const doc = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.02, 0.5), glowMat);
      doc.position.set(r * 0.55, 1.0, r * 0.3);
      group.add(t, stem, doc);
    } else if (code === "dana") {
      // Building blocks: projects under construction
      const cols = [0xfb923c, 0x60a5fa, 0x34d399];
      for (let i = 0; i < 5; i++) {
        const b = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.45, 0.45), new THREE.MeshStandardMaterial({ color: cols[i % 3] }));
        b.position.set(r * 0.5 + (i % 2) * 0.5, 0.5 + Math.floor(i / 2) * 0.46, r * 0.3);
        b.castShadow = true; group.add(b);
      }
    } else if (code === "top_g") {
      // Holographic overview table
      const holo = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.3, 0.05, 6), glowMat);
      holo.position.set(0, 1.0, r * 0.4);
      const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.6, 0.75, 6), new THREE.MeshStandardMaterial({ color: 0x31394f }));
      ped.position.set(0, 0.6, r * 0.4);
      const orb = new THREE.Mesh(new THREE.IcosahedronGeometry(0.4, 1), new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 1, wireframe: true }));
      orb.position.set(0, 1.7, r * 0.4); orb.name = "spin";
      group.add(ped, holo, orb);
    } else if (code === "letty" || code === "marvin") {
      // Approval inbox: a stack that grows with pending batches
      const tray = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.12, 0.7), new THREE.MeshStandardMaterial({ color: 0x5b4a2e }));
      tray.position.set(r * 0.55, 1.0, r * 0.25);
      const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.18, 0.95), new THREE.MeshStandardMaterial({ color: 0x5b6378 }));
      ped.position.set(r * 0.55, 0.5, r * 0.25);
      group.add(ped, tray);
    } else if (code === "claude") {
      // Server rack
      const rack = new THREE.Mesh(new THREE.BoxGeometry(0.8, 1.8, 0.7), new THREE.MeshStandardMaterial({ color: 0x1b1d24 }));
      rack.position.set(r * 0.6, 1.2, r * 0.2); rack.castShadow = true;
      group.add(rack);
      for (let i = 0; i < 5; i++) {
        const led = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.05, 0.02), glowMat);
        led.position.set(r * 0.6, 0.55 + i * 0.3, r * 0.2 + 0.36); led.name = "blink"; group.add(led);
      }
    }
  }

  private applyState(st: Station) {
    const { state } = st;
    const c = STATUS_COLOR[state.status];
    (st.ring.material as THREE.MeshBasicMaterial).color.setHex(c);
    st.beam.visible = state.status === "blocked" || state.status === "waiting";
    (st.beam.material as THREE.MeshBasicMaterial).color.setHex(c);
    st.tag.innerHTML = `<b style="--c:${state.agent.color}">${esc(state.agent.name)}</b>`
      + `<span class="dot" style="background:#${c.toString(16).padStart(6, "0")}"></span>`
      + `<small>${esc(STATUS_LABEL[state.status])}${state.onTaskSince && state.status === "working" ? " · " + duration(state.onTaskSince) : ""}</small>`;
    st.tag.classList.toggle("alert", st.beam.visible);
    this.drawScreen(st);
  }

  private drawScreen(st: Station) {
    const { canvas, tex } = st.screen;
    const g = canvas.getContext("2d")!;
    const { state } = st;
    g.fillStyle = "#0d1120"; g.fillRect(0, 0, 512, 288);
    g.fillStyle = state.agent.color; g.fillRect(0, 0, 512, 6);
    g.font = "600 26px system-ui, sans-serif"; g.fillStyle = "#e8eaf2";
    g.fillText(`${state.agent.name} · ${state.agent.title}`, 20, 44);
    g.font = "500 22px system-ui, sans-serif";
    g.fillStyle = "#" + STATUS_COLOR[state.status].toString(16).padStart(6, "0");
    g.fillText("● " + clip(g, state.statusText, 470), 20, 84);
    if (state.onTaskSince) {
      g.font = "500 18px system-ui, sans-serif"; g.fillStyle = "#9aa3c0";
      g.fillText(`On task ${duration(state.onTaskSince)}`, 380, 44);
    }
    g.font = "18px ui-monospace, monospace"; g.fillStyle = "#9aa3c0";
    state.recent.slice(0, 5).forEach((a, i) => g.fillText(clip(g, "› " + a.summary, 472), 20, 124 + i * 27));
    if (state.status === "working" && Math.floor(performance.now() / 500) % 2) {
      g.fillStyle = state.agent.color; g.fillRect(20, 124 + 5 * 27 - 16, 11, 20);
    }
    tex.needsUpdate = true;
  }

  // ---------------------------------------------------------------- events
  /** A new activity row arrived: the agent hops, says what it did, and hands work on. */
  pulse(a: Activity, handoffTo: string | null) {
    const st = a.agent_code ? this.stations.get(a.agent_code) : undefined;
    if (!st) return;
    st.jumpUntil = performance.now() + 900;
    st.bubble.innerHTML = `<i>${esc(verb(a.action))}</i><span>${esc(a.summary)}</span>`;
    st.bubble.classList.add("show");
    clearTimeout(st.bubbleTimer);
    st.bubbleTimer = window.setTimeout(() => st.bubble.classList.remove("show"), 6500);
    const to = handoffTo ? this.stations.get(handoffTo) : undefined;
    if (!to || to === st) return;
    if (!st.trip && !to.trip && st.code !== "claude" && to.code !== "claude") this.startTrip(st, to);
    else this.flyPacket(st, to);
  }

  /** The agent picks up a glowing crate and walks it over to the next station. */
  private startTrip(st: Station, to: Station) {
    const crate = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 0.42),
      new THREE.MeshStandardMaterial({ color: st.color, emissive: st.color, emissiveIntensity: 1.2, roughness: 0.3 }));
    crate.position.set(0, 1.15, -0.55);
    crate.castShadow = true;
    st.bot.add(crate);
    this.scene.attach(st.bot);
    st.trip = { to, phase: "go", until: 0, crate };
  }

  private tripTick(st: Station, dt: number, t: number, now: number) {
    const trip = st.trip!;
    const bot = st.bot;
    let goal: THREE.Vector3;
    if (trip.phase === "back") goal = st.group.localToWorld(st.desk.clone());
    else {
      const tp = trip.to.group.position;
      const dir = bot.position.clone().sub(tp).setY(0).normalize();
      goal = tp.clone().addScaledVector(dir, trip.to.radius - 0.4);
    }
    if (trip.phase === "hand") {
      bot.position.y = 0.28 + Math.sin(t * 6) * 0.03;
      if (now > trip.until) trip.phase = "back";
      return;
    }
    const d = goal.clone().sub(bot.position).setY(0);
    const dist = d.length();
    if (dist < 0.08) {
      if (trip.phase === "go") {
        // Hand the crate over: it floats into the other agent's arms.
        const crate = trip.crate;
        this.scene.attach(crate);
        const target = trip.to.bot.getWorldPosition(new THREE.Vector3()).setY(1.4);
        this.packets.push({ mesh: crate, from: crate.position.clone(), to: target, t0: now, dur: 900, arc: 0.6,
          onDone: () => { trip.to.jumpUntil = performance.now() + 700; } });
        trip.phase = "hand"; trip.until = now + 1100;
      } else {
        st.group.attach(bot);
        bot.position.copy(st.desk);
        st.trip = null;
      }
      return;
    }
    bot.position.addScaledVector(d.normalize(), Math.min(dist, dt * 3.4));
    bot.position.y = 0.28 + Math.abs(Math.sin(t * 11)) * 0.1;
    const yaw = Math.atan2(-d.x, -d.z);
    bot.rotation.y += angleDelta(bot.rotation.y, yaw) * Math.min(1, dt * 8);
    const armL = bot.getObjectByName("armL"), armR = bot.getObjectByName("armR");
    if (armL && armR) {
      const carrying = trip.phase === "go";
      armL.rotation.x = carrying ? -1.3 : Math.sin(t * 11) * 0.6;
      armR.rotation.x = carrying ? -1.3 : -Math.sin(t * 11) * 0.6;
    }
  }

  private flyPacket(from: Station, to: Station) {
    const mesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.28),
      new THREE.MeshBasicMaterial({ color: from.color }));
    const light = new THREE.PointLight(from.color, 6, 6);
    mesh.add(light);
    this.scene.add(mesh);
    const a = from.group.position.clone().setY(2.2);
    const b = to.group.position.clone().setY(2.2);
    this.packets.push({ mesh, from: a, to: b, t0: performance.now(), dur: 1800 + a.distanceTo(b) * 40, arc: 5 });
  }

  select(code: string | null) {
    this.selected = code;
    this.controls.autoRotate = false;
    this.lastInteraction = performance.now();
    document.querySelectorAll(".tag.sel").forEach((t) => t.classList.remove("sel"));
    if (!code) {
      this.camGoal = { pos: new THREE.Vector3(5, 27, 40), target: new THREE.Vector3(5, 0, -1) };
    } else {
      const st = this.stations.get(code);
      if (!st) return;
      st.tag.classList.add("sel");
      const p = st.group.position;
      // Frame the agent slightly left of centre so the detail panel doesn't cover it.
      const wide = this.host.clientWidth > 760;
      this.camGoal = {
        pos: new THREE.Vector3(p.x + (wide ? 3 : 0), 7.5, p.z + 10.5),
        target: new THREE.Vector3(p.x + (wide ? 3 : 0), 1.4, p.z),
      };
    }
    this.onSelect(code);
  }

  private pick(e: MouseEvent) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const m = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.ray.setFromCamera(m, this.camera);
    const objs = [...this.stations.values()].flatMap((s) => s.body);
    const hit = this.ray.intersectObjects(objs, false)[0];
    if (hit) this.select(hit.object.userData.code as string);
  }

  // ---------------------------------------------------------------- loop
  private tick() {
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const t = this.clock.elapsedTime;
    const now = performance.now();

    for (const st of this.stations.values()) {
      const { bot, state } = st;
      const working = state.status === "working";
      if (working && now - st.lastDraw > 500) { st.lastDraw = now; this.drawScreen(st); }
      if (st.trip) { this.tripTick(st, dt, t, now); continue; }
      // Idle agents stroll around their platform; busy ones stay at the desk.
      let goal = st.desk;
      if (state.status === "idle" || state.status === "recent") {
        if (now > st.wander.until) {
          const ang = Math.random() * Math.PI * 2, rr = 0.6 + Math.random() * 1.2;
          st.wander = {
            target: Math.random() < 0.4 ? st.desk.clone() : new THREE.Vector3(Math.cos(ang) * rr, 0.28, Math.sin(ang) * rr),
            until: now + 3500 + Math.random() * 5000,
          };
        }
        goal = st.wander.target;
      }
      const toGoal = goal.clone().sub(bot.position).setY(0);
      const dist = toGoal.length();
      const walking = dist > 0.05;
      if (walking) {
        bot.position.addScaledVector(toGoal.normalize(), Math.min(dist, dt * 1.3));
        const yaw = Math.atan2(-toGoal.x, -toGoal.z);
        bot.rotation.y += angleDelta(bot.rotation.y, yaw) * Math.min(1, dt * 6);
      } else if (goal === st.desk) {
        bot.rotation.y += angleDelta(bot.rotation.y, 0) * Math.min(1, dt * 4);
      }
      // Bobbing, typing, jumping
      let y = 0.28;
      if (walking) y += Math.abs(Math.sin(t * 9)) * 0.08;
      else if (working) y += Math.sin(t * 6) * 0.03;
      else y += Math.sin(t * 1.5 + st.home.x) * 0.02;
      if (now < st.jumpUntil) y += Math.sin(((st.jumpUntil - now) / 900) * Math.PI) * 0.7;
      bot.position.y = y;
      const armL = bot.getObjectByName("armL"), armR = bot.getObjectByName("armR");
      if (armL && armR) {
        const swing = working && !walking ? Math.sin(t * 14) * 0.35 : walking ? Math.sin(t * 9) * 0.5 : 0;
        armL.rotation.x = working && !walking ? -0.9 + swing : swing;
        armR.rotation.x = working && !walking ? -0.9 - swing : -swing;
      }
      const head = bot.getObjectByName("head");
      if (head && this.models.bot) {
        // Heads glance around when idle and nod along while typing.
        head.rotation.y = working ? Math.sin(t * 0.7 + st.home.x) * 0.12 : Math.sin(t * 0.45 + st.home.z) * 0.5;
        head.rotation.x = working ? Math.sin(t * 5) * 0.04 : 0;
      }
      const bulb = bot.getObjectByName("bulb");
      if (bulb) bulb.visible = !working || Math.sin(t * 8) > -0.3;
      const spark = bot.getObjectByName("spark");
      if (spark) spark.rotation.z = t * (working ? 3 : 0.6);
      st.ring.scale.setScalar(1 + (working ? Math.sin(t * 5) * 0.12 : 0));
      if (st.beam.visible) (st.beam.material as THREE.MeshBasicMaterial).opacity = 0.05 + (Math.sin(t * 3) + 1) * 0.025;
      st.group.traverse((o) => {
        if (o.name === "spin") o.rotation.y = t * (working ? 1.6 : 0.4);
        if (o.name === "blink") o.visible = Math.sin(t * 7 + o.position.y * 9) > -0.4;
      });
    }

    this.packets = this.packets.filter((p) => {
      const k = (now - p.t0) / p.dur;
      if (k >= 1) {
        this.scene.remove(p.mesh);
        (p.mesh as THREE.Mesh).geometry?.dispose();
        p.onDone?.();
        return false;
      }
      const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2; // ease in-out
      p.mesh.position.lerpVectors(p.from, p.to, e);
      p.mesh.position.y += Math.sin(e * Math.PI) * p.arc;
      p.mesh.rotation.y += dt * 5;
      return true;
    });

    for (const tr of this.trees) tr.rotation.z = Math.sin(t * 0.8 + tr.userData.phase) * 0.025;
    for (const r of this.rocks) { r.obj.position.y = r.base + Math.sin(t * 0.4 + r.phase) * 0.6; r.obj.rotation.y += dt * 0.05; }
    for (const c of this.clouds) { c.position.x += dt * 0.6; if (c.position.x > 70) c.position.x = -62; }

    const mp = this.motes.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < mp.count; i++) {
      let y = mp.getY(i) + dt * (0.25 + (i % 7) * 0.05);
      if (y > 12) y = 0;
      mp.setY(i, y);
      mp.setX(i, mp.getX(i) + Math.sin(t * 0.5 + i) * dt * 0.08);
    }
    mp.needsUpdate = true;

    // Drift into a slow cinematic orbit when nobody is looking at anything in particular.
    if (!this.selected && !this.camGoal && !this.controls.autoRotate && now - this.lastInteraction > 25000) {
      this.controls.autoRotate = true;
    }

    if (this.camGoal) {
      this.camera.position.lerp(this.camGoal.pos, Math.min(1, dt * 2.5));
      this.controls.target.lerp(this.camGoal.target, Math.min(1, dt * 2.5));
      if (this.camera.position.distanceTo(this.camGoal.pos) < 0.05) this.camGoal = null;
    }
    this.controls.update();
    this.composer.render();
    this.labels.render(this.scene, this.camera);
  }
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

function isInside(o: THREE.Object3D, root: THREE.Object3D) {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (p === root) return true;
  return false;
}

function cloudTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  for (let i = 0; i < 7; i++) {
    const x = 30 + Math.random() * 68, y = 50 + Math.random() * 28, r = 24 + Math.random() * 22;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, "rgba(255,255,255,0.55)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
