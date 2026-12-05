import * as THREE from 'three';

/**
 * Reference T-shirt: a simulated, sewn oversize tee exported from CLO3D and converted by
 * `scripts/reference-tee/convert.py`. Its UVs are the flat pattern, so every vertex knows the print
 * panel it sits on and its position in that panel's drafting frame (mm). Folds, drape and the rolled
 * rib collar come from the simulation; artwork, fabric and size still follow the garment settings.
 */
export interface ReferenceTee {
  count: number;
  position: Float32Array;
  normal: Int8Array;
  uv: Float32Array;
  px: Float32Array;
  py: Float32Array;
  /** 0 none, 1 front, 2 back, 3 sleeveL (+x), 4 sleeveR (-x), 5 neckF, 6 neckB */
  panel: Uint8Array;
  /** 0 body, 1 rib trim, 2 label, 3 zipper tape, 4 bridge across the front opening (pullover only), 5 zipper teeth */
  part: Uint8Array;
  index: Uint16Array | Uint32Array;
}

/** Cut width of the reference front and back pieces together (mm) and its body length. */
export const REFERENCE_TEE_CHEST = 1192;
export const REFERENCE_TEE_LENGTH = 661;
/** The same for the reference crewneck sweatshirt (front piece 655 x 627 mm). */
export const REFERENCE_SWEATSHIRT_CHEST = 1309;
export const REFERENCE_SWEATSHIRT_LENGTH = 627;
/** The same for the reference zip-up hoodie (front halves together 629 x 612 mm). */
export const REFERENCE_HOODIE_CHEST = 1258;
export const REFERENCE_HOODIE_LENGTH = 612;

export const REFERENCE_PANELS = [null, 'front', 'back', 'sleeveL', 'sleeveR', 'neckF', 'neckB'] as const;

export type ReferenceModelId = 'tee' | 'sweatshirt' | 'hoodie';
const FILES: Record<ReferenceModelId, string> = { tee: 'reference-tee.bin', sweatshirt: 'reference-sweatshirt.bin', hoodie: 'reference-hoodie.bin' };
const models: Partial<Record<ReferenceModelId, ReferenceTee>> = {};
const pending: Partial<Record<ReferenceModelId, Promise<ReferenceTee | null>>> = {};

export function referenceTee(): ReferenceTee | null { return models.tee ?? null; }
export function referenceSweatshirt(): ReferenceTee | null { return models.sweatshirt ?? null; }
export function referenceHoodie(): ReferenceTee | null { return models.hoodie ?? null; }

/** Decode the binary asset (see the converter for the layout). */
export function parseReferenceTee(buffer: ArrayBuffer): ReferenceTee {
  const head = new DataView(buffer);
  if (head.getUint32(0, true) !== 0x45455452) throw new Error('Neplatný súbor referenčného trička.');
  const wide = head.getUint32(4, true) >= 2; // version 2: 32-bit indices
  const count = head.getUint32(8, true);
  const triangles = head.getUint32(12, true);
  let o = 16;
  const take = <T extends ArrayBufferView>(Type: { new (b: ArrayBuffer, o: number, n: number): T; BYTES_PER_ELEMENT: number }, n: number): T => {
    const view = new Type(buffer, o, n);
    o += Math.ceil(n * Type.BYTES_PER_ELEMENT / 4) * 4;
    return view;
  };
  return {
    count,
    position: take(Float32Array, count * 3),
    normal: take(Int8Array, count * 4),
    uv: take(Float32Array, count * 2),
    px: take(Float32Array, count),
    py: take(Float32Array, count),
    panel: take(Uint8Array, count),
    part: take(Uint8Array, count),
    index: wide ? take(Uint32Array, triangles * 3) : take(Uint16Array, triangles * 3),
  };
}

/** Fetch an asset once; resolves null when it is unavailable so callers fall back to the drafted shape. */
export function loadReferenceModel(id: ReferenceModelId, url?: string): Promise<ReferenceTee | null> {
  const ready = models[id];
  if (ready) return Promise.resolve(ready);
  pending[id] ??= (async () => {
    try {
      const base = (import.meta.env?.BASE_URL ?? '/').replace(/\/?$/, '/');
      const res = await fetch(url ?? `${base}models/${FILES[id]}`);
      if (!res.ok) return null;
      const model = parseReferenceTee(await res.arrayBuffer());
      models[id] = model;
      return model;
    } catch {
      return null;
    } finally {
      delete pending[id];
    }
  })();
  return pending[id]!;
}

export function loadReferenceTee(url?: string): Promise<ReferenceTee | null> { return loadReferenceModel('tee', url); }
export function loadReferenceHoodie(url?: string): Promise<ReferenceTee | null> { return loadReferenceModel('hoodie', url); }
export function loadReferenceSweatshirt(url?: string): Promise<ReferenceTee | null> { return loadReferenceModel('sweatshirt', url); }

export interface ReferenceTeeBuild {
  /** Body and collar. */
  geometry: THREE.BufferGeometry;
  /** Neck label, shares the vertex buffers. */
  label: THREE.BufferGeometry | null;
  /** Zipper tape and teeth (zip variant only). */
  zipTape: THREE.BufferGeometry | null;
  zipTeeth: THREE.BufferGeometry | null;
  surfaces: { panel: (typeof REFERENCE_PANELS)[number] & string; px: Float32Array; py: Float32Array; tris: number[] }[];
}

/**
 * Scaled copy of the reference mesh. `sx` scales width and depth, `sy` height; `shade` bakes the
 * vertex colour (lighting falloff and fold occlusion) from the final normal.
 */
export function buildReferenceGeometry(ref: ReferenceTee, sx: number, sy: number, shade: (n: THREE.Vector3) => number, zip = false): ReferenceTeeBuild {
  const n = ref.count;
  const position = new Float32Array(n * 3);
  const normal = new Float32Array(n * 3);
  const px = new Float32Array(n);
  const py = new Float32Array(n);
  const tmp = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    position[i * 3] = ref.position[i * 3] * sx;
    position[i * 3 + 1] = ref.position[i * 3 + 1] * sy;
    position[i * 3 + 2] = ref.position[i * 3 + 2] * sx;
    // normals transform with the inverse scale
    tmp.set(ref.normal[i * 4] / sx, ref.normal[i * 4 + 1] / sy, ref.normal[i * 4 + 2] / sx).normalize();
    normal.set([tmp.x, tmp.y, tmp.z], i * 3);
    const panel = ref.panel[i];
    // sleeves run along both axes, so they take the mean scale; the rib collar keeps its strip height
    const kx = sx, ky = panel === 1 || panel === 2 ? sy : panel >= 5 ? 1 : (sx + sy) / 2;
    px[i] = ref.px[i] * kx;
    py[i] = ref.py[i] * ky;
  }
  // Fold occlusion: a vertex that sits below the average of its neighbours lies in a valley.
  const smooth = new Float32Array(n * 3);
  const sum = new Float32Array(n * 3);
  const deg = new Uint16Array(n);
  for (let t = 0; t < ref.index.length; t += 3) {
    const a = ref.index[t], b = ref.index[t + 1], c = ref.index[t + 2];
    for (const [u, v] of [[a, b], [b, c], [c, a]]) {
      for (let d = 0; d < 3; d++) { sum[u * 3 + d] += position[v * 3 + d]; sum[v * 3 + d] += position[u * 3 + d]; }
      deg[u]++; deg[v]++;
    }
  }
  for (let i = 0; i < n; i++) for (let d = 0; d < 3; d++) smooth[i * 3 + d] = deg[i] ? sum[i * 3 + d] / deg[i] : position[i * 3 + d];
  const color = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    tmp.set(normal[i * 3], normal[i * 3 + 1], normal[i * 3 + 2]);
    const valley = (smooth[i * 3] - position[i * 3]) * tmp.x + (smooth[i * 3 + 1] - position[i * 3 + 1]) * tmp.y + (smooth[i * 3 + 2] - position[i * 3 + 2]) * tmp.z;
    // positive: below the neighbours' average (a valley); the outer side of a ridge is slightly lit
    const ao = 1 - THREE.MathUtils.clamp(valley / 0.0022, -0.25, 1) * 0.3;
    const s = shade(tmp) * ao;
    color.set([s, s, s, 1], i * 4);
  }
  const body: number[] = [];
  const label: number[] = [];
  const tape: number[] = [];
  const teeth: number[] = [];
  const bucket = new Map<number, number[]>();
  for (let t = 0; t < ref.index.length; t += 3) {
    const a = ref.index[t], b = ref.index[t + 1], c = ref.index[t + 2];
    const part = ref.part[a];
    if (part === 3 || part === 5) { if (zip) (part === 3 ? tape : teeth).push(a, b, c); continue; }
    if (part === 4 && zip) continue; // the zipper closes the opening instead of the bridge
    (part === 2 ? label : body).push(a, b, c);
    const panel = ref.panel[a];
    if (panel && panel === ref.panel[b] && panel === ref.panel[c]) {
      const list = bucket.get(panel) ?? [];
      list.push(a, b, c);
      bucket.set(panel, list);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(ref.uv, 2));
  geometry.setAttribute('color', new THREE.BufferAttribute(color, 4));
  geometry.setIndex(new THREE.BufferAttribute(Uint32Array.from(body), 1));
  geometry.computeBoundingSphere();
  let labelGeo: THREE.BufferGeometry | null = null;
  if (label.length) {
    labelGeo = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'uv'] as const) labelGeo.setAttribute(name, geometry.getAttribute(name));
    labelGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 4).fill(1), 4));
    labelGeo.setIndex(new THREE.BufferAttribute(Uint32Array.from(label), 1));
  }
  const sub = (list: number[]) => {
    if (!list.length) return null;
    const g = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'uv'] as const) g.setAttribute(name, geometry.getAttribute(name));
    g.setIndex(new THREE.BufferAttribute(Uint32Array.from(list), 1));
    return g;
  };
  const surfaces = [...bucket.entries()].map(([panel, tris]) => ({ panel: REFERENCE_PANELS[panel] as never, px, py, tris }));
  return { geometry, label: labelGeo, zipTape: sub(tape), zipTeeth: sub(teeth), surfaces };
}
