import * as THREE from 'three';

export interface WrinklePanel {
  geometry: THREE.BufferGeometry;
  /** Drafting-frame position (mm) of every vertex; used to give the excess cloth a direction. */
  draft: { x: number; y: number }[];
  /** Coincident closed-edge vertices (side and shoulder seams) are joined to the other layer. */
  sewn: (vertex: number) => boolean;
  /** Vertices that stay where they are, e.g. the neckline braced by its rib band. */
  pinned?: (vertex: number) => boolean;
}

export interface WrinkleOptions {
  /**
   * Extra cloth along an edge, as a fraction of its length (0.03 = 3 % more fabric than the
   * form it hangs on). `dir` is the unit edge direction in the drafting frame.
   */
  excess: (mid: { x: number; y: number }, dir: { x: number; y: number }, panel: number) => number;
  /** Largest distance a vertex may leave the base surface, in metres. */
  maxOffset?: number;
  iterations?: number;
}

/** Scales the caller's surplus: the stretch solver only buckles part of what it is given. */
const EXCESS_GAIN = 2.6;

const hash = (n: number) => {
  const h = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return h - Math.floor(h);
};

/**
 * Compression buckling. The panels already hold the catalogue shape; this gives each edge a
 * little more fabric than that shape can contain and lets the surplus buckle out of the surface.
 * Stretch constraints keep edge lengths, a tangential spring keeps every vertex over its place on
 * the form (so the silhouette is unchanged) and a smoothing pass on the normal offset sets the
 * fold wavelength. Folds therefore appear where there is surplus cloth and run across the
 * direction it is compressed in, as in real cloth. Deterministic: the only seed is a hash of the
 * vertex index.
 */
export function relaxWrinkles(panels: WrinklePanel[], options: WrinkleOptions) {
  const offsets: number[] = [];
  let count = 0;
  for (const p of panels) { offsets.push(count); count += p.geometry.getAttribute('position').count; }
  const base = new Float64Array(count * 3);
  const normal = new Float64Array(count * 3);
  const owner = new Int32Array(count);
  panels.forEach((p, k) => {
    p.geometry.computeVertexNormals();
    base.set(p.geometry.getAttribute('position').array, offsets[k] * 3);
    normal.set(p.geometry.getAttribute('normal').array, offsets[k] * 3);
    owner.fill(k, offsets[k], offsets[k] + p.geometry.getAttribute('position').count);
  });
  const pos = base.slice();
  const held = new Uint8Array(count);

  const edges: number[] = [];
  const rest: number[] = [];
  const neighbours: Set<number>[] = Array.from({ length: count }, () => new Set<number>());
  const link = (a: number, b: number) => { neighbours[a].add(b); neighbours[b].add(a); };
  const seen = new Set<number>();
  const joined = new Map<string, number>();
  panels.forEach((panel, k) => {
    const o = offsets[k];
    const index = panel.geometry.index!;
    for (let t = 0; t < index.count; t += 3) {
      for (let e = 0; e < 3; e++) {
        const a = o + index.getX(t + e), b = o + index.getX(t + (e + 1) % 3);
        const key = a < b ? a * count + b : b * count + a;
        if (seen.has(key)) continue;
        seen.add(key);
        const dx = base[b * 3] - base[a * 3], dy = base[b * 3 + 1] - base[a * 3 + 1], dz = base[b * 3 + 2] - base[a * 3 + 2];
        const length = Math.hypot(dx, dy, dz);
        const da = panel.draft[a - o], db = panel.draft[b - o];
        const ex = db.x - da.x, ey = db.y - da.y, el = Math.hypot(ex, ey) || 1;
        const extra = options.excess({ x: (da.x + db.x) / 2, y: (da.y + db.y) / 2 }, { x: ex / el, y: ey / el }, k);
        edges.push(a, b);
        rest.push(length * (1 + Math.max(0, extra) * EXCESS_GAIN));
        link(a, b);
      }
    }
    for (let i = 0; i < panel.draft.length; i++) {
      const v = o + i;
      if (panel.pinned?.(i)) held[v] = 1;
      if (panel.sewn(i)) {
        const key = `${Math.round(base[v * 3] * 1e6)}:${Math.round(base[v * 3 + 1] * 1e6)}`;
        const other = joined.get(key);
        if (other === undefined) joined.set(key, v);
        else { edges.push(other, v); rest.push(0); link(other, v); }
      }
    }
  });
  // Seam vertices of both layers stay on the seam line: they are shared, not free to billow.
  for (const v of joined.values()) held[v] = 1;

  const maxOffset = options.maxOffset ?? 0.014;
  // Seed: a tiny deterministic push along the normal decides which way each fold bulges.
  for (let v = 0; v < count; v++) {
    if (held[v]) continue;
    const s = (hash(v) - 0.5) * 0.0016;
    for (let d = 0; d < 3; d++) pos[v * 3 + d] += normal[v * 3 + d] * s;
  }
  const ids = Uint32Array.from(edges);
  const rl = Float64Array.from(rest);
  const adjacency = neighbours.map((s) => Uint32Array.from(s));
  const offset = new Float64Array(count);
  const smooth = new Float64Array(count);
  const lap = new Float64Array(count);
  const iterations = options.iterations ?? 170;
  // weak tangential spring: the silhouette holds, yet the surplus is free to buckle
  const spring = 0.01;
  // bi-harmonic damping strength and sweeps: sets the fold wavelength (about 6 cm)
  const blend = 0.22;
  const passes = 2;
  for (let it = 0; it < iterations; it++) {
    for (let e = 0; e < rl.length; e++) {
      const a = ids[e * 2], b = ids[e * 2 + 1];
      const wa = held[a] ? 0 : 1, wb = held[b] ? 0 : 1;
      const w = wa + wb;
      if (!w || rl[e] === 0) {
        if (w && rl[e] === 0) { /* seam joins are held, nothing to move */ }
        continue;
      }
      const ai = a * 3, bi = b * 3;
      const dx = pos[bi] - pos[ai], dy = pos[bi + 1] - pos[ai + 1], dz = pos[bi + 2] - pos[ai + 2];
      const length = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (length < 1e-10) continue;
      const c = (length - rl[e]) / length / w;
      pos[ai] += dx * c * wa; pos[ai + 1] += dy * c * wa; pos[ai + 2] += dz * c * wa;
      pos[bi] -= dx * c * wb; pos[bi + 1] -= dy * c * wb; pos[bi + 2] -= dz * c * wb;
    }
    for (let v = 0; v < count; v++) {
      const i = v * 3;
      if (held[v]) continue;
      // Tangential spring: slide back over the base position, but let the normal offset grow.
      const rx = base[i] - pos[i], ry = base[i + 1] - pos[i + 1], rz = base[i + 2] - pos[i + 2];
      const along = rx * normal[i] + ry * normal[i + 1] + rz * normal[i + 2];
      pos[i] += (rx - normal[i] * along) * spring;
      pos[i + 1] += (ry - normal[i + 1] * along) * spring;
      pos[i + 2] += (rz - normal[i + 2] * along) * spring;
      offset[v] = (pos[i] - base[i]) * normal[i] + (pos[i + 1] - base[i + 1]) * normal[i + 1] + (pos[i + 2] - base[i + 2]) * normal[i + 2];
    }
    // Bending: a bi-harmonic damping of the normal offset (Laplacian of the Laplacian). Short
    // wavelengths are damped hard, long ones hardly at all, so compression buckles into broad folds
    // instead of fine crumples; the wavelength is set by `blend` (higher = broader folds).
    for (let pass = 0; pass < passes; pass++) {
      for (let v = 0; v < count; v++) {
        const n = adjacency[v];
        let sum = 0;
        for (let j = 0; j < n.length; j++) sum += offset[n[j]];
        lap[v] = n.length ? sum / n.length - offset[v] : 0;
      }
      for (let v = 0; v < count; v++) {
        const n = adjacency[v];
        let sum = 0;
        for (let j = 0; j < n.length; j++) sum += lap[n[j]];
        smooth[v] = n.length ? sum / n.length - lap[v] : 0;
      }
      for (let v = 0; v < count; v++) if (!held[v]) offset[v] -= smooth[v] * blend;
    }
    for (let v = 0; v < count; v++) {
      if (held[v]) continue;
      const i = v * 3;
      const target = THREE.MathUtils.clamp(offset[v], -maxOffset, maxOffset);
      // `offset` was the pre-smoothing offset in `pos`; move the vertex to the smoothed one
      const current = (pos[i] - base[i]) * normal[i] + (pos[i + 1] - base[i + 1]) * normal[i + 1] + (pos[i + 2] - base[i + 2]) * normal[i + 2];
      const d = target - current;
      pos[i] += normal[i] * d; pos[i + 1] += normal[i + 1] * d; pos[i + 2] += normal[i + 2] * d;
      offset[v] = target;
    }
  }

  // Valleys (below their neighbours) get a little baked occlusion, ridges stay clean.
  const cavity = new Float64Array(count);
  for (let v = 0; v < count; v++) {
    const n = adjacency[v];
    let sum = 0;
    for (let j = 0; j < n.length; j++) sum += offset[n[j]];
    cavity[v] = n.length ? sum / n.length - offset[v] : 0;
  }
  panels.forEach((panel, k) => {
    const attr = panel.geometry.getAttribute('position') as THREE.BufferAttribute;
    const colors = panel.geometry.getAttribute('color') as THREE.BufferAttribute | undefined;
    for (let i = 0; i < attr.count; i++) {
      const v = offsets[k] + i;
      attr.setXYZ(i, pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]);
      if (colors) {
        const ao = 1 - THREE.MathUtils.clamp(cavity[v] / 0.0035, 0, 1) * 0.28 + THREE.MathUtils.clamp(-cavity[v] / 0.0035, 0, 1) * 0.04;
        colors.setXYZW(i, colors.getX(i) * ao, colors.getY(i) * ao, colors.getZ(i) * ao, 1);
      }
    }
    attr.needsUpdate = true;
    if (colors) colors.needsUpdate = true;
    panel.geometry.computeVertexNormals();
    panel.geometry.computeBoundingSphere();
  });

  // Same compact kernel as the hanger settle: trims and stitches follow the cloth smoothly.
  const cell = 0.025;
  const grid = new Map<string, number[]>();
  const key = (x: number, y: number, z: number) => `${x}:${y}:${z}`;
  for (let v = 0; v < count; v++) {
    const k = key(Math.floor(base[v * 3] / cell), Math.floor(base[v * 3 + 1] / cell), Math.floor(base[v * 3 + 2] / cell));
    const bucket = grid.get(k) ?? [];
    bucket.push(v); grid.set(k, bucket);
  }
  const h2 = 0.022 * 0.022;
  const displacement = (point: THREE.Vector3) => {
    const cx = Math.floor(point.x / cell), cy = Math.floor(point.y / cell), cz = Math.floor(point.z / cell);
    const out = new THREE.Vector3();
    let sum = 0;
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
      for (const v of grid.get(key(cx + x, cy + y, cz + z)) ?? []) {
        const i = v * 3;
        const d = (point.x - base[i]) ** 2 + (point.y - base[i + 1]) ** 2 + (point.z - base[i + 2]) ** 2;
        if (d >= h2) continue;
        const w = (1 - d / h2) ** 2;
        out.x += (pos[i] - base[i]) * w; out.y += (pos[i + 1] - base[i + 1]) * w; out.z += (pos[i + 2] - base[i + 2]) * w;
        sum += w;
      }
    }
    return sum ? out.divideScalar(sum) : out;
  };
  void owner;
  let peak = 0;
  for (let v = 0; v < count; v++) peak = Math.max(peak, Math.abs(offset[v]));
  return { displacement, particles: count, constraints: rl.length, peak };
}
