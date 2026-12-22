/** Many plain-coloured parts in one mesh: colour, gloss and glow travel with the vertices instead of with separate materials. */
import * as THREE from "three";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export interface Look { color: THREE.Color; roughness: number; metalness: number; glow: number }
export const look = (color: THREE.ColorRepresentation, roughness = 0.6, metalness = 0, glow = 0): Look => ({ color: new THREE.Color(color), roughness, metalness, glow });

/** Every part needs an index before it can be merged with the others. */
export const indexed = (g: THREE.BufferGeometry) => (g.index ? g : mergeVertices(g));

export class Paint {
  private parts: THREE.BufferGeometry[] = [];
  add(g: THREE.BufferGeometry, l: Look, at?: THREE.Matrix4, bone = -1) {
    for (const k of Object.keys(g.attributes)) if (k !== "position" && k !== "normal") g.deleteAttribute(k);
    const p = indexed(g); if (at) p.applyMatrix4(at);
    const n = p.attributes.position.count, color = new Float32Array(n * 3), pbr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { l.color.toArray(color, i * 3); pbr[i * 3] = l.roughness; pbr[i * 3 + 1] = l.metalness; pbr[i * 3 + 2] = l.glow; }
    p.setAttribute("color", new THREE.BufferAttribute(color, 3)); p.setAttribute("pbr", new THREE.BufferAttribute(pbr, 3));
    if (bone >= 0) {
      const si = new Uint8Array(n * 4), sw = new Uint8Array(n * 4);
      for (let i = 0; i < n; i++) { si[i * 4] = bone; sw[i * 4] = 255; }
      p.setAttribute("skinIndex", new THREE.BufferAttribute(si, 4)); p.setAttribute("skinWeight", new THREE.BufferAttribute(sw, 4, true));
    }
    this.parts.push(p);
    return this;
  }
  build() { const g = mergeGeometries(this.parts); for (const p of this.parts) p.dispose(); this.parts = []; return g; }
}

/** The material for a Paint mesh. `glow` scales the light of its glowing parts. */
export function paintMaterial(glow = { value: 1 }) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true });
  m.onBeforeCompile = (s) => {
    s.uniforms.glow = glow;
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute vec3 pbr; varying vec3 vPbr;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvPbr = pbr;");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vPbr; uniform float glow;")
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = vPbr.x;").replace("#include <metalnessmap_fragment>", "float metalnessFactor = vPbr.y;")
      .replace("#include <emissivemap_fragment>", "totalEmissiveRadiance = vColor.rgb * vPbr.z * glow; diffuseColor.rgb *= step(vPbr.z, 0.001);");
  };
  m.customProgramCacheKey = () => "paint";
  return m;
}
