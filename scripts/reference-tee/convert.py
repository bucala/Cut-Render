#!/usr/bin/env python3
"""Convert the CLO3D export of the reference T-shirt (OBJ, mm) into the compact binary asset
`artifacts/cut-render/public/models/reference-tee.bin` read by engine/reference-tee.ts.

Usage: convert.py Hi_T-shirt.obj out.bin

CLO writes UVs in metres as the flat pattern, so every UV island is one pattern piece. The converter
classifies the islands (front, back, two sleeves, hems, rib collar, label) and stores, per vertex, the
print panel it belongs to and its position in that panel's drafting frame (mm, x centred, y down from the
top of the piece), so artwork lands on the pattern exactly, whatever the folds do to the surface.

Binary layout (little endian, every block 4-byte aligned):
  'RTEE' u32 version, u32 vertexCount, u32 triangleCount
  f32 position[n*3] (metres, mm/1000)   i8 normal[n*4] (x,y,z,0)    f32 uv[n*2] (metres)
  f32 px[n]  f32 py[n]  (mm, panel frame)   u8 panel[n] (padded)   u8 part[n] (padded)
  u16 index[m*3] (padded)
panel: 0 none 1 front 2 back 3 sleeveL(+x) 4 sleeveR(-x) 5 neckF 6 neckB;  part: 0 body 1 collar 2 label
"""
import struct, sys, collections
import numpy as np

src, dst = sys.argv[1], sys.argv[2]
V, VT, VN, F, M = [], [], [], [], []
cur = None
for line in open(src):
    p = line.split()
    if not p: continue
    if p[0] == 'v': V.append(list(map(float, p[1:4])))
    elif p[0] == 'vt': VT.append(list(map(float, p[1:3])))
    elif p[0] == 'vn': VN.append(list(map(float, p[1:4])))
    elif p[0] == 'usemtl': cur = p[1]
    elif p[0] == 'f':
        F.append([tuple(int(x) - 1 for x in t.split('/')) for t in p[1:]]); M.append(cur)
V, VT, VN = np.array(V), np.array(VT), np.array(VN)

# unified vertices
key = {}
pos, nor, uv, src_island = [], [], [], []
tris = []
for f in F:
    ids = []
    for (vi, ti, ni) in f:
        k = (vi, ti, ni)
        if k not in key:
            key[k] = len(pos); pos.append(V[vi]); uv.append(VT[ti]); nor.append(VN[ni])
        ids.append(key[k])
    tris.append(ids)
pos, nor, uv = np.array(pos), np.array(nor), np.array(uv)
tris = np.array(tris)
n = len(pos)

# UV islands (union over shared uv indices)
par = list(range(len(VT)))
def find(a):
    while par[a] != a: par[a] = par[par[a]]; a = par[a]
    return a
for f in F:
    for t in f[1:]:
        ra, rb = find(f[0][1]), find(t[1])
        if ra != rb: par[ra] = rb
face_island = np.array([find(f[0][1]) for f in F])
islands = collections.OrderedDict()
for i, k in enumerate(face_island): islands.setdefault(k, []).append(i)

panel = np.zeros(n, np.uint8); part = np.zeros(n, np.uint8)
px = np.zeros(n, np.float32); py = np.zeros(n, np.float32)

def verts_of(faces): return np.unique(tris[faces].ravel())

def corr(a, b):
    a = a - a.mean(); b = b - b.mean()
    d = np.sqrt((a * a).sum() * (b * b).sum())
    return float((a * b).sum() / d) if d else 1.0

info = []
for k, faces in islands.items():
    vs = verts_of(faces)
    P, U = pos[vs], uv[vs]
    info.append((k, faces, vs, P.mean(0), U.min(0), U.max(0), len(faces), M[faces[0]]))

big = sorted(info, key=lambda r: -r[6])
# main pieces: two biggest = front/back body, next two = sleeves
body = [r for r in big if r[7].startswith('Base') and r[6] > 10000]
front = max(body, key=lambda r: r[3][2]); back = min(body, key=lambda r: r[3][2])
sleeves = [r for r in big if r[7].startswith('Base') and 5000 < r[6] < 10000]
frame = {}   # island key -> (panel id, uc, vtop, sign, scale on y)
def assign(r, pid, direction):
    k, faces, vs, c, umin, umax, cnt, mat = r
    U = uv[vs]; P = pos[vs]
    uc = (umin[0] + umax[0]) / 2
    sgn = 1.0 if corr(U[:, 0], direction(P)) >= 0 else -1.0
    frame[k] = (pid, uc, umax[1], sgn)
assign(front, 1, lambda P: P[:, 0])
assign(back, 2, lambda P: -P[:, 0])
for s in sleeves:
    left = s[3][0] > 0
    assign(s, 3 if left else 4, (lambda P: -P[:, 2]) if left else (lambda P: P[:, 2]))
# every other Base island (turned hems) continues the nearest main piece
mains = [front, back] + sleeves
for r in info:
    if r[0] in frame or not r[7].startswith('Base'): continue
    best = min(mains, key=lambda m: np.linalg.norm(m[3] - r[3]))
    pid, uc, vtop, sgn = frame[best[0]]
    frame[r[0]] = (pid, uc, vtop, sgn)
for r in info:
    k, faces, vs = r[0], r[1], r[2]
    if k not in frame: continue
    pid, uc, vtop, sgn = frame[k]
    panel[vs] = pid
    px[vs] = (uv[vs, 0] - uc) * 1000 * sgn
    py[vs] = (vtop - uv[vs, 1]) * 1000

# label patch
for r in info:
    if r[7].startswith('Patch'): part[r[2]] = 2
# collar: two layers; the outer one (larger radius) is printable
col = [r for r in info if r[7].startswith('Collar')]
allc = np.unique(np.concatenate([r[2] for r in col]))
cx, cz = pos[allc, 0].mean(), pos[allc, 2].mean()
rad = lambda vs: np.hypot(pos[vs, 0] - cx, pos[vs, 2] - cz)
outer = max(col, key=lambda r: rad(r[2]).mean())
for r in col: part[r[2]] = 1
vs = outer[2]
R = rad(vs).mean()
phi = np.arctan2(pos[vs, 0] - cx, pos[vs, 2] - cz)   # 0 at front (+z)
# the collar rises toward the back, so its height is read from the flat strip (uv v), not from y
vv = uv[vs, 1]
s = (vv - vv.min()) / (vv.max() - vv.min())
if corr(pos[vs, 1] - pos[vs, 1].mean(), vv) < 0: s = 1 - s   # s = 1 at the rolled top edge
front_half = np.abs(phi) < np.pi / 2
panel[vs] = np.where(front_half, 5, 6)
arc_front = phi * R
arc_back = -np.sign(phi) * (np.pi - np.abs(phi)) * R
px[vs] = np.where(front_half, arc_front, arc_back)
py[vs] = 25 + (1 - s) * 25
print('collar R mm', round(R, 1), 'strip height mm', round((vv.max() - vv.min()) * 1000, 1))

# triangles whose vertices disagree on panel carry no print (seam between collar halves etc.)
# normals
nl = np.linalg.norm(nor, axis=1, keepdims=True); nl[nl == 0] = 1
nor = nor / nl
nor8 = np.zeros((n, 4), np.int8); nor8[:, :3] = np.round(nor * 127)

def pad4(b): return b + b'\0' * ((-len(b)) % 4)
out = bytearray()
out += b'RTEE' + struct.pack('<III', 1, n, len(tris))
out += (pos / 1000).astype('<f4').tobytes()
out += nor8.tobytes()
out += uv.astype('<f4').tobytes()
out += px.astype('<f4').tobytes() + py.astype('<f4').tobytes()
out += pad4(panel.tobytes()) + pad4(part.tobytes())
out += pad4(tris.astype('<u2').tobytes())
open(dst, 'wb').write(out)
print('vertices', n, 'triangles', len(tris), 'bytes', len(out))
for pid in range(1, 7): print('panel', pid, 'verts', int((panel == pid).sum()))
