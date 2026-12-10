# -*- coding: utf-8 -*-
"""svg_kit.py - Zero-dependency Skeleton-Anchor, Kinematics & Diagram SVG Builder.

Provides semantic anchors, relative coordinates, 2-link inverse kinematics (ik2),
flowchart/architecture primitives (box, pill, connect), theme/shadow presets,
and automatic bounding-box collision + out-of-bounds spatial audit.
"""
import math
import os
import re
from xml.sax.saxutils import escape


THEMES = {
    "editorial": {
        "bg": "#FAF8F2", "card": "#FFFFFF", "soft": "#F1EDE3",
        "border": "#DDD6C7", "text": "#1E293B", "muted": "#64748B",
        "accent": "#D97757", "accent2": "#2F6F62", "accent3": "#4C7FD6",
    },
    "academic": {
        "bg": "#F8FAFC", "card": "#FFFFFF", "soft": "#EEF2F7",
        "border": "#CBD5E1", "text": "#0F172A", "muted": "#475569",
        "accent": "#1E3A5F", "accent2": "#0D9488", "accent3": "#D97706",
    },
    "tech_dark": {
        "bg": "#0F172A", "card": "#1E293B", "soft": "#283548",
        "border": "#334155", "text": "#F1F5F9", "muted": "#94A3B8",
        "accent": "#38BDF8", "accent2": "#34D399", "accent3": "#F472B6",
    },
}


def _fmt(v):
    if not isinstance(v, (int, float)) or math.isnan(v) or math.isinf(v):
        raise ValueError(f"Invalid coordinate value: {v}")
    s = f"{v:.2f}".rstrip("0").rstrip(".")
    return "0" if s in ("", "-0") else s


def pt(p):
    return (float(p[0]), float(p[1]))


def rel(base, dx, dy=None):
    x, y = pt(base)
    if dy is None and isinstance(dx, (tuple, list)) and len(dx) >= 2:
        dx, dy = dx[0], dx[1]
    return (x + float(dx), y + float(0.0 if dy is None else dy))


def polar(origin, radius, deg):
    """SVG screen coords: 0 deg = right (+x), 90 deg = down (+y)."""
    x, y = pt(origin)
    rad = math.radians(float(deg))
    return (x + float(radius) * math.cos(rad), y + float(radius) * math.sin(rad))


def lerp(a, b, t):
    ax, ay = pt(a)
    bx, by = pt(b)
    t = float(t)
    return (ax + (bx - ax) * t, ay + (by - ay) * t)


def dist(a, b):
    ax, ay = pt(a)
    bx, by = pt(b)
    return math.hypot(bx - ax, by - ay)


def ik2(root, target, l1, l2, bend=1):
    """Solve 2-link inverse kinematics (e.g. hip -> knee -> pedal)."""
    rx, ry = pt(root)
    tx, ty = pt(target)
    l1, l2 = float(l1), float(l2)
    dx, dy = tx - rx, ty - ry
    d = math.hypot(dx, dy)
    max_reach = max(1e-6, (l1 + l2) * 0.999)
    min_reach = abs(l1 - l2) + 1e-6
    if d < 1e-6:
        dx, dy, d = 1.0, 0.0, 1.0
    if d > max_reach:
        scale = max_reach / d
        tx, ty = rx + dx * scale, ry + dy * scale
        dx, dy, d = tx - rx, ty - ry, max_reach
    elif d < min_reach:
        scale = min_reach / d
        tx, ty = rx + dx * scale, ry + dy * scale
        dx, dy, d = tx - rx, ty - ry, min_reach
    a = (l1 * l1 - l2 * l2 + d * d) / (2.0 * d)
    h_sq = max(0.0, l1 * l1 - a * a)
    h = math.sqrt(h_sq)
    mx = rx + a * dx / d
    my = ry + a * dy / d
    sgn = 1.0 if bend >= 0 else -1.0
    jx = mx + sgn * (-dy) * h / d
    jy = my + sgn * dx * h / d
    return (jx, jy), (tx, ty)


def orbit_keyframes(center, radius, start_deg=0.0, steps=12, clockwise=True):
    """Generate closed loop keyframes around `center` for smooth SMIL animation."""
    n = max(4, int(steps))
    direction = 1.0 if clockwise else -1.0
    pts = []
    for i in range(n + 1):
        deg = float(start_deg) + direction * (360.0 * i / n)
        pts.append(polar(center, radius, deg))
    return pts


def polyline_path(points, closed=False):
    pts = [pt(p) for p in points]
    if not pts:
        return ""
    cmds = [f"M {_fmt(pts[0][0])} {_fmt(pts[0][1])}"]
    for x, y in pts[1:]:
        cmds.append(f"L {_fmt(x)} {_fmt(y)}")
    if closed:
        cmds.append("Z")
    return " ".join(cmds)


def smooth_path(points, closed=False, tension=0.25):
    """Catmull-Rom to cubic Bezier SVG path through control points."""
    pts = [pt(p) for p in points]
    n = len(pts)
    if n == 0:
        return ""
    if n == 1:
        return f"M {_fmt(pts[0][0])} {_fmt(pts[0][1])}"
    if n == 2:
        return polyline_path(pts, closed=closed)
    t = float(tension)
    cmds = [f"M {_fmt(pts[0][0])} {_fmt(pts[0][1])}"]
    count = n if closed else n - 1
    for i in range(count):
        p0 = pts[(i - 1) % n] if closed else pts[max(0, i - 1)]
        p1 = pts[i % n]
        p2 = pts[(i + 1) % n]
        p3 = pts[(i + 2) % n] if closed else pts[min(n - 1, i + 2)]
        c1x = p1[0] + (p2[0] - p0[0]) * t
        c1y = p1[1] + (p2[1] - p0[1]) * t
        c2x = p2[0] - (p3[0] - p1[0]) * t
        c2y = p2[1] - (p3[1] - p1[1]) * t
        cmds.append(
            f"C {_fmt(c1x)} {_fmt(c1y)}, {_fmt(c2x)} {_fmt(c2y)}, {_fmt(p2[0])} {_fmt(p2[1])}"
        )
    if closed:
        cmds.append("Z")
    return " ".join(cmds)


def wheel_spokes(center, radius, count=8, stroke="#94a3b8", stroke_width=2, dur="1.4s"):
    """Return an animated rotating wheel spokes <g> centered cleanly on `center`."""
    cx, cy = pt(center)
    lines = []
    for i in range(max(2, int(count))):
        p2 = polar((cx, cy), radius, i * 360.0 / count)
        lines.append(
            f'<line x1="{_fmt(cx)}" y1="{_fmt(cy)}" x2="{_fmt(p2[0])}" y2="{_fmt(p2[1])}" '
            f'stroke="{escape(str(stroke))}" stroke-width="{_fmt(stroke_width)}" stroke-linecap="round"/>'
        )
    anim = (
        f'<animateTransform attributeName="transform" type="rotate" '
        f'from="0 {_fmt(cx)} {_fmt(cy)}" to="360 {_fmt(cx)} {_fmt(cy)}" '
        f'dur="{escape(str(dur))}" repeatCount="indefinite"/>'
    ) if dur else ""
    return f"<g>{''.join(lines)}{anim}</g>"


def _attrs(kw):
    out = []
    for k, v in kw.items():
        if v is None:
            continue
        name = k.rstrip("_").replace("_", "-")
        val = _fmt(v) if isinstance(v, float) else str(v)
        out.append(f'{name}="{escape(val)}"')
    return (" " + " ".join(out)) if out else ""


def _est_text_w(s, font_size):
    w = 0.0
    for ch in str(s or ""):
        w += font_size * (1.0 if ord(ch) > 127 else 0.56)
    return max(font_size * 0.5, w)


def _wrap_text(text, max_px, font_size):
    lines = []
    for raw_line in str(text or "").splitlines():
        cur = ""
        for ch in raw_line:
            if _est_text_w(cur + ch, font_size) > max_px and cur:
                lines.append(cur)
                cur = ch
            else:
                cur += ch
        if cur or not raw_line:
            lines.append(cur)
    return [l for l in lines if l]


class Grid2D:
    """Universal discrete grid (e.g. 12x6) that maps integer cells to exact pixel (x, y, w, h)."""

    def __init__(self, width, height, cols=12, rows=6, pad=36.0, gap=16.0):
        self.cols = max(1, int(cols))
        self.rows = max(1, int(rows))
        self.pad = float(pad)
        self.gap = float(gap)
        self.cw = (float(width) - 2 * self.pad - self.gap * (self.cols - 1)) / self.cols
        self.ch = (float(height) - 2 * self.pad - self.gap * (self.rows - 1)) / self.rows

    def rect(self, col, row, colspan=1, rowspan=1):
        x = self.pad + float(col) * (self.cw + self.gap)
        y = self.pad + float(row) * (self.ch + self.gap)
        w = float(colspan) * self.cw + max(0.0, float(colspan) - 1.0) * self.gap
        h = float(rowspan) * self.ch + max(0.0, float(rowspan) - 1.0) * self.gap
        return (x, y, w, h)

    def center(self, col, row, colspan=1, rowspan=1):
        x, y, w, h = self.rect(col, row, colspan, rowspan)
        return (x + w / 2.0, y + h / 2.0)


class Rig:
    """Skeleton-anchor & diagram SVG builder with spatial bounding-box collision audit."""

    def __init__(self, width=800, height=500, bg=None, theme="academic"):
        self.width = float(width)
        self.height = float(height)
        self.t = dict(THEMES.get(theme, THEMES["academic"]))
        self.anchors = {}
        self.boxes = {}
        self.bboxes = []  # list of (x1, y1, x2, y2, kind, label, group_id)
        self.defs_items = []
        self.elements = []
        self._defs_ready = False
        bg_color = bg if bg is not None else (self.t["bg"] if theme in THEMES else None)
        if bg_color:
            self.elements.append(
                f'<rect x="0" y="0" width="{_fmt(self.width)}" height="{_fmt(self.height)}" fill="{escape(str(bg_color))}"/>'
            )

    def _ensure_defs(self):
        if self._defs_ready:
            return
        self._defs_ready = True
        arrow_col = escape(self.t["muted"])
        accent_col = escape(self.t["accent"])
        self.defs_items.insert(0, (
            '<filter id="softShadow" x="-12%" y="-12%" width="128%" height="132%">'
            '<feDropShadow dx="0" dy="4" stdDeviation="6" flood-color="#0F172A" flood-opacity="0.08"/>'
            '</filter>'
            f'<marker id="arrowEnd" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">'
            f'<path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="{arrow_col}"/></marker>'
            f'<marker id="arrowAccent" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">'
            f'<path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="{accent_col}"/></marker>'
        ))

    def grid(self, cols=12, rows=6, pad=36.0, gap=16.0):
        return Grid2D(self.width, self.height, cols=cols, rows=rows, pad=pad, gap=gap)

    def fit_text(self, x, y, w, h, content, size=15.0, min_size=10.0, color=None, bold=False, align="start", line_height=1.32):
        """Auto-wrap and fit text inside any (x, y, w, h) region without overflow."""
        x, y, w, h = float(x), float(y), float(w), float(h)
        fs = float(size)
        lines = []
        while fs >= float(min_size):
            lines = _wrap_text(content, max(24.0, w), fs)
            if len(lines) * fs * line_height <= h + 2.0:
                break
            fs -= 1.0
        fs = max(float(min_size), fs)
        lines = _wrap_text(content, max(24.0, w), fs)
        max_l = max(1, int(h / (fs * line_height)))
        lines = lines[:max_l]
        col = color or self.t["text"]
        anchor_attr = "middle" if align == "center" else ("end" if align == "end" else "start")
        tx = x + w / 2.0 if align == "center" else (x + w if align == "end" else x)
        fw = ' font-weight="700"' if bold else ""
        for idx, ln in enumerate(lines):
            ly = y + fs * 0.9 + idx * fs * line_height
            self.elements.append(
                f'<text x="{_fmt(tx)}" y="{_fmt(ly)}" text-anchor="{anchor_attr}" '
                f'font-size="{_fmt(fs)}"{fw} fill="{escape(str(col))}">{escape(ln)}</text>'
            )
            tw = _est_text_w(ln, fs)
            x1 = tx - tw / 2.0 if anchor_attr == "middle" else (tx - tw if anchor_attr == "end" else tx)
            self._track_bbox(x1, ly - fs * 0.85, x1 + tw, ly + 3, "text", ln[:18])
        return self

    def arrow(self, a, b, curve=0.0, label="", accent=False, dashed=False, stroke_width=2.0):
        """Universal vector arrow between any two points or anchors with optional quadratic curve."""
        self._ensure_defs()
        x1, y1 = self.anchors[a] if isinstance(a, str) else pt(a)
        x2, y2 = self.anchors[b] if isinstance(b, str) else pt(b)
        col = self.t["accent"] if accent else self.t["muted"]
        marker = f' marker-end="url(#{"arrowAccent" if accent else "arrowEnd"})"'
        dash = ' stroke-dasharray="6 4"' if dashed else ""
        dx, dy = x2 - x1, y2 - y1
        if abs(float(curve)) > 1e-3:
            cx = (x1 + x2) / 2.0 - dy * float(curve)
            cy = (y1 + y2) / 2.0 + dx * float(curve)
            d = f"M {_fmt(x1)} {_fmt(y1)} Q {_fmt(cx)} {_fmt(cy)} {_fmt(x2)} {_fmt(y2)}"
            mx, my = 0.25 * x1 + 0.5 * cx + 0.25 * x2, 0.25 * y1 + 0.5 * cy + 0.25 * y2
        else:
            d = f"M {_fmt(x1)} {_fmt(y1)} L {_fmt(x2)} {_fmt(y2)}"
            mx, my = (x1 + x2) / 2.0, (y1 + y2) / 2.0
        self.elements.append(
            f'<path d="{d}" fill="none" stroke="{escape(col)}" stroke-width="{_fmt(stroke_width)}" '
            f'stroke-linecap="round"{dash}{marker}/>'
        )
        if label:
            fs = 11.5
            lw = _est_text_w(label, fs) + 12.0
            self.elements.append(
                f'<rect x="{_fmt(mx - lw / 2.0)}" y="{_fmt(my - 11)}" width="{_fmt(lw)}" height="22" '
                f'rx="6" fill="{escape(self.t["bg"])}" stroke="{escape(self.t["border"])}" stroke-width="1"/>'
            )
            self.elements.append(
                f'<text x="{_fmt(mx)}" y="{_fmt(my + 4)}" text-anchor="middle" '
                f'font-size="{_fmt(fs)}" fill="{escape(self.t["text"])}">{escape(str(label))}</text>'
            )
            self._track_bbox(mx - lw / 2.0, my - 11, mx + lw / 2.0, my + 11, "label", str(label)[:18])
        return self

    def _track_bbox(self, x1, y1, x2, y2, kind, label="", group_id=None):
        self.bboxes.append((float(x1), float(y1), float(x2), float(y2), kind, str(label), group_id))

    def anchor(self, name, x, y=None):
        p = pt(x) if y is None else (float(x), float(y))
        self.anchors[str(name)] = p
        return p

    def __getitem__(self, name):
        return self.anchors[str(name)]

    def rel(self, base, dx, dy=None, name=None):
        b = self.anchors[base] if isinstance(base, str) else pt(base)
        if isinstance(dx, (tuple, list)) and len(dx) >= 2:
            if isinstance(dy, str) and name is None:
                name = dy
            p = rel(b, dx[0], dx[1])
        else:
            p = rel(b, dx, dy)
        if name:
            self.anchors[str(name)] = p
        return p

    def polar(self, base, radius, deg, name=None):
        b = self.anchors[base] if isinstance(base, str) else pt(base)
        p = polar(b, radius, deg)
        if name:
            self.anchors[str(name)] = p
        return p

    def lerp(self, a, b, t, name=None):
        pa = self.anchors[a] if isinstance(a, str) else pt(a)
        pb = self.anchors[b] if isinstance(b, str) else pt(b)
        p = lerp(pa, pb, t)
        if name:
            self.anchors[str(name)] = p
        return p

    def ik2(self, root, target, l1, l2, bend=1, name=None):
        pr = self.anchors[root] if isinstance(root, str) else pt(root)
        ptg = self.anchors[target] if isinstance(target, str) else pt(target)
        joint, clamped = ik2(pr, ptg, l1, l2, bend=bend)
        if name:
            self.anchors[str(name)] = joint
        return joint, clamped

    def defs(self, raw_xml):
        self.defs_items.append(str(raw_xml))
        return self

    def raw(self, xml):
        self.elements.append(str(xml))
        return self

    def line(self, a, b, **kw):
        pa = self.anchors[a] if isinstance(a, str) else pt(a)
        pb = self.anchors[b] if isinstance(b, str) else pt(b)
        self.elements.append(
            f'<line x1="{_fmt(pa[0])}" y1="{_fmt(pa[1])}" x2="{_fmt(pb[0])}" y2="{_fmt(pb[1])}"{_attrs(kw)}/>'
        )
        return self

    def circle(self, center, r, **kw):
        cx, cy = self.anchors[center] if isinstance(center, str) else pt(center)
        rr = float(r)
        self.elements.append(f'<circle cx="{_fmt(cx)}" cy="{_fmt(cy)}" r="{_fmt(rr)}"{_attrs(kw)}/>')
        self._track_bbox(cx - rr, cy - rr, cx + rr, cy + rr, "shape", f"circle({center})")
        return self

    def ellipse(self, center, rx, ry, **kw):
        cx, cy = self.anchors[center] if isinstance(center, str) else pt(center)
        rx, ry = float(rx), float(ry)
        self.elements.append(
            f'<ellipse cx="{_fmt(cx)}" cy="{_fmt(cy)}" rx="{_fmt(rx)}" ry="{_fmt(ry)}"{_attrs(kw)}/>'
        )
        self._track_bbox(cx - rx, cy - ry, cx + rx, cy + ry, "shape", f"ellipse({center})")
        return self

    def rect(self, x, y, w, h, **kw):
        x, y, w, h = float(x), float(y), float(w), float(h)
        self.elements.append(
            f'<rect x="{_fmt(x)}" y="{_fmt(y)}" width="{_fmt(w)}" height="{_fmt(h)}"{_attrs(kw)}/>'
        )
        if not (x <= 1 and y <= 1 and w >= self.width - 2 and h >= self.height - 2):
            self._track_bbox(x, y, x + w, y + h, "shape", f"rect({_fmt(x)},{_fmt(y)})")
        return self

    def path(self, d, inner="", **kw):
        if inner:
            self.elements.append(f'<path d="{escape(str(d))}"{_attrs(kw)}>{inner}</path>')
        else:
            self.elements.append(f'<path d="{escape(str(d))}"{_attrs(kw)}/>')
        return self

    def smooth(self, points, closed=False, tension=0.25, inner="", **kw):
        pts = [self.anchors[p] if isinstance(p, str) else pt(p) for p in points]
        return self.path(smooth_path(pts, closed=closed, tension=tension), inner=inner, **kw)

    def polyline(self, points, closed=False, inner="", **kw):
        pts = [self.anchors[p] if isinstance(p, str) else pt(p) for p in points]
        return self.path(polyline_path(pts, closed=closed), inner=inner, **kw)

    def text(self, pos, content, **kw):
        x, y = self.anchors[pos] if isinstance(pos, str) else pt(pos)
        s = str(content)
        fsize = float(kw.get("font_size", 14))
        anch = str(kw.get("text_anchor", "start"))
        tw = _est_text_w(s, fsize)
        x1 = x - tw / 2.0 if anch == "middle" else (x - tw if anch == "end" else x)
        x2 = x1 + tw
        self._track_bbox(x1, y - fsize * 0.85, x2, y + fsize * 0.25, "text", s[:18])
        self.elements.append(
            f'<text x="{_fmt(x)}" y="{_fmt(y)}"{_attrs(kw)}>{escape(s)}</text>'
        )
        return self

    # --- Semantic Diagram / Flowchart Primitives ---

    def box(self, name, x, y, w, h, title, body="", fill=None, stroke=None, accent=None, radius=12, shadow=True):
        """Draw a semantic diagram card with auto-registered center/edge anchors & auto-wrapped text."""
        self._ensure_defs()
        x, y, w, h = float(x), float(y), float(w), float(h)
        cx, cy = x + w / 2.0, y + h / 2.0
        self.boxes[name] = (x, y, w, h)
        self.anchors[name] = (cx, cy)
        self.anchors[f"{name}.top"] = (cx, y)
        self.anchors[f"{name}.bottom"] = (cx, y + h)
        self.anchors[f"{name}.left"] = (x, cy)
        self.anchors[f"{name}.right"] = (x + w, cy)

        fill_c = fill or self.t["card"]
        stroke_c = stroke or self.t["border"]
        acc_c = accent or self.t["accent"]
        flt = ' filter="url(#softShadow)"' if shadow else ""
        self.elements.append(
            f'<rect x="{_fmt(x)}" y="{_fmt(y)}" width="{_fmt(w)}" height="{_fmt(h)}" '
            f'rx="{_fmt(radius)}" fill="{escape(fill_c)}" stroke="{escape(stroke_c)}" stroke-width="1.3"{flt}/>'
        )
        self.elements.append(
            f'<rect x="{_fmt(x + 12)}" y="{_fmt(y + 8)}" width="{_fmt(min(44.0, w * 0.3))}" height="4" '
            f'rx="2" fill="{escape(acc_c)}"/>'
        )
        self._track_bbox(x, y, x + w, y + h, "box", name, group_id=name)

        t_size = 15.0 if h >= 72 else 13.5
        t_lines = _wrap_text(title, max(40.0, w - 26.0), t_size)[:2]
        ty = y + 32.0 if body else cy + (t_size * 0.35 - (len(t_lines) - 1) * 8.0)
        for li, tl in enumerate(t_lines):
            ly = ty + li * (t_size * 1.25)
            self.elements.append(
                f'<text x="{_fmt(x + 14)}" y="{_fmt(ly)}" font-size="{_fmt(t_size)}" '
                f'font-weight="700" fill="{escape(self.t["text"])}">{escape(tl)}</text>'
            )
            self._track_bbox(x + 14, ly - t_size * 0.85, x + 14 + _est_text_w(tl, t_size), ly + 3, "text", tl[:18], group_id=name)

        if body:
            b_size = 12.5
            b_lines = _wrap_text(body, max(40.0, w - 26.0), b_size)
            by_start = ty + len(t_lines) * (t_size * 1.25) + 4.0
            max_lines = max(1, int((y + h - 10.0 - by_start) / (b_size * 1.35)) + 1)
            for bi, bl in enumerate(b_lines[:max_lines]):
                ly = by_start + bi * (b_size * 1.35)
                self.elements.append(
                    f'<text x="{_fmt(x + 14)}" y="{_fmt(ly)}" font-size="{_fmt(b_size)}" '
                    f'fill="{escape(self.t["muted"])}">{escape(bl)}</text>'
                )
                self._track_bbox(x + 14, ly - b_size * 0.85, x + 14 + _est_text_w(bl, b_size), ly + 3, "text", bl[:18], group_id=name)
        return (cx, cy)

    def pill(self, name, x, y, w, h, label, fill=None, text_color="#FFFFFF"):
        """Draw a pill/badge node with auto-registered center & 4-edge anchors."""
        x, y, w, h = float(x), float(y), float(w), float(h)
        cx, cy = x + w / 2.0, y + h / 2.0
        self.boxes[name] = (x, y, w, h)
        self.anchors[name] = (cx, cy)
        self.anchors[f"{name}.top"] = (cx, y)
        self.anchors[f"{name}.bottom"] = (cx, y + h)
        self.anchors[f"{name}.left"] = (x, cy)
        self.anchors[f"{name}.right"] = (x + w, cy)
        fc = fill or self.t["accent"]
        self.elements.append(
            f'<rect x="{_fmt(x)}" y="{_fmt(y)}" width="{_fmt(w)}" height="{_fmt(h)}" '
            f'rx="{_fmt(h / 2.0)}" fill="{escape(fc)}"/>'
        )
        self._track_bbox(x, y, x + w, y + h, "box", name, group_id=name)
        fs = min(13.5, h * 0.45)
        self.elements.append(
            f'<text x="{_fmt(cx)}" y="{_fmt(cy + fs * 0.35)}" text-anchor="middle" '
            f'font-size="{_fmt(fs)}" font-weight="600" fill="{escape(text_color)}">{escape(str(label))}</text>'
        )
        tw = _est_text_w(label, fs)
        self._track_bbox(cx - tw / 2.0, cy - fs * 0.5, cx + tw / 2.0, cy + fs * 0.5, "text", str(label)[:18], group_id=name)
        return (cx, cy)

    def _pick_ports(self, src, dst):
        if isinstance(src, str) and src in self.boxes and isinstance(dst, str) and dst in self.boxes:
            sx, sy, sw, sh = self.boxes[src]
            dx, dy, dw, dh = self.boxes[dst]
            scx, scy = sx + sw / 2.0, sy + sh / 2.0
            dcx, dcy = dx + dw / 2.0, dy + dh / 2.0
            if abs(dcx - scx) >= abs(dcy - scy):
                return (self.anchors[f"{src}.right"], self.anchors[f"{dst}.left"]) if dcx >= scx else (self.anchors[f"{src}.left"], self.anchors[f"{dst}.right"])
            return (self.anchors[f"{src}.bottom"], self.anchors[f"{dst}.top"]) if dcy >= scy else (self.anchors[f"{src}.top"], self.anchors[f"{dst}.bottom"])
        p1 = self.anchors[src] if isinstance(src, str) else pt(src)
        p2 = self.anchors[dst] if isinstance(dst, str) else pt(dst)
        return p1, p2

    def connect(self, src, dst, route="elbow", label="", arrow=True, dashed=False, accent=False, stroke_width=2.0):
        """Connect two boxes or anchors with auto-port selection, elbow/curve routing, and pill label."""
        self._ensure_defs()
        (x1, y1), (x2, y2) = self._pick_ports(src, dst)
        col = self.t["accent"] if accent else self.t["muted"]
        marker = f' marker-end="url(#{"arrowAccent" if accent else "arrowEnd"})"' if arrow else ""
        dash = ' stroke-dasharray="6 4"' if dashed else ""

        if route == "straight":
            d = f"M {_fmt(x1)} {_fmt(y1)} L {_fmt(x2)} {_fmt(y2)}"
            mx, my = (x1 + x2) / 2.0, (y1 + y2) / 2.0
        elif route == "curve":
            dx = (x2 - x1) * 0.5
            d = f"M {_fmt(x1)} {_fmt(y1)} C {_fmt(x1 + dx)} {_fmt(y1)}, {_fmt(x2 - dx)} {_fmt(y2)}, {_fmt(x2)} {_fmt(y2)}"
            mx, my = (x1 + x2) / 2.0, (y1 + y2) / 2.0
        else:
            if abs(x2 - x1) >= abs(y2 - y1):
                mx = (x1 + x2) / 2.0
                my = (y1 + y2) / 2.0
                d = f"M {_fmt(x1)} {_fmt(y1)} L {_fmt(mx)} {_fmt(y1)} L {_fmt(mx)} {_fmt(y2)} L {_fmt(x2)} {_fmt(y2)}"
            else:
                mx = (x1 + x2) / 2.0
                my = (y1 + y2) / 2.0
                d = f"M {_fmt(x1)} {_fmt(y1)} L {_fmt(x1)} {_fmt(my)} L {_fmt(x2)} {_fmt(my)} L {_fmt(x2)} {_fmt(y2)}"

        self.elements.append(
            f'<path d="{d}" fill="none" stroke="{escape(col)}" stroke-width="{_fmt(stroke_width)}" '
            f'stroke-linejoin="round" stroke-linecap="round"{dash}{marker}/>'
        )
        if label:
            fs = 11.5
            lw = _est_text_w(label, fs) + 14.0
            lh = 22.0
            self.elements.append(
                f'<rect x="{_fmt(mx - lw / 2.0)}" y="{_fmt(my - lh / 2.0)}" width="{_fmt(lw)}" height="{_fmt(lh)}" '
                f'rx="6" fill="{escape(self.t["bg"])}" stroke="{escape(self.t["border"])}" stroke-width="1"/>'
            )
            self.elements.append(
                f'<text x="{_fmt(mx)}" y="{_fmt(my + fs * 0.35)}" text-anchor="middle" '
                f'font-size="{_fmt(fs)}" fill="{escape(self.t["text"])}">{escape(str(label))}</text>'
            )
            self._track_bbox(mx - lw / 2.0, my - lh / 2.0, mx + lw / 2.0, my + lh / 2.0, "label", str(label)[:18])
        return self

    def audit(self):
        warnings = []
        for name, (x, y) in self.anchors.items():
            if x < -10 or x > self.width + 10 or y < -10 or y > self.height + 10:
                warnings.append(
                    f"锚点 {name} ({_fmt(x)}, {_fmt(y)}) 超出画布 0..{_fmt(self.width)} x 0..{_fmt(self.height)}"
                )
        for x1, y1, x2, y2, kind, label, _ in self.bboxes:
            if x1 < -4 or y1 < -4 or x2 > self.width + 4 or y2 > self.height + 4:
                warnings.append(
                    f"{kind}「{label}」超出画布边界 ([{_fmt(x1)},{_fmt(y1)}..{_fmt(x2)},{_fmt(y2)}])"
                )
        # Spatial collision check: text vs text, and text vs unowned box
        n = len(self.bboxes)
        for i in range(n):
            ax1, ay1, ax2, ay2, ak, al, ag = self.bboxes[i]
            if ak not in ("text", "label"):
                continue
            for j in range(n):
                if i == j:
                    continue
                bx1, by1, bx2, by2, bk, bl, bg = self.bboxes[j]
                if ag is not None and ag == bg:
                    continue
                if ak == "text" and bk not in ("text", "box", "label"):
                    continue
                if ak == "text" and bk == "text" and j < i:
                    continue
                ox = min(ax2, bx2) - max(ax1, bx1)
                oy = min(ay2, by2) - max(ay1, by1)
                if ox > 4 and oy > 4:
                    warnings.append(
                        f"空间碰撞：{ak}「{al}」与 {bk}「{bl}」重叠 {_fmt(ox)}×{_fmt(oy)}px"
                    )
        xml = self.to_svg()
        if re.search(r"\b(?:NaN|Infinity|-Infinity)\b", xml):
            warnings.append("检测到非法数值 NaN/Infinity，请检查坐标计算")
        return {"ok": len(warnings) == 0, "anchor_count": len(self.anchors), "warnings": warnings[:12]}

    def to_svg(self):
        defs_block = f"<defs>{''.join(self.defs_items)}</defs>" if self.defs_items else ""
        body = "\n  ".join(self.elements)
        return (
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {_fmt(self.width)} {_fmt(self.height)}" '
            f'width="{_fmt(self.width)}" height="{_fmt(self.height)}" font-family="Microsoft YaHei, PingFang SC, sans-serif">\n'
            f"  {defs_block}\n"
            f"  {body}\n"
            f"</svg>"
        )

    def save(self, filename="graphic.svg"):
        svg = self.to_svg()
        report = self.audit()
        out_path = os.path.abspath(filename)
        with open(out_path, "w", encoding="utf-8") as f:
            f.write(svg)
        status = "PASS" if report["ok"] else "WARN: " + "; ".join(report["warnings"])
        print(f"[svg_kit] Saved {os.path.basename(out_path)} ({len(svg)} chars, {report['anchor_count']} anchors) | audit={status}")
        return out_path
