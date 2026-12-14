"""Builds Squad World's 3D assets with Blender (headless, via the `bpy` package).

    python -m venv .bl && .bl/bin/pip install bpy
    .bl/bin/python blender/build_assets.py public/models

Writes island.glb, bot.glb, tree.glb and rocks.glb. Everything is modelled from code so the
assets can be regenerated and tweaked; materials are named (Shell, Accent, Visor, ...) so the
app can recolour them per agent.
"""
import math
import random
import sys
from pathlib import Path


import bpy  # noqa: E402  (must come before bmesh)
import bmesh
from mathutils import Vector, noise

OUT = Path(sys.argv[-1] if len(sys.argv) > 1 else "public/models")
OUT.mkdir(parents=True, exist_ok=True)
random.seed(7)


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def material(name, color, rough=0.5, metal=0.0, emit=None, emit_strength=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if emit:
        b.inputs["Emission Color"].default_value = (*emit, 1)
        b.inputs["Emission Strength"].default_value = emit_strength
    return m


def vertex_material(name, rough=0.9):
    """A material that takes its colour from the mesh's vertex colours (exported as COLOR_0)."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    attr = nt.nodes.new("ShaderNodeVertexColor")
    attr.layer_name = "Col"
    b = nt.nodes["Principled BSDF"]
    nt.links.new(attr.outputs["Color"], b.inputs["Base Color"])
    b.inputs["Roughness"].default_value = rough
    return m


def finish(obj, subdiv=0, smooth=True, bevel=0.0):
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    if bevel:
        mod = obj.modifiers.new("bevel", "BEVEL")
        mod.width = bevel
        mod.segments = 3
    if subdiv:
        mod = obj.modifiers.new("subd", "SUBSURF")
        mod.levels = subdiv
        mod.render_levels = subdiv
    for mod in list(obj.modifiers):
        bpy.ops.object.modifier_apply(modifier=mod.name)
    if smooth:
        bpy.ops.object.shade_smooth()
    obj.select_set(False)
    return obj


def export(name, objects=None):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objects or bpy.context.scene.objects:
        o.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=str(OUT / name), export_format="GLB", use_selection=True,
        export_apply=True, export_yup=True, export_draco_mesh_compression_enable=False,
    )
    print("wrote", OUT / name)


def paint(obj, fn):
    """Vertex colours from a function of the vertex position."""
    me = obj.data
    if "Col" not in me.color_attributes:
        me.color_attributes.new("Col", "BYTE_COLOR", "CORNER")
    col = me.color_attributes["Col"]
    for poly in me.polygons:
        for li in poly.loop_indices:
            v = me.vertices[me.loops[li].vertex_index].co
            col.data[li].color = (*fn(v), 1)


def mix(a, b, t):
    t = max(0.0, min(1.0, t))
    return tuple(x + (y - x) * t for x, y in zip(a, b))


# ---------------------------------------------------------------------------
# Floating island: flat plaza on top, soft rim, rocky stalactite underside
# ---------------------------------------------------------------------------
def island(name, radius, depth, seed):
    bpy.ops.mesh.primitive_cylinder_add(vertices=64, radius=radius, depth=1, location=(0, 0, 0))
    obj = bpy.context.active_object
    obj.name = name
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    # Extrude the bottom face down in rings that shrink into a rocky point.
    bottom = [f for f in bm.faces if f.normal.z < -0.5][0]
    rings = 7
    for i in range(rings):
        r = bmesh.ops.extrude_face_region(bm, geom=[bottom])
        verts = [e for e in r["geom"] if isinstance(e, bmesh.types.BMVert)]
        k = (i + 1) / rings
        s = (1 - k) ** 0.75 * 0.92 + 0.02
        for v in verts:
            v.co.x *= s / max(0.02, ((1 - (i / rings)) ** 0.75 * 0.92 + 0.02)) if i else s
            v.co.y *= s / max(0.02, ((1 - (i / rings)) ** 0.75 * 0.92 + 0.02)) if i else s
            v.co.z -= depth / rings
        bottom = [f for f in r["geom"] if isinstance(f, bmesh.types.BMFace)][0]
    bm.to_mesh(obj.data)
    bm.free()
    finish(obj, subdiv=1, smooth=False)
    # Rock displacement, strongest underneath; the top stays flat for the stations.
    off = Vector((seed * 13.1, seed * 7.7, seed * 3.3))
    for v in obj.data.vertices:
        p = v.co
        if p.z > 0.45:
            continue
        under = min(1.0, (0.45 - p.z) / 1.5)
        n = noise.fractal(p * 0.32 + off, 0.6, 2.2, 4)
        out = Vector((p.x, p.y, 0)).normalized() if (p.x or p.y) else Vector()
        v.co += out * n * 1.6 * under + Vector((0, 0, n * 0.8 * under))
    top_col, rim_col = (0.105, 0.125, 0.19), (0.16, 0.17, 0.22)
    rock_hi, rock_lo = (0.21, 0.19, 0.2), (0.07, 0.065, 0.085)

    def col(p):
        if p.z > 0.49:
            return top_col
        if p.z > 0.0:
            return rim_col
        return mix(rock_hi, rock_lo, -p.z / depth + noise.noise(p * 0.8) * 0.25)

    paint(obj, col)
    obj.data.materials.append(vertex_material(f"{name}Rock"))
    bpy.ops.object.shade_auto_smooth(angle=math.radians(40)) if hasattr(bpy.ops.object, "shade_auto_smooth") else None
    return obj


reset()
main = island("Island", 24, 16, 1)
main.location.z = -0.5
lab = island("LabIsland", 5.2, 6, 2)
lab.location = (29, 9, -0.5)  # Blender Z-up: (x, -z) in three.js space
export("island.glb")

# ---------------------------------------------------------------------------
# Floating rocks
# ---------------------------------------------------------------------------
reset()
rocks = []
for i in range(4):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=3, radius=1)
    o = bpy.context.active_object
    o.name = f"Rock{i}"
    off = Vector((i * 3.1, i * 1.7, 0))
    for v in o.data.vertices:
        v.co *= 1 + noise.fractal(v.co * 1.3 + off, 0.6, 2.0, 3) * 0.35
        if v.co.z < 0:
            v.co.z *= 1.9
    paint(o, lambda p: mix((0.2, 0.19, 0.21), (0.08, 0.075, 0.095), -p.z / 2))
    o.data.materials.append(vertex_material("FloatRock"))
    bpy.ops.object.shade_flat()
    o.location.x = i * 4
    rocks.append(o)
export("rocks.glb")

# ---------------------------------------------------------------------------
# Stylised tree: tapered trunk + clustered round crown
# ---------------------------------------------------------------------------
reset()
bark = material("Bark", (0.16, 0.1, 0.08), rough=0.9)
leaf = material("Leaf", (0.16, 0.32, 0.36), rough=0.7)
bpy.ops.mesh.primitive_cone_add(vertices=10, radius1=0.16, radius2=0.08, depth=1.4, location=(0, 0, 0.7))
trunk = bpy.context.active_object
trunk.name = "Trunk"
trunk.data.materials.append(bark)
finish(trunk)
blobs = []
for (x, y, z, r) in [(0, 0, 1.75, 0.62), (0.35, 0.1, 1.5, 0.42), (-0.3, -0.15, 1.55, 0.45), (0.05, 0.3, 2.15, 0.38)]:
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=r, location=(x, y, z))
    b = bpy.context.active_object
    for v in b.data.vertices:
        v.co *= 1 + noise.noise(v.co * 3 + Vector((x, y, z))) * 0.12
    b.data.materials.append(leaf)
    bpy.ops.object.shade_flat()
    blobs.append(b)
bpy.ops.object.select_all(action="DESELECT")
for b in blobs:
    b.select_set(True)
bpy.context.view_layer.objects.active = blobs[0]
bpy.ops.object.join()
blobs[0].name = "Crown"
export("tree.glb")

# ---------------------------------------------------------------------------
# Robot: smooth subdivided shell. Parts are separate, named objects so the app
# can animate them (arms swing from the shoulder, head turns, bulb blinks).
# ---------------------------------------------------------------------------
reset()
shell = material("Shell", (0.9, 0.91, 0.95), rough=0.28, metal=0.05)
accent = material("Accent", (0.55, 0.5, 0.95), rough=0.35)
visor = material("Visor", (0.01, 0.012, 0.02), rough=0.08, emit=(0.6, 0.55, 1.0), emit_strength=3.0)
joint = material("Joint", (0.12, 0.13, 0.17), rough=0.5, metal=0.4)


def rounded_box(name, size, loc, mat, subdiv=2, taper=0.0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc)
    o = bpy.context.active_object
    o.name = name
    o.scale = size
    bpy.ops.object.transform_apply(scale=True)
    if taper:
        for v in o.data.vertices:
            if v.co.z < 0:
                v.co.x *= 1 - taper
                v.co.y *= 1 - taper
    o.data.materials.append(mat)
    return finish(o, subdiv=subdiv)


def set_origin(o, point):
    bpy.context.scene.cursor.location = point
    bpy.ops.object.select_all(action="DESELECT")
    o.select_set(True)
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.origin_set(type="ORIGIN_CURSOR")
    o.select_set(False)


# Blender is Z-up and the bot faces -Y here (exported as three.js -Z = towards its desk).
torso = rounded_box("Torso", (0.82, 0.62, 0.86), (0, 0, 1.02), shell, taper=0.18)
belt = rounded_box("Belt", (0.86, 0.66, 0.16), (0, 0, 0.66), accent, subdiv=2)
chest = rounded_box("Chest", (0.34, 0.06, 0.2), (0, -0.31, 1.12), visor, subdiv=1)
head = rounded_box("Head", (0.86, 0.74, 0.66), (0, 0, 1.86), shell, subdiv=3)
face = rounded_box("Visor", (0.7, 0.1, 0.32), (0, -0.33, 1.88), visor, subdiv=2)
bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=0.025, depth=0.34, location=(0, 0, 2.35))
stalk = bpy.context.active_object
stalk.name = "Stalk"
stalk.data.materials.append(joint)
bpy.ops.mesh.primitive_uv_sphere_add(segments=20, ring_count=12, radius=0.085, location=(0, 0, 2.55))
bulb = bpy.context.active_object
bulb.name = "Bulb"
bulb.data.materials.append(visor)
finish(bulb)
for side, label in ((-1, "L"), (1, "R")):
    arm = rounded_box(f"Arm{label}", (0.19, 0.19, 0.6), (side * 0.56, 0, 1.0), shell, subdiv=2)
    set_origin(arm, (side * 0.56, 0, 1.28))  # shoulder pivot
    hand = rounded_box(f"Hand{label}", (0.2, 0.2, 0.18), (side * 0.56, 0, 0.62), accent, subdiv=2)
    hand.parent = arm
    hand.matrix_parent_inverse = arm.matrix_world.inverted()
    leg = rounded_box(f"Leg{label}", (0.24, 0.3, 0.42), (side * 0.2, 0, 0.23), joint, subdiv=2)
    foot = rounded_box(f"Foot{label}", (0.28, 0.4, 0.14), (side * 0.2, -0.05, 0.06), accent, subdiv=2)
for side in (-1, 1):
    ear = rounded_box(f"Ear{side}", (0.08, 0.22, 0.22), (side * 0.45, 0, 1.88), accent, subdiv=2)
    ear.parent = head
    ear.matrix_parent_inverse = head.matrix_world.inverted()
for part in (face, stalk, bulb):
    part.parent = head
    part.matrix_parent_inverse = head.matrix_world.inverted()
set_origin(head, (0, 0, 1.55))  # neck pivot
export("bot.glb")
print("done")
