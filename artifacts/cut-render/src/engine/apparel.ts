import * as THREE from 'three';
import { hangerHeight, hangerDepth, settleCloth, type ClothPanel, type ClothSupport } from './cloth-drape';
import { cornerRounder, lockstitchGeometry, sleeveSideClearance, weldClosedSeams } from './garment-finishing';
import { relaxWrinkles } from './fabric-wrinkle';
import { REFERENCE_HOODIE_CHEST, REFERENCE_HOODIE_LENGTH, referenceHoodie, REFERENCE_SWEATSHIRT_CHEST, REFERENCE_SWEATSHIRT_LENGTH, REFERENCE_TEE_CHEST, REFERENCE_TEE_LENGTH, buildReferenceGeometry, referenceSweatshirt, referenceTee } from './reference-tee';
import { applyFabricDetail, applyHeather, applyWash } from './fabric-detail';
import type { CutPlan, PlanLabel, PlanPath, PlanPiece, Point } from './types';
import { bezier, boundsOf, centroid, mirrorX, pieceColor, polygonArea, polylineLength, rotatePoints, translatePoints } from './geom';
import { createPhysicalMaterial } from './materials';
import { cachedMeshRegion, cavityShade, densify, distToSegs, meshRegion, pointInPolygon, roundProfile, segsOf, smoothstep, type RegionMesh } from './garmentMesh';
import { createInkMaterial, createPanelTexture, type ArtworkLayer, type PanelId, type PanelTexture, type PrintPanel } from './artwork';

export type GarmentId = 'tshirt' | 'hoodie' | 'zipHoodie' | 'sweatshirt' | 'trousers' | 'skirt' | 'tote';

export interface GarmentTemplate {
  id: GarmentId;
  name: string;
  description: string;
  /** Names of the pattern pieces, for display */
  pieces: string[];
  /** Whether the sleeve option applies */
  hasSleeves: boolean;
}

export const GARMENT_TEMPLATES: GarmentTemplate[] = [
  { id: 'tshirt', name: 'Tričko', description: 'Tričko s okrúhlym výstrihom a všitými rukávmi.', pieces: ['Predný diel', 'Zadný diel', 'Rukáv ×2', 'Lemovka výstrihu – predná', 'Lemovka výstrihu – zadná'], hasSleeves: true },
  { id: 'hoodie', name: 'Mikina s kapucňou', description: 'Mikina cez hlavu s dvojdielnou kapucňou a klokaním vreckom.', pieces: ['Predný diel', 'Zadný diel', 'Rukáv ×2', 'Kapucňa ×2', 'Vrecko', 'Manžeta ×2', 'Pás'], hasSleeves: true },
  { id: 'zipHoodie', name: 'Mikina na zips s kapucňou', description: 'Oversize mikina na zips s kapucňou, kapsami a rebrovanými lemovkami.', pieces: ['Predný diel (rozparok na zips)', 'Zadný diel', 'Rukáv ×2', 'Kapucňa ×2', 'Vrecko', 'Manžeta ×2', 'Pás', 'Zips'], hasSleeves: true },
  { id: 'sweatshirt', name: 'Mikina bez kapucne (crewneck)', description: 'Oversize mikina s okrúhlym výstrihom, spusteným ramenom a rebrovanými lemovkami.', pieces: ['Predný diel', 'Zadný diel', 'Rukáv ×2', 'Lemovka výstrihu – predná', 'Lemovka výstrihu – zadná', 'Manžeta ×2', 'Pás'], hasSleeves: true },
  { id: 'trousers', name: 'Nohavice', description: 'Nohavice s rovnými nohavicami a pásom.', pieces: ['Predná nohavica ×2', 'Zadná nohavica ×2', 'Pás'], hasSleeves: false },
  { id: 'skirt', name: 'A-línia sukňa', description: 'Rozšírená sukňa v tvare A s pásom.', pieces: ['Predný diel', 'Zadný diel', 'Pás'], hasSleeves: false },
  { id: 'tote', name: 'Taška (tote)', description: 'Nákupná taška s vyformovaným dnom a uchami.', pieces: ['Telo ×2', 'Ucho ×2'], hasSleeves: false },
];

export type SizeId = 'XS' | 'S' | 'M' | 'L' | 'XL' | 'XXL';
export const SIZES: SizeId[] = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];

/** Body measurements in mm */
export interface BodyMeasurements {
  chest: number;
  waist: number;
  hip: number;
  /** nape to hem of a standard top */
  backLength: number;
  shoulder: number;
  sleeveLength: number;
  inseam: number;
  neck: number;
}

export const SIZE_CHART: Record<SizeId, BodyMeasurements> = {
  XS: { chest: 840, waist: 700, hip: 860, backLength: 660, shoulder: 410, sleeveLength: 590, inseam: 780, neck: 360 },
  S: { chest: 900, waist: 760, hip: 920, backLength: 690, shoulder: 430, sleeveLength: 610, inseam: 800, neck: 375 },
  M: { chest: 980, waist: 840, hip: 990, backLength: 720, shoulder: 450, sleeveLength: 630, inseam: 810, neck: 390 },
  L: { chest: 1060, waist: 920, hip: 1060, backLength: 740, shoulder: 470, sleeveLength: 650, inseam: 820, neck: 405 },
  XL: { chest: 1140, waist: 1000, hip: 1140, backLength: 760, shoulder: 490, sleeveLength: 660, inseam: 825, neck: 420 },
  XXL: { chest: 1220, waist: 1090, hip: 1220, backLength: 780, shoulder: 510, sleeveLength: 670, inseam: 830, neck: 435 },
};

export type FitId = 'slim' | 'regular' | 'oversized';
export type SleeveId = 'short' | 'long';

export interface GarmentParams {
  garment: GarmentId;
  size: SizeId;
  fit: FitId;
  sleeve: SleeveId;
  seamAllowanceMm: number;
  hemAllowanceMm: number;
  /** Lengthen (+) or shorten (-) the body / leg in mm */
  lengthAdjustMm: number;
  /** Fabric roll width used for the cutting marker layout */
  fabricWidthMm: number;
  /** Optional overrides of the size chart */
  measurements?: Partial<BodyMeasurements>;
}

export function defaultGarmentParams(garment: GarmentId = 'tshirt'): GarmentParams {
  return {
    garment,
    size: 'M',
    fit: 'regular',
    sleeve: garment === 'hoodie' || garment === 'zipHoodie' || garment === 'sweatshirt' ? 'long' : 'short',
    seamAllowanceMm: 10,
    hemAllowanceMm: garment === 'tote' ? 30 : 25,
    lengthAdjustMm: 0,
    fabricWidthMm: 1500,
  };
}

const FIT_EASE: Record<FitId, number> = { slim: 40, regular: 100, oversized: 220 };

// ---------------------------------------------------------------------------
// Drafting primitives
// ---------------------------------------------------------------------------

interface DraftEdge {
  /** Seam-line polyline, start and end included */
  pts: Point[];
  allowance: number;
  /** Positions of notches along the edge (0..1) */
  notches?: number[];
}

interface DraftPiece {
  name: string;
  edges: DraftEdge[];
  /** Grain line in drafting space (vertical) */
  grain: [Point, Point];
  /** Additional internal lines (fold lines, pocket placement) */
  extra?: PlanPath[];
  count: number;
  /** Second copy is mirrored (left / right pair) */
  mirrorPair?: boolean;
  /** Printable panel carried by each copy (index = copy number) */
  print?: PanelId[];
}

interface Measures {
  m: BodyMeasurements;
  ease: number;
  sa: number;
  hem: number;
  lenAdj: number;
}

function line(a: Point, b: Point): Point[] {
  return [a, b];
}

function rev(p: Point[]): Point[] {
  return [...p].reverse();
}

function mir(p: Point[]): Point[] {
  return p.map((q) => ({ x: -q.x, y: q.y }));
}

function concat(...parts: Point[][]): Point[] {
  const out: Point[] = [];
  for (const part of parts) {
    for (const q of part) {
      const last = out[out.length - 1];
      if (last && Math.hypot(last.x - q.x, last.y - q.y) < 1e-6) continue;
      out.push(q);
    }
  }
  return out;
}

function rectEdges(w: number, h: number, sa: number, notchMid = true): DraftEdge[] {
  return [
    { pts: line({ x: 0, y: 0 }, { x: w, y: 0 }), allowance: sa, notches: notchMid ? [0.5] : [] },
    { pts: line({ x: w, y: 0 }, { x: w, y: h }), allowance: sa },
    { pts: line({ x: w, y: h }, { x: 0, y: h }), allowance: sa, notches: notchMid ? [0.5] : [] },
    { pts: line({ x: 0, y: h }, { x: 0, y: 0 }), allowance: sa },
  ];
}

/** Offset an open polyline to its right (relative to travel direction) when s=1. */
function offsetPolyline(pts: Point[], d: number, s: number): Point[] {
  if (d === 0) return pts.map((p) => ({ ...p }));
  const n = pts.length;
  const out: Point[] = [];
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(n - 1, i + 1)];
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    const l = Math.hypot(dx, dy) || 1;
    dx /= l;
    dy /= l;
    let nx = dy * s;
    let ny = -dx * s;
    // mitre correction for interior vertices
    if (i > 0 && i < n - 1) {
      const p0 = pts[i - 1];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const l1 = Math.hypot(p1.x - p0.x, p1.y - p0.y) || 1;
      const n1x = ((p1.y - p0.y) / l1) * s;
      const n1y = (-(p1.x - p0.x) / l1) * s;
      const cos = nx * n1x + ny * n1y;
      const k = 1 / Math.max(cos, 0.5);
      nx *= k;
      ny *= k;
      void p2;
    }
    out.push({ x: pts[i].x + nx * d, y: pts[i].y + ny * d });
  }
  return out;
}

function intersect(a1: Point, a2: Point, b1: Point, b2: Point): Point | null {
  const d = (a2.x - a1.x) * (b2.y - b1.y) - (a2.y - a1.y) * (b2.x - b1.x);
  if (Math.abs(d) < 1e-9) return null;
  const t = ((b1.x - a1.x) * (b2.y - b1.y) - (b1.y - a1.y) * (b2.x - b1.x)) / d;
  return { x: a1.x + (a2.x - a1.x) * t, y: a1.y + (a2.y - a1.y) * t };
}

function pointAt(pts: Point[], t: number): { p: Point; dir: Point } {
  const total = polylineLength(pts, false);
  let target = total * t;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    if (target <= l || i === pts.length - 2) {
      const k = l > 0 ? Math.min(1, target / l) : 0;
      return { p: { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }, dir: { x: (b.x - a.x) / (l || 1), y: (b.y - a.y) / (l || 1) } };
    }
    target -= l;
  }
  return { p: pts[0], dir: { x: 1, y: 0 } };
}

interface BuiltPiece {
  seam: Point[];
  cut: Point[];
  notches: [Point, Point][];
  grain: [Point, Point];
  extra: PlanPath[];
}

function buildPiece(piece: DraftPiece): BuiltPiece {
  const seam = concat(...piece.edges.map((e) => e.pts));
  if (seam.length > 2) {
    const f = seam[0];
    const l = seam[seam.length - 1];
    if (Math.hypot(f.x - l.x, f.y - l.y) < 1e-6) seam.pop();
  }
  const s = polygonArea(seam) > 0 ? 1 : -1;
  const offs = piece.edges.map((e) => offsetPolyline(e.pts, e.allowance, s));
  const cut: Point[] = [];
  for (let i = 0; i < offs.length; i++) {
    const cur = offs[i];
    const next = offs[(i + 1) % offs.length];
    const pts = cur.slice(i === 0 ? 1 : 1, -1);
    // start of this edge was handled by the previous join; add interior points + join with next
    cut.push(...pts);
    const a1 = cur[cur.length - 2];
    const a2 = cur[cur.length - 1];
    const b1 = next[0];
    const b2 = next[1];
    const x = intersect(a1, a2, b1, b2);
    const corner = piece.edges[i].pts[piece.edges[i].pts.length - 1];
    const maxD = Math.max(piece.edges[i].allowance, piece.edges[(i + 1) % offs.length].allowance) * 3 + 1;
    if (x && Math.hypot(x.x - corner.x, x.y - corner.y) < maxD) cut.push(x);
    else cut.push(a2, b1);
  }
  const notches: [Point, Point][] = [];
  for (const e of piece.edges) {
    for (const t of e.notches ?? []) {
      const { p, dir } = pointAt(e.pts, t);
      const n = { x: dir.y * s, y: -dir.x * s };
      const a = e.allowance;
      if (a > 0) notches.push([{ x: p.x + n.x * a, y: p.y + n.y * a }, { x: p.x + n.x * Math.max(0, a - 6), y: p.y + n.y * Math.max(0, a - 6) }]);
      else notches.push([p, { x: p.x - n.x * 4, y: p.y - n.y * 4 }]);
    }
  }
  return { seam, cut, notches, grain: piece.grain, extra: piece.extra ?? [] };
}

// ---------------------------------------------------------------------------
// Garment drafts
// ---------------------------------------------------------------------------

function measures(p: GarmentParams): Measures {
  const base = SIZE_CHART[p.size] ?? SIZE_CHART.M;
  const m = { ...base, ...(p.measurements ?? {}) };
  return { m, ease: FIT_EASE[p.fit] ?? 100, sa: p.seamAllowanceMm, hem: p.hemAllowanceMm, lenAdj: p.lengthAdjustMm };
}

interface TopDraft {
  front: DraftPiece;
  back: DraftPiece;
  sleeve: DraftPiece;
  neckLength: number;
  hemWidth: number;
  sleeveHem: number;
  dims: { chest: number; length: number; armhole: number; shoulder: number; sleeveLen: number; bicep: number };
}

function draftTop(M: Measures, opts: { extraEase: number; lengthExtra: number; sleeve: SleeveId; frontNeckExtra: number; hemBand: number; cuff: number; dropShoulder?: number; sleeveFull?: number; sleeveExtra?: number }): TopDraft {
  const { m, sa, hem } = M;
  const C = m.chest + M.ease + opts.extraEase;
  const qw = C / 4;
  const sh = m.shoulder / 2 + (M.ease > 150 ? 30 : M.ease > 60 ? 8 : 0) + (opts.dropShoulder ?? 0);
  const nw = m.neck / 6 + 12;
  const sd = 40;
  const ad = C / 8 + 95;
  const L = m.backLength + M.lenAdj + opts.lengthExtra - opts.hemBand;
  const flare = 10;
  const hemA = opts.hemBand > 0 ? sa : hem;

  const makeBody = (name: string, neckDepth: number): DraftPiece => {
    const neckHalf = [{ x: 0, y: neckDepth }, ...bezier({ x: 0, y: neckDepth }, { x: nw * 0.62, y: neckDepth }, { x: nw, y: neckDepth * 0.45 }, { x: nw, y: 0 }, 10)];
    const shoulder = line({ x: nw, y: 0 }, { x: sh, y: sd });
    const armhole = [{ x: sh, y: sd }, ...bezier({ x: sh, y: sd }, { x: sh - 14, y: sd + (ad - sd) * 0.55 }, { x: sh + (qw - sh) * 0.25, y: ad }, { x: qw, y: ad }, 14)];
    const side = line({ x: qw, y: ad }, { x: qw + flare, y: L });
    const hemHalf = [{ x: qw + flare, y: L }, ...bezier({ x: qw + flare, y: L }, { x: qw * 0.6, y: L + 6 }, { x: qw * 0.3, y: L + 8 }, { x: 0, y: L + 8 }, 8)];
    return {
      name,
      count: 1,
      edges: [
        { pts: concat(mir(rev(neckHalf)), neckHalf), allowance: sa / 2 + 2, notches: [0.5] },
        { pts: shoulder, allowance: sa },
        { pts: armhole, allowance: sa, notches: name.startsWith('Zad') ? [0.55, 0.62] : [0.55] },
        { pts: side, allowance: sa, notches: [0.35] },
        { pts: concat(hemHalf, mir(rev(hemHalf))), allowance: hemA },
        { pts: mir(rev(side)), allowance: sa, notches: [0.65] },
        { pts: mir(rev(armhole)), allowance: sa, notches: name.startsWith('Zad') ? [0.38, 0.45] : [0.45] },
        { pts: mir(rev(shoulder)), allowance: sa },
      ],
      grain: [{ x: 0, y: neckDepth + 60 }, { x: 0, y: L - 60 }],
    };
  };
  const frontNeck = m.neck / 6 + 25 + opts.frontNeckExtra;
  const front = makeBody('Predný diel', frontNeck);
  const back = makeBody('Zadný diel', 22);
  front.print = ['front'];
  back.print = ['back'];

  // Sleeve
  const bw = C * 0.36 * (opts.sleeveFull ?? 1);
  const ch = (ad - sd) * 0.62;
  const longLen = m.sleeveLength - (sh - m.shoulder / 2) - opts.cuff + (opts.sleeveExtra ?? 0);
  const sleeveLen = opts.sleeve === 'long' ? longLen : Math.max(ch + 70, 210 + M.ease * 0.2);
  const hw = opts.sleeve === 'long' ? (opts.cuff > 0 ? bw * 0.62 : bw * 0.55) : bw * 0.86;
  const capL = [{ x: -bw / 2, y: ch }, ...bezier({ x: -bw / 2, y: ch }, { x: -bw * 0.3, y: ch * 0.88 }, { x: -bw * 0.2, y: 0 }, { x: 0, y: 0 }, 12)];
  const capR = mir(rev(capL));
  const seamR = line({ x: bw / 2, y: ch }, { x: hw / 2, y: sleeveLen });
  const sleeve: DraftPiece = {
    name: 'Rukáv',
    count: 2,
    mirrorPair: true,
    edges: [
      { pts: concat(capL, capR), allowance: sa, notches: [0.32, 0.5, 0.7, 0.74] },
      { pts: seamR, allowance: sa },
      { pts: line({ x: hw / 2, y: sleeveLen }, { x: -hw / 2, y: sleeveLen }), allowance: opts.cuff > 0 ? sa : hem },
      { pts: mir(rev(seamR)), allowance: sa },
    ],
    grain: [{ x: 0, y: 50 }, { x: 0, y: sleeveLen - 40 }],
    print: ['sleeveR', 'sleeveL'],
  };
  const neckLength = polylineLength(front.edges[0].pts, false) + polylineLength(back.edges[0].pts, false);
  return {
    front,
    back,
    sleeve,
    neckLength,
    hemWidth: (qw + flare) * 4,
    sleeveHem: hw,
    dims: { chest: C, length: L + opts.hemBand, armhole: ad, shoulder: sh * 2, sleeveLen: sleeveLen + opts.cuff, bicep: bw },
  };
}

/** Rib collar, cut in a front and a back half like a catalogue collar. */
function neckBands(M: Measures, t: TopDraft): DraftPiece[] {
  const bandW = 25;
  // Rib collar, cut in a front and a back half like a catalogue collar: each half is a folded
  // strip centred on its own x = 0, so a print on it stays centred on the front / back of the neck.
  const half = (name: string, print: PanelId, neckEdge: Point[]): DraftPiece => {
    const halfLen = polylineLength(neckEdge, false) * 0.86;
    return {
    name,
    count: 1,
    edges: rectEdges(halfLen, bandW * 2, M.sa / 2 + 2).map((e) => ({ ...e, pts: e.pts.map((q) => ({ x: q.x - halfLen / 2, y: q.y })) })),
    // rib band: grain runs across, rotate grain to vertical
    grain: [{ x: 0, y: 6 }, { x: 0, y: bandW * 2 - 6 }],
    extra: [{ id: 'band-fold', kind: 'fold', points: [{ x: -halfLen / 2, y: bandW }, { x: halfLen / 2, y: bandW }], closed: false }],
    print: [print],
    };
  };
  return [half('Lemovka výstrihu – predná', 'neckF', t.front.edges[0].pts), half('Lemovka výstrihu – zadná', 'neckB', t.back.edges[0].pts)];
}

function draftTshirt(M: Measures, sleeve: SleeveId): { pieces: DraftPiece[]; info: Record<string, string> } {
  const t = draftTop(M, { extraEase: 0, lengthExtra: 0, sleeve, frontNeckExtra: 0, hemBand: 0, cuff: 0 });
  const bands = neckBands(M, t);
  return {
    pieces: [t.front, t.back, t.sleeve, ...bands],
    info: { 'Obvod hrudníka (hotový)': `${Math.round(t.dims.chest)} mm`, 'Dĺžka trupu': `${Math.round(t.dims.length)} mm`, 'Dĺžka rukáva': `${Math.round(t.dims.sleeveLen)} mm` },
  };
}

/** Cut of the hooded and crewneck sweatshirts; the cut plan and the 3D form read the same numbers. */
const SWEAT_CUT = { extraEase: 80, lengthExtra: 70, dropShoulder: 22, sleeveFull: 1.12, sleeveExtra: 70, frontNeckExtra: 15, hemBand: 60, cuff: 70 };

function draftHoodie(M: Measures, crew = false, zip = false): { pieces: DraftPiece[]; info: Record<string, string> } {
  const bandH = SWEAT_CUT.hemBand;
  const cuffH = SWEAT_CUT.cuff;
  const t = draftTop(M, { ...SWEAT_CUT, sleeve: 'long' });
  const k = M.m.chest / 980;
  const hh = 360 * Math.sqrt(k);
  const hd = 245 * Math.sqrt(k);
  const A = { x: 0, y: hh };
  const B = { x: 0, y: 25 };
  const C2 = { x: hd * 0.5, y: 0 };
  const D = { x: hd, y: hh * 0.42 };
  const E = { x: hd * 0.86, y: hh };
  const hood: DraftPiece = {
    name: 'Kapucňa',
    count: 2,
    mirrorPair: true,
    edges: [
      { pts: line(A, B), allowance: 30 },
      { pts: concat([B], bezier(B, { x: 0, y: 5 }, { x: hd * 0.2, y: 0 }, C2, 8), bezier(C2, { x: hd * 0.85, y: 0 }, { x: hd, y: hh * 0.15 }, D, 10)), allowance: M.sa, notches: [0.6] },
      { pts: concat([D], bezier(D, { x: hd, y: hh * 0.7 }, { x: hd * 0.9, y: hh * 0.9 }, E, 10)), allowance: M.sa },
      { pts: concat([E], bezier(E, { x: hd * 0.6, y: hh + 12 }, { x: hd * 0.25, y: hh + 8 }, A, 10)), allowance: M.sa, notches: [0.5] },
    ],
    grain: [{ x: hd * 0.45, y: 60 }, { x: hd * 0.45, y: hh - 60 }],
    extra: [{ id: 'casing', kind: 'fold', points: [{ x: 15, y: hh - 20 }, { x: 15, y: 40 }], closed: false }],
  };
  const pw = 360 * k;
  const pocket: DraftPiece = {
    name: 'Klokanie vrecko',
    count: 1,
    edges: [
      { pts: line({ x: -pw * 0.33, y: 0 }, { x: pw * 0.33, y: 0 }), allowance: M.sa, notches: [0.5] },
      { pts: line({ x: pw * 0.33, y: 0 }, { x: pw / 2, y: 95 * k }), allowance: 20 },
      { pts: line({ x: pw / 2, y: 95 * k }, { x: pw / 2, y: 230 * k }), allowance: M.sa },
      { pts: line({ x: pw / 2, y: 230 * k }, { x: -pw / 2, y: 230 * k }), allowance: M.sa },
      { pts: line({ x: -pw / 2, y: 230 * k }, { x: -pw / 2, y: 95 * k }), allowance: M.sa },
      { pts: line({ x: -pw / 2, y: 95 * k }, { x: -pw * 0.33, y: 0 }), allowance: 20 },
    ],
    grain: [{ x: 0, y: 40 }, { x: 0, y: 200 * k }],
  };
  const cuffLen = t.sleeveHem * 0.82;
  const cuff: DraftPiece = {
    name: 'Manžeta',
    count: 2,
    edges: rectEdges(cuffLen, cuffH * 2, M.sa),
    grain: [{ x: cuffLen / 2, y: 10 }, { x: cuffLen / 2, y: cuffH * 2 - 10 }],
    extra: [{ id: 'cuff-fold', kind: 'fold', points: [{ x: 0, y: cuffH }, { x: cuffLen, y: cuffH }], closed: false }],
  };
  const bandLen = t.hemWidth * 0.85;
  const band: DraftPiece = {
    name: 'Pás',
    count: 1,
    edges: rectEdges(bandLen, bandH * 2, M.sa),
    grain: [{ x: bandLen / 2, y: 10 }, { x: bandLen / 2, y: bandH * 2 - 10 }],
    extra: [{ id: 'band-fold', kind: 'fold', points: [{ x: 0, y: bandH }, { x: bandLen, y: bandH }], closed: false }],
  };
  if (crew) {
    const bands = neckBands(M, t);
    return {
      pieces: [t.front, t.back, t.sleeve, ...bands, cuff, band],
      info: { 'Obvod hrudníka (hotový)': `${Math.round(t.dims.chest)} mm`, 'Dĺžka trupu': `${Math.round(t.dims.length)} mm`, 'Dĺžka rukáva': `${Math.round(t.dims.sleeveLen)} mm` },
    };
  }
  if (zip) {
    t.front.name = 'Predný diel (rozparok na zips)';
    const zipLen = Math.round(t.dims.length - 40);
    return {
      pieces: [t.front, t.back, t.sleeve, hood, pocket, cuff, band],
      info: { 'Obvod hrudníka (hotový)': `${Math.round(t.dims.chest)} mm`, 'Dĺžka trupu': `${Math.round(t.dims.length)} mm`, 'Dĺžka rukáva': `${Math.round(t.dims.sleeveLen)} mm`, 'Zips (celý, deliteľný)': `${zipLen} mm` },
    };
  }
  return {
    pieces: [t.front, t.back, t.sleeve, hood, pocket, cuff, band],
    info: { 'Obvod hrudníka (hotový)': `${Math.round(t.dims.chest)} mm`, 'Dĺžka trupu': `${Math.round(t.dims.length)} mm`, 'Dĺžka rukáva': `${Math.round(t.dims.sleeveLen)} mm` },
  };
}

function draftTrousers(M: Measures): { pieces: DraftPiece[]; info: Record<string, string>; dims: { waist: number; hip: number; rise: number; inseam: number; hemCirc: number } } {
  const { m, sa, hem } = M;
  const H = m.hip + Math.max(40, M.ease * 0.6);
  const Wst = m.waist + 20;
  const rise = m.hip / 4 + 12;
  const ins = m.inseam + M.lenAdj;
  const L = rise + ins;
  const leg = (front: boolean): DraftPiece => {
    const w = front ? H / 4 - 10 : H / 4 + 10;
    const ww = front ? Wst / 4 + 5 : Wst / 4 + 25; // includes dart intake at back
    const ext = front ? H / 16 : H / 9;
    const hemW = front ? H * 0.2 : H * 0.235;
    const kneeY = rise + ins * 0.45;
    const kneeW = hemW * 1.06;
    const cbRaise = front ? 0 : 30;
    const cx = w / 2; // crotch line x (centre front/back)
    const side0 = { x: cx - ww - (front ? 0 : 8), y: 0 };
    const waistC = { x: cx - (front ? 8 : -12), y: -cbRaise };
    const hipSide = { x: -w / 2, y: rise * 0.62 };
    const crotchTop = { x: cx, y: rise * 0.55 };
    const crotchPt = { x: cx + ext, y: rise };
    const inKnee = { x: kneeW / 2, y: kneeY };
    const inHem = { x: hemW / 2, y: L };
    const outHem = { x: -hemW / 2, y: L };
    const outKnee = { x: -kneeW / 2, y: kneeY };
    const crotch = concat([waistC], line(waistC, crotchTop), bezier(crotchTop, { x: cx, y: rise * 0.85 }, { x: cx + ext * 0.4, y: rise }, crotchPt, 10));
    const inseam = concat([crotchPt], bezier(crotchPt, { x: cx + ext * 0.3, y: rise + 30 }, { x: inKnee.x + 15, y: kneeY - ins * 0.2 }, inKnee, 10), line(inKnee, inHem));
    const sideSeam = concat(line(outHem, outKnee), bezier(outKnee, { x: outKnee.x - 10, y: kneeY - ins * 0.25 }, { x: hipSide.x, y: rise }, hipSide, 10), bezier(hipSide, { x: hipSide.x, y: rise * 0.3 }, { x: side0.x - 5, y: rise * 0.1 }, side0, 8));
    const dart: PlanPath[] = front
      ? []
      : [{ id: 'dart', kind: 'relief', points: [{ x: (side0.x + waistC.x) / 2 - 10, y: -cbRaise / 2 }, { x: (side0.x + waistC.x) / 2, y: 110 }, { x: (side0.x + waistC.x) / 2 + 10, y: -cbRaise / 2 }], closed: false }];
    return {
      name: front ? 'Predná nohavica' : 'Zadná nohavica',
      count: 2,
      mirrorPair: true,
      edges: [
        { pts: line(side0, waistC), allowance: sa },
        { pts: crotch, allowance: sa, notches: [0.45] },
        { pts: inseam, allowance: sa, notches: [0.4] },
        { pts: line(inHem, outHem), allowance: hem },
        { pts: sideSeam, allowance: sa, notches: [0.6] },
      ],
      grain: [{ x: 0, y: rise + 40 }, { x: 0, y: L - 80 }],
      extra: dart,
    };
  };
  const bandH = 40;
  const bandLen = Wst + 40;
  const band: DraftPiece = {
    name: 'Pás',
    count: 1,
    edges: rectEdges(bandLen, bandH * 2, sa),
    grain: [{ x: bandLen / 2 - 100, y: bandH }, { x: bandLen / 2 + 100, y: bandH }],
    extra: [{ id: 'band-fold', kind: 'fold', points: [{ x: 0, y: bandH }, { x: bandLen, y: bandH }], closed: false }],
  };
  band.grain = [{ x: 30, y: bandH }, { x: 230, y: bandH }];
  return {
    pieces: [leg(true), leg(false), band],
    info: { 'Obvod bokov (hotový)': `${Math.round(H)} mm`, 'Sed': `${Math.round(rise)} mm`, 'Vnútorná dĺžka': `${Math.round(ins)} mm` },
    dims: { waist: Wst, hip: H, rise, inseam: ins, hemCirc: H * 0.435 },
  };
}

function draftSkirt(M: Measures): { pieces: DraftPiece[]; info: Record<string, string>; dims: { waist: number; hem: number; length: number } } {
  const { m, sa, hem } = M;
  const Wst = m.waist + 15;
  const len = 600 + M.lenAdj;
  const top = Wst / 2;
  const hip = (m.hip + 40) / 2;
  const flare = len * 0.32;
  const hw = Math.max(hip, top) + flare * 2;
  const piece = (name: string, dip: number): DraftPiece => {
    const tl = { x: -top / 2, y: 0 };
    const tr = { x: top / 2, y: 0 };
    const hipR = { x: hip / 2, y: 190 };
    const br = { x: hw / 2, y: len - 20 };
    const bl = { x: -hw / 2, y: len - 20 };
    const waist = concat([tl], bezier(tl, { x: -top / 6, y: dip }, { x: top / 6, y: dip }, tr, 12));
    const sideR = concat([tr], bezier(tr, { x: hip / 2, y: 60 }, { x: hip / 2, y: 140 }, hipR, 8), line(hipR, br));
    const hemC = concat([br], bezier(br, { x: hw / 6, y: len + 10 }, { x: -hw / 6, y: len + 10 }, bl, 14));
    return {
      name,
      count: 1,
      edges: [
        { pts: waist, allowance: sa, notches: [0.5] },
        { pts: sideR, allowance: sa, notches: [0.3] },
        { pts: hemC, allowance: hem },
        { pts: mir(rev(sideR)), allowance: sa, notches: [0.7] },
      ],
      grain: [{ x: 0, y: 80 }, { x: 0, y: len - 80 }],
    };
  };
  const bandH = 35;
  const bandLen = Wst + 40;
  const band: DraftPiece = {
    name: 'Pás',
    count: 1,
    edges: rectEdges(bandLen, bandH * 2, sa),
    grain: [{ x: 30, y: bandH }, { x: 230, y: bandH }],
    extra: [{ id: 'band-fold', kind: 'fold', points: [{ x: 0, y: bandH }, { x: bandLen, y: bandH }], closed: false }],
  };
  return {
    pieces: [piece('Predný diel', 8), piece('Zadný diel', 14), band],
    info: { 'Obvod pásu': `${Math.round(Wst)} mm`, 'Dĺžka sukne': `${Math.round(len)} mm`, 'Obvod lemu': `${Math.round(hw * 2)} mm` },
    dims: { waist: Wst, hem: hw * 2, length: len },
  };
}

const TOTE = { w: 400, h: 420, box: 50, strapLen: 650, strapW: 30 };

function draftTote(M: Measures): { pieces: DraftPiece[]; info: Record<string, string> } {
  const { sa, hem } = M;
  const w = TOTE.w + TOTE.box * 2;
  const h = TOTE.h + TOTE.box + M.lenAdj;
  const b = TOTE.box;
  const body: DraftPiece = {
    name: 'Telo tašky',
    count: 2,
    edges: [
      { pts: line({ x: 0, y: 0 }, { x: w, y: 0 }), allowance: hem, notches: [0.25, 0.75] },
      { pts: line({ x: w, y: 0 }, { x: w, y: h - b }), allowance: sa },
      { pts: concat(line({ x: w, y: h - b }, { x: w - b, y: h - b }), line({ x: w - b, y: h - b }, { x: w - b, y: h })), allowance: sa },
      { pts: line({ x: w - b, y: h }, { x: b, y: h }), allowance: sa, notches: [0.5] },
      { pts: concat(line({ x: b, y: h }, { x: b, y: h - b }), line({ x: b, y: h - b }, { x: 0, y: h - b })), allowance: sa },
      { pts: line({ x: 0, y: h - b }, { x: 0, y: 0 }), allowance: sa },
    ],
    grain: [{ x: w / 2, y: 60 }, { x: w / 2, y: h - b - 60 }],
    print: ['front', 'back'],
  };
  const sw = TOTE.strapW * 3;
  const strap: DraftPiece = {
    name: 'Ucho',
    count: 2,
    edges: rectEdges(sw, TOTE.strapLen, sa / 2, false),
    grain: [{ x: sw / 2, y: 40 }, { x: sw / 2, y: TOTE.strapLen - 40 }],
    extra: [
      { id: 'strap-f1', kind: 'fold', points: [{ x: sw / 3, y: 0 }, { x: sw / 3, y: TOTE.strapLen }], closed: false },
      { id: 'strap-f2', kind: 'fold', points: [{ x: (sw * 2) / 3, y: 0 }, { x: (sw * 2) / 3, y: TOTE.strapLen }], closed: false },
    ],
  };
  return { pieces: [body, strap], info: { 'Rozmer tašky': `${TOTE.w} × ${TOTE.h} × ${TOTE.box * 2} mm`, 'Dĺžka uch': `${TOTE.strapLen} mm` } };
}

function sanitize(p: GarmentParams): GarmentParams {
  const d = defaultGarmentParams(p.garment);
  const num = (v: unknown, fallback: number, min: number, max: number) => {
    const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback;
    return Math.min(max, Math.max(min, n));
  };
  return {
    garment: GARMENT_TEMPLATES.some((g) => g.id === p.garment) ? p.garment : 'tshirt',
    size: SIZES.includes(p.size) ? p.size : 'M',
    fit: p.fit in FIT_EASE ? p.fit : 'regular',
    sleeve: p.sleeve === 'long' ? 'long' : 'short',
    seamAllowanceMm: num(p.seamAllowanceMm, d.seamAllowanceMm, 0, 40),
    hemAllowanceMm: num(p.hemAllowanceMm, d.hemAllowanceMm, 0, 80),
    lengthAdjustMm: num(p.lengthAdjustMm, d.lengthAdjustMm, -200, 300),
    fabricWidthMm: num(p.fabricWidthMm, d.fabricWidthMm, 400, 3200),
    measurements: p.measurements,
  };
}

function draftAll(p: GarmentParams) {
  const M = measures(p);
  switch (p.garment) {
    case 'hoodie':
      return draftHoodie(M);
    case 'zipHoodie':
      return draftHoodie(M, false, true);
    case 'sweatshirt':
      return draftHoodie(M, true);
    case 'trousers':
      return draftTrousers(M);
    case 'skirt':
      return draftSkirt(M);
    case 'tote':
      return draftTote(M);
    default:
      return draftTshirt(M, p.sleeve);
  }
}

// ---------------------------------------------------------------------------
// Printable panels (artwork placement)
// ---------------------------------------------------------------------------

const PANEL_NAME: Record<PanelId, string> = { front: 'Predný diel', back: 'Zadný diel', sleeveL: 'Ľavý rukáv', sleeveR: 'Pravý rukáv', neckF: 'Lemovka vpredu', neckB: 'Lemovka vzadu' };

/** Garments that support print artwork. */
export function garmentSupportsArtwork(garment: unknown): boolean {
  return garment === 'tshirt' || garment === 'hoodie' || garment === 'zipHoodie' || garment === 'sweatshirt' || garment === 'tote' || garment === undefined;
}

/** Printable panels of the garment in their drafting frames (mm, y down). */
export function getPrintPanels(params: GarmentParams): PrintPanel[] {
  const p = sanitize(params);
  if (!garmentSupportsArtwork(p.garment)) return [];
  const out: PrintPanel[] = [];
  for (const dp of draftAll(p).pieces) {
    if (!dp.print) continue;
    const built = buildPiece(dp);
    const sb = boundsOf(built.seam);
    const bounds = boundsOf(built.cut);
    const H = sb.maxY - sb.minY;
    const W = sb.maxX - sb.minX;
    const cx = (sb.minX + sb.maxX) / 2;
    for (const id of dp.print) {
      let presets: PrintPanel['presets'];
      if (p.garment === 'tote') {
        presets = [
          { id: 'center', label: 'Stred', x: cx, y: sb.minY + H * 0.42, width: Math.round(W * 0.55) },
          { id: 'top', label: 'Hore', x: cx, y: sb.minY + H * 0.22, width: Math.round(W * 0.5) },
        ];
      } else if (id === 'front') {
        const hood = p.garment === 'hoodie' || p.garment === 'zipHoodie' || p.garment === 'sweatshirt';
        presets = [
          { id: 'center-chest', label: 'Stred hrude', x: 0, y: H * (hood ? 0.3 : 0.34), width: Math.round(Math.min(300, W * 0.55)) },
          { id: 'left-chest', label: 'Ľavá hruď', x: W * 0.2, y: H * 0.24, width: 90 },
          { id: 'full-front', label: 'Celá predná', x: 0, y: H * 0.45, width: Math.round(W * 0.72) },
          { id: 'front-bottom', label: 'Spodok vpredu', x: 0, y: H * 0.82, width: Math.round(Math.min(320, W * 0.6)) },
        ];
      } else if (id === 'back') {
        presets = [
          { id: 'upper-back', label: 'Hore na chrbte', x: 0, y: H * 0.2, width: Math.round(Math.min(320, W * 0.6)) },
          { id: 'center-back', label: 'Stred chrbta', x: 0, y: H * 0.42, width: Math.round(Math.min(340, W * 0.65)) },
          { id: 'neck', label: 'Pod golierom', x: 0, y: 75, width: 70 },
          { id: 'back-bottom', label: 'Spodok vzadu', x: 0, y: H * 0.82, width: Math.round(Math.min(320, W * 0.6)) },
        ];
      } else if (id === 'neckF' || id === 'neckB') {
        presets = [{ id: 'collar', label: id === 'neckF' ? 'Predný golier' : 'Zadný golier', x: 0, y: H * 0.75, width: Math.round(W * 0.92) }];
      } else {
        presets = [
          { id: 'sleeve', label: 'Na rukáv', x: 0, y: Math.min(H * 0.45, 140), width: Math.round(Math.min(80, W * 0.35)) },
          { id: 'sleeve-hem', label: 'Lem rukáva', x: 0, y: H * 0.8, width: Math.round(W * 0.96) },
        ];
      }
      out.push({ id, name: PANEL_NAME[id], seam: built.seam, cut: built.cut, bounds, anchor: { x: presets[0].x, y: presets[0].y }, printWidth: presets[0].width, presets });
    }
  }
  const order: PanelId[] = ['front', 'back', 'sleeveL', 'sleeveR', 'neckF', 'neckB'];
  return out.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
}

type Mat = [number, number, number, number, number, number];
/** Affine matrix of a point transform (must map points independently, in order). */
function matrixOf(fn: (pts: Point[]) => Point[]): Mat {
  const [o, ex, ey] = fn([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }]);
  return [ex.x - o.x, ex.y - o.y, ey.x - o.x, ey.y - o.y, o.x, o.y];
}

// ---------------------------------------------------------------------------
// Marker (nesting on the fabric width)
// ---------------------------------------------------------------------------

interface Instance {
  name: string;
  built: BuiltPiece;
  color: string;
  index: number;
  total: number;
  print?: PanelId;
}

function transformBuilt(b: BuiltPiece, fn: (pts: Point[]) => Point[]): BuiltPiece {
  return {
    seam: fn(b.seam),
    cut: fn(b.cut),
    notches: b.notches.map(([a, c]) => fn([a, c]) as [Point, Point]),
    grain: fn(b.grain) as [Point, Point],
    extra: b.extra.map((e) => ({ ...e, points: fn(e.points) })),
  };
}

function grainArrow(g: [Point, Point]): PlanPath[] {
  const [a, b] = g;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l = Math.hypot(dx, dy) || 1;
  const ux = dx / l;
  const uy = dy / l;
  const head = (p: Point, s: number): Point[] => [
    { x: p.x - s * ux * 12 + uy * 6, y: p.y - s * uy * 12 - ux * 6 },
    p,
    { x: p.x - s * ux * 12 - uy * 6, y: p.y - s * uy * 12 + ux * 6 },
  ];
  return [
    { id: 'grain', kind: 'grain', points: [a, b], closed: false },
    { id: 'grain-h1', kind: 'grain', points: head(b, 1), closed: false },
    { id: 'grain-h2', kind: 'grain', points: head(a, -1), closed: false },
  ];
}

/** Generate the cutting marker (all pattern pieces laid on the fabric width). */
export function generateGarmentPlan(params: GarmentParams): CutPlan {
  const p = sanitize(params);
  const drafted = draftAll(p);
  const tpl = GARMENT_TEMPLATES.find((g) => g.id === p.garment)!;
  const warnings: string[] = [];

  const instances: Instance[] = [];
  drafted.pieces.forEach((dp, pi) => {
    const built = buildPiece(dp);
    for (let k = 0; k < dp.count; k++) {
      const b = dp.mirrorPair && k % 2 === 1 ? transformBuilt(built, (pts) => mirrorX(pts).reverse()) : built;
      instances.push({ name: dp.name, built: b, color: pieceColor(pi), index: k + 1, total: dp.count, print: dp.print?.[k] });
    }
  });

  // Rotate every piece so the grain runs along the selvage (x axis), then column-pack on the fabric width.
  const fabricW = p.fabricWidthMm;
  const gap = 12;
  const margin = 15;
  const prepared = instances.map((inst) => {
    const [g0, g1] = inst.built.grain;
    const grainAngle = Math.atan2(g1.y - g0.y, g1.x - g0.x);
    let b = transformBuilt(inst.built, (pts) => rotatePoints(pts, -grainAngle));
    let bb = boundsOf(b.cut);
    let crossGrain = false;
    if (bb.maxY - bb.minY > fabricW - 2 * margin) {
      // too wide for the fabric even with grain along the selvage: rotate back (cross grain)
      b = inst.built;
      bb = boundsOf(b.cut);
      crossGrain = true;
    }
    b = transformBuilt(b, (pts) => translatePoints(pts, -bb.minX, -bb.minY));
    // panel frame -> prepared frame (the mirror of the second copy is left out: prints are never mirrored)
    const ox = -bb.minX;
    const oy = -bb.minY;
    const frame = (pts: Point[]) => translatePoints(crossGrain ? pts : rotatePoints(pts, -grainAngle), ox, oy);
    return { inst, b, w: bb.maxX - bb.minX, h: bb.maxY - bb.minY, crossGrain, frame };
  });
  prepared.sort((a, b) => b.h - a.h || b.w - a.w);

  interface Column {
    x: number;
    width: number;
    y: number;
  }
  const columns: Column[] = [];
  let cursorX = margin;
  const placed: { item: (typeof prepared)[number]; x: number; y: number }[] = [];
  for (const item of prepared) {
    if (item.h > fabricW - 2 * margin) warnings.push(`Diel „${item.inst.name}“ je širší ako látka (${Math.round(item.h)} mm > ${fabricW} mm).`);
    let col = columns.find((c) => c.y + item.h <= fabricW - margin && item.w <= c.width + 1);
    const last = columns[columns.length - 1];
    if (!col && last && last.y + item.h <= fabricW - margin) {
      // widen the last column instead of opening a new one
      last.width = Math.max(last.width, item.w);
      cursorX = last.x + last.width + gap;
      col = last;
    }
    if (!col) {
      col = { x: cursorX, width: item.w, y: margin };
      columns.push(col);
      cursorX += item.w + gap;
    }
    placed.push({ item, x: col.x, y: col.y });
    col.y += item.h + gap;
    if (item.crossGrain) warnings.push(`Diel „${item.inst.name}“ musel byť otočený naprieč osnovou.`);
  }
  const markerLen = Math.max(cursorX - gap + margin, 100);

  const pieces: PlanPiece[] = placed.map(({ item, x, y }, i) => {
    const b = transformBuilt(item.b, (pts) => translatePoints(pts, x, y));
    const id = `p${i}`;
    const paths: PlanPath[] = [
      { id: `${id}-cut`, kind: 'cut', points: b.cut, closed: true },
      { id: `${id}-seam`, kind: 'seam', points: b.seam, closed: true },
      ...b.notches.map((n, k) => ({ id: `${id}-notch-${k}`, kind: 'notch' as const, points: n, closed: false })),
      ...grainArrow(b.grain).map((g) => ({ ...g, id: `${id}-${g.id}` })),
      ...b.extra.map((e, k) => ({ ...e, id: `${id}-x${k}` })),
    ];
    const c = centroid(b.seam);
    const bb = boundsOf(b.cut);
    const size = Math.max(6, Math.min(18, Math.min(bb.maxX - bb.minX, bb.maxY - bb.minY) * 0.09));
    const name = item.inst.total > 1 ? `${item.inst.name} ${item.inst.index}/${item.inst.total}` : item.inst.name;
    const labels: PlanLabel[] = [
      { text: name, position: { x: c.x, y: c.y - size * 0.8 }, size },
      { text: `${tpl.name} · ${p.size}`, position: { x: c.x, y: c.y + size * 0.7 }, size: size * 0.6 },
    ];
    const cutLen = polylineLength(b.cut, true);
    const fold = b.extra.filter((e) => e.kind === 'fold').reduce((s, e) => s + polylineLength(e.points, false), 0);
    return {
      id,
      name,
      quantity: 1,
      color: item.inst.color,
      paths,
      labels,
      bounds: bb,
      areaMm2: Math.abs(polygonArea(b.cut)),
      cutLengthMm: cutLen,
      foldLengthMm: fold,
      meta: {
        'Obvod švu': `${Math.round(polylineLength(b.seam, true))} mm`,
        'Rozmer': `${Math.round(bb.maxX - bb.minX)} × ${Math.round(bb.maxY - bb.minY)} mm`,
        ...(item.crossGrain ? { Poznámka: 'naprieč osnovou' } : {}),
      },
      ...(item.inst.print ? { print: { panel: item.inst.print, matrix: matrixOf((pts) => translatePoints(item.frame(pts), x, y)) } } : {}),
    };
  });

  const area = pieces.reduce((s, x) => s + x.areaMm2, 0);
  const cut = pieces.reduce((s, x) => s + x.cutLengthMm, 0);
  const fold = pieces.reduce((s, x) => s + x.foldLengthMm, 0);
  const legend = Array.from(new Set(pieces.flatMap((x) => x.paths.map((pp) => pp.kind))));
  const fitName = { slim: 'priliehavý', regular: 'klasický', oversized: 'oversized' }[p.fit];
  void drafted.info;
  return {
    productType: 'apparel',
    title: `${tpl.name} · veľkosť ${p.size} · ${fitName} strih`,
    units: 'mm',
    sheet: { width: markerLen, height: fabricW, label: `Látka ${fabricW} mm × ${(markerLen / 1000).toFixed(2)} m` },
    pieces,
    stats: {
      pieceCount: pieces.length,
      totalAreaMm2: area,
      cutLengthMm: cut,
      foldLengthMm: fold,
      sheetWidthMm: markerLen,
      sheetHeightMm: fabricW,
      utilization: area / (markerLen * fabricW),
    },
    legend,
    warnings: Array.from(new Set(warnings)),
  };
}

/** Key finished-garment measurements for the UI. */
export function garmentInfo(params: GarmentParams): Record<string, string> {
  return draftAll(sanitize(params)).info;
}

// ---------------------------------------------------------------------------
// 3D garment: flat-lay shells lifted straight from the drafted pattern
// ---------------------------------------------------------------------------

export interface GarmentObjectOptions {
  color?: string | null;
  /** print artwork shown on the garment */
  artwork?: ArtworkLayer[];
  /** fold / wrinkle strength multiplier (0 = smooth, 1 = default, 2 = very wrinkled) */
  wrinkles?: number;
  /** show a clothes hanger in the neck (tops only) */
  hanger?: boolean;
  hangerFinish?: 'white' | 'birch';
  knitSize?: number;
  fabricStrength?: number;
  sheen?: number;
  /** garment-washed look: faded patches and worn flecks (0 = none, 1 = heavy) */
  wash?: number;
  /** use the simulated reference tee as the catalogue form when it is loaded (short-sleeve T-shirt only) */
  referenceForm?: boolean;
  /** 'marketing' fills the garment out like a ghost-mannequin catalogue shot, with calmer folds. */
  presentation?: 'realistic' | 'marketing';
}

/** Wrinkle multiplier for the garment currently being built (set by buildGarmentObject). */
let FOLD_K = 1;
/** Layer depth multiplier for the garment currently being built; marketing shots carry more volume. */
let VOLUME_K = 1;
/** Catalogue build: sleeves held out, no gravity settle, so the garment keeps its full, smooth shape. */
let MARKETING = false;
/** Share of the analytic catalogue folds kept as the seed for the buckling simulation (1 = old look). */
let WRINKLE_SEED = 0.4;

/** Print surface on a pattern-built mesh: every vertex carries its panel coordinates (mm). */
interface MeshPrintSurface {
  panel: PanelId;
  geo: THREE.BufferGeometry;
  px: Float32Array;
  py: Float32Array;
  /** triangles (vertex indices) that belong to this panel */
  tris: number[];
}

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

function addMesh(group: THREE.Group, geo: THREE.BufferGeometry, mat: THREE.Material) {
  if (!geo.getAttribute('color')) {
    // the fabric material uses baked vertex shading; parts without it are plain white
    // (RGBA: the path tracer merges 3-component colour attributes incorrectly)
    const n = geo.getAttribute('position').count;
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 4).fill(1), 4));
  }
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = true;
  m.receiveShadow = true;
  group.add(m);
  return m;
}

/**
 * A garment shell is described in the drafting frame (mm, y down): the flat silhouette of the
 * sewn pieces, the seams where the front and back layers meet (closed, z = 0) and the seams
 * that only leave a crease. Everything else (hem, neckline, cuffs) stays open.
 */
interface ShellSpec {
  outline: Point[];
  constraints: Point[][];
  closed: SegList;
  creases: SegList;
  /** half thickness of the hanging garment (mm) */
  depth: number;
  /** width of the rounded roll at the closed seams (mm) */
  roll: number;
  /** position-dependent depth multiplier */
  profile: (q: Point) => number;
  /** wrinkle displacement (mm, already excluding FOLD_K) */
  fold: (q: Point, back: boolean) => number;
  /** world y (mm) of pattern y = 0 */
  topW: number;
  /**
   * Filled-out form (world mm) the two layers are wrapped onto. When set, depth, roll and profile
   * are unused: the form carries the volume and the layers only add folds along its normal.
   */
  core?: (q: Point, back: boolean) => THREE.Vector3;
  /** extra downward offset (mm) that lays the shoulders onto the hanger slope */
  drop?: (q: Point) => number;
  step?: number;
}

interface ShellLayer {
  mesh: RegionMesh;
  closedDistance: Float32Array;
  z: Float32Array;
  geo: THREE.BufferGeometry;
}

type SegList = Float64Array;

/** Unsigned distance of a layer from the mid-plane (mm); with a core form, the outward offset from it. */
function shellDepth(s: ShellSpec, q: Point, back: boolean, d = distToSegs(q.x, q.y, s.closed)): number {
  if (s.core) {
    const fold = s.fold(q, back) * FOLD_K * smoothstep(0, 45, d);
    const crease = s.creases.length ? 1.5 * Math.exp(-((distToSegs(q.x, q.y, s.creases) / 6) ** 2)) : 0;
    return fold - crease * smoothstep(0, 12, d);
  }
  let z = s.depth * VOLUME_K * s.profile(q) * roundProfile(d / (s.roll * VOLUME_K ** 0.8));
  if (s.creases.length) z *= 1 - 0.12 * Math.exp(-((distToSegs(q.x, q.y, s.creases) / 7) ** 2));
  return z + s.fold(q, back) * FOLD_K * smoothstep(0, 45, d);
}

function shellWorld(s: ShellSpec, q: Point, z: number, back = z < 0): THREE.Vector3 {
  if (!s.core) return V(q.x / 1000, (s.topW - q.y - (s.drop?.(q) ?? 0)) / 1000, z / 1000);
  const position = s.core(q, back);
  if (distToSegs(q.x, q.y, s.closed) < 0.01) position.z = 0;
  return position.addScaledVector(coreNormal(s, q, back), back ? -z : z).multiplyScalar(0.001);
}

/** Outward normal of the core form at a pattern point (central differences). */
function coreNormal(s: ShellSpec, q: Point, back: boolean): THREE.Vector3 {
  const core = s.core!;
  const h = 0.8;
  const tx = core({ x: q.x + h, y: q.y }, back).sub(core({ x: q.x - h, y: q.y }, back));
  const ty = core({ x: q.x, y: q.y + h }, back).sub(core({ x: q.x, y: q.y - h }, back));
  // pattern y points down, so x-tangent cross y-tangent faces into the garment on the front layer
  return tx.cross(ty).multiplyScalar(back ? 1 : -1).normalize();
}

const ARC_TABLES = new Map<number, { quarter: number; angle: (f: number) => number }>();

/**
 * Arc-length parametrisation of the half ellipse x = sin(t), z = r cos(t): `angle(f)` turns a
 * signed fraction of the half arc (-1 side, 0 middle, 1 other side) into t. `quarter` is the
 * quarter arc length of the unit ellipse, so a half arc of length L needs semi-axis L / (2 quarter).
 */
function ellipseArc(r: number) {
  const cached = ARC_TABLES.get(r);
  if (cached) return cached;
  const n = 128;
  const acc = new Float64Array(n + 1);
  for (let i = 1; i <= n; i++) {
    const t = ((i - 0.5) / n) * (Math.PI / 2);
    acc[i] = acc[i - 1] + Math.hypot(Math.cos(t), r * Math.sin(t)) * (Math.PI / 2 / n);
  }
  const quarter = acc[n];
  const angle = (f: number) => {
    const s = Math.min(1, Math.abs(f)) * quarter;
    let lo = 0;
    let hi = n;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (acc[mid] < s) lo = mid;
      else hi = mid;
    }
    return Math.sign(f) * ((lo + (s - acc[lo]) / (acc[hi] - acc[lo])) / n) * (Math.PI / 2);
  };
  const table = { quarter, angle };
  ARC_TABLES.set(r, table);
  return table;
}

/** `ellipseArc` for any ratio, interpolated between tables 0.05 apart. */
function ellipseArcAt(r: number, f: number): { quarter: number; angle: number } {
  const k = Math.min(1, Math.max(0, r)) * 20;
  const i = Math.min(19, Math.floor(k));
  const a = ellipseArc(i / 20);
  const b = ellipseArc((i + 1) / 20);
  const t = k - i;
  return { quarter: a.quarter + (b.quarter - a.quarter) * t, angle: a.angle(f) + (b.angle(f) - a.angle(f)) * t };
}

/** Orient triangles so the layer faces outward (+z front, -z back). */
function orientTris(pts: Point[], tris: number[], back: boolean) {
  for (let k = 0; k < tris.length; k += 3) {
    const a = pts[tris[k]];
    const b = pts[tris[k + 1]];
    const c = pts[tris[k + 2]];
    // world y = -pattern y, so a positive pattern-space area is clockwise in world space
    const area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    if ((area > 0) !== back) {
      const tmp = tris[k + 1];
      tris[k + 1] = tris[k + 2];
      tris[k + 2] = tmp;
    }
  }
}

function buildShellLayer(group: THREE.Group, s: ShellSpec, back: boolean, mat: THREE.Material): ShellLayer {
  const mesh = cachedMeshRegion(s.outline, s.constraints, s.step ?? 10);
  const n = mesh.pts.length;
  const closedDistance = Float32Array.from(mesh.pts, (q) => distToSegs(q.x, q.y, s.closed));
  const z = new Float32Array(n);
  const pos = new Float32Array(n * 3);
  const uv = new Float32Array(n * 2);
  const sgn = back ? -1 : 1;
  orientTris(mesh.pts, mesh.tris, back);
  // With a core form, offsets follow the normals of the meshed form (cheaper than per-vertex differences).
  let coreNormals: THREE.BufferAttribute | null = null;
  if (s.core) {
    const coreGeo = new THREE.BufferGeometry();
    coreGeo.setAttribute('position', new THREE.Float32BufferAttribute(mesh.pts.flatMap((q, i) => {
      const position = s.core!(q, back);
      if (closedDistance[i] < 0.01) position.z = 0;
      return position.toArray();
    }), 3));
    coreGeo.setIndex(mesh.tris);
    coreGeo.computeVertexNormals();
    coreNormals = coreGeo.getAttribute('normal') as THREE.BufferAttribute;
    pos.set(coreGeo.getAttribute('position').array);
  }
  mesh.pts.forEach((q, i) => {
    z[i] = sgn * shellDepth(s, q, back, closedDistance[i]);
    if (coreNormals) {
      for (let d = 0; d < 3; d++) pos[i * 3 + d] = (pos[i * 3 + d] + coreNormals.array[i * 3 + d] * z[i] * sgn) / 1000;
    } else {
      const v = shellWorld(s, q, z[i], back);
      pos[i * 3] = v.x;
      pos[i * 3 + 1] = v.y;
      pos[i * 3 + 2] = v.z;
    }
    uv[i * 2] = q.x / 1000;
    uv[i * 2 + 1] = -q.y / 1000;
  });
  const shade = cavityShade(mesh, z, sgn, 0.55);
  const col = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    col[i * 4] = col[i * 4 + 1] = col[i * 4 + 2] = shade[i];
    col[i * 4 + 3] = 1;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 4));
  geo.setIndex(mesh.tris);
  geo.computeVertexNormals();
  addMesh(group, geo, mat);
  return { mesh, closedDistance, z, geo };
}

/** Mesh a region with given world positions (hood, pocket); outward = -z when `back`. */
function patchGeometry(m: RegionMesh, pos: number[], back: boolean): THREE.BufferGeometry {
  const tris = [...m.tris];
  orientTris(m.pts, tris, back);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(m.pts.flatMap((q) => [q.x / 1000, -q.y / 1000]), 2));
  g.setIndex(tris);
  g.computeVertexNormals();
  return g;
}

/**
 * Folded rib band around a closed opening (neckline, waist): rises from the seam, rolls over
 * at the top edge and comes back down on the inside.
 */
function ribBand(loop: THREE.Vector3[], height: number, tilt: number, frontCount = 0): THREE.BufferGeometry {
  // Sample at yarn scale so the rolled collar has real rib relief in both renderers.
  const dense: THREE.Vector3[] = [];
  let frontDense = 0;
  loop.forEach((a, i) => {
    if (i === frontCount) frontDense = dense.length;
    const b = loop[(i + 1) % loop.length];
    // Six samples per 1.8 mm rib period; coarser sampling aliased the ribs into a sawtooth edge.
    const steps = Math.max(1, Math.ceil(a.distanceTo(b) / 0.0003));
    for (let j = 0; j < steps; j++) dense.push(a.clone().lerp(b, j / steps));
  });
  loop = dense;
  const prof: [number, number][] = [
    [0, 0], [0.45, 0], [0.8, 0.0003], [0.96, 0.0011], [1, 0.0022], [0.95, 0.0033], [0.7, 0.0038], [0, 0.0038],
  ];
  const n = loop.length;
  const cols = prof.length;
  const pos: number[] = [];
  const uv: number[] = [];
  const C = loop.reduce((a, p) => a.add(p), V(0, 0, 0)).multiplyScalar(1 / n);
  const span = Math.max(1, Math.round(0.005 / 0.0003));
  let run = 0;
  const runs: number[] = [];
  for (let i = 0; i <= n; i++) {
    const P = loop[i % n];
    if (i > 0) run += P.distanceTo(loop[i - 1]);
    runs.push(run);
    // the band leans toward the middle of the opening, so it forms a ring that narrows upward
    // Tangent over ~1 cm: neighbouring dense samples would kink the band at every original vertex.
    const T = loop[(i + span) % n].clone().sub(loop[(i + n - span) % n]).normalize();
    const m = C.clone().sub(P);
    m.addScaledVector(T, -m.dot(T));
    if (m.lengthSq() < 1e-10) m.set(0, 0, -1);
    m.normalize();
    const up = V(0, 1, 0).addScaledVector(m, tilt).normalize();
    for (const [s, baseR] of prof) {
      const r = baseR + 0.00018 * Math.cos(run * Math.PI * 2 / 0.0018) * Math.sin(s * Math.PI / 2);
      pos.push(P.x + up.x * s * height + m.x * r, P.y + up.y * s * height + m.y * r, P.z + up.z * s * height + m.z * r);
      uv.push(run, s * height);
    }
  }
  const idx: number[] = [];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < cols - 1; j++) {
      const a = i * cols + j;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.userData.rib = { n, cols, runs, frontDense, profile: prof.map((q) => q[0]) };
  return g;
}

/**
 * Print surfaces on the visible outer face of a rib band: the front half and the back half are
 * separate panels (x = 0 at the neck centre, y from the fold down to the seam edge), so a print
 * on the collar lands where the pattern piece says. Arc length is scaled by the rib stretch.
 */
function ribPrintSurfaces(g: THREE.BufferGeometry, bandW: number): MeshPrintSurface[] {
  const info = g.userData.rib as { n: number; cols: number; runs: number[]; frontDense: number; profile: number[] } | undefined;
  if (!info || info.frontDense < 3 || info.frontDense > info.n - 3) return [];
  const { n, cols, runs, frontDense, profile } = info;
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  // The band is wound so its outer face points into the neck; the ink needs the outward side.
  const pg = g.clone();
  const nrm = pg.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i < nrm.count; i++) nrm.setXYZ(i, -nrm.getX(i), -nrm.getY(i), -nrm.getZ(i));
  const ringX = (i: number) => pos.getX(i * cols);
  const count = (n + 1) * cols;
  const out: MeshPrintSurface[] = [];
  for (const back of [false, true]) {
    const from = back ? frontDense : 0;
    const to = back ? n : frontDense; // rings [from, to)
    let centre = from;
    for (let i = from; i < to; i++) if (Math.abs(ringX(i)) < Math.abs(ringX(centre))) centre = i;
    const lo = Math.max(from, centre - 2), hi = Math.min(to - 1, centre + 2);
    const along = Math.sign(ringX(hi) - ringX(lo)) || 1;
    // front: print x grows with world x; back is read from behind, so it grows against world x
    const factor = (back ? -along : along) * 1000 * 0.86;
    const px = new Float32Array(count);
    const py = new Float32Array(count);
    for (let i = from; i < to; i++) for (let j = 0; j < cols; j++) {
      px[i * cols + j] = (runs[i] - runs[centre]) * factor;
      py[i * cols + j] = bandW + (1 - (profile[j] ?? 0)) * bandW;
    }
    const tris: number[] = [];
    for (let i = from; i < to - 1; i++) for (let j = 0; j < 4; j++) {
      const a = i * cols + j, b = a + 1, c = a + cols, d = c + 1;
      tris.push(a, c, b, b, c, d);
    }
    out.push({ panel: back ? 'neckB' : 'neckF', geo: pg, px, py, tris });
  }
  return out;
}

/** Closed opening loop: front edge on the front layer, back edge on the back layer. */
function openingLoop(s: ShellSpec, frontEdge: Point[], backEdge: Point[]): THREE.Vector3[] {
  const loop: THREE.Vector3[] = [];
  for (const q of frontEdge) loop.push(shellWorld(s, q, shellDepth(s, q, false), false));
  for (const q of rev(backEdge).slice(1, -1)) loop.push(shellWorld(s, q, -shellDepth(s, q, true), true));
  return loop;
}

function closeLoop(pts: Point[]): Point[] {
  const f = pts[0];
  const l = pts[pts.length - 1];
  return Math.hypot(f.x - l.x, f.y - l.y) < 1e-6 ? pts.slice(0, -1) : pts;
}

const mirP = (q: Point): Point => ({ x: -q.x, y: q.y });

/** Extra shoulder slope a hanger adds to the drafted shoulder line (about 17 degrees). */
const SHOULDER_DROP = 0.3;

const REGION_BODY = 0;
const REGION_SLEEVE_POS = 1; // world +x: the wearer's left sleeve
const REGION_SLEEVE_NEG = 2; // world -x: the wearer's right sleeve
const REGION_BAND = 3;
const REGION_CUFF = 4;

/**
 * Tops (T-shirt, hoodie) built straight from the drafted pattern: the front and back pieces
 * with both sleeves sewn into the armholes form one flat silhouette that is meshed and lifted
 * into a front and a back layer. Silhouette, neckline, sleeve length and hem width are exactly
 * the ones in the cut plan, and the sleeves are part of the same surface as the body.
 */
function buildTop(group: THREE.Group, p: GarmentParams, mat: THREE.Material, hoodie: boolean, hanger: boolean, finish: 'white' | 'birch'): MeshPrintSurface[] {
  const M = measures(p);
  const crew = p.garment === 'sweatshirt';
  const hood = hoodie && !crew;
  const hemBand = hoodie ? SWEAT_CUT.hemBand : 0;
  const cuffH = hoodie ? SWEAT_CUT.cuff : 0;
  const longSleeve = hoodie || p.sleeve === 'long';
  const t = draftTop(M, {
    ...(hoodie ? SWEAT_CUT : { extraEase: 0, lengthExtra: 0, frontNeckExtra: 0, hemBand, cuff: cuffH }),
    sleeve: hoodie ? 'long' : p.sleeve,
  });
  const F = t.front.edges;
  const neckF = F[0].pts;
  const neckB = t.back.edges[0].pts;
  const shoulderR = F[1].pts;
  const armR = F[2].pts;
  const sideR = F[3].pts;
  const hemPts = F[4].pts;
  const SP = armR[0];
  const UP = armR[armR.length - 1];
  const nw = shoulderR[0].x;
  const corner = sideR[sideR.length - 1];
  const ad = UP.y;
  const hemY = corner.y;
  const yBot = hemY + hemBand + 8;
  const W = corner.x * 2;

  // ---- sleeve placement: half the sleeve piece (front layer), folded along its centre line ----
  const seamS = t.sleeve.edges[1].pts;
  const bw2 = seamS[0].x;
  const ch = seamS[0].y;
  const hw2 = seamS[1].x;
  const sLen = seamS[1].y;
  const cuffHalf = hw2 * 0.82;
  const sEnd = sLen + cuffH;
  // natural pose: the cap chord (top -> underarm) lies along the armhole chord SP -> UP
  const chordL = Math.hypot(UP.x - SP.x, UP.y - SP.y);
  let ux = (UP.x - SP.x) / chordL;
  let uy = (UP.y - SP.y) / chordL;
  const capL = Math.hypot(bw2, ch);
  const cosL = bw2 / capL;
  const sinL = ch / capL;
  let wx = uy;
  let wy = -ux;
  if (sinL * ux + cosL * wx < 0) {
    wx = -wx;
    wy = -wy;
  }
  // on a hanger the sleeves hang lower than in the flat lay: pivot about the shoulder point
  const poseAngle = (MARKETING ? (longSleeve ? 62 : 50) : (longSleeve ? 58 : 40)) * (Math.PI / 180);
  // The fold edge hangs lower than the underarm seam, which stays clear of the body side seam.
  // Capped so the fold edge never moves more than a third of the sleeve width toward the seam.
  // (Not on the catalogue form: there the sleeve is a round tube and a skewed hem would crumple it.)
  const droop = MARKETING ? 0 : Math.min(14 * (Math.PI / 180), Math.asin(Math.min(1, (0.35 * hw2) / sLen)));
  const natural = Math.atan2(sinL * uy + cosL * wy, sinL * ux + cosL * wx);
  const rot = Math.max(0, poseAngle - natural);
  const rotate = (x: number, y: number): [number, number] => [x * Math.cos(rot) - y * Math.sin(rot), x * Math.sin(rot) + y * Math.cos(rot)];
  [ux, uy] = rotate(ux, uy);
  [wx, wy] = rotate(wx, wy);
  const dX = sinL * ux + cosL * wx; // along the sleeve (cap -> hem)
  const dY = sinL * uy + cosL * wy;
  const nX = cosL * ux - sinL * wx; // across the sleeve (fold -> underarm seam)
  const nY = cosL * uy - sinL * wy;
  // the cap is eased into the armhole: pull the underarm corner onto UP, fading out toward the hem
  const eX = UP.x - (SP.x + ux * capL);
  const eY = UP.y - (SP.y + uy * capL);
  const ease = (yl: number) => (yl <= ch ? 1 : 1 - smoothstep(ch, sLen, yl));
  const sleeveHalf = (yl: number) => {
    if (yl <= ch) return bw2;
    if (yl <= sLen) return bw2 + ((hw2 - bw2) * (yl - ch)) / (sLen - ch);
    return cuffH ? hw2 + (cuffHalf - hw2) * Math.min(1, (yl - sLen) / 10) : hw2;
  };
  const warpBase = (xl: number, yl: number): Point => {
    const w = (xl / bw2) * ease(yl);
    const phi = droop * Math.max(0, 1 - xl / hw2) * smoothstep(ch, sLen, yl);
    const lx = nX * xl + dX * yl, ly = nY * xl + dY * yl;
    const c = Math.cos(phi), s = Math.sin(phi);
    return { x: SP.x + lx * c - ly * s + eX * w, y: SP.y + lx * s + ly * c + eY * w };
  };
  const warp = (xl: number, yl: number): Point => {
    const q = warpBase(xl, yl);
    if (!MARKETING || yl <= ch) return q;
    const half = sleeveHalf(yl);
    const shift = sleeveSideClearance(warpBase(half, yl), UP, corner, smoothstep(ch, sLen, yl));
    // The lower sleeve must not cross the body side in the assembled meshing domain.
    // Artwork still uses unwarp's original sleeve coordinates.
    return shift ? { x: q.x + shift * xl / half, y: q.y } : q;
  };
  const unwarp = (q: Point): [number, number] => {
    let xl = (q.x - SP.x) * nX + (q.y - SP.y) * nY;
    let yl = (q.x - SP.x) * dX + (q.y - SP.y) * dY;
    for (let it = 0; it < 10; it++) {
      const f = warp(xl, yl);
      const ex = f.x - q.x;
      const ey = f.y - q.y;
      if (ex * ex + ey * ey < 1e-6) break;
      const fx = warp(xl + 0.5, yl);
      const fy = warp(xl, yl + 0.5);
      const a = (fx.x - f.x) / 0.5;
      const b = (fy.x - f.x) / 0.5;
      const c = (fx.y - f.y) / 0.5;
      const d = (fy.y - f.y) / 0.5;
      const det = a * d - b * c || 1;
      xl -= (d * ex - b * ey) / det;
      yl -= (-c * ex + a * ey) / det;
    }
    return [xl, yl];
  };

  const foldR: Point[] = cuffH ? [SP, warp(0, sLen), warp(0, sEnd)] : [SP, warp(0, sEnd)];
  const endHalf = cuffH ? cuffHalf : hw2;
  const endR: Point[] = [];
  // Denser opening samples keep the short sleeve's rounded cross-section smooth in close-ups.
  for (let i = 0; i <= 32; i++) endR.push(warp((endHalf * i) / 32, sEnd));
  const underR: Point[] = [];
  if (cuffH) underR.push(warp(cuffHalf, sEnd), warp(cuffHalf, sLen + 10));
  for (let i = 0; i <= 18; i++) {
    const k = i / 18;
    underR.push(i === 18 ? UP : warp(hw2 + (bw2 - hw2) * k, sLen + (ch - sLen) * k));
  }
  const sleeveHemR: Point[] = [];
  if (cuffH) for (let i = 0; i <= 8; i++) sleeveHemR.push(warp((hw2 * i) / 8, sLen));
  const sleeveOut = concat(foldR, endR, underR);

  const bandHalf = corner.x * (hoodie ? 0.9 : 0.85);
  const bandSideR: Point[] = [corner, { x: bandHalf, y: hemY + hemBand }];
  const bottom: Point[] = hemBand ? [corner, { x: bandHalf, y: hemY + hemBand }, { x: 0, y: hemY + hemBand }, { x: -bandHalf, y: hemY + hemBand }, mirP(corner)] : hemPts;

  const outlineFor = (neck: Point[]) =>
    closeLoop(concat(neck, shoulderR, sleeveOut, sideR, bottom, mir(rev(sideR)), rev(sleeveOut).map(mirP), mir(rev(shoulderR))));
  const bodyPolyFor = (neck: Point[]) => closeLoop(concat(neck, shoulderR, armR, sideR, hemPts, mir(rev(sideR)), mir(rev(armR)), mir(rev(shoulderR))));
  const bandPoly = hemBand ? [...bottom, ...rev(hemPts).slice(1, -1)] : [];

  const constraints: Point[][] = [armR, mir(rev(armR))];
  if (hemBand) constraints.push(hemPts);
  if (cuffH) constraints.push(sleeveHemR, mir(sleeveHemR));

  // ---- shape of the two layers ----
  const sleeveLocal = (q: Point): [number, number] => unwarp(q.x >= 0 ? q : mirP(q));
  const bodyPolyF = bodyPolyFor(neckF);
  const bodyPolyB = bodyPolyFor(neckB);
  const tension = [-1, 1].map((s) => segsOf([[{ x: s * UP.x, y: UP.y }, { x: s * 0.2 * W, y: yBot }]]));
  const armSegs = segsOf([armR, mir(armR)]);
  // Catalogue drape: drag lines fan from each underarm toward the chest, the hem ripples softly.
  const drag = [-1, 1].flatMap((s) => [
    { a: { x: s * UP.x, y: UP.y + 6 }, b: { x: s * 0.1 * W, y: ad + 0.42 * (yBot - ad) }, amp: 2.8 },
    { a: { x: s * UP.x, y: UP.y + 26 }, b: { x: s * 0.26 * W, y: ad + 0.62 * (yBot - ad) }, amp: 2.0 },
    { a: { x: s * (SP.x - 10), y: SP.y + 30 }, b: { x: s * 0.2 * W, y: ad - 10 }, amp: 1.3 },
  ]);
  const ridge = (q: Point, a: Point, b: Point, width: number) => {
    const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
    const t = Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / len2));
    const d = Math.hypot(q.x - a.x - dx * t, q.y - a.y - dy * t);
    // Strongest just past the underarm, fading out toward the far end of the fold.
    return Math.exp(-((d / width) ** 2)) * smoothstep(0, 0.12, t) * (1 - t) ** 0.8;
  };
  // Points on the hem, side or neck edge are inside the body even when the polygon test wavers.
  const bodyEdge = segsOf([hemPts, sideR, mir(sideR), shoulderR, mir(shoulderR), neckF, neckB]);
  const inBodyOf = (q: Point, back: boolean) =>
    pointInPolygon(q.x, q.y, back ? bodyPolyB : bodyPolyF) || distToSegs(q.x, q.y, bodyEdge) < 1;
  const marketingFold = (q: Point, back: boolean, inBody: boolean) => {
    const d = distToSegs(q.x, q.y, armSegs);
    const k = smoothstep(-25, 25, inBody ? d : -d);
    const phase = back ? 1.7 : 0;
    // A rib hem band (hoodie) stays taut: the ripples fade out before the band seam.
    const rib = hemBand ? 1 - smoothstep(hemY - 90, hemY, q.y) : 1;
    const hem = smoothstep(yBot - 240, yBot, q.y) * rib;
    let body = 4 * Math.sin((2 * Math.PI * q.x) / (0.72 * W) + q.y * 0.0018 + phase) * smoothstep(ad - 120, yBot, q.y);
    body += 6 * Math.sin((2 * Math.PI * q.x) / (0.24 * W) + phase + 0.6) * hem;
    // Soft vertical flutes that rise from the hem and die out around the waist.
    body += 2.5 * Math.sin((2 * Math.PI * q.x) / (0.15 * W) + q.y * 0.004 + phase * 2) * smoothstep(yBot - 330, yBot, q.y) * rib;
    for (const g of drag) body += 6 * g.amp * ridge(q, g.a, g.b, 22) - 2.6 * g.amp * ridge(q, g.a, g.b, 50);
    if (k === 1) return body;
    const [xl, yl] = sleeveLocal(q);
    const under = smoothstep(0.25 * hw2, hw2, xl) * (1 - smoothstep(ch, sLen, yl));
    // The sleeve form is already a full tube: only soft underarm gathers and a slight twist.
    const sleeve = 3.5 * Math.sin(yl / 30 + xl / 45 + phase) * under +
      1.8 * Math.sin(yl / 75 - xl / 90 + phase + 0.9) * smoothstep(0, sLen, yl);
    // Blend across the armhole seam so the two fold fields never step against each other.
    return body * k + sleeve * (1 - k);
  };
  const drop = (q: Point) => {
    // The marketing hem falls in soft waves instead of a ruler-straight edge.
    const wave = MARKETING && !hemBand ? 3.2 * Math.sin((2 * Math.PI * q.x) / (0.24 * W) + 0.6) * smoothstep(yBot - 120, yBot, q.y) : 0;
    const d = SHOULDER_DROP * Math.min(Math.max(Math.abs(q.x) - nw, 0), SP.x - nw);
    if (!d) return wave;
    // Sleeves hang from the armhole: below the underarm they take its drop instead of fading out,
    // which keeps the offset continuous across the sleeve seam.
    const sleeve = q.y < hemY && !pointInPolygon(q.x, q.y, bodyPolyB);
    return wave + d * (1 - smoothstep(SP.y, ad + 160, sleeve ? Math.min(q.y, ad) : q.y));
  };

  // ---- catalogue form: the shell wrapped round an oval body and two sleeve tubes ----
  // Each row keeps its cut width as arc length, so the silhouette narrows as the garment fills out
  // instead of inflating into a pillow as wide as the flat pattern.
  const bodyRatio = hoodie ? 0.55 : 0.5;
  const bodyArc = ellipseArc(bodyRatio);
  const sideAt = (y: number) => {
    if (y <= ad) return UP.x;
    if (y <= hemY) return UP.x + ((corner.x - UP.x) * (y - ad)) / (hemY - ad);
    return hemBand ? corner.x + (bandHalf - corner.x) * Math.min(1, (y - hemY) / hemBand) : corner.x;
  };
  // Outer edge of the body at a height: armhole above the underarm, side seam below. Beyond it lies
  // the sleeve (the neck opening is not: hood and collar points there stay on the body form).
  const armX = (y: number) => {
    if (y <= armR[0].y) return armR[0].x;
    for (let i = 1; i < armR.length; i++) {
      const a = armR[i - 1], b = armR[i];
      if (y <= b.y) return b.y > a.y ? a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y) : b.x;
    }
    return sideAt(y);
  };
  const shoulderSlope = (SP.y - shoulderR[0].y) / (SP.x - nw);
  // 0 on the shoulder line, where front and back meet over the hanger; 1 once the chest is fully round.
  const fill = (q: Point) => roundProfile((q.y - shoulderR[0].y - Math.max(0, Math.abs(q.x) - nw) * shoulderSlope) / 260);
  const bodyForm = (q: Point, back: boolean, draftPoint = q): [number, number, number] => {
    const hw = sideAt(q.y);
    const a = hw / bodyArc.quarter;
    const k = fill(draftPoint);
    const u = q.x / hw;
    if (Math.abs(u) >= 1) return [q.x - Math.sign(q.x) * (hw - a) * k, q.y, 0];
    const th = bodyArc.angle(u);
    return [q.x + (a * Math.sin(th) - q.x) * k, q.y, (back ? -1 : 1) * bodyRatio * a * Math.cos(th) * k];
  };
  const sleeveForm = (q: Point, back: boolean): [number, number, number] => {
    const side = q.x < 0 ? -1 : 1;
    const [xl, yl] = sleeveLocal(q);
    const half = sleeveHalf(yl);
    // Flat where it is sewn to the body side (as deep as the armhole there), rounder toward the hem.
    const ratio = (hoodie ? 0.34 : 0.45) + (hoodie ? 0.2 : 0.3) * smoothstep(ch * 0.5, ch + 150, yl);
    const arc = ellipseArcAt(ratio, (2 * xl) / half - 1);
    const ra = half / (2 * arc.quarter);
    const th = arc.angle;
    // Fold edge f and underarm seam g of this cross-section. The tube hangs from the fold edge, so
    // the sleeve top continues the shoulder line and the narrowing shows on the underarm side.
    // A sewn short-sleeve hem has a soft bowed edge, not a rigid planar cut across the tube.
    const hemRound = !longSleeve ? 4 * Math.sin(Math.PI * THREE.MathUtils.clamp(xl / half, 0, 1)) *
      smoothstep(sEnd - 18, sEnd, yl) : 0;
    const f = warp(0, yl + hemRound);
    const g = warp(half, yl + hemRound);
    const len = Math.hypot(g.x - f.x, g.y - f.y) || 1;
    const centre = ra + 0.15 * (len / 2 - ra);
    const across = (centre + ra * Math.sin(th)) / len;
    return [
      side * (f.x + (g.x - f.x) * across),
      f.y + (g.y - f.y) * across,
      (back ? -1 : 1) * ratio * ra * Math.cos(th),
    ];
  };

  const shoulderRoundRadius = 36;
  const roundShoulder = cornerRounder(shoulderR[0], SP, foldR[1], shoulderRoundRadius);
  const spec: ShellSpec = {
    outline: [],
    constraints,
    closed: segsOf([
      shoulderR, mir(shoulderR), foldR, mir(foldR), underR, mir(underR), sideR, mir(sideR),
      ...(hemBand ? [bandSideR, mir(bandSideR)] : []),
    ]),
    creases: segsOf(constraints),
    // A hanging top is nearly flat; a deep, wide roll reads as a padded pillow.
    depth: hoodie ? 24 : 17,
    roll: 38,
    profile: (q) => 1 - 0.25 * Math.min(1, Math.max(0, (q.y - ad) / (yBot - ad))),
    fold: (q, back) => {
      // The analytic field only seeds the folds; the wrinkle relaxation below grows the real ones.
      if (MARKETING) return marketingFold(q, back, inBodyOf(q, back)) * WRINKLE_SEED;
      const inBody = pointInPolygon(q.x, q.y, back ? bodyPolyB : bodyPolyF);
      if (inBody) {
        const phase = back ? 1.1 : 0;
        const drop = smoothstep(ad + 24, yBot, q.y);
        // A small number of broad, gravity-led folds. Fine yarn relief stays in the normal map.
        let w = (
          2.1 * Math.sin((2 * Math.PI * q.x) / (0.68 * W) + q.y * 0.0022 + phase) +
          0.9 * Math.sin((2 * Math.PI * q.x) / (0.42 * W) - q.y * 0.0014 + phase + 1.3)
        ) * (0.2 + 0.8 * drop);
        // Soft diagonal tension folds falling from each underarm toward the hem.
        for (const seg of tension) w += 1.8 * Math.exp(-((distToSegs(q.x, q.y, seg) / 38) ** 2)) *
          smoothstep(0, 120, q.y - ad) * (1 - 0.4 * drop);
        return w;
      }
      const [xl, yl] = sleeveLocal(q);
      const sleeveDrop = smoothstep(ch * 0.5, sLen, yl);
      return (
        1.5 * Math.sin(yl / 82 + xl * 0.003 + (back ? 0.8 : 0)) +
        0.55 * Math.sin(yl / 145 - xl * 0.002 + (back ? 1.7 : 0.4))
      ) * sleeveDrop;
    },
    topW: yBot + 10,
    // Finer mesh so the narrow catalogue drag folds are resolved instead of faceted.
    step: MARKETING ? 7 : undefined,
    drop,
    core: MARKETING ? (draftPoint, back) => {
      let q = draftPoint;
      // Most vertices are nowhere near the shoulder. Do not allocate two points per core
      // evaluation there (the same core is also sampled repeatedly for seam normals).
      if (Math.abs(Math.abs(q.x) - SP.x) < 3 * shoulderRoundRadius && Math.abs(q.y - SP.y) < 3 * shoulderRoundRadius) {
        const local = q.x < 0 ? mirP(q) : q;
        const rounded = roundShoulder(local);
        if (rounded !== local) q = q.x < 0 ? mirP(rounded) : rounded;
      }
      let c = bodyForm(q, back, draftPoint);
      if (q.y < hemY && Math.abs(q.x) > armX(q.y) && !inBodyOf(q, back)) {
        // The sleeve tube grows out of the body form over the first 7 cm past the armhole seam.
        const w = smoothstep(0, 70, distToSegs(q.x, q.y, armSegs));
        if (w > 0) {
          const s = sleeveForm(q, back);
          c = [c[0] + (s[0] - c[0]) * w, c[1] + (s[1] - c[1]) * w, c[2] + (s[2] - c[2]) * w];
        }
      }
      return V(c[0], yBot + 10 - c[1] - drop(q), c[2]);
    } : undefined,
  };
  const surfaces: MeshPrintSurface[] = [];
  const cloth: ClothPanel[] = [];
  const layers: ShellLayer[] = [];

  const makeLayer = (neck: Point[], back: boolean) => {
    const layer = buildShellLayer(group, { ...spec, outline: outlineFor(neck) }, back, mat);
    layers.push(layer);
    const neckSegs = segsOf([neck]);
    cloth.push({
      geometry: layer.geo,
      sewn: (i) => layer.closedDistance[i] < 0.01,
      pinned: (i) => distToSegs(layer.mesh.pts[i].x, layer.mesh.pts[i].y, neckSegs) < 8,
    });
    const { pts, tris } = layer.mesh;
    const n = pts.length;
    const bodyPoly = back ? bodyPolyB : bodyPolyF;
    const region: number[] = [];
    for (let k = 0; k < tris.length; k += 3) {
      const a = pts[tris[k]];
      const b = pts[tris[k + 1]];
      const c = pts[tris[k + 2]];
      const cx = (a.x + b.x + c.x) / 3;
      const cy = (a.y + b.y + c.y) / 3;
      let r = REGION_BODY;
      if (!pointInPolygon(cx, cy, bodyPoly)) {
        if (hemBand && pointInPolygon(cx, cy, bandPoly)) r = REGION_BAND;
        else {
          r = cx >= 0 ? REGION_SLEEVE_POS : REGION_SLEEVE_NEG;
          if (cuffH && sleeveLocal({ x: cx, y: cy })[1] > sLen) r = REGION_CUFF;
        }
      }
      region.push(r);
    }
    const pick = (want: number) => {
      const out: number[] = [];
      region.forEach((r, k) => {
        if (r === want) out.push(tris[k * 3], tris[k * 3 + 1], tris[k * 3 + 2]);
      });
      return out;
    };
    const bx = new Float32Array(n);
    const by = new Float32Array(n);
    pts.forEach((q, i) => {
      bx[i] = back ? -q.x : q.x;
      by[i] = q.y;
    });
    surfaces.push({ panel: back ? 'back' : 'front', geo: layer.geo, px: bx, py: by, tris: pick(REGION_BODY) });
    for (const [want, panel] of [[REGION_SLEEVE_POS, 'sleeveL'], [REGION_SLEEVE_NEG, 'sleeveR']] as const) {
      const tr = pick(want);
      if (!tr.length) continue;
      const sx = new Float32Array(n);
      const sy = new Float32Array(n);
      // sleeve pieces are seen from the outside: keep the artwork readable on both layers
      const flip = (want === REGION_SLEEVE_POS) !== back ? -1 : 1;
      for (const i of new Set(tr)) {
        const [xl, yl] = sleeveLocal(pts[i]);
        sx[i] = flip * xl;
        sy[i] = yl;
      }
      surfaces.push({ panel, geo: layer.geo, px: sx, py: sy, tris: tr });
    }
  };
  makeLayer(neckF, false);
  makeLayer(neckB, true);

  if (MARKETING && !longSleeve) for (const edge of [endR, mir(endR)]) {
    const shades = [
      ...edge.map((q) => marketingShade(coreNormal(spec, q, false))),
      ...rev(edge).slice(1, -1).map((q) => marketingShade(coreNormal(spec, q, true))),
    ];
    const hem = addSewnDetail(group, openingLoop(spec, edge, edge), mat, false, shades, 0.0008, true);
    if (hem) hem.name = 'rolled-sleeve-hem';
  }
  // ---- neckline: rib band (T-shirt) or the rim where the hood is sewn in (hoodie) ----
  const rib = ribBand(openingLoop(spec, neckF, neckB), hoodie ? 0.032 : 0.022, hoodie ? 1.1 : 0.8, neckF.length);
  addMesh(group, rib, mat);
  if (!hood) surfaces.push(...ribPrintSurfaces(rib, 25));
  const depthAt = (q: Point, back: boolean) => shellDepth(spec, q, back);
  const toWorld = (q: Point, z: number, back: boolean) => shellWorld(spec, q, z, back);
  // Twin-needle cover stitch sits ~2 cm inside the hem, never on the silhouette edge.
  const hemInset = bottom.map((q) => ({ x: q.x * 0.95, y: q.y - 20 }));
  // Follow a constant sleeve row. Pulling toward SP skewed the inset and let stitches leave the cloth.
  const sleeveInset = endR.map((_, i) => warp(sleeveHalf(sEnd - 20) * i / (endR.length - 1), sEnd - 20));
  for (const back of [false, true]) {
    const sewn = (path: Point[], stitches = true) => {
      const shades: number[] = [];
      const world = densify(path, 4, false).map((q) => {
        if (!spec.core) return toWorld(q, (back ? -1 : 1) * (depthAt(q, back) + 0.5), back);
        const normal = coreNormal(spec, q, back);
        shades.push(marketingShade(normal));
        const position = spec.core(q, back);
        if (distToSegs(q.x, q.y, spec.closed) < 0.01) position.z = 0;
        return position.addScaledVector(normal, depthAt(q, back) + 0.5).multiplyScalar(0.001);
      });
      addSewnDetail(group, world, mat, stitches, shades);
    };
    for (const path of [hemInset, sleeveInset, mir(sleeveInset), back ? neckB : neckF]) sewn(path);
    // Set-in sleeve seams show as a soft ridge only; shoulder seams lie on the silhouette edge.
    for (const path of [armR, mir(armR)]) sewn(path, false);
  }

  if (!hood) {
    // woven size label inside the back neck
    const ly = neckB[Math.floor(neckB.length / 2)].y + 12;
    const label = new THREE.PlaneGeometry(0.036, 0.012);
    const lm = addMesh(group, label, new THREE.MeshPhysicalMaterial({ color: 0xf4f1ea, roughness: 0.85 }));
    lm.position.copy(toWorld({ x: 0, y: ly }, -depthAt({ x: 0, y: ly }, true) + 1.2, true));
    lm.castShadow = false;
  }

  if (hood) {
    const k = M.m.chest / 980;
    // hood laid down over the back: a padded two-layer shield hanging from the back neckline
    const hk = Math.sqrt(k);
    const hd = 360 * hk * 0.9;
    const top = nw + 18;
    const wide = nw + 105 * hk;
    const hoodOutline = closeLoop(
      concat(
        [{ x: -top, y: 6 }, { x: 0, y: 6 }, { x: top, y: 6 }],
        bezier({ x: top, y: 6 }, { x: wide + 30, y: hd * 0.25 }, { x: wide + 10, y: hd * 0.82 }, { x: 0, y: hd }, 16),
        bezier({ x: 0, y: hd }, { x: -wide - 10, y: hd * 0.82 }, { x: -wide - 30, y: hd * 0.25 }, { x: -top, y: 6 }, 16),
      ),
    );
    const hoodEdge = segsOf([[...hoodOutline.slice(2), hoodOutline[0]]]);
    const hm = meshRegion(hoodOutline, [[{ x: 0, y: 6 }, { x: 0, y: hd }]], 10);
    const hpos: number[] = [];
    for (const q of hm.pts) {
      const lift = 22 * roundProfile(distToSegs(q.x, q.y, hoodEdge) / 45) * (1 - 0.2 * Math.exp(-((q.x / 8) ** 2)));
      const v = toWorld(q, -depthAt(q, true) - 3 - lift, true);
      hpos.push(v.x, v.y, v.z);
    }
    addMesh(group, patchGeometry(hm, hpos, true), mat);
    addSewnDetail(group, hm.pts.filter((q) => Math.abs(q.x) < 0.01).sort((a, b) => a.y - b.y)
      .map((q) => toWorld(q, -depthAt(q, true) - 25, true)), mat);

    // kangaroo pocket stitched onto the front, open along the slanted edges
    const pw = 360 * k;
    const pb = hemY - 25;
    const pt = pb - 230 * k;
    const P = [
      { x: -pw * 0.33, y: pt }, { x: pw * 0.33, y: pt }, { x: pw / 2, y: pt + 95 * k }, { x: pw / 2, y: pb },
      { x: -pw / 2, y: pb }, { x: -pw / 2, y: pt + 95 * k },
    ];
    const pocketSewn = segsOf([[P[5], P[0], P[1]], [P[2], P[3], P[4], P[5]]]);
    const pm = meshRegion(P, [], 9);
    const ppos: number[] = [];
    for (const q of pm.pts) {
      const v = toWorld(q, depthAt(q, false) + 1.2 + 2.6 * roundProfile(distToSegs(q.x, q.y, pocketSewn) / 12), false);
      ppos.push(v.x, v.y, v.z);
    }
    addMesh(group, patchGeometry(pm, ppos, false), mat);
    addSewnDetail(group, [...P, P[0]].map((q) => toWorld(q, depthAt(q, false) + 2, false)), mat);

    // drawcords hanging from the hood rim
    const cordMat = new THREE.MeshPhysicalMaterial({ color: 0xf5f5f0, roughness: 0.7, sheen: 1, sheenRoughness: 0.5 });
    const neckDepth = neckF.reduce((m, q) => Math.max(m, q.y), 0);
    for (const s of [-1, 1]) {
      const pts = [0, 0.35, 0.7, 1].map((f) => {
        const q = { x: s * (32 + f * 8), y: neckDepth - 8 + f * 230 };
        return toWorld(q, depthAt(q, false) + 4 + (pointInPolygon(q.x, q.y, P) ? 3.8 : 0), false);
      });
      addMesh(group, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 32, 0.0032, 8), cordMat);
      const tip = new THREE.CylinderGeometry(0.0036, 0.0036, 0.022, 10);
      addMesh(group, tip, cordMat).position.copy(pts[3]).add(V(0, -0.01, 0));
    }
  }

  const slope = (SP.y - shoulderR[0].y) / (SP.x - nw) + SHOULDER_DROP;
  const support = { top: spec.topW / 1000, neckWidth: nw / 1000, halfWidth: Math.min(SP.x / 1000 - 0.05, 0.205), slope };
  const settled = MARKETING && FOLD_K > 0 ? relaxWrinkles(cloth.map((c, i) => ({ geometry: c.geometry, draft: layers[i].mesh.pts, sewn: c.sewn, pinned: c.pinned })), {
    excess: (m, d, k) => {
      const back = k === 1;
      const low = smoothstep(ad - 40, yBot - 40, m.y);
      const rib = hemBand ? 1 - smoothstep(hemY - 60, hemY, m.y) : 1;
      if (inBodyOf(m, back)) {
        // Loose body: surplus width gathers into vertical folds toward the hem, a little height
        // gathers above it, and the armhole drags diagonal folds across the chest.
        const arm = Math.exp(-((distToSegs(m.x, m.y, armSegs) / 55) ** 2));
        if (hoodie) {
          // Blouson over the rib band: the surplus gathers just above it; the chest stays calm.
          const above = smoothstep(hemY - 190, hemY - 20, m.y) * rib;
          return FOLD_K * ((0.008 + 0.075 * above) * d.x * d.x + 0.004 * low * d.y * d.y + 0.014 * arm);
        }
        return FOLD_K * ((0.012 + 0.05 * low * rib) * d.x * d.x + 0.006 * low * d.y * d.y + 0.03 * arm);
      }
      const [, yl] = sleeveLocal(m);
      if (hoodie) {
        // Long sleeve: the forearm bunches into short transverse folds above the rib cuff.
        const along = d.x * dX + d.y * dY;
        const cuffZone = smoothstep(0.45 * sLen, sLen, yl);
        return FOLD_K * (0.01 + 0.012 * smoothstep(0, sLen, yl) + 0.075 * cuffZone * along * along);
      }
      return FOLD_K * (0.018 + 0.022 * smoothstep(0, sLen, yl));
    },
  }) : MARKETING ? { displacement: () => new THREE.Vector3(), particles: 0, constraints: 0 } : settleCloth(cloth, support);
  const shells = new Set(cloth.map((c) => c.geometry));
  const vertex = new THREE.Vector3();
  group.updateMatrixWorld(true);
  group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const geo = mesh.geometry;
    if (!shells.has(geo)) {
      const inverse = mesh.matrixWorld.clone().invert();
      const attr = geo.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < attr.count; i++) {
        vertex.fromBufferAttribute(attr, i).applyMatrix4(mesh.matrixWorld);
        vertex.add(settled.displacement(vertex)).applyMatrix4(inverse);
        attr.setXYZ(i, vertex.x, vertex.y, vertex.z);
      }
      attr.needsUpdate = true;
      geo.computeVertexNormals();
      geo.computeBoundingSphere();
    }
  });
  // Keep separate artwork UVs, but make sewn positions and lighting continuous across both layers.
  const seamPairs = weldClosedSeams(cloth.map((panel, i) => ({ ...panel, points: layers[i].mesh.pts })));
  // Re-bake fold occlusion after relaxation, using the final cloth positions.
  for (const c of cloth) {
    const geo = c.geometry;
    const position = geo.getAttribute('position');
    const normal = geo.getAttribute('normal');
    const colors = geo.getAttribute('color') as THREE.BufferAttribute;
    for (let i = 0; i < position.count; i++) {
      const nz = normal.getZ(i);
      // Catalogue shots are modelled by a key high on the left. The round form already turns away
      // from the lights, so only a gentle share of that falloff is baked in to keep folds readable.
      const shade = MARKETING
        // (vertex colours are linear: square the perceptual falloff or the display curve flattens it)
        ? marketingShade(vertex.fromBufferAttribute(normal, i))
        : Math.max(0.62, 1 - 0.24 * (1 - Math.abs(nz)));
      const ao = Math.min(colors.getX(i), shade);
      colors.setXYZW(i, ao, ao, ao, 1);
    }
    colors.needsUpdate = true;
  }
  group.userData.cloth = { particles: settled.particles, constraints: settled.constraints, seamPairs, peak: 'peak' in settled ? settled.peak : 0 };
  if (hanger) addHanger(group, support, finish);
  return surfaces;
}

function marketingShade(normal: THREE.Vector3): number {
  return THREE.MathUtils.clamp(0.45 + 0.6 * (-0.3 * normal.x + 0.2 * normal.y + 0.85 * Math.abs(normal.z)), 0.62, 1) ** 2.2;
}

/** Raised seam cord plus short lockstitches, with the cloth's shading rather than bright edge teeth. */
function addSewnDetail(group: THREE.Group, path: THREE.Vector3[], fabric: THREE.Material, stitches = true, shades: number[] = [], radius = 0.00045, closed = false) {
  if (path.length < 2) return;
  const curve = new THREE.CatmullRomCurve3(path, closed, 'centripetal');
  const length = curve.getLength();
  if (length < 0.001) return;
  const shade = (u: number) => {
    if (!shades.length) return 1;
    const t = curve.getUtoTmapping(u, 0) * (closed ? shades.length : shades.length - 1);
    const i = Math.min(shades.length - 1, Math.floor(t));
    const next = closed ? (i + 1) % shades.length : Math.min(i + 1, shades.length - 1);
    return THREE.MathUtils.lerp(shades[i], shades[next], t - i);
  };
  const ridge = new THREE.TubeGeometry(curve, Math.max(8, Math.ceil(length / 0.003)), radius, closed ? 8 : 5, closed);
  const colors = new Float32Array(ridge.getAttribute('position').count * 3);
  const uv = ridge.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) colors.fill(shade(uv.getX(i)), i * 3, i * 3 + 3);
  ridge.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const seam = addMesh(group, ridge, fabric);
  seam.name = 'seam-relief';
  if (!stitches) return seam;
  const thread = lockstitchGeometry(curve, shade);
  if (!thread.getAttribute('position').count) { thread.dispose(); return seam; }
  const color = (fabric as THREE.MeshPhysicalMaterial).color.clone().multiplyScalar(0.88);
  addMesh(group, thread, new THREE.MeshPhysicalMaterial({ color, vertexColors: true, roughness: 0.95, sheen: 0.12 })).name = 'lockstitches';
  return seam;
}

/**
 * Shaped wooden shop hanger: one-piece arms following the shoulders, a low raised neck where
 * the chrome hook enters.
 */
function addHanger(group: THREE.Group, support: ClothSupport, finish: 'white' | 'birch') {
  const { top: hpsY, halfWidth: half } = support;
  const chrome = new THREE.MeshPhysicalMaterial({ name: 'hanger-chrome', color: 0xd8dce2, metalness: 1, roughness: 0.1 });
  const wood = createBirchTexture();
  const body = new THREE.MeshPhysicalMaterial(finish === 'white'
    ? { color: 0xf3f1ec, roughness: 0.78, clearcoat: 0.08, clearcoatRoughness: 0.65 }
    : { color: 0xe4cfac, map: wood, roughness: 0.64, clearcoat: 0.12, clearcoatRoughness: 0.5 });
  if (finish === 'white') wood.dispose();
  body.name = `hanger-${finish}`;
  const thick = 0.013;
  const bevel = 0.003;
  const extrude = (shape: THREE.Shape, depthBow: (x: number) => number = () => 0) => {
    const g = new THREE.ExtrudeGeometry(shape, { depth: thick - 2 * bevel, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 8, curveSegments: 32 });
    g.translate(0, 0, -(thick - 2 * bevel) / 2);
    const position = g.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      position.setZ(i, position.getZ(i) + depthBow(position.getX(i)));
    }
    position.needsUpdate = true;
    g.computeVertexNormals();
    return g;
  };

  // --- arched arms with a low raised neck where the hook enters, as on shaped shop hangers ---
  const topY = (x: number) => hangerHeight(support, x);
  // Above the back neckline the wood rises into a rounded peak, the part seen through the collar.
  const peakW = support.neckWidth * 0.8;
  const hump = (x: number) => {
    const t = Math.max(0, 1 - Math.abs(x) / peakW);
    return 0.022 * t * t * (3 - 2 * t);
  };
  // Classic shop-hanger notches near each tip hold straps; they sit under the shoulder fabric.
  const notchX = half - 0.03;
  const notch = (x: number) => 0.006 * Math.max(0, 1 - Math.abs(Math.abs(x) - notchX) / 0.0045);
  const topEdge = (x: number) => topY(x) + hump(x) - notch(x);
  const armH = (x: number) => 0.026 - 0.008 * (Math.abs(x) / half);
  const arms = new THREE.Shape();
  const n = 160;
  const tipR = armH(half) / 2;
  arms.moveTo(-half, topEdge(-half));
  for (let i = 1; i <= n; i++) {
    const x = -half + (2 * half * i) / n;
    arms.lineTo(x, topEdge(x));
  }
  arms.quadraticCurveTo(half + tipR * 1.15, topY(half) - tipR, half, topY(half) - armH(half));
  for (let i = n - 1; i >= 0; i--) {
    const x = -half + (2 * half * i) / n;
    arms.lineTo(x, topY(x) - armH(x));
  }
  arms.quadraticCurveTo(-half - tipR * 1.15, topY(-half) - tipR, -half, topEdge(-half));
  const bow = (x: number) => hangerDepth(support, x);
  const woodBody = finish === 'white' ? new THREE.MeshPhysicalMaterial({ color: 0xe4cfac, map: createBirchTexture(), roughness: 0.64, clearcoat: 0.12, clearcoatRoughness: 0.5 }) : body;
  woodBody.name = 'hanger-birch';
  addMesh(group, extrude(arms, bow), body).name = 'hanger-arms';
  if (finish === 'white') {
    // White shaped hangers carry a birch neck block, slightly proud of the arms on both faces.
    const blockW = support.neckWidth * 0.9;
    const block = new THREE.Shape();
    const m = 24;
    block.moveTo(-blockW, topEdge(-blockW));
    for (let i = 1; i <= m; i++) {
      const x = -blockW + (2 * blockW * i) / m;
      block.lineTo(x, topEdge(x));
    }
    for (let i = m; i >= 0; i--) {
      const x = -blockW + (2 * blockW * i) / m;
      block.lineTo(x, topY(x) - 0.012 - 0.006 * (1 - (x / blockW) ** 2));
    }
    const g = extrude(block);
    g.scale(1, 1, 1.15);
    addMesh(group, g, woodBody).name = 'hanger-neck';
  }
  // Trouser bar: a birch dowel between the arm tips, hidden inside the garment.
  const barY = topY(half) - armH(half) + 0.002;
  const bar = new THREE.CylinderGeometry(0.0055, 0.0055, 2 * (half - 0.012), 24);
  bar.rotateZ(Math.PI / 2);
  const barMesh = addMesh(group, bar, woodBody);
  barMesh.position.set(0, barY, 0);
  barMesh.name = 'hanger-bar';

  // --- chrome hook, as on shop hangers: 5 mm wire, a stem leaning slightly to one side, then an
  // open arc over the top that ends pointing down on the far side. It never closes into a ring.
  const wire = 0.0026;
  // Traced as a pen path (length, turn) so every joint is tangent-continuous; joining a straight
  // stem to a separate arc leaves visible kinks in the chrome highlights.
  const deg = Math.PI / 180;
  const path: [length: number, turn: number][] = [
    [0.014, 0],
    [0.016, -10 * deg], // slight lean away from the open side
    [0.024, 0],
    [0.026 * 200 * deg, 200 * deg], // R 26 mm arc over the top, down the far side
    [0.006 * 40 * deg, -40 * deg], // the cut end flicks outward instead of curling back
  ];
  const pts: THREE.Vector3[] = [];
  let x = 0;
  let y = topEdge(0) - 0.006;
  let heading = 90 * deg;
  pts.push(V(x, y, 0));
  for (const [length, turn] of path) {
    const steps = Math.max(2, Math.ceil(length / 0.0015));
    for (let i = 0; i < steps; i++) {
      const ds = length / steps;
      const mid = heading + turn / steps / 2;
      x += ds * Math.cos(mid);
      y += ds * Math.sin(mid);
      heading += turn / steps;
      pts.push(V(x, y, 0));
    }
  }
  const hookCurve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
  addMesh(group, new THREE.TubeGeometry(hookCurve, 240, wire, 24), chrome).name = 'chrome-hook';
  addMesh(group, new THREE.SphereGeometry(wire, 20, 14), chrome).position.copy(pts[pts.length - 1]);
  const ferrule = new THREE.CylinderGeometry(0.0042, 0.0052, 0.007, 20);
  addMesh(group, ferrule, chrome).position.set(0, topEdge(0) + 0.003, 0);
}
function createBirchTexture(): THREE.DataTexture {
  const width = 256, height = 128;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const grain = Math.sin(y * 0.8 + Math.sin(x * 0.024) * 1.8) * 0.014 + Math.sin(y * 2.7 + x * 0.01) * 0.008;
    const i = (y * width + x) * 4;
    data[i] = (0.91 + grain) * 255; data[i + 1] = (0.86 + grain) * 255;
    data[i + 2] = (0.76 + grain) * 255; data[i + 3] = 255;
  }
  const texture = new THREE.DataTexture(data, width, height);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(2, 12);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** Trousers hanging flat, legs side by side, built from the front leg silhouette. */
function buildTrousers(group: THREE.Group, p: GarmentParams, mat: THREE.Material) {
  const M = measures(p);
  const T = draftTrousers(M);
  const leg = T.pieces[0].edges;
  const d = T.dims;
  // front leg in its drafting frame: centre front at x = cx; move it so the centre front is x = 0
  const cx = (d.hip / 4 - 10) / 2;
  const sh = (pts: Point[]) => pts.map((q) => ({ x: q.x - cx, y: q.y }));
  const gap = 3; // the legs hang touching, with a hair of daylight between them
  const sideL = sh(leg[4].pts); // outer hem -> waist
  const hemL = sh(leg[3].pts); // inner hem -> outer hem
  const inner = sh(leg[2].pts).map((q) => ({ x: Math.min(q.x, -gap), y: q.y })); // crotch -> inner hem
  const crotchY = inner[0].y;
  const innerL: Point[] = [{ x: -gap, y: crotchY }, ...inner.slice(1).map((q) => ({ x: -gap, y: q.y }))];
  const waistL = sh(leg[0].pts); // side -> centre
  const waistFull = concat(waistL, [{ x: 0, y: 0 }], mir(rev(waistL)));
  const L = hemL[0].y;
  const outline = closeLoop(concat(sideL, waistFull, mir(rev(sideL)), mir(hemL), mir(rev(innerL)), [{ x: -gap, y: crotchY }], innerL, hemL));
  const spec: ShellSpec = {
    outline,
    constraints: [],
    closed: segsOf([sideL, mir(sideL), innerL, mir(innerL), [{ x: -gap, y: crotchY }, { x: gap, y: crotchY }]]),
    creases: new Float64Array(0),
    depth: 27,
    roll: 60,
    profile: (q) => 0.85 + 0.15 * smoothstep(L, d.rise * 0.6, q.y),
    fold: (q, back) => {
      const ph = back ? 1.3 : 0;
      const s = q.x < 0 ? -1 : 1;
      const lx = Math.abs(q.x);
      return (
        (0.6 * Math.sin((2 * Math.PI * lx) / 95 + ph + q.y * 0.003 + s) + 0.4 * Math.sin((2 * Math.PI * lx) / 47 + 2 + ph * 1.4 + q.y * 0.005)) *
        (1.2 + 2.8 * smoothstep(crotchY, L, q.y))
      );
    },
    topW: L + 10,
  };
  buildShellLayer(group, spec, false, mat);
  buildShellLayer(group, spec, true, mat);
  addMesh(group, ribBand(openingLoop(spec, waistFull, waistFull), 0.04, 0.25), mat);
}

/** A-line skirt hanging flat from its waistband. */
function buildSkirt(group: THREE.Group, p: GarmentParams, mat: THREE.Material) {
  const M = measures(p);
  const S = draftSkirt(M);
  const front = S.pieces[0].edges;
  const back = S.pieces[1].edges;
  const sideR = front[1].pts;
  const hem = front[2].pts;
  const outlineFor = (waist: Point[]) => closeLoop(concat(waist, sideR, hem, mir(rev(sideR))));
  const len = S.dims.length;
  const spec: ShellSpec = {
    outline: [],
    constraints: [],
    closed: segsOf([sideR, mir(sideR)]),
    creases: new Float64Array(0),
    depth: 26,
    roll: 60,
    profile: (q) => 0.8 + 0.2 * smoothstep(len, 150, q.y),
    fold: (q, back) => {
      // flared folds radiating from the hips to the hem
      const th = Math.atan2(q.x, q.y + 260);
      const ph = back ? 0.9 : 0;
      return (Math.sin(9 * th + 0.5 + ph) + 0.45 * Math.sin(21 * th + 2 + ph)) * 5 * smoothstep(120, len, q.y);
    },
    topW: len + 10,
  };
  buildShellLayer(group, { ...spec, outline: outlineFor(front[0].pts) }, false, mat);
  buildShellLayer(group, { ...spec, outline: outlineFor(back[0].pts) }, true, mat);
  addMesh(group, ribBand(openingLoop(spec, front[0].pts, back[0].pts), 0.035, 0.25), mat);
}

/** Empty tote hanging flat from its handles; the box bottom folds flat. */
function buildTote(group: THREE.Group, p: GarmentParams, mat: THREE.Material): MeshPrintSurface[] {
  const M = measures(p);
  const w = TOTE.w + TOTE.box * 2;
  const hh = TOTE.h + M.lenAdj;
  const outline: Point[] = [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: hh }, { x: 0, y: hh }];
  const spec: ShellSpec = {
    outline,
    constraints: [],
    closed: segsOf([[{ x: w, y: 0 }, { x: w, y: hh }, { x: 0, y: hh }, { x: 0, y: 0 }]]),
    creases: new Float64Array(0),
    depth: 16,
    roll: 55,
    profile: (q) => 0.75 + 0.25 * smoothstep(hh, 0, q.y),
    fold: (q, back) => (0.5 * Math.sin((2 * Math.PI * q.x) / 150 + (back ? 1.5 : 0.3)) + 0.3 * Math.sin((2 * Math.PI * q.x) / 70 + 1.1)) * 1.6 * smoothstep(0, hh * 0.4, q.y),
    topW: hh + 10,
  };
  const surfaces: MeshPrintSurface[] = [];
  for (const back of [false, true]) {
    const layer = buildShellLayer(group, spec, back, mat);
    const n = layer.mesh.pts.length;
    const px = new Float32Array(n);
    const py = new Float32Array(n);
    layer.mesh.pts.forEach((q, i) => {
      px[i] = back ? w - q.x : q.x;
      py[i] = q.y;
    });
    surfaces.push({ panel: back ? 'back' : 'front', geo: layer.geo, px, py, tris: layer.mesh.tris });
  }
  // handles: folded straps sewn to the top edge, hanging in a loop above the bag
  for (const back of [false, true]) {
    const z = (back ? -1 : 1) * (shellDepth(spec, { x: w * 0.25, y: 2 }, back) - 1.5);
    const pts = [
      shellWorld(spec, { x: w * 0.24, y: 20 }, z),
      shellWorld(spec, { x: w * 0.23, y: -120 }, z * 1.15),
      shellWorld(spec, { x: w * 0.5, y: -290 }, z * 1.3),
      shellWorld(spec, { x: w * 0.77, y: -120 }, z * 1.15),
      shellWorld(spec, { x: w * 0.76, y: 20 }, z),
    ];
    const strap = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 64, 0.0055, 10);
    strap.scale(1, 1, 1);
    const sm = addMesh(group, strap, mat);
    sm.scale.set(1, 1, 1);
  }
  return surfaces;
}


/**
 * Catalogue T-shirt built from the reference tee mesh. Size follows the drafted chest and body length;
 * print panels are mapped through the mesh's own flat-pattern UVs.
 */
function buildReferenceTop(group: THREE.Group, p: GarmentParams, mat: THREE.MeshPhysicalMaterial, model: 'tee' | 'sweatshirt' | 'hoodie' = 'tee'): MeshPrintSurface[] | null {
  const ref = model === 'hoodie' ? referenceHoodie() : model === 'sweatshirt' ? referenceSweatshirt() : referenceTee();
  if (!ref) return null;
  const heavy = model !== 'tee';
  const t = heavy
    ? draftTop(measures(p), { ...SWEAT_CUT, sleeve: 'long' })
    : draftTop(measures(p), { extraEase: 0, lengthExtra: 0, sleeve: 'short', frontNeckExtra: 0, hemBand: 0, cuff: 0 });
  const chest = model === 'hoodie' ? REFERENCE_HOODIE_CHEST : model === 'sweatshirt' ? REFERENCE_SWEATSHIRT_CHEST : REFERENCE_TEE_CHEST;
  const length = model === 'hoodie' ? REFERENCE_HOODIE_LENGTH : model === 'sweatshirt' ? REFERENCE_SWEATSHIRT_LENGTH : REFERENCE_TEE_LENGTH;
  const sx = THREE.MathUtils.clamp(t.dims.chest / chest, 0.6, 1.5);
  const sy = THREE.MathUtils.clamp(t.dims.length / length, 0.7, 1.4);
  const built = buildReferenceGeometry(ref, sx, sy, (n) => marketingShade(n), p.garment === 'zipHoodie');
  mat.side = THREE.DoubleSide;
  addMesh(group, built.geometry, mat);
  if (built.label) {
    const label = new THREE.MeshPhysicalMaterial({ color: 0xece8dc, roughness: 0.8, sheen: 0.6, side: THREE.DoubleSide });
    addMesh(group, built.label, label);
  }
  if (built.zipTape) addMesh(group, built.zipTape, new THREE.MeshPhysicalMaterial({ color: 0x2c2c2f, roughness: 0.8, sheen: 0.4, side: THREE.DoubleSide }));
  if (built.zipTeeth) addMesh(group, built.zipTeeth, new THREE.MeshPhysicalMaterial({ color: 0xc9c9ce, metalness: 0.9, roughness: 0.32, side: THREE.DoubleSide }));
  return built.surfaces.map((s) => ({ panel: s.panel as PanelId, geo: built.geometry, px: s.px, py: s.py, tris: s.tris }));
}

/** Transparent overlay that carries a panel texture on a pattern-built garment mesh. */
function meshPrintOverlay(s: MeshPrintSurface, tex: PanelTexture): THREE.Mesh {
  const pos = s.geo.getAttribute('position') as THREE.BufferAttribute;
  const nrm = s.geo.getAttribute('normal') as THREE.BufferAttribute;
  const used = [...new Set(s.tris)];
  const remap = new Map<number, number>();
  const b = tex.bounds;
  const bw = b.maxX - b.minX;
  const bh = b.maxY - b.minY;
  const outPos = new Float32Array(used.length * 3);
  const outNrm = new Float32Array(used.length * 3);
  const outUv = new Float32Array(used.length * 2);
  used.forEach((v, i) => {
    remap.set(v, i);
    const nx = nrm.getX(v);
    const ny = nrm.getY(v);
    const nz = nrm.getZ(v);
    outPos[i * 3] = pos.getX(v) + nx * 0.0009;
    outPos[i * 3 + 1] = pos.getY(v) + ny * 0.0009;
    outPos[i * 3 + 2] = pos.getZ(v) + nz * 0.0009;
    outNrm[i * 3] = nx;
    outNrm[i * 3 + 1] = ny;
    outNrm[i * 3 + 2] = nz;
    outUv[i * 2] = (s.px[v] - b.minX) / bw;
    outUv[i * 2 + 1] = 1 - (s.py[v] - b.minY) / bh;
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(outPos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(outNrm, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(outUv, 2));
  g.setIndex(s.tris.map((v) => remap.get(v)!));
  const m = new THREE.Mesh(g, createInkMaterial(tex.texture));
  m.name = `print-${s.panel}`;
  m.userData.printOverlay = true;
  m.renderOrder = 1;
  m.receiveShadow = true;
  return m;
}

/** Build a 3D draped preview of the sewn garment. */
export function buildGarmentObject(params: GarmentParams, materialId: string, options: GarmentObjectOptions): THREE.Object3D {
  const p = sanitize(params);
  const mat = createPhysicalMaterial(materialId, options.color, 1);
  applyFabricDetail(mat, options);
  mat.vertexColors = true; // baked fold shading
  const outer = new THREE.Group();
  outer.name = 'garment';
  const group = new THREE.Group();
  outer.add(group);
  const marketing = options.presentation === 'marketing';
  if ((options.wash ?? 0) > 0 && /cotton|jersey|fleece|knit/i.test(mat.name)) applyWash(mat, options.wash);
  else if (marketing && /cotton|jersey|fleece|knit/i.test(mat.name)) applyHeather(mat);
  // Inside faces, seen through the neck, sleeves and hem, sit in the shade of the garment itself.
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      '#include <color_fragment>\n\tif (!gl_FrontFacing) diffuseColor.rgb *= 0.55;',
    );
  };
  FOLD_K = Math.max(0, Math.min(3, options.wrinkles ?? 1)) * (marketing ? 0.9 : 1);
  MARKETING = marketing;
  // Ghost-mannequin fullness for legs, skirts and bags; tops are wrapped onto their own body form.
  const volume: Partial<Record<GarmentId, number>> = { trousers: 2.4, skirt: 3.2, tote: 2.6 };
  VOLUME_K = marketing ? volume[p.garment] ?? 1 : 1;
  let surfaces: MeshPrintSurface[] = [];
  switch (p.garment) {
    case 'hoodie':
    case 'zipHoodie': {
      const reference = marketing && options.referenceForm !== false ? buildReferenceTop(group, p, mat, 'hoodie') : null;
      surfaces = reference ?? buildTop(group, p, mat, true, !!options.hanger, options.hangerFinish ?? 'white');
      break;
    }
    case 'sweatshirt': {
      const reference = marketing && options.referenceForm !== false ? buildReferenceTop(group, p, mat, 'sweatshirt') : null;
      surfaces = reference ?? buildTop(group, p, mat, true, !!options.hanger, options.hangerFinish ?? 'white');
      break;
    }
    case 'trousers':
      buildTrousers(group, p, mat);
      break;
    case 'skirt':
      buildSkirt(group, p, mat);
      break;
    case 'tote':
      surfaces = buildTote(group, p, mat);
      break;
    default: {
      const reference = marketing && options.referenceForm !== false && p.garment === 'tshirt' && p.sleeve === 'short'
        ? buildReferenceTop(group, p, mat) : null;
      surfaces = reference ?? buildTop(group, p, mat, false, !!options.hanger, options.hangerFinish ?? 'white');
    }
  }
  FOLD_K = 1;
  VOLUME_K = 1;
  MARKETING = false;

  // printed artwork: one transparent overlay per panel, redrawn in place when layers change
  const prints: { tex: PanelTexture; meshes: THREE.Mesh[] }[] = [];
  if (surfaces.length) {
    for (const panel of getPrintPanels(p)) {
      const own = surfaces.filter((s) => s.panel === panel.id);
      if (!own.length) continue;
      const tex = createPanelTexture(panel.id, panel.bounds, panel.seam);
      const meshes = own.map((s) => meshPrintOverlay(s, tex));
      meshes.forEach((m) => group.add(m));
      prints.push({ tex, meshes });
    }
  }
  const updateArtwork = (layers: ArtworkLayer[]) => {
    for (const pr of prints) {
      const any = pr.tex.redraw(layers);
      for (const m of pr.meshes) {
        m.userData.artworkVisible = any;
        m.visible = any;
      }
    }
  };
  updateArtwork(options.artwork ?? []);
  outer.userData.updateArtwork = updateArtwork;
  outer.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(group);
  const c = box.getCenter(new THREE.Vector3());
  group.position.set(-c.x, -box.min.y + 0.002, -c.z);
  outer.userData.kind = 'garment';
  outer.userData.fabricColor = `#${mat.color.getHexString()}`;
  return outer;
}
