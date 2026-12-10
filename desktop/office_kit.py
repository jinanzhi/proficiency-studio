import os
import math
"""Composable, anti-overflow Office styling & layout kit for local Python execution."""

THEMES = {
    "bamboo_jade": {"dark": "102A26", "dark2": "193D37", "bg": "F4F8F7", "card": "FFFFFF", "text": "182B28", "muted": "58706B", "accent": "0F766E", "soft": "E6F4F1", "border": "CBE0DC", "accents": ["0F766E", "D97706", "2563EB", "C2410C"]},
    "ocean_cobalt": {"dark": "102340", "dark2": "1B355C", "bg": "F4F7FC", "card": "FFFFFF", "text": "17253B", "muted": "5A6B84", "accent": "2563EB", "soft": "EBF2FF", "border": "CFDDF2", "accents": ["2563EB", "0D9488", "7C3AED", "D97706"]},
    "slate_navy": {"dark": "141D2F", "dark2": "1E2B45", "bg": "F4F6FA", "card": "FFFFFF", "text": "1E293B", "muted": "64748B", "accent": "2563EB", "soft": "EAF1FF", "border": "D2DCEB", "accents": ["2563EB", "0891B2", "4F46E5", "D97706"]},
    "crimson_warm": {"dark": "2A1419", "dark2": "401E26", "bg": "FAF6F4", "card": "FFFFFF", "text": "271A1C", "muted": "786366", "accent": "C23B2B", "soft": "FCECE9", "border": "E8D3CF", "accents": ["C23B2B", "D97706", "0F766E", "6D28D9"]},
    "forest_sage": {"dark": "14261E", "dark2": "1E3B2E", "bg": "F4F8F6", "card": "FFFFFF", "text": "1B2B23", "muted": "5A7064", "accent": "15803D", "soft": "E8F5ED", "border": "C9DDD1", "accents": ["15803D", "0F766E", "CA8A04", "2563EB"]},
    "charcoal_gold": {"dark": "18181D", "dark2": "26262F", "bg": "F7F6F2", "card": "FFFFFF", "text": "1F1F24", "muted": "6B6A72", "accent": "B45309", "soft": "FBF2DF", "border": "E2D8C5", "accents": ["B45309", "0F766E", "334155", "9A3412"]},
    "claude_warm": {"dark": "241F1C", "dark2": "342D28", "bg": "F6F3ED", "card": "FFFFFF", "text": "2C2724", "muted": "706760", "accent": "C85A32", "soft": "F4E7DF", "border": "DFD5C9", "accents": ["C85A32", "0F766E", "B45309", "3B5998"]},
    "midnight_indigo": {"dark": "131730", "dark2": "1F254B", "bg": "F4F5FB", "card": "FFFFFF", "text": "1B2038", "muted": "636B88", "accent": "4F46E5", "soft": "EBEBFF", "border": "D3D8F0", "accents": ["4F46E5", "0EA5E9", "0D9488", "D97706"]},
}


def get_theme(name="slate_navy", **overrides):
    base = dict(THEMES.get(name, THEMES["slate_navy"]))
    for k, v in overrides.items():
        if v:
            base[k] = str(v).lstrip("#")
    base.setdefault("dark2", base["dark"])
    return base


def _cjk_len(text):
    """Estimate visual character width (CJK = 1.0, ASCII = 0.55)."""
    total = 0.0
    for ch in str(text or ""):
        total += 1.0 if ord(ch) > 127 else 0.55
    return total


def _fit_size(text, box_w_in, box_h_in, base_pt, min_pt=9.5, line_height=1.35):
    """Auto-shrink font size so text never overflows its bounding box."""
    lines = text if isinstance(text, (list, tuple)) else [str(text or "")]
    lines = [str(x) for x in lines if str(x).strip()]
    if not lines:
        return base_pt
    for pt in [base_pt, base_pt - 1, base_pt - 2, base_pt - 3, base_pt - 4, base_pt - 5, min_pt]:
        if pt < min_pt:
            pt = min_pt
        chars_per_line = max(4.0, (box_w_in * 72.0) / (pt * 1.05))
        needed_lines = 0
        for ln in lines:
            needed_lines += max(1, int((_cjk_len(ln) + chars_per_line - 0.01) // chars_per_line))
        needed_h_in = (needed_lines * pt * line_height + max(0, len(lines) - 1) * 4.5) / 72.0
        if needed_h_in <= box_h_in * 0.96 or pt <= min_pt:
            return round(pt, 1)
    return min_pt


def _unpack_item(item, default_head=""):
    if isinstance(item, dict):
        h = item.get("heading") or item.get("title") or item.get("name") or item.get("label") or default_head
        b = item.get("body") or item.get("items") or item.get("text") or item.get("content") or item.get("desc") or ""
        return str(h), b
    if isinstance(item, (list, tuple)) and len(item) >= 2:
        return str(item[0]), item[1]
    return default_head, item


def chart_style(theme="bamboo_jade", style="academic"):
    """Apply clean, publication-grade matplotlib defaults (Nature/Science/Economist aesthetic)."""
    import matplotlib.pyplot as plt
    t = get_theme(theme)
    plt.rcParams["font.sans-serif"] = ["Microsoft YaHei", "SimHei", "PingFang SC", "Noto Sans CJK SC", "DejaVu Sans"]
    plt.rcParams["axes.unicode_minus"] = False
    plt.rcParams["figure.dpi"] = 180
    plt.rcParams["savefig.dpi"] = 300
    plt.rcParams["savefig.bbox"] = "tight"
    plt.rcParams["savefig.pad_inches"] = 0.16
    plt.rcParams["axes.edgecolor"] = "#" + t["border"]
    plt.rcParams["axes.linewidth"] = 0.9
    plt.rcParams["axes.spines.top"] = False
    plt.rcParams["axes.spines.right"] = False
    plt.rcParams["axes.titlepad"] = 12
    plt.rcParams["axes.titlesize"] = 13.5
    plt.rcParams["axes.titleweight"] = "bold"
    plt.rcParams["axes.labelsize"] = 11
    plt.rcParams["xtick.labelsize"] = 10
    plt.rcParams["ytick.labelsize"] = 10
    plt.rcParams["legend.frameon"] = False
    plt.rcParams["legend.fontsize"] = 9.5
    plt.rcParams["axes.grid"] = True
    plt.rcParams["axes.axisbelow"] = True
    plt.rcParams["grid.color"] = "#" + t["border"]
    plt.rcParams["grid.alpha"] = 0.45
    plt.rcParams["grid.linestyle"] = "--"
    plt.rcParams["grid.linewidth"] = 0.7
    plt.rcParams["text.color"] = "#" + t["text"]
    plt.rcParams["axes.labelcolor"] = "#" + t["text"]
    plt.rcParams["xtick.color"] = "#" + t["muted"]
    plt.rcParams["ytick.color"] = "#" + t["muted"]
    plt.rcParams["figure.facecolor"] = "#FFFFFF" if style == "academic" else ("#" + t["card"])
    plt.rcParams["axes.facecolor"] = "#FFFFFF" if style == "academic" else ("#" + t["card"])
    pal_nature = ["#0F766E", "#2563EB", "#D97706", "#C2410C", "#7C3AED", "#475569"]
    pal_theme = ["#" + c for c in t.get("accents", [t["accent"], "D97706", "2563EB", "C2410C"])]
    return {
        "accent": "#" + t["accent"],
        "dark": "#" + t["dark"],
        "muted": "#" + t["muted"],
        "soft": "#" + t["soft"],
        "border": "#" + t["border"],
        "palette": pal_nature if style == "academic" else (pal_theme + ["#7C3AED", "#64748B"]),
        "cmap_div": "RdBu_r",
        "cmap_seq": "YlGnBu",
    }


def save_fig(fig, path, dpi=300):
    """Save matplotlib figure crisply with tight bounding box and close it."""
    import matplotlib.pyplot as plt
    fig.savefig(str(path), dpi=dpi, bbox_inches="tight", pad_inches=0.18, facecolor=fig.get_facecolor())
    plt.close(fig)
    return str(path)

def render_formula(tex, path=None, fontsize=28, color="#1E293B", dpi=320):
    """Render a LaTeX math expression to a crisp transparent PNG using matplotlib mathtext (offline)."""
    import os, tempfile
    import matplotlib.pyplot as plt
    raw = str(tex or "").strip()
    if raw.startswith("$$") and raw.endswith("$$"):
        raw = raw[2:-2].strip()
    elif raw.startswith("$") and raw.endswith("$"):
        raw = raw[1:-1].strip()
    elif raw.startswith("\\[") and raw.endswith("\\]"):
        raw = raw[2:-2].strip()
    expr = f"${raw}$" if raw else "$ $"
    if not path:
        fd, path = tempfile.mkstemp(prefix="formula_", suffix=".png")
        os.close(fd)
    plt.rcParams["mathtext.fontset"] = "cm"
    fig = plt.figure(figsize=(0.01, 0.01))
    fig.patch.set_alpha(0.0)
    col = color if str(color).startswith("#") else ("#" + str(color))
    fig.text(0.5, 0.5, expr, fontsize=fontsize, color=col, ha="center", va="center")
    fig.savefig(str(path), dpi=dpi, bbox_inches="tight", pad_inches=0.08, transparent=True)
    plt.close(fig)
    return str(path)


class SlideGrid:
    """Universal 12x6 responsive grid for arbitrary custom PPT slide layouts."""

    def __init__(self, cols=12, rows=6, top_y=1.36, bottom_y=6.92, margin_x=0.60, gap=0.22):
        self.cols = max(1, int(cols))
        self.rows = max(1, int(rows))
        self.margin_x = float(margin_x)
        self.top_y = float(top_y)
        self.gap = float(gap)
        self.cw = (13.333 - 2 * self.margin_x - self.gap * (self.cols - 1)) / self.cols
        self.ch = (float(bottom_y) - self.top_y - self.gap * (self.rows - 1)) / self.rows

    def rect(self, col, row, colspan=1, rowspan=1):
        x = self.margin_x + float(col) * (self.cw + self.gap)
        y = self.top_y + float(row) * (self.ch + self.gap)
        w = float(colspan) * self.cw + max(0.0, float(colspan) - 1.0) * self.gap
        h = float(rowspan) * self.ch + max(0.0, float(rowspan) - 1.0) * self.gap
        return (round(x, 3), round(y, 3), round(w, 3), round(h, 3))


class Deck:
    def __init__(self, theme="slate_navy", font="Microsoft YaHei", **overrides):
        from pptx import Presentation
        from pptx.util import Inches
        self.t = get_theme(theme, **overrides)
        self.font = font
        self.prs = Presentation()
        self.prs.slide_width = Inches(13.333)
        self.prs.slide_height = Inches(7.5)
        self.blank = self.prs.slide_layouts[6]
        self._layout_history = []

    def _rgb(self, key_or_hex):
        from pptx.dml.color import RGBColor
        h = self.t.get(key_or_hex, key_or_hex).lstrip("#")
        return RGBColor.from_string(h)

    def _bg(self, slide, color_key):
        fill = slide.background.fill
        fill.solid()
        fill.fore_color.rgb = self._rgb(color_key)

    def _box(self, slide, x, y, w, h, text="", size=14, color="text", bold=False, align=None, auto_fit=True, min_size=10):
        from pptx.util import Inches, Pt
        tb = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
        tf = tb.text_frame
        tf.word_wrap = True
        tf.margin_left = Inches(0.04)
        tf.margin_right = Inches(0.04)
        tf.margin_top = Inches(0.02)
        tf.margin_bottom = Inches(0.02)
        final_size = _fit_size(text, w, h, size, min_pt=min_size) if (auto_fit and text) else size
        p = tf.paragraphs[0]
        if align is not None:
            p.alignment = align
        r = p.add_run()
        r.text = str(text)
        r.font.name = self.font
        r.font.size = Pt(final_size)
        r.font.bold = bold
        r.font.color.rgb = self._rgb(color)
        return tf

    def _header(self, slide, title, subtitle="", page_num=None):
        from pptx.util import Inches
        from pptx.enum.shapes import MSO_SHAPE
        bar = slide.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(0.62), Inches(0.46), Inches(0.07), Inches(0.48))
        bar.adjustments[0] = 0.5
        bar.fill.solid()
        bar.fill.fore_color.rgb = self._rgb("accent")
        bar.line.fill.background()
        self._box(slide, 0.82, 0.38, 11.4, 0.56, title, size=24, bold=True, min_size=17)
        if subtitle:
            self._box(slide, 0.82, 0.92, 11.4, 0.34, subtitle, size=12, color="muted", min_size=10)
        if page_num is not None:
            from pptx.enum.text import PP_ALIGN
            self._box(slide, 11.8, 7.05, 0.9, 0.3, f"{page_num:02d}", size=10, color="muted", align=PP_ALIGN.RIGHT, auto_fit=False)

    def add_card(self, slide, x, y, w, h, heading="", items=(), accent_top=True, badge="", header_band=False, fill_key="card", left_accent=False, accent_color=None):
        from pptx.util import Inches, Pt
        from pptx.enum.shapes import MSO_SHAPE
        from pptx.enum.text import PP_ALIGN
        card = slide.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(x), Inches(y), Inches(w), Inches(h))
        card.adjustments[0] = 0.05
        card.fill.solid()
        card.fill.fore_color.rgb = self._rgb(fill_key)
        card.line.color.rgb = self._rgb("border")
        card.line.width = Pt(0.85)
        ac = accent_color or "accent"
        if left_accent:
            lbar = slide.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(x + 0.02), Inches(y + 0.14), Inches(0.08), Inches(max(0.3, h - 0.28)))
            lbar.adjustments[0] = 0.5
            lbar.fill.solid()
            lbar.fill.fore_color.rgb = self._rgb(ac)
            lbar.line.fill.background()
        if header_band and heading:
            band_h = 0.92 if badge else 0.72
            band = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(x + 0.02), Inches(y + 0.02), Inches(w - 0.04), Inches(band_h))
            band.fill.solid()
            band.fill.fore_color.rgb = self._rgb("soft")
            band.line.fill.background()
            stripe = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(x + 0.02), Inches(y + 0.02), Inches(w - 0.04), Inches(0.065))
            stripe.fill.solid()
            stripe.fill.fore_color.rgb = self._rgb(ac)
            stripe.line.fill.background()
            div = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(x + 0.02), Inches(y + band_h + 0.02), Inches(w - 0.04), Inches(0.02))
            div.fill.solid()
            div.fill.fore_color.rgb = self._rgb("border")
            div.line.fill.background()
        elif accent_top:
            pill_w = min(0.75, w * 0.28)
            top = slide.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(x + 0.26), Inches(y + 0.22), Inches(pill_w), Inches(0.065))
            top.adjustments[0] = 0.5
            top.fill.solid()
            top.fill.fore_color.rgb = self._rgb(ac)
            top.line.fill.background()
        lines = [items] if isinstance(items, str) else list(items or ())
        lines = [str(l).strip() for l in lines if str(l).strip()]
        total_cjk = sum(_cjk_len(ln) for ln in lines)
        pad_x = 0.32 if left_accent else 0.28
        if badge:
            dot = slide.shapes.add_shape(MSO_SHAPE.OVAL, Inches(x + pad_x), Inches(y + 0.24), Inches(0.46), Inches(0.46))
            dot.fill.solid()
            dot.fill.fore_color.rgb = self._rgb(ac)
            dot.line.fill.background()
            dtf = dot.text_frame
            dtf.word_wrap = False
            dtf.margin_left = dtf.margin_right = dtf.margin_top = dtf.margin_bottom = 0
            dp = dtf.paragraphs[0]
            dp.alignment = PP_ALIGN.CENTER
            dr = dp.add_run()
            dr.text = str(badge)[:3]
            dr.font.name = self.font
            dr.font.size = Pt(12)
            dr.font.bold = True
            dr.font.color.rgb = self._rgb("FFFFFF")
        if header_band and heading:
            hx = x + pad_x + (0.58 if badge else 0.0)
            hy = y + (0.28 if badge else 0.18)
            self._box(slide, hx, hy, w - (hx - x) - 0.24, 0.48, heading, size=17 if total_cjk < 70 else 15.5, bold=True, color="dark", min_size=12.5)
            body_y = y + (1.14 if badge else 0.94)
        else:
            head_y = y + (0.38 if accent_top else 0.24)
            if heading:
                hx = x + pad_x + (0.58 if badge else 0.0)
                self._box(slide, hx, head_y, w - (hx - x) - 0.24, 0.46, heading, size=16.5 if total_cjk < 70 else 15, bold=True, color="dark", min_size=12)
            body_y = head_y + (0.56 if heading else 0.06)
        if lines:
            body_h = max(0.5, (y + h) - body_y - 0.24)
            base_pt = 17.0 if (len(lines) <= 2 and total_cjk <= 55) else (15.0 if (len(lines) <= 4 and total_cjk <= 115) else 13.0)
            body_size = _fit_size(lines, w - pad_x - 0.26, body_h, base_pt=base_pt, min_pt=10.0, line_height=1.45)
            tf = self._box(slide, x + pad_x, body_y, w - pad_x - 0.26, body_h, "", size=body_size, auto_fit=False)
            for idx, line in enumerate(lines):
                p = tf.paragraphs[0] if idx == 0 else tf.add_paragraph()
                p.space_after = Pt(10 if body_size >= 15 else (7 if body_size >= 12.5 else 5))
                p.line_spacing = 1.32
                r = p.add_run()
                r.text = ("• " + line) if (len(lines) > 1 and not line.startswith(("•", "-", "·", "1.", "2.", "3."))) else line
                r.font.name = self.font
                r.font.size = Pt(body_size)
                r.font.color.rgb = self._rgb("text")
        return card

    def cover(self, title, subtitle="", meta="", light=False, bg=None):
        from pptx.util import Inches
        from pptx.enum.shapes import MSO_SHAPE
        s = self.prs.slides.add_slide(self.blank)
        self._layout_history.append("cover")
        is_light = bool(light) or (isinstance(bg, str) and bg.lstrip("#").upper() in ("FFFFFF", "FFF", "WHITE", "BG", "LIGHT", "SOFT"))
        self._bg(s, (bg if (bg and not is_light) else ("FFFFFF" if is_light else "dark")))
        panel_fill = "soft" if is_light else "dark2"
        orb_inner = "soft" if is_light else "dark2"
        orb3_fill = "FFFFFF" if is_light else "dark"
        title_col = "dark" if is_light else "FFFFFF"
        sub_col = "muted" if is_light else "CBD5E1"
        meta_col = "muted" if is_light else "94A3B8"
        panel = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(9.6), Inches(0), Inches(3.733), Inches(7.5))
        panel.fill.solid()
        panel.fill.fore_color.rgb = self._rgb(panel_fill)
        panel.line.fill.background()
        orb1 = s.shapes.add_shape(MSO_SHAPE.OVAL, Inches(10.35), Inches(1.1), Inches(2.5), Inches(2.5))
        orb1.fill.solid()
        orb1.fill.fore_color.rgb = self._rgb("accent")
        orb1.line.fill.background()
        orb2 = s.shapes.add_shape(MSO_SHAPE.OVAL, Inches(10.8), Inches(1.55), Inches(1.6), Inches(1.6))
        orb2.fill.solid()
        orb2.fill.fore_color.rgb = self._rgb(orb_inner)
        orb2.line.fill.background()
        orb3 = s.shapes.add_shape(MSO_SHAPE.OVAL, Inches(11.35), Inches(4.5), Inches(1.35), Inches(1.35))
        orb3.fill.solid()
        orb3.fill.fore_color.rgb = self._rgb(orb3_fill)
        orb3.line.color.rgb = self._rgb("accent")
        orb3.line.width = Inches(0.03)
        accent_edge = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(9.6), Inches(0), Inches(0.07), Inches(7.5))
        accent_edge.fill.solid()
        accent_edge.fill.fore_color.rgb = self._rgb("accent")
        accent_edge.line.fill.background()
        bar = s.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(0.95), Inches(2.05), Inches(0.95), Inches(0.08))
        bar.adjustments[0] = 0.5
        bar.fill.solid()
        bar.fill.fore_color.rgb = self._rgb("accent")
        bar.line.fill.background()
        self._box(s, 0.95, 2.32, 8.6, 1.65, title, size=38, color=title_col, bold=True, min_size=24)
        if subtitle:
            self._box(s, 0.95, 4.1, 8.4, 0.9, subtitle, size=17, color=sub_col, min_size=13)
        if meta:
            self._box(s, 0.95, 6.42, 8.4, 0.4, meta, size=12, color=meta_col, min_size=10)
        return s

    def section(self, num, title, subtitle=""):
        from pptx.util import Inches
        from pptx.enum.shapes import MSO_SHAPE
        num_s, title_s = str(num or "").strip(), str(title or "").strip()
        # Guard: if a model misuses section() for a content slide (e.g. long title as num + bullet body as title),
        # automatically render it as a clean light content slide instead of colliding giant dark text!
        if len(num_s) > 4 or "\n" in title_s or len(title_s) > 36:
            lines = [ln.strip() for ln in title_s.splitlines() if ln.strip()]
            if subtitle:
                lines.append(str(subtitle).strip())
            if len(lines) >= 2:
                return self.cards(num_s or "核心内容", [(num_s or "要点", lines)], cols=1)
            return self.cards(num_s or title_s[:20], [("核心说明", lines or [title_s])], cols=1)
        s = self.prs.slides.add_slide(self.blank)
        self._layout_history.append("section")
        self._bg(s, "soft")
        # Clean editorial left accent column + white content stage (no oppressive all-black strobe!)
        lcol = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(0), Inches(0), Inches(0.36), Inches(7.5))
        lcol.fill.solid()
        lcol.fill.fore_color.rgb = self._rgb("accent")
        lcol.line.fill.background()
        stage = s.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(0.95), Inches(1.25), Inches(11.45), Inches(5.0))
        stage.adjustments[0] = 0.04
        stage.fill.solid()
        stage.fill.fore_color.rgb = self._rgb("card")
        stage.line.color.rgb = self._rgb("border")
        stage.line.width = Inches(0.015)
        self._box(s, 9.4, 2.15, 2.8, 2.5, num_s, size=108, color="soft", bold=True, auto_fit=False)
        self._box(s, 1.55, 1.95, 3.2, 0.85, f"PART {num_s}", size=20, color="accent", bold=True, min_size=14)
        line = s.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(1.55), Inches(2.85), Inches(1.15), Inches(0.07))
        line.adjustments[0] = 0.5
        line.fill.solid()
        line.fill.fore_color.rgb = self._rgb("accent")
        line.line.fill.background()
        self._box(s, 1.55, 3.15, 7.6, 1.4, title_s, size=34, color="dark", bold=True, min_size=20)
        if subtitle:
            self._box(s, 1.55, 4.68, 7.6, 0.85, subtitle, size=16, color="muted", min_size=12)
        return s

    def kpi(self, title, metrics=None, subtitle="", takeaway="", items=None):
        metrics = metrics if metrics is not None else (items or [])
        """Executive KPI row: metrics = [(value, label, note), ...] or dicts."""
        from pptx.util import Inches, Pt
        from pptx.enum.shapes import MSO_SHAPE
        s = self.prs.slides.add_slide(self.blank)
        self._layout_history.append("kpi")
        self._bg(s, "bg")
        self._header(s, title, subtitle, len(self.prs.slides))
        n = max(1, min(4, len(metrics)))
        gap = 0.28
        w = (12.133 - gap * (n - 1)) / n
        top_y = 1.6 if subtitle else 1.4
        h = 3.2 if takeaway else 4.6
        for i, m in enumerate(metrics[:4]):
            if isinstance(m, dict):
                val, lbl, note = str(m.get("value", "")), str(m.get("label", "")), str(m.get("note", ""))
            else:
                val = str(m[0]) if len(m) > 0 else ""
                lbl = str(m[1]) if len(m) > 1 else ""
                note = str(m[2]) if len(m) > 2 else ""
            x = 0.6 + i * (w + gap)
            card = s.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(x), Inches(top_y), Inches(w), Inches(h))
            card.adjustments[0] = 0.06
            card.fill.solid()
            card.fill.fore_color.rgb = self._rgb("card")
            card.line.color.rgb = self._rgb("border")
            card.line.width = Pt(0.75)
            kbar = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(x + 0.02), Inches(top_y + 0.02), Inches(w - 0.04), Inches(0.08))
            kbar.fill.solid()
            k_ac = (self.t.get("accents") or [self.t["accent"]])[i % len(self.t.get("accents") or [self.t["accent"]])]
            kbar.fill.fore_color.rgb = self._rgb(k_ac)
            kbar.line.fill.background()
            self._box(s, x + 0.28, top_y + 0.38, w - 0.56, 1.0, val, size=38, bold=True, color=k_ac, min_size=22)
            self._box(s, x + 0.28, top_y + 1.44, w - 0.56, 0.46, lbl, size=15.5, bold=True, color="dark", min_size=11.5)
            if note:
                self._box(s, x + 0.28, top_y + 1.98, w - 0.56, h - 2.16, note, size=12.5, color="muted", min_size=10)
        if takeaway:
            self.add_card(s, 0.6, top_y + h + 0.32, 12.133, 1.75, "核心结论", takeaway, accent_top=False, fill_key="soft", left_accent=True)
        return s

    def chart_slide(self, title, image_path, heading="", points=(), subtitle="", chart_left=True):
        """Balanced visual + insights slide for Matplotlib PNGs or local images."""
        from pptx.util import Inches, Pt
        from pptx.enum.shapes import MSO_SHAPE
        s = self.prs.slides.add_slide(self.blank)
        self._layout_history.append("chart_slide")
        self._bg(s, "bg")
        self._header(s, title, subtitle, len(self.prs.slides))
        top_y = 1.48 if subtitle else 1.28
        h = 5.35
        img_x = 0.6 if chart_left else 5.25
        card_x = 8.45 if chart_left else 0.6
        frame = s.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(img_x), Inches(top_y), Inches(7.55), Inches(h))
        frame.adjustments[0] = 0.03
        frame.fill.solid()
        frame.fill.fore_color.rgb = self._rgb("card")
        frame.line.color.rgb = self._rgb("border")
        frame.line.width = Pt(0.75)
        max_w, max_h = 7.23, h - 0.32
        pic_w, pic_h = max_w, max_h
        try:
            from PIL import Image
            with Image.open(str(image_path)) as im:
                iw, ih = im.size
            if iw > 0 and ih > 0:
                ratio = min(max_w / iw, max_h / ih)
                pic_w, pic_h = iw * ratio, ih * ratio
        except Exception:
            pic_h = None
        if pic_h is not None:
            px = img_x + (7.55 - pic_w) / 2.0
            py = top_y + (h - pic_h) / 2.0
            s.shapes.add_picture(str(image_path), Inches(px), Inches(py), width=Inches(pic_w), height=Inches(pic_h))
        else:
            s.shapes.add_picture(str(image_path), Inches(img_x + 0.16), Inches(top_y + 0.16), width=Inches(max_w))
        self.add_card(s, card_x, top_y, 4.28, h, heading, points, accent_top=True)
        return s

    def cards(self, title, items=None, subtitle="", cols=3, cards=None):
        seq = items if items is not None else (cards or [])
        s = self.prs.slides.add_slide(self.blank)
        self._layout_history.append("cards")
        self._bg(s, "bg")
        self._header(s, title, subtitle, len(self.prs.slides))
        cols = max(1, min(4, cols))
        rows = (len(seq) + cols - 1) // cols
        gap = 0.28
        w = (12.133 - gap * (cols - 1)) / cols
        top_y = 1.48 if subtitle else 1.28
        avail_h = 6.85 - top_y
        max_len = 0
        for item in seq:
            _, b = _unpack_item(item)
            blines = [b] if isinstance(b, str) else list(b or ())
            max_len = max(max_len, sum(_cjk_len(x) for x in blines))
        if rows == 1 and max_len <= 95:
            h = min(4.55, avail_h)
            top_y = top_y + max(0.0, (avail_h - h) * 0.42)
        else:
            h = (avail_h - gap * (rows - 1)) / max(1, rows)
        accents = self.t.get("accents") or [self.t["accent"]]
        for idx, item in enumerate(seq):
            r, c = divmod(idx, cols)
            heading, body = _unpack_item(item)
            self.add_card(s, 0.6 + c * (w + gap), top_y + r * (h + gap), w, h, heading, body, accent_top=False, badge=f"{idx+1:02d}", header_band=True, accent_color=accents[idx % len(accents)])
        return s

    def two_col(self, title, left_title, left_items, right_title, right_items, subtitle=""):
        s = self.cards(title, [(left_title, left_items), (right_title, right_items)], subtitle=subtitle, cols=2)
        if self._layout_history:
            self._layout_history[-1] = "two_col"
        return s

    def timeline(self, title, steps=None, subtitle="", items=None):
        steps = steps if steps is not None else (items or [])
        from pptx.util import Inches, Pt
        from pptx.enum.shapes import MSO_SHAPE
        from pptx.enum.text import PP_ALIGN
        s = self.prs.slides.add_slide(self.blank)
        self._layout_history.append("timeline")
        self._bg(s, "bg")
        self._header(s, title, subtitle, len(self.prs.slides))
        n = max(1, len(steps))
        gap = 0.24
        w = (12.133 - gap * (n - 1)) / n
        line = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(0.8), Inches(1.88), Inches(11.7), Inches(0.03))
        line.fill.solid()
        line.fill.fore_color.rgb = self._rgb("border")
        line.line.fill.background()
        for i, step in enumerate(steps):
            x = 0.6 + i * (w + gap)
            dot = s.shapes.add_shape(MSO_SHAPE.OVAL, Inches(x + w / 2 - 0.21), Inches(1.68), Inches(0.42), Inches(0.42))
            dot.fill.solid()
            dot.fill.fore_color.rgb = self._rgb("accent")
            dot.line.fill.background()
            tf = dot.text_frame
            p = tf.paragraphs[0]
            p.alignment = PP_ALIGN.CENTER
            r = p.add_run()
            r.text = str(i + 1)
            r.font.name = self.font
            r.font.size = Pt(12)
            r.font.bold = True
            r.font.color.rgb = self._rgb("FFFFFF")
            heading, body = _unpack_item(step, f"阶段 {i+1}")
            self.add_card(s, x, 2.3, w, 4.5, heading, body, accent_top=False)
        return s

    def table(self, title, headers, rows, subtitle=""):
        from pptx.util import Inches, Pt
        from pptx.enum.text import MSO_ANCHOR
        s = self.prs.slides.add_slide(self.blank)
        self._layout_history.append("table")
        self._bg(s, "bg")
        self._header(s, title, subtitle, len(self.prs.slides))
        base_y = 1.48 if subtitle else 1.28
        row_count = len(rows) + 1
        cell_pt = 14.0 if row_count <= 5 else (12.0 if row_count <= 7 else (10.5 if row_count <= 10 else 9.5))
        row_h = 0.86 if row_count <= 5 else (0.64 if row_count <= 7 else 0.5)
        tbl_h = min(5.35, max(2.8, row_count * row_h))
        top_y = base_y + max(0.0, (6.85 - base_y - tbl_h) * 0.35)
        tbl = s.shapes.add_table(row_count, len(headers), Inches(0.6), Inches(top_y), Inches(12.133), Inches(tbl_h)).table
        for c, h in enumerate(headers):
            cell = tbl.cell(0, c)
            cell.vertical_anchor = MSO_ANCHOR.MIDDLE
            cell.fill.solid()
            cell.fill.fore_color.rgb = self._rgb("dark")
            p = cell.text_frame.paragraphs[0]
            r = p.add_run()
            r.text = str(h)
            r.font.name = self.font
            r.font.size = Pt(cell_pt + 0.5)
            r.font.bold = True
            r.font.color.rgb = self._rgb("FFFFFF")
        col_count = max(1, len(headers))
        for r_idx, row in enumerate(rows):
            bg_key = "card" if r_idx % 2 == 0 else "soft"
            safe_row = list(row)[:col_count] + [""] * max(0, col_count - len(row))
            for c_idx, val in enumerate(safe_row):
                cell = tbl.cell(r_idx + 1, c_idx)
                cell.vertical_anchor = MSO_ANCHOR.MIDDLE
                cell.fill.solid()
                cell.fill.fore_color.rgb = self._rgb(bg_key)
                p = cell.text_frame.paragraphs[0]
                r = p.add_run()
                r.text = str(val)
                r.font.name = self.font
                r.font.size = Pt(cell_pt)
                r.font.color.rgb = self._rgb("text")
        return s

    def add_formula(self, slide, tex, x, y, max_w=9.5, max_h=1.25, fontsize=28, color=None, center_x=False):
        """Render LaTeX formula as crisp transparent PNG and place on slide without distortion."""
        from pptx.util import Inches
        from PIL import Image
        col = "#" + self.t.get(color or "dark", (color or "1E293B").lstrip("#")).lstrip("#")
        png = render_formula(tex, fontsize=fontsize, color=col, dpi=320)
        with Image.open(png) as im:
            iw, ih = im.size
        ratio = min(max_w / max(1, iw), max_h / max(1, ih))
        pw, ph = iw * ratio, ih * ratio
        px = (x + (max_w - pw) / 2.0) if center_x else x
        py = y + (max_h - ph) / 2.0
        return slide.shapes.add_picture(png, Inches(px), Inches(py), width=Inches(pw), height=Inches(ph))

    def formula_slide(self, title, tex, explanation=(), subtitle="", heading="核心公式与含义"):
        """Dedicated slide with crisp rendered LaTeX formula card + structured explanation."""
        from pptx.util import Inches, Pt
        from pptx.enum.shapes import MSO_SHAPE
        s = self.prs.slides.add_slide(self.blank)
        self._layout_history.append("formula_slide")
        self._bg(s, "bg")
        self._header(s, title, subtitle, len(self.prs.slides))
        top_y = 1.48 if subtitle else 1.28
        box_h = 2.05
        fbox = s.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(0.6), Inches(top_y), Inches(12.133), Inches(box_h))
        fbox.adjustments[0] = 0.05
        fbox.fill.solid()
        fbox.fill.fore_color.rgb = self._rgb("soft")
        fbox.line.color.rgb = self._rgb("border")
        fbox.line.width = Pt(1.0)
        lbar = s.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(0.62), Inches(top_y + 0.16), Inches(0.09), Inches(box_h - 0.32))
        lbar.adjustments[0] = 0.5
        lbar.fill.solid()
        lbar.fill.fore_color.rgb = self._rgb("accent")
        lbar.line.fill.background()
        self.add_formula(s, tex, 1.0, top_y + 0.25, max_w=11.3, max_h=box_h - 0.5, fontsize=30, color="dark", center_x=True)
        if explanation:
            self.add_card(s, 0.6, top_y + box_h + 0.3, 12.133, 6.85 - (top_y + box_h + 0.3), heading, explanation, accent_top=True)
        return s

    def closing(self, title="", subtitle="", light=False):
        from pptx.util import Inches
        from pptx.enum.shapes import MSO_SHAPE
        from pptx.enum.text import PP_ALIGN
        s = self.prs.slides.add_slide(self.blank)
        self._layout_history.append("closing")
        self._bg(s, "FFFFFF" if light else "dark")
        bar = s.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(6.05), Inches(2.35), Inches(1.23), Inches(0.08))
        bar.adjustments[0] = 0.5
        bar.fill.solid()
        bar.fill.fore_color.rgb = self._rgb("accent")
        bar.line.fill.background()
        ring = s.shapes.add_shape(MSO_SHAPE.OVAL, Inches(11.3), Inches(5.3), Inches(2.6), Inches(2.6))
        ring.fill.solid()
        ring.fill.fore_color.rgb = self._rgb("soft" if light else "dark2")
        ring.line.fill.background()
        self._box(s, 1.0, 2.68, 11.3, 1.15, title, size=40, color="dark" if light else "FFFFFF", bold=True, align=PP_ALIGN.CENTER, min_size=24)
        if subtitle:
            self._box(s, 1.0, 3.98, 11.3, 0.7, subtitle, size=17, color="muted" if light else "CBD5E1", align=PP_ALIGN.CENTER, min_size=12)
        return s

    def flow_chain(self, title, steps=None, subtitle="", takeaway="", items=None):
        """Causal/mechanism horizontal chain (3-5 stages connected by chevron arrows + bottom takeaway)."""
        steps = steps if steps is not None else (items or [])
        from pptx.util import Inches
        from pptx.enum.shapes import MSO_SHAPE
        s = self.prs.slides.add_slide(self.blank)
        self._layout_history.append("flow_chain")
        self._bg(s, "bg")
        self._header(s, title, subtitle, len(self.prs.slides))
        n = max(1, min(5, len(steps)))
        top_y = 1.56 if subtitle else 1.38
        card_h = 4.15 if takeaway else 5.25
        arrow_w = 0.34
        total_w = 12.133
        w = (total_w - arrow_w * (n - 1)) / n
        accents = self.t.get("accents", [self.t["accent"]])
        for i, st in enumerate(steps[:n]):
            x = 0.6 + i * (w + arrow_w)
            ac = accents[i % len(accents)]
            heading, body = _unpack_item(st, f"环节 {i+1}")
            self.add_card(s, x, top_y, w, card_h, heading, body, accent_top=False, badge=f"{i+1:02d}", header_band=True, accent_color=ac)
            if i < n - 1:
                ax = x + w + 0.04
                ay = top_y + card_h / 2.0 - 0.16
                chev = s.shapes.add_shape(MSO_SHAPE.CHEVRON, Inches(ax), Inches(ay), Inches(arrow_w - 0.08), Inches(0.32))
                chev.fill.solid()
                chev.fill.fore_color.rgb = self._rgb(ac)
                chev.line.fill.background()
        if takeaway:
            bar_y = top_y + card_h + 0.24
            self.add_card(s, 0.6, bar_y, 12.133, 6.92 - bar_y, "", [takeaway], accent_top=False, fill_key="soft", left_accent=True)
        return s

    def matrix_2x2(self, title, quadrants, x_label="", y_label="", subtitle=""):
        """2x2 strategic/theoretical matrix with crisp axes and 4 color-accented quadrant cards."""
        from pptx.util import Inches
        from pptx.enum.shapes import MSO_SHAPE
        from pptx.enum.text import PP_ALIGN
        s = self.prs.slides.add_slide(self.blank)
        self._layout_history.append("matrix_2x2")
        self._bg(s, "bg")
        self._header(s, title, subtitle, len(self.prs.slides))
        top_y = 1.50 if subtitle else 1.32
        left_x = 1.05 if y_label else 0.65
        avail_w = 12.733 - left_x
        avail_h = 6.55 - top_y
        gap = 0.24
        cw = (avail_w - gap) / 2.0
        ch = (avail_h - gap) / 2.0
        ax_x = left_x + cw + gap / 2.0 - 0.012
        ax_y = top_y + ch + gap / 2.0 - 0.012
        vline = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(ax_x), Inches(top_y), Inches(0.024), Inches(avail_h))
        vline.fill.solid(); vline.fill.fore_color.rgb = self._rgb("border"); vline.line.fill.background()
        hline = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(left_x), Inches(ax_y), Inches(avail_w), Inches(0.024))
        hline.fill.solid(); hline.fill.fore_color.rgb = self._rgb("border"); hline.line.fill.background()
        accents = self.t.get("accents", [self.t["accent"]])
        coords = [(left_x, top_y), (left_x + cw + gap, top_y), (left_x, top_y + ch + gap), (left_x + cw + gap, top_y + ch + gap)]
        for i, q in enumerate(list(quadrants or [])[:4]):
            qx, qy = coords[i]
            heading, body = _unpack_item(q, f"象限 {i+1}")
            self.add_card(s, qx, qy, cw, ch, heading, body, accent_top=True, accent_color=accents[i % len(accents)])
        if x_label:
            self._box(s, left_x, 6.66, avail_w, 0.34, x_label, size=11.5, color="muted", bold=True, align=PP_ALIGN.CENTER, min_size=9.5)
        if y_label:
            self._box(s, 0.36, top_y + avail_h * 0.25, 0.62, avail_h * 0.5, y_label, size=11, color="muted", bold=True, align=PP_ALIGN.CENTER, min_size=9)
        return s

    def insight_split(self, title, headline, points=(), image_path="", metric=None, subtitle="", image_right=True):
        """Consulting split layout: bold conclusion/KPI card + bullets paired with chart/visual."""
        from pptx.util import Inches
        from pptx.enum.shapes import MSO_SHAPE
        from PIL import Image
        s = self.prs.slides.add_slide(self.blank)
        self._layout_history.append("insight_split")
        self._bg(s, "bg")
        self._header(s, title, subtitle, len(self.prs.slides))
        top_y = 1.50 if subtitle else 1.32
        h = 6.92 - top_y
        text_x = 0.6 if image_right else 6.85
        vis_x = 6.45 if image_right else 0.6
        text_w = 5.55
        vis_w = 6.28
        call_h = 1.78 if metric else 1.42
        self.add_card(s, text_x, top_y, text_w, call_h, "", [], accent_top=False, fill_key="soft", left_accent=True)
        if metric and isinstance(metric, (tuple, list)) and len(metric) >= 2:
            self._box(s, text_x + 0.26, top_y + 0.14, text_w - 0.44, 0.68, str(metric[0]), size=30, color="accent", bold=True, min_size=18)
            self._box(s, text_x + 0.26, top_y + 0.80, text_w - 0.44, 0.32, str(metric[1]), size=12, color="muted", bold=True, min_size=10)
            self._box(s, text_x + 0.26, top_y + 1.14, text_w - 0.44, 0.56, headline, size=14.5, color="dark", bold=True, min_size=11)
        else:
            self._box(s, text_x + 0.26, top_y + 0.20, text_w - 0.44, call_h - 0.36, headline, size=16.5, color="dark", bold=True, min_size=12)
        if points:
            pts_y = top_y + call_h + 0.22
            self.add_card(s, text_x, pts_y, text_w, (top_y + h) - pts_y, "关键论据与发现", points, accent_top=True)
        if image_path and os.path.exists(image_path):
            frame = s.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(vis_x), Inches(top_y), Inches(vis_w), Inches(h))
            frame.adjustments[0] = 0.04
            frame.fill.solid(); frame.fill.fore_color.rgb = self._rgb("card")
            frame.line.color.rgb = self._rgb("border")
            with Image.open(image_path) as im:
                iw, ih = im.size
            pad = 0.18
            ratio = min((vis_w - 2 * pad) / max(1, iw), (h - 2 * pad) / max(1, ih))
            pw, ph = iw * ratio, ih * ratio
            s.shapes.add_picture(image_path, Inches(vis_x + (vis_w - pw) / 2.0), Inches(top_y + (h - ph) / 2.0), width=Inches(pw), height=Inches(ph))
        return s

    def free_slide(self, title, subtitle="", cols=12, rows=6):
        """Create a blank themed slide + universal SlideGrid(cols, rows) for arbitrary custom layouts."""
        s = self.prs.slides.add_slide(self.blank)
        self._layout_history.append("custom")
        self._bg(s, "bg")
        self._header(s, title, subtitle, len(self.prs.slides))
        g = SlideGrid(cols=cols, rows=rows, top_y=1.50 if subtitle else 1.32)
        return s, g

    def audit(self):
        """Universal geometry, bounds, text-overflow, overlap & rhythm audit across ALL slides."""
        warnings = []
        hist = list(self._layout_history)
        for i in range(2, len(hist)):
            if hist[i] == hist[i - 1] == hist[i - 2] and hist[i] not in ("section", "custom"):
                warnings.append(f"第 {i-1}–{i+1} 页连续 3 页同版式（{hist[i]}）")
        EMU = 914400.0
        for idx, slide in enumerate(self.prs.slides, 1):
            cjk = 0
            fg_boxes = []
            for sh in slide.shapes:
                x = sh.left / EMU
                y = sh.top / EMU
                w = sh.width / EMU
                h = sh.height / EMU
                layout_tag = hist[idx - 1] if idx - 1 < len(hist) else ""
                has_tf = getattr(sh, "has_text_frame", False)
                txt = "".join(p.text for p in sh.text_frame.paragraphs).strip() if has_tf else ""
                # Skip decorative background rings/full-bleed strips
                is_bg_decor = (
                    (w > 10.0 and h > 4.5 and not txt)
                    or x > 12.6
                    or y > 7.2
                    or (layout_tag in ("cover", "section", "closing") and not txt and sh.shape_type not in (13, 19))
                )
                if not is_bg_decor and (x < -0.08 or y < -0.08 or x + w > 13.42 or y + h > 7.58):
                    warnings.append(f"第 {idx} 页元素超出画布边界 ([{x:.2f},{y:.2f}..{x+w:.2f},{y+h:.2f}])")
                if txt:
                    cjk += sum(_cjk_len(p.text) for p in sh.text_frame.paragraphs)
                    # Estimate vertical text overflow inside textbox
                    if w > 0.6 and h > 0.35 and len(txt) > 8:
                        pt_sizes = [r.font.size.pt for p in sh.text_frame.paragraphs for r in p.runs if r.font.size]
                        fs = max(pt_sizes) if pt_sizes else 14.0
                        chars_per_line = max(4.0, (w - 0.16) * 72.0 / max(8.0, fs))
                        est_lines = sum(max(1, math.ceil(_cjk_len(p.text) / chars_per_line)) for p in sh.text_frame.paragraphs if p.text.strip())
                        est_h = est_lines * (fs * 1.35) / 72.0
                        if est_h > h * 1.25 and est_h - h > 0.35:
                            warnings.append(f"第 {idx} 页文本框可能纵向溢出（{txt[:12]}… 需 ~{est_h:.2f}in > 框高 {h:.2f}in）")
                    fg_boxes.append((x, y, x + w, y + h, txt[:14]))
                elif sh.shape_type in (13, 19):  # Picture or Table
                    fg_boxes.append((x, y, x + w, y + h, "图表/表格"))
            # Check foreground text/picture overlaps (ignore header/page-num or tiny badges)
            for a_i in range(len(fg_boxes)):
                ax1, ay1, ax2, ay2, al = fg_boxes[a_i]
                for b_i in range(a_i + 1, len(fg_boxes)):
                    bx1, by1, bx2, by2, bl = fg_boxes[b_i]
                    ox = min(ax2, bx2) - max(ax1, bx1)
                    oy = min(ay2, by2) - max(ay1, by1)
                    if ox > 0.15 and oy > 0.15:
                        warnings.append(f"第 {idx} 页元素重叠：「{al}」与「{bl}」重叠 {ox:.2f}in×{oy:.2f}in")
            if cjk > 240:
                warnings.append(f"第 {idx} 页文字过密（折合 {int(cjk)} 字）")
        return {"ok": len(warnings) == 0, "slides": len(self.prs.slides), "layouts": hist, "warnings": warnings[:10]}

    def save(self, path):
        rep = self.audit()
        self.prs.save(path)
        status = "PASS" if rep["ok"] else "WARN: " + "; ".join(rep["warnings"])
        print(f"[office_kit] Saved {os.path.basename(str(path))} ({rep['slides']} slides) | audit={status}")
        return path


class Doc:
    def __init__(self, theme="slate_navy", font="Microsoft YaHei", **overrides):
        from docx import Document
        from docx.shared import Pt, Inches, RGBColor
        from docx.oxml.ns import qn
        self.t = get_theme(theme, **overrides)
        self.font = font
        self.doc = Document()
        for sec in self.doc.sections:
            sec.top_margin = Inches(0.85)
            sec.bottom_margin = Inches(0.85)
            sec.left_margin = Inches(0.95)
            sec.right_margin = Inches(0.95)
        normal = self.doc.styles["Normal"]
        normal.font.name = "Calibri"
        normal._element.rPr.rFonts.set(qn("w:eastAsia"), font)
        normal.font.size = Pt(11)
        normal.font.color.rgb = RGBColor.from_string(self.t["text"])

    def title(self, text, subtitle=""):
        from docx.shared import Pt, RGBColor
        p = self.doc.add_paragraph()
        p.paragraph_format.space_after = Pt(4)
        r = p.add_run(str(text))
        r.font.size = Pt(22)
        r.font.bold = True
        r.font.color.rgb = RGBColor.from_string(self.t["dark"])
        if subtitle:
            sp = self.doc.add_paragraph()
            sp.paragraph_format.space_after = Pt(12)
            sr = sp.add_run(str(subtitle))
            sr.font.size = Pt(11)
            sr.font.color.rgb = RGBColor.from_string(self.t["muted"])

    def h1(self, text):
        from docx.shared import Pt, RGBColor
        p = self.doc.add_paragraph()
        p.paragraph_format.space_before = Pt(14)
        p.paragraph_format.space_after = Pt(6)
        r = p.add_run(str(text))
        r.font.size = Pt(15)
        r.font.bold = True
        r.font.color.rgb = RGBColor.from_string(self.t["accent"])
        return p

    def p(self, text):
        from docx.shared import Pt
        para = self.doc.add_paragraph(str(text))
        para.paragraph_format.space_after = Pt(6)
        para.paragraph_format.line_spacing = 1.25
        return para

    def _cell_style(self, cell, fill_hex=None, pad_v=80, pad_h=140, left_accent=None):
        from docx.oxml import OxmlElement
        from docx.oxml.ns import qn
        tcPr = cell._tc.get_or_add_tcPr()
        if fill_hex:
            shd = OxmlElement("w:shd")
            shd.set(qn("w:fill"), fill_hex)
            tcPr.append(shd)
        mar = OxmlElement("w:tcMar")
        for side, val in [("top", pad_v), ("bottom", pad_v), ("left", pad_h), ("right", pad_h)]:
            node = OxmlElement(f"w:{side}")
            node.set(qn("w:w"), str(val))
            node.set(qn("w:type"), "dxa")
            mar.append(node)
        tcPr.append(mar)
        if left_accent:
            borders = OxmlElement("w:tcBorders")
            for side in ("top", "bottom", "right"):
                b = OxmlElement(f"w:{side}")
                b.set(qn("w:val"), "none")
                borders.append(b)
            lb = OxmlElement("w:left")
            lb.set(qn("w:val"), "single")
            lb.set(qn("w:sz"), "24")
            lb.set(qn("w:color"), left_accent)
            borders.append(lb)
            tcPr.append(borders)

    def callout(self, heading, text):
        from docx.shared import Pt, RGBColor
        tbl = self.doc.add_table(rows=1, cols=1)
        cell = tbl.cell(0, 0)
        self._cell_style(cell, fill_hex=self.t["soft"], pad_v=110, pad_h=180, left_accent=self.t["accent"])
        p = cell.paragraphs[0]
        p.paragraph_format.space_before = Pt(2)
        p.paragraph_format.space_after = Pt(2)
        p.paragraph_format.line_spacing = 1.28
        rh = p.add_run(str(heading) + "\n")
        rh.font.bold = True
        rh.font.size = Pt(11)
        rh.font.color.rgb = RGBColor.from_string(self.t["accent"])
        rb = p.add_run(str(text))
        rb.font.size = Pt(10.5)
        rb.font.color.rgb = RGBColor.from_string(self.t["text"])
        return tbl

    def table(self, headers, rows):
        from docx.shared import Pt, RGBColor
        from docx.oxml import OxmlElement
        from docx.oxml.ns import qn
        tbl = self.doc.add_table(rows=len(rows) + 1, cols=len(headers))
        tbl.style = "Table Grid"
        def shade(cell, hex_color):
            tcPr = cell._tc.get_or_add_tcPr()
            shd = OxmlElement("w:shd")
            shd.set(qn("w:fill"), hex_color)
            tcPr.append(shd)
        hdr_trPr = tbl.rows[0]._tr.get_or_add_trPr()
        hdr_trPr.append(OxmlElement("w:tblHeader"))
        hdr_trPr.append(OxmlElement("w:cantSplit"))
        for c, h in enumerate(headers):
            cell = tbl.cell(0, c)
            self._cell_style(cell, fill_hex=self.t["dark"], pad_v=90, pad_h=120)
            r = cell.paragraphs[0].add_run(str(h))
            r.font.bold = True
            r.font.size = Pt(10.5)
            r.font.color.rgb = RGBColor.from_string("FFFFFF")
        for r_idx, row in enumerate(rows):
            trPr = tbl.rows[r_idx + 1]._tr.get_or_add_trPr()
            trPr.append(OxmlElement("w:cantSplit"))
            bg = self.t["soft"] if r_idx % 2 == 1 else self.t["card"]
            for c_idx, val in enumerate(row):
                cell = tbl.cell(r_idx + 1, c_idx)
                self._cell_style(cell, fill_hex=bg, pad_v=75, pad_h=120)
                r = cell.paragraphs[0].add_run(str(val))
                r.font.size = Pt(10)
        return tbl

    def formula(self, tex, caption="", fontsize=18, max_width_in=5.5):
        """Render LaTeX formula as crisp PNG and insert centered into Word document."""
        from docx.shared import Inches, Pt, RGBColor
        from docx.enum.text import WD_ALIGN_PARAGRAPH
        from PIL import Image
        png = render_formula(tex, fontsize=fontsize, color="#" + self.t["dark"], dpi=320)
        with Image.open(png) as im:
            iw, ih = im.size
        w_in = min(max_width_in, iw / 320.0 * 1.15)
        p = self.doc.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.paragraph_format.space_before = Pt(6)
        p.paragraph_format.space_after = Pt(4 if caption else 8)
        p.add_run().add_picture(png, width=Inches(w_in))
        if caption:
            cp = self.doc.add_paragraph()
            cp.alignment = WD_ALIGN_PARAGRAPH.CENTER
            cp.paragraph_format.space_after = Pt(8)
            cr = cp.add_run(str(caption))
            cr.font.size = Pt(9.5)
            cr.font.color.rgb = RGBColor.from_string(self.t["muted"])
        return p

    def save(self, path):
        self.doc.save(path)
        return path


class Book:
    def __init__(self, theme="slate_navy", **overrides):
        from openpyxl import Workbook
        self.t = get_theme(theme, **overrides)
        self.wb = Workbook()
        self._first = True

    def add_sheet(self, name, headers, rows):
        from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
        ws = self.wb.active if self._first else self.wb.create_sheet(title=name)
        if self._first:
            ws.title = name
            self._first = False
        ws.freeze_panes = "A2"
        ws.views.sheetView[0].showGridLines = True
        thin = Side(style="thin", color=self.t["border"])
        cell_border = Border(left=thin, right=thin, top=thin, bottom=thin)
        hdr_fill = PatternFill("solid", fgColor=self.t["dark"])
        hdr_font = Font(name="Microsoft YaHei", size=11, bold=True, color="FFFFFF")
        zebra_fill = PatternFill("solid", fgColor=self.t["soft"])
        body_font = Font(name="Microsoft YaHei", size=10.5, color=self.t["text"])
        ws.append(list(headers))
        ws.row_dimensions[1].height = 28
        for c in range(1, len(headers) + 1):
            cell = ws.cell(1, c)
            cell.fill = hdr_fill
            cell.font = hdr_font
            cell.border = cell_border
            cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        for r_idx, row in enumerate(rows):
            ws.append(list(row))
            ws.row_dimensions[r_idx + 2].height = 22
            for c_idx, val in enumerate(row):
                cell = ws.cell(r_idx + 2, c_idx + 1)
                cell.font = body_font
                cell.border = cell_border
                is_num = isinstance(val, (int, float))
                cell.alignment = Alignment(horizontal="right" if is_num else "left", vertical="center", wrap_text=True)
                if r_idx % 2 == 1:
                    cell.fill = zebra_fill
        for col in ws.columns:
            max_len = max((len(str(c.value or "")) * 1.6 for c in col), default=10)
            ws.column_dimensions[col[0].column_letter].width = min(48, max(12, max_len + 4))
        return ws

    def save(self, path):
        self.wb.save(path)
        return path


def audit_pptx(pptx_path):
    """Universal geometry, bounds, text-overflow & foreground overlap audit for ANY .pptx file."""
    from pptx import Presentation
    prs = Presentation(pptx_path)
    EMU = 914400.0
    sw = prs.slide_width / EMU
    sh_h = prs.slide_height / EMU
    warnings = []
    if sw < 11.5:
        warnings.append(f"画布为 {sw:.1f}×{sh_h:.1f}in（非 16:9 宽屏）")
    for idx, slide in enumerate(prs.slides, 1):
        cjk = 0
        fg_boxes = []
        for sh in slide.shapes:
            x, y, w, h = sh.left / EMU, sh.top / EMU, sh.width / EMU, sh.height / EMU
            has_tf = getattr(sh, "has_text_frame", False)
            txt = "".join(p.text for p in sh.text_frame.paragraphs).strip() if has_tf else ""
            is_bg = (w > sw * 0.75 and h > sh_h * 0.6 and not txt) or x > sw - 0.7 or y > sh_h - 0.3
            if not is_bg and (x < -0.08 or y < -0.08 or x + w > sw + 0.08 or y + h > sh_h + 0.08):
                warnings.append(f"第 {idx} 页元素超出画布边界 ([{x:.2f},{y:.2f}..{x+w:.2f},{y+h:.2f}])")
            if txt:
                cjk += sum(_cjk_len(p.text) for p in sh.text_frame.paragraphs)
                if w > 0.6 and h > 0.35 and len(txt) > 8:
                    pt_sizes = [r.font.size.pt for p in sh.text_frame.paragraphs for r in p.runs if r.font.size]
                    fs = max(pt_sizes) if pt_sizes else 14.0
                    chars_per_line = max(4.0, (w - 0.16) * 72.0 / max(8.0, fs))
                    est_lines = sum(max(1, math.ceil(_cjk_len(p.text) / chars_per_line)) for p in sh.text_frame.paragraphs if p.text.strip())
                    est_h = est_lines * (fs * 1.35) / 72.0
                    if est_h > h * 1.25 and est_h - h > 0.35:
                        warnings.append(f"第 {idx} 页文本框可能纵向溢出（{txt[:12]}… 需 ~{est_h:.2f}in > 框高 {h:.2f}in）")
                fg_boxes.append((x, y, x + w, y + h, txt[:14]))
            elif sh.shape_type in (13, 19):
                fg_boxes.append((x, y, x + w, y + h, "图表/表格"))
        for a_i in range(len(fg_boxes)):
            ax1, ay1, ax2, ay2, al = fg_boxes[a_i]
            for b_i in range(a_i + 1, len(fg_boxes)):
                bx1, by1, bx2, by2, bl = fg_boxes[b_i]
                ox = min(ax2, bx2) - max(ax1, bx1)
                oy = min(ay2, by2) - max(ay1, by1)
                if ox > 0.15 and oy > 0.15:
                    warnings.append(f"第 {idx} 页元素重叠：「{al}」与「{bl}」重叠 {ox:.2f}in×{oy:.2f}in")
        if cjk == 0 and len(fg_boxes) == 0:
            warnings.append(f"第 {idx} 页为空白页")
        elif cjk > 260:
            warnings.append(f"第 {idx} 页文字过密（折合 {int(cjk)} 字）")
    return {"ok": len(warnings) == 0, "slides": len(prs.slides), "warnings": warnings[:10]}


def audit_docx(docx_path):
    """Post-generation structural audit for ANY .docx file (empty doc, raw LaTeX leaks, empty tables)."""
    import re
    from docx import Document
    doc = Document(docx_path)
    warnings = []
    texts = [p.text for p in doc.paragraphs if p.text and p.text.strip()]
    for tbl in doc.tables:
        t_cells = [c.text.strip() for row in tbl.rows for c in row.cells if c.text and c.text.strip()]
        if len(tbl.rows) >= 2 and not t_cells:
            warnings.append("检测到完全空白的表格，请检查填充逻辑")
        texts.extend(t_cells)
    joined = "\n".join(texts)
    if len(joined.strip()) < 10:
        warnings.append("Word 文档内容几乎为空")
    raw_tex = re.findall(r"(\\frac\{|\\sum_|\\int_|\$\$[^$\n]{2,}\$\$)", joined)
    if raw_tex:
        warnings.append(f"正文残留未渲染的裸 LaTeX 源码（如 {raw_tex[0][:24]}），建议改用 office_kit.Doc.formula() 或原生公式/Unicode 排版")
    return {"ok": len(warnings) == 0, "chars": len(joined), "warnings": warnings[:8]}


def audit_xlsx(xlsx_path):
    """Post-generation formula, empty-sheet & column-width audit for ANY .xlsx workbook."""
    import openpyxl
    wb = openpyxl.load_workbook(xlsx_path, data_only=False)
    wb_val = openpyxl.load_workbook(xlsx_path, data_only=True)
    warnings = []
    err_tokens = ("#REF!", "#DIV/0!", "#VALUE!", "#NAME?", "#N/A", "#NUM!")
    if not wb.sheetnames:
        warnings.append("Excel 无工作表")
    for sname in wb.sheetnames:
        ws = wb[sname]
        ws_v = wb_val[sname]
        non_empty = 0
        col_max_len = {}
        for r_idx, row in enumerate(ws.iter_rows(values_only=False), 1):
            for c_idx, cell in enumerate(row, 1):
                val = cell.value
                if val is None or str(val).strip() == "":
                    continue
                non_empty += 1
                sval = str(val)
                cached = ws_v.cell(r_idx, c_idx).value
                scached = "" if cached is None else str(cached)
                if any(tok in sval or tok in scached for tok in err_tokens):
                    warnings.append(f"工作表「{sname}」单元格 {cell.coordinate} 存在公式错误（{scached or sval}）")
                if not sval.startswith("="):
                    col_letter = openpyxl.utils.get_column_letter(c_idx)
                    col_max_len[col_letter] = max(col_max_len.get(col_letter, 0.0), _cjk_len(sval))
        if non_empty == 0:
            warnings.append(f"工作表「{sname}」完全为空")
        else:
            narrow_cols = []
            for col_letter, need_cjk in col_max_len.items():
                dim = ws.column_dimensions.get(col_letter)
                cur_w = float(dim.width) if (dim and dim.width) else 8.43
                need_w = min(42.0, need_cjk * 1.9 + 2.0)
                if need_cjk >= 8 and cur_w < need_w * 0.55:
                    narrow_cols.append(col_letter)
            if len(narrow_cols) >= 2:
                warnings.append(f"工作表「{sname}」列 {', '.join(narrow_cols[:5])} 列宽过窄，中文或数值可能被截断显示为 ###，建议自适应列宽")
    return {"ok": len(warnings) == 0, "sheets": len(wb.sheetnames), "warnings": warnings[:10]}
