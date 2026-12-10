"""Zero-dependency .docx text + native Word OMML (<m:oMath>) -> LaTeX extractor (stdlib only)."""
import sys
import xml.etree.ElementTree as ET
import zipfile

NS = {
    "w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
    "m": "http://schemas.openxmlformats.org/officeDocument/2006/math",
}
M = f"{{{NS['m']}}}"
W = f"{{{NS['w']}}}"

NARY_MAP = {
    "∑": r"\sum", "∏": r"\prod", "∫": r"\int", "∬": r"\iint", "∮": r"\oint",
    "⋃": r"\bigcup", "⋂": r"\bigcap",
}
ACC_MAP = {
    "\u0302": r"\hat", "^": r"\hat", "\u0304": r"\bar", "¯": r"\bar",
    "\u0303": r"\tilde", "~": r"\tilde", "\u20d7": r"\vec", "→": r"\vec",
    "\u0307": r"\dot", "\u0308": r"\ddot",
}
CHAR_MAP = {
    "α": r"\alpha ", "β": r"\beta ", "γ": r"\gamma ", "δ": r"\delta ", "ε": r"\epsilon ",
    "ϵ": r"\epsilon ", "ζ": r"\zeta ", "η": r"\eta ", "θ": r"\theta ", "λ": r"\lambda ",
    "μ": r"\mu ", "ν": r"\nu ", "ξ": r"\xi ", "π": r"\pi ", "ρ": r"\rho ", "σ": r"\sigma ",
    "τ": r"\tau ", "φ": r"\phi ", "ϕ": r"\phi ", "χ": r"\chi ", "ψ": r"\psi ", "ω": r"\omega ",
    "Γ": r"\Gamma ", "Δ": r"\Delta ", "Θ": r"\Theta ", "Λ": r"\Lambda ", "Ξ": r"\Xi ",
    "Π": r"\Pi ", "Σ": r"\Sigma ", "Φ": r"\Phi ", "Ψ": r"\Psi ", "Ω": r"\Omega ",
    "≤": r"\le ", "≥": r"\ge ", "≠": r"\neq ", "≈": r"\approx ", "≡": r"\equiv ",
    "×": r"\times ", "·": r"\cdot ", "÷": r"\div ", "±": r"\pm ", "∞": r"\infty ",
    "∂": r"\partial ", "∇": r"\nabla ", "∈": r"\in ", "∉": r"\notin ",
    "→": r"\to ", "⇒": r"\Rightarrow ", "⇔": r"\Leftrightarrow ", "∀": r"\forall ", "∃": r"\exists ",
}


def _escape_math_text(s):
    out = []
    for ch in s:
        out.append(CHAR_MAP.get(ch, ch))
    return "".join(out)


def _omml_children(el):
    if el is None:
        return ""
    return "".join(_omml_node(c) for c in list(el))


def _omml_node(el):
    if el is None:
        return ""
    tag = el.tag.split("}")[-1]
    if tag in ("oMath", "oMathPara", "e", "num", "den", "sub", "sup", "deg", "fName", "lim"):
        return _omml_children(el)
    if tag == "r":
        t = "".join(x.text or "" for x in el.findall(f".//{M}t"))
        return _escape_math_text(t)
    if tag == "t":
        return _escape_math_text(el.text or "")
    if tag == "f":
        num = _omml_children(el.find(f"./{M}num"))
        den = _omml_children(el.find(f"./{M}den"))
        return f"\\frac{{{num.strip()}}}{{{den.strip()}}}"
    if tag == "sSup":
        base = _omml_children(el.find(f"./{M}e")).strip()
        sup = _omml_children(el.find(f"./{M}sup")).strip()
        return f"{{{base}}}^{{{sup}}}"
    if tag == "sSub":
        base = _omml_children(el.find(f"./{M}e")).strip()
        sub = _omml_children(el.find(f"./{M}sub")).strip()
        return f"{{{base}}}_{{{sub}}}"
    if tag == "sSubSup":
        base = _omml_children(el.find(f"./{M}e")).strip()
        sub = _omml_children(el.find(f"./{M}sub")).strip()
        sup = _omml_children(el.find(f"./{M}sup")).strip()
        return f"{{{base}}}_{{{sub}}}^{{{sup}}}"
    if tag == "rad":
        deg = _omml_children(el.find(f"./{M}deg")).strip()
        body = _omml_children(el.find(f"./{M}e")).strip()
        return f"\\sqrt[{deg}]{{{body}}}" if deg else f"\\sqrt{{{body}}}"
    if tag == "nary":
        pr = el.find(f"./{M}naryPr")
        chr_el = pr.find(f"./{M}chr") if pr is not None else None
        sym = chr_el.attrib.get(f"{M}val", "∫") if chr_el is not None else "∫"
        op = NARY_MAP.get(sym, r"\int")
        sub = _omml_children(el.find(f"./{M}sub")).strip()
        sup = _omml_children(el.find(f"./{M}sup")).strip()
        body = _omml_children(el.find(f"./{M}e")).strip()
        limits = (f"_{{{sub}}}" if sub else "") + (f"^{{{sup}}}" if sup else "")
        return f"{op}{limits} {body}"
    if tag == "d":
        pr = el.find(f"./{M}dPr")
        beg = "("
        end = ")"
        if pr is not None:
            b_el = pr.find(f"./{M}begChr")
            e_el = pr.find(f"./{M}endChr")
            if b_el is not None:
                beg = b_el.attrib.get(f"{M}val", "(")
            if e_el is not None:
                end = e_el.attrib.get(f"{M}val", ")")
        inner = ", ".join(_omml_children(e).strip() for e in el.findall(f"./{M}e"))
        lb = "\\{" if beg == "{" else (beg or ".")
        rb = "\\}" if end == "}" else (end or ".")
        return f"\\left{lb}{inner}\\right{rb}"
    if tag == "acc":
        pr = el.find(f"./{M}accPr")
        chr_el = pr.find(f"./{M}chr") if pr is not None else None
        sym = chr_el.attrib.get(f"{M}val", "^") if chr_el is not None else "^"
        cmd = ACC_MAP.get(sym, r"\hat")
        body = _omml_children(el.find(f"./{M}e")).strip()
        return f"{cmd}{{{body}}}"
    if tag == "func":
        fn = _omml_children(el.find(f"./{M}fName")).strip()
        arg = _omml_children(el.find(f"./{M}e")).strip()
        return f"\\operatorname{{{fn}}}({arg})" if fn else arg
    if tag == "limLow":
        base = _omml_children(el.find(f"./{M}e")).strip()
        lim = _omml_children(el.find(f"./{M}lim")).strip()
        return f"\\lim_{{{lim}}}" if "lim" in base else f"{base}_{{{lim}}}"
    if tag == "m":
        rows = []
        for mr in el.findall(f"./{M}mr"):
            cells = [_omml_children(e).strip() for e in mr.findall(f"./{M}e")]
            rows.append(" & ".join(cells))
        return "\\begin{matrix}" + r" \\ ".join(rows) + "\\end{matrix}"
    if tag in ("bar", "box", "borderBox", "groupChr", "eqArr"):
        return _omml_children(el)
    if tag.endswith("Pr"):
        return ""
    return _omml_children(el)


def _extract_para(p_el):
    parts = []
    for child in list(p_el):
        tag = child.tag.split("}")[-1]
        if tag == "r":
            for rc in list(child):
                rtag = rc.tag.split("}")[-1]
                if rtag == "t" and rc.text:
                    parts.append(rc.text)
                elif rtag == "br":
                    parts.append("\n")
                elif rtag == "tab":
                    parts.append("\t")
        elif tag == "hyperlink":
            parts.append(_extract_para(child))
        elif tag == "oMath":
            tex = _omml_node(child).strip()
            if tex:
                parts.append(f" ${tex}$ ")
        elif tag == "oMathPara":
            tex = _omml_node(child).strip()
            if tex:
                parts.append(f"\n$${tex}$$\n")
    return "".join(parts).strip()


def extract_docx_text(path):
    with zipfile.ZipFile(path, "r") as z:
        if "word/document.xml" not in z.namelist():
            raise ValueError("无效的 Word 文档")
        root = ET.fromstring(z.read("word/document.xml"))
        body = root.find(f"./{W}body")
        if body is None:
            return ""
        out = []
        for node in list(body):
            tag = node.tag.split("}")[-1]
            if tag == "p":
                txt = _extract_para(node)
                if txt:
                    out.append(txt)
            elif tag == "tbl":
                for tr in node.findall(f"./{W}tr"):
                    cells = []
                    for tc in tr.findall(f"./{W}tc"):
                        ct = " ".join(filter(None, (_extract_para(p) for p in tc.findall(f"./{W}p"))))
                        cells.append(ct)
                    if any(cells):
                        out.append(" | ".join(cells))
        return "\n\n".join(out)



def _load_image_rels(z):
    import posixpath
    rels = {}
    if "word/_rels/document.xml.rels" not in z.namelist():
        return rels
    rroot = ET.fromstring(z.read("word/_rels/document.xml.rels"))
    for rel in rroot:
        rid = rel.attrib.get("Id")
        tgt = rel.attrib.get("Target", "")
        if rid and tgt:
            t_clean = tgt.lstrip("/")
            full = posixpath.normpath(t_clean if t_clean.startswith("word/") else posixpath.join("word", t_clean))
            rels[rid] = full
    return rels


def _find_blips(el):
    r_ns = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    found = []
    for node in el.iter():
        tag = node.tag.split("}")[-1]
        if tag == "blip":
            rid = node.attrib.get(f"{{{r_ns}}}embed")
            if rid:
                found.append(rid)
        elif tag == "imagedata":
            rid = node.attrib.get(f"{{{r_ns}}}id")
            if rid:
                found.append(rid)
    return found


def _extract_para_with_images(p_el, rels, img_list):
    parts = []
    for child in list(p_el):
        tag = child.tag.split("}")[-1]
        if tag == "r":
            for rc in list(child):
                rtag = rc.tag.split("}")[-1]
                if rtag == "t" and rc.text:
                    parts.append(rc.text)
                elif rtag == "br":
                    parts.append("\n")
                elif rtag == "tab":
                    parts.append("\t")
                elif rtag in ("drawing", "pict"):
                    for rid in _find_blips(rc):
                        media = rels.get(rid, "")
                        if media:
                            img_list.append(media)
                            parts.append(f"\n[文档插图 #{len(img_list)}]\n")
        elif tag == "hyperlink":
            parts.append(_extract_para_with_images(child, rels, img_list))
        elif tag == "oMath":
            tex = _omml_node(child).strip()
            if tex:
                parts.append(f" ${tex}$ ")
        elif tag == "oMathPara":
            tex = _omml_node(child).strip()
            if tex:
                parts.append(f"\n$${tex}$$\n")
    return "".join(parts).strip()


def extract_docx_with_images(path):
    with zipfile.ZipFile(path, "r") as z:
        names = set(z.namelist())
        if "word/document.xml" not in names:
            raise ValueError("无效的 Word 文档")
        rels = _load_image_rels(z)
        root = ET.fromstring(z.read("word/document.xml"))
        body = root.find(f"./{W}body")
        if body is None:
            return "", []
        out = []
        img_list = []
        for node in list(body):
            tag = node.tag.split("}")[-1]
            if tag == "p":
                txt = _extract_para_with_images(node, rels, img_list)
                if txt:
                    out.append(txt)
            elif tag == "tbl":
                for tr in node.findall(f"./{W}tr"):
                    cells = []
                    for tc in tr.findall(f"./{W}tc"):
                        ct = " ".join(filter(None, (_extract_para_with_images(p, rels, img_list) for p in tc.findall(f"./{W}p"))))
                        cells.append(ct)
                    if any(cells):
                        out.append(" | ".join(cells))
        return "\n\n".join(out), img_list


def extract_docx_image_b64(path, index_1based):
    import base64, json, mimetypes
    _, img_list = extract_docx_with_images(path)
    total = len(img_list)
    if total == 0:
        return json.dumps({"ok": False, "error": "该 Word 文档中不包含内嵌插图"}, ensure_ascii=False)
    idx = int(index_1based)
    if idx < 1 or idx > total:
        return json.dumps({"ok": False, "error": f"插图编号超出范围（文档共有 {total} 张插图，有效范围 1–{total}）"}, ensure_ascii=False)
    media = img_list[idx - 1]
    with zipfile.ZipFile(path, "r") as z:
        raw = z.read(media)
    mime = mimetypes.guess_type(media)[0] or "image/png"
    return json.dumps({
        "ok": True,
        "index": idx,
        "total": total,
        "name": media.rsplit("/", 1)[-1],
        "mime": mime,
        "base64": base64.b64encode(raw).decode("ascii"),
    }, ensure_ascii=False)


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(1)
    if len(sys.argv) >= 4 and sys.argv[2] == "--image":
        sys.stdout.write(extract_docx_image_b64(sys.argv[1], sys.argv[3]))
    else:
        txt, _ = extract_docx_with_images(sys.argv[1])
        sys.stdout.write(txt)
