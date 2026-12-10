# Godot 4 原生 2D / 3D 游戏开发速查（按需加载）

通过 `run_python` 导入 `creative_kit` 检测、校验并拉起本机便携版 Godot 4（`apps\tools\godot.exe`）：

```python
from creative_kit import find_tool, check_godot_project, launch_godot_game
```

## 1. 标准工程工作流（分模块落盘，禁止单脚本硬塞整套工程）
1. **检查引擎**：调 `find_tool("godot")`。若未找到，提示用户安装或改用多文件网页工程。
2. **建工程目录**：在当前会话工作区下建独立目录（如 `./game_project/`），用 `edit_file` 分模块写入：
   - `project.godot`（工程配置）
   - `main.tscn`（极简根节点场景，挂载主脚本）
   - `scripts/`（按玩法拆分为 `main.gd`、`player.gd`、`enemy.gd`、`ui.gd` 等）
   - `assets/`（可选：Blender 导出的 `.glb` 3D 模型、`sd_paint_png` 生成的 2D 精灵/立绘、`audio_kit` 合成的 `.wav` 音效）
3. **静默校验 + 启动试玩**：
   ```python
   chk = check_godot_project("./game_project")  # --headless --quit 检查脚本语法与场景加载
   if chk["ok"]:
       launch_godot_game("./game_project")      # 非阻塞弹出原生游戏窗口
   ```

## 2. 极简工程模板（降低手写 `.tscn` 出错率）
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
config/features=PackedStringArray("4.7", "Forward Plus")

[display]
window/size/viewport_width=1280
window/size/viewport_height=720

[physics]
3d/physics_engine="Jolt Physics"
```

## 3. 2D 与 3D 架构要点
- **2D 动作 / 塔防 / 弹幕**：
  - 根节点用 `Node2D`，实体用 `CharacterBody2D` / `Area2D`，网格关卡用二维数组或 `TileMapLayer`，HUD 放在独立 `CanvasLayer` 下。
  - 加载外部 PNG 精灵：`ImageTexture.create_from_image(Image.load_from_file(ProjectSettings.globalize_path("res://assets/hero.png")))`。
- **3D 载具 / 动作 / 场景**：
  - 根节点用 `Node3D`，地面用 `StaticBody3D` + `BoxShape3D`，障碍物用简洁 `BoxShape3D`，出生点留足高度余量防穿模卡死。
  - 批量建筑/植被用 `MultiMeshInstance3D`，动态光源只留 1 盏主 `DirectionalLight3D`，相机挂在 `SpringArm3D` 下自动防穿墙。
  - 加载 Blender `.glb`：`load("res://assets/model.glb").instantiate()`（Godot 4 原生解析 PBR 材质与层级）。
