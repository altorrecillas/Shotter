#!/usr/bin/env python3
# Importa un operador realista con esqueleto Mixamo (GLB, p. ej. de Sketchfab
# con licencia CC-BY) como soldado enemigo del juego, sin Blender:
#
#   1. toma un fotograma de su animación de reposo como agarre de referencia
#      (manos y dedos sobre el fusil);
#   2. lo pone en postura de tiro: tronco perfilado, cabeza sobre la culata,
#      fusil al hombro apuntando a -Z y brazos resueltos por cinemática
#      inversa para que las manos conserven ese agarre;
#   3. hornea la postura como reposo con los 12 huesos del juego (los 66 de
#      Mixamo se reparten entre ellos);
#   4. reduce polígonos (tools_meshsimplify.py) y junta todas las texturas en
#      un atlas con el formato de tools_soldier.py: albedo, ORM con el código
#      de tinte en B y normales, más oclusión ambiental horneada;
#   5. escribe assets/soldier.glb con cajas de impacto, boca del cañón y óptica.
#
# Uso:   python3 -I tools_import_soldier.py fuentes/operador.glb
#   SOLDIER_OUT=ruta.glb    otro destino
#   IMPORT_FAST=1           sin reducir ni hornear AO (para ajustar la postura)
#
# La configuración de abajo (materiales, piezas del fusil, postura) es la del
# «SWAT operator» de Mateusz Woliński (jeandiz), CC-BY-4.0:
# https://sketchfab.com/3d-models/swat-operator-9e82fabf26194896b5ad4a364d864eab
import io
import math
import os
import re
import site
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
for _p in (HERE, site.getusersitepackages()):
    if _p not in sys.path:
        sys.path.append(_p)

import numpy as np                     # noqa: E402
from PIL import Image, ImageDraw       # noqa: E402
from scipy import ndimage              # noqa: E402
from tools_gltf import GLB             # noqa: E402
from tools_meshsimplify import simplify  # noqa: E402
import tools_soldier as TS             # noqa: E402

OUT = os.environ.get("SOLDIER_OUT", os.path.join(HERE, "assets", "soldier.glb"))
ATLAS = int(os.environ.get("SOLDIER_ATLAS", "2048"))
FAST = os.environ.get("IMPORT_FAST") == "1"
T0 = time.time()


def log(*a):
    print("[%5.1fs]" % (time.time() - T0), *a, flush=True)


# ------------------------------------------------------------------ modelo
CREDITS = ("«S.W.A.T. Operator» de jeandiz (Mateusz Woliński), CC BY 4.0, "
           "https://sketchfab.com/3d-models/swat-operator-9e82fabf26194896b5ad4a364d864eab; "
           "carabina M4 de bobeer (CC BY); ropa y equipo de ErhanMatur, Bzovius, SrGeneroso, "
           "shedmon, Albin y Mayess. Modificado: postura, polígonos, atlas y parches")
REF_T = 1.5            # segundo de la animación con el agarre de referencia
# por material: tinte (cloth = uniforme, gear = equipo), resolución relativa
# a la textura original (1 = 1024 px), triángulos objetivo por malla y
# rugosidad (k, objetivo): r' = r + (objetivo - r) * k
MATS = {
    "uniform": dict(tint="cloth", px=1.0, rough=(0.65, 0.93)),
    "mask": dict(tint="gear", px=0.5, rough=(0.6, 0.94)),
    "pouch": dict(tint="gear", px=0.5, tris=800, rough=(0.55, 0.92)),
    "boots": dict(tint="gear", px=0.5, tris=1200, rough=(0.3, 0.9)),
    "gloves": dict(tint="gear", px=0.5, rough=(0.5, 0.86)),
    "helmet": dict(tint="gear", px=0.5, tris=2600, rough=(0.5, 0.66)),
    "face": dict(px=0.3, tris=1000),
    "eyes": dict(px=0.15, tris=500),
    "night_vis_goggles": dict(group="nvg", px=0.4, tris=1200),
    "lambert1.003": dict(px=0.55, metal=True, tris=450, tris_rigid=2000),
    "material": dict(px=0.5, metal=True, tris=1300),
    "material_11": dict(px=0.45, metal=True, tris=750),
    "material_12": dict(px=0.55, metal=True, tris=2400),
    "material_13": dict(px=0.35, metal=True, tris=650),
    "patch": dict(tint="gear", px=0.12, velcro=True),
}
# piezas del fusil (por material): cañón y guardamanos, óptica, culata
RIFLE = {"barrel": "material_12", "optic": "material_13", "stock": "material_11"}

# postura (marco del juego: mira a -Z, derecha +X, arriba +Y)
YAW_UB, LEAN_UB = -0.42, -0.14          # tronco perfilado e inclinado al frente
# cuello adelantado (baja la cabeza a la culata); la cabeza deshace casi todo
# el giro del tronco para mirar por la óptica y se ladea hacia el arma
HEAD = dict(neck=-0.75, yaw=0.37, roll=-0.28, pitch=-0.45)
# clavículas: el hombro derecho sube y avanza para recibir la culata
CLAV = {"Right": (0.16, 0.3), "Left": (-0.32, 0.05)}      # (giro Y, giro Z)
RELIEF = (0.08, 0.40)  # distancia ojo-óptica admitida (holográfico: larga)
SPINE_SHARE = {"Spine": 0.3, "Spine1": 0.65, "Spine2": 1.0}
SHOULDER_POCKET = np.array([-0.095, 0.015, -0.05])   # culata: desde el hombro derecho
POLE = {"Left": np.array([-0.45, -0.85, 0.25]), "Right": np.array([0.8, -0.55, 0.25])}
TWIST_SPLIT = 0.5      # giro del antebrazo que se lleva el codo (el resto, la muñeca)
NVG_UP = 1.75          # visión nocturna abatida (rad); 0 = delante de los ojos

# huesos de Mixamo -> huesos del juego
def game_bone(n):
    if n in ("Hips", "rootJoint"):
        return "hips"
    if n.startswith("Spine") or n.endswith("Shoulder"):
        return "torso"
    if n in ("Neck", "Head", "HeadTop_End"):
        return "head"
    for side, s in (("Left", "L"), ("Right", "R")):
        if n.startswith(side):
            r = n[len(side):]
            if r == "Arm":
                return "arm" + s
            if r == "ForeArm" or r.startswith("Hand"):
                return "elbow" + s
            if r == "UpLeg":
                return "leg" + s
            if r in ("Leg", "Foot", "ToeBase", "Toe_End"):
                return "knee" + s
    return None


# ------------------------------------------------------------------ álgebra
def nrm(v):
    return v / max(np.linalg.norm(v), 1e-12)


def q2m(q):
    x, y, z, w = q
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                     [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                     [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])


def m2q(R):
    """matriz de rotación -> cuaternión (w, x, y, z)."""
    t = np.trace(R)
    if t > 0:
        s = math.sqrt(t + 1.0) * 2
        return np.array([0.25 * s, (R[2, 1] - R[1, 2]) / s, (R[0, 2] - R[2, 0]) / s, (R[1, 0] - R[0, 1]) / s])
    i = int(np.argmax(np.diag(R)))
    j, k = (i + 1) % 3, (i + 2) % 3
    s = math.sqrt(1.0 + R[i, i] - R[j, j] - R[k, k]) * 2
    q = np.zeros(4)
    q[0] = (R[k, j] - R[j, k]) / s
    q[1 + i] = 0.25 * s
    q[1 + j] = (R[j, i] + R[i, j]) / s
    q[1 + k] = (R[k, i] + R[i, k]) / s
    return q


def axis_angle(ax, a):
    ax = nrm(np.asarray(ax, float))
    K = np.array([[0, -ax[2], ax[1]], [ax[2], 0, -ax[0]], [-ax[1], ax[0], 0]])
    return np.eye(3) + math.sin(a) * K + (1 - math.cos(a)) * (K @ K)


def rot_between(a, b):
    a, b = nrm(a), nrm(b)
    v = np.cross(a, b)
    s, c = np.linalg.norm(v), float(np.dot(a, b))
    if s < 1e-9:
        if c > 0:
            return np.eye(3)
        p = nrm(np.cross(a, [1, 0, 0] if abs(a[0]) < 0.9 else [0, 1, 0]))
        return axis_angle(p, math.pi)
    return axis_angle(v / s, math.atan2(s, c))


def rx(a):
    return axis_angle([1, 0, 0], a)


def ry(a):
    return axis_angle([0, 1, 0], a)


def rz(a):
    return axis_angle([0, 0, 1], a)


def M4(R=None, t=None):
    m = np.eye(4)
    if R is not None:
        m[:3, :3] = R
    if t is not None:
        m[:3, 3] = t
    return m


def xform(M, P):
    return P @ M[:3, :3].T + M[:3, 3]


R180 = np.diag([-1.0, 1.0, -1.0, 1.0])    # el modelo mira a +Z; el juego, a -Z


# ------------------------------------------------------------------ esqueleto
def clean(n):
    n = re.sub(r"^mixamorig:", "", n or "")
    return re.sub(r"_\d+$", "", n)


class Rig:
    def __init__(self, g):
        self.g = g
        J = g.json
        self.N = J["nodes"]
        self.par = {c: i for i, nd in enumerate(self.N) for c in nd.get("children", [])}
        self.names = [clean(nd.get("name")) for nd in self.N]
        self.order = []
        stack = list(J["scenes"][J.get("scene", 0)]["nodes"])[::-1]
        while stack:
            i = stack.pop()
            self.order.append(i)
            stack.extend(self.N[i].get("children", [])[::-1])
        skin = J["skins"][0]
        self.joints = skin["joints"]
        self.ibm = g.accessor(skin["inverseBindMatrices"]).reshape(-1, 4, 4).transpose(0, 2, 1).astype(float)
        self.jname = [self.names[j] for j in self.joints]

    def node(self, name):
        hits = [i for i, n in enumerate(self.names) if n == name]
        if len(hits) != 1:
            raise KeyError(name)
        return hits[0]

    def _trs(self, i):
        nd = self.N[i]
        return (np.array(nd.get("translation", [0, 0, 0]), float), np.array(nd.get("rotation", [0, 0, 0, 1]), float),
                np.array(nd.get("scale", [1, 1, 1]), float))

    def locals_at(self, t=None):
        L = []
        anim = self._sample(t) if t is not None else {}
        for i, nd in enumerate(self.N):
            if "matrix" in nd and i not in anim:
                L.append(np.array(nd["matrix"], float).reshape(4, 4).T)
                continue
            tr, q, s = self._trs(i)
            a = anim.get(i, {})
            tr, q, s = a.get("translation", tr), a.get("rotation", q), a.get("scale", s)
            m = np.eye(4)
            m[:3, :3] = q2m(nrm(q)) @ np.diag(s)
            m[:3, 3] = tr
            L.append(m)
        return L

    def _sample(self, t):
        g = self.g
        out = {}
        a = g.json["animations"][0]
        for ch in a["channels"]:
            sm = a["samplers"][ch["sampler"]]
            T = g.accessor(sm["input"]).astype(float).reshape(-1)
            V = g.accessor(sm["output"]).astype(float)
            V = V.reshape(len(T), -1)
            k = int(np.clip(np.searchsorted(T, t), 1, len(T) - 1))
            f = float(np.clip((t - T[k - 1]) / max(T[k] - T[k - 1], 1e-9), 0, 1))
            v0, v1 = V[k - 1], V[k]
            if ch["target"]["path"] == "rotation" and np.dot(v0, v1) < 0:
                v1 = -v1
            out.setdefault(ch["target"]["node"], {})[ch["target"]["path"]] = v0 * (1 - f) + v1 * f
        return out

    def world(self, L):
        W = [None] * len(self.N)
        for i in self.order:
            W[i] = (W[self.par[i]] if i in self.par else R180) @ L[i]
        return W


class Pose:
    def __init__(self, rig, L):
        self.rig = rig
        self.L = [m.copy() for m in L]
        self.update()

    def update(self):
        self.W = self.rig.world(self.L)

    def j(self, name):
        return self.rig.node(name)

    def pos(self, name):
        return self.W[self.j(name)][:3, 3].copy()

    def rot(self, name):
        A = self.W[self.j(name)][:3, :3]
        return A / np.linalg.norm(A[:, 0])

    def set_rot(self, name, R):
        i = self.j(name)
        A = self.W[i][:3, :3]
        Wn = self.W[i].copy()
        Wn[:3, :3] = R * np.linalg.norm(A[:, 0])
        self.L[i] = np.linalg.inv(self.W[self.rig.par[i]]) @ Wn
        self.update()

    def skin_mats(self):
        return np.stack([self.W[j] @ self.rig.ibm[k] for k, j in enumerate(self.rig.joints)])


# ------------------------------------------------------------------ mallas
class Part:
    """una primitiva del modelo, ya en el marco del juego."""

    def __init__(self, **kw):
        self.__dict__.update(kw)


def read_parts(g, rig):
    J = g.json
    parts = []
    for i, nd in enumerate(J["nodes"]):
        if "mesh" not in nd:
            continue
        for pr in J["meshes"][nd["mesh"]]["primitives"]:
            at = pr["attributes"]
            mat = J["materials"][pr["material"]]
            p = Part(node=i, mesh=nd["mesh"], mat=mat["name"], mdef=mat,
                     P=g.accessor(at["POSITION"]).astype(float),
                     N=g.accessor(at["NORMAL"]).astype(float),
                     UV=g.accessor(at["TEXCOORD_0"]).astype(float),
                     F=g.accessor(pr["indices"]).astype(np.int64).reshape(-1, 3),
                     skinned="skin" in nd)
            if p.skinned:
                p.Jt = g.accessor(at["JOINTS_0"], normalize=False).astype(np.int64)
                p.Wt = g.accessor(at["WEIGHTS_0"]).astype(float)
                p.Wt /= np.maximum(p.Wt.sum(1, keepdims=True), 1e-9)
            parts.append(p)
    return parts


def lbs(Ms, Jt, Wt, P, N):
    P4 = np.c_[P, np.ones(len(P))]
    op = np.zeros((len(P), 3))
    on = np.zeros((len(P), 3))
    for c in range(Jt.shape[1]):
        M = Ms[Jt[:, c]]
        w = Wt[:, c:c + 1]
        op += w * np.einsum("nij,nj->ni", M[:, :3, :], P4)
        on += w * np.einsum("nij,nj->ni", M[:, :3, :3], N)
    on /= np.maximum(np.linalg.norm(on, axis=1, keepdims=True), 1e-12)
    return op, on


def fold_uv(p):
    """UV repetidas (v en 1..2): cada triángulo se lleva a [0,1] y los
    vértices compartidos entre baldosas se duplican."""
    UV, F = p.UV, p.F
    off = np.floor(UV[F].min(1) + 1e-4)                      # (m, 2) baldosa por triángulo
    if not np.any(off):
        return
    key = {}
    newF = np.empty_like(F)
    src = []
    for t in range(len(F)):
        o = (int(off[t, 0]), int(off[t, 1]))
        for c in range(3):
            v = int(F[t, c])
            k = (v, o)
            if k not in key:
                key[k] = len(src)
                src.append(k)
            newF[t, c] = key[k]
    idx = np.array([k[0] for k in src])
    sh = np.array([k[1] for k in src], float)
    for a in ("P", "N", "Jt", "Wt", "UV", "Pref", "Nref"):
        if hasattr(p, a):
            setattr(p, a, getattr(p, a)[idx])
    p.UV = p.UV - sh
    p.F = newF


# ------------------------------------------------------------------ postura
def build_pose(rig, parts):
    Lref = rig.locals_at(REF_T)
    ref = Pose(rig, Lref)
    pose = Pose(rig, Lref)
    bind = {}
    for k, j in enumerate(rig.joints):
        Bw = R180 @ np.linalg.inv(rig.ibm[k])
        A = Bw[:3, :3]
        bind[rig.names[j]] = A / np.linalg.norm(A[:, 0])
    pose.bind_head = bind["Head"]
    # tronco: giro y avance repartidos por las tres vértebras
    for n, f in SPINE_SHARE.items():
        pose.set_rot(n, ry(YAW_UB * f) @ rx(LEAN_UB * f) @ bind[n])
    pose.set_rot("Neck", ry(YAW_UB + HEAD["yaw"] * 0.5) @ rx(LEAN_UB + HEAD["neck"]) @ rz(HEAD["roll"] * 0.5)
                 @ bind["Neck"])
    pose.set_rot("Head", ry(YAW_UB + HEAD["yaw"]) @ rx(LEAN_UB + HEAD["pitch"]) @ rz(HEAD["roll"]) @ bind["Head"])
    for side, (ay, az) in CLAV.items():
        pose.set_rot(side + "Shoulder", ry(ay) @ rz(az) @ pose.rot(side + "Shoulder"))

    # ojo derecho (posado)
    eyes = next(p for p in parts if p.mat == "eyes")
    Pe, _ = lbs(pose.skin_mats(), eyes.Jt, eyes.Wt, eyes.P, eyes.N)
    E = Pe[Pe[:, 0] > np.median(Pe[:, 0])].mean(0)

    # fusil en la pose de referencia: eje del cañón, arriba (óptica) y lado
    Wref = ref.W
    rig_pts = {}
    for p in parts:
        if not p.skinned and p.mat != "patch":
            rig_pts.setdefault(p.mat, []).append(xform(Wref[p.node], p.P))
    rig_pts = {k: np.concatenate(v) for k, v in rig_pts.items()}
    bar = rig_pts[RIFLE["barrel"]]
    cb = bar.mean(0)
    b = np.linalg.svd(bar - cb, full_matrices=False)[2][0]
    stock = rig_pts[RIFLE["stock"]]
    if (cb - stock.mean(0)) @ b < 0:
        b = -b
    copt = rig_pts[RIFLE["optic"]].mean(0)
    u = nrm((copt - cb) - ((copt - cb) @ b) * b)
    s = np.cross(b, u)
    along = lambda P: (P - cb) @ b
    up = lambda P: (P - cb) @ u
    muzzle_ref = cb + b * along(bar).max()
    a_st = along(stock)
    butt_a = a_st.min()
    butt_u = up(stock[a_st < butt_a + 0.03]).mean()
    L_ob = along(copt[None])[0] - butt_a
    h_s = up(copt[None])[0]
    # postura: cañón -> -Z, óptica arriba; el ojo derecho mira por la óptica y
    # la cantonera queda en el hueco del hombro derecho
    M = np.stack([s, u, b], 1)
    Rt = np.stack([[1, 0, 0], [0, 1, 0], [0, 0, -1.0]], 1) @ M.T
    SP = pose.pos("RightArm") + SHOULDER_POCKET
    relief = E[2] + L_ob - SP[2]
    rel = float(np.clip(relief, *RELIEF))
    piv = np.array([E[0], E[1], E[2] - rel])
    D = M4(Rt, piv - Rt @ copt)
    butt = xform(D, (cb + b * butt_a + u * butt_u)[None])[0]
    lam = rig_pts.get("lambert1.003")
    if lam is not None:
        below = lam[up(lam) < -0.06]
        log("fusil (m desde la cantonera): óptica %.3f, cargador %.3f, boca %.3f" % (
            L_ob, along(below).mean() - butt_a, along(bar).max() - butt_a))
    log("ojo derecho", E.round(3), "óptica a %.3f del ojo (pedía %.3f)" % (rel, relief))
    log("cantonera", butt.round(3), "hueco del hombro", SP.round(3), "error", (butt - SP).round(3))

    # manos: el agarre de referencia viaja con el fusil; brazos por IK
    info = {}
    for side in ("Left", "Right"):
        Wt = D @ ref.W[ref.j(side + "Hand")]
        T = Wt[:3, 3].copy()
        Rtg = Wt[:3, :3] / np.linalg.norm(Wt[:3, 0])
        S = pose.pos(side + "Arm")
        E0, H0 = pose.pos(side + "ForeArm"), pose.pos(side + "Hand")
        a, bl = np.linalg.norm(E0 - S), np.linalg.norm(H0 - E0)
        reach = 0.985 * (a + bl)
        slide = 0.0
        if np.linalg.norm(T - S) > reach:
            # fuera de alcance: la mano se desliza hacia atrás por el arma
            # (+Z) lo justo: |T - S + (0,0,x)| = reach, raíz menor
            dz = T - S
            bq, cq = 2 * dz[2], dz @ dz - reach * reach
            disc = bq * bq - 4 * cq
            slide = (-bq - math.sqrt(disc)) / 2 if disc >= 0 else -dz[2]
            T = T + np.array([0, 0, slide])
        d = np.linalg.norm(T - S)
        uu = (T - S) / d
        ca = np.clip((a * a + d * d - bl * bl) / (2 * a * d), -1, 1)
        v = POLE[side] - (POLE[side] @ uu) * uu
        v = nrm(v)
        Eg = S + a * (ca * uu + math.sqrt(1 - ca * ca) * v)
        pose.set_rot(side + "Arm", rot_between(E0 - S, Eg - S) @ pose.rot(side + "Arm"))
        E1, H1 = pose.pos(side + "ForeArm"), pose.pos(side + "Hand")
        pose.set_rot(side + "ForeArm", rot_between(H1 - E1, T - E1) @ pose.rot(side + "ForeArm"))
        f = nrm(T - pose.pos(side + "ForeArm"))
        q = m2q(Rtg @ pose.rot(side + "Hand").T)
        tw = 2 * math.atan2(q[1:] @ f, q[0])
        tw = (tw + math.pi) % (2 * math.pi) - math.pi
        pose.set_rot(side + "ForeArm", axis_angle(f, tw * TWIST_SPLIT) @ pose.rot(side + "ForeArm"))
        pose.set_rot(side + "Hand", Rtg)
        err = np.linalg.norm(pose.pos(side + "Hand") - T)
        info[side] = (round(float(slide), 3), round(math.degrees(tw), 1), round(float(err), 4))
        log("brazo %s: deslizamiento %.3f, giro antebrazo %.0f°, error %.4f" % (side, slide, math.degrees(tw), err))
        # dónde queda la mano a lo largo del fusil (0 = cantonera)
        Dinv = np.linalg.inv(D)
        log("   mano %s a %.3f m de la cantonera (agarre original %.3f)" % (
            side, along(xform(Dinv, T[None]))[0] - butt_a, along(ref.pos(side + "Hand")[None])[0] - butt_a))

    hand_k = ref.pos("RightHandMiddle1")
    grip = cb + b * along(hand_k[None])[0] - u * 0.035
    rifle = dict(D=D, muzzle=xform(D, muzzle_ref[None])[0], optic=xform(D, copt[None])[0],
                 grip=xform(D, grip[None])[0])
    return ref, pose, rifle, E


def pose_parts(parts, rig, ref, pose, rifle):
    Ms = pose.skin_mats()
    Mref = ref.skin_mats()
    # vértices de referencia de la piel (para pesar los parches rígidos)
    body_ref = []
    for p in parts:
        if p.skinned:
            p.Pref, p.Nref = lbs(Mref, p.Jt, p.Wt, p.P, p.N)
            body_ref.append((p.Pref, p.Jt, p.Wt))
    allP = np.concatenate([x[0] for x in body_ref])
    allJ = np.concatenate([x[1] for x in body_ref])
    allW = np.concatenate([x[2] for x in body_ref])
    from scipy.spatial import cKDTree
    tree = cKDTree(allP)
    # delta de la referencia a la postura, por articulación
    Dj = np.stack([pose.W[j] @ np.linalg.inv(ref.W[j]) for j in rig.joints])
    for p in parts:
        if p.skinned:
            p.P, p.N = lbs(Ms, p.Jt, p.Wt, p.P, p.N)
            p.group = MATS.get(p.mat, {}).get("group", "body")
        elif p.mat == "patch":
            Pr = xform(ref.W[p.node], p.P)
            Nr = p.N @ ref.W[p.node][:3, :3].T
            _, k = tree.query(Pr)
            p.Jt, p.Wt = allJ[k], allW[k]
            p.P, p.N = lbs(Dj, p.Jt, p.Wt, Pr, Nr)
            p.group = "body"
        else:
            Wn = rifle["D"] @ ref.W[p.node]
            p.P = xform(Wn, p.P)
            p.N = p.N @ Wn[:3, :3].T
            p.N /= np.maximum(np.linalg.norm(p.N, axis=1, keepdims=True), 1e-12)
            p.group = "gun"
        if p.group == "nvg" and NVG_UP:
            stow_nvg(p, pose)
        fold_uv(p)


def stow_nvg(p, pose):
    """visión nocturna abatida hacia arriba sobre el casco (de día va así):
    giro alrededor del anclaje, el punto más alto y retrasado de la pieza,
    con los ejes de la cabeza erguida."""
    Rb = pose.rot("Head") @ pose.bind_head.T
    c = pose.pos("Head")
    q = (p.P - c) @ Rb
    piv = np.array([q[:, 0].mean(), q[:, 1].max() - 0.012, q[:, 2].max() - 0.012])
    R = rx(NVG_UP)
    q = (q - piv) @ R.T + piv
    p.P = q @ Rb.T + c
    p.N = (p.N @ Rb) @ R.T @ Rb.T


# ------------------------------------------------------------------ pesos
def remap_weights(p, rig):
    n = len(p.P)
    if p.group == "gun":
        Jt = np.zeros((n, 4), np.int64)
        Jt[:, 0] = TS.BI["gun"]
        Wt = np.zeros((n, 4))
        Wt[:, 0] = 1
        return Jt, Wt
    gb = np.array([TS.BI[game_bone(rig.jname[k]) or "hips"] for k in range(len(rig.joints))])
    acc = np.zeros((n, len(TS.BONES)))
    for c in range(p.Jt.shape[1]):
        np.add.at(acc, (np.arange(n), gb[p.Jt[:, c]]), p.Wt[:, c])
    order = np.argsort(-acc, axis=1)[:, :4]
    Wt = np.take_along_axis(acc, order, axis=1)
    Wt /= np.maximum(Wt.sum(1, keepdims=True), 1e-9)
    return order, Wt


# ------------------------------------------------------------------ texturas
def srgb2lin(x):
    return np.where(x <= 0.04045, x / 12.92, ((x + 0.055) / 1.055) ** 2.4)


def tex_image(g, ref, mode):
    if ref is None:
        return None
    src = g.json["textures"][ref["index"]]["source"]
    raw, _ = g.image_bytes(src)
    return Image.open(io.BytesIO(raw)).convert("RGB")


def velcro(w, h, seed=3):
    rng = np.random.default_rng(seed)
    n = ndimage.gaussian_filter(rng.random((h, w)), 0.8)
    n = (n - n.mean()) / (n.std() + 1e-9)
    alb = np.clip(0.6 + 0.06 * n, 0, 1)
    edge = np.zeros((h, w))
    edge[:2, :] = edge[-2:, :] = edge[:, :2] = edge[:, -2:] = 1
    alb = alb * (1 - 0.35 * edge)
    return np.repeat(alb[..., None], 3, -1), np.full((h, w), 0.95)


def pack_rects(sizes, W):
    """estanterías: sizes [(w, h)] -> posiciones o None si no caben."""
    order = sorted(range(len(sizes)), key=lambda i: -sizes[i][1])
    pos = [None] * len(sizes)
    x = y = sh = 0
    for i in order:
        w, h = sizes[i]
        if x + w > W:
            x, y, sh = 0, y + sh, 0
        if y + h > W or w > W:
            return None
        pos[i] = (x, y)
        x += w
        sh = max(sh, h)
    return pos


def build_atlas(g, parts):
    """junta las texturas de los materiales usados en un atlas ATLAS²."""
    mats = {}
    for p in parts:
        mats.setdefault(p.mat, []).append(p)
    info = {}
    for name, ps in mats.items():
        cfg = MATS.get(name, {})
        mt = ps[0].mdef
        pb = mt.get("pbrMetallicRoughness", {})
        base = tex_image(g, pb.get("baseColorTexture"), "base")
        tw, th = base.size if base else (256, 128)
        uv = np.concatenate([q.UV[q.F].reshape(-1, 2) for q in ps])
        lo = np.clip(np.floor(uv.min(0) * [tw, th]) - 6, 0, None).astype(int)
        hi = np.minimum(np.ceil(uv.max(0) * [tw, th]) + 6, [tw, th]).astype(int)
        info[name] = dict(cfg=cfg, mt=mt, pb=pb, base=base, tw=tw, th=th, lo=lo, hi=hi, parts=ps)
    scale = 1.0
    G = 8   # margen entre ranuras
    while True:
        sizes = []
        for name, d in info.items():
            k = d["cfg"].get("px", 0.5) * scale * (1024.0 / max(d["tw"], d["th"]))
            cw, ch = d["hi"] - d["lo"]
            if d["cfg"].get("velcro"):
                cw, ch = 512, 256
            sizes.append((int(max(16, round(cw * k / 4) * 4)) + G, int(max(16, round(ch * k / 4) * 4)) + G))
        pos = pack_rects(sizes, ATLAS)
        if pos:
            break
        scale *= 0.94
    log("atlas %d px: escala %.2f, %d materiales" % (ATLAS, scale, len(info)))
    alb = np.zeros((ATLAS, ATLAS, 3))
    nm = np.zeros((ATLAS, ATLAS, 3))
    nm[..., 2] = 1.0
    orm = np.zeros((ATLAS, ATLAS, 3))
    orm[..., 0] = 1
    covered = Image.new("L", (ATLAS, ATLAS), 0)
    cdraw = ImageDraw.Draw(covered)
    for (name, d), (sw, sh), (x0, y0) in zip(info.items(), sizes, pos):
        cfg = d["cfg"]
        sw -= G
        sh -= G
        x0 += G // 2
        y0 += G // 2
        lo, hi = d["lo"], d["hi"]
        box = (int(lo[0]), int(lo[1]), int(hi[0]), int(hi[1]))
        rs = lambda im: np.asarray(im.crop(box).resize((sw, sh), Image.LANCZOS)).astype(float) / 255.0
        pb, mt = d["pb"], d["mt"]
        f = pb.get("baseColorFactor", [1, 1, 1, 1])
        if cfg.get("velcro"):
            a, r = velcro(sw, sh)
            n = np.zeros((sh, sw, 3)); n[..., 2] = 1
            met = np.zeros((sh, sw))
        else:
            a = srgb2lin(rs(d["base"])) * np.array(f[:3])
            mr = tex_image(g, pb.get("metallicRoughnessTexture"), "mr")
            if mr is not None:
                mra = rs(mr)
                r = mra[..., 1] * pb.get("roughnessFactor", 1.0)
                met = mra[..., 2] * pb.get("metallicFactor", 1.0)
            else:
                r = np.full((sh, sw), pb.get("roughnessFactor", 1.0))
                met = np.full((sh, sw), pb.get("metallicFactor", 1.0))
            ntex = tex_image(g, mt.get("normalTexture"), "n")
            n = rs(ntex) * 2 - 1 if ntex is not None else np.dstack([np.zeros((sh, sw))] * 2 + [np.ones((sh, sw))])
        if "rough" in cfg:
            k, tgt = cfg["rough"]
            r = r + (tgt - r) * k
        tint = cfg.get("tint")
        code = np.full((sh, sw), {"cloth": 2.0, "gear": 1.0}.get(tint, 0.0))
        if cfg.get("metal"):
            # el metal del arma pasa a dieléctrico oscurecido: con su albedo
            # de metal (gris claro) el cargador salía blanco reflejando el
            # cielo, y el código 3 junto al 0 dejaba bordes teñidos
            mk = np.clip((met - 0.35) / 0.3, 0, 1)
            a = a * (1 - 0.72 * mk)[..., None]
            r = r * (1 - 0.15 * mk)
        if tint and not cfg.get("velcro"):
            # zona teñible: gris con el detalle en luminancia, media 0.6 (el
            # tinte del kit pone el color); la media sale de los texeles usados
            L = a @ np.array([0.2126, 0.7152, 0.0722])
            used = Image.new("L", (sw, sh), 0)
            ud = ImageDraw.Draw(used)
            for q in d["parts"]:
                T = (q.UV[q.F] * [d["tw"], d["th"]] - lo) * [sw / (hi[0] - lo[0]), sh / (hi[1] - lo[1])]
                for tri in T:
                    ud.polygon([tuple(v) for v in tri], fill=255)
            um = np.asarray(used) > 0
            mean = L[um].mean() if um.any() else L.mean()
            a = np.repeat(np.clip(L * (0.6 / max(mean, 1e-4)), 0, 1)[..., None], 3, -1)
        alb[y0:y0 + sh, x0:x0 + sw] = a
        nm[y0:y0 + sh, x0:x0 + sw] = n
        orm[y0:y0 + sh, x0:x0 + sw] = np.stack([np.ones((sh, sw)), np.clip(r, 0.04, 1), code / 3.0], -1)
        # UV al atlas
        for q in d["parts"]:
            px = (q.UV * [d["tw"], d["th"]] - lo) * [sw / (hi[0] - lo[0]), sh / (hi[1] - lo[1])] + [x0, y0]
            q.UVa = px / ATLAS
            for tri in px[q.F]:
                cdraw.polygon([tuple(v) for v in tri], fill=255)
        d["slot"] = (x0, y0, sw, sh)
    mask = np.asarray(covered) > 0
    mask = ndimage.binary_dilation(mask, iterations=2)
    return alb, nm, orm, mask, info


# ------------------------------------------------------------------ AO
def surface_points(P, F, step=0.005):
    A, B, C = P[F[:, 0]], P[F[:, 1]], P[F[:, 2]]
    e = np.maximum.reduce([np.linalg.norm(B - A, axis=1), np.linalg.norm(C - B, axis=1), np.linalg.norm(A - C, axis=1)])
    nn = np.clip(np.ceil(e / step), 1, 40).astype(int)
    out = [A, B, C]
    for n in np.unique(nn):
        sel = nn == n
        i, j = np.meshgrid(np.arange(n + 1), np.arange(n + 1))
        m = (i + j) <= n
        l1, l2 = i[m] / n, j[m] / n
        l0 = 1 - l1 - l2
        out.append((A[sel, None] * l0[:, None] + B[sel, None] * l1[:, None] + C[sel, None] * l2[:, None]).reshape(-1, 3))
    return np.concatenate(out)


def raster_texels(UVa, P, N, F, res):
    """posición y normal por texel (a resolución res) de los triángulos."""
    U = UVa * res
    out_xy, out_p, out_n = [], [], []
    for t in range(len(F)):
        a, b, c = F[t]
        A, B, C = U[a], U[b], U[c]
        x0 = max(int(math.floor(min(A[0], B[0], C[0]))), 0)
        x1 = min(int(math.ceil(max(A[0], B[0], C[0]))), res - 1)
        y0 = max(int(math.floor(min(A[1], B[1], C[1]))), 0)
        y1 = min(int(math.ceil(max(A[1], B[1], C[1]))), res - 1)
        if x1 < x0 or y1 < y0:
            continue
        v0, v1 = B - A, C - A
        den = v0[0] * v1[1] - v1[0] * v0[1]
        if abs(den) < 1e-12:
            continue
        xs, ys = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
        px, py = xs - A[0], ys - A[1]
        l1 = (px * v1[1] - v1[0] * py) / den
        l2 = (v0[0] * py - px * v0[1]) / den
        l0 = 1 - l1 - l2
        m = (l0 >= -0.02) & (l1 >= -0.02) & (l2 >= -0.02)
        if not m.any():
            continue
        L = np.stack([l0[m], l1[m], l2[m]], 1)
        out_xy.append(np.stack([xs[m] - 0.5, ys[m] - 0.5], 1).astype(int))
        out_p.append(L @ np.stack([P[a], P[b], P[c]]))
        out_n.append(L @ np.stack([N[a], N[b], N[c]]))
    xy = np.concatenate(out_xy)
    Nn = np.concatenate(out_n)
    return xy, np.concatenate(out_p), Nn / np.maximum(np.linalg.norm(Nn, axis=1, keepdims=True), 1e-9)


def bake_ao(meshes):
    res = ATLAS // 4
    allP = np.concatenate([surface_points(m["P"], m["F"]) for m in meshes.values()])
    occ = TS.Occ(allP, vs=0.006)
    log("AO: rejilla", tuple(occ.dims), "puntos", len(allP))
    dirs = TS.hemi_dirs(18)
    steps = np.array([0.0, 0.007, 0.015, 0.025, 0.038, 0.055, 0.078, 0.11, 0.15, 0.2])
    acc = np.zeros((res, res))
    cnt = np.zeros((res, res))
    for name, m in meshes.items():
        xy, Pt, Nt = raster_texels(m["UV"], m["P"], m["N"], m["F"], res)
        ao = TS.bake_ao(Pt, Nt, occ, dirs, steps)
        np.add.at(acc, (xy[:, 1], xy[:, 0]), ao)
        np.add.at(cnt, (xy[:, 1], xy[:, 0]), 1)
        log("AO", name, len(xy), "texeles")
    have = cnt > 0
    ao = np.where(have, acc / np.maximum(cnt, 1), 1.0)
    ao = TS.dilate(ao, have)
    ao = ndimage.gaussian_filter(ao, 0.6)
    return np.clip(ndimage.zoom(ao, ATLAS / res, order=1), 0.15, 1.0)


# ------------------------------------------------------------------ cajas
def box_along(a, b, r, bone, J, extra=0.0):
    a, b = np.asarray(a, float), np.asarray(b, float)
    d = b - a
    L = float(np.linalg.norm(d)) + extra
    c = (a + b) / 2 - J[bone]
    y = nrm(d)
    x = nrm(np.cross(y, np.array([0, 0, 1.0]) if abs(y[2]) < 0.9 else np.array([1.0, 0, 0])))
    z = np.cross(x, y)
    q = m2q(np.stack([x, y, z], 1))
    return {"bone": bone, "c": c.round(4).tolist(), "s": [2 * r, round(L, 4), 2 * r],
            "q": [round(float(q[1]), 5), round(float(q[2]), 5), round(float(q[3]), 5), round(float(q[0]), 5)]}


# ------------------------------------------------------------------ main
def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__ or "uso: tools_import_soldier.py modelo.glb")
    g = GLB(sys.argv[1])
    rig = Rig(g)
    parts = read_parts(g, rig)
    log("modelo:", len(parts), "primitivas,", sum(len(p.F) for p in parts), "triángulos,", len(rig.joints), "articulaciones")
    ref, pose, rifle, eye = build_pose(rig, parts)
    pose_parts(parts, rig, ref, pose, rifle)

    # huesos del juego en la postura
    pj = lambda n: pose.pos(n)
    JJ = {"hips": pj("Hips"), "torso": pj("Spine"), "head": pj("Neck"),
          "armL": pj("LeftArm"), "elbowL": pj("LeftForeArm"), "armR": pj("RightArm"), "elbowR": pj("RightForeArm"),
          "legL": pj("LeftUpLeg"), "kneeL": pj("LeftLeg"), "legR": pj("RightUpLeg"), "kneeR": pj("RightLeg"),
          "gun": rifle["grip"]}

    # reducción por malla
    for p in parts:
        p.Jg, p.Wg = remap_weights(p, rig)
        cfg = MATS.get(p.mat, {})
        tgt = cfg.get("tris_rigid" if p.group == "gun" and "tris_rigid" in cfg else "tris")
        n0 = len(p.F)
        if tgt and n0 > tgt and not FAST:
            p.F = simplify(p.P, p.F, np.concatenate([p.N, p.UV * 4.0], 1), target_tris=tgt)
            log("  %-18s %6d -> %6d" % (p.mat, n0, len(p.F)))
        used = np.unique(p.F)
        remap = -np.ones(len(p.P), np.int64)
        remap[used] = np.arange(len(used))
        for a in ("P", "N", "UV", "Jg", "Wg"):
            setattr(p, a, getattr(p, a)[used])
        p.F = remap[p.F]

    alb, nm, orm, mask, ainfo = build_atlas(g, parts)
    groups = {}
    for p in parts:
        groups.setdefault(p.group, []).append(p)
    meshes = {}
    for gname, ps in groups.items():
        off = 0
        cat = {k: [] for k in ("P", "N", "UV", "J", "W", "F")}
        for p in ps:
            cat["P"].append(p.P); cat["N"].append(p.N); cat["UV"].append(p.UVa)
            cat["J"].append(p.Jg); cat["W"].append(p.Wg); cat["F"].append(p.F + off)
            off += len(p.P)
        meshes[gname] = {k: np.concatenate(v) for k, v in cat.items()}
    log("triángulos", {k: len(m["F"]) for k, m in meshes.items()})

    if not FAST:
        ao = bake_ao(meshes)
        orm[..., 0] = np.where(mask, ao, 1.0)
        alb = alb * (0.55 + 0.45 * orm[..., :1])
    alb, nm, orm = (TS.dilate(x, mask) for x in (alb, nm, orm))
    nm = nm * 0.5 + 0.5
    images = [(TS.img_bytes(alb, "jpeg", linear=False, q=90), "image/jpeg"),
              (TS.img_bytes(orm, "png"), "image/png"),
              (TS.img_bytes(nm, "jpeg", q=94), "image/jpeg")]

    # cajas de impacto, boca, óptica
    up = np.array([0, 1.0, 0])
    head_c = (pj("Head") + pj("HeadTop_End")) / 2
    hit = [
        {"part": "head", **box_along(head_c - up * 0.135, head_c + up * 0.14, 0.125, "head", JJ)},
        {"part": "body", **box_along(pj("Spine1") - up * 0.12, pj("Neck") + up * 0.02, 0.2, "torso", JJ)},
        {"part": "body", **box_along(pj("Hips") - up * 0.1, pj("Spine") + up * 0.04, 0.18, "hips", JJ)},
    ]
    for s, side in (("L", "Left"), ("R", "Right")):
        hit.append({"part": "limb", **box_along(pj(side + "Arm"), pj(side + "ForeArm"), 0.062, "arm" + s, JJ)})
        hit.append({"part": "limb", **box_along(pj(side + "ForeArm"), pj(side + "Hand"), 0.052, "elbow" + s, JJ, 0.06)})
        hit.append({"part": "limb", **box_along(pj(side + "UpLeg"), pj(side + "Leg"), 0.085, "leg" + s, JJ)})
        hit.append({"part": "limb", **box_along(pj(side + "Leg"), pj(side + "Foot") - up * 0.1, 0.065, "knee" + s, JJ)})
    meta = {"shotter": 3, "photo": True, "credits": CREDITS,
            "heads": {"mask": "nvg", "goggles": None},
            "guns": {"carbine": "m4", "dmr": "m4", "smg": "m4", "shotgun": "m4"},
            "muzzle": {"m4": rifle["muzzle"].round(4).tolist()},
            "optic": {"m4": rifle["optic"].round(4).tolist()},
            "hit": hit, "eye": eye.round(4).tolist()}
    names = {"body": "sold_body", "nvg": "sold_nvg", "gun": "sold_gun_m4"}
    out_meshes = [(names[k], m["P"], m["N"], m["UV"], m["J"], m["W"], m["F"]) for k, m in meshes.items()]
    TS.J = JJ
    size = TS.write_glb(OUT, out_meshes, images, meta)
    log("GLB", OUT, "%.2f MB" % (size / 1e6))


if __name__ == "__main__":
    main()
