# Godot 4 游戏
1. 按玩法设计操作和目标。复用已有资产，缺少的按需制作。需要独立控制的部件可用 assembly 分件，按导出的节点名驱动。
2. 用 edit_file 编辑工程。新项目可参考下方最小结构。
3. 每次 run_python 都是新进程，随调用导入所用接口。相对工程目录与 edit_file 一致，资产传实际文件名。
```python
from creative_kit import stage_godot_asset, check_godot_project, launch_godot_game
# 有模型时先调用 stage_godot_asset(文件名, 工程目录)，在脚本中 load(返回路径).instantiate()
print(check_godot_project("game"))
```
4. 修复运行错误后交付工程位置、操作说明。试玩用 launch_godot_game。
## 极简工程模板（降低手写 `.tscn` 出错率）
用 `main.gd` 在 `_ready()` 中程序化组装场景、灯光、物理体与 HUD，`main.tscn` 仅需 4 行：
```ini
[gd_scene load_steps=2 format=3]
[ext_resource type="Script" path="res://scripts/main.gd" id="1"]
[node name="Main" type="Node"]
script = ExtResource("1")
```

`project.godot` 最小配置（Godot 4.x，支持 Jolt Physics）：
```ini
config_version=5

[application]
config/name="Local Game"
run/main_scene="res://main.tscn"
config/features=PackedStringArray("4.8", "GL Compatibility")

[display]
window/size/viewport_width=1280
window/size/viewport_height=720

[physics]
3d/physics_engine="Jolt Physics"
```


模板的 res://scripts/main.gd 继承 Node，使用 Node3D 或 Node2D 时同步修改场景根节点。模型按实际尺寸缩放并配置碰撞体。
