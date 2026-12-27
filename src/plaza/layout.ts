/** Where everything stands in Plaza 24 de Septiembre. Pure numbers and functions: every builder in this folder shares them. */
import type * as THREE from "three";
import type { Nav, P2 } from "../nav";

export type Quality = "high" | "medium" | "low";
export interface Spot extends P2 { yaw: number; kind: "sit" | "view" | "coffee"; seat?: P2; by?: string }
export interface Pad extends P2 { r: number }

/** 1 unit = 1 m for people (characters are about 1.8 tall); buildings are at about 0.75 of real size. −z is towards the cathedral. */
export const PARK = { x: 28, z: 26 };           // half-size of the square, kerb to kerb
export const ATRIUM = { z0: -36, z1: -26, x: 21 }; // pale paving between the square and the cathedral steps (no cars)
export const CATHEDRAL = { front: -38, towerX: 13, towerW: 8, towerH: 29, naveW: 18, back: -76, steps: -36 };
export const STREET = 8;                          // width of the streets around the square
export const FACADE = { west: -37, east: 37, south: 37, north: -38 }; // lines the other buildings' fronts stand on
export const STATUE: Pad = { x: 0, z: -16, r: 1.7 };
export const DECK = 0.14;

/** Agents' stations. */
export const PADS: Pad[] = [
  { x: 0, z: 0, r: 3.4 }, { x: -10.5, z: 3, r: 2.7 }, { x: -6, z: -8.5, r: 2.7 }, { x: 6, z: -8.5, r: 2.7 }, { x: 10.5, z: 3, r: 2.7 },
  { x: -3.6, z: 10.5, r: 2.7 }, { x: 3.6, z: 10.5, r: 2.7 }, { x: 15.5, z: -10, r: 2.7 },
];
/** Kept free for agents that join later. */
export const SPARE_PADS: Pad[] = [{ x: -15.5, z: -10, r: 2.7 }, { x: 15.5, z: 12, r: 2.7 }, { x: -15.5, z: 12, r: 2.7 }, { x: 0, z: 17, r: 2.7 }];
export const ALL_PADS = [...PADS, ...SPARE_PADS];

function segment(x: number, z: number, bx: number, bz: number) { // distance to the line from the centre to b
  const k = Math.max(0, Math.min(1, (x * bx + z * bz) / (bx * bx + bz * bz || 1)));
  return Math.hypot(x - bx * k, z - bz * k);
}
export type Region = "slate" | "tile" | "garden" | "street" | "block";
/** What the ground is at a point. Slate = the dark central walkways, tile = pale paving, block = under buildings or beyond the streets. */
export function region(x: number, z: number): Region {
  const ax = Math.abs(x);
  if (z < ATRIUM.z1 && z > ATRIUM.z0 && ax < ATRIUM.x) return ax < 3.2 ? "slate" : "tile";
  if (ax > PARK.x || Math.abs(z) > PARK.z) return ax < PARK.x + STREET && Math.abs(z) < PARK.z + STREET ? "street" : "block";
  if (ax < 3.2 || Math.abs(z - 3) < 2 || Math.hypot(x, z) < 7.8 || Math.hypot(x - STATUE.x, z - STATUE.z) < 4.2) return "slate";
  if (ax > 22.5 || Math.abs(z) > 21) return "tile";
  for (const p of ALL_PADS) if (Math.hypot(x - p.x, z - p.z) < p.r + 0.9 || segment(x, z, p.x, p.z) < 1.15) return "tile";
  if (Math.abs(ax * (21 / 22.5) - Math.abs(z)) < 1.2) return "tile"; // diagonal walks to the corners
  return "garden";
}
export const walkable = (x: number, z: number) => { const r = region(x, z); return r === "slate" || r === "tile"; };

/** Where a visitor may go: the whole square, the streets around it and up the cathedral steps. Moves `p` back inside. */
export function keepIn(p: P2, margin = 0) {
  const x = PARK.x + STREET - 0.6 - margin, s = PARK.z + STREET + 1.6 - margin;
  p.x = Math.max(-x, Math.min(x, p.x));
  const ax = Math.abs(p.x), n = ax < 17 ? -37.4 : ax < ATRIUM.x ? ATRIUM.z0 + 0.4 : -(PARK.z + STREET);
  p.z = Math.max(n + margin, Math.min(s, p.z));
}
/** Height of the cathedral steps in front of its doors. */
export const steps = (x: number, z: number) => (z < CATHEDRAL.steps && Math.abs(x) < 18 ? Math.min(0.8, Math.ceil((CATHEDRAL.steps - z) / 0.35) * 0.16) : 0);

export interface Ctx {
  quality: Quality;
  /** Seconds, shared by every moving shader. */
  time: { value: number };
  /** Tiling texture from /public/world/tex (without extension). */
  map(name: string, repeat?: number, color?: boolean): THREE.Texture;
  /** Loaded .glb scenes by name: tree1 tree2 tree3 bush desk laptop armchair plant bench table cart lamp boulder. */
  models: Record<string, THREE.Object3D>;
  nav: Nav;
  spots: Spot[];
}
/** Seeded random, so the plaza is the same on every visit. */
export const rand = (seed: number) => () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
