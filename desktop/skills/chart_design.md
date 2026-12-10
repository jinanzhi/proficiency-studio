# 数据图表速查
使用 `run_python` + `matplotlib`（可选 `seaborn`/`numpy`）生成图表并保存到 `"."`（`.png` 会自动在对话中展示）：
- 样式辅助：`from office_kit import chart_style, save_fig; pal = chart_style(theme, style="academic")`
- 热力图/矩阵可用 `pal["cmap_div"]` 或 `pal["cmap_seq"]`，多序列取 `pal["palette"]`；保存调用 `save_fig(fig, "chart.png", dpi=300)`。
