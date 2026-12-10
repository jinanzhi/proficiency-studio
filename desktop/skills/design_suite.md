# 便携式专业设计套件速查（D2 架构图 / Typst PDF / VTracer 位图转矢量）

通过 `run_python` 导入内置模块 `creative_kit`（零常驻开销，自动查找 `apps\tools\` 与系统 `PATH`）：

```python
from creative_kit import tools_status, render_d2, render_typst, trace_to_svg
```

先用 `tools_status()` 检查已安装工具；若某个未装，再回退到 `svg_kit` / `office_kit`。

## 1. D2 自动排版矢量架构图 / 流程图（`render_d2`）
- 适合系统架构图、业务流程图、数据库 ER 图、网络拓扑——**绝不文字重叠、连线自动避让**。
- 常用参数：`theme=0`（默认清爽蓝，可选 `1`/`4`/`200` 暗黑）、`layout='dagre'` 或 `'elk'`（复杂嵌套推荐 `elk`）、`sketch=True`（手绘白板风）。
```python
from creative_kit import render_d2
res = render_d2("""
direction: right
用户: 用户端 { shape: person }
网关: API 网关
服务: 核心服务 {
  auth: 鉴权模块
  worker: 任务引擎
}
db: 数据库 { shape: cylinder }
用户 -> 网关 -> 服务.auth -> 服务.worker -> db
""", output_path="architecture.svg", sketch=False)
print(res)
```
保存到当前目录 `.` 的 `.svg` 会自动在聊天窗口渲染预览。

## 2. Typst 出版级中文 PDF 报告 / 简历 / 讲义（`render_typst`）
- 毫秒级离线编译，语法极简，Windows 下自动加载系统字体，**中文务必在开头设置字体**：
```python
from creative_kit import render_typst
typ = r'''
#set page(paper: "a4", margin: (x: 2.2cm, y: 2.2cm), numbering: "1 / 1")
#set text(font: ("Microsoft YaHei", "SimSun"), size: 10.5pt, lang: "zh")
#set par(leading: 0.75em, justify: true)

= 项目技术方案报告
#text(fill: gray)[2026 年 12 月 · 内部评审版]

== 核心结论
采用模块化架构与按需加载设计，兼顾响应速度与可维护性。

#table(
  columns: (1fr, 1fr, 1fr),
  inset: 8pt,
  [*模块*], [*延迟*], [*状态*],
  [推理引擎], [17.8s], [已优化],
  [设计套件], [0.2s], [已接入],
)
'''
res = render_typst(typ, output_path="report.pdf")
print(res)
```

## 3. VTracer 位图转可编辑彩色矢量 SVG（`trace_to_svg`）
- 适合把本地 SD 生成的 Logo、扁平插画、图标 `.png` 一键离线矢量化为可无限缩放的 `.svg`：
```python
from creative_kit import trace_to_svg
res = trace_to_svg("logo.png", "logo.svg", colormode="color", mode="spline", filter_speckle=4, color_precision=6)
print(res)
```
- 扁平 Logo / 图标推荐 `filter_speckle=6, color_precision=5`（路径更干净）；复杂插画用 `color_precision=7`。
