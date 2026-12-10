# Forma 参数化硬表面 3D 建模速查（按需加载）

通过 `run_python` 导入 `creative_kit` 即可调用便携版 **Forma**（Rust/WASM 硬表面 3D 引擎，零显存占用、毫秒级出模与四视图渲染）：

```python
from creative_kit import build_forma_model, forma_spec
```

## 1. 适用分工
- **优先 Forma**：机械零件、武器/道具、载具部件、家具、建筑构件、盒体外壳、3D 打印件（`.stl`/`.3mf`/`.step`），以及 Godot / Three.js 轻量硬表面 `.glb` 资产。
- **优先 Blender**：角色/生物雕刻、复杂 PBR 材质贴图、物理/骨骼动画与 EEVEE/Cycles 写实灯光渲染。

## 2. 常用调用模板
```python
from creative_kit import build_forma_model

script = """
base = box(4, 2.4, 0.35) | bevel(0.06, top_rim)
pillar = cyl(0.35, 1.4) | on(base)
cap = cyl(0.5, 0.25) | on(pillar) | bevel(0.04, outer_rim)
body = base | union(pillar) | union(cap) | cut(cyl(0.18, 2.2))
body
"""

res = build_forma_model(
    script,
    output_path="part.glb",      # 支持 .glb / .stl / .3mf / .obj / .step
    preview_png="preview.png",   # 自动输出 4 视图白模预览并展示在对话中
    blueprint_svg=None,          # 需要三视图尺寸工程图时传 "blueprint.svg"
)
print(res["ok"], res["stdout"], res["stderr"][-400:])
```

## 3. 核心语法速记（完整语法可调 `forma_spec()["stdout"]`）
- **基础体**：`box(w, d, h)`、`cyl(r, h)`、`sphere(r)`、`cone(r1, r2, h)`、`torus(R, r)`、`revolve(...)`、`extrude(...)`
- **管道组合**：`| union(b)`、`| cut(b)`、`| intersect(b)`、`| shell(t)`、`| bevel(r, selector)`
- **语义选择器**：`top`、`bottom`、`sides`、`top_rim`、`bottom_rim`、`outer_rim`、`vertical`
- **关系定位**：`| on(target)`（贴合顶面）、`| align(...)`、`| move(x, y, z)`、`| rot(rx, ry, rz)`
- **校验反馈**：默认开启 `--strict --critique`，自动检查流形闭合（水密性）与尺寸问题；若报错按 `stderr` 提示微调脚本重跑即可。
