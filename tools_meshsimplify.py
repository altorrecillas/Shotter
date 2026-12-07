# Simplificador de mallas en Python puro (numpy), para reducir modelos
# importados sin herramientas externas.
#
# Método: colapso de semiaristas u→v guiado por cuádricas de error
# (Garland-Heckbert), como meshoptimizer. El vértice u se funde con un
# vecino v que ya existe, así que los atributos del vértice que queda
# (normales, UV, pesos y articulaciones del esqueleto) siguen siendo
# válidos sin interpolar nada.
#
# Restricciones para no estropear el modelo:
#   - costuras (un mismo punto con varios juegos de atributos: UV, normales
#     duras) y bordes abiertos solo colapsan a lo largo de sí mismos, y
#     llevan planos de restricción que penalizan salirse de su línea;
#   - aristas no variedad: vértices bloqueados;
#   - condición de enlace (la topología no cambia) y sin triángulos
#     volteados ni degenerados.
#
# Uso:  keep = simplify(P, F, A, target_tris)
#   P (n,3) posiciones por vértice, F (m,3) índices, A (n,k) atributos que
#   distinguen vértices en una costura (UV, normal...). Devuelve los
#   triángulos que quedan (índices a los mismos vértices de entrada).
import heapq
import numpy as np


def _plane_quadric(p0, p1, p2):
    n = np.cross(p1 - p0, p2 - p0)
    a = np.linalg.norm(n)
    if a < 1e-20:
        return np.zeros((4, 4)), 0.0
    n = n / a
    d = -np.dot(n, p0)
    q = np.array([n[0], n[1], n[2], d])
    return np.outer(q, q) * (a * 0.5), a * 0.5


def simplify(P, F, A=None, target_tris=None, ratio=0.5, max_error=None,
             seam_weight=4.0, border_weight=4.0, min_dot=0.2, log=None):
    P = np.asarray(P, np.float64)
    F = np.asarray(F, np.int64).reshape(-1, 3)
    n = len(P)
    if target_tris is None:
        target_tris = int(len(F) * ratio)
    # --- puntos: vértices con la misma posición (los de una costura)
    key = np.round(P / 1e-7).astype(np.int64)
    _, pid = np.unique(key, axis=0, return_inverse=True)
    pid = pid.reshape(-1)
    npnt = int(pid.max()) + 1
    X = np.zeros((npnt, 3))
    X[pid] = P
    # atributos por vértice para saber si dos vértices de un punto son el mismo «juego»
    if A is None:
        A = np.zeros((n, 1))
    A = np.asarray(A, np.float64).reshape(n, -1)
    akey = np.round(A / 1e-5).astype(np.int64)
    # vértices duplicados exactos (misma posición y atributos): se unifican
    full = np.concatenate([key, akey], 1)
    _, wid = np.unique(full, axis=0, return_inverse=True)
    wid = wid.reshape(-1)
    rep = np.zeros(int(wid.max()) + 1, np.int64)
    rep[wid] = np.arange(n)   # un vértice representante por «cuña»
    tri = rep[wid[F]]         # triángulos en vértices representantes
    tp = pid[tri]
    good = (tp[:, 0] != tp[:, 1]) & (tp[:, 1] != tp[:, 2]) & (tp[:, 0] != tp[:, 2])
    tri = tri[good]
    T = [list(t) for t in tri]            # triángulos vivos (índices de vértice)
    alive = [True] * len(T)
    ntri = len(T)
    vt = [set() for _ in range(npnt)]     # punto -> triángulos
    for i, t in enumerate(T):
        for w in t:
            vt[pid[w]].add(i)

    def tpts(i):
        t = T[i]
        return pid[t[0]], pid[t[1]], pid[t[2]]

    # --- aristas: bordes, costuras y no variedad
    ecount = {}
    ewedge = {}
    for i in range(ntri):
        a, b, c = tpts(i)
        t = T[i]
        for (u, v, wu, wv) in ((a, b, t[0], t[1]), (b, c, t[1], t[2]), (c, a, t[2], t[0])):
            k = (u, v) if u < v else (v, u)
            ecount[k] = ecount.get(k, 0) + 1
            pair = (wu, wv) if u < v else (wv, wu)
            ewedge.setdefault(k, set()).add(pair)
    locked = np.zeros(npnt, bool)
    border = np.zeros(npnt, bool)
    border_e = set()
    seam_e = set()
    for k, c in ecount.items():
        if c == 1:
            border[k[0]] = border[k[1]] = True
            border_e.add(k)
        elif c > 2:
            locked[k[0]] = locked[k[1]] = True
        elif len(ewedge[k]) > 1:
            seam_e.add(k)
    nwedge = np.zeros(npnt, np.int64)
    for p in range(npnt):
        nwedge[p] = len({w for i in vt[p] for w in T[i] if pid[w] == p})
    seam = nwedge > 1
    # puntos en costura y borde a la vez, o con más de dos cuñas: fijos
    locked |= seam & border
    locked |= nwedge > 2

    # --- cuádricas
    Q = np.zeros((npnt, 4, 4))
    for i in range(ntri):
        a, b, c = tpts(i)
        q, _ = _plane_quadric(X[a], X[b], X[c])
        Q[a] += q; Q[b] += q; Q[c] += q
    # planos de restricción en bordes y costuras: perpendiculares a la cara
    for k in border_e | seam_e:
        u, v = k
        w = border_weight if k in border_e else seam_weight
        e = X[v] - X[u]
        L = np.linalg.norm(e)
        if L < 1e-12:
            continue
        for i in vt[u] & vt[v]:
            a, b, c = tpts(i)
            fn = np.cross(X[b] - X[a], X[c] - X[a])
            nn = np.cross(e, fn)
            nl = np.linalg.norm(nn)
            if nl < 1e-20:
                continue
            nn /= nl
            q = np.array([nn[0], nn[1], nn[2], -np.dot(nn, X[u])])
            qq = np.outer(q, q) * (w * L * L)
            Q[u] += qq; Q[v] += qq

    def neighbors(p):
        s = set()
        for i in vt[p]:
            for q in tpts(i):
                if q != p:
                    s.add(q)
        return s

    def wedge_map(u, v):
        """cuña de u -> cuña de v según los triángulos de la arista (u,v)."""
        m = {}
        for i in vt[u] & vt[v]:
            t = T[i]
            wu = next(w for w in t if pid[w] == u)
            wv = next(w for w in t if pid[w] == v)
            if m.get(wu, wv) != wv:
                return None
            m[wu] = wv
        return m

    def allowed(u, v):
        if locked[u]:
            return None
        k = (u, v) if u < v else (v, u)
        if border[u] and k not in border_e:
            return None
        if seam[u] and k not in seam_e:
            return None
        if k in border_e and not border[v]:
            return None
        m = wedge_map(u, v)
        if not m:
            return None
        for i in vt[u]:
            wu = next(w for w in T[i] if pid[w] == u)
            if wu not in m:
                return None
        # condición de enlace: los vecinos comunes son solo los opuestos
        shared = vt[u] & vt[v]
        opp = set()
        for i in shared:
            for q in tpts(i):
                if q != u and q != v:
                    opp.add(q)
        if neighbors(u) & neighbors(v) != opp:
            return None
        # sin volteos ni degenerados
        for i in vt[u] - shared:
            a, b, c = tpts(i)
            p0, p1, p2 = X[a], X[b], X[c]
            n0 = np.cross(p1 - p0, p2 - p0)
            pts = [X[v] if q == u else X[q] for q in (a, b, c)]
            n1 = np.cross(pts[1] - pts[0], pts[2] - pts[0])
            l0, l1 = np.linalg.norm(n0), np.linalg.norm(n1)
            if l1 < 1e-14 or np.dot(n0, n1) < min_dot * l0 * l1:
                return None
        return m

    def cost(u, v):
        h = np.array([X[v][0], X[v][1], X[v][2], 1.0])
        return float(h @ Q[u] @ h)

    ver = np.zeros(npnt, np.int64)
    heap = []

    def push_edge(u, v):
        if not locked[u]:
            heapq.heappush(heap, (cost(u, v), u, v, ver[u], ver[v]))
        if not locked[v]:
            heapq.heappush(heap, (cost(v, u), v, u, ver[v], ver[u]))

    for (u, v) in ecount.keys():
        push_edge(u, v)
    dead = np.zeros(npnt, bool)
    collapses = 0
    while ntri > target_tris and heap:
        c, u, v, vu, vv = heapq.heappop(heap)
        if dead[u] or dead[v] or ver[u] != vu or ver[v] != vv:
            continue
        if max_error is not None and c > max_error:
            break
        m = allowed(u, v)
        if m is None:
            continue
        shared = vt[u] & vt[v]
        # las aristas de borde/costura de u pasan a v
        for x in neighbors(u):
            if x == v:
                continue
            ko = (u, x) if u < x else (x, u)
            kn = (v, x) if v < x else (x, v)
            if ko in border_e:
                border_e.add(kn)
            if ko in seam_e:
                seam_e.add(kn)
        for i in shared:
            alive[i] = False
            ntri -= 1
            for q in tpts(i):
                if q != u:
                    vt[q].discard(i)
        for i in vt[u] - shared:
            t = T[i]
            for j in range(3):
                if pid[t[j]] == u:
                    t[j] = m[t[j]]
            vt[v].add(i)
        vt[u] = set()
        dead[u] = True
        Q[v] += Q[u]
        # solo cambian la cuádrica y el entorno de v: sus aristas se recalculan
        # (las de los vecinos con terceros siguen valiendo; su validez
        # geométrica se comprueba al sacarlas de la cola)
        ver[v] += 1
        for q in neighbors(v):
            push_edge(v, q)
        collapses += 1
        if log and collapses % 5000 == 0:
            log("  simplificando: %d triángulos" % ntri)
    out = np.array([T[i] for i in range(len(T)) if alive[i]], np.int64).reshape(-1, 3)
    return out
