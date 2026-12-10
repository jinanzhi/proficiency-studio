# Office 与 PPT 脚手架速查
1. 修改已有 `.docx`/`.pptx`/`.xlsx`：用 `python-docx` / `python-pptx` / `openpyxl` 打开修改并另存到 `"."` 以保留原稿。
2. 新建文档使用 `from office_kit import Deck, Doc, Book, chart_style`：
   - 自由排版：`s, g = d.free_slide(title)` + `g.rect(col, row, colspan, rowspan)`，组合 `d.add_card(s, x, y, w, h, heading="", items=())`、`d.add_formula` 或底层 `d.prs`。
   - 快捷版式：`cover`、`section`、`kpi`、`cards`、`two_col`、`flow_chain`、`matrix_2x2`、`insight_split`、`timeline`、`table`、`chart_slide`、`formula_slide`、`closing`。
