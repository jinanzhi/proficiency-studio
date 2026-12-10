# SVG 空间脚手架（svg_kit）
`from svg_kit import Rig` 提供离散栅格、矢量绘图与相对锚点接口，保存到 `"."` 的 `.svg` 会自动渲染：
- 栅格与文本：`g = rig.grid(cols=12, rows=6)`、`g.rect(col, row, colspan, rowspan)`、`rig.fit_text(x, y, w, h, content)`
- 节点与连线：`rig.box(name, x, y, w, h, title, body="")`、`rig.connect(src, dst, route="elbow", label="")`、`rig.arrow(a, b, curve=0.0, label="")`
- 矢量与动画：`rig.circle / ellipse / rect / line / path(d, inner="") / smooth / defs / raw`、`rig.anchor / rel / polar / ik2`、`wheel_spokes`、`orbit_keyframes`
