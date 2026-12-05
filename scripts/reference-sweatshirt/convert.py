#!/usr/bin/env python3
"""Convert the CLO3D export of the reference crewneck sweatshirt (OBJ, metres, ~110 MB) into the compact
binary asset `artifacts/cut-render/public/models/reference-sweatshirt.bin` (layout: see
scripts/reference-tee/convert.py, version 2 = u32 indices).

Usage: convert.py Hi_sweatshirt.obj out.bin

The CLO export is double sided (every piece twice, 0.2-0.4 mm apart, opposite normals) and carries a lot of
topstitch/puckering geometry. The converter keeps one shell of the body, sleeves, hem rib, cuffs and the
folded collar rib, scales the garment x2 (the simulation is half size) and stores for every vertex the print
panel and its position in that panel's drafting frame (mm, x centred, y down from the top of the piece).
"""
import struct, sys, collections
import numpy as np
import scipy.sparse as sp
from scipy.sparse.csgraph import connected_components

SCALE = 2.0
src, dst = sys.argv[1], sys.argv[2]
V, VT, VN, F, M = [], [], [], [], []
mats, cur = {}, 0
for line in open(src):
    p = line.split()
    if not p: continue
    c = p[0]
    if c == 'v': V.append(p[1:4])
    elif c == 'vt': VT.append(p[1:3])
    elif c == 'vn': VN.append(p[1:4])
    elif c == 'usemtl': cur = mats.setdefault(p[1], len(mats))
    elif c == 'f': F.append([tuple(int(x) - 1 for x in t.split('/')) for t in p[1:]]); M.append(cur)
V, VT, VN, F, M = np.array(V, float), np.array(VT, float), np.array(VN, float), np.array(F), np.array(M)
names = {v: k for k, v in mats.items()}
nt = len(VT)
r = np.concatenate([F[:, 0, 1], F[:, 1, 1]]); c = np.concatenate([F[:, 1, 1], F[:, 2, 1]])
_, lab = connected_components(sp.coo_matrix((np.ones(len(r)), (r, c)), shape=(nt, nt)), directed=False)
fl = lab[F[:, 0, 1]]

isl = []
for k in np.unique(fl):
    fs = np.where(fl == k)[0]
    vi = np.unique(F[fs][:, :, 0]); ti = np.unique(F[fs][:, :, 1])
    U = VT[ti]
    isl.append(dict(k=k, fs=fs, n=len(fs), mat=names[M[fs[0]]], mean=V[vi].mean(0), umin=U.min(0), umax=U.max(0), vmin=vi.min()))
# one shell per piece: identical (face count, material, uv box) -> keep the first
seen = {}
for i in sorted(isl, key=lambda i: i['vmin']):
    key = (i['n'], i['mat'], tuple(np.round(i['umin'], 4)), tuple(np.round(i['umax'], 4)))
    seen.setdefault(key, i)
keep = [i for i in seen.values() if i['n'] > 700 and not i['mat'].startswith('Material')]
jersey = sorted([i for i in keep if i['mat'].startswith('Knit')], key=lambda i: -i['n'])
rib = [i for i in keep if i['mat'].startswith('Rib')]
body = [i for i in jersey if i['n'] > 40000]
front = max(body, key=lambda i: i['mean'][2]); back = min(body, key=lambda i: i['mean'][2])
sleeves = [i for i in jersey if 20000 < i['n'] < 40000]
hem = max(rib, key=lambda i: i['n'])
collar = [i for i in rib if i['mean'][1] > 0.6]
cuffs = [i for i in rib if i is not hem and i not in collar and i['n'] > 4000]
main = [front, back] + sleeves + [hem] + cuffs + collar
print('kept', len(main), 'islands; front', front['n'], 'back', back['n'], 'sleeves', [s['n'] for s in sleeves], 'hem', hem['n'], 'cuffs', [c['n'] for c in cuffs], 'collar', [c['n'] for c in collar])

# unified vertices over kept faces, outward winding
key = {}
pos, nor, uvs, owner = [], [], [], []
tris = []
for isn, i in enumerate(main):
    fs = i['fs']
    f = F[fs]
    n = VN[f[:, :, 2]].mean(1); p = V[f[:, :, 0]].mean(1)
    # radial test about the vertical axis through the garment centre (x = 0, z = bounding-box centre)
    cz = (V[:, 2].min() + V[:, 2].max()) / 2
    radial = np.stack([p[:, 0], np.zeros(len(p)), p[:, 2] - cz], 1)
    flip = np.mean(np.sum(n * radial, 1)) < 0
    i['flip'] = flip
    for tri in f:
        ids = []
        for (vi, ti, ni) in tri:
            k = (vi, ti, ni)
            if k not in key:
                key[k] = len(pos); pos.append(V[vi] * SCALE); uvs.append(VT[ti] * SCALE); nor.append(VN[ni] * (-1 if flip else 1)); owner.append(isn)
            ids.append(key[k])
        tris.append(ids[::-1] if flip else ids)
pos, nor, uvs, tris, owner = np.array(pos), np.array(nor), np.array(uvs), np.array(tris), np.array(owner)
n = len(pos)
print('vertices', n, 'triangles', len(tris))

def corr(a, b):
    a = a - a.mean(); b = b - b.mean()
    d = np.sqrt((a * a).sum() * (b * b).sum())
    return float((a * b).sum() / d) if d else 1.0

panel = np.zeros(n, np.uint8); part = np.zeros(n, np.uint8)
px = np.zeros(n, np.float32); py = np.zeros(n, np.float32)
def frame(i, pid, direction):
    sel = np.where(owner == main.index(i))[0]
    U = uvs[sel] * 1000; P = pos[sel]
    uc = (U[:, 0].min() + U[:, 0].max()) / 2; top = U[:, 1].max()
    sgn = 1.0 if corr(U[:, 0], direction(P)) >= 0 else -1.0
    panel[sel] = pid
    px[sel] = (U[:, 0] - uc) * sgn
    py[sel] = top - U[:, 1]
frame(front, 1, lambda P: P[:, 0])
frame(back, 2, lambda P: -P[:, 0])
for s in sleeves:
    left = s['mean'][0] > 0
    frame(s, 3 if left else 4, (lambda P: -P[:, 2]) if left else (lambda P: P[:, 2]))
    print('sleeve', 'sleeveL(+x)' if left else 'sleeveR(-x)', 'width mm', round((s['umax'][0] - s['umin'][0]) * 1000 * SCALE), 'height mm', round((s['umax'][1] - s['umin'][1]) * 1000 * SCALE))

# folded collar rib: the layer farthest from the axis is the printable one
cm = np.where(np.isin(owner, [main.index(c) for c in collar]))[0]
cx, cz = pos[cm, 0].mean(), pos[cm, 2].mean()
for c in collar:
    sel = np.where(owner == main.index(c))[0]
    c['R'] = np.hypot(pos[sel, 0] - cx, pos[sel, 2] - cz).mean()
    c['strip'] = (c['umax'][1] - c['umin'][1]) * 1000 * SCALE
    print('collar piece', c['n'], 'R mm', round(c['R'] * 1000, 1), 'uv height mm', round(c['strip'], 2))
outer = max([c for c in collar if c['strip'] > 10], key=lambda c: c['R'])
sel = np.where(owner == main.index(outer))[0]
R = outer['R']
phi = np.arctan2(pos[sel, 0] - cx, pos[sel, 2] - cz)   # 0 at the front (+z)
vv = uvs[sel, 1]
s = (vv - vv.min()) / (vv.max() - vv.min())
if corr(pos[sel, 1] - pos[sel, 1].mean(), vv) < 0: s = 1 - s
frontHalf = np.abs(phi) < np.pi / 2
panel[sel] = np.where(frontHalf, 5, 6)
px[sel] = np.where(frontHalf, phi * R, -np.sign(phi) * (np.pi - np.abs(phi)) * R) * 1000
py[sel] = 25 + (1 - s) * 25
for c in collar: part[np.where(owner == main.index(c))[0]] = 1

b = pos.min(0), pos.max(0)
print('bounds m', np.round(b[0], 3), np.round(b[1], 3))
fw = (front['umax'][0] - front['umin'][0]) * 1000 * SCALE
fh = (front['umax'][1] - front['umin'][1]) * 1000 * SCALE
print('front piece width mm', round(fw), 'height mm', round(fh), '=> chest circumference', round(fw * 2), 'REFERENCE chest/length constants')
nl = np.linalg.norm(nor, axis=1, keepdims=True); nl[nl == 0] = 1
nor8 = np.zeros((n, 4), np.int8); nor8[:, :3] = np.round(nor / nl * 127)
def pad4(b): return b + b'\0' * ((-len(b)) % 4)
out = bytearray(b'RTEE' + struct.pack('<III', 2, n, len(tris)))
out += pos.astype('<f4').tobytes()
out += nor8.tobytes()
out += uvs.astype('<f4').tobytes()
out += px.astype('<f4').tobytes() + py.astype('<f4').tobytes()
out += pad4(panel.tobytes()) + pad4(part.tobytes())
out += tris.astype('<u4').tobytes()
open(dst, 'wb').write(out)
print('bytes', len(out))
for pid in range(1, 7): print('panel', pid, 'verts', int((panel == pid).sum()))
