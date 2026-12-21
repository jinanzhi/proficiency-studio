# Blender 3D 建模、场景与动画速查（按需加载）

复杂场景可用 bpy 导入 generate_3d 已导出的 GLB，按命名节点配置材质、约束和动画。保留各活动件的局部原点，导出新文件。

通过 `run_python` 导入内置模块 `blender_bridge` 即可驱动本机 Blender（零额外依赖）：

```python
from blender_bridge import find_blender, is_live_ready, exec_live, get_scene_info, render_headless
```

## 1. 两种模式选择
- **实时联动模式（用户在看 Blender 窗口）**：先调 `is_live_ready()` 检查 `127.0.0.1:9876`（Blender MCP 插件开启后监听此端口）。若返回 `True`，用 `exec_live(bpy_code)` 直接在用户当前视口建模/打灯/播动画；用 `get_scene_info()` 查看当前场景物体。
- **后台无头出图/出视频模式（默认最稳，无需开插件）**：用 `render_headless(bpy_code)` 启动 `blender --background --python`，把渲染好的 `.png` / `.mp4` / `.blend` 保存到当前目录 `.`（即 `os.path.abspath("render.png")`），`run_python` 结束后会自动在聊天里展示成品图或文件卡片。

## 2. 核显 / 32GB 内存渲染安全默认参数
- **快速预览可用 EEVEE**：
  - Blender 4.2+ / 5.x 引擎名为 `'BLENDER_EEVEE_NEXT'`（若报错再回退 `'BLENDER_EEVEE'`）。
  - 采样数：`scene.eevee.taa_render_samples = 32`（预览 16，精修 64）。
- **需要真实光追再用 Cycles CPU**：
  - `scene.render.engine = 'CYCLES'`, `scene.cycles.device = 'CPU'`, `scene.cycles.samples = 48`, `scene.cycles.use_denoising = True`。
- **分辨率**：静帧 `1280x720` 或 `1024x1024`；动画 `960x540` @ `24 fps`（3–6 秒，72–144 帧），避免超时。

## 3. Blender 5.x 常见 `bpy` 规范与避坑
- **清场**：`bpy.ops.wm.read_factory_settings(use_empty=True)` 比逐个 delete 更干净，且无残留默认方块/灯光。
- **Principled BSDF 材质**：Blender 4.0+/5.x 中用 `'Subsurface Weight'`、`'Specular IOR Level'`、`'Coat Weight'`、`'Emission Color'` / `'Emission Strength'`（旧版 `'Subsurface'` / `'Specular'` 已废弃）。
- **输出 MP4 动画**：
  ```python
  scene.render.image_settings.file_format = 'FFMPEG'
  scene.render.ffmpeg.format = 'MPEG4'
  scene.render.ffmpeg.codec = 'H264'
  scene.render.ffmpeg.constant_rate_factor = 'MEDIUM'
  scene.render.filepath = os.path.abspath("anim.mp4")
  bpy.ops.render.render(animation=True)
  ```
- **相机对准目标（防拍空）**：给相机加 `TRACK_TO` 约束指向一个 `Empty` 目标点，比手算欧拉角稳得多。
- **光滑着色**：先选中对象再调 `bpy.ops.object.shade_smooth()`，或直接写 `for p in mesh.polygons: p.use_smooth = True`。

## 4. 最小可运行后台出图模板
```python
import os
from blender_bridge import render_headless

out_png = os.path.abspath("scene.png").replace("\\", "/")
code = f"""
import bpy, math
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
try:
    scene.render.engine = 'BLENDER_EEVEE_NEXT'
except Exception:
    scene.render.engine = 'BLENDER_EEVEE'
scene.render.resolution_x, scene.render.resolution_y = 1024, 1024
scene.render.filepath = r"{out_png}"

# 地面 + 主体
bpy.ops.mesh.primitive_plane_add(size=12, location=(0, 0, 0))
bpy.ops.mesh.primitive_monkey_add(size=2, location=(0, 0, 1.2))
suz = bpy.context.active_object
bpy.ops.object.shade_smooth()
bpy.ops.object.modifier_add(type='SUBSURF')
suz.modifiers['Subdivision'].levels = 2
suz.modifiers['Subdivision'].render_levels = 2

# 材质
mat = bpy.data.materials.new("Ceramic")
mat.use_nodes = True
bsdf = mat.node_tree.nodes["Principled BSDF"]
bsdf.inputs["Base Color"].default_value = (0.15, 0.55, 0.85, 1.0)
bsdf.inputs["Roughness"].default_value = 0.2
suz.data.materials.append(mat)

# 三点布光 + 相机追踪
bpy.ops.object.light_add(type='AREA', location=(4, -4, 5))
key = bpy.context.active_object; key.data.energy = 300; key.data.size = 3
bpy.ops.object.empty_add(location=(0, 0, 1.1))
target = bpy.context.active_object
bpy.ops.object.camera_add(location=(4.2, -4.5, 2.8))
cam = bpy.context.active_object
c = cam.constraints.new(type='TRACK_TO')
c.target = target; c.track_axis = 'TRACK_NEGATIVE_Z'; c.up_axis = 'UP_Y'
scene.camera = cam

bpy.ops.render.render(write_still=True)
"""
res = render_headless(code)
print(res["ok"], res["stderr"][-400:])
```

## 5. 配合网页 3D 游戏：导出 `.glb` 资产
当用户要求“用 Blender 建模并做 3D 游戏”时，先用 Blender 建好带材质的低模/中模资产，直接导出为单文件 `.glb` 到当前会话工作目录：
```python
bpy.ops.export_scene.gltf(
    filepath=os.path.abspath("car.glb"),
    export_format='GLB',
    use_selection=False,
    export_materials='EXPORT',
    export_apply=True
)
```
- 导出后既可通过文件卡片交给用户导入 Godot/Unity，也可直接在单文件 HTML 网页游戏中用 Three.js `GLTFLoader` 加载（若需离线免跨域，可将小型 `.glb` 用 Python 转 Base64 data URL 嵌入 HTML 中给 `GLTFLoader.parse()` 直接加载）。
- 后台无头进程运行完立即退出并释放全部内存，所有 `.glb`/`.png`/`.mp4` 产物均落在当前会话隔离目录，删除会话清空回收站即可一键清理。
