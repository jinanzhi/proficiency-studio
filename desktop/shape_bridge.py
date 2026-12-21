"""Single image to GLB. Only the child interpreter loads inference dependencies."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile

def generate_3d(image, output="model.glb", background="auto", grounded=False):
    from blender_bridge import find_blender
    home = Path(os.environ["PROFICIENCY_ROOT"]) / "apps"
    if background not in ("auto", "keep"):
        raise ValueError("background: auto/keep")
    target = Path(output).resolve()
    source = Path(image).resolve(strict=True)
    if target.suffix.lower() != ".glb" or target.parent != Path.cwd().resolve():
        raise ValueError("Use a .glb filename in the current directory")
    if target.exists():
        raise FileExistsError(target)
    with tempfile.TemporaryDirectory(dir=target.parent) as tmp:
        raw = Path(tmp) / "mesh.glb"
        final = Path(tmp) / "final.glb"
        shape=home / "hyshape"
        subprocess.run([home / "spar3d/env/Scripts/python.exe", "-I", "-B", shape / "worker.py",
                        source, raw, background, "1" if grounded else "0"], check=True, cwd=shape)
        blender = find_blender()
        if blender:
            subprocess.run([blender, "-b", "--factory-startup", "--disable-autoexec",
                            "--python-exit-code", "1", "--python-expr", CLEAN,
                            "--", raw, final], check=True, stdout=subprocess.DEVNULL)
        else:
            final = raw
        with final.open("rb") as f:
            if f.read(4) != b"glTF":
                raise ValueError("Invalid GLB")
        import shutil
        with final.open("rb") as src, target.open("xb") as dst:
            try:
                shutil.copyfileobj(src, dst)
                dst.flush()
            except OSError:
                dst.close()
                target.unlink(missing_ok=True)
                raise
    if os.environ.get("SHAPE_OUTPUT_LIST"):
        import json
        with open(os.environ["SHAPE_OUTPUT_LIST"], "a", encoding="utf8") as log:
            print(json.dumps(target.name),file=log)
    return str(target)

CLEAN = """
import bpy, sys
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=sys.argv[-2])
for obj in bpy.context.scene.objects:
    if obj.type == 'MESH':
        obj.data.validate()
        for face in obj.data.polygons:
            face.use_smooth = True
bpy.ops.export_scene.gltf(filepath=sys.argv[-1], export_format='GLB', export_cameras=False, export_lights=False)
"""
