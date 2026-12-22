// Dev only: one plaza module on its own. /dev/preview.html?m=cathedral&cam=5,16,34&at=0,8,-30&quality=high
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { Nav } from "../src/nav";
import { walkable, type Ctx, type Quality } from "../src/plaza/layout";
const q = new URLSearchParams(location.search), v = (k: string, d: string) => (q.get(k) ?? d).split(",").map(Number) as [number, number, number];
const r = new THREE.WebGLRenderer({ antialias: true }); r.setSize(innerWidth, innerHeight); r.shadowMap.enabled = true; r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 0.85; document.body.append(r.domElement);
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x9cc4e4);
scene.environment = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.5;
const sun = new THREE.DirectionalLight(0xffe9cb, 3.6); sun.position.set(45, 55, 50); sun.castShadow = true; sun.shadow.mapSize.setScalar(2048); sun.shadow.normalBias = 0.05; Object.assign(sun.shadow.camera, { left: -60, right: 60, top: 60, bottom: -60, far: 220 }); scene.add(sun);
const cam = new THREE.PerspectiveCamera(38, innerWidth / innerHeight, 0.2, 1400); cam.position.set(...v("cam", "5,16,34")); cam.lookAt(...v("at", "0,6,-20"));
const models: Ctx["models"] = {}, l = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
await Promise.all(["tree1", "tree2", "tree3", "bush", "desk", "laptop", "armchair", "plant", "bench", "table", "cart", "lamp", "boulder"].map(async (n) => { models[n] = (await l.loadAsync(`/world/${n}.glb`)).scene; models[n].updateMatrixWorld(true); }));
const tl = new THREE.TextureLoader();
const ctx: Ctx = { quality: (q.get("quality") ?? "high") as Quality, time: { value: 0 }, models, spots: [], nav: new Nav(-29, -37, 29, 27, walkable),
  map(n, k = 1, c = false) { const t = tl.load(`/world/tex/${n}.webp`); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.setScalar(k); if (c) t.colorSpace = THREE.SRGBColorSpace; return t; } };
const mods = import.meta.glob("../src/plaza/*.ts") as Record<string, () => Promise<Record<string, (c: Ctx) => THREE.Group>>>;
for (const m of (q.get("m") ?? "cathedral").split(",")) { const mod = await mods[`../src/plaza/${m}.ts`](); scene.add(mod["build" + m[0].toUpperCase() + m.slice(1)](ctx)); }
await new Promise((f) => setTimeout(f, 1200));
r.render(scene, cam); r.render(scene, cam);
Object.assign(window, { info: { calls: r.info.render.calls, triangles: r.info.render.triangles }, ready: true });
