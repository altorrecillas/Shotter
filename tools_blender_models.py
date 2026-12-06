# Modelos 3D heroicos de SHOTTER, generados con Blender (headless).
# Uso: blender --background --python tools_blender_models.py
# Exporta GLB a assets/ y previsualizaciones PNG a $SHOTTER_MODEL_SHOTS.
import bpy, math, os, sys
# Blender de Debian excluye el user-site; el exportador glTF necesita numpy
for p in (os.path.expanduser("~/.local/lib/python3.13/site-packages"),
          os.path.expanduser("~/.local/lib/python3.12/site-packages")):
    if os.path.isdir(p) and p not in sys.path:
        sys.path.insert(0, p)
from math import radians, sin, cos
from mathutils import Vector
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.join(HERE, "assets")
SHOT_DIR = os.environ.get("SHOTTER_MODEL_SHOTS", "/tmp/opencode/shotter_models")
os.makedirs(OUT_DIR, exist_ok=True)
os.makedirs(SHOT_DIR, exist_ok=True)

# ---------------------------------------------------------------- utilidades
def clear_scene():
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete()
    for block in (bpy.data.meshes, bpy.data.cameras, bpy.data.lights):
        for b in list(block):
            if b.users == 0:
                block.remove(b)

def mat(name, color, metallic=0.0, roughness=0.5, alpha=1.0, tex=None):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if tex is not None:
        # la textura multiplica por el color del material: el juego puede
        # seguir tiñendo "cloth" sin perder el detalle del tejido
        node = m.node_tree.nodes.new("ShaderNodeTexImage")
        node.image = tex
        m.node_tree.links.new(node.outputs["Color"], bsdf.inputs["Base Color"])
    if alpha < 1.0:
        bsdf.inputs["Alpha"].default_value = alpha
        try:
            m.surface_render_method = "BLENDED"
        except Exception:
            try:
                m.blend_method = "BLEND"
            except Exception:
                pass
    return m

MATS = {
    "gunmetal": mat("gunmetal", (0.235, 0.26, 0.30), 0.75, 0.38),
    "dark":     mat("dark",     (0.13, 0.145, 0.17), 0.55, 0.48),
    "black":    mat("black",    (0.06, 0.065, 0.07), 0.10, 0.75),
    "tan":      mat("tan",      (0.52, 0.44, 0.30), 0.10, 0.62),
    "wood":     mat("wood",     (0.38, 0.24, 0.11), 0.05, 0.50),
    "olive":    mat("olive",    (0.22, 0.27, 0.17), 0.35, 0.55),
    "brass":    mat("brass",    (0.72, 0.55, 0.22), 0.90, 0.30),
    "red":      mat("red",      (0.72, 0.08, 0.08), 0.05, 0.45),
    "white":    mat("white",    (0.85, 0.85, 0.82), 0.02, 0.40),
    "yellow":   mat("yellow",   (0.78, 0.62, 0.15), 0.10, 0.55),
    "lens":     mat("lens",     (0.05, 0.10, 0.16), 0.20, 0.24),
    # cristal transparente de las mirillas: al apuntar se ve el objetivo a través
    "rdglass":  mat("rdglass",  (0.75, 0.85, 0.95), 0.0, 0.05, alpha=0.06),
}

def box(name, size, loc, m, rot=(0, 0, 0), bevel=0.004):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc, rotation=rot)
    o = bpy.context.active_object
    o.name = name
    # un cube de size=1 tiene semieje 0.5: para obtener semieje size/2
    # la escala debe ser 'size' (no size/2)
    o.scale = size
    bpy.ops.object.transform_apply(scale=True)
    o.data.materials.append(m)
    if bevel > 0:
        b = o.modifiers.new("bev", "BEVEL")
        b.width = bevel
        b.segments = 2
        b.limit_method = "ANGLE"
        b.angle_limit = radians(50)
    return o

def cyl(name, r, depth, loc, m, rot=(0, 0, 0), verts=16, bevel=0.002):
    bpy.ops.mesh.primitive_cylinder_add(radius=r, depth=depth, vertices=verts,
                                        location=loc, rotation=rot)
    o = bpy.context.active_object
    o.name = name
    o.data.materials.append(m)
    if bevel > 0:
        b = o.modifiers.new("bev", "BEVEL")
        b.width = bevel
        b.segments = 2
        b.limit_method = "ANGLE"
        b.angle_limit = radians(50)
    return o

def torus(name, r, minor, loc, m, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_torus_add(major_radius=r, minor_radius=minor,
                                     location=loc, rotation=rot,
                                     major_segments=20, minor_segments=8)
    o = bpy.context.active_object
    o.name = name
    o.data.materials.append(m)
    return o

def sphere(name, r, loc, m, scale=(1, 1, 1)):
    bpy.ops.mesh.primitive_uv_sphere_add(radius=r, location=loc, segments=20, ring_count=14)
    o = bpy.context.active_object
    o.name = name
    o.scale = scale
    bpy.ops.object.transform_apply(scale=True)
    o.data.materials.append(m)
    bpy.ops.object.shade_smooth()
    return o

def join(objs, name):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    objs[0].name = name
    return objs[0]

# ---------------------------------------------------------------- texturas
def tex_image(name, size, fn):
    """Textura procedural con numpy: fn(X, Y) -> array RGB, coords 0..1."""
    img = bpy.data.images.new(name, size, size, alpha=False)
    xs = (np.arange(size) + 0.5) / size
    X, Y = np.meshgrid(xs, xs)
    rgb = np.clip(np.asarray(fn(X, Y), dtype=np.float32), 0, 1)
    px = np.dstack([rgb, np.ones((size, size, 1), np.float32)])
    img.pixels.foreach_set(px.ravel())
    img.pack()
    return img

def _tile_noise(n, cells):
    """ruido de celdas tileado exactamente a n×n (mayor divisor de n ≤ cells)."""
    k = max(2, min(d for d in range(2, cells + 1) if n % d == 0))
    r = n // k
    return np.kron(np.random.random((k, k)), np.ones((r, r)))

def _fabric_tex(X, Y):
    """tejido de uniforme: trama fina a taquín + grano de fibra + manchas."""
    TAU = 2 * math.pi
    n = X.shape[0]
    weave = 0.5 + 0.5 * np.sin(X * TAU * 88) * np.sin(Y * TAU * 88)
    grain = np.random.random(X.shape)
    blotch = _tile_noise(n, 16)
    v = 0.82 + 0.09 * (weave - 0.5) + 0.10 * (grain - 0.5)
    v -= np.clip(blotch - 0.70, 0, 1) * 0.38
    return np.dstack([v, v, v])

def _nylon_tex(X, Y):
    """nylon del portaplacas:costillas horizontales + grano."""
    TAU = 2 * math.pi
    rib = 0.5 + 0.5 * np.sin(Y * TAU * 130)
    grain = np.random.random(X.shape)
    v = 0.84 + 0.07 * (rib - 0.5) + 0.09 * (grain - 0.5)
    return np.dstack([v, v, v])

def _skin_tex(X, Y):
    """piel: motas suaves y poro fino (casi blanca: la tiñe el material)."""
    n = X.shape[0]
    mottle = _tile_noise(n, 6)
    grain = np.random.random(X.shape)
    v = 0.90 + 0.06 * (mottle - 0.5) + 0.05 * (grain - 0.5)
    return np.dstack([v, v, v])
# ---------------------------------------------------------------- exportar
def export_glb(objs, filename):
    # Convención del juego: cañón hacia -Z, +Y arriba. Blender es Z-up,
    # el exportador (yup) mapea Z->Y; rotamos el root +90° en X para que
    # -Z de Blender (frente del arma) quede hacia -Z de glTF.
    for o in objs:
        o.rotation_euler = (radians(90), 0, 0)
    bpy.ops.object.select_all(action="DESELECT")
    sel = []
    for o in objs:
        sel.append(o)
        sel.extend(o.children_recursive)
    for o in sel:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    path = os.path.join(OUT_DIR, filename)
    bpy.ops.export_scene.gltf(filepath=path, export_format="GLB",
                              use_selection=True, export_apply=True, export_yup=True)
    print("export", filename, os.path.getsize(path), "bytes")

def preview(name, objs, dist=1.1, angle=35):
    """Render de comprobacion con luz de estudio sencilla."""
    clear_helpers()
    scene = bpy.context.scene
    cam_data = bpy.data.cameras.new("cam"); cam = bpy.data.objects.new("cam", cam_data)
    scene.collection.objects.link(cam)
    scene.camera = cam
    key = bpy.data.lights.new("key", "AREA"); key.energy = 350; key.size = 2
    ko = bpy.data.objects.new("key", key); scene.collection.objects.link(ko)
    fill = bpy.data.lights.new("fill", "AREA"); fill.energy = 120; fill.size = 3
    fo = bpy.data.objects.new("fill", fill); scene.collection.objects.link(fo)
    rim = bpy.data.lights.new("rim", "SPOT"); rim.energy = 250
    ro = bpy.data.objects.new("rim", rim); scene.collection.objects.link(ro)

    # centro y tamano del conjunto
    lo = Vector((1e9, 1e9, 1e9)); hi = Vector((-1e9, -1e9, -1e9))
    for o in objs:
        for c in o.bound_box:
            w = o.matrix_world @ Vector(c)
            lo.x, lo.y, lo.z = min(lo.x, w.x), min(lo.y, w.y), min(lo.z, w.z)
            hi.x, hi.y, hi.z = max(hi.x, w.x), max(hi.y, w.y), max(hi.z, w.z)
    center = (lo + hi) / 2
    size = max((hi - lo).length, 0.2)
    a = radians(angle)
    cam.location = center + Vector((sin(a) * dist * size, dist * size * 0.45, cos(a) * dist * size))
    d = center - cam.location
    cam.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
    ko.location = center + Vector((0.6, 0.9, 0.8)) * size
    fo.location = center + Vector((-0.9, 0.3, 0.3)) * size
    ro.location = center + Vector((0.2, -1.0, 0.5)) * size
    d = center - ro.location
    ro.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()

    world = scene.world or bpy.data.worlds.new("w")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs[0].default_value = (0.045, 0.05, 0.06, 1)

    scene.render.engine = "BLENDER_WORKBENCH"
    scene.display.shading.type = "SOLID"
    scene.display.shading.color_type = "MATERIAL"
    scene.display.shading.light = "STUDIO"
    scene.display.shading.show_cavity = True
    scene.render.film_transparent = False
    scene.render.resolution_x = 900
    scene.render.resolution_y = 600
    scene.render.filepath = os.path.join(SHOT_DIR, name + ".png")
    bpy.ops.render.render(write_still=True)
    print("preview", name)

def clear_helpers():
    for n in ("cam", "key", "fill", "rim"):
        o = bpy.data.objects.get(n)
        if o:
            bpy.data.objects.remove(o, do_unlink=True)

# ---------------------------------------------------------------- rifle AR
def build_rifle():
    G, D, B, T = MATS["gunmetal"], MATS["dark"], MATS["black"], MATS["tan"]
    RX = (0, 0, 0)   # el cilindro ya tiene su eje en Z
    parts = []
    # receptor inferior
    parts.append(box("lower", (0.056, 0.085, 0.30), (0, 0, -0.01), G, bevel=0.006))
    # empunadura
    parts.append(box("grip", (0.034, 0.105, 0.046), (0, -0.085, 0.075), B, rot=(radians(-18), 0, 0), bevel=0.008))
    # guarda del disparador + disparador
    parts.append(box("tguard_b", (0.008, 0.008, 0.075), (0, -0.052, -0.01), D))
    parts.append(box("tguard_f", (0.008, 0.030, 0.075), (0, -0.052, -0.045), D))
    parts.append(box("trig", (0.008, 0.030, 0.010), (0, -0.038, -0.012), D, rot=(radians(15), 0, 0)))
    # cargador curvo (dos segmentos)
    parts.append(box("mag1", (0.036, 0.11, 0.062), (0, -0.105, -0.052), D, rot=(radians(-12), 0, 0), bevel=0.005))
    parts.append(box("mag2", (0.036, 0.075, 0.060), (0, -0.185, -0.075), D, rot=(radians(-24), 0, 0), bevel=0.005))
    parts.append(box("magbase", (0.040, 0.014, 0.064), (0, -0.225, -0.095), B, rot=(radians(-24), 0, 0)))
    # receptor superior + rail picatinny
    parts.append(box("upper", (0.052, 0.052, 0.34), (0, 0.052, -0.05), G, bevel=0.005))
    parts.append(box("railbase", (0.040, 0.010, 0.40), (0, 0.083, -0.08), D))
    for i in range(13):
        parts.append(box("notch%d" % i, (0.044, 0.008, 0.014), (0, 0.090, 0.10 - i * 0.030), D, bevel=0.001))
    # mano (handguard) ochavada con ranuras
    parts.append(cyl("handguard", 0.034, 0.30, (0, 0.030, -0.34), T, rot=RX, verts=8, bevel=0.003))
    for i in range(4):
        parts.append(box("vent%d" % i, (0.075, 0.014, 0.040), (0, 0.030, -0.26 - i * 0.055), B, bevel=0.002))
    # cañon, bloque de gas, mira frontal
    parts.append(cyl("barrel", 0.0115, 0.26, (0, 0.030, -0.58), G, rot=RX, bevel=0.001))
    parts.append(box("gasblock", (0.030, 0.055, 0.030), (0, 0.032, -0.465), D, bevel=0.004))
    parts.append(box("fsight_l", (0.006, 0.045, 0.014), (0.014, 0.075, -0.465), D))
    parts.append(box("fsight_r", (0.006, 0.045, 0.014), (-0.014, 0.075, -0.465), D))
    parts.append(cyl("fpost", 0.003, 0.035, (0, 0.075, -0.465), G, bevel=0))
    # freno de boca con puertos
    parts.append(cyl("brake", 0.017, 0.085, (0, 0.030, -0.735), D, rot=RX, bevel=0.002))
    parts.append(cyl("brakecrown", 0.019, 0.014, (0, 0.030, -0.772), G, rot=RX))
    for s in (1, -1):
        for i in range(2):
            parts.append(box("port", (0.006, 0.018, 0.016), (s * 0.015, 0.030, -0.715 - i * 0.026), B, bevel=0.001))
    # tubo de culata + culata plegable
    parts.append(cyl("buffertube", 0.021, 0.17, (0, 0.040, 0.215), D, rot=RX))
    parts.append(box("stockbody", (0.044, 0.085, 0.17), (0, 0.020, 0.245), G, bevel=0.008))
    parts.append(box("stockhole", (0.050, 0.034, 0.075), (0, 0.030, 0.245), B, bevel=0.006))
    parts.append(box("cheek", (0.040, 0.030, 0.10), (0, 0.075, 0.235), T, bevel=0.006))
    parts.append(box("buttpad", (0.046, 0.10, 0.024), (0, 0.018, 0.335), B, bevel=0.006))
    # carga
    parts.append(box("charger", (0.050, 0.016, 0.030), (0, 0.058, 0.115), B, bevel=0.003))
    # mira de punto rojo: marco con hueco (tubo abierto) y cristal transparente,
    # para que al apuntar se vea el objetivo a través de la mirilla
    parts.append(box("rd_base", (0.040, 0.014, 0.085), (0, 0.100, -0.075), D, bevel=0.003))
    parts.append(box("rd_riser", (0.030, 0.022, 0.050), (0, 0.116, -0.075), D, bevel=0.003))
    parts.append(box("rd_top", (0.068, 0.012, 0.075), (0, 0.176, -0.075), B, bevel=0.002))
    parts.append(box("rd_bot", (0.068, 0.012, 0.075), (0, 0.120, -0.075), B, bevel=0.002))
    for s in (1, -1):
        parts.append(box("rd_side", (0.012, 0.068, 0.075), (s * 0.028, 0.148, -0.075), B, bevel=0.002))
    parts.append(cyl("rd_lens", 0.019, 0.004, (0, 0.148, -0.108), MATS["rdglass"], rot=RX, bevel=0))
    parts.append(sphere("rd_dot", 0.0035, (0, 0.148, -0.104), MATS["red"]))
    # empuñadura vertical delantera
    parts.append(box("fgrip", (0.030, 0.085, 0.038), (0, -0.030, -0.335), B, rot=(radians(-8), 0, 0), bevel=0.007))
    # el cargador queda como objetos separados (no unidos): el viewmodel los
    # oculta y los eyeecta al suelo durante la recarga. rd_dot también sale
    # separado: el juego lo oculta y pone su sprite de retículo brillante
    sep = ("mag1", "mag2", "magbase", "rd_dot")
    mag_parts = [m for m in parts if m.name in sep]
    rest = [m for m in parts if m.name not in sep]
    return [join(rest, "rifle")] + mag_parts

# ---------------------------------------------------------------- escopeta
def build_shotgun():
    G, D, B, W = MATS["gunmetal"], MATS["dark"], MATS["black"], MATS["wood"]
    RX = (0, 0, 0)
    parts = []
    # receptor
    parts.append(box("receiver", (0.052, 0.082, 0.27), (0, -0.002, 0), G, bevel=0.006))
    parts.append(box("eport", (0.006, 0.030, 0.070), (0.027, 0.000, -0.05), B, bevel=0.002))
    # cañon y tubo del magasin
    parts.append(cyl("barrel", 0.0165, 0.58, (0, 0.052, -0.42), G, rot=RX, bevel=0.001))
    parts.append(cyl("magtube", 0.0135, 0.50, (0, -0.006, -0.38), D, rot=RX, bevel=0.001))
    parts.append(cyl("magcap", 0.016, 0.020, (0, -0.006, -0.635), G, rot=RX))
    # bomba de madera con estrías
    parts.append(cyl("pump", 0.027, 0.17, (0, -0.004, -0.36), W, rot=RX, verts=12, bevel=0.003))
    for i in range(5):
        parts.append(cyl("pring%d" % i, 0.0285, 0.008, (0, -0.004, -0.42 + i * 0.030), B, rot=RX, verts=12, bevel=0))
    # culata de madera con punta de pistola
    parts.append(box("stock1", (0.042, 0.075, 0.20), (0, -0.025, 0.22), W, rot=(radians(9), 0, 0), bevel=0.010))
    parts.append(box("stock2", (0.040, 0.070, 0.10), (0, -0.065, 0.335), W, rot=(radians(22), 0, 0), bevel=0.010))
    parts.append(box("buttpad", (0.044, 0.105, 0.020), (0, -0.095, 0.390), B, rot=(radians(22), 0, 0), bevel=0.005))
    # guardamonte + disparador
    parts.append(box("tguard", (0.008, 0.008, 0.065), (0, -0.045, 0.055), D))
    parts.append(box("trig", (0.008, 0.028, 0.010), (0, -0.032, 0.062), D, rot=(radians(15), 0, 0)))
    # perla de mira
    parts.append(sphere("bead", 0.005, (0, 0.076, -0.70), MATS["brass"]))
    parts.append(box("baseramp", (0.020, 0.024, 0.030), (0, 0.062, -0.68), D, bevel=0.002))
    return [join(parts, "shotgun")]

# ---------------------------------------------------------------- granada
def build_grenade():
    O, D, G = MATS["olive"], MATS["dark"], MATS["gunmetal"]
    parts = []
    parts.append(sphere("body", 0.042, (0, 0, 0), O, scale=(1, 1.12, 1)))
    # estrías horizontales (anillos alrededor del cuerpo vertical)
    for i in range(3):
        parts.append(torus("ring%d" % i, 0.0425, 0.0035, (0, 0, -0.022 + i * 0.022), MATS["black"], rot=(radians(90), 0, 0)))
    parts.append(cyl("neck", 0.014, 0.022, (0, 0.052, 0), G, bevel=0.001))
    parts.append(cyl("fuse", 0.010, 0.018, (0, 0.068, 0), MATS["brass"], bevel=0.001))
    # palanca curva a lo largo del cuerpo
    parts.append(box("lever1", (0.012, 0.055, 0.010), (0, 0.045, -0.030), D, bevel=0.002))
    parts.append(box("lever2", (0.012, 0.012, 0.050), (0, 0.010, -0.052), D, bevel=0.002))
    # anilla de seguridad
    parts.append(torus("pin", 0.014, 0.0022, (0.020, 0.068, 0), MATS["brass"], rot=(radians(90), 0, 0)))
    return [join(parts, "grenade")]

# ---------------------------------------------------------------- caja de munición
def build_ammo():
    O, D, Y, B = MATS["olive"], MATS["dark"], MATS["yellow"], MATS["black"]
    parts = []
    parts.append(box("body", (0.30, 0.11, 0.14), (0, 0.055, 0), O, bevel=0.006))
    parts.append(box("lid", (0.305, 0.030, 0.145), (0, 0.125, 0), MATS["olive"], bevel=0.006))
    parts.append(box("stripe", (0.31, 0.035, 0.146), (0, 0.075, 0), Y, bevel=0.001))
    # asa
    parts.append(box("h1", (0.012, 0.030, 0.012), (-0.05, 0.155, 0), D))
    parts.append(box("h2", (0.012, 0.030, 0.012), (0.05, 0.155, 0), D))
    parts.append(box("h3", (0.112, 0.012, 0.014), (0, 0.172, 0), D, bevel=0.003))
    # pestillos
    parts.append(box("latch1", (0.020, 0.035, 0.010), (-0.09, 0.115, 0.073), MATS["gunmetal"]))
    parts.append(box("latch2", (0.020, 0.035, 0.010), (0.09, 0.115, 0.073), MATS["gunmetal"]))
    return [join(parts, "ammo")]

# ---------------------------------------------------------------- botiquín
def build_medkit():
    W, R, D = MATS["white"], MATS["red"], MATS["dark"]
    parts = []
    parts.append(box("body", (0.26, 0.10, 0.17), (0, 0.05, 0), W, bevel=0.008))
    parts.append(box("lid", (0.265, 0.035, 0.175), (0, 0.105, 0), W, bevel=0.008))
    # cruz roja (relieve sobre la tapa)
    parts.append(box("cross_v", (0.030, 0.006, 0.085), (0, 0.124, 0), R, bevel=0.001))
    parts.append(box("cross_h", (0.085, 0.006, 0.030), (0, 0.124, 0), R, bevel=0.001))
    # asa
    parts.append(box("h1", (0.010, 0.024, 0.010), (-0.04, 0.128, 0), D))
    parts.append(box("h2", (0.010, 0.024, 0.010), (0.04, 0.128, 0), D))
    parts.append(box("h3", (0.090, 0.010, 0.012), (0, 0.142, 0), D, bevel=0.002))
    # cierre frontal
    parts.append(box("latch", (0.030, 0.030, 0.008), (0, 0.090, 0.086), D, bevel=0.002))
    return [join(parts, "medkit")]

# ---------------------------------------------------------------- main
def build_smg():
    G, D, B, T = MATS["gunmetal"], MATS["dark"], MATS["black"], MATS["tan"]
    RX = (0, 0, 0)
    parts = []
    # receptor inferior y superior
    parts.append(box("lower", (0.05, 0.07, 0.24), (0, 0, 0), G, bevel=0.005))
    parts.append(box("upper", (0.046, 0.044, 0.26), (0, 0.048, -0.01), G, bevel=0.004))
    parts.append(box("railbase", (0.036, 0.009, 0.22), (0, 0.075, -0.02), D))
    for i in range(8):
        parts.append(box("notch%d" % i, (0.04, 0.007, 0.012), (0, 0.081, 0.07 - i * 0.028), D, bevel=0.001))
    # cañon corto + freno de boca compacto
    parts.append(cyl("barrel", 0.010, 0.16, (0, 0.030, -0.20), G, rot=RX, bevel=0.001))
    parts.append(cyl("brake", 0.015, 0.07, (0, 0.030, -0.30), D, rot=RX, bevel=0.002))
    parts.append(cyl("brakecrown", 0.0165, 0.012, (0, 0.030, -0.335), G, rot=RX))
    # empuñadura pistol y guardamanto
    parts.append(box("grip", (0.032, 0.10, 0.044), (0, -0.075, 0.06), B, rot=(radians(-16), 0, 0), bevel=0.007))
    parts.append(box("tguard", (0.007, 0.007, 0.06), (0, -0.045, 0.0), D))
    parts.append(box("trig", (0.007, 0.026, 0.009), (0, -0.032, -0.005), D, rot=(radians(15), 0, 0)))
    # cargador recto (objetos separados: el viewmodel los eyeecta al recargar)
    parts.append(box("mag1", (0.032, 0.13, 0.048), (0, -0.095, -0.055), D, rot=(radians(6), 0, 0), bevel=0.004))
    parts.append(box("magbase", (0.036, 0.012, 0.052), (0, -0.163, -0.062), B, rot=(radians(6), 0, 0)))
    # empuñadura vertical delantera corta
    parts.append(box("fgrip", (0.026, 0.06, 0.032), (0, -0.02, -0.13), B, rot=(radians(-6), 0, 0), bevel=0.006))
    # culata plegable fina
    parts.append(cyl("buffertube", 0.016, 0.12, (0, 0.04, 0.17), D, rot=RX))
    parts.append(box("stockpad", (0.036, 0.07, 0.02), (0, 0.03, 0.235), B, bevel=0.005))
    # mira de punto rojo compacta: marco con hueco y cristal transparente
    parts.append(box("rd_base", (0.032, 0.012, 0.06), (0, 0.086, 0.02), D, bevel=0.002))
    parts.append(box("rd_top", (0.054, 0.010, 0.055), (0, 0.134, 0.02), B, bevel=0.002))
    parts.append(box("rd_bot", (0.054, 0.010, 0.055), (0, 0.090, 0.02), B, bevel=0.002))
    for s in (1, -1):
        parts.append(box("rd_side", (0.010, 0.054, 0.055), (s * 0.022, 0.112, 0.02), B, bevel=0.002))
    parts.append(cyl("rd_lens", 0.014, 0.004, (0, 0.112, -0.005), MATS["rdglass"], rot=RX, bevel=0))
    parts.append(sphere("rd_dot", 0.003, (0, 0.112, -0.002), MATS["red"]))
    # eyector
    parts.append(box("port", (0.006, 0.022, 0.06), (0.026, 0.02, -0.02), B, bevel=0.001))
    # cargador y punto rojo como objetos separados (el juego sustituye rd_dot
    # por su sprite de retículo)
    sep = ("mag1", "magbase", "rd_dot")
    mag_parts = [m for m in parts if m.name in sep]
    rest = [m for m in parts if m.name not in sep]
    return [join(rest, "smg")] + mag_parts


def build_sniper():
    """SR-9 «CUÉVANO»: cerrojo con mira telescópica grande, cañón pesado
    y bipode plegado. Convención: cañón hacia -Z, +Y arriba, en metros."""
    G, D, B, T = MATS["gunmetal"], MATS["dark"], MATS["black"], MATS["tan"]
    RX = (0, 0, 0)
    parts = []
    # receptor macizo
    parts.append(box("lower", (0.06, 0.09, 0.38), (0, 0, 0), G, bevel=0.006))
    parts.append(box("upper", (0.054, 0.05, 0.34), (0, 0.055, -0.03), G, bevel=0.005))
    parts.append(box("railbase", (0.042, 0.010, 0.30), (0, 0.086, -0.06), D))
    for i in range(9):
        parts.append(box("notch%d" % i, (0.046, 0.008, 0.014), (0, 0.093, 0.06 - i * 0.030), D, bevel=0.001))
    # empuñadura pistol + guardamanto
    parts.append(box("grip", (0.034, 0.105, 0.046), (0, -0.088, 0.08), B, rot=(radians(-18), 0, 0), bevel=0.008))
    parts.append(box("tguard", (0.008, 0.008, 0.075), (0, -0.052, 0.01), D))
    parts.append(box("trig", (0.008, 0.030, 0.010), (0, -0.038, -0.005), D, rot=(radians(15), 0, 0)))
    # cargador corto en caja (separa para la animación de recarga)
    parts.append(box("mag1", (0.038, 0.085, 0.068), (0, -0.085, -0.055), D, bevel=0.005))
    parts.append(box("magbase", (0.042, 0.012, 0.072), (0, -0.13, -0.055), B))
    # cerrojo: vástago a la derecha con perilla esférica
    parts.append(cyl("boltbody", 0.011, 0.10, (0.032, 0.045, 0.075), G, rot=(0, radians(90), 0), bevel=0.001))
    parts.append(cyl("bolthandle", 0.0075, 0.085, (0.075, 0.03, 0.09), G, rot=(radians(-35), 0, 0), bevel=0.001))
    parts.append(sphere("boltknob", 0.016, (0.089, 0.005, 0.105), B))
    # mano ochavada larga con ranuras
    parts.append(cyl("handguard", 0.037, 0.44, (0, 0.032, -0.40), T, rot=RX, verts=8, bevel=0.003))
    for i in range(5):
        parts.append(box("vent%d" % i, (0.08, 0.014, 0.045), (0, 0.032, -0.24 - i * 0.06), B, bevel=0.002))
    # cañón pesado + freno de boca grande
    parts.append(cyl("barrel", 0.0145, 0.46, (0, 0.032, -0.83), G, rot=RX, bevel=0.001))
    parts.append(cyl("brake", 0.025, 0.13, (0, 0.032, -1.10), D, rot=RX, bevel=0.002))
    parts.append(cyl("brakecrown", 0.027, 0.016, (0, 0.032, -1.17), G, rot=RX))
    for s in (1, -1):
        for i in range(3):
            parts.append(box("port", (0.007, 0.02, 0.018), (s * 0.022, 0.032, -1.07 - i * 0.03), B, bevel=0.001))
    # bipode plegado bajo la mano
    parts.append(box("bipodmount", (0.03, 0.02, 0.04), (0, -0.005, -0.30), D, bevel=0.003))
    for s in (1, -1):
        parts.append(cyl("bipodleg", 0.006, 0.26, (s * 0.022, -0.028, -0.42), B, rot=RX, bevel=0))
    # mira telescópica: tubo, campana, ocular, torretas y anillas
    parts.append(cyl("scope_tube", 0.021, 0.30, (0, 0.125, -0.10), D, rot=RX, bevel=0.001))
    parts.append(cyl("scope_bell", 0.031, 0.10, (0, 0.125, -0.29), D, rot=RX, bevel=0.002))
    parts.append(cyl("scope_eye", 0.027, 0.08, (0, 0.125, 0.08), D, rot=RX, bevel=0.002))
    parts.append(cyl("turret_up", 0.015, 0.034, (0, 0.158, -0.10), D, bevel=0.001))
    parts.append(cyl("turret_side", 0.014, 0.03, (0.03, 0.125, -0.10), D, rot=(0, radians(90), 0), bevel=0.001))
    for zz in (-0.20, -0.01):
        parts.append(box("ring%d" % int(zz * 100), (0.032, 0.045, 0.022), (0, 0.085, zz), B, bevel=0.003))
    # cristales (delantero grande y ocular)
    parts.append(cyl("scope_lensF", 0.027, 0.004, (0, 0.125, -0.338), MATS["rdglass"], rot=RX, bevel=0))
    parts.append(cyl("scope_lensB", 0.022, 0.004, (0, 0.125, 0.118), MATS["rdglass"], rot=RX, bevel=0))
    # culata de precisión: tubo, caja con hueco, reposabrazos y monopod
    parts.append(cyl("buffertube", 0.022, 0.14, (0, 0.04, 0.24), D, rot=RX))
    parts.append(box("stockbody", (0.046, 0.09, 0.20), (0, 0.015, 0.30), T, bevel=0.008))
    parts.append(box("stockhole", (0.052, 0.036, 0.09), (0, 0.025, 0.30), B, bevel=0.006))
    parts.append(box("cheek", (0.042, 0.03, 0.11), (0, 0.075, 0.29), T, bevel=0.006))
    parts.append(box("buttpad", (0.048, 0.105, 0.024), (0, 0.015, 0.405), B, bevel=0.006))
    parts.append(cyl("monopod", 0.007, 0.05, (0, -0.045, 0.36), G, bevel=0.001))
    # el cargador va separado (el viewmodel lo eyeecta al recargar)
    sep = ("mag1", "magbase")
    mag_parts = [m for m in parts if m.name in sep]
    rest = [m for m in parts if m.name not in sep]
    return [join(rest, "sniper")] + mag_parts


def build_lmg():
    # ametralladora ligera: receptor ancho, caja de munición, cañón pesado
    # con bi Pie plegado y freno de boca grande. Misma convención: morro -Z.
    G, D, B, T = MATS["gunmetal"], MATS["dark"], MATS["black"], MATS["tan"]
    RX = (0, 0, 0)
    parts = []
    # receptor inferior ancho
    parts.append(box("lower", (0.070, 0.095, 0.36), (0, 0, 0.01), G, bevel=0.006))
    # empunadura de pistola
    parts.append(box("grip", (0.036, 0.110, 0.048), (0, -0.090, 0.10), B, rot=(radians(-18), 0, 0), bevel=0.008))
    # guardamonte y disparador
    parts.append(box("tguard_b", (0.008, 0.008, 0.08), (0, -0.055, 0.02), D))
    parts.append(box("tguard_f", (0.008, 0.032, 0.08), (0, -0.055, -0.02), D))
    parts.append(box("trig", (0.008, 0.032, 0.010), (0, -0.040, 0.018), D, rot=(radians(15), 0, 0)))
    # caja de munición (el "mag" del viewmodel: cae al recargar)
    parts.append(box("mag1", (0.050, 0.095, 0.115), (0, -0.095, -0.060), D, bevel=0.006))
    parts.append(box("magbase", (0.054, 0.014, 0.119), (0, -0.147, -0.060), B, bevel=0.003))
    # receptor superior + rail largo
    parts.append(box("upper", (0.062, 0.058, 0.42), (0, 0.058, -0.04), G, bevel=0.005))
    parts.append(box("railbase", (0.044, 0.010, 0.48), (0, 0.092, -0.06), D))
    for i in range(15):
        parts.append(box("notch%d" % i, (0.048, 0.008, 0.014), (0, 0.099, 0.15 - i * 0.031), D, bevel=0.001))
    # mano gruesa conranuras de ventilación
    parts.append(cyl("handguard", 0.042, 0.30, (0, 0.038, -0.38), T, rot=RX, verts=10, bevel=0.003))
    for i in range(5):
        parts.append(box("vent%d" % i, (0.092, 0.015, 0.036), (0, 0.038, -0.28 - i * 0.05), B, bevel=0.002))
    # bi Pie plegado hacia atrás bajo el cañón
    for s in (1, -1):
        parts.append(cyl("bipod%d" % (s > 0), 0.006, 0.17, (s * 0.020, 0.005, -0.47), D,
                         rot=(radians(97), 0, s * radians(6)), bevel=0))
    # cañón pesado con camisa perforada
    parts.append(cyl("barrel", 0.015, 0.30, (0, 0.038, -0.62), G, rot=RX, bevel=0.001))
    parts.append(cyl("barrelshroud", 0.024, 0.16, (0, 0.038, -0.53), D, rot=RX, bevel=0.002))
    for i in range(3):
        for s in (1, -1):
            parts.append(box("shport", (0.006, 0.012, 0.030), (s * 0.024, 0.038, -0.49 - i * 0.045), B, bevel=0.001))
    # mira frontal
    parts.append(box("fsight_l", (0.006, 0.048, 0.014), (0.016, 0.085, -0.52), D))
    parts.append(box("fsight_r", (0.006, 0.048, 0.014), (-0.016, 0.085, -0.52), D))
    parts.append(cyl("fpost", 0.003, 0.038, (0, 0.085, -0.52), G, bevel=0))
    # freno de boca grande con cámaras
    parts.append(cyl("brake", 0.022, 0.10, (0, 0.038, -0.80), D, rot=RX, bevel=0.002))
    parts.append(cyl("brakecrown", 0.025, 0.016, (0, 0.038, -0.845), G, rot=RX))
    for s in (1, -1):
        for i in range(3):
            parts.append(box("bport", (0.007, 0.022, 0.018), (s * 0.020, 0.038, -0.78 - i * 0.026), B, bevel=0.001))
    # culata fija de francotirador con toca
    parts.append(box("stockbody", (0.048, 0.095, 0.20), (0, 0.020, 0.29), G, bevel=0.008))
    parts.append(box("stockhole", (0.054, 0.036, 0.09), (0, 0.028, 0.29), B, bevel=0.006))
    parts.append(box("cheek", (0.042, 0.032, 0.12), (0, 0.078, 0.28), T, bevel=0.006))
    parts.append(box("buttpad", (0.050, 0.11, 0.026), (0, 0.016, 0.395), B, bevel=0.006))
    # asa de transporte plegada sobre el rail
    parts.append(box("carry_l", (0.008, 0.045, 0.012), (0.028, 0.125, -0.10), D, bevel=0.002))
    parts.append(box("carry_r", (0.008, 0.045, 0.012), (-0.028, 0.125, -0.10), D, bevel=0.002))
    parts.append(box("carrybar", (0.064, 0.012, 0.014), (0, 0.148, -0.10), D, bevel=0.002))
    # mira de punto rojo (mismo esquema que el rifle: rd_dot separada)
    parts.append(box("rd_base", (0.042, 0.014, 0.09), (0, 0.110, 0.02), D, bevel=0.003))
    parts.append(box("rd_riser", (0.032, 0.024, 0.055), (0, 0.128, 0.02), D, bevel=0.003))
    parts.append(box("rd_top", (0.072, 0.012, 0.080), (0, 0.192, 0.02), B, bevel=0.002))
    parts.append(box("rd_bot", (0.072, 0.012, 0.080), (0, 0.132, 0.02), B, bevel=0.002))
    for s in (1, -1):
        parts.append(box("rd_side", (0.012, 0.072, 0.080), (s * 0.030, 0.162, 0.02), B, bevel=0.002))
    parts.append(cyl("rd_lens", 0.020, 0.004, (0, 0.162, -0.016), MATS["rdglass"], rot=RX, bevel=0))
    parts.append(sphere("rd_dot", 0.0035, (0, 0.162, -0.012), MATS["red"]))
    # empuñadura vertical delantera
    parts.append(box("fgrip", (0.032, 0.090, 0.040), (0, -0.028, -0.36), B, rot=(radians(-8), 0, 0), bevel=0.007))
    sep = ("mag1", "magbase", "rd_dot")
    mag_parts = [m for m in parts if m.name in sep]
    rest = [m for m in parts if m.name not in sep]
    return [join(rest, "lmg")] + mag_parts


def main():
    clear_scene()
    preview = os.environ.get("SHOTTER_MODEL_PREVIEW") == "1"
    specs = [
        ("rifle", build_rifle, "rifle.glb"),
        ("shotgun", build_shotgun, "shotgun.glb"),
        ("smg", build_smg, "smg.glb"),
        ("sniper", build_sniper, "sniper.glb"),
        ("lmg", build_lmg, "lmg.glb"),
        ("grenade", build_grenade, "grenade.glb"),
        ("ammo", build_ammo, "ammo.glb"),
        ("medkit", build_medkit, "medkit.glb"),
        ("soldier", build_soldier, "soldier.glb"),
    ]
    for name, builder, glb in specs:
        clear_scene()
        objs = builder()
        export_glb(objs, glb)
        if preview:
            preview(name, objs)


# ---------------------------------------------------------------- soldado
def pivot(name, loc):
    """Nodo vacío que actúa como pivote de animación (hombro/cadera)."""
    e = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(e)
    e.location = loc
    e.empty_display_size = 0.08
    return e

def parent_keep(child, par):
    bpy.context.view_layer.update()
    child.parent = par
    child.matrix_parent_inverse = par.matrix_world.inverted()

def build_soldier():
    # paleta de nivel dios: base teñible por enemigo ("cloth") + dos tonos de
    # camuflaje ("cloth2" claro, "cloth3" oscuro) que el juego tiñe como
    # variantes del mismo color — el uniforme deja de verse pastoso
    FAB = tex_image("fabweave", 256, _fabric_tex)
    NYL = tex_image("nylonrib", 128, _nylon_tex)
    SKT = tex_image("skinmottle", 128, _skin_tex)
    CLOTH = mat("cloth", (0.24, 0.27, 0.21), 0.0, 0.85, tex=FAB)
    CAMO_A = mat("cloth2", (0.34, 0.36, 0.27), 0.0, 0.85, tex=FAB)
    CAMO_B = mat("cloth3", (0.13, 0.15, 0.11), 0.0, 0.88, tex=FAB)
    VEST = mat("vplate", (0.085, 0.09, 0.10), 0.15, 0.62, tex=NYL)
    GEAR = MATS["olive"]
    DARK = MATS["black"]
    TAN = MATS["tan"]
    SKIN = mat("skin", (0.55, 0.42, 0.32), 0.0, 0.7, tex=SKT)
    LENS = MATS["lens"]
    RUBBER = mat("rubber", (0.055, 0.055, 0.06), 0.0, 0.92)
    METAL = mat("vmetal", (0.35, 0.37, 0.40), 0.85, 0.30)
    LED = mat("vled", (0.4, 0.02, 0.02), 0.0, 0.4)
    try:
        bsdf = LED.node_tree.nodes.get("Principled BSDF")
        bsdf.inputs["Emission Color"].default_value = (1.0, 0.08, 0.05, 1.0)
        bsdf.inputs["Emission Strength"].default_value = 4.0
    except Exception:
        pass
    RX = (radians(90), 0, 0)

    # --- torso (estático): anatomía básica + chaleco táctico con equipo ---
    body = []
    body.append(box("torso", (0.40, 0.46, 0.24), (0, 1.18, 0), CLOTH, bevel=0.05))
    body.append(box("abdomen", (0.34, 0.20, 0.22), (0, 0.94, 0), CLOTH, bevel=0.04))
    body.append(box("chest", (0.46, 0.22, 0.28), (0, 1.34, 0), CLOTH, bevel=0.05))
    body.append(box("traps", (0.30, 0.09, 0.22), (0, 1.45, 0.01), CLOTH, bevel=0.035))
    body.append(box("collar", (0.18, 0.07, 0.18), (0, 1.49, 0), CLOTH, bevel=0.02))
    # capucha enrollada detrás del cuello (silueta definida por detrás)
    body.append(sphere("hoodroll", 0.09, (0, 1.47, 0.14), CAMO_B, scale=(1.7, 0.7, 1.0)))
    # placas del chaleco (delante/detrás) y tirantes de hombro
    body.append(box("vestF", (0.42, 0.38, 0.07), (0, 1.24, -0.15), VEST, bevel=0.02))
    body.append(box("vestB", (0.42, 0.38, 0.07), (0, 1.24, 0.15), VEST, bevel=0.02))
    # costuras horizontales del portaplacas: tres tramos separados por líneas
    # oscuras (efecto de placas modulares, como un Crye JPC)
    for yy in (1.125, 1.355):
        body.append(box("vestcutF", (0.425, 0.014, 0.072), (0, yy, -0.15), DARK, bevel=0))
        body.append(box("vestcutB", (0.425, 0.014, 0.072), (0, yy, 0.15), DARK, bevel=0))
    # webbing MOLLE: tres filas de tiras en el peto y la espalda
    for i in range(3):
        yy = 1.16 + i * 0.075
        body.append(box("molleF%d" % i, (0.36, 0.018, 0.012), (0, yy, -0.188), CAMO_B, bevel=0))
        body.append(box("molleB%d" % i, (0.36, 0.018, 0.012), (0, yy, 0.188), CAMO_B, bevel=0))
    for s in (-1, 1):
        body.append(box("vestSh", (0.10, 0.055, 0.28), (s * 0.15, 1.445, 0), VEST, bevel=0.02))
        # cierre rápido del tirante (hebilla de plástico)
        body.append(box("vestClip", (0.045, 0.02, 0.035), (s * 0.15, 1.42, -0.145), DARK, bevel=0.005))
    # tres bolsas de cargador con solapa y hebilla
    for i, x in enumerate((-0.125, 0.0, 0.125)):
        body.append(box("pouch%d" % i, (0.10, 0.13, 0.055), (x, 1.12, -0.20), GEAR, bevel=0.01))
        body.append(box("pouchflap%d" % i, (0.104, 0.045, 0.06), (x, 1.175, -0.20), DARK, bevel=0.008))
        body.append(box("pouchbuck%d" % i, (0.02, 0.03, 0.012), (x, 1.15, -0.232), TAN, bevel=0.003))
        # cargadores asomando por arriba
        body.append(box("magtop%d" % i, (0.06, 0.02, 0.035), (x, 1.195, -0.20), DARK, bevel=0.004))
    # bolsa de granadas en el pecho izquierdo
    body.append(box("nadepouch", (0.075, 0.09, 0.05), (0.155, 1.32, -0.19), GEAR, bevel=0.01))
    body.append(cyl("nadetop0", 0.014, 0.03, (0.14, 1.375, -0.19), DARK, bevel=0))
    body.append(cyl("nadetop1", 0.014, 0.03, (0.17, 1.375, -0.19), DARK, bevel=0))
    # bolsas laterales + bolsa admin con bolígrafo
    for s in (-1, 1):
        body.append(box("sidepouch", (0.055, 0.13, 0.10), (s * 0.235, 1.12, 0.02), GEAR, bevel=0.012))
        body.append(box("sideflap", (0.058, 0.04, 0.104), (s * 0.235, 1.17, 0.02), DARK, bevel=0.008))
    body.append(box("admin", (0.15, 0.10, 0.045), (0, 1.34, -0.20), DARK, bevel=0.01))
    body.append(cyl("pen", 0.006, 0.09, (0.05, 1.36, -0.225), METAL, bevel=0))
    # cinturón con hebilla, cantimplora, radio con antena y LED
    body.append(box("belt", (0.40, 0.07, 0.27), (0, 0.87, 0), DARK, bevel=0.012))
    body.append(box("buckle", (0.055, 0.05, 0.025), (0, 0.87, -0.14), METAL, bevel=0.005))
    for x in (-0.09, 0.09):
        body.append(box("beltkeep", (0.02, 0.085, 0.28), (x, 0.87, 0), GEAR, bevel=0.004))
    body.append(box("canteen", (0.10, 0.13, 0.065), (-0.18, 0.80, 0.09), GEAR, bevel=0.02))
    body.append(cyl("canteencap", 0.014, 0.03, (-0.18, 0.875, 0.09), DARK, bevel=0))
    body.append(box("radio", (0.075, 0.14, 0.055), (0.13, 1.30, 0.235), DARK, bevel=0.01))
    body.append(cyl("radioant", 0.006, 0.34, (0.115, 1.55, 0.235), DARK, bevel=0))
    body.append(box("radioked", (0.012, 0.012, 0.008), (0.155, 1.36, 0.265), LED, bevel=0))
    # botiquín IFAK con cruz blanca en la cadera derecha
    body.append(box("ifak", (0.11, 0.10, 0.06), (0.17, 0.79, -0.09), TAN, bevel=0.015))
    body.append(box("ifakc1", (0.055, 0.016, 0.012), (0.17, 0.79, -0.125), MATS["white"], bevel=0))
    body.append(box("ifakc2", (0.016, 0.055, 0.012), (0.17, 0.79, -0.125), MATS["white"], bevel=0))
    # mochila con rollo y correas de compresión
    body.append(box("pack", (0.28, 0.34, 0.15), (0, 1.26, 0.235), GEAR, bevel=0.03))
    body.append(box("packlid", (0.29, 0.12, 0.155), (0, 1.40, 0.235), CAMO_B, bevel=0.02))
    body.append(cyl("packroll", 0.055, 0.26, (0, 1.47, 0.235), DARK, rot=(0, 0, radians(90))))
    for s in (-1, 1):
        body.append(box("packstrap", (0.03, 0.30, 0.012), (s * 0.09, 1.26, 0.315), DARK, bevel=0))
        body.append(box("packbuck", (0.04, 0.025, 0.016), (s * 0.09, 1.22, 0.318), TAN, bevel=0.003))
    # bandolera diagonal, hombreras y parches de unidad
    body.append(box("strap", (0.075, 0.55, 0.31), (-0.05, 1.24, 0), GEAR, rot=(0, 0, 0.5), bevel=0.01))
    for s in (-1, 1):
        body.append(box("pad", (0.15, 0.10, 0.22), (s * 0.285, 1.46, 0), VEST, bevel=0.025))
        # parche de unidad con borde oscuro (legible de lejos)
        body.append(box("patchrim", (0.014, 0.09, 0.09), (s * 0.230, 1.30, -0.04), DARK, bevel=0.004))
        body.append(box("patch", (0.016, 0.07, 0.07), (s * 0.232, 1.30, -0.04), MATS["red"], bevel=0.004))
    # parches de camuflaje sobre la tela (se tiñen como variantes del uniforme)
    camo_spots = [
        ((0.13, 1.40, -0.135), CAMO_A, (0.10, 0.06, 0.014)),
        ((-0.16, 1.44, -0.10), CAMO_B, (0.08, 0.05, 0.014)),
        ((0.09, 0.95, -0.112), CAMO_A, (0.09, 0.07, 0.014)),
        ((-0.11, 0.92, -0.112), CAMO_B, (0.07, 0.06, 0.014)),
        ((0.204, 1.22, 0.09), CAMO_A, (0.014, 0.09, 0.08)),
        ((-0.204, 1.16, -0.08), CAMO_B, (0.014, 0.08, 0.08)),
        ((0.05, 1.475, -0.09), CAMO_A, (0.10, 0.014, 0.05)),
        ((-0.07, 0.885, -0.13), CAMO_A, (0.08, 0.014, 0.014)),
    ]
    for i, (loc, m, sz) in enumerate(camo_spots):
        body.append(box("camo%d" % i, sz, loc, m, bevel=0))
    bodyM = join(body, "body")

    # --- cabeza: cara descubierta (ojos, cejas, nariz, boca) + headset ---
    EYEW = mat("eyerwht", (0.82, 0.80, 0.76), 0.0, 0.35)
    IRIS = mat("iris", (0.16, 0.10, 0.06), 0.0, 0.3)
    PUPIL = mat("pupil", (0.02, 0.02, 0.02), 0.0, 0.3)
    BROW = mat("brow", (0.10, 0.07, 0.05), 0.0, 0.8)
    LIPS = mat("lips", (0.45, 0.28, 0.24), 0.0, 0.6)
    head = []
    head.append(cyl("neck", 0.058, 0.14, (0, 1.52, 0), SKIN, verts=10, bevel=0))
    head.append(sphere("skull", 0.10, (0, 1.645, 0), SKIN, scale=(0.95, 1.02, 1.0)))
    # mandíbula y mentón (volumen bajo la boca, sin pasamontañas)
    head.append(box("jaw", (0.13, 0.09, 0.14), (0, 1.575, -0.015), SKIN, bevel=0.03))
    # ojos: globo blanco + iris y pupila oscuras (se leen a 10 m)
    for s in (-1, 1):
        head.append(sphere("eyeball", 0.0165, (s * 0.037, 1.672, -0.075), EYEW))
        head.append(cyl("iris", 0.0075, 0.004, (s * 0.037, 1.672, -0.089), IRIS, rot=RX, verts=10, bevel=0))
        head.append(cyl("pupil", 0.0035, 0.005, (s * 0.037, 1.672, -0.090), PUPIL, rot=RX, verts=8, bevel=0))
        # pliegue del párpado y ceja (ligera inclinación para expresión)
        head.append(box("lid", (0.040, 0.010, 0.012), (s * 0.037, 1.688, -0.080), SKIN, bevel=0.004))
        head.append(box("brow", (0.042, 0.009, 0.012), (s * 0.038, 1.704, -0.084), BROW,
                        rot=(0, 0, s * radians(-8)), bevel=0.003))
        # oreja asomando bajo la copa del auricular
        head.append(sphere("ear", 0.026, (s * 0.094, 1.650, 0.01), SKIN, scale=(0.4, 0.95, 0.65)))
    # nariz: puente y punta en tono de piel
    head.append(box("nosebridge", (0.026, 0.05, 0.028), (0, 1.652, -0.092), SKIN, bevel=0.008))
    head.append(sphere("nosetip", 0.015, (0, 1.634, -0.098), SKIN, scale=(1.0, 0.85, 0.9)))
    # boca: pliegue oscuro y labio inferior
    head.append(box("mouth", (0.046, 0.007, 0.012), (0, 1.596, -0.086), LIPS, bevel=0.002))
    head.append(box("lowerlip", (0.036, 0.010, 0.012), (0, 1.585, -0.086), SKIN, bevel=0.003))
    # buff del cuello bajado bajo la barbilla
    head.append(cyl("gaiter", 0.075, 0.055, (0, 1.535, 0.005), DARK, verts=12, bevel=0.008))
    # gafas balísticas aparcadas en el frontal del casco (ya no tapan los ojos)
    head.append(box("gogframe", (0.15, 0.045, 0.028), (0, 1.775, -0.105), DARK, bevel=0.008))
    head.append(box("goglens", (0.12, 0.03, 0.02), (0, 1.775, -0.118), LENS, bevel=0.006))
    # auriculares: copa sobre cada oreja + brazo del micrófono hacia la boca
    for s in (-1, 1):
        head.append(cyl("earcup", 0.036, 0.032, (s * 0.108, 1.665, 0.012), DARK,
                        rot=(0, 0, radians(90)), verts=12, bevel=0.004))
        head.append(cyl("earcuppad", 0.030, 0.012, (s * 0.092, 1.665, 0.012), RUBBER,
                        rot=(0, 0, radians(90)), verts=12, bevel=0))
    head.append(cyl("micboom", 0.005, 0.09, (-0.075, 1.615, -0.045), DARK,
                    rot=(radians(55), 0, radians(-30)), bevel=0))
    head.append(sphere("mictip", 0.011, (-0.045, 1.585, -0.075), RUBBER))
    headM = join(head, "head")

    # --- casco balístico: cúpula, raíles laterales, shroud NVG y correas ---
    hel = []
    hel.append(sphere("dome", 0.128, (0, 1.72, 0.01), VEST, scale=(1.0, 0.80, 1.08)))
    hel.append(box("rearbrim", (0.24, 0.03, 0.10), (0, 1.685, 0.10), VEST, bevel=0.01))
    # líneas de panel del casco (costuras oscuras que lo definen)
    for x in (-0.055, 0.055):
        hel.append(box("heline", (0.010, 0.016, 0.24), (x, 1.802, 0.005), DARK, bevel=0))
    hel.append(box("hecross", (0.22, 0.014, 0.012), (0, 1.80, 0.06), DARK, bevel=0))
    for s in (-1, 1):
        hel.append(box("rail", (0.016, 0.028, 0.17), (s * 0.118, 1.72, -0.005), DARK, bevel=0.004))
        # tornillos de los raíles
        for zz in (-0.06, 0.0, 0.06):
            hel.append(cyl("railscrew", 0.005, 0.02, (s * 0.12, 1.72, zz), METAL,
                           rot=(0, 0, radians(90)), verts=8, bevel=0))
        hel.append(box("chinstrap", (0.013, 0.10, 0.013), (s * 0.095, 1.635, -0.035), DARK, bevel=0))
    hel.append(box("shroud", (0.06, 0.055, 0.025), (0, 1.76, -0.118), DARK, bevel=0.006))
    hel.append(box("nvgfold", (0.045, 0.03, 0.075), (0, 1.795, -0.085), DARK, bevel=0.008))
    hel.append(box("velcro", (0.055, 0.012, 0.035), (0, 1.815, 0.02), GEAR, bevel=0.004))
    # bolsa contrapeso trasera y estrobo IR (toques que "definen" el perfil)
    hel.append(box("rearpouch", (0.13, 0.065, 0.055), (0, 1.70, 0.135), CAMO_B, bevel=0.012))
    hel.append(box("irstrobe", (0.018, 0.028, 0.018), (-0.125, 1.75, 0.055), TAN, bevel=0.004))
    hel.append(box("bucklean", (0.03, 0.02, 0.02), (0, 1.585, -0.07), DARK, bevel=0.004))
    helM = join(hel, "helmet")

    # --- brazos: pivote en el hombro + sub-pivote de codo (elbowL/R) ---
    def arm(name, s):
        up = []
        up.append(box("deltoid", (0.135, 0.15, 0.155), (s * 0.30, 1.355, 0), CLOTH, bevel=0.04))
        up.append(box("up", (0.105, 0.26, 0.125), (s * 0.30, 1.20, 0), CLOTH, bevel=0.03))
        # bípite marcado y parche de camuflaje en la manga
        up.append(box("bicep", (0.115, 0.13, 0.135), (s * 0.302, 1.27, -0.008), CLOTH, bevel=0.035))
        up.append(box("camoarm", (0.02, 0.07, 0.09), (s * 0.352, 1.19, -0.02),
                      CAMO_A if s > 0 else CAMO_B, bevel=0))
        # parche rectangular de rango en el brazo derecho
        if s > 0:
            up.append(box("rankpatch", (0.014, 0.045, 0.055), (0.356, 1.30, 0.01), DARK, bevel=0.003))
        upM = join(up, name + "mesh")
        p = pivot(name, (s * 0.30, 1.42, 0))
        parent_keep(upM, p)
        fore = []
        fore.append(box("elbow", (0.10, 0.075, 0.10), (s * 0.30, 1.055, -0.01), DARK, bevel=0.02))
        # codera con capucha de goma dura
        fore.append(box("elbowcap", (0.075, 0.055, 0.03), (s * 0.30, 1.06, -0.062), RUBBER, bevel=0.012))
        fore.append(box("fo", (0.09, 0.22, 0.105), (s * 0.30, 0.93, -0.005), CLOTH, bevel=0.025))
        # correa tan del antebrazo y protector de tacón de mano
        fore.append(box("forestap", (0.096, 0.022, 0.111), (s * 0.30, 0.985, -0.005), TAN, bevel=0.004))
        fore.append(box("wrist", (0.095, 0.05, 0.11), (s * 0.30, 0.83, -0.005), DARK, bevel=0.012))
        fore.append(box("glove", (0.085, 0.095, 0.09), (s * 0.30, 0.765, -0.015), DARK, bevel=0.02))
        # nudillos reforzados
        fore.append(box("knuckles", (0.07, 0.02, 0.05), (s * 0.30, 0.795, -0.052), RUBBER, bevel=0.006))
        fore.append(box("thumb", (0.028, 0.05, 0.03), (s * 0.262, 0.79, -0.05), DARK, bevel=0.008))
        foreM = join(fore, name + "fore")
        e = pivot(name.replace("arm", "elbow"), (s * 0.30, 1.06, 0))
        parent_keep(foreM, e)
        parent_keep(e, p)
        return p

    # --- piernas: pivote en la cadera + sub-pivote de rodilla (kneeL/R) ---
    def leg(name, s):
        th = []
        th.append(box("thigh", (0.155, 0.40, 0.17), (s * 0.13, 0.66, 0), VEST, bevel=0.035))
        th.append(box("cargop", (0.05, 0.13, 0.115), (s * 0.215, 0.62, -0.01), VEST, bevel=0.012))
        th.append(box("cargoflap", (0.052, 0.04, 0.117), (s * 0.215, 0.675, -0.01), DARK, bevel=0.008))
        # correa del muslo con hebillas y parche de camuflaje
        th.append(box("thighstrap", (0.162, 0.028, 0.177), (s * 0.13, 0.545, 0), DARK, bevel=0.005))
        th.append(box("strapbuck", (0.025, 0.032, 0.02), (s * 0.13, 0.545, -0.088), TAN, bevel=0.003))
        th.append(box("camothigh", (0.014, 0.09, 0.09), (s * 0.205, 0.70, 0.03),
                      CAMO_B if s > 0 else CAMO_A, bevel=0))
        thM = join(th, name + "mesh")
        p = pivot(name, (s * 0.13, 0.88, 0))
        parent_keep(thM, p)
        sh = []
        sh.append(box("kneepad", (0.125, 0.10, 0.065), (s * 0.13, 0.46, -0.075), DARK, bevel=0.02))
        # capucha tan sobre la rodillera (contrastón que define la pierna)
        sh.append(box("keenvelope", (0.10, 0.045, 0.02), (s * 0.13, 0.495, -0.105), TAN, bevel=0.008))
        sh.append(box("shin", (0.125, 0.34, 0.135), (s * 0.13, 0.27, 0), VEST, bevel=0.03))
        # gemelo marcado y parche de camuflaje en la espinilla
        sh.append(box("calf", (0.132, 0.15, 0.148), (s * 0.13, 0.315, 0.008), VEST, bevel=0.03))
        sh.append(box("camoshin", (0.014, 0.07, 0.07), (s * 0.062, 0.22, -0.055),
                      CAMO_A if s > 0 else CAMO_B, bevel=0))
        sh.append(box("ankle", (0.105, 0.09, 0.115), (s * 0.13, 0.13, 0), VEST, bevel=0.02))
        sh.append(box("boot", (0.135, 0.105, 0.235), (s * 0.13, 0.062, -0.03), DARK, bevel=0.022))
        sh.append(box("toe", (0.128, 0.065, 0.075), (s * 0.13, 0.05, -0.135), DARK, bevel=0.018))
        sh.append(box("sole", (0.145, 0.035, 0.26), (s * 0.13, 0.02, -0.035), RUBBER, bevel=0.008))
        # lengüeta, cordones y talonera de la bota
        sh.append(box("boottongue", (0.06, 0.075, 0.018), (s * 0.13, 0.105, -0.128), RUBBER, bevel=0.005))
        for i in range(2):
            sh.append(box("bootlace%d" % i, (0.062, 0.012, 0.012), (s * 0.13, 0.085 - i * 0.03, -0.132),
                          TAN, bevel=0))
        sh.append(box("heeltab", (0.03, 0.025, 0.012), (s * 0.13, 0.115, 0.075), TAN, bevel=0.003))
        shM = join(sh, name + "shin")
        k = pivot(name.replace("leg", "knee"), (s * 0.13, 0.46, 0))
        parent_keep(shM, k)
        parent_keep(k, p)
        return p

    # --- rifle del enemigo (detallado; el viewmodel del jugador usa el heroico) ---
    gunParts = []
    gunParts.append(box("gbody", (0.05, 0.085, 0.30), (0, 0, 0.02), DARK, bevel=0.008))
    gunParts.append(cyl("gbarrel", 0.014, 0.24, (0, 0.012, -0.30), VEST, rot=RX, verts=10, bevel=0))
    gunParts.append(box("ghand", (0.055, 0.055, 0.17), (0, 0.012, -0.21), DARK, bevel=0.008))
    for i in range(3):
        gunParts.append(box("gvent%d" % i, (0.057, 0.012, 0.02), (0, 0.032, -0.17 - i * 0.04), VEST, bevel=0))
    gunParts.append(cyl("gbrake", 0.017, 0.05, (0, 0.012, -0.435), VEST, rot=RX, verts=10, bevel=0))
    gunParts.append(box("gmag", (0.04, 0.16, 0.07), (0, -0.10, -0.06), VEST, rot=(0.3, 0, 0), bevel=0.006))
    gunParts.append(box("ggrip", (0.04, 0.09, 0.05), (0, -0.075, 0.06), DARK, rot=(0.3, 0, 0), bevel=0.006))
    gunParts.append(box("gstock", (0.045, 0.085, 0.17), (0, -0.005, 0.24), DARK, bevel=0.008))
    gunParts.append(box("gstockpad", (0.05, 0.095, 0.02), (0, -0.005, 0.33), RUBBER, bevel=0.005))
    # mira de punto rojo con marco y cristal transparente
    gunParts.append(box("gopt", (0.034, 0.03, 0.06), (0, 0.058, -0.02), DARK, bevel=0.005))
    gunParts.append(cyl("goptlens", 0.012, 0.004, (0, 0.062, -0.05), MATS["rdglass"], rot=RX, bevel=0))
    gunParts.append(sphere("goptdot", 0.0025, (0, 0.062, -0.047), MATS["red"]))
    gunM = join(gunParts, "gunmesh")
    gunP = pivot("gun", (0.12, 1.17, -0.42))
    # la geometría del rifle está construida en torno al origen: cuelga del
    # pivote sin conservar el mundo (matrix_parent_inverse identidad)
    bpy.context.view_layer.update()
    gunM.parent = gunP
    gunM.matrix_parent_inverse.identity()

    # --- raíz ---
    root = pivot("soldier", (0, 0, 0))
    for o in (bodyM, headM, helM, gunP):
        parent_keep(o, root)
    # brazos y piernas cuelgan del root directamente
    arms = [arm("armL", -1), arm("armR", 1)]
    legs = [leg("legL", -1), leg("legR", 1)]
    for p in arms + legs:
        parent_keep(p, root)
    return [root]


if __name__ == "__main__":
    main()
