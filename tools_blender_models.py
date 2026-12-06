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

def mat(name, color, metallic=0.0, roughness=0.5, alpha=1.0):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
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
    "lens":     mat("lens",     (0.05, 0.10, 0.16), 0.20, 0.08),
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


def main():
    clear_scene()
    preview = os.environ.get("SHOTTER_MODEL_PREVIEW") == "1"
    specs = [
        ("rifle", build_rifle, "rifle.glb"),
        ("shotgun", build_shotgun, "shotgun.glb"),
        ("smg", build_smg, "smg.glb"),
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
    CLOTH = mat("cloth", (0.30, 0.34, 0.26), 0.0, 0.85)
    VEST = MATS["dark"]
    GEAR = MATS["olive"]
    DARK = MATS["black"]
    SKIN = mat("skin", (0.55, 0.42, 0.32), 0.0, 0.7)
    LENS = MATS["lens"]
    RUBBER = mat("rubber", (0.055, 0.055, 0.06), 0.0, 0.92)
    METAL = mat("vmetal", (0.35, 0.37, 0.40), 0.85, 0.30)
    RX = (radians(90), 0, 0)

    # --- torso (estático): anatomía básica + chaleco táctico con equipo ---
    body = []
    body.append(box("torso", (0.40, 0.46, 0.24), (0, 1.18, 0), CLOTH, bevel=0.05))
    body.append(box("abdomen", (0.34, 0.20, 0.22), (0, 0.94, 0), CLOTH, bevel=0.04))
    body.append(box("chest", (0.46, 0.22, 0.28), (0, 1.34, 0), CLOTH, bevel=0.05))
    body.append(box("traps", (0.30, 0.09, 0.22), (0, 1.45, 0.01), CLOTH, bevel=0.035))
    body.append(box("collar", (0.18, 0.07, 0.18), (0, 1.49, 0), CLOTH, bevel=0.02))
    # placas del chaleco (delante/detrás) y tirantes de hombro
    body.append(box("vestF", (0.42, 0.38, 0.07), (0, 1.24, -0.15), VEST, bevel=0.02))
    body.append(box("vestB", (0.42, 0.38, 0.07), (0, 1.24, 0.15), VEST, bevel=0.02))
    for s in (-1, 1):
        body.append(box("vestSh", (0.10, 0.055, 0.28), (s * 0.15, 1.445, 0), VEST, bevel=0.02))
    # tres bolsas de cargador con solapa
    for i, x in enumerate((-0.125, 0.0, 0.125)):
        body.append(box("pouch%d" % i, (0.10, 0.13, 0.055), (x, 1.12, -0.20), GEAR, bevel=0.01))
        body.append(box("pouchflap%d" % i, (0.104, 0.045, 0.06), (x, 1.175, -0.20), DARK, bevel=0.008))
    # bolsas laterales + bolsa admin con bolígrafo
    for s in (-1, 1):
        body.append(box("sidepouch", (0.055, 0.13, 0.10), (s * 0.235, 1.12, 0.02), GEAR, bevel=0.012))
    body.append(box("admin", (0.15, 0.10, 0.045), (0, 1.34, -0.20), DARK, bevel=0.01))
    body.append(cyl("pen", 0.006, 0.09, (0.05, 1.36, -0.225), METAL, bevel=0))
    # cinturón con hebilla, cantimplora, radio con antena y LED
    body.append(box("belt", (0.40, 0.07, 0.27), (0, 0.87, 0), DARK, bevel=0.012))
    body.append(box("buckle", (0.055, 0.05, 0.025), (0, 0.87, -0.14), METAL, bevel=0.005))
    body.append(box("canteen", (0.10, 0.13, 0.065), (-0.18, 0.80, 0.09), GEAR, bevel=0.02))
    body.append(cyl("canteencap", 0.014, 0.03, (-0.18, 0.875, 0.09), DARK, bevel=0))
    body.append(box("radio", (0.075, 0.14, 0.055), (0.13, 1.30, 0.235), DARK, bevel=0.01))
    body.append(cyl("radioant", 0.006, 0.34, (0.115, 1.55, 0.235), DARK, bevel=0))
    # mochila con rollo y correas de compresión
    body.append(box("pack", (0.28, 0.34, 0.15), (0, 1.26, 0.235), GEAR, bevel=0.03))
    body.append(cyl("packroll", 0.055, 0.26, (0, 1.47, 0.235), DARK, rot=(0, 0, radians(90))))
    for s in (-1, 1):
        body.append(box("packstrap", (0.03, 0.30, 0.012), (s * 0.09, 1.26, 0.315), DARK, bevel=0))
    # bandolera diagonal, hombreras y parches de unidad
    body.append(box("strap", (0.075, 0.55, 0.31), (-0.05, 1.24, 0), GEAR, rot=(0, 0, 0.5), bevel=0.01))
    for s in (-1, 1):
        body.append(box("pad", (0.15, 0.10, 0.22), (s * 0.285, 1.46, 0), VEST, bevel=0.025))
        body.append(box("patch", (0.012, 0.075, 0.075), (s * 0.232, 1.30, -0.04), MATS["red"], bevel=0.004))
    bodyM = join(body, "body")

    # --- cabeza: cráneo, pasamontañas, gafas con correa ---
    head = []
    head.append(cyl("neck", 0.058, 0.14, (0, 1.52, 0), SKIN, verts=10, bevel=0))
    head.append(sphere("skull", 0.10, (0, 1.645, 0), SKIN, scale=(0.95, 1.02, 1.0)))
    head.append(box("mask", (0.16, 0.10, 0.16), (0, 1.585, -0.015), DARK, bevel=0.03))
    head.append(box("nosebridge", (0.05, 0.045, 0.045), (0, 1.635, -0.085), DARK, bevel=0.012))
    head.append(box("goggleframe", (0.20, 0.062, 0.035), (0, 1.685, -0.062), DARK, bevel=0.012))
    head.append(box("goggle", (0.175, 0.045, 0.03), (0, 1.685, -0.082), LENS, bevel=0.01))
    head.append(box("gogglestrap", (0.19, 0.028, 0.20), (0, 1.685, 0.015), DARK, bevel=0))
    headM = join(head, "head")

    # --- casco balístico: cúpula, raíles laterales, shroud NVG y correas ---
    hel = []
    hel.append(sphere("dome", 0.128, (0, 1.72, 0.01), VEST, scale=(1.0, 0.80, 1.08)))
    hel.append(box("rearbrim", (0.24, 0.03, 0.10), (0, 1.685, 0.10), VEST, bevel=0.01))
    for s in (-1, 1):
        hel.append(box("rail", (0.016, 0.028, 0.17), (s * 0.118, 1.72, -0.005), DARK, bevel=0.004))
        hel.append(box("chinstrap", (0.013, 0.10, 0.013), (s * 0.095, 1.635, -0.035), DARK, bevel=0))
    hel.append(box("shroud", (0.06, 0.055, 0.025), (0, 1.76, -0.118), DARK, bevel=0.006))
    hel.append(box("nvgfold", (0.045, 0.03, 0.075), (0, 1.795, -0.085), DARK, bevel=0.008))
    hel.append(box("velcro", (0.055, 0.012, 0.035), (0, 1.815, 0.02), GEAR, bevel=0.004))
    hel.append(box("bucklean", (0.03, 0.02, 0.02), (0, 1.585, -0.07), DARK, bevel=0.004))
    helM = join(hel, "helmet")

    # --- brazos: pivote en el hombro + sub-pivote de codo (elbowL/R) ---
    def arm(name, s):
        up = []
        up.append(box("deltoid", (0.135, 0.15, 0.155), (s * 0.30, 1.355, 0), CLOTH, bevel=0.04))
        up.append(box("up", (0.105, 0.26, 0.125), (s * 0.30, 1.20, 0), CLOTH, bevel=0.03))
        upM = join(up, name + "mesh")
        p = pivot(name, (s * 0.30, 1.42, 0))
        parent_keep(upM, p)
        fore = []
        fore.append(box("elbow", (0.10, 0.075, 0.10), (s * 0.30, 1.055, -0.01), DARK, bevel=0.02))
        fore.append(box("fo", (0.09, 0.22, 0.105), (s * 0.30, 0.93, -0.005), CLOTH, bevel=0.025))
        fore.append(box("wrist", (0.095, 0.05, 0.11), (s * 0.30, 0.83, -0.005), DARK, bevel=0.012))
        fore.append(box("glove", (0.085, 0.095, 0.09), (s * 0.30, 0.765, -0.015), DARK, bevel=0.02))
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
        thM = join(th, name + "mesh")
        p = pivot(name, (s * 0.13, 0.88, 0))
        parent_keep(thM, p)
        sh = []
        sh.append(box("kneepad", (0.125, 0.10, 0.065), (s * 0.13, 0.46, -0.075), DARK, bevel=0.02))
        sh.append(box("shin", (0.125, 0.34, 0.135), (s * 0.13, 0.27, 0), VEST, bevel=0.03))
        sh.append(box("ankle", (0.105, 0.09, 0.115), (s * 0.13, 0.13, 0), VEST, bevel=0.02))
        sh.append(box("boot", (0.135, 0.105, 0.235), (s * 0.13, 0.062, -0.03), DARK, bevel=0.022))
        sh.append(box("toe", (0.128, 0.065, 0.075), (s * 0.13, 0.05, -0.135), DARK, bevel=0.018))
        sh.append(box("sole", (0.145, 0.035, 0.26), (s * 0.13, 0.02, -0.035), RUBBER, bevel=0.008))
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
