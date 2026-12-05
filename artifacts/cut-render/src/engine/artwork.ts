/**
 * Print artwork (images and text) placed on garment panels.
 *
 * Layers live in the panel's drafting frame: millimetres, y down, the same
 * coordinates the pattern piece is drafted in (see apparel.ts). The same
 * layer data drives the 2D design board, the marker / exports and the 3D
 * overlay textures, so the print lands in the same spot everywhere.
 */
import * as THREE from 'three';
import type { Bounds, Point } from './types';

export type PanelId = 'front' | 'back' | 'sleeveL' | 'sleeveR' | 'neckF' | 'neckB';

export const PANEL_IDS: PanelId[] = ['front', 'back', 'sleeveL', 'sleeveR', 'neckF', 'neckB'];

export interface ArtworkLayer {
  id: string;
  kind: 'image' | 'text';
  name: string;
  panel: PanelId;
  visible: boolean;
  /** centre of the layer in the panel drafting frame (mm) */
  x: number;
  y: number;
  /** degrees, clockwise on screen */
  rotation: number;
  opacity: number;
  /** image width in mm (height = width * aspect) */
  width: number;
  /** stored object path, e.g. /objects/uploads/<uuid> */
  src?: string;
  /** image height / width */
  aspect?: number;
  /** mirror left-right (applies to images and text) */
  mirror?: boolean;
  /** image adjustments, applied before the print is drawn or exported */
  invert?: boolean;
  /** hue rotation in degrees (-180..180) */
  hue?: number;
  /** saturation multiplier (0..2, 1 = unchanged) */
  saturation?: number;
  /** recolour every opaque pixel with this colour (#rrggbb) */
  fill?: string;
  /** convert to a dot raster, like a screen print */
  halftone?: boolean;
  text?: string;
  font?: string;
  /** text size (font size) in mm */
  size?: number;
  color?: string;
  bold?: boolean;
  italic?: boolean;
}

export interface PrintPanel {
  id: PanelId;
  name: string;
  /** seam line (finished edge) in the drafting frame */
  seam: Point[];
  /** cut line including seam allowance */
  cut: Point[];
  bounds: Bounds;
  /** good default position for new artwork */
  anchor: Point;
  /** typical print width for this panel (mm) */
  printWidth: number;
  /** named placements shown as quick presets */
  presets: { id: string; label: string; x: number; y: number; width: number }[];
}

export const ARTWORK_FONTS: { family: string; label: string }[] = [
  { family: 'Instrument Sans', label: 'Instrument Sans' },
  { family: 'Bricolage Grotesque', label: 'Bricolage' },
  { family: 'Anton', label: 'Anton' },
  { family: 'Bebas Neue', label: 'Bebas Neue' },
  { family: 'Oswald', label: 'Oswald' },
  { family: 'Rubik Mono One', label: 'Rubik Mono' },
  { family: 'Playfair Display', label: 'Playfair' },
  { family: 'Permanent Marker', label: 'Marker' },
  { family: 'Pacifico', label: 'Pacifico' },
  { family: 'JetBrains Mono', label: 'Mono' },
];

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const finite = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** Validate artwork loaded from the database. Unknown fields are dropped. */
export function sanitizeArtwork(value: unknown): ArtworkLayer[] {
  if (!Array.isArray(value)) return [];
  const out: ArtworkLayer[] = [];
  for (const raw of value.slice(0, 60)) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const kind = r.kind === 'text' ? 'text' : r.kind === 'image' ? 'image' : null;
    if (!kind) continue;
    const panel = PANEL_IDS.includes(r.panel as PanelId) ? (r.panel as PanelId) : 'front';
    const layer: ArtworkLayer = {
      id: typeof r.id === 'string' && r.id ? r.id.slice(0, 40) : Math.random().toString(36).slice(2, 10),
      kind,
      name: typeof r.name === 'string' ? r.name.slice(0, 80) : kind === 'text' ? 'Text' : 'Obrázok',
      panel,
      visible: r.visible !== false,
      x: clamp(finite(r.x, 0), -2000, 2000),
      y: clamp(finite(r.y, 200), -2000, 2000),
      rotation: clamp(finite(r.rotation, 0), -360, 360),
      opacity: clamp(finite(r.opacity, 1), 0, 1),
      width: clamp(finite(r.width, 200), 5, 2000),
    };
    if (r.mirror === true) layer.mirror = true;
    if (kind === 'image') {
      if (typeof r.src !== 'string' || !r.src.startsWith('/objects/')) continue;
      layer.src = r.src;
      layer.aspect = clamp(finite(r.aspect, 1), 0.02, 50);
      if (r.invert === true) layer.invert = true;
      if (r.halftone === true) layer.halftone = true;
      const hue = clamp(finite(r.hue, 0), -180, 180);
      if (hue) layer.hue = hue;
      const sat = clamp(finite(r.saturation, 1), 0, 2);
      if (sat !== 1) layer.saturation = sat;
      if (typeof r.fill === 'string' && /^#[0-9a-f]{6}$/i.test(r.fill)) layer.fill = r.fill;
    } else {
      layer.text = typeof r.text === 'string' ? r.text.slice(0, 400) : 'Text';
      layer.font = ARTWORK_FONTS.some((f) => f.family === r.font) ? (r.font as string) : ARTWORK_FONTS[0].family;
      layer.size = clamp(finite(r.size, 40), 3, 600);
      layer.color = typeof r.color === 'string' && /^#[0-9a-f]{6}$/i.test(r.color) ? r.color : '#111111';
      layer.bold = r.bold === true;
      layer.italic = r.italic === true;
    }
    out.push(layer);
  }
  return out;
}

export function newLayerId(): string {
  return Math.random().toString(36).slice(2, 10);
}

// ---------------------------------------------------------------------------
// Assets: images and fonts load asynchronously; listeners re-render on arrival.
// ---------------------------------------------------------------------------

const BASE = (import.meta.env.BASE_URL ?? '/').replace(/\/?$/, '/');

/** Same-origin URL that serves an uploaded object (keeps canvases untainted). */
export function artworkUrl(src: string): string {
  return `${BASE}api/storage${src}`;
}

type ImgEntry = { img: HTMLImageElement; state: 'loading' | 'ready' | 'error' };
const images = new Map<string, ImgEntry>();
const listeners = new Set<() => void>();
let emitQueued = false;

function emit() {
  if (emitQueued) return;
  emitQueued = true;
  queueMicrotask(() => {
    emitQueued = false;
    for (const l of listeners) l();
  });
}

/** Subscribe to "an image or font finished loading". */
export function onArtworkAssets(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Loaded image for a stored object path, or null while it is still loading. */
export function getArtworkImage(src: string): HTMLImageElement | null {
  let e = images.get(src);
  if (!e) {
    const img = new Image();
    img.decoding = 'async';
    e = { img, state: 'loading' };
    images.set(src, e);
    const entry = e;
    img.onload = () => {
      entry.state = 'ready';
      emit();
    };
    img.onerror = () => {
      entry.state = 'error';
      emit();
    };
    img.src = artworkUrl(src);
  }
  return e.state === 'ready' ? e.img : null;
}

/** Best URL to show an image right now (local copy of a fresh upload, else the server URL). */
export function artworkHref(src: string): string {
  const e = images.get(src);
  return e && e.state === 'ready' ? e.img.src : artworkUrl(src);
}

/** Wait until every image and font used by the layers has loaded (or failed). */
export async function loadArtworkAssets(layers: ArtworkLayer[]): Promise<void> {
  ensureArtworkFonts(layers);
  const waits: Promise<unknown>[] = [];
  for (const l of layers) {
    if (l.kind === 'image' && l.src) {
      getArtworkImage(l.src);
      const e = images.get(l.src)!;
      if (e.state === 'loading') {
        waits.push(
          new Promise((r) => {
            e.img.addEventListener('load', r, { once: true });
            e.img.addEventListener('error', r, { once: true });
          }),
        );
      }
    } else if (l.kind === 'text' && typeof document !== 'undefined' && document.fonts) {
      waits.push(document.fonts.load(fontSpec(l), l.text || 'Aa').catch(() => undefined));
    }
  }
  await Promise.all(waits);
}

/** Data URL of a stored image, for self-contained SVG exports. */
export async function artworkDataUrl(src: string): Promise<string> {
  const res = await fetch(artworkHref(src));
  if (!res.ok) throw new Error('Obrázok potlače sa nepodarilo načítať.');
  const blob = await res.blob();
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('Obrázok potlače sa nepodarilo načítať.'));
    r.readAsDataURL(blob);
  });
}

export function artworkImageFailed(src: string): boolean {
  return images.get(src)?.state === 'error';
}

/** Register a just-uploaded image (local object URL) so it shows without a round trip. */
export function primeArtworkImage(src: string, img: HTMLImageElement): void {
  images.set(src, { img, state: 'ready' });
  emit();
}

const fontState = new Map<string, 'loading' | 'ready'>();

function fontSpec(l: ArtworkLayer, px = 64): string {
  return `${l.italic ? 'italic ' : ''}${l.bold ? 700 : 400} ${px}px "${l.font ?? ARTWORK_FONTS[0].family}"`;
}

/** Start loading every web font used by text layers; emits when one arrives. */
export function ensureArtworkFonts(layers: ArtworkLayer[]): void {
  if (typeof document === 'undefined' || !document.fonts) return;
  for (const l of layers) {
    if (l.kind !== 'text') continue;
    const key = fontSpec(l);
    if (fontState.has(key)) continue;
    fontState.set(key, 'loading');
    document.fonts
      .load(key, l.text || 'Aa')
      .then(() => {
        fontState.set(key, 'ready');
        emit();
      })
      .catch(() => fontState.set(key, 'ready'));
  }
}

// ---------------------------------------------------------------------------
// Geometry of a layer
// ---------------------------------------------------------------------------

let measureCtx: CanvasRenderingContext2D | null = null;
const LINE_HEIGHT = 1.12;

function textLines(l: ArtworkLayer): string[] {
  return (l.text ?? '').split('\n');
}

/** Width/height (mm) of the layer before rotation. */
export function layerSize(l: ArtworkLayer): { w: number; h: number } {
  if (l.kind === 'image') return { w: l.width, h: l.width * (l.aspect ?? 1) };
  const size = l.size ?? 40;
  const lines = textLines(l);
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  let w = 0;
  if (measureCtx) {
    measureCtx.font = fontSpec(l, 100);
    for (const line of lines) w = Math.max(w, measureCtx.measureText(line).width / 100);
  } else {
    w = Math.max(...lines.map((s) => s.length)) * 0.6;
  }
  return { w: Math.max(w * size, size * 0.3), h: lines.length * size * LINE_HEIGHT };
}

/** Four corners of the (rotated) layer box in panel coordinates. */
export function layerCorners(l: ArtworkLayer): Point[] {
  const { w, h } = layerSize(l);
  const a = (l.rotation * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [
    [-w / 2, -h / 2],
    [w / 2, -h / 2],
    [w / 2, h / 2],
    [-w / 2, h / 2],
  ].map(([x, y]) => ({ x: l.x + x * c - y * s, y: l.y + x * s + y * c }));
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function tracePoly(ctx: CanvasRenderingContext2D, pts: Point[]) {
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath();
}


// ---------------------------------------------------------------------------
// Image adjustments (invert, hue, saturation, fill colour, halftone)
// ---------------------------------------------------------------------------

/** True when the layer needs its pixels reprocessed before it is drawn. */
export function hasImageAdjust(l: ArtworkLayer): boolean {
  return l.kind === 'image' && !!(l.invert || l.halftone || l.fill || l.hue || (l.saturation !== undefined && l.saturation !== 1));
}

const ADJUST_LIMIT = 1536;
const adjusted = new Map<string, HTMLCanvasElement>();

function adjustKey(l: ArtworkLayer): string {
  return [l.src, l.invert ? 1 : 0, l.hue ?? 0, l.saturation ?? 1, l.fill ?? '', l.halftone ? 1 : 0].join('|');
}

/** Pixel-processed copy of the layer's image (cached), or null while the image is loading. */
export function adjustedImage(l: ArtworkLayer): HTMLCanvasElement | HTMLImageElement | null {
  if (!l.src) return null;
  const img = getArtworkImage(l.src);
  if (!img) return null;
  if (!hasImageAdjust(l)) return img;
  const key = adjustKey(l);
  const hit = adjusted.get(key);
  if (hit) {
    adjusted.delete(key);
    adjusted.set(key, hit);
    return hit;
  }
  const k = Math.min(1, ADJUST_LIMIT / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
  const w = Math.max(1, Math.round((img.naturalWidth || 1) * k));
  const h = Math.max(1, Math.round((img.naturalHeight || 1) * k));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return img;
  ctx.drawImage(img, 0, 0, w, h);
  let data: ImageData;
  try {
    data = ctx.getImageData(0, 0, w, h);
  } catch {
    return img; // tainted canvas: show the original rather than nothing
  }
  const px = data.data;
  const fill = l.fill ? [parseInt(l.fill.slice(1, 3), 16), parseInt(l.fill.slice(3, 5), 16), parseInt(l.fill.slice(5, 7), 16)] : null;
  const sat = l.saturation ?? 1;
  const a = ((l.hue ?? 0) * Math.PI) / 180;
  const cs = Math.cos(a), sn = Math.sin(a);
  // saturation first, then hue rotation (same luminance weights as the CSS filters)
  const S = [
    0.213 + 0.787 * sat, 0.715 - 0.715 * sat, 0.072 - 0.072 * sat,
    0.213 - 0.213 * sat, 0.715 + 0.285 * sat, 0.072 - 0.072 * sat,
    0.213 - 0.213 * sat, 0.715 - 0.715 * sat, 0.072 + 0.928 * sat,
  ];
  const Hm = [
    0.213 + cs * 0.787 - sn * 0.213, 0.715 - cs * 0.715 - sn * 0.715, 0.072 - cs * 0.072 + sn * 0.928,
    0.213 - cs * 0.213 + sn * 0.143, 0.715 + cs * 0.285 + sn * 0.14, 0.072 - cs * 0.072 - sn * 0.283,
    0.213 - cs * 0.213 - sn * 0.787, 0.715 - cs * 0.715 + sn * 0.715, 0.072 + cs * 0.928 + sn * 0.072,
  ];
  const M: number[] = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) M.push(Hm[r * 3] * S[c] + Hm[r * 3 + 1] * S[3 + c] + Hm[r * 3 + 2] * S[6 + c]);
  const clamp255 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);
  for (let i = 0; i < px.length; i += 4) {
    if (fill) {
      px[i] = fill[0]; px[i + 1] = fill[1]; px[i + 2] = fill[2];
      continue;
    }
    let r = px[i], g = px[i + 1], b = px[i + 2];
    if (l.invert) { r = 255 - r; g = 255 - g; b = 255 - b; }
    px[i] = clamp255(M[0] * r + M[1] * g + M[2] * b);
    px[i + 1] = clamp255(M[3] * r + M[4] * g + M[5] * b);
    px[i + 2] = clamp255(M[6] * r + M[7] * g + M[8] * b);
  }
  ctx.putImageData(data, 0, 0);
  let out = canvas;
  if (l.halftone) {
    const cell = Math.max(5, Math.round(Math.max(w, h) / 80));
    const dots = document.createElement('canvas');
    dots.width = w;
    dots.height = h;
    const dctx = dots.getContext('2d');
    if (dctx) {
      for (let cy = 0; cy < h; cy += cell) for (let cx = 0; cx < w; cx += cell) {
        let ar = 0, ag = 0, ab = 0, aa = 0, n = 0;
        const x1 = Math.min(w, cx + cell), y1 = Math.min(h, cy + cell);
        for (let y = cy; y < y1; y++) for (let x = cx; x < x1; x++) {
          const i = (y * w + x) * 4;
          const al = px[i + 3] / 255;
          ar += px[i] * al; ag += px[i + 1] * al; ab += px[i + 2] * al; aa += al; n++;
        }
        if (aa < 0.02 * n) continue;
        const lum = (0.2126 * ar + 0.7152 * ag + 0.0722 * ab) / (255 * aa);
        // brighter, more opaque cells get bigger dots
        const cover = Math.min(1, (aa / n) * (0.25 + 0.75 * lum));
        const radius = (cell * 0.72) * Math.sqrt(cover);
        if (radius < 0.4) continue;
        dctx.fillStyle = `rgb(${Math.round(ar / aa)},${Math.round(ag / aa)},${Math.round(ab / aa)})`;
        dctx.beginPath();
        dctx.arc(cx + cell / 2, cy + cell / 2, radius, 0, Math.PI * 2);
        dctx.fill();
      }
      out = dots;
    }
  }
  adjusted.set(key, out);
  if (adjusted.size > 12) adjusted.delete(adjusted.keys().next().value!);
  return out;
}

/**
 * Draw the panel's visible layers onto a canvas whose current transform maps
 * panel millimetres to pixels. Optionally clipped to a polygon (panel frame).
 */
export function drawArtwork(ctx: CanvasRenderingContext2D, layers: ArtworkLayer[], panel: PanelId, clip?: Point[]): void {
  const list = layers.filter((l) => l.visible && l.panel === panel);
  if (!list.length) return;
  ctx.save();
  if (clip && clip.length > 2) {
    tracePoly(ctx, clip);
    ctx.clip();
  }
  for (const l of list) {
    ctx.save();
    ctx.translate(l.x, l.y);
    ctx.rotate((l.rotation * Math.PI) / 180);
    if (l.mirror) ctx.scale(-1, 1);
    ctx.globalAlpha = l.opacity;
    if (l.kind === 'image' && l.src) {
      const img = adjustedImage(l);
      const w = l.width;
      const h = w * (l.aspect ?? 1);
      if (img) ctx.drawImage(img, -w / 2, -h / 2, w, h);
    } else if (l.kind === 'text') {
      const size = l.size ?? 40;
      // canvas fonts misbehave at tiny pixel sizes: draw at 100px and scale down
      const k = size / 100;
      ctx.scale(k, k);
      ctx.font = fontSpec(l, 100);
      ctx.fillStyle = l.color ?? '#111';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const lines = textLines(l);
      const lh = 100 * LINE_HEIGHT;
      lines.forEach((line, i) => ctx.fillText(line, 0, (i - (lines.length - 1) / 2) * lh));
    }
    ctx.restore();
  }
  ctx.restore();
}

const fx = (n: number) => (Math.round(n * 100) / 100).toString();

function escapeXml(s: string): string {
  return s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!);
}

/** SVG markup (panel frame, mm) for the panel's visible layers. */
export function artworkSvg(layers: ArtworkLayer[], panel: PanelId, href: (src: string) => string = artworkUrl): string {
  const out: string[] = [];
  for (const l of layers) {
    if (!l.visible || l.panel !== panel) continue;
    const tr = `translate(${fx(l.x)} ${fx(l.y)})${l.rotation ? ` rotate(${fx(l.rotation)})` : ''}${l.mirror ? ' scale(-1 1)' : ''}`;
    const op = l.opacity < 1 ? ` opacity="${fx(l.opacity)}"` : '';
    if (l.kind === 'image' && l.src) {
      const w = l.width;
      const h = w * (l.aspect ?? 1);
      // adjusted images are embedded as the processed pixels so every export matches the 3D view
      const processed = hasImageAdjust(l) ? adjustedImage(l) : null;
      const source = processed instanceof HTMLCanvasElement ? processed.toDataURL('image/png') : href(l.src);
      out.push(`<image transform="${tr}"${op} x="${fx(-w / 2)}" y="${fx(-h / 2)}" width="${fx(w)}" height="${fx(h)}" preserveAspectRatio="none" href="${escapeXml(source)}"/>`);
    } else if (l.kind === 'text') {
      const size = l.size ?? 40;
      const lines = textLines(l);
      const lh = size * LINE_HEIGHT;
      const spans = lines
        .map((line, i) => `<tspan x="0" y="${fx((i - (lines.length - 1) / 2) * lh)}">${escapeXml(line) || ' '}</tspan>`)
        .join('');
      out.push(
        `<text transform="${tr}"${op} font-family="'${escapeXml(l.font ?? ARTWORK_FONTS[0].family)}', sans-serif" font-size="${fx(size)}" font-weight="${l.bold ? 700 : 400}"${l.italic ? ' font-style="italic"' : ''} fill="${l.color ?? '#111'}" text-anchor="middle" dominant-baseline="central">${spans}</text>`,
      );
    }
  }
  return out.join('');
}

// ---------------------------------------------------------------------------
// 3D print textures
// ---------------------------------------------------------------------------

export interface PanelTexture {
  panel: PanelId;
  texture: THREE.CanvasTexture;
  bounds: Bounds;
  /** Redraw the texture; returns true when the panel shows any artwork. */
  redraw(layers: ArtworkLayer[]): boolean;
}

/** A transparent canvas texture covering `bounds` (panel mm), clipped to the seam line. */
export function createPanelTexture(panel: PanelId, bounds: Bounds, clip: Point[]): PanelTexture {
  const w = bounds.maxX - bounds.minX;
  const h = bounds.maxY - bounds.minY;
  const k = Math.min(4, 2048 / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(8, Math.round(w * k));
  canvas.height = Math.max(8, Math.round(h * k));
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.anisotropy = 8;
  const ctx = canvas.getContext('2d')!;
  return {
    panel,
    texture,
    bounds,
    redraw(layers) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const any = layers.some((l) => l.visible && l.panel === panel);
      if (any) {
        ctx.setTransform(canvas.width / w, 0, 0, canvas.height / h, (-bounds.minX * canvas.width) / w, (-bounds.minY * canvas.height) / h);
        drawArtwork(ctx, layers, panel, clip);
      }
      texture.needsUpdate = true;
      return any;
    },
  };
}

/** Material for printed ink sitting on top of the fabric. */
export function createInkMaterial(texture: THREE.Texture): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    map: texture,
    transparent: true,
    alphaTest: 0.02,
    depthWrite: false,
    roughness: 0.62,
    metalness: 0,
    sheen: 0.25,
    sheenRoughness: 0.8,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}
