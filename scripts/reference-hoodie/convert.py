#!/usr/bin/env python3
"""Convert the CLO3D export of the reference zip-up hoodie (OBJ, metres) into the compact binary asset
`artifacts/cut-render/public/models/reference-hoodie.bin` (layout: scripts/reference-tee/convert.py, version 2).

Usage: convert.py Zip-Up-Hoodie.obj out.bin

The export is double sided (every piece twice, opposite normals, ~0.4 mm apart) and holds seam-allowance strips,
which are dropped. Kept: back, the two front halves, sleeves, hood halves and hood edge bands, hem rib, cuffs,
kangaroo pocket halves and the zipper (tape + teeth). Because the same mesh also serves the pullover hoodie, the
~9 mm gap along the front opening (front halves and pocket halves) is closed by a bridge strip (part 4) that the
zip variant leaves out.

part: 0 body, 1 rib trim, 2 label, 3 zipper tape, 4 bridge (pullover only), 5 zipper teeth
panel: 0 none, 1 front (both halves), 2 back, 3 sleeveL(+x), 4 sleeveR(-x)
"""
import struct, sys
import numpy as np
import scipy.sparse as sp
from scipy.sparse.csgraph import connected_components

SCALE = 1.5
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
    elif c == 'usemtl': cur = mats.setdefault(' '.join(p[1:]), len(mats))
    elif c == 'f':
        f = [tuple(int(x) - 1 for x in t.split('/')) for t in p[1:]]
        for i in range(1, len(f) - 1): F.append([f[0], f[i], f[i + 1]]); M.append(cur)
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
    U = VT[ti]; P = V[vi]
    isl.append(dict(k=k, fs=fs, n=len(fs), mat=names[M[fs[0]]], mean=P.mean(0), umin=U.min(0), umax=U.max(0), vmin=vi.min()))
seen = {}
for i in sorted(isl, key=lambda i: i['vmin']):
    key = (i['n'], i['mat'], tuple(np.round(i['umin'], 4)), tuple(np.round(i['umax'], 4)))
    seen.setdefault(key, i)
uniq = list(seen.values())
def flat(i): return (i['umax'] - i['umin']).min() < 1e-3          # fold / seam-allowance strip
zipper = [i for i in uniq if i['mat'].startswith('Fabric') and i['n'] > 400]
fabric = [i for i in uniq if not i['mat'].startswith('Fabric') and i['n'] >= 600 and not flat(i)]
jersey = sorted([i for i in fabric if i['mat'].startswith('Hoodie')], key=lambda i: -i['n'])
trim = [i for i in fabric if i['mat'].startswith('Trim')]
back = max(jersey, key=lambda i: i['n'] if i['mean'][2] < -0.1 and abs(i['mean'][0]) < 0.02 and i['n'] > 30000 else 0)
fronts = [i for i in jersey if 15000 < i['n'] < 25000 and i['mean'][2] > 0]
sleeves = [i for i in jersey if 15000 < i['n'] < 25000 and i['mean'][2] <= 0 and abs(i['mean'][0]) > 0.2]
pockets = [i for i in jersey if 4000 < i['n'] < 6000]
assert len(fronts) == 2 and len(sleeves) == 2 and len(pockets) == 2, (len(fronts), len(sleeves), len(pockets))
main = fabric + zipper
print('kept', len(main), 'islands; back', back['n'], 'fronts', [i['n'] for i in fronts], 'sleeves', [i['n'] for i in sleeves], 'zipper', [(i['mat'][:14], i['n']) for i in zipper])

key = {}
pos, nor, uvs, owner = [], [], [], []
tris = []
cz = (V[:, 2].min() + V[:, 2].max()) / 2
for isn, i in enumerate(main):
    f = F[i['fs']]
    n = VN[f[:, :, 2]].mean(1); p = V[f[:, :, 0]].mean(1)
    radial = np.stack([p[:, 0], np.zeros(len(p)), p[:, 2] - cz], 1)
    flip = np.mean(np.sum(n * radial, 1)) < 0
    for tri in f:
        ids = []
        for (vi, ti, ni) in tri:
            k = (vi, ti, ni)
            if k not in key:
                key[k] = len(pos); pos.append(V[vi] * SCALE); uvs.append(VT[ti] * SCALE); nor.append(VN[ni] * (-1 if flip else 1)); owner.append(isn)
            ids.append(key[k])
        tris.append(ids[::-1] if flip else ids)
pos, nor, uvs, owner = np.array(pos), np.array(nor), np.array(uvs), np.array(owner)
tris = [list(t) for t in tris]
n0 = len(pos)

# ---- bridge strips closing the front opening (front halves, pocket halves) ----
def centre_boundary(isl_, side):
    """Vertices on the boundary of a piece that lie on the centre line, sorted by y."""
    sel = set(np.where(owner == main.index(isl_))[0])
    count = {}
    for t in tris:
        if t[0] in sel:
            for a, b in ((t[0], t[1]), (t[1], t[2]), (t[2], t[0])):
                k = (min(a, b), max(a, b)); count[k] = count.get(k, 0) + 1
    vs = set()
    for (a, b), c_ in count.items():
        if c_ == 1: vs.update((a, b))
    vs = [v for v in vs if abs(pos[v, 0]) < 0.012 * SCALE and abs(pos[v, 0]) > 0]
    return sorted(vs, key=lambda v: pos[v, 1])

def bridge(a, b):
    L = centre_boundary(a, -1); R = centre_boundary(b, 1)
    if pos[L[0], 0] > 0: L, R = R, L
    # copy the vertices so the bridge carries its own part id
    cp = {}
    def dup(v):
        if v not in cp:
            cp[v] = len(pos_l); orig_of[len(pos_l)] = v; pos_l.append(pos[v]); nor_l.append(nor[v]); uv_l.append(uvs[v]); own_l.append(-1)
        return cp[v]
    i = j = 0
    out = []
    while i < len(L) - 1 or j < len(R) - 1:
        advL = j >= len(R) - 1 or (i < len(L) - 1 and pos[L[i + 1], 1] <= pos[R[j + 1], 1])
        if advL: out.append((dup(L[i]), dup(R[j]), dup(L[i + 1]))); i += 1
        else: out.append((dup(L[i]), dup(R[j]), dup(R[j + 1]))); j += 1
    return out
pos_l, nor_l, uv_l, own_l = list(pos), list(nor), list(uvs), list(owner)
orig_of = {}
bridge_tris = []
trim_fronts = [i for i in trim if i['mean'][2] > 0 and 3000 < i['n'] < 5000]
assert len(trim_fronts) == 2
for a, b in (tuple(fronts), tuple(pockets), tuple(trim_fronts)):
    bt = bridge(a, b)
    # outward = the side the neighbouring cloth faces
    for t in bt:
        nrm = np.cross(np.array(pos_l[t[1]]) - pos_l[t[0]], np.array(pos_l[t[2]]) - pos_l[t[0]])
        if nrm[2] < 0: t = (t[0], t[2], t[1])
        bridge_tris.append(t)
    print('bridge', len(bt), 'triangles')
# bridge normals: average across the opening so the strip reads as flat cloth, not as a ridge
acc = {}
for t in bridge_tris:
    m = sum(np.array(nor_l[orig_of[v]]) / (np.linalg.norm(nor_l[orig_of[v]]) or 1) for v in t)
    for v in t: acc[v] = acc.get(v, 0) + m
for v, m in acc.items(): nor_l[v] = m / (np.linalg.norm(m) or 1)
pos, nor, uvs, owner = np.array(pos_l), np.array(nor_l), np.array(uv_l), np.array(own_l)
tris = np.array(tris + [list(t) for t in bridge_tris])
n = len(pos)
print('vertices', n, 'triangles', len(tris))

def corr(a, b):
    a = a - a.mean(); b = b - b.mean()
    d = np.sqrt((a * a).sum() * (b * b).sum())
    return float((a * b).sum() / d) if d else 1.0

panel = np.zeros(n, np.uint8); part = np.zeros(n, np.uint8)
px = np.zeros(n, np.float32); py = np.zeros(n, np.float32)
def frame(items, pid, direction):
    sel = np.where(np.isin(owner, [main.index(i) for i in items]))[0]
    U = uvs[sel] * 1000; P = pos[sel]
    uc = (U[:, 0].min() + U[:, 0].max()) / 2; top = U[:, 1].max()
    sgn = 1.0 if corr(U[:, 0], direction(P)) >= 0 else -1.0
    panel[sel] = pid
    px[sel] = (U[:, 0] - uc) * sgn
    py[sel] = top - U[:, 1]
frame(fronts, 1, lambda P: P[:, 0])
frame([back], 2, lambda P: -P[:, 0])
for s in sleeves:
    left = s['mean'][0] > 0
    frame([s], 3 if left else 4, (lambda P: -P[:, 2]) if left else (lambda P: P[:, 2]))
for i in trim: part[np.where(owner == main.index(i))[0]] = 1
for i in zipper: part[np.where(owner == main.index(i))[0]] = 3 if i['mat'].startswith('Fabric54404_FRONT') else 5
bridged = np.zeros(n, bool); bridged[n0:] = True
part[n0:] = 4
vb = np.unique(tris[len(tris) - len(bridge_tris):].ravel()); part[vb] = 4

fw = (max(i['umax'][0] for i in fronts) - min(i['umin'][0] for i in fronts)) * 1000 * SCALE
fh = (fronts[0]['umax'][1] - fronts[0]['umin'][1]) * 1000 * SCALE
print('front width mm', round(fw), 'height mm', round(fh), '=> chest circumference', round(fw * 2))
print('bounds m', np.round(pos.min(0), 3), np.round(pos.max(0), 3))
nl = np.linalg.norm(nor, axis=1, keepdims=True); nl[nl == 0] = 1
nor8 = np.zeros((n, 4), np.int8); nor8[:, :3] = np.round(nor / nl * 127)
def pad4(b): return b + b'\0' * ((-len(b)) % 4)
out = bytearray(b'RTEE' + struct.pack('<III', 2, n, len(tris)))
out += pos.astype('<f4').tobytes() + nor8.tobytes() + uvs.astype('<f4').tobytes()
out += px.astype('<f4').tobytes() + py.astype('<f4').tobytes()
out += pad4(panel.tobytes()) + pad4(part.tobytes())
out += tris.astype('<u4').tobytes()
open(dst, 'wb').write(out)
print('bytes', len(out))
for pid in range(1, 5): print('panel', pid, 'verts', int((panel == pid).sum()))
for pt in (1, 3, 4, 5): print('part', pt, 'verts', int((part == pt).sum()))
