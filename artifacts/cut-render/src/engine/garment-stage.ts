import * as THREE from 'three';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';

export type GoboPattern = 'off' | 'leaves' | 'window';
export type GarmentPresentation = 'realistic' | 'marketing';

/** Per-environment look of the garment studio, in units of the stage radius. */
export interface StageStyle {
  wall: string;
  key: { color: string; intensity: number; position: [number, number, number] };
  fill: { color: string; intensity: number; position: [number, number, number] };
  /** Back light that separates the garment from the wall. */
  rim?: { color: string; intensity: number };
  /** Hard light through window panes, drawn as diagonal bands across garment and wall. */
  shafts?: { color: string; intensity: number };
}

export const DEFAULT_STAGE_STYLE: StageStyle = {
  wall: '#d5d1c8',
  key: { color: '#fff7ed', intensity: 2.4, position: [-3, 5, 3] },
  fill: { color: '#e9f1ff', intensity: 0.7, position: [3.5, 2, 2] },
};

/** User adjustments to the studio backdrop and the direction of its light. */
export interface StageLook {
  /** wall brightness multiplier (1 = environment default) */
  brightness: number;
  /** strength of the light pool and cast patterns on the wall (1 = default) */
  contrast: number;
  /** mirror every light to the other side of the garment */
  invert: boolean;
}

/** Light, desaturated backdrop in the garment's own hue, as in catalogue shots. */
export function marketingBackdrop(garment: THREE.Color): THREE.Color {
  const hsl = { h: 0, s: 0, l: 0 };
  garment.getHSL(hsl);
  // A mid-tone base; the halo light behind the garment brightens it into the usual centre glow.
  const s = Math.min(hsl.s * 0.45, 0.28);
  const l = THREE.MathUtils.clamp(0.4 + hsl.l * 0.3, 0.4, 0.7);
  return new THREE.Color().setHSL(hsl.h, s, l);
}

/**
 * Physical softboxes, a shadow-casting key and light cookies made from real occluders
 * (leaves, window panes), never flat shadow decals.
 */
export class GarmentStage {
  readonly root = new THREE.Group();
  readonly key: THREE.RectAreaLight;
  readonly fill: THREE.RectAreaLight;
  readonly rim: THREE.RectAreaLight;
  readonly wall: THREE.Mesh;
  readonly leaves = new THREE.Group();
  readonly panes: THREE.Mesh;
  readonly goboLight = new THREE.SpotLight(0xfff5e8, 0);
  readonly shaftLight = new THREE.SpotLight(0xfff3e0, 0);
  /** Softboxes cast no raster shadows; this spot at the key carries the soft cast shadows. */
  readonly shadowKey = new THREE.SpotLight(0xffffff, 0);
  /** Soft pool of light on the wall; it sits behind the garment and points away from it, so only the wall catches it. */
  readonly halo = new THREE.SpotLight(0xffffff, 0);
  private gobo: GoboPattern = 'off';
  private style: StageStyle = DEFAULT_STAGE_STYLE;
  private presentation: GarmentPresentation = 'realistic';
  private garmentColor: THREE.Color | null = null;
  private radius = 1;
  private look: StageLook = { brightness: 1, contrast: 1, invert: false };

  constructor() {
    RectAreaLightUniformsLib.init();
    this.root.name = 'garment-studio';
    this.key = new THREE.RectAreaLight(0xfff7ed, 2.4, 2, 2.8);
    this.fill = new THREE.RectAreaLight(0xe9f1ff, 0.7, 2.4, 3);
    this.rim = new THREE.RectAreaLight(0xffffff, 0, 1.2, 3);
    // The lower corner of a wide three-quarter frame sees the wall at a grazing angle.
    this.wall = new THREE.Mesh(new THREE.PlaneGeometry(120, 100),
      new THREE.MeshPhysicalMaterial({ color: '#d5d1c8', roughness: 0.98, side: THREE.DoubleSide }));
    this.wall.receiveShadow = true;
    const material = new THREE.MeshPhysicalMaterial({ color: '#354531', roughness: 1, side: THREE.DoubleSide });
    const leaf = new THREE.Shape();
    leaf.moveTo(0, 0);
    leaf.bezierCurveTo(0.03, 0.02, 0.036, 0.07, 0, 0.11);
    leaf.bezierCurveTo(-0.036, 0.07, -0.03, 0.02, 0, 0);
    const leafGeometry = new THREE.ShapeGeometry(leaf, 10);
    let seed = 11;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let branch = 0; branch < 4; branch++) {
      const base = new THREE.Vector2(-0.3 + branch * 0.17, -0.3 + rnd() * 0.12);
      const bend = (rnd() - 0.5) * 0.5;
      for (let i = 0; i < 8; i++) {
        const side = i % 2 ? -1 : 1;
        const mesh = new THREE.Mesh(leafGeometry, material);
        mesh.position.set(base.x + bend * i * 0.06 + side * 0.03, base.y + i * 0.075, 0);
        mesh.rotation.z = side * (0.7 + rnd() * 0.5) + bend;
        mesh.scale.setScalar(0.75 + rnd() * 0.5);
        mesh.castShadow = true;
        this.leaves.add(mesh);
      }
    }
    // A window frame: an opaque sheet with three tall panes, tilted so the light falls in diagonal bands.
    const sheet = new THREE.Shape();
    // Wider than the light cone at this distance, so pane ends never show; it sits outside the shot.
    sheet.moveTo(-1.8, -1.8); sheet.lineTo(1.8, -1.8); sheet.lineTo(1.8, 1.8); sheet.lineTo(-1.8, 1.8); sheet.lineTo(-1.8, -1.8);
    for (const x of [-0.3, 0, 0.3]) {
      const pane = new THREE.Path();
      pane.moveTo(x - 0.085, -1.7); pane.lineTo(x - 0.085, 1.7); pane.lineTo(x + 0.085, 1.7); pane.lineTo(x + 0.085, -1.7); pane.lineTo(x - 0.085, -1.7);
      sheet.holes.push(pane);
    }
    this.panes = new THREE.Mesh(new THREE.ShapeGeometry(sheet), new THREE.MeshBasicMaterial({ color: 0x111111, side: THREE.DoubleSide, colorWrite: false, depthWrite: false }));
    this.panes.castShadow = true;
    this.panes.name = 'window-panes';
    this.root.add(this.wall, this.key, this.fill, this.rim, this.leaves, this.panes,
      this.goboLight, this.goboLight.target, this.shaftLight, this.shaftLight.target, this.shadowKey, this.shadowKey.target, this.halo, this.halo.target);
    for (const light of [this.goboLight, this.shaftLight]) {
      light.angle = 0.42;
      light.penumbra = 0.7;
      light.decay = 0;
      (light as THREE.SpotLight & { radius?: number }).radius = 0.03;
      light.castShadow = true;
      light.shadow.mapSize.set(2048, 2048);
      light.shadow.radius = 3;
      light.shadow.bias = -0.0001;
    }
    this.shaftLight.angle = 0.5;
    this.shaftLight.penumbra = 0.55;
    // Large, soft leaf shadows as in catalogue shots: a coarser map and a wider source blur the edges.
    this.goboLight.shadow.mapSize.set(768, 768);
    (this.goboLight as THREE.SpotLight & { radius?: number }).radius = 0.1;
    this.leaves.scale.setScalar(1.45);
    this.shadowKey.angle = 0.55;
    this.shadowKey.penumbra = 1;
    this.shadowKey.decay = 0;
    (this.shadowKey as THREE.SpotLight & { radius?: number }).radius = 0.35;
    this.shadowKey.castShadow = true;
    this.shadowKey.shadow.mapSize.set(2048, 2048);
    this.shadowKey.shadow.radius = 8;
    this.shadowKey.shadow.bias = -0.0002;
    this.shadowKey.shadow.normalBias = 0.01;
    this.halo.angle = 1;
    this.halo.penumbra = 1;
    this.halo.decay = 0;
    this.halo.castShadow = false;
    this.root.visible = false;
  }

  fit(radius: number, garment: boolean) {
    this.radius = radius;
    this.root.visible = garment;
    this.root.scale.setScalar(radius);
    this.wall.position.set(0, 2, -1.2);
    const sx = this.look.invert ? -1 : 1;
    const source = new THREE.Vector3(-2.5 * sx, 3, 2.5);
    const onWall = new THREE.Vector3(-0.55 * sx, 1.15, -1.19);
    this.goboLight.position.copy(source);
    this.goboLight.target.position.copy(onWall);
    // Close to the light and above the framed garment, so leaves throw shadows without entering the shot.
    this.leaves.position.lerpVectors(source, onWall, 0.3);
    // Window light comes from high on the left and crosses both the garment and the wall.
    const sun = new THREE.Vector3(-3.2 * sx, 3.6, 2.2);
    const across = new THREE.Vector3(0.1 * sx, 0.9, -0.9);
    this.shaftLight.position.copy(sun);
    this.shaftLight.target.position.copy(across);
    this.panes.position.lerpVectors(sun, across, 0.28);
    this.root.updateMatrixWorld(true);
    this.leaves.lookAt(this.root.localToWorld(source.clone()));
    this.panes.lookAt(this.root.localToWorld(sun.clone()));
    this.panes.rotateZ(-0.62 * sx);
    for (const light of [this.goboLight, this.shaftLight, this.shadowKey]) {
      light.shadow.camera.near = radius * 0.1;
      light.shadow.camera.far = radius * 15;
      light.shadow.camera.updateProjectionMatrix();
    }
    this.update();
  }

  setGobo(pattern: GoboPattern | boolean) {
    this.gobo = pattern === true ? 'leaves' : pattern === false ? 'off' : pattern;
    this.update();
  }

  setStyle(style: StageStyle) { this.style = style; this.update(); }

  setLook(look: Partial<StageLook>) {
    const flipped = look.invert !== undefined && look.invert !== this.look.invert;
    this.look = {
      brightness: THREE.MathUtils.clamp(look.brightness ?? this.look.brightness, 0.2, 2.5),
      contrast: THREE.MathUtils.clamp(look.contrast ?? this.look.contrast, 0, 2),
      invert: look.invert ?? this.look.invert,
    };
    // the gobo / window sources are placed once per fit, so a flipped side needs a re-fit
    if (flipped && this.radius) this.fit(this.radius, this.root.visible);
    else this.update();
  }

  setPresentation(mode: GarmentPresentation, garmentColor: THREE.Color | null) {
    this.presentation = mode;
    this.garmentColor = garmentColor;
    this.update();
  }

  private update() {
    const s = this.style;
    const marketing = this.presentation === 'marketing';
    const wall = this.wall.material as THREE.MeshPhysicalMaterial;
    const sx = this.look.invert ? -1 : 1;
    wall.color.set(marketing && this.garmentColor ? marketingBackdrop(this.garmentColor) : new THREE.Color(s.wall));
    wall.color.multiplyScalar(this.look.brightness);
    // Catalogue light: a stronger, more directional key and less fill for deeper modelling.
    const keyGain = marketing ? 1.3 : 1;
    const fillGain = marketing ? 0.4 : 1;
    this.key.color.set(s.key.color);
    this.key.intensity = s.key.intensity * 0.7 * keyGain;
    this.key.position.set(s.key.position[0] * sx, s.key.position[1], s.key.position[2]);
    this.key.width = 2;
    this.key.height = 2.8;
    this.key.lookAt(0, 1, 0);
    this.shadowKey.color.set(s.key.color);
    this.shadowKey.intensity = s.key.intensity * 0.22 * keyGain;
    this.shadowKey.position.set(s.key.position[0] * sx, s.key.position[1], s.key.position[2]);
    this.shadowKey.target.position.set(0, 0.9, -0.4);
    this.fill.color.set(s.fill.color);
    this.fill.intensity = s.fill.intensity * fillGain;
    this.fill.position.set(s.fill.position[0] * sx, s.fill.position[1], s.fill.position[2]);
    this.fill.width = 2.4;
    this.fill.height = 3;
    this.fill.lookAt(0, 1, 0);
    this.rim.color.set(s.rim?.color ?? '#ffffff');
    this.rim.intensity = (s.rim?.intensity ?? 0) * (marketing ? 1.3 : 1);
    this.rim.position.set(1.6 * sx, 2.2, -0.9);
    this.rim.lookAt(0, 1, 0);
    this.halo.color.copy(marketing && this.garmentColor ? marketingBackdrop(this.garmentColor).lerp(new THREE.Color(1, 1, 1), 0.6) : new THREE.Color(1, 1, 1));
    this.halo.intensity = (marketing ? 1.4 : 0) * this.look.contrast;
    this.halo.position.set(0.15, 1.2, -0.55);
    this.halo.target.position.set(0.25, 1.35, -1.2);
    // Catalogue leaves are large and far out of focus; a coarse shadow map blurs them in the preview.
    const blur = marketing ? 256 : 768;
    if (this.goboLight.shadow.mapSize.x !== blur) {
      this.goboLight.shadow.mapSize.set(blur, blur);
      this.goboLight.shadow.map?.dispose();
      this.goboLight.shadow.map = null as unknown as THREE.WebGLRenderTarget;
    }
    (this.goboLight as THREE.SpotLight & { radius?: number }).radius = marketing ? 0.25 : 0.1;
    this.leaves.scale.setScalar(marketing ? 2 : 1.45);
    this.goboLight.intensity = (this.gobo === 'leaves' ? (marketing ? 1.1 : 0.9) : 0) * this.look.contrast;
    this.leaves.visible = this.gobo === 'leaves';
    this.goboLight.visible = this.gobo === 'leaves';
    const shafts = this.gobo === 'window' ? (s.shafts ?? { color: '#fff3e0', intensity: 1.1 }) : s.shafts;
    this.panes.visible = !!shafts;
    this.shaftLight.visible = !!shafts;
    this.shaftLight.intensity = shafts ? shafts.intensity * (marketing ? 1.25 : 1) * this.look.contrast : 0;
    if (shafts) this.shaftLight.color.set(shafts.color);
    this.root.updateMatrixWorld(true);
  }

  /** Current backdrop colour, for the canvas background behind the wall. */
  wallColor(): THREE.Color { return (this.wall.material as THREE.MeshPhysicalMaterial).color; }

  dispose() {
    const materials = new Set<THREE.Material>();
    this.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) materials.add(m);
    });
    materials.forEach((m) => m.dispose());
    this.root.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    for (const light of [this.goboLight, this.shaftLight, this.shadowKey]) light.shadow.map?.dispose();
  }
}
