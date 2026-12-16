# Send to bopcut: a Blender add-on that puts a scene on the timeline of the project open in bopcut, as a 3D scene with
# each object as its own clip, seen through the scene's camera. See docs/agent/models.md, "Sending a scene from Blender".
# SPDX-License-Identifier: MIT
import json
import os
import struct
import urllib.error
import urllib.request
from math import asin, atan, atan2, cos, degrees, radians, sin, tan

import bpy
from mathutils import Vector

bl_info = {
    "name": "Send to bopcut",
    "author": "bopcut",
    "version": (1, 1, 0),
    "blender": (4, 2, 0),
    "location": "3D View > Sidebar > bopcut, File > Export",
    "description": "Put the scene's objects on the timeline of the project open in bopcut",
    "category": "Import-Export",
}

ADDRESS = "http://127.0.0.1:3000"
# What a GLB can hold, and the narrowest angle bopcut's camera takes.
DRAWN = {"MESH", "CURVE", "SURFACE", "META", "FONT"}
NARROWEST = radians(5)


def instanced(thing):
    """The collection an empty stands for, or None."""
    return thing.instance_collection if thing.type == "EMPTY" and thing.instance_type == "COLLECTION" else None


def parents(thing):
    while thing.parent:
        thing = thing.parent
        yield thing


def above(thing):
    """All the object moves with, nearest first: the armature that bends it, or else its parent, and so on."""
    seen = {thing}
    while thing:
        bones = next((part.object for part in thing.modifiers if part.type == "ARMATURE" and part.object), None)
        # An armature can also hang from the very mesh it bends.
        thing = bones if bones and thing not in parents(bones) else thing.parent
        if thing in seen:
            return
        seen.add(thing)
        if thing:
            yield thing


def picked(context):
    """The selected objects that count: a selected camera or light does not mean "only this"."""
    return [thing for thing in context.selected_objects if thing.type not in {"CAMERA", "LIGHT", "LIGHT_PROBE", "SPEAKER"}]


def families(context):
    """The objects to send: the selected ones with all that is parented to them, or else every visible one.
    An object goes with the topmost chosen object above it, as one clip: [[top, member, ...], ...]."""
    selected = dict.fromkeys(thing for top in picked(context) for thing in (top, *top.children_recursive))
    chosen = [thing for thing in selected or context.view_layer.objects if thing.visible_get()]
    known, groups = set(chosen), {}
    for thing in chosen:
        top = next((each for each in reversed(list(above(thing))) if each in known), thing)
        groups.setdefault(top, [top])
        if thing != top:
            groups[top].append(thing)
    return [group for group in groups.values() if any(thing.type in DRAWN or instanced(thing) for thing in group)]


def corners(context, group):
    """The corners of the objects' boxes, in the scene."""
    graph = context.evaluated_depsgraph_get()
    points = []
    for thing in group:
        thing = thing.evaluated_get(graph)
        if thing.type in DRAWN:
            points += [thing.matrix_world @ Vector(corner) for corner in thing.bound_box]
        elif instanced(thing):
            collection = instanced(thing)
            points += [thing.matrix_world @ (part.matrix_world @ Vector(corner) - collection.instance_offset)
                       for part in collection.all_objects if part.type in DRAWN for corner in part.bound_box]
    return points or [group[0].matrix_world.translation.copy()]


def view(context, points):
    """The scene camera as (back, up, look-at point, distance, vertical angle); without one, a view from the front."""
    middle = sum(points, Vector()) / len(points)
    camera = context.scene.camera
    if camera is None or camera.type != "CAMERA":
        angle, tilt = radians(45), radians(10)
        size = max((point - middle).length for point in points) or 1
        return Vector((0, -cos(tilt), sin(tilt))), Vector((0, sin(tilt), cos(tilt))), middle, size / sin(angle / 2), angle
    # As it is at this frame, its lens too.
    camera = camera.evaluated_get(context.evaluated_depsgraph_get())
    matrix = camera.matrix_world
    turn = matrix.to_quaternion()
    back, up = turn @ Vector((0, 0, 1)), turn @ Vector((0, 1, 0))
    # It looks at a point as far away as the objects are, so turning the camera in bopcut goes around them.
    distance = max(0.1, (matrix.translation - middle).dot(back))
    target = matrix.translation - back * distance
    frame = camera.data.view_frame(scene=context.scene)
    half = (max(corner.y for corner in frame) - min(corner.y for corner in frame)) / 2
    if camera.data.type != "ORTHO":
        angle = 2 * atan(half / -frame[0].z)
        if angle >= NARROWEST:
            return back, up, target, distance, angle
        half = distance * tan(angle / 2)
    # bopcut has no orthographic camera, nor a longer lens: at its narrowest angle, from where the objects are as
    # large, the picture is nearly the same.
    return back, up, target, half / tan(NARROWEST / 2), NARROWEST


def y_up(point):
    """Blender's Z points up, glTF's and bopcut's Y."""
    return Vector((point.x, point.z, -point.y))


def settings(back, up, target, distance, angle):
    """The view as bopcut's camera params: around the look-at point, above it, and rolled."""
    back, up, target = y_up(back), y_up(up), y_up(target)
    if abs(back.y) > sin(radians(89)):
        # Straight down or up: only the top of the picture says which way it is turned.
        flat = -up if back.y > 0 else up
        orbit = atan2(flat.x, flat.z)
    else:
        orbit = atan2(back.x, back.z)
    right = Vector((cos(orbit), 0, -sin(orbit)))
    values = {
        "cameraOrbit": degrees(orbit),
        "cameraElevation": degrees(asin(max(-1, min(1, back.y)))),
        "cameraRoll": degrees(atan2(-up.dot(right), up.dot(back.cross(right)))),
        "cameraTargetX": target.x, "cameraTargetY": target.y, "cameraTargetZ": target.z,
        "cameraDistance": distance, "cameraFov": degrees(angle),
    }
    return {key: round(value, 6) for key, value in values.items()}


def moves(group):
    """Whether the objects, or what they hang from, may change over the scene's frames."""
    for thing in {each for member in group for each in (member, *above(member))}:
        bones = thing.pose.bones if thing.pose else ()
        if thing.constraints or thing.rigid_body or any(bone.constraints for bone in bones):
            return True
        for owner in (thing, getattr(thing.data, "shape_keys", None), thing.data if thing.type == "CAMERA" else None):
            data = owner and owner.animation_data
            if data and (data.action or data.nla_tracks or data.drivers):
                return True
    return False


def flight(context, points):
    """The view at each of the scene's frames, when its camera moves or markers hand over to another one; else None."""
    scene = context.scene
    cameras = {marker.camera for marker in scene.timeline_markers if marker.camera} | ({scene.camera} if scene.camera else set())
    if len(cameras) < 2 and not moves(cameras):
        return None
    values, cuts, before = {}, [], None
    for index, frame in enumerate(range(scene.frame_start, scene.frame_end + 1)):
        scene.frame_set(frame)
        for key, value in settings(*view(context, points)).items():
            values.setdefault(key, []).append(value)
        if index and scene.camera != before:
            cuts.append(index)
        before = scene.camera
    return {"step": scene.render.fps_base / scene.render.fps, "values": values, "cuts": cuts}


def export(group, path, moving):
    """Writes the objects as one GLB, at their place in the scene."""
    bpy.ops.object.select_all(action="DESELECT")
    for thing in group:
        thing.select_set(True)
        if not thing.select_get():
            raise RuntimeError("“" + thing.name + "” cannot be selected. Allow it for its collection, then send again.")
    # Modifiers are part of how the model looks, but applying them would drop shape keys.
    keys = any(thing.type == "MESH" and thing.data.shape_keys for thing in group)
    # The scene's frames as they play, from 0, so clips that start together move together.
    bpy.ops.export_scene.gltf(
        filepath=path, export_format="GLB", use_selection=True, export_extras=True, export_apply=not keys,
        export_animations=moving, export_animation_mode="SCENE", export_anim_slide_to_zero=True)
    paint(path)


def paint(path):
    """Gives what has no material the plain grey that Blender shows it in. A GLB without one means bare metal, which is black where no light falls."""
    with open(path, "rb") as file:
        head, rest = file.read(20), file.read()
    size = struct.unpack("<I", head[12:16])[0]
    scene = json.loads(rest[:size])
    bare = [part for mesh in scene.get("meshes", []) for part in mesh["primitives"] if "material" not in part]
    if not bare:
        return
    materials = scene.setdefault("materials", [])
    for part in bare:
        part["material"] = len(materials)
    materials.append({"name": "Plain", "doubleSided": True, "pbrMetallicRoughness": {"baseColorFactor": [0.8, 0.8, 0.8, 1], "metallicFactor": 0}})
    text = json.dumps(scene, separators=(",", ":")).encode("utf-8")
    text += b" " * (-len(text) % 4)
    with open(path, "wb") as file:
        file.write(struct.pack("<4sIIII", b"glTF", 2, 20 + len(text) + len(rest) - size, len(text), 0x4E4F534A) + text + rest[size:])


def address(context):
    addon = context.preferences.addons.get(__name__)
    return (addon.preferences.address if addon else ADDRESS).rstrip("/")


def ask(context, action, body):
    request = urllib.request.Request(
        address(context) + "/api/agent/blender/" + action, data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json"})
    # bopcut runs on this computer: never through a proxy.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(request, timeout=120) as answer:
            return json.load(answer)
    except urllib.error.HTTPError as error:
        try:
            reason = json.loads(error.read())["error"]
        except (ValueError, KeyError, TypeError):
            reason = "bopcut answered " + str(error.code) + "."
        raise RuntimeError("Update bopcut to send it a scene." if reason == "Not found" else reason) from None
    except (OSError, ValueError):
        raise RuntimeError("bopcut does not answer at " + address(context) + ". Start it and open a project, then send again.") from None


class BOPCUT_OT_send_scene(bpy.types.Operator):
    bl_idname = "bopcut.send_scene"
    bl_label = "Send to bopcut"
    bl_description = "Put the selected objects (or all visible ones) on the timeline of the project open in bopcut, as one 3D scene"

    def execute(self, context):
        active = context.view_layer.objects.active
        mode = active.mode if active else "OBJECT"
        if mode != "OBJECT":
            bpy.ops.object.mode_set(mode="OBJECT")
        selected, frame = list(context.selected_objects), context.scene.frame_current
        groups = families(context)
        # What is sent is selected for the export, also what is kept from being selected.
        locked = [thing for group in groups for thing in group if thing.hide_select]
        try:
            if not groups:
                raise RuntimeError("There is no object to send" + (" among the selected ones." if picked(context) else "."))
            return self.send(context, groups, locked)
        except (RuntimeError, OSError) as error:
            self.report({"ERROR"}, str(error).strip())
            return {"CANCELLED"}
        finally:
            context.window_manager.progress_end()
            if context.scene.frame_current != frame:
                context.scene.frame_set(frame)
            bpy.ops.object.select_all(action="DESELECT")
            for thing in selected:
                thing.select_set(True)
            for thing in locked:
                thing.hide_select = True
            if mode != "OBJECT":
                bpy.ops.object.mode_set(mode=mode)

    def send(self, context, groups, locked):
        boxes = [corners(context, group) for group in groups]
        points = [point for box in boxes for point in box]
        back, up, target, distance, angle = view(context, points)
        # What reaches farthest away (a floor, a wall) goes to the bottom, and of two that reach equally far (a box on a
        # floor, seen from above) the flatter one: laid flat again in bopcut, clips cover one another whole.
        near = [[point.dot(back) for point in box] for box in boxes]
        depth = [(round(min(each), 3), max(each)) for each in near]
        groups = [groups[index] for index in sorted(range(len(groups)), key=depth.__getitem__)]
        # Asked first: with no project open, nothing is exported in vain.
        opened = ask(context, "scene", {})
        if not os.path.isdir(opened["folder"]):
            raise RuntimeError("bopcut has to run on this computer.")
        if len(groups) > opened["most"]:
            raise RuntimeError("bopcut takes at most " + str(opened["most"]) + " clips at once, and these are " + str(len(groups)) + ". Select fewer objects, or parent the ones that belong together.")
        context.window_manager.progress_begin(0, len(groups))
        moving = [moves(group) for group in groups]
        for thing in locked:
            thing.hide_select = False
        context.view_layer.update()
        for index, group in enumerate(groups):
            export(group, os.path.join(opened["folder"], "save-" + str(index + 1) + ".glb"), moving[index])
            context.window_manager.progress_update(index + 1)
        scene = context.scene
        seconds = (scene.frame_end - scene.frame_start + 1) / (scene.render.fps / scene.render.fps_base)
        flown = flight(context, points)
        ask(context, "send", {
            "session": opened["session"], "token": opened["token"], "objects": [group[0].name for group in groups],
            "camera": {key: each[0] for key, each in flown["values"].items()} if flown else settings(back, up, target, distance, angle),
            "move": flown, "seconds": seconds if flown or any(moving) else None,
        })
        self.report({"INFO"}, "Sent to “" + opened["project"] + "”: " + ("1 clip" if len(groups) == 1 else "a 3D scene with " + str(len(groups)) + " objects"))
        return {"FINISHED"}


class BOPCUT_PT_scene(bpy.types.Panel):
    bl_label = "bopcut"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "bopcut"

    def draw(self, context):
        self.layout.label(text="Selected objects" if picked(context) else "All visible objects")
        self.layout.operator(BOPCUT_OT_send_scene.bl_idname, icon="EXPORT")
        if not context.scene.camera:
            self.layout.label(text="No camera: seen from the front")


class BOPCUT_Preferences(bpy.types.AddonPreferences):
    bl_idname = __name__
    address: bpy.props.StringProperty(name="bopcut's address", default=ADDRESS)

    def draw(self, _context):
        self.layout.prop(self, "address")


def menu(self, _context):
    self.layout.operator(BOPCUT_OT_send_scene.bl_idname)


CLASSES = (BOPCUT_OT_send_scene, BOPCUT_PT_scene, BOPCUT_Preferences)


def register():
    for each in CLASSES:
        bpy.utils.register_class(each)
    bpy.types.TOPBAR_MT_file_export.append(menu)


def unregister():
    bpy.types.TOPBAR_MT_file_export.remove(menu)
    for each in reversed(CLASSES):
        bpy.utils.unregister_class(each)
