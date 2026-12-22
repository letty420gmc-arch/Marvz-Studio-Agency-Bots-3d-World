/**
 * Sun shadows that cost almost nothing per frame. The plaza never moves, so its shadows are drawn once and kept; a few
 * dozen times a second they are copied back and only what moves is drawn over them.
 */
import * as THREE from "three";

const STATIC = 1, MOVING = 2; // layers read by the shadow camera only; everything stays visible on layer 0

/** Says whether an object's shadow is drawn once or kept up to date. */
export function mark(o: THREE.Object3D, moving: boolean) {
  o.traverse((x) => { x.layers.disable(moving ? STATIC : MOVING); x.layers.enable(moving ? MOVING : STATIC); });
  return o;
}

export class SunShadow {
  private kept: THREE.WebGLRenderTarget | null = null;
  private stale = true;
  private last = -1e9;
  private blind = new THREE.PerspectiveCamera(1, 1, 0.1, 0.2);
  private speck = new THREE.WebGLRenderTarget(1, 1);

  constructor(private renderer: THREE.WebGLRenderer, private scene: THREE.Scene, private light: THREE.DirectionalLight, public every: number) {
    renderer.shadowMap.autoUpdate = false;
    this.blind.position.y = 1e5; this.blind.rotation.x = Math.PI / 2;
    this.blind.updateMatrixWorld();
  }

  /** Something that stands still has changed. */
  invalidate() { this.stale = true; }

  /** Call right before drawing a frame. */
  before(now: number) {
    if (!this.stale && now - this.last < this.every) return;
    this.last = now;
    const { renderer: r, scene, light: { shadow } } = this;
    if (this.stale) {
      this.stale = false;
      // A picture of nothing: only its shadow pass matters.
      const { background } = scene, target = r.getRenderTarget(); scene.background = null;
      shadow.camera.layers.set(STATIC); r.shadowMap.needsUpdate = true;
      r.setRenderTarget(this.speck); r.render(scene, this.blind); r.setRenderTarget(target);
      scene.background = background;
      const map = shadow.map!; // shadow maps are made on first use
      if (!this.kept) {
        const d = new THREE.DepthTexture(map.width, map.height, THREE.UnsignedIntType); d.format = THREE.DepthFormat; d.minFilter = d.magFilter = THREE.NearestFilter;
        this.kept = new THREE.WebGLRenderTarget(map.width, map.height, { depthTexture: d }); r.initRenderTarget(this.kept);
      }
      r.copyTextureToTexture(map.depthTexture!, this.kept.depthTexture!);
    }
    shadow.camera.layers.set(MOVING); r.shadowMap.needsUpdate = true;
    // The shadow pass begins by wiping its map: put the kept shadows there instead.
    const clear = r.clear;
    r.clear = () => { r.clear = clear; r.copyTextureToTexture(this.kept!.depthTexture!, shadow.map!.depthTexture!); r.setRenderTarget(shadow.map as THREE.WebGLRenderTarget); };
  }
}
