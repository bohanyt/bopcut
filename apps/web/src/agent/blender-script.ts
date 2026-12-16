// What Open in Blender runs in Blender (agent/blender-server.ts writes it beside the model's copy). It loads
// the model, adds Save to bopcut (Ctrl+S, a button above the 3D view and in the File menu), and sends each
// save back as a GLB. Ours, under bopcut's MIT license; Blender itself is a separate program.
export const BLENDER_SCRIPT = String.raw`# Written by bopcut (MIT): loads a clip's 3D model and sends it back with Save to bopcut.
import json
import os
import sys
import urllib.error
import urllib.request

import bpy

with open(sys.argv[sys.argv.index("--") + 1], encoding="utf-8") as file:
    SESSION = json.load(file)

# By extension: the first importer this Blender has. Newer versions replaced the older ones.
IMPORTERS = {
    ".glb": ("import_scene.gltf",),
    ".gltf": ("import_scene.gltf",),
    ".fbx": ("import_scene.fbx", "wm.fbx_import"),
    ".obj": ("wm.obj_import", "import_scene.obj"),
    ".dae": ("wm.collada_import",),
    ".stl": ("wm.stl_import", "import_mesh.stl"),
    ".ply": ("wm.ply_import", "import_mesh.ply"),
}


def operator(name):
    group, action = name.split(".")
    found = getattr(getattr(bpy.ops, group), action)
    try:
        found.get_rna_type()
    except KeyError:
        return None
    return found


def once_open(action):
    """Runs the action when Blender's window has its size and can show something."""
    def run():
        with bpy.context.temp_override(window=bpy.context.window_manager.windows[0]):
            action()
    if not bpy.app.background:
        bpy.app.timers.register(run, first_interval=0.2)


def say(text):
    print("bopcut:", text)
    lines = text.split("\n")
    once_open(lambda: bpy.context.window_manager.popup_menu(
        lambda menu, _context: [menu.layout.label(text=line) for line in lines], title="bopcut", icon="ERROR"))


def load():
    # Blender opens with its own scene: the model takes its place.
    for thing in list(bpy.data.objects):
        bpy.data.objects.remove(thing, do_unlink=True)
    extension = os.path.splitext(SESSION["model"])[1].lower()
    importer = next(filter(None, map(operator, IMPORTERS.get(extension, ()))), None)
    if importer is None:
        raise RuntimeError("This version of Blender cannot open " + extension + " files.")
    importer(filepath=SESSION["model"])
    if not bpy.data.objects:
        raise RuntimeError("Blender found nothing in the file.")


def show():
    """Looks at the whole model, with its materials."""
    for window in bpy.context.window_manager.windows:
        for area in window.screen.areas:
            if area.type != "VIEW_3D":
                continue
            area.spaces.active.shading.type = "MATERIAL"
            region = next((region for region in area.regions if region.type == "WINDOW"), None)
            if region:
                with bpy.context.temp_override(window=window, area=area, region=region):
                    bpy.ops.view3d.view_all()


def send():
    data = json.dumps({"session": SESSION["id"], "token": SESSION["token"]}).encode("utf-8")
    request = urllib.request.Request(SESSION["url"], data=data, headers={"Content-Type": "application/json"})
    # bopcut runs on this computer: never through a proxy.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(request, timeout=60):
            return
    except urllib.error.HTTPError as error:
        try:
            reason = json.loads(error.read())["error"]
        except (ValueError, KeyError, TypeError):
            reason = "bopcut answered " + str(error.code) + "."
        raise RuntimeError(reason) from None
    except OSError:
        raise RuntimeError("bopcut is not running. Start it, open the project, then save again.") from None


class BOPCUT_OT_save(bpy.types.Operator):
    bl_idname = "bopcut.save"
    bl_label = "Save to bopcut"
    bl_description = "Send the model back to its clip in bopcut"

    def execute(self, context):
        if not any(thing.type in {"MESH", "CURVE", "SURFACE", "META", "FONT"} for thing in context.scene.objects):
            self.report({"ERROR"}, "There is no object to save.")
            return {"CANCELLED"}
        # Changes made in Edit Mode are written to the mesh when it is left.
        active = context.view_layer.objects.active
        mode = active.mode if active else "OBJECT"
        if mode != "OBJECT":
            bpy.ops.object.mode_set(mode="OBJECT")
        # Modifiers are part of how the model looks, but applying them would drop shape keys.
        keys = any(thing.type == "MESH" and thing.data.shape_keys for thing in bpy.data.objects)
        try:
            bpy.ops.export_scene.gltf(filepath=SESSION["export"], export_format="GLB", export_extras=True, export_apply=not keys)
            send()
        except RuntimeError as error:
            self.report({"ERROR"}, str(error).strip())
            return {"CANCELLED"}
        finally:
            if mode != "OBJECT":
                bpy.ops.object.mode_set(mode=mode)
        self.report({"INFO"}, "Sent to bopcut")
        return {"FINISHED"}


def button(self, _context):
    self.layout.operator(BOPCUT_OT_save.bl_idname, icon="EXPORT")


bpy.utils.register_class(BOPCUT_OT_save)
bpy.types.VIEW3D_HT_header.append(button)
bpy.types.TOPBAR_MT_file.prepend(button)
keys = bpy.context.window_manager.keyconfigs.addon
if keys:
    # Ctrl+S (Cmd+S on a Mac) saves to bopcut here; Save As still writes a .blend file.
    keymap = keys.keymaps.new(name="Window", space_type="EMPTY")
    keymap.keymap_items.new(BOPCUT_OT_save.bl_idname, "S", "PRESS", ctrl=True)
    if sys.platform == "darwin":
        keymap.keymap_items.new(BOPCUT_OT_save.bl_idname, "S", "PRESS", oskey=True)

try:
    load()
    once_open(show)
except Exception as error:
    say("The model could not be opened.\n" + str(error).strip())
`;
