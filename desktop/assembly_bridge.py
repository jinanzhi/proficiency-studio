"""Compile a Forma scene and prepare independently movable GLB parts."""
import os
from pathlib import Path
import subprocess
import tempfile
from blender_bridge import find_blender

FINISH = """
import bpy,sys
from mathutils import Vector
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=sys.argv[-2],merge_vertices=False)
parts=[obj for obj in bpy.context.scene.objects if obj.type=='MESH']
if not parts:
    raise ValueError('Empty assembly')
for obj in parts:
    mesh=obj.data
    if not mesh.polygons or mesh.validate():
        raise ValueError('Invalid geometry: '+obj.name)
    if not mesh.materials:
        m=bpy.data.materials.get('Satin') or bpy.data.materials.new('Satin')
        m.diffuse_color=(0.35,0.39,0.46,1)
        mesh.materials.append(m)
    if not obj.children:
        center=sum((Vector(v) for v in obj.bound_box),Vector())/8
        if center.length>1e-6:
            if mesh.users>1:
                mesh=obj.data=mesh.copy()
            for v in mesh.vertices:
                v.co-=center
            obj.matrix_world.translation+=obj.matrix_world.to_3x3()@center
            mesh.update()
bpy.context.view_layer.update()
# Pivot each assembly around its geometry while retaining world transforms.
for parent in [o for o in bpy.context.scene.objects if o.type=='EMPTY' and o.children]:
    corners=[child.matrix_world@Vector(v) for child in parent.children_recursive if child.type=='MESH' for v in child.bound_box]
    if not corners:
        continue
    center=Vector((min(axis)+max(axis))/2 for axis in zip(*corners))
    children=[(c,c.matrix_world.copy()) for c in parent.children]
    parent.matrix_world.translation=center
    bpy.context.view_layer.update()
    for child,world in children:
        child.matrix_world=world
    bpy.context.view_layer.update()
bpy.ops.export_scene.gltf(filepath=sys.argv[-1],export_format='GLB',export_cameras=False,export_lights=False)
"""

def assemble(source, output, node):
    cli=Path(os.environ['PROFICIENCY_ROOT'])/'apps/tools/forma/node_modules/forma-3d/bin/forma.mjs'
    target=Path(output).resolve()
    if target.parent!=Path.cwd().resolve() or target.suffix!='.glb' or target.exists():
        raise ValueError('Invalid output')
    with tempfile.TemporaryDirectory(dir=target.parent) as tmp:
        raw=Path(tmp)/'parts.glb'
        job=subprocess.run([node,cli,'eval','--scene','--strict','--out',raw,'-'],
            input=source.encode('utf8'),capture_output=True,cwd=tmp,timeout=55,
            env={**os.environ,'ELECTRON_RUN_AS_NODE':'1'})
        if job.returncode or not raw.exists():
            raise ValueError((job.stderr or job.stdout).decode('utf8','replace')[:800])
        blender=find_blender()
        if not blender:
            raise RuntimeError('Blender missing')
        final=Path(tmp)/'scene.glb'
        subprocess.run([blender,'-b','--factory-startup','--disable-autoexec','--python-exit-code','1',
                        '--python-expr',FINISH,'--',raw,final],check=True,timeout=100)
        final.rename(target)
