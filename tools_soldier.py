#!/usr/bin/env python3
# Soldado enemigo de SHOTTER generado por código (numpy + scipy + PIL, sin
# Blender):   python3 tools_soldier.py   ->  assets/soldier.glb
#
# · Mallas paramétricas suaves: barridos de superelipse (torso, mangas,
#   perneras, correas, dedos), cajas redondeadas (chaleco, bolsas, receptor),
#   elipsoides y tornos (casco, máscara, filtros, ópticas).
# · Postura de tirador ya modelada (culata al hombro, mano en el guardamanos):
#   la animación del juego solo suma desplazamientos pequeños.
# · Esqueleto con pesos suaves en hombro, codo, cadera, rodilla y cuello
#   (los huesos tienen rotación de reposo identidad: el juego los gira en
#   ejes del modelo, como hacía con los pivotes del modelo anterior).
# · Texturas procedurales horneadas en un atlas: albedo (camuflaje 3D sin
#   costuras, polvo), normal (pliegues, MOLLE, costuras, ranuras), AO por
#   vóxeles, rugosidad y una máscara de tinte (uniforme / equipo / metal)
#   que el juego colorea por enemigo.
# Coordenadas glTF: X derecha, Y arriba, el soldado mira hacia -Z.
import io, json, math, os, struct, sys, time
import numpy as np
from PIL import Image
from scipy import ndimage
from scipy.interpolate import PchipInterpolator

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.environ.get("SOLDIER_OUT", os.path.join(HERE, "assets", "soldier.glb"))
ATLAS = int(os.environ.get("SOLDIER_ATLAS", "2048"))
FLAT = os.environ.get("SOLDIER_FLAT") == "1"   # sin texturas (iterar formas)
T0 = time.time()


def log(*a):
    print("[%5.1fs]" % (time.time() - T0), *a, flush=True)


# ------------------------------------------------------------------ utilidades
def V3(x, y, z):
    return np.array([x, y, z], dtype=np.float64)


def nrm(a, eps=1e-12):
    n = np.linalg.norm(a, axis=-1, keepdims=True)
    return a / np.maximum(n, eps)


def smooth(a, b, x):
    t = np.clip((np.asarray(x, np.float64) - a) / (b - a), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def rx(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[1, 0, 0], [0, c, -s], [0, s, c]], np.float64)


def ry(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]], np.float64)


def rz(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]], np.float64)


def tangent_rot(n, along):
    """rotación para cajas apoyadas en una superficie: +Z local = normal n,
    +Y local = 'along' proyectado sobre el plano tangente."""
    n = nrm(np.asarray(n, np.float64))
    a = np.asarray(along, np.float64)
    y = nrm(a - np.dot(a, n) * n)
    x = np.cross(y, n)
    return np.stack([x, y, n], axis=1)


def look_rot(d, up=(0, 1, 0)):
    """matriz cuyas columnas (x, y, z) llevan el eje local +Y a la dirección d."""
    d = nrm(np.asarray(d, np.float64))
    u = np.asarray(up, np.float64)
    if abs(np.dot(u, d)) > 0.95:
        u = np.array([0.0, 0.0, -1.0])
    x = nrm(np.cross(d, u))
    z = np.cross(x, d)
    return np.stack([x, d, z], axis=1)


# ------------------------------------------------------------------ ruido
def _hash(ix, iy, iz, seed):
    h = (ix * 374761393 + iy * 668265263 + iz * 1440662683 + seed * 2246822519) & 0xFFFFFFFF
    h = ((h ^ (h >> 13)) * 1274126177) & 0xFFFFFFFF
    h = h ^ (h >> 16)
    return (h & 0xFFFFFF).astype(np.float64) / 16777216.0


def vnoise(P, seed=0):
    """ruido de valor 3D con interpolación quíntica (valores 0..1)."""
    p = np.asarray(P, np.float64)
    i = np.floor(p)
    f = p - i
    i = i.astype(np.int64)
    u = f * f * f * (f * (f * 6 - 15) + 10)
    x0, y0, z0 = i[..., 0], i[..., 1], i[..., 2]
    x1, y1, z1 = x0 + 1, y0 + 1, z0 + 1
    ux, uy, uz = u[..., 0], u[..., 1], u[..., 2]
    a = _hash(x0, y0, z0, seed); b = _hash(x1, y0, z0, seed)
    c = _hash(x0, y1, z0, seed); d = _hash(x1, y1, z0, seed)
    e = _hash(x0, y0, z1, seed); f_ = _hash(x1, y0, z1, seed)
    g = _hash(x0, y1, z1, seed); h = _hash(x1, y1, z1, seed)
    k0 = a + (b - a) * ux; k1 = c + (d - c) * ux
    k2 = e + (f_ - e) * ux; k3 = g + (h - g) * ux
    m0 = k0 + (k1 - k0) * uy; m1 = k2 + (k3 - k2) * uy
    return m0 + (m1 - m0) * uz


def fbm(P, oct=4, seed=0, lac=2.07, gain=0.5):
    p = np.asarray(P, np.float64)
    s = 0.0; amp = 0.5; tot = 0.0
    for o in range(oct):
        s = s + amp * vnoise(p, seed + o * 31)
        tot += amp
        amp *= gain
        p = p * lac + 17.31
    return s / tot


def noise2(U, V, sx, sy, seed=0, oct=3):
    """ruido 2D en el espacio (u, v) en metros, escalas sx, sy."""
    P = np.stack([U / sx, V / sy, np.full_like(U, seed * 0.37)], axis=-1)
    return fbm(P, oct, seed)


# ------------------------------------------------------------------ esqueleto
BONES = ["hips", "torso", "head", "armL", "elbowL", "armR", "elbowR", "gun",
         "legL", "kneeL", "legR", "kneeR"]
PARENT = {"hips": None, "torso": "hips", "head": "torso", "armL": "torso",
          "elbowL": "armL", "armR": "torso", "elbowR": "armR", "gun": "torso",
          "legL": "hips", "kneeL": "legL", "legR": "hips", "kneeR": "legR"}
BI = {b: i for i, b in enumerate(BONES)}

# postura: torso perfilado (hombro izquierdo adelantado) e inclinado al frente;
# la cabeza baja hacia la culata. Todo lo "alto" se modela erguido y se dobla
# con pose_upper(), que reparte el giro entre la cadera y el pecho
TORSO_PIVOT = V3(0.0, 1.04, 0.0)
NECK_PIVOT0 = V3(0.0, 1.515, 0.005)
YAW_UB, LEAN_UB = -0.30, -0.12
HEAD_PITCH, HEAD_ROLL, HEAD_YAW = -0.20, -0.10, 0.22
R_UB = ry(YAW_UB) @ rx(LEAN_UB)


def _ub(P, s):
    """giro progresivo del tronco: s=0 (cadera) .. 1 (pecho)."""
    rel = P - TORSO_PIVOT
    out = np.empty_like(P)
    # rotación interpolada por punto: ángulos escalados por s
    ya = YAW_UB * s; la = LEAN_UB * s
    cy, sy_ = np.cos(ya), np.sin(ya)
    cl, sl = np.cos(la), np.sin(la)
    x, y, z = rel[..., 0], rel[..., 1], rel[..., 2]
    y1 = y * cl - z * sl
    z1 = y * sl + z * cl
    out[..., 0] = x * cy + z1 * sy_
    out[..., 1] = y1
    out[..., 2] = -x * sy_ + z1 * cy
    return out + TORSO_PIVOT


NECK_PIVOT = _ub(NECK_PIVOT0[None], np.ones(1))[0]
R_HEAD = ry(HEAD_YAW) @ R_UB @ rz(HEAD_ROLL) @ rx(HEAD_PITCH)


def _head(P):
    return (P - NECK_PIVOT0) @ R_HEAD.T + NECK_PIVOT


def pose_upper(P):
    """postura de la parte alta (puntos modelados erguidos)."""
    y = P[..., 1]
    s = smooth(0.97, 1.27, y)
    out = _ub(P, s)
    hf = smooth(1.50, 1.565, y)[..., None]
    if np.any(hf > 0):
        out = out * (1 - hf) + _head(P) * hf
    return out


def pose_head(P):
    return _head(P)


def unpose_head(P):
    """inversa de pose_head: de la cabeza posada al espacio de modelado
    (para pintar detalles de la cara en coordenadas de la cabeza erguida)."""
    return (P - NECK_PIVOT) @ R_HEAD + NECK_PIVOT0


# articulaciones en postura (las de brazos y arma, modeladas directamente)
J = {
    "hips": V3(0.0, 0.97, 0.0),
    "torso": TORSO_PIVOT.copy(),
    "head": NECK_PIVOT.copy(),
    "legL": V3(-0.095, 0.93, 0.0), "kneeL": V3(-0.104, 0.51, -0.016),
    "legR": V3(0.095, 0.93, 0.0), "kneeR": V3(0.104, 0.51, -0.016),
}
J["armL"] = pose_upper(V3(-0.186, 1.418, 0.012)[None])[0]
J["armR"] = pose_upper(V3(0.186, 1.418, 0.012)[None])[0]
ANKLE = {"L": V3(-0.11, 0.105, 0.006), "R": V3(0.11, 0.105, 0.006)}
# arma: hueso en la parte alta del pistolete; apunta a -Z
GUN_POS = V3(0.118, 1.418, -0.385)
J["gun"] = GUN_POS.copy()
# mano izquierda bajo el guardamanos, derecha en el pistolete
J["elbowL"] = V3(-0.085, 1.272, -0.355)
J["elbowR"] = V3(0.262, 1.205, -0.165)
WRIST = {"L": V3(0.045, 1.428, -0.565), "R": V3(0.142, 1.392, -0.322)}


# ------------------------------------------------------------------ pesos
def w_rigid(bone):
    def f(P):
        n = P.shape[0]
        Jx = np.zeros((n, 4), np.int64); W = np.zeros((n, 4))
        Jx[:, 0] = BI[bone]; W[:, 0] = 1
        return Jx, W
    return f


def _pack(n, pairs):
    """pairs: lista de (bone, peso[n]) -> joints/weights top-4 normalizados."""
    B = np.array([BI[b] for b, _ in pairs])
    Wm = np.stack([np.broadcast_to(w, (n,)) for _, w in pairs], axis=1)
    order = np.argsort(-Wm, axis=1)[:, :4]
    Wt = np.take_along_axis(Wm, order, axis=1)
    Jt = B[order]
    if Wt.shape[1] < 4:
        pad = 4 - Wt.shape[1]
        Wt = np.concatenate([Wt, np.zeros((n, pad))], 1)
        Jt = np.concatenate([Jt, np.zeros((n, pad), np.int64)], 1)
    s = Wt.sum(1, keepdims=True)
    Wt = Wt / np.maximum(s, 1e-9)
    return Jt, Wt


def _f_joint(P, j, d, w):
    """fracción hija (0..1) al cruzar la articulación j en la dirección d."""
    return smooth(-w, w, (P - j) @ nrm(d))


def w_spine(P):
    """cadera -> torso -> cabeza a lo largo del tronco (posado)."""
    n = P.shape[0]
    ft = smooth(1.00, 1.13, P[:, 1])
    up = NECK_PIVOT - J["torso"]
    fh = _f_joint(P, NECK_PIVOT + nrm(up) * 0.015, up, 0.028)
    return _pack(n, [("hips", 1 - ft), ("torso", ft * (1 - fh)), ("head", ft * fh)])


def w_arm(side):
    S, E, Wr = J["arm" + side], J["elbow" + side], WRIST[side]
    du, df = nrm(E - S), nrm(Wr - E)

    def f(P):
        n = P.shape[0]
        fs = _f_joint(P, S, du, 0.045)
        fe = _f_joint(P, E, du + df, 0.035)
        return _pack(n, [("torso", 1 - fs), ("arm" + side, fs * (1 - fe)), ("elbow" + side, fs * fe)])
    return f


def w_leg(side):
    H, K = J["leg" + side], J["knee" + side]
    A = ANKLE[side]
    du, dl = nrm(K - H), nrm(A - K)

    def f(P):
        n = P.shape[0]
        fh = _f_joint(P, H + V3(0, -0.02, 0), du, 0.05)
        fk = _f_joint(P, K, du + dl, 0.035)
        return _pack(n, [("hips", 1 - fh), ("leg" + side, fh * (1 - fk)), ("knee" + side, fh * fk)])
    return f


# ------------------------------------------------------------------ parches
class Patch:
    """superficie paramétrica P(U, V) con U, V en [0, 1]."""

    def __init__(self, name, fn, us, vs, kind, inside, weights, group="body",
                 wrap_u=False, tex=None, occl=True):
        self.name, self.fn, self.kind = name, fn, kind
        self.us, self.vs = np.asarray(us, np.float64), np.asarray(vs, np.float64)
        self.inside = inside           # fn(U, V) -> punto interior (orientación)
        self.weights = weights
        self.group = group
        self.wrap_u = wrap_u
        self.tex = tex or {}
        self.occl = occl
        self.sign = 1.0
        self.rect = None

    def frame(self, U, V, e=2e-4):
        P = self.fn(U, V)
        if self.wrap_u:
            Ua, Ub = U - e, U + e
        else:
            Ua, Ub = np.clip(U - e, 0, 1), np.clip(U + e, 0, 1)
        Va, Vb = np.clip(V - e, 0, 1), np.clip(V + e, 0, 1)
        Pu = (self.fn(Ub, V) - self.fn(Ua, V)) / np.maximum(Ub - Ua, 1e-9)[..., None]
        Pv = (self.fn(U, Vb) - self.fn(U, Va)) / np.maximum(Vb - Va, 1e-9)[..., None]
        N = nrm(np.cross(Pu, Pv)) * self.sign
        return P, N, Pu, Pv

    def orient(self):
        U, V = np.meshgrid(np.linspace(0.05, 0.95, 9), np.linspace(0.1, 0.9, 9))
        P, N, _, _ = self.frame(U, V)
        d = np.sum(N * (P - self.inside(U, V)), axis=-1)
        self.sign = 1.0 if np.mean(d) >= 0 else -1.0

    def size(self):
        """tamaño físico aproximado (m) a lo largo de U y de V."""
        U, V = np.meshgrid(np.linspace(0, 1, 33), np.linspace(0, 1, 33))
        P = self.fn(U, V)
        su = np.linalg.norm(np.diff(P, axis=1), axis=-1).sum(1).mean()
        sv = np.linalg.norm(np.diff(P, axis=0), axis=-1).sum(0).mean()
        return max(su, 0.004), max(sv, 0.004)

    def mesh(self):
        U, V = np.meshgrid(self.us, self.vs)
        P, N, _, _ = self.frame(U, V)
        nv, nu = U.shape
        idx = np.arange(nv * nu).reshape(nv, nu)
        a, b = idx[:-1, :-1], idx[:-1, 1:]
        c, d = idx[1:, 1:], idx[1:, :-1]
        if self.sign > 0:
            tri = np.concatenate([np.stack([a, b, c], -1).reshape(-1, 3),
                                  np.stack([a, c, d], -1).reshape(-1, 3)])
        else:
            tri = np.concatenate([np.stack([a, c, b], -1).reshape(-1, 3),
                                  np.stack([a, d, c], -1).reshape(-1, 3)])
        P = P.reshape(-1, 3); N = N.reshape(-1, 3)
        # triángulos degenerados (polos) fuera
        pa, pb, pc = P[tri[:, 0]], P[tri[:, 1]], P[tri[:, 2]]
        area = np.linalg.norm(np.cross(pb - pa, pc - pa), axis=1)
        tri = tri[area > 1e-10]
        return P, N, U.reshape(-1), V.reshape(-1), tri


def _samples(n):
    return np.linspace(0.0, 1.0, max(2, int(n)) + 1)


# ---- barrido de superelipse a lo largo de un eje (spline Catmull-Rom)
def _catmull(pts, m=240, closed=False):
    P = np.asarray(pts, np.float64)
    if len(P) == 2 and not closed:
        t = np.linspace(0, 1, m)[:, None]
        return P[0] * (1 - t) + P[1] * t
    if closed:
        Q = np.concatenate([P[-1:], P, P[:2]])
        segs = len(P)
    else:
        Q = np.concatenate([2 * P[:1] - P[1:2], P, 2 * P[-1:] - P[-2:-1]])
        segs = len(P) - 1
    out = []
    per = max(8, m // segs)
    for i in range(segs):
        p0, p1, p2, p3 = Q[i], Q[i + 1], Q[i + 2], Q[i + 3]
        t = np.linspace(0, 1, per, endpoint=False)[:, None]
        t2, t3 = t * t, t * t * t
        out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2
                          + (-p0 + 3 * p1 - 3 * p2 + p3) * t3))
    out.append(Q[segs + 1][None] if not closed else Q[1][None])
    return np.concatenate(out)


def sweep(name, pts, secs, kind, weights, nu=16, nv=24, ref=(0, 0, -1),
          cap0=None, cap1=None, closed=False, post=None, rmod=None, group="body",
          tex=None, occl=True, theta0=0.0, capr=3):
    """secs: [(t, a, b, n, dx, dy)] — semiejes a (lado) y b (ref) en t∈[0,1]
    de la longitud, exponente de superelipse n y desplazamiento del centro."""
    C = _catmull(pts, 320, closed)
    seg = np.linalg.norm(np.diff(C, axis=0), axis=1)
    s = np.concatenate([[0], np.cumsum(seg)])
    L = s[-1]
    T = np.gradient(C, axis=0)
    T = nrm(T)
    r = np.asarray(ref, np.float64)
    up = r - (T @ r)[:, None] * T
    up = nrm(up)
    side = np.cross(T, up)
    S = np.array(secs, np.float64)
    if S.shape[1] < 6:
        S = np.concatenate([S, np.zeros((len(S), 6 - S.shape[1]))], 1)
    if len(S) == 1:
        S = np.concatenate([S, S]); S[1, 0] = 1.0
    ip = [PchipInterpolator(S[:, 0], S[:, k], extrapolate=True) for k in range(1, 6)]
    if closed:
        c0 = c1 = 0.0
    else:
        c0 = cap0 if cap0 is not None else 0.85 * min(S[0, 1], S[0, 2])
        c1 = cap1 if cap1 is not None else 0.85 * min(S[-1, 1], S[-1, 2])
    tot = c0 + L + c1

    def fn(U, Vv):
        sh = U.shape
        U = U.reshape(-1); Vv = Vv.reshape(-1)
        sp = Vv * tot - c0
        sc = np.clip(sp, 0, L)
        if closed:
            sc = np.mod(Vv, 1.0) * L
        cx = np.stack([np.interp(sc, s, C[:, k]) for k in range(3)], -1)
        ux = nrm(np.stack([np.interp(sc, s, up[:, k]) for k in range(3)], -1))
        tx = nrm(np.stack([np.interp(sc, s, T[:, k]) for k in range(3)], -1))
        sx = np.cross(tx, ux)
        if not closed:
            cx = cx + tx * (np.minimum(sp, 0) + np.maximum(sp - L, 0))[:, None]
        t = np.clip(sc / L, 0, 1)
        a, b, ne, dx, dy = [f(t) for f in ip]
        m = np.ones_like(sp)
        if c0 > 0:
            q = np.clip(-sp / c0, 0, 1)
            m = m * np.sqrt(np.maximum(1 - q * q, 0.0004))
        if c1 > 0:
            q = np.clip((sp - L) / c1, 0, 1)
            m = m * np.sqrt(np.maximum(1 - q * q, 0.0004))
        th = 2 * np.pi * U + theta0
        co, si = np.cos(th), np.sin(th)
        ex = 2.0 / np.maximum(ne, 0.5)
        cs = np.sign(co) * np.abs(co) ** ex
        sn = np.sign(si) * np.abs(si) ** ex
        k = m if rmod is None else m * rmod(U, t, th)
        P = cx + sx * (a * cs * k + dx)[:, None] + ux * (b * sn * k + dy)[:, None]
        if post is not None:
            P = post(P)
        return P.reshape(sh + (3,))

    def inside(U, Vv):
        sh = U.shape
        Vv = Vv.reshape(-1)
        sp = Vv * tot - c0
        sc = np.clip(sp, 0, L) if not closed else np.mod(Vv, 1.0) * L
        t = np.clip(sc / L, 0, 1)
        cx = np.stack([np.interp(sc, s, C[:, k]) for k in range(3)], -1)
        ux = nrm(np.stack([np.interp(sc, s, up[:, k]) for k in range(3)], -1))
        tx = nrm(np.stack([np.interp(sc, s, T[:, k]) for k in range(3)], -1))
        sx = np.cross(tx, ux)
        cx = cx + sx * ip[3](t)[:, None] + ux * ip[4](t)[:, None]
        if post is not None:
            cx = post(cx)
        return cx.reshape(sh + (3,))

    vs = np.linspace(0, 1, nv + 1)
    if not closed:
        # filas extra en las tapas: el redondeo necesita resolución
        def capv(c, lo):
            if c <= 0:
                return []
            q = np.linspace(0, 1, capr + 2)[1:-1]
            return list((c * (1 - np.cos(q * np.pi / 2))) / tot) if lo else \
                list(1 - (c * (1 - np.cos(q * np.pi / 2))) / tot)
        vs = np.unique(np.clip(np.concatenate([vs, capv(c0, True), capv(c1, False), [0.002, 0.998]]), 0.002, 0.998))
    p = Patch(name, fn, np.linspace(0, 1, nu + 1), vs, kind, inside, weights,
              group=group, wrap_u=True, tex=tex, occl=occl)
    p.tex.setdefault("axis", "v")
    return p


# ---- caja redondeada: 6 parches (uno por cara)
_FACES = {  # cara: (eje normal, signo, eje U, eje V)
    "+x": (0, 1, 2, 1), "-x": (0, -1, 2, 1),
    "+y": (1, 1, 0, 2), "-y": (1, -1, 0, 2),
    "+z": (2, 1, 0, 1), "-z": (2, -1, 0, 1),
}


def _axis_s(h, r, nflat, nr):
    if h <= r * 1.01:
        return np.linspace(0, 1, 2 * nr + 1)
    xs = [-h]
    for k in range(1, nr + 1):
        xs.append(-h + r * (1 - math.cos(k / nr * math.pi / 2)))
    for k in range(1, nflat):
        xs.append(-h + r + (2 * h - 2 * r) * k / nflat)
    for k in range(nr, 0, -1):
        xs.append(h - r * (1 - math.cos(k / nr * math.pi / 2)))
    xs.append(h)
    xs = np.unique(np.array(xs))
    return (xs + h) / (2 * h)


def rbox(name, center, half, r, kind, weights, R=None, post=None, seg=(1, 1, 1),
         nr=None, bulge=None, deform=None, group="body", tex=None, occl=True, faces=None, hide=()):
    """bulge: {cara: amplitud} abomba esa cara (bolsas llenas); deform(P)
    deforma en espacio local (curvar placas, estrechar culatas)."""
    h = np.asarray(half, np.float64)
    r = min(r, float(h.min()) * 0.98)
    if nr is None:
        nr = 1 if (r < 0.0075 or h.max() < 0.03) else 2
    R = np.eye(3) if R is None else np.asarray(R)
    c = np.asarray(center, np.float64)
    out = []
    for fname, (na, sg, ua, va) in _FACES.items():
        if (faces is not None and fname not in faces) or fname in hide:
            continue

        def fn(U, Vv, na=na, sg=sg, ua=ua, va=va, fname=fname):
            q = np.zeros(U.shape + (3,))
            q[..., na] = sg * h[na]
            q[..., ua] = (U * 2 - 1) * h[ua]
            q[..., va] = (Vv * 2 - 1) * h[va]
            inner = np.clip(q, -(h - r), h - r)
            d = q - inner
            p = inner + r * nrm(d)
            if bulge and fname in bulge:
                e = np.clip(1 - (2 * U - 1) ** 2, 0, 1) * np.clip(1 - (2 * Vv - 1) ** 2, 0, 1)
                n = np.zeros(3); n[na] = sg
                p = p + n * (bulge[fname] * e)[..., None]
            if deform is not None:
                p = deform(p)
            p = p @ R.T + c
            if post is not None:
                p = post(p)
            return p

        def inside(U, Vv):
            p = np.zeros(U.shape + (3,))
            if deform is not None:
                p = deform(p)
            p = p @ R.T + c
            if post is not None:
                p = post(p)
            return p

        us = _axis_s(h[ua], r, seg[ua], nr)
        vs = _axis_s(h[va], r, seg[va], nr)
        t = dict(tex or {})
        t["face"] = fname
        t["dims"] = (2 * h[ua], 2 * h[va])
        p = Patch("%s%s" % (name, fname), fn, us, vs, kind, inside, weights,
                  group=group, tex=t, occl=occl)
        out.append(p)
    return out


# ---- elipsoide (con modulación radial opcional)
def ellip(name, center, radii, kind, weights, R=None, post=None, nu=24, nv=16,
          vr=(0.0, 1.0), rmod=None, group="body", tex=None, occl=True):
    R = np.eye(3) if R is None else np.asarray(R)
    c = np.asarray(center, np.float64)
    rr = np.asarray(radii, np.float64)

    def fn(U, Vv):
        ph = 2 * np.pi * U
        th = np.pi * np.clip(vr[0] + (vr[1] - vr[0]) * Vv, 0.004, 0.996)
        d = np.stack([np.sin(th) * np.cos(ph), np.cos(th), np.sin(th) * np.sin(ph)], -1)
        k = 1.0 if rmod is None else rmod(d)[..., None]
        p = (d * rr * k) @ R.T + c
        if post is not None:
            p = post(p)
        return p

    def inside(U, Vv):
        p = np.broadcast_to(c, U.shape + (3,)).copy()
        if post is not None:
            p = post(p)
        return p

    return Patch(name, fn, _samples(nu), _samples(nv), kind, inside, weights,
                 group=group, wrap_u=True, tex=tex, occl=occl)


# ---- torno: perfil [(r, y)] girado alrededor del eje local +Y
def lathe(name, base, R, prof, kind, weights, post=None, nu=20, group="body",
          tex=None, occl=True, nv=None):
    pr = np.asarray(prof, np.float64)
    seg = np.linalg.norm(np.diff(pr, axis=0), axis=1)
    s = np.concatenate([[0], np.cumsum(seg)]); s /= s[-1]
    R = np.asarray(R)
    b = np.asarray(base, np.float64)

    def fn(U, Vv):
        rr = np.interp(Vv, s, pr[:, 0])
        yy = np.interp(Vv, s, pr[:, 1])
        ph = 2 * np.pi * U
        p = np.stack([rr * np.cos(ph), yy, rr * np.sin(ph)], -1) @ R.T + b
        if post is not None:
            p = post(p)
        return p

    def inside(U, Vv):
        yy = np.interp(Vv, s, pr[:, 1])
        p = np.stack([0 * yy, yy, 0 * yy], -1) @ R.T + b
        if post is not None:
            p = post(p)
        return p

    vs = s if nv is None else np.unique(np.concatenate([s, np.linspace(0, 1, nv + 1)]))
    vs = np.clip(vs, 0.0, 1.0)
    p = Patch(name, fn, _samples(nu), vs, kind, inside, weights, group=group,
              wrap_u=True, tex=tex, occl=occl)
    p.tex.setdefault("axis", "v")
    return p


def cyl_prof(r, y0, y1, bevel=0.0015, cap=True):
    """perfil de cilindro con cantos achaflanados (para lathe)."""
    b = min(bevel, r * 0.4, abs(y1 - y0) * 0.3)
    return [(0.0001, y0), (r - b, y0), (r, y0 + b), (r, y1 - b), (r - b, y1), (0.0001, y1)]


# ================================================================== SOLDADO
UP = pose_upper
HD = pose_head


def helmet_shell(name, center, ro, thick, kind, weights, post, nu=40, nv=26, tex=None):
    """casco de corte alto: casquete elipsoidal con el borde recortado más
    alto sobre las orejas, canto redondeado y cara interior."""
    c = np.asarray(center, np.float64)
    ro = np.asarray(ro, np.float64)
    ri = ro - thick

    def tcut(ps):
        return 1.56 - 0.15 * np.cos(ps) + 0.14 * np.cos(2 * ps)

    def pt(ps, th, rr):
        return np.stack([rr[0] * np.sin(th) * np.sin(ps), rr[1] * np.cos(th),
                         -rr[2] * np.sin(th) * np.cos(ps)], -1) + c

    def fn(U, Vv):
        ps = 2 * np.pi * U
        tc = tcut(ps)
        Vv = np.clip(Vv, 0.003, 0.997)
        a = 0.45; b = 0.55
        out = np.empty(U.shape + (3,))
        m1 = Vv <= a
        m3 = Vv >= b
        m2 = ~(m1 | m3)
        th1 = tc * (Vv / a)
        out[m1] = pt(ps, th1, ro)[m1]
        w = np.clip((Vv - a) / (b - a), 0, 1)
        rr = ro * (1 - w[..., None]) + ri * w[..., None]
        th2 = tc + 0.035 * np.sin(np.pi * w)
        p2 = np.stack([rr[..., 0] * np.sin(th2) * np.sin(ps), rr[..., 1] * np.cos(th2),
                       -rr[..., 2] * np.sin(th2) * np.cos(ps)], -1) + c
        out[m2] = p2[m2]
        th3 = tc * (1 - (Vv - b) / (1 - b))
        out[m3] = pt(ps, th3, ri)[m3]
        return post(out) if post else out

    def inside(U, Vv):
        ps = 2 * np.pi * U
        tc = tcut(ps)
        th = np.where(Vv <= 0.5, tc * np.clip(Vv / 0.45, 0, 1), tc * np.clip(1 - (Vv - 0.55) / 0.45, 0, 1))
        p = pt(ps, th, (ro + ri) / 2)
        return post(p) if post else p

    def point(ps, th, off=0.0):
        """punto (y normal) del exterior del casco, para colocar accesorios."""
        p = pt(np.array(ps), np.array(th), ro + off)
        return p

    vs = np.unique(np.concatenate([np.linspace(0, 0.45, nv // 2 + 1), np.linspace(0.45, 0.55, 5),
                                   np.linspace(0.55, 1, 6)]))
    vs = np.clip(vs, 0.003, 0.997)
    p = Patch(name, fn, np.linspace(0, 1, nu + 1), vs, kind, inside, weights,
              wrap_u=True, tex=tex)
    return p, point


def gun_parts(variant, G):
    """arma en coordenadas locales (origen: parte alta del pistolete, cañón
    hacia -Z); G = posición del hueso. Devuelve parches y la boca local."""
    grp = "gun_" + variant
    W = w_rigid("gun")
    P = []
    post = lambda p: p + G
    gtex = {"variant": variant}

    def box(n, c, h, r, kind, R=None, tex=None, **kw):
        t = dict(gtex); t.update(tex or {})
        P.extend(rbox(n, c, h, r, kind, W, R=R, post=post, group=grp, tex=t, **kw))

    def lat(n, base, d, prof, kind, nu=18, tex=None):
        t = dict(gtex); t.update(tex or {})
        P.append(lathe(n, base, look_rot(d), prof, kind, W, post=post, nu=nu, group=grp, tex=t))

    def swp(n, pts, secs, kind, ref=(1, 0, 0), nu=12, nv=10, tex=None, **kw):
        t = dict(gtex); t.update(tex or {})
        P.append(sweep(n, pts, secs, kind, W, nu=nu, nv=nv, ref=ref, post=post, group=grp, tex=t, **kw))

    FWD = (0, 0, -1)
    bore = 0.058
    # pistolete inclinado hacia atrás y guardamonte
    box("grip", (0, -0.042, 0.017), (0.0135, 0.046, 0.0175), 0.008, "poly", R=rx(-0.36),
        tex={"stipple": 1})
    swp("tguard", [(0, 0.004, 0.008), (0, -0.016, -0.004), (0, -0.016, -0.045), (0, 0.004, -0.058)],
        [(0, 0.004, 0.0065, 2.5)], "poly", cap0=0.003, cap1=0.003)
    if variant in ("carbine", "dmr"):
        L = 0.135 if variant == "carbine" else 0.215   # guardamanos
        box("lower", (0, 0.018, -0.035), (0.0128, 0.022, 0.084), 0.004, "poly", seg=(1, 1, 2))
        box("upper", (0, bore, -0.04), (0.0135, 0.019, 0.096), 0.004, "metal", seg=(1, 1, 2))
        box("rail", (0, bore + 0.024, -0.04 - L / 2 + 0.01), (0.0105, 0.005, 0.096 + L / 2), 0.0015, "metal",
            tex={"rail": 1}, seg=(1, 1, 4))
        box("hguard", (0, bore, -0.136 - L), (0.0205, 0.0235, L), 0.009, "poly", tex={"mlok": 1}, seg=(1, 1, 4))
        bl = 0.10 if variant == "carbine" else 0.25
        z0 = -0.136 - 2 * L
        lat("barrel", (0, bore, z0 + 0.01), FWD, cyl_prof(0.0085, 0, bl), "metal", nu=12)
        lat("brake", (0, bore, z0 - bl + 0.004), FWD, cyl_prof(0.0118, 0, 0.055, 0.003), "metal", nu=14,
            tex={"brake": 1})
        muzzle = (0, bore, z0 - bl - 0.05)
        optic = (0, bore + 0.064, -0.094) if variant == "carbine" else (0, bore + 0.07, -0.216)
        # tubo del retén y culata
        lat("buffer", (0, bore - 0.004, 0.05), (0, 0, 1), cyl_prof(0.0145, 0, 0.16), "metal", nu=14)
        if variant == "carbine":
            box("stock", (0, bore - 0.026, 0.178), (0.0175, 0.042, 0.062), 0.009, "poly",
                deform=lambda p: p + np.stack([0 * p[..., 0], 0.25 * np.minimum(p[..., 2], 0) * (p[..., 1] < 0),
                                               0 * p[..., 0]], -1))
        else:
            box("stock", (0, bore - 0.03, 0.17), (0.018, 0.048, 0.075), 0.01, "poly")
            box("cheek", (0, bore + 0.024, 0.165), (0.016, 0.012, 0.05), 0.008, "poly")
        box("pad", (0, bore - 0.03, 0.247), (0.0185, 0.056, 0.008), 0.006, "rubber")
        # cargador curvo (5.56) o recto de 20 (DMR)
        if variant == "carbine":
            swp("mag", [(0, 0.012, -0.072), (0, -0.06, -0.082), (0, -0.135, -0.108)],
                [(0, 0.0115, 0.032, 4.0), (1, 0.0115, 0.031, 4.0)], "poly", ref=(0, 0, -1), cap0=0.004, cap1=0.006,
                tex={"mag": 1})
        else:
            swp("mag", [(0, 0.012, -0.075), (0, -0.07, -0.082)],
                [(0, 0.012, 0.034, 4.0), (1, 0.012, 0.034, 4.0)], "poly", ref=(0, 0, -1), cap0=0.004, cap1=0.006,
                tex={"mag": 1})
        if variant == "carbine":
            # punto rojo con montura y linterna en el guardamanos
            box("odmount", (0, bore + 0.036, -0.055), (0.009, 0.009, 0.022), 0.003, "metal")
            lat("optic", (0, bore + 0.064, -0.025), FWD, cyl_prof(0.0175, 0, 0.068, 0.003), "poly", nu=16)
            lat("olens", (0, bore + 0.064, -0.0935), FWD, cyl_prof(0.014, 0, 0.0025, 0.0005), "glass", nu=14)
            lat("light", (0.027, bore - 0.004, -0.31), FWD, cyl_prof(0.0105, 0, 0.085, 0.002), "poly", nu=12)
            lat("lhead", (0.027, bore - 0.004, -0.392), FWD, cyl_prof(0.0135, 0, 0.022, 0.003), "metal", nu=14)
        else:
            # visor de tirador: campanas, tubo y anillas
            for zz in (-0.035, -0.135):
                box("ring", (0, bore + 0.045, zz), (0.0125, 0.02, 0.009), 0.004, "metal")
            lat("scope", (0, bore + 0.07, 0.03), FWD,
                [(0.0001, 0), (0.019, 0), (0.0205, 0.006), (0.0205, 0.035), (0.0128, 0.06), (0.0128, 0.17),
                 (0.0245, 0.215), (0.0245, 0.245), (0.0001, 0.245)], "poly", nu=18)
            lat("slens", (0, bore + 0.07, -0.2152), FWD, cyl_prof(0.021, 0, 0.002, 0.0004), "glass", nu=14)
            for s in (-1, 1):   # bípode plegado
                swp("bipod", [(s * 0.012, bore - 0.03, -0.34), (s * 0.012, bore - 0.03, -0.53)],
                    [(0, 0.0045, 0.0045, 2)], "metal", nu=8, nv=4)
    elif variant == "smg":
        box("recv", (0, 0.045, -0.03), (0.017, 0.042, 0.10), 0.006, "poly", seg=(1, 2, 2))
        box("rail", (0, 0.092, -0.03), (0.0095, 0.005, 0.085), 0.0015, "metal", tex={"rail": 1})
        lat("supp", (0, 0.055, -0.125), FWD, [(0.0001, 0), (0.019, 0), (0.0205, 0.004), (0.0205, 0.29),
                                              (0.018, 0.296), (0.0001, 0.296)], "metal", nu=18, tex={"supp": 1})
        muzzle = (0, 0.055, -0.43)
        optic = (0, 0.118, -0.061)
        swp("mag", [(0, 0.0, -0.075), (0, -0.14, -0.085)],
            [(0, 0.011, 0.020, 4.0), (1, 0.011, 0.020, 4.0)], "poly", ref=(0, 0, -1), cap0=0.004, cap1=0.005,
            tex={"mag": 1})
        lat("optic", (0, 0.118, -0.0), FWD, cyl_prof(0.016, 0, 0.06, 0.003), "poly", nu=16)
        lat("olens", (0, 0.118, -0.0605), FWD, cyl_prof(0.013, 0, 0.0025, 0.0005), "glass", nu=14)
        for s in (-1, 1):   # culata de alambre
            swp("wstock", [(s * 0.012, 0.06, 0.06), (s * 0.012, 0.055, 0.20), (s * 0.012, -0.005, 0.21)],
                [(0, 0.0045, 0.0045, 2)], "metal", nu=8, nv=10)
        box("pad", (0, 0.03, 0.212), (0.016, 0.042, 0.007), 0.005, "rubber")
    else:  # escopeta de corredera
        box("recv", (0, 0.045, -0.04), (0.0155, 0.036, 0.105), 0.006, "metal", seg=(1, 2, 2))
        lat("barrel", (0, 0.068, -0.14), FWD, cyl_prof(0.0108, 0, 0.42, 0.002), "metal", nu=14)
        lat("tube", (0, 0.033, -0.14), FWD, cyl_prof(0.012, 0, 0.33, 0.002), "metal", nu=14)
        muzzle = (0, 0.068, -0.56)
        optic = (0, 0.075, -0.1)
        box("pump", (0, 0.035, -0.255), (0.021, 0.022, 0.07), 0.009, "poly", tex={"ribs": 1}, seg=(1, 1, 3))
        box("stock", (0, 0.03, 0.15), (0.018, 0.045, 0.09), 0.01, "poly")
        box("pad", (0, 0.025, 0.245), (0.019, 0.052, 0.008), 0.006, "rubber")
        for i in range(5):   # cartuchos en la carrillera
            lat("shell%d" % i, (-0.017, 0.035 + (i % 2) * 0.001, -0.005 - i * 0.021), (-1, 0, 0),
                cyl_prof(0.0095, 0, 0.012, 0.0015), "shell", nu=10)
    return P, np.asarray(muzzle, np.float64) + G, np.asarray(optic, np.float64) + G


def hand_parts(side, G):
    """guante: palma, bloque de dedos curvado alrededor del arma y pulgar."""
    W = w_rigid("elbow" + side)
    post = lambda p: p + G
    P = []
    tex = {"glove": 1}

    def box(n, c, h, r, R=None, **kw):
        P.extend(rbox("glove" + side + n, c, h, r, "glove", W, R=R, post=post, tex=dict(tex), **kw))

    def swp(n, pts, secs, ref, nu=12, nv=10, **kw):
        P.append(sweep("glove" + side + n, pts, secs, "glove", W, nu=nu, nv=nv, ref=ref, post=post,
                       tex=dict(tex), **kw))

    wr = WRIST[side] - G
    if side == "R":
        # mano derecha en el pistolete (inclinado 0.36 rad hacia atrás)
        Rg = rx(-0.36)
        gc = np.array([0.0, -0.042, 0.017])
        ax = Rg @ np.array([0, 1.0, 0])               # eje del pistolete (arriba)
        box("palm", gc + Rg @ np.array([0.021, 0.004, 0.016]), (0.013, 0.042, 0.036), 0.012, R=Rg @ ry(0.35))
        # dedos: arco alrededor del pistolete (de la derecha, por delante, a la izquierda)
        arc = []
        for a in np.linspace(-0.35, 3.35, 9):
            d = np.array([math.cos(a), 0.0, -math.sin(a)])
            arc.append(gc + Rg @ (d * np.array([0.0255, 0, 0.0300]) + np.array([0, -0.008, 0.0])))
        swp("fing", arc, [(0, 0.0098, 0.032, 3.2), (0.5, 0.0105, 0.033, 3.2), (1, 0.0095, 0.030, 3.0)], ref=ax,
            nu=12, nv=12, cap0=0.008, cap1=0.009, capr=2)
        # índice estirado por encima del guardamonte (disciplina de gatillo)
        swp("index", [gc + Rg @ np.array([0.02, 0.046, -0.01]), np.array([0.017, 0.01, -0.05]),
                      np.array([0.0155, 0.012, -0.075])],
            [(0, 0.0095, 0.009, 2.2), (1, 0.0082, 0.0078, 2.2)], ref=(0, 1, 0), nu=8, nv=5, cap1=0.008, capr=2)
        # pulgar por el lado izquierdo, sobre los dedos
        swp("thumb", [gc + Rg @ np.array([0.016, 0.05, 0.03]), gc + Rg @ np.array([-0.006, 0.058, 0.004]),
                      gc + Rg @ np.array([-0.019, 0.05, -0.022])],
            [(0, 0.0115, 0.011, 2.2), (1, 0.0092, 0.0088, 2.2)], ref=ax, nu=8, nv=6, cap1=0.009, capr=2)
        cuff_to = gc + Rg @ np.array([0.022, 0.006, 0.048])
    else:
        # mano izquierda bajo el guardamanos, dedos subiendo por la izquierda
        hz = -0.236
        hc = np.array([0.0, 0.058, hz])
        box("palm", hc + np.array([-0.016, -0.03, 0.006]), (0.035, 0.0125, 0.040), 0.012, R=rz(0.42))
        arc = []
        for a in np.linspace(-2.05, 0.15, 8):
            d = np.array([-math.cos(a), math.sin(a), 0.0])
            arc.append(hc + d * np.array([0.0335, 0.036, 0]) + np.array([0, 0, -0.004]))
        swp("fing", arc[::-1], [(0, 0.0095, 0.033, 3.2), (0.5, 0.0105, 0.034, 3.2), (1, 0.0092, 0.030, 3.0)],
            ref=(0, 0, -1), nu=12, nv=11, cap0=0.008, cap1=0.009, capr=2)
        swp("thumb", [hc + np.array([0.004, -0.032, 0.03]), hc + np.array([0.024, -0.016, 0.0]),
                      hc + np.array([0.03, 0.002, -0.03])],
            [(0, 0.0115, 0.011, 2.2), (1, 0.009, 0.0088, 2.2)], ref=(1, 0, 0), nu=8, nv=6, cap1=0.009, capr=2)
        cuff_to = hc + np.array([-0.03, -0.034, 0.05])
    # puño del guante uniendo la manga con la mano
    swp("cuff", [wr + (wr - cuff_to) * 0.25, wr, cuff_to],
        [(0, 0.036, 0.033, 2.4), (0.5, 0.034, 0.030, 2.6), (1, 0.030, 0.022, 3.0)],
        ref=(0, 1, 0) if side == "R" else (1, 0, 0), nu=12, nv=5, cap0=0.004, cap1=0.012, capr=2)
    return P


def build():
    P = []
    add = P.append
    ext = P.extend
    WT = w_rigid("torso")
    WH = w_rigid("head")
    WHIP = w_rigid("hips")

    # ---------------- tronco (camisa de combate) ----------------
    ys = [0.86, 0.95, 1.02, 1.10, 1.20, 1.30, 1.38, 1.43, 1.47, 1.50, 1.56]
    ab = [(0.13, 0.10, 2.3), (0.18, 0.118, 2.6), (0.175, 0.113, 2.6), (0.162, 0.108, 2.5),
          (0.172, 0.116, 2.6), (0.188, 0.124, 2.8), (0.200, 0.118, 3.0), (0.200, 0.104, 3.0),
          (0.150, 0.088, 2.6), (0.078, 0.070, 2.2), (0.062, 0.062, 2.0)]
    dys = [0, 0, -0.004, 0, 0.004, 0.012, 0.010, 0.004, 0, 0, 0]
    L = ys[-1] - ys[0]
    secs = [((y - ys[0]) / L, a, b, n, 0, dy) for y, (a, b, n), dy in zip(ys, ab, dys)]
    add(sweep("torso", [(0, y, 0.004) for y in ys], secs, "cloth", w_spine, nu=28, nv=28,
              cap0=0.07, cap1=0.02, post=UP,
              tex={"seams": [0.0, 0.5], "folds": 1.0, "joints": []}))

    # ---------------- brazos (mangas) ----------------
    for side in ("L", "R"):
        S, E, Wr = J["arm" + side], J["elbow" + side], WRIST[side]
        du = nrm(E - S)
        pts = [S - du * 0.055 + V3(0, 0.012, 0), S, (S + E) / 2, E, (E + Wr) / 2, Wr]
        tl = [0, 0.09, 0.30, 0.52, 0.74, 1.0]
        secs = [(0, 0.060, 0.062, 2.2), (0.09, 0.068, 0.066, 2.2), (0.20, 0.064, 0.060, 2.2),
                (0.34, 0.058, 0.057, 2.2), (0.52, 0.050, 0.052, 2.2), (0.60, 0.050, 0.051, 2.2),
                (0.70, 0.051, 0.049, 2.2), (0.88, 0.043, 0.041, 2.2), (0.96, 0.044, 0.042, 2.2),
                (1.0, 0.040, 0.038, 2.2)]
        add(sweep("arm" + side, pts, secs, "cloth", w_arm(side), nu=16, nv=26, ref=(1 if side == "R" else -1, 0, 0),
                  cap0=0.05, cap1=0.015, tex={"seams": [0.25], "folds": 1.3, "joints": [E]}))
        # bolsillo de manga con velcro en la parte alta del brazo
        sdir = nrm(E - S)
        outw = nrm(np.cross(sdir, np.array([0, 0, -1.0])) * (1 if side == "R" else -1))
        pc = S + sdir * 0.09 + outw * 0.062
        ext(rbox("slpocket" + side, pc, (0.034, 0.042, 0.007), 0.006, "cloth", w_rigid("arm" + side),
                 R=tangent_rot(outw, -sdir), bulge={"+z": 0.004}, tex={"velcro": 1}, hide=("-z",)))
        # coderas
        dirm = nrm(nrm(E - S) - nrm(Wr - E))
        R = look_rot(nrm(Wr - E), up=dirm)
        ext(rbox("elbowpad" + side, E + dirm * 0.042, (0.034, 0.045, 0.014), 0.012, "hard", w_rigid("elbow" + side),
                 R=R, deform=lambda p: p + np.stack([0 * p[..., 0], 0 * p[..., 0], -9.0 * p[..., 0] ** 2], -1),
                 seg=(1, 1, 1), hide=("-z",)))

    # ---------------- piernas ----------------
    for side, sx in (("L", -1), ("R", 1)):
        H, K, A = J["leg" + side], J["knee" + side], ANKLE[side]
        pts = [H + V3(0, 0.075, 0.005), H, (H + K) / 2 + V3(sx * 0.004, 0, -0.008), K,
               (K + A) / 2 + V3(sx * 0.002, 0, 0.006), A]
        secs = [(0, 0.088, 0.094, 2.3, 0, 0), (0.08, 0.099, 0.103, 2.3, 0, 0), (0.25, 0.096, 0.100, 2.3, 0, 0),
                (0.45, 0.080, 0.084, 2.3, 0, 0.002), (0.54, 0.073, 0.079, 2.3, 0, 0.004),
                (0.63, 0.071, 0.077, 2.3, 0, -0.002), (0.73, 0.070, 0.078, 2.3, 0, -0.008),
                (0.90, 0.058, 0.062, 2.3, 0, -0.002), (1.0, 0.055, 0.059, 2.3, 0, 0)]
        add(sweep("leg" + side, pts, secs, "cloth", w_leg(side), nu=18, nv=28, ref=(0, 0, -1),
                  cap0=0.06, cap1=0.03, tex={"seams": [0.0, 0.5], "folds": 1.2, "joints": [K]}))
        # bolsillo de carga en el muslo (el derecho, bajo la pistolera, más
        # abajo y adelantado); sobresale del pantalón para leerse a distancia
        cy, cz = (0.715, 0.0) if sx < 0 else (0.655, -0.022)
        ext(rbox("cargo" + side, (sx * 0.206, cy, cz), (0.017, 0.07, 0.06), 0.012, "cloth",
                 w_rigid("leg" + side), R=rz(sx * -0.05), bulge={("+x" if sx > 0 else "-x"): 0.012},
                 tex={"pocket": 1}, seg=(1, 1, 1), hide=("-x" if sx > 0 else "+x",)))
        # rodilleras rígidas
        ext(rbox("knee" + side, K + V3(sx * 0.002, 0.005, -0.083), (0.058, 0.072, 0.022), 0.018, "hard",
                 w_rigid("knee" + side),
                 deform=lambda p: p + np.stack([0 * p[..., 0], 0 * p[..., 0], 7.0 * p[..., 0] ** 2], -1),
                 seg=(1, 2, 1), hide=("+z",)))
        # botas: caña, pie y suela (pie algo abierto hacia fuera)
        Rf = ry(0.10 if sx < 0 else -0.10)
        fpost = lambda p, A=A, Rf=Rf: (p - A) @ Rf.T + A
        x = A[0]
        add(sweep("shaft" + side, [(x, 0.235, 0.012), (x, 0.06, 0.018)],
                  [(0, 0.060, 0.064, 2.3), (0.5, 0.060, 0.066, 2.3), (1, 0.060, 0.068, 2.4)],
                  "boot", w_rigid("knee" + side), nu=14, nv=4, ref=(0, 0, -1), cap0=0.012, cap1=0.03, capr=1,
                  post=fpost, tex={"laces": 1}))
        add(sweep("foot" + side, [(x, 0.078, 0.07), (x, 0.072, 0.0), (x, 0.058, -0.09), (x, 0.048, -0.165)],
                  [(0, 0.046, 0.054, 2.4), (0.35, 0.053, 0.06, 2.6), (0.7, 0.054, 0.043, 2.8), (1, 0.048, 0.03, 2.6)],
                  "boot", w_rigid("knee" + side), nu=14, nv=10, ref=(0, 1, 0), cap0=0.04, cap1=0.045, capr=2,
                  post=fpost, tex={"laces": 1}))
        ext(rbox("sole" + side, (x, 0.017, -0.046), (0.059, 0.017, 0.136), 0.01, "sole", w_rigid("knee" + side),
                 post=fpost, seg=(1, 1, 2), hide=("+y",)))

    # ---------------- cinturón de combate ----------------
    ring = [(0.199 * math.sin(a), 0.985, 0.005 - 0.134 * math.cos(a)) for a in np.linspace(0, 2 * np.pi, 13)[:-1]]
    add(sweep("belt", ring, [(0, 0.012, 0.03, 4.0)], "strap", WHIP, nu=10, nv=26, ref=(0, 1, 0), closed=True))
    ext(rbox("dump", (0.0, 0.955, 0.164), (0.08, 0.052, 0.03), 0.016, "nylon", WHIP, bulge={"+z": 0.014},
             tex={"bind": 1}, hide=("-z",)))
    # botiquín en la cadera trasera derecha: su eje fino (x) sigue la normal
    # del cinturón ahí (0.58, 0, 0.81); la cara oculta (-x) es la que toca el
    # cuerpo y la cruz va en la de fuera
    ext(rbox("ifak", (0.158, 0.962, 0.106), (0.03, 0.054, 0.05), 0.012, "nylon", WHIP, R=ry(-0.95),
             tex={"bind": 1, "cross": 1}, hide=("-x",)))
    ext(rbox("pmag", (-0.18, 0.965, -0.082), (0.022, 0.05, 0.032), 0.01, "nylon", WHIP, R=ry(-0.5),
             tex={"bind": 1}, hide=("+x",)))
    # pistolera de muslo (derecha)
    ext(rbox("holster", (0.205, 0.84, -0.005), (0.018, 0.09, 0.05), 0.012, "nylon", w_rigid("legR"),
             R=rz(-0.06), tex={"bind": 1}, hide=("-x",)))
    ext(rbox("pistol", (0.219, 0.915, 0.012), (0.016, 0.032, 0.02), 0.008, "poly", w_rigid("legR"),
             R=rx(-0.25)))
    # correas de la pistolera: superelipse (n 2.3) como la sección del muslo,
    # con el radio que tiene la pierna a esa altura (se estrecha hacia la rodilla)
    se = lambda c, n=2.3: np.sign(c) * np.abs(c) ** (2 / n)
    for yy, rr in ((0.79, 0.1005), (0.69, 0.0925)):
        add(sweep("legstrap%d" % int(yy * 100),
                  [(0.1 + rr * se(math.sin(a)), yy, -0.004 - (rr + 0.004) * se(math.cos(a))) for a in
                   np.linspace(0, 2 * np.pi, 15)[:-1]],
                  [(0, 0.0035, 0.012, 3.0)], "strap", w_rigid("legR"), nu=6, nv=14, ref=(0, 1, 0), closed=True))

    # ---------------- portaplacas ----------------
    bend = lambda k: (lambda p: p + np.stack([0 * p[..., 0], 0 * p[..., 0], k * p[..., 0] ** 2], -1))
    ext(rbox("plateF", (0, 1.258, -0.150), (0.172, 0.176, 0.024), 0.014, "nylon", WT, post=UP,
             deform=bend(0.9), seg=(3, 3, 1), tex={"molle": "-z", "bind": 1}))
    ext(rbox("plateB", (0, 1.268, 0.142), (0.17, 0.18, 0.022), 0.014, "nylon", WT, post=UP,
             deform=bend(-0.9), seg=(3, 3, 1), tex={"molle": "+z", "bind": 1}))
    ring = [(0.198 * math.sin(a), 1.132, 0.0 - 0.132 * math.cos(a)) for a in np.linspace(0, 2 * np.pi, 13)[:-1]]
    add(sweep("cummer", ring, [(0, 0.0115, 0.062, 4.0)], "nylon", WT, nu=10, nv=26, ref=(0, 1, 0),
              closed=True, post=UP, tex={"molle_sweep": 1}))
    for sx in (-1, 1):
        add(sweep("shstrap%d" % sx, [(sx * 0.118, 1.41, -0.13), (sx * 0.13, 1.468, -0.074), (sx * 0.137, 1.488, 0.0),
                                     (sx * 0.13, 1.468, 0.072), (sx * 0.118, 1.41, 0.126)],
                  [(0, 0.0105, 0.035, 4.0)], "strap", WT, nu=8, nv=14, ref=(sx, 0, 0), cap0=0.006, cap1=0.006,
                  post=UP, tex={"pad": 1}))
    for i, x in enumerate((-0.088, 0.0, 0.088)):
        z = -0.198 + 0.9 * x * x
        ext(rbox("mpouch%d" % i, (x, 1.172, z), (0.04, 0.062, 0.024), 0.01, "nylon", WT,
                 post=UP, bulge={"-z": 0.005}, seg=(1, 1, 1), tex={"bind": 1}, hide=("+z",)))
        ext(rbox("mtop%d" % i, (x, 1.25, z), (0.032, 0.022, 0.0115), 0.004, "poly", WT,
                 post=UP, tex={"mag": 1}, hide=("-y",)))
        ext(rbox("mtab%d" % i, (x, 1.272, z), (0.012, 0.006, 0.013), 0.003, "strap", WT,
                 post=UP, hide=("-y",)))
    ext(rbox("admin", (0, 1.36, -0.187), (0.078, 0.044, 0.015), 0.008, "nylon", WT, post=UP, tex={"bind": 1},
             hide=("+z",)))
    ext(rbox("hydra", (0.03, 1.262, 0.186), (0.108, 0.152, 0.027), 0.022, "nylon", WT, post=UP,
             bulge={"+z": 0.012}, seg=(2, 2, 1), tex={"bind": 1}, hide=("-z",)))
    ext(rbox("radio", (-0.185, 1.24, 0.1), (0.03, 0.062, 0.03), 0.01, "nylon", WT, post=UP, tex={"bind": 1},
             hide=("+x",)))
    ext(rbox("radtop", (-0.185, 1.318, 0.1), (0.024, 0.018, 0.022), 0.006, "poly", WT, post=UP, hide=("-y",)))
    add(sweep("antenna", [(-0.185, 1.33, 0.105), (-0.195, 1.48, 0.125), (-0.205, 1.64, 0.155)],
              [(0, 0.0055, 0.0055, 2), (1, 0.0035, 0.0035, 2)], "rubber", WT, nu=6, nv=10, ref=(1, 0, 0),
              cap1=0.004, post=UP))
    # torniquete en el tirante izquierdo
    ext(rbox("tq", (-0.124, 1.40, -0.15), (0.013, 0.036, 0.012), 0.006, "poly", WT, post=UP))

    # ---------------- cabeza (pasamontañas) y casco ----------------
    def headmod(d):
        jaw = np.clip(-d[..., 2], 0, 1) * np.clip(-d[..., 1], 0, 1)
        back = np.clip(d[..., 2], 0, 1) * np.clip(-d[..., 1] - 0.2, 0, 1)
        nose = np.exp(-((d[..., 0] / 0.16) ** 2 + ((d[..., 1] + 0.12) / 0.2) ** 2)) * np.clip(-d[..., 2], 0, 1) ** 6
        brow = np.exp(-(((d[..., 1] - 0.28) / 0.12) ** 2)) * np.clip(-d[..., 2], 0, 1) ** 3
        return 1 + 0.05 * jaw - 0.18 * back + 0.10 * nose + 0.035 * brow
    add(ellip("headball", (0, 1.655, -0.006), (0.082, 0.112, 0.098), "knit", WH, post=HD, nu=22, nv=16,
              rmod=headmod))
    add(sweep("neck", [(0, 1.45, 0.008), (0, 1.53, 0.01), (0, 1.60, 0.004)],
              [(0, 0.062, 0.064, 2.0), (0.5, 0.058, 0.060, 2.0), (1, 0.06, 0.062, 2.0)], "knit", w_spine,
              nu=14, nv=6, cap0=0.01, cap1=0.01, post=UP, capr=1))
    hel, hpt = helmet_shell("helmet", (0, 1.700, 0.006), (0.120, 0.112, 0.133), 0.008, "hard", WH, HD,
                            tex={"helmet": 1}, nu=32, nv=20)
    add(hel)

    def on_helmet(ps, th, off=0.0):
        p = hpt(ps, th, off)
        pn = hpt(ps, th, off + 0.01)
        n = nrm(pn - p)
        return p, n
    for sx in (-1, 1):   # raíles laterales: finos y curvados con la carcasa
        p, n = on_helmet(sx * np.pi / 2, 1.27, 0.0035)
        Rr = tangent_rot(n, (0, 0, -1))
        ext(rbox("rail%d" % sx, p, (0.0105, 0.058, 0.0038), 0.0025, "poly", WH, R=Rr, post=HD,
                 deform=lambda q: q + np.stack([0 * q[..., 0], 0 * q[..., 0], -4.0 * q[..., 1] ** 2], -1),
                 tex={"slot": 1}))
        for yy in (-0.038, 0.0, 0.038):   # tornillos del raíl
            q = p + Rr @ np.array([0.0, yy, 0.0038 - 4.0 * yy * yy])
            add(lathe("bolt%d%d" % (sx, int(yy * 1000)), q, look_rot(n), cyl_prof(0.0042, -0.001, 0.0022, 0.0012),
                      "metal", WH, post=HD, nu=10))
        # copas del auricular sobre las orejas
        add(lathe("earcup%d" % sx, (sx * 0.083, 1.652, 0.004), look_rot((sx, 0, 0)),
                  [(0.0001, 0.0), (0.036, 0.0), (0.039, 0.008), (0.037, 0.026), (0.026, 0.036), (0.0001, 0.037)],
                  "hard", WH, post=HD, nu=16, tex={"earcup": 1}))
    p, n = on_helmet(0.0, 1.02, 0.002)
    # placa del soporte de visión nocturna: fina, curvada, con tres agujeros
    ext(rbox("shroud", p, (0.027, 0.019, 0.0024), 0.002, "metal", WH, R=tangent_rot(n, (0, 1, 0)), post=HD,
             deform=lambda q: q + np.stack([0 * q[..., 0], 0 * q[..., 0], -3.5 * q[..., 0] ** 2], -1),
             tex={"shroud": 1}))
    p, n = on_helmet(np.pi, 1.22, 0.008)
    ext(rbox("cwpouch", p, (0.058, 0.032, 0.014), 0.01, "nylon", WH, R=tangent_rot(n, (0, 1, 0)), post=HD,
             tex={"bind": 1}))
    # barboquejo bajo la mandíbula
    for sx in (-1, 1):
        add(sweep("chin%d" % sx, [(sx * 0.098, 1.685, 0.0), (sx * 0.082, 1.60, -0.04), (sx * 0.03, 1.552, -0.078),
                                  (0.0, 1.548, -0.084)],
                  [(0, 0.0032, 0.0085, 3.0)], "strap", WH, nu=6, nv=8, ref=(sx, 0, 0), cap0=0.003, cap1=0.003,
                  post=HD, capr=1))

    # ---------------- variante: máscara antigás (tipo M50) ----------------
    # Visor panorámico de una pieza con muesca sobre la copa nasal, marco
    # apoyado en la frente, pieza facial de goma, dos filtros planos en las
    # mejillas inclinados hacia atrás y emisor de voz frontal con lamas.
    GM = "mask"
    VC = (0.0, -0.056)                      # centro (x, z) del arco del visor
    VRX, VRZ = 0.0786, 0.0705               # semiejes del arco (frente del marco)
    VY = 1.672                              # altura de los ojos

    def varc(a, off=0.0, y=VY):
        return (math.sin(a) * (VRX + off), y, VC[1] - math.cos(a) * (VRZ + off))
    arc = [varc(a) for a in np.linspace(-1.25, 1.25, 11)]
    # (t, mitad de alto, desplazamiento vertical): la muesca de la nariz
    # sube el borde inferior en el centro
    prof = [(0.0, 0.026, -0.002), (0.25, 0.0285, -0.0045), (0.37, 0.027, -0.003), (0.43, 0.019, 0.0075),
            (0.5, 0.0165, 0.010), (0.57, 0.019, 0.0075), (0.63, 0.027, -0.003), (0.75, 0.0285, -0.0045),
            (1.0, 0.026, -0.002)]
    # marco: banda gruesa cuyo fondo se mete en la cara (2.4 cm de canto)
    add(sweep("gmframe", arc, [(t, 0.012, h + 0.0045, 3.2, 0.012, dy) for t, h, dy in prof], "rubber", WH,
              nu=14, nv=30, ref=(0, 1, 0), cap0=0.006, cap1=0.006, post=HD, group=GM, tex={"frame": 1}))
    # visor: lámina curva que asoma 1.5 mm por delante del marco
    add(sweep("gmvisor", [varc(a, 0.0015) for a in np.linspace(-1.17, 1.17, 11)],
              [(t, 0.0012, h, 4.0, 0.0, dy) for t, h, dy in prof], "glass", WH, nu=8, nv=30, ref=(0, 1, 0),
              cap0=0.002, cap1=0.002, post=HD, group=GM, tex={"eyes": [(-0.033, VY), (0.033, VY)]}))

    def fmod(d):
        # copa nasal y mentón: la goma avanza bajo el visor y se redondea
        front = np.clip(-d[..., 2], 0, 1)
        cup = np.exp(-((d[..., 0] / 0.42) ** 2 + ((d[..., 1] + 0.25) / 0.38) ** 2)) * front ** 2
        # puente nasal: la goma sube enrasada con el marco bajo la muesca
        cup = cup + np.exp(-((d[..., 0] / 0.25) ** 2 + ((d[..., 1] - 0.35) / 0.18) ** 2)) * front ** 2
        cheek = np.exp(-(((d[..., 1] + 0.3) / 0.45) ** 2)) * (1 - front) * 0.4
        return 1 + 0.13 * cup + 0.03 * cheek - 0.06 * np.clip(d[..., 1] - 0.45, 0, 1)
    add(ellip("gmshell", (0, 1.618, -0.054), (0.079, 0.088, 0.070), "rubber", WH, post=HD, nu=28, nv=20,
              group=GM, rmod=fmod, tex={"mold": 1}))
    # emisor de voz delantero (lamas verticales) con su aro
    vn = nrm(V3(0, -0.28, -1))
    vc = V3(0, 1.598, -0.128)
    add(lathe("gmvoice", vc, look_rot(vn),
              [(0.0001, -0.008), (0.024, -0.008), (0.0262, -0.002), (0.0262, 0.008), (0.0235, 0.0125),
               (0.017, 0.0145), (0.0001, 0.0152)], "poly", WH, post=HD, nu=24, group=GM, tex={"slats": 1}))
    add(lathe("gmvring", vc + vn * 0.004, look_rot(vn),
              [(0.0255, -0.002), (0.0292, 0.0), (0.0298, 0.006), (0.027, 0.0105), (0.0255, 0.009)],
              "rubber", WH, post=HD, nu=24, group=GM))
    # tubo de bebida: del emisor baja por la derecha hasta la barbilla
    add(sweep("gmdrink", [(0.024, 1.590, -0.127), (0.032, 1.570, -0.118), (0.026, 1.549, -0.104),
                          (0.010, 1.540, -0.094)],
              [(0, 0.0042, 0.0042, 2.0)], "rubber", WH, nu=8, nv=10, ref=(1, 0, 0), cap0=0.003, cap1=0.003,
              post=HD, group=GM, capr=1))
    for sx in (-1, 1):
        # filtro plano en la mejilla, apuntando afuera, atrás y abajo
        fn_ = nrm(V3(sx * 0.80, -0.30, -0.52))
        sp = V3(0, 1.618, -0.054) + fn_ * np.array([0.079, 0.088, 0.070]) * 0.98
        add(lathe("gmport%d" % sx, sp, look_rot(fn_), cyl_prof(0.0215, -0.004, 0.012, 0.002), "poly", WH,
                  post=HD, nu=18, group=GM, tex={"filter": 1}))
        ext(rbox("gmcan%d" % sx, sp + fn_ * 0.026, (0.041, 0.036, 0.0135), 0.0115, "hard", WH,
                 R=tangent_rot(fn_, (sx * 0.25, 1.0, 0.35)), post=HD, seg=(1, 1, 1), group=GM,
                 bulge={"+z": 0.003}, tex={"canister": 1}, hide=("-z",)))
        # arnés: correas de goma hacia la nuca
        add(sweep("gmstrap%d" % sx, [(sx * 0.080, 1.700, -0.060), (sx * 0.093, 1.712, 0.02),
                                     (sx * 0.076, 1.700, 0.085), (0.0, 1.69, 0.106)],
                  [(0, 0.0028, 0.010, 3.0)], "rubber", WH, nu=8, nv=12, ref=(sx, 0, 0), cap0=0.003,
                  cap1=0.003, post=HD, group=GM))
        add(sweep("gmstrapl%d" % sx, [(sx * 0.081, 1.600, -0.07), (sx * 0.084, 1.605, -0.005),
                                      (sx * 0.058, 1.618, 0.060), (0.0, 1.625, 0.089)],
                  [(0, 0.0028, 0.010, 3.0)], "rubber", WH, nu=8, nv=12, ref=(sx, 0, 0), cap0=0.003,
                  cap1=0.003, post=HD, group=GM))

    # ---------------- variante: gafas balísticas ----------------
    GG = "goggles"
    curve = [(-0.088, 1.676, -0.035), (-0.072, 1.678, -0.088), (-0.035, 1.68, -0.11), (0.0, 1.682, -0.114),
             (0.035, 1.68, -0.11), (0.072, 1.678, -0.088), (0.088, 1.676, -0.035)]
    add(sweep("ggframe", curve, [(0, 0.0095, 0.024, 3.5)], "rubber", WH, nu=14, nv=24, ref=(0, 1, 0),
              cap0=0.008, cap1=0.008, post=HD, group=GG))
    lens = [(x * 1.02 if abs(x) > 0.05 else x, y, z - 0.0085) for (x, y, z) in curve[1:-1]]
    add(sweep("gglens", lens, [(0, 0.0016, 0.0205, 4.0)], "glass", WH, nu=10, nv=20, ref=(0, 1, 0),
              cap0=0.003, cap1=0.003, post=HD, group=GG, tex={"tinted": 1, "eyes": [(-0.033, 1.678), (0.033, 1.678)]}))
    # cinta elástica: sube desde las patillas y rodea el casco pegada a la
    # carcasa (por encima del corte alto, no flotando sobre las orejas)
    route = [(-0.088, 1.676, -0.035)]
    for ps, th in ((-1.2, 1.36), (-1.57, 1.27), (-2.15, 1.2), (-2.75, 1.2), (np.pi, 1.22)):
        route.append(tuple(hpt(ps, th, 0.0025)))
    route += [(-x, y, z) for (x, y, z) in reversed(route[:-1])]
    add(sweep("ggstrap", route, [(0, 0.0022, 0.0125, 3.0)], "strap", WH, nu=8, nv=40, ref=(0, 1, 0),
              cap0=0.003, cap1=0.003, post=HD, group=GG))
    # braga de cuello subida hasta la nariz (tela con el camuflaje del
    # uniforme): el borde superior queda bajo el marco de las gafas
    add(sweep("gggaiter", [(0, 1.488, 0.004), (0, 1.56, -0.002), (0, 1.649, -0.006)],
              [(0.0, 0.066, 0.068, 2.2, 0, 0.0), (0.3, 0.064, 0.069, 2.2, 0, 0.006),
               (0.55, 0.071, 0.085, 2.2, 0, 0.008), (0.8, 0.080, 0.095, 2.3, 0, 0.007),
               (1.0, 0.086, 0.100, 2.3, 0, 0.0095)],
              "cloth", WH, nu=26, nv=12, ref=(0, 0, -1), cap0=0.004, cap1=0.0015, post=HD, group=GG,
              capr=1, tex={"folds": 1.4, "joints": [V3(0, 1.545, -0.06), V3(0, 1.60, -0.10)]}))
    # micro de varilla desde el auricular izquierdo hasta la boca
    add(sweep("ggboom", [(-0.112, 1.633, -0.018), (-0.100, 1.612, -0.07), (-0.066, 1.600, -0.110),
                         (-0.028, 1.598, -0.122)],
              [(0, 0.0024, 0.0024, 2.0)], "poly", WH, nu=6, nv=12, ref=(0, 1, 0), cap0=0.002, cap1=0.002,
              post=HD, group=GG, capr=1))
    add(ellip("ggmic", (-0.019, 1.598, -0.124), (0.009, 0.008, 0.0105), "knit", WH, post=HD, nu=10, nv=8,
              group=GG))

    # ---------------- manos y armas ----------------
    ext(hand_parts("R", GUN_POS))
    ext(hand_parts("L", GUN_POS))
    muzzles, optics = {}, {}
    for v in ("carbine", "dmr", "smg", "shotgun"):
        gp, mz, op = gun_parts(v, GUN_POS)
        ext(gp)
        muzzles[v] = mz
        optics[v] = op
    return P, (muzzles, optics)


# ================================================================== TEXTURAS
# código de tinte (canal B del mapa ORM): el juego colorea por enemigo
KIND_CODE = {"cloth": 2, "knit": 1, "nylon": 1, "strap": 1, "hard": 1, "glove": 1, "boot": 1,
             "rubber": 0, "sole": 0, "poly": 0, "glass": 0, "shell": 0, "metal": 3}
DENS = {"torso": 0.65, "neck": 0.5}     # zonas casi tapadas: menos resolución


def pack(patches, W, g=3):
    sizes = []
    for p in patches:
        su, sv = p.size()
        k = 1.0
        for key, val in DENS.items():
            if p.name.startswith(key):
                k = val
        if p.group.startswith("gun"):
            k = 1.15
        sizes.append((su * k, sv * k))
    area = sum(a * b for a, b in sizes)
    dens = math.sqrt(0.86 * W * W / area)
    while True:
        order = sorted(range(len(patches)), key=lambda i: -sizes[i][1])
        x = y = rowh = 0
        ok = True
        rects = [None] * len(patches)
        for i in order:
            w = int(min(W - 2 * g, max(6, math.ceil(sizes[i][0] * dens))))
            h = int(min(W - 2 * g, max(6, math.ceil(sizes[i][1] * dens))))
            if x + w + 2 * g > W:
                x = 0; y += rowh + g; rowh = 0
            if y + h + 2 * g > W:
                ok = False
                break
            rects[i] = (x + g, y + g, w, h)
            x += w + g
            rowh = max(rowh, h)
        if ok:
            break
        dens *= 0.97
    for p, r in zip(patches, rects):
        p.rect = r
    return dens


def texel_data(p):
    x0, y0, w, h = p.rect
    U, V = np.meshgrid(np.linspace(0, 1, w), np.linspace(0, 1, h))
    P, N, Pu, Pv = p.frame(U, V)
    du = np.linalg.norm(Pu, axis=-1) / max(w - 1, 1)
    dv = np.linalg.norm(Pv, axis=-1) / max(h - 1, 1)
    um = np.concatenate([np.zeros((h, 1)), np.cumsum(np.linalg.norm(np.diff(P, axis=1), axis=-1), 1)], 1)
    vm = np.concatenate([np.zeros((1, w)), np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=-1), 0)], 0)
    Nc = p.frame(np.array([[0.5]]), np.array([[0.5]]))[1][0, 0]
    return dict(U=U, V=V, P=P, N=N, du=np.maximum(du, 1e-6), dv=np.maximum(dv, 1e-6), um=um, vm=vm, Nc=Nc)


def frac(x):
    return x - np.floor(x)


def paint(p, D):
    k, t = p.kind, p.tex
    P, N, U, V, um, vm = D["P"], D["N"], D["U"], D["V"], D["um"], D["vm"]
    h, w = U.shape
    sd = (hash(p.name) % 997)
    alb = np.ones((h, w, 3))
    hgt = np.zeros((h, w))
    rgh = np.full((h, w), 0.8)
    grain = vnoise(P * 700.0, 81) - 0.5
    face = t.get("face")
    Wf, Hf = t.get("dims", (um[:, -1].mean(), vm[-1].mean()))
    # distancia al borde de la cara (cajas) para ribetes y desgaste
    e = np.minimum.reduce([U * Wf, (1 - U) * Wf, V * Hf, (1 - V) * Hf]) if face else None
    edge = smooth(0.12, 0.65, 1 - np.clip(np.sum(N * D["Nc"], -1), -1, 1)) if face else np.zeros((h, w))
    y = P[..., 1]

    if k == "cloth":
        P3 = P * np.array([1.0, 0.85, 1.0])
        n1 = fbm(P3 * 9.0 + 3.1, 4, 11)
        n2 = fbm(P3 * 11.0 + 7.7, 4, 23)
        n3 = fbm(P3 * 21.0 + 1.3, 3, 37)
        t1 = smooth(0.535, 0.552, n1)[..., None]
        t2 = smooth(0.585, 0.602, n2)[..., None]
        t3 = (smooth(0.665, 0.678, n3) * (1 - t2[..., 0]))[..., None]
        base = np.full(3, 0.80)
        col = base * (1 - t1) + base * np.array([0.72, 0.66, 0.55]) * t1
        col = col * (1 - t2) + base * np.array([0.40, 0.42, 0.40]) * t2
        col = col * (1 - t3) + base * np.array([1.12, 1.16, 1.02]) * t3
        alb = col
        fs = t.get("folds", 0.6)
        # deformación de dominio: los pliegues se curvan como tela real
        wu = um + 0.05 * (fbm(P * 7.0, 3, sd + 3) - 0.5)
        wv = vm + 0.07 * (fbm(P * 7.0 + 9.1, 3, sd + 4) - 0.5)
        # caída: pliegues largos a lo largo de la manga/pernera, suaves
        a1 = noise2(wu, wv, 0.045, 0.22, sd, 3)
        r1 = smooth(0.0, 1.0, 1 - np.abs(2 * a1 - 1)) ** 2
        # compresión: crestas cortas alrededor de codos, rodillas y cintura
        a2 = noise2(wu, wv, 0.07, 0.03, sd + 7, 3)
        r2 = smooth(0.0, 1.0, 1 - np.abs(2 * a2 - 1)) ** 3
        jenv = np.zeros_like(U)
        for j in t.get("joints", []):
            jenv = jenv + np.exp(-np.sum((P - j) ** 2, -1) / 0.085 ** 2)
        jenv = np.clip(jenv, 0, 1)
        patchy = smooth(0.42, 0.68, fbm(P * 4.5, 3, 41))
        hgt += fs * (0.0016 * r1 * (0.4 + 0.6 * patchy) * (1 - jenv) + 0.0030 * r2 * jenv
                     + 0.0011 * r2 * patchy * 0.5)
        hgt += 0.0018 * (fbm(P * 9.0, 3, 51) - 0.5)
        crest = r1 * (1 - jenv) * patchy + r2 * jenv
        alb = alb * (1 + 0.09 * (crest - 0.35))[..., None]
        for su in t.get("seams", []):
            circ = um[:, -1:]
            dd = np.abs(frac(U - su + 0.5) - 0.5) * circ
            gs = np.exp(-(dd / 0.0013) ** 2)
            hgt += -0.0008 * gs + 0.0005 * np.exp(-((dd - 0.0034) / 0.0014) ** 2)
            alb = alb * (1 - 0.28 * gs)[..., None]
        if face and t.get("pocket"):
            fl = np.exp(-((V * Hf - Hf * 0.68) / 0.0016) ** 2)
            hgt += -0.0007 * fl + 0.0012 * smooth(0.0, 0.004, V * Hf - Hf * 0.68)
            alb = alb * (1 - 0.25 * fl)[..., None]
        rgh = 0.88 + 0.06 * (fbm(P * 30.0, 2, 71) - 0.5)
        if face == "+z" and t.get("velcro"):
            vel = smooth(0.004, 0.007, e)
            alb = alb * (1 - 0.18 * vel)[..., None]
            rgh = rgh * (1 - vel) + 0.97 * vel
            hgt += 0.0005 * vel + 0.0002 * vel * (vnoise(P * 900.0, 72) - 0.5)
        alb = alb * (1 + 0.07 * grain)[..., None]
    elif k in ("nylon", "strap", "knit", "hard", "glove", "boot"):
        base = {"nylon": 0.62, "strap": 0.50, "knit": 0.55, "hard": 0.56, "glove": 0.50, "boot": 0.52}[k]
        v = base * (1 + 0.07 * grain + 0.07 * (fbm(P * 25.0, 3, 92) - 0.5))
        alb = np.repeat(v[..., None], 3, -1)
        rgh = {"nylon": 0.80, "strap": 0.78, "knit": 0.95, "hard": 0.62, "glove": 0.70, "boot": 0.82}[k] + \
            0.06 * (fbm(P * 18.0, 2, 93) - 0.5)
        hgt += 0.0003 * (fbm(P * 260.0, 2, 94) - 0.5)
        if k == "knit":
            hgt += 0.0005 * (fbm(P * 90.0, 2, 95) - 0.5)
        if face and t.get("bind"):
            band = smooth(0.0095, 0.0055, e)
            hgt += 0.0008 * band
            along = np.where(np.minimum(U * Wf, (1 - U) * Wf) < np.minimum(V * Hf, (1 - V) * Hf), V * Hf, U * Wf)
            st = np.exp(-((e - 0.0042) / 0.0009) ** 2) * (frac(along / 0.0045) < 0.62)
            alb = alb * (1 - 0.32 * st)[..., None]
            hgt -= 0.00035 * st
        if face and t.get("molle") == face:
            vv = (1 - V) * Hf
            uu = (U - 0.5) * Wf
            ph = (vv - 0.016) / 0.0381
            fr = frac(ph)
            strip = smooth(0.0, 0.04, fr) * smooth(0.70, 0.63, fr)
            m = smooth(0.012, 0.018, e) * (vv > 0.012)
            hgt += 0.0016 * strip * m
            alb = alb * (1 - 0.42 * (1 - strip) * m * smooth(0.5, 0.0, np.abs(fr - 0.85) * 4))[..., None]
            cph = uu / 0.0381
            cf = np.abs(cph - np.round(cph)) * 0.0381
            bt = (cf < 0.0019) * strip * m
            alb = alb * (1 - 0.28 * bt)[..., None]
            hgt -= 0.0004 * bt
        if t.get("molle_sweep"):
            out = np.sum(N * nrm(np.stack([P[..., 0], 0 * y, P[..., 2]], -1)), -1)
            m = smooth(0.4, 0.7, out)
            fr = frac((y - 1.09) / 0.0381)
            strip = smooth(0.0, 0.04, fr) * smooth(0.70, 0.63, fr)
            hgt += 0.0016 * strip * m
            alb = alb * (1 - 0.4 * (1 - strip) * m * 0.6)[..., None]
            bt = (np.abs(frac(vm / 0.0381 + 0.5) - 0.5) * 0.0381 < 0.0019) * strip * m
            alb = alb * (1 - 0.28 * bt)[..., None]
        if t.get("pad"):
            q = np.exp(-((frac(vm / 0.03 + 0.5) - 0.5) * 0.03 / 0.0015) ** 2)
            hgt -= 0.0012 * q
            alb = alb * (1 - 0.2 * q)[..., None]
        if t.get("cross"):   # cruz del botiquín en la cara exterior
            if face == "+x":
                cx, cy = (U - 0.5) * Wf, (V - 0.5) * Hf
                cr = ((np.abs(cx) < 0.006) & (np.abs(cy) < 0.018)) | ((np.abs(cy) < 0.006) & (np.abs(cx) < 0.018))
                alb = np.where(cr[..., None], np.array([0.42, 0.06, 0.05]), alb)
        if t.get("helmet"):
            ps = 2 * np.pi * U
            vel = ((V > 0.05) & (V < 0.17) & (np.abs(np.sin(ps)) < 0.33)) | \
                  ((V > 0.22) & (V < 0.34) & (np.abs(np.cos(ps)) < 0.30))
            vel = ndimage.gaussian_filter(vel.astype(np.float64), 0.8)
            alb = alb * (1 - 0.18 * vel)[..., None]
            rgh = rgh * (1 - vel) + 0.95 * vel
            hgt += 0.0006 * vel + 0.0003 * vel * (vnoise(P * 900.0, 96) - 0.5)
            rim = np.exp(-((V - 0.5) / 0.05) ** 2)
            alb = alb * (1 + 0.25 * rim * fbm(P * 40.0, 2, 97))[..., None]
            # pintura texturizada (granulado en relieve) y celdilla hexagonal
            # muy suave como en los cascos de fibra reales
            hgt += 0.0003 * (vnoise(P * 1300.0, 134) > 0.5) + 0.00012 * (vnoise(P * 520.0, 135) - 0.5)
            hx = P[..., 0] / 0.006 + P[..., 2] / 0.0104
            hy = P[..., 1] / 0.006 - P[..., 2] / 0.0104
            cell = np.minimum(np.abs(frac(hx) - 0.5), np.abs(frac(hy) - 0.5))
            hgt -= 0.00022 * smooth(0.12, 0.0, cell)
            # polvo seco en lo que mira al cielo y arañazos claros
            up = np.clip(N[..., 1], 0, 1)
            dust = smooth(0.48, 0.7, fbm(P * 14.0, 4, 136)) * (0.35 + 0.65 * up)
            alb = alb * (1 + dust[..., None] * np.array([0.55, 0.46, 0.32]))
            rgh = np.clip(rgh + 0.2 * dust, 0, 1)
            scr = smooth(0.9, 0.97, np.abs(np.sin(P[..., 0] * 900 + 3 * fbm(P * 30.0, 2, 137))))
            scr = scr * smooth(0.6, 0.75, fbm(P * 8.0, 2, 138))
            alb = alb * (1 + 0.6 * scr)[..., None]
            # cara interior oscura (acolchado)
            alb = alb * np.where(V > 0.55, 0.35, 1.0)[..., None]
        if t.get("filter"):
            hgt += 0.0007 * np.sin(2 * np.pi * vm / 0.006) * (V > 0.25) * (V < 0.85)
        if t.get("canister"):
            if face == "+z":
                # tapa: panel rebajado, etiqueta impresa con líneas de texto y lote
                cx, cy = (U - 0.5) * Wf, (V - 0.5) * Hf
                rr = np.maximum(np.abs(cx) - (Wf * 0.5 - 0.012), 0) ** 2 + \
                    np.maximum(np.abs(cy) - (Hf * 0.5 - 0.012), 0) ** 2
                inset = smooth(0.0045 ** 2, 0.0025 ** 2, rr)
                hgt -= 0.0012 * inset
                lab = (np.abs(cx + 0.004) < 0.017) & (np.abs(cy + 0.008) < 0.009)
                lines = lab & (frac(cy / 0.0028) < 0.45) & (np.abs(cx + 0.004) < 0.015) & \
                    (vnoise(np.stack([cx * 900, cy * 300, cx * 0], -1), 133) > 0.35)
                alb = alb * (1 + 0.9 * lab)[..., None]
                alb = np.where(lines[..., None], alb * 0.25, alb)
            else:
                # canto estriado para agarrar el bote al girarlo
                ax = um if face in ("+y", "-y") else vm
                hgt += 0.0006 * np.sin(2 * np.pi * ax / 0.004)
        if t.get("earcup"):
            hgt += 0.0004 * np.sin(2 * np.pi * vm / 0.004) * (V > 0.55)
        if t.get("glove") and "fing" in p.name:
            th = 2 * np.pi * U
            across = np.sign(np.sin(th)) * np.abs(np.sin(th)) ** (2 / 3.2)
            for g0 in (-0.33, 0.33):
                gg = np.exp(-((across - g0) / 0.07) ** 2)
                hgt -= 0.0016 * gg
                alb = alb * (1 - 0.25 * gg)[..., None]
        if t.get("laces"):
            xc = np.median(P[..., 0])
            front = smooth(0.45, 0.7, -N[..., 2])
            lace = front * (np.abs(P[..., 0] - xc) < 0.021) * (frac(y / 0.011) < 0.42) * (y > 0.05)
            alb = alb * (1 - 0.6 * lace)[..., None]
            hgt += 0.0012 * lace
        if k == "boot":
            dust = 0.55 + 0.45 * fbm(P * 9.0, 3, 98)
            alb = alb * (1 + dust[..., None] * np.array([0.30, 0.22, 0.10]))
        # desgaste de cantos (nylon y polímero rozados)
        alb = alb * (1 + 0.22 * edge * (0.5 + fbm(P * 60.0, 2, 99)))[..., None]
        rgh = rgh - 0.06 * edge
    elif k in ("rubber", "sole"):
        v = 0.030 * (1 + 0.15 * grain + 0.2 * (fbm(P * 20.0, 3, 101) - 0.5))
        alb = np.repeat(v[..., None], 3, -1)
        rgh = 0.62 + 0.1 * (fbm(P * 15.0, 2, 102) - 0.5)
        hgt += 0.0002 * (fbm(P * 300.0, 2, 103) - 0.5)
        if t.get("mold"):
            # rebaba de moldeo y goma algo más satinada en la cara
            hgt += 0.0004 * np.exp(-(P[..., 0] / 0.0012) ** 2)
            rgh = rgh - 0.08
            alb = alb * (1 + 0.5 * smooth(0.6, 0.95, fbm(P * 25.0, 2, 132)))[..., None]
        if t.get("frame"):
            rgh = rgh - 0.05
        if k == "sole":
            if face == "-y":
                lug = (np.sin(um / 0.0055) * np.sin(vm / 0.008)) > 0.15
                hgt += 0.0022 * ndimage.gaussian_filter(lug.astype(np.float64), 0.7)
            elif face in ("+x", "-x", "+z", "-z"):
                hgt += 0.0008 * np.sin(2 * np.pi * vm / 0.008)
            alb = alb * (1 + np.array([0.9, 0.75, 0.45]) * smooth(0.02, 0.0, y)[..., None] * 0.6)
    elif k in ("poly", "metal", "shell", "glass"):
        if k == "poly":
            v = 0.034 * (1 + 0.12 * grain + 0.15 * (fbm(P * 40.0, 2, 111) - 0.5))
            alb = np.repeat(v[..., None], 3, -1)
            rgh = 0.56 + 0.08 * (fbm(P * 30.0, 2, 112) - 0.5)
            alb = alb * (1 + 1.4 * edge * (0.4 + fbm(P * 80.0, 2, 113)))[..., None]
        elif k == "metal":
            v = 0.085 * (1 + 0.10 * grain + 0.10 * (fbm(P * 50.0, 2, 114) - 0.5))
            alb = np.stack([v, v * 1.01, v * 1.05], -1)
            rgh = 0.42 + 0.10 * (fbm(P * 35.0, 2, 115) - 0.5)
            alb = alb * (1 + 1.6 * edge * (0.4 + fbm(P * 80.0, 2, 116)))[..., None]
            rgh = rgh - 0.12 * edge
        elif k == "shell":
            alb = np.broadcast_to(np.array([0.38, 0.035, 0.03]), (h, w, 3)).copy()
            rgh = np.full((h, w), 0.42)
        else:
            # «tinted»: lente ahumada gris de gafa balística (antes ámbar)
            tint = np.array([0.016, 0.018, 0.022]) if t.get("tinted") else np.array([0.012, 0.016, 0.020])
            alb = np.broadcast_to(tint, (h, w, 3)).copy()
            rgh = np.full((h, w), 0.05)
        if t.get("stipple"):
            hgt += 0.0005 * (vnoise(P * 1100.0, 117) > 0.55)
        if t.get("mlok") and face in ("+x", "-x", "-y"):
            uu, vv = U * Wf, (V - 0.5) * Hf
            if face == "-y":
                uu, vv = V * Hf, (U - 0.5) * Wf
            fr = frac(uu / 0.04)
            slot = smooth(0.0045, 0.0032, np.abs(vv)) * smooth(0.06, 0.12, fr) * smooth(0.86, 0.8, fr) * \
                (uu > 0.02) * (uu < (uu.max() - 0.02))
            hgt -= 0.003 * slot
            alb = alb * (1 - 0.55 * slot)[..., None]
        if t.get("rail"):
            ax = vm if face in ("+y", "-y") else um
            teeth = smooth(0.35, 0.5, np.abs(frac(ax / 0.01) - 0.5) * 2)
            hgt += 0.0018 * teeth
        if t.get("ribs") and face in ("+x", "-x", "-y"):
            ax = um if face != "-y" else vm
            hgt -= 0.0012 * np.exp(-((frac(ax / 0.008 + 0.5) - 0.5) * 0.008 / 0.0012) ** 2)
        if t.get("mag"):
            hgt += 0.0005 * np.sin(2 * np.pi * (vm if not face else V * Hf) / 0.012)
        if t.get("brake"):
            sl = (np.abs(frac(U * 3) - 0.5) < 0.12) & (vm > 0.012) & (vm < 0.04)
            hgt -= 0.004 * ndimage.gaussian_filter(sl.astype(np.float64), 0.7)
        if t.get("supp"):
            hgt += 0.0004 * np.sin(2 * np.pi * vm / 0.02)
        if t.get("grille"):
            hgt -= 0.0012 * ((np.sin(um / 0.0018) * np.sin(vm / 0.0018)) > 0.4) * (V > 0.5)
        if t.get("shroud") and face == "+z":
            cx, cy = (U - 0.5) * Wf, (V - 0.5) * Hf
            # ventana central (rebajada, no pasante) y dos tornillos de cabeza clara
            win = smooth(0.0012, 0.0004, np.maximum(np.abs(cx) - 0.008, 0) + np.maximum(np.abs(cy - 0.003) - 0.004, 0))
            hgt -= 0.0012 * win
            alb = alb * (1 - 0.5 * win)[..., None]
            for hx_ in (-0.018, 0.018):
                d_ = np.hypot(cx - hx_, cy + 0.008)
                head = smooth(0.0032, 0.0026, d_)
                hgt += 0.0006 * head - 0.0004 * smooth(0.0007, 0.0002, np.abs(cx - hx_)) * head
                alb = alb * (1 + 0.5 * head)[..., None]
        if t.get("slot") and face == "+z":
            cx, cy = (U - 0.5) * Wf, (V - 0.5) * Hf
            sl = smooth(0.0022, 0.0015, np.abs(cx)) * (np.abs(cy) < Hf * 0.5 - 0.008)
            hgt -= 0.0016 * sl
            alb = alb * (1 - 0.6 * sl)[..., None]
        if t.get("slats"):
            # lamas verticales del emisor de voz (en x del mundo: siguen verticales)
            sl = smooth(0.25, 0.6, np.abs(np.sin(unpose_head(P)[..., 0] / 0.0028)))
            cover = (V > 0.42).astype(np.float64)
            hgt -= 0.0014 * (1 - sl) * cover
            alb = alb * (1 - 0.5 * (1 - sl) * cover)[..., None]
        if t.get("eyes") and k == "glass":
            # visor ahumado: se adivinan los ojos y la piel detrás del cristal
            Q = unpose_head(P)
            for ex, ey in t["eyes"]:
                dd = ((Q[..., 0] - ex) / 0.016) ** 2 + ((Q[..., 1] - ey) / 0.008) ** 2
                eye = np.exp(-dd)
                skin = np.exp(-(((Q[..., 0] - ex) / 0.03) ** 2 + ((Q[..., 1] - ey - 0.004) / 0.022) ** 2))
                alb = alb + (skin * 0.022)[..., None] * np.array([1.0, 0.72, 0.6]) \
                    - (eye * 0.012)[..., None]
            # reflejo del borde y polvo seco en la parte baja
            alb = alb + (0.02 * smooth(0.7, 1.0, np.abs(2 * U - 1)))[..., None]
            rgh = rgh + 0.25 * smooth(0.3, 0.0, V) * fbm(P * 60.0, 2, 131)
    # polvo bajo (piernas y botas) y suciedad general
    if KIND_CODE[k] in (1, 2) and k != "boot":
        dust = smooth(0.62, 0.08, y) * (0.45 + 0.55 * fbm(P * 8.0, 3, 61))
        alb = alb * (1 + dust[..., None] * np.array([0.42, 0.33, 0.16]))
    code = np.full((h, w), KIND_CODE[k], np.float64)
    return np.clip(alb, 0, 1.6), hgt, np.clip(rgh, 0.04, 1.0), code


def hemi_dirs(n=20):
    i = np.arange(n) + 0.5
    r = np.sqrt(i / n)
    a = i * 2.39996323
    return np.stack([r * np.cos(a), r * np.sin(a), np.sqrt(np.maximum(0, 1 - r * r))], -1)


class Occ:
    def __init__(self, pts, vs=0.006):
        self.vs = vs
        self.lo = pts.min(0) - 0.08
        hi = pts.max(0) + 0.08
        self.lo[1] = min(self.lo[1], -0.03)
        self.dims = np.ceil((hi - self.lo) / vs).astype(int) + 1
        g = np.zeros(self.dims, bool)
        ii = np.floor((pts - self.lo) / vs).astype(int)
        g[ii[:, 0], ii[:, 1], ii[:, 2]] = True
        g = ndimage.binary_dilation(g, iterations=1)
        g[:, : max(1, int((0.0 - self.lo[1]) / vs)), :] = True   # suelo
        self.g = g

    def hit(self, q):
        ii = np.floor((q - self.lo) / self.vs).astype(int)
        ok = np.all((ii >= 0) & (ii < self.dims), -1)
        ii = np.clip(ii, 0, self.dims - 1)
        return ok & self.g[ii[..., 0], ii[..., 1], ii[..., 2]]


def bake_ao(P, N, occ, dirs, steps):
    up = np.where(np.abs(N[:, 1:2]) < 0.9, np.array([[0, 1.0, 0]]), np.array([[1.0, 0, 0]]))
    T = nrm(np.cross(up, N))
    B = np.cross(N, T)
    o = P + N * 0.013
    vis = np.zeros(len(P))
    wsum = 0.0
    for d in dirs:
        wd = T * d[0] + B * d[1] + N * d[2]
        hitd = np.zeros(len(P), bool)
        hw = np.zeros(len(P))
        for s in steps:
            hnow = occ.hit(o + wd * s) & ~hitd
            hw[hnow] = 1.0 - 0.45 * (s / steps[-1])
            hitd |= hnow
        vis += 1.0 - hw
        wsum += 1.0
    return vis / wsum


def dilate(img, mask, it=8):
    """rellena los texeles vacíos con el vecino lleno más cercano (márgenes
    para el mipmapping)."""
    idx = ndimage.distance_transform_edt(~mask, return_distances=False, return_indices=True)
    return img[idx[0], idx[1]]


def bake_textures(patches, W):
    alb = np.zeros((W, W, 3)); hgtN = np.zeros((W, W, 3)); orm = np.zeros((W, W, 3))
    mask = np.zeros((W, W), bool)
    datas = []
    for p in patches:
        D = texel_data(p)
        a, hg, rg, cd = paint(p, D)
        datas.append((D, a, hg, rg, cd))
    log("pintado", len(patches), "parches")
    # AO por vóxeles: rejilla del cuerpo + la variante de cada grupo
    groups = sorted(set(p.group for p in patches))
    pts = {g: [] for g in groups}
    for p, (D, *_rest) in zip(patches, datas):
        if p.occl:
            pts[p.group].append(D["P"][::2, ::2].reshape(-1, 3))
    pts = {g: (np.concatenate(v) if v else np.zeros((0, 3))) for g, v in pts.items()}
    base = pts["body"]
    occs = {}
    for g in groups:
        extra = pts["gun_carbine"] if g == "body" else pts[g]
        occs[g] = Occ(np.concatenate([base, extra]) if g != "body" else np.concatenate([base, extra]))
    log("rejillas de oclusión", {g: tuple(o.dims) for g, o in occs.items()})
    dirs = hemi_dirs(18)
    steps = np.array([0.0, 0.007, 0.015, 0.025, 0.038, 0.055, 0.078, 0.11, 0.15, 0.2])
    for p, (D, a, hg, rg, cd) in zip(patches, datas):
        x0, y0, w, h = p.rect
        sub = (slice(None, None, 2), slice(None, None, 2))
        Ps, Ns = D["P"][sub], D["N"][sub]
        ao = bake_ao(Ps.reshape(-1, 3), Ns.reshape(-1, 3), occs[p.group], dirs, steps).reshape(Ps.shape[:2])
        ao = ndimage.zoom(ao, (h / ao.shape[0], w / ao.shape[1]), order=1)[:h, :w]
        if ao.shape != (h, w):
            ao = np.pad(ao, ((0, h - ao.shape[0]), (0, w - ao.shape[1])), mode="edge")
        ao = np.clip(ao, 0.12, 1.0)
        if p.kind == "glass":
            ao = np.maximum(ao, 0.6)
        # normal desde la altura (convención glTF: +Y hacia v decreciente)
        gy, gx = np.gradient(hg)
        sx = gx / D["du"]; sy = gy / D["dv"]
        n = nrm(np.stack([-sx, sy, np.ones_like(sx)], -1))
        alb[y0:y0 + h, x0:x0 + w] = a * (0.5 + 0.5 * ao)[..., None]
        hgtN[y0:y0 + h, x0:x0 + w] = n * 0.5 + 0.5
        orm[y0:y0 + h, x0:x0 + w] = np.stack([ao, rg, cd / 3.0], -1)
        mask[y0:y0 + h, x0:x0 + w] = True
    log("AO horneado")
    alb, hgtN, orm = (dilate(x, mask) for x in (alb, hgtN, orm))
    return alb, hgtN, orm


def to_srgb(x):
    x = np.clip(x, 0, 1)
    return np.where(x <= 0.0031308, x * 12.92, 1.055 * np.power(x, 1 / 2.4) - 0.055)


def img_bytes(arr, fmt, linear=True, q=92):
    a = to_srgb(arr) if not linear else np.clip(arr, 0, 1)
    im = Image.fromarray((a * 255 + 0.5).astype(np.uint8), "RGB")
    b = io.BytesIO()
    if fmt == "jpeg":
        im.save(b, "JPEG", quality=q, subsampling=0, optimize=True)
    else:
        im.save(b, "PNG", optimize=True)
    return b.getvalue()


# ================================================================== GLB
def write_glb(path, meshes, images, meta):
    bin_ = bytearray()
    views, accs = [], []

    def view(data, target=None):
        while len(bin_) % 4:
            bin_.append(0)
        off = len(bin_)
        bin_.extend(data)
        v = {"buffer": 0, "byteOffset": off, "byteLength": len(data)}
        if target:
            v["target"] = target
        views.append(v)
        return len(views) - 1

    def acc(arr, comp, typ, target=None, mm=False):
        arr = np.ascontiguousarray(arr)
        vi = view(arr.tobytes(), target)
        a = {"bufferView": vi, "componentType": comp, "count": int(arr.shape[0]), "type": typ}
        if mm:
            a["min"] = arr.min(0).tolist(); a["max"] = arr.max(0).tolist()
        accs.append(a)
        return len(accs) - 1

    nodes = [{"name": "soldier", "children": [], "extras": meta}]
    bone_node = {}
    for b in BONES:
        bone_node[b] = len(nodes)
        par = PARENT[b]
        t = J[b] - (J[par] if par else 0)
        nodes.append({"name": b, "translation": [float(v) for v in t], "children": []})
    for b in BONES:
        par = PARENT[b]
        if par:
            nodes[bone_node[par]]["children"].append(bone_node[b])
    nodes[0]["children"].append(bone_node["hips"])
    ibm = np.zeros((len(BONES), 16), np.float32)
    for i, b in enumerate(BONES):
        m = np.eye(4); m[:3, 3] = -J[b]
        ibm[i] = m.T.reshape(-1)
    skin = {"joints": [bone_node[b] for b in BONES], "inverseBindMatrices": acc(ibm, 5126, "MAT4"),
            "skeleton": bone_node["hips"]}
    gmeshes = []
    for name, P, N, UV, Jt, Wt, tri in meshes:
        idx = tri.astype(np.uint32 if len(P) > 65535 else np.uint16).reshape(-1)
        prim = {"attributes": {
            "POSITION": acc(P.astype(np.float32), 5126, "VEC3", 34962, mm=True),
            "NORMAL": acc(N.astype(np.float32), 5126, "VEC3", 34962),
            "TEXCOORD_0": acc(UV.astype(np.float32), 5126, "VEC2", 34962),
            "JOINTS_0": acc(Jt.astype(np.uint8), 5121, "VEC4", 34962),
            "WEIGHTS_0": acc(Wt.astype(np.float32), 5126, "VEC4", 34962)},
            "indices": acc(idx, 5125 if idx.dtype == np.uint32 else 5123, "SCALAR", 34963),
            "material": 0}
        gmeshes.append({"name": name, "primitives": [prim]})
        nodes.append({"name": name, "mesh": len(gmeshes) - 1, "skin": 0})
        nodes[0]["children"].append(len(nodes) - 1)
    gimgs = []
    for data, mime in images:
        gimgs.append({"bufferView": view(data), "mimeType": mime})
    gltf = {
        "asset": {"version": "2.0", "generator": "SHOTTER tools_soldier.py"},
        "scene": 0, "scenes": [{"nodes": [0]}], "nodes": nodes, "meshes": gmeshes, "skins": [skin],
        "materials": [{"name": "soldier",
                       "pbrMetallicRoughness": {"baseColorTexture": {"index": 0},
                                                "metallicRoughnessTexture": {"index": 1},
                                                "metallicFactor": 0.0, "roughnessFactor": 1.0},
                       "normalTexture": {"index": 2}, "occlusionTexture": {"index": 1}}],
        "samplers": [{"magFilter": 9729, "minFilter": 9987, "wrapS": 33071, "wrapT": 33071}],
        "images": gimgs,
        "textures": [{"sampler": 0, "source": i} for i in range(len(gimgs))],
        "accessors": accs, "bufferViews": views,
        "buffers": [{"byteLength": 0}],
    }
    while len(bin_) % 4:
        bin_.append(0)
    gltf["buffers"][0]["byteLength"] = len(bin_)
    js = json.dumps(gltf, separators=(",", ":")).encode()
    while len(js) % 4:
        js += b" "
    total = 12 + 8 + len(js) + 8 + len(bin_)
    with open(path, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, total))
        f.write(struct.pack("<II", len(js), 0x4E4F534A)); f.write(js)
        f.write(struct.pack("<II", len(bin_), 0x004E4942)); f.write(bin_)
    return total


# ================================================================== main
def main():
    patches, (muzzles, optics) = build()
    for p in patches:
        p.orient()
    log("parches", len(patches))
    dens = pack(patches, ATLAS)
    log("atlas %d px, %.0f px/m" % (ATLAS, dens))
    # mallas por grupo (cuerpo, variantes de cabeza y de arma)
    groups = {}
    for p in patches:
        P, N, U, V, tri = p.mesh()
        x0, y0, w, h = p.rect
        UV = np.stack([(x0 + U * (w - 1) + 0.5) / ATLAS, (y0 + V * (h - 1) + 0.5) / ATLAS], -1)
        Jt, Wt = p.weights(P)
        groups.setdefault(p.group, []).append((P, N, UV, Jt, Wt, tri))
    meshes = []
    ntri = {}
    for g, items in groups.items():
        off = 0
        acc = [[] for _ in range(6)]
        for (P, N, UV, Jt, Wt, tri) in items:
            for k, arr in enumerate((P, N, UV, Jt, Wt)):
                acc[k].append(arr)
            acc[5].append(tri + off)
            off += len(P)
        cat = [np.concatenate(a) for a in acc]
        meshes.append(("sold_" + g, *cat))
        ntri[g] = len(cat[5])
    log("triángulos", ntri)
    if FLAT:
        W = 64
        alb = np.full((W, W, 3), 0.5); nm = np.zeros((W, W, 3)); nm[..., 2] = 1; nm = nm * 0.5 + 0.5
        orm = np.zeros((W, W, 3)); orm[..., 0] = 1; orm[..., 1] = 0.7
    else:
        alb, nm, orm = bake_textures(patches, ATLAS)
    images = [(img_bytes(alb, "jpeg", linear=False, q=90), "image/jpeg"),
              (img_bytes(orm, "png"), "image/png"),
              (img_bytes(nm, "jpeg", q=94), "image/jpeg")]
    # metadatos para el juego (userData del nodo raíz)
    def box_along(a, b, r, bone, extra=0.0):
        a, b = np.asarray(a), np.asarray(b)
        d = b - a
        L = float(np.linalg.norm(d)) + extra
        c = (a + b) / 2 - J[bone]
        # cuaternión que lleva +Y a la dirección d
        y = nrm(d); x = nrm(np.cross(y, np.array([0, 0, 1.0]) if abs(y[2]) < 0.9 else np.array([1.0, 0, 0])))
        z = np.cross(x, y)
        m = np.stack([x, y, z], 1)
        qw = math.sqrt(max(0, 1 + m[0, 0] + m[1, 1] + m[2, 2])) / 2
        qx = (m[2, 1] - m[1, 2]) / (4 * qw); qy = (m[0, 2] - m[2, 0]) / (4 * qw); qz = (m[1, 0] - m[0, 1]) / (4 * qw)
        return {"bone": bone, "c": c.round(4).tolist(), "s": [2 * r, round(L, 4), 2 * r],
                "q": [round(qx, 5), round(qy, 5), round(qz, 5), round(qw, 5)]}
    headc = pose_head(V3(0, 1.69, -0.01)[None])[0]
    chest = pose_upper(V3(0, 1.27, -0.01)[None])[0]
    hit = [
        {"part": "head", **box_along(headc - V3(0, 0.13, 0), headc + V3(0, 0.15, 0), 0.125, "head")},
        {"part": "body", **box_along(chest - V3(0, 0.25, 0), chest + V3(0, 0.22, 0), 0.215, "torso")},
        {"part": "body", **box_along(V3(0, 0.86, 0), V3(0, 1.05, 0), 0.18, "hips")},
    ]
    for s in ("L", "R"):
        hit.append({"part": "limb", **box_along(J["arm" + s], J["elbow" + s], 0.062, "arm" + s)})
        hit.append({"part": "limb", **box_along(J["elbow" + s], WRIST[s], 0.052, "elbow" + s, 0.05)})
        hit.append({"part": "limb", **box_along(J["leg" + s], J["knee" + s], 0.085, "leg" + s)})
        hit.append({"part": "limb", **box_along(J["knee" + s], ANKLE[s] - V3(0, 0.1, 0), 0.065, "knee" + s)})
    meta = {"shotter": 2,
            "muzzle": {k: v.round(4).tolist() for k, v in muzzles.items()},
            "optic": {k: v.round(4).tolist() for k, v in optics.items()},
            "hit": hit,
            "eye": pose_head(V3(0.033, 1.668, -0.09)[None])[0].round(4).tolist()}
    size = write_glb(OUT, meshes, images, meta)
    log("GLB", OUT, "%.2f MB" % (size / 1e6))


if __name__ == "__main__":
    main()
