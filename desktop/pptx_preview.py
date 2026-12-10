"""Zero-dependency .pptx / .docx / .xlsx to structured JSON preview extractor (stdlib only)."""
import base64
import json
import mimetypes
import posixpath
import re
import sys
import xml.etree.ElementTree as ET
import zipfile

NS = {
    "p": "http://schemas.openxmlformats.org/presentationml/2006/main",
    "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
    "s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
}


def _srgb(el):
    if el is None:
        return ""
    c = el.find(".//a:srgbClr", NS)
    if c is not None and c.attrib.get("val"):
        return "#" + c.attrib["val"]
    return ""


def _fill_color(parent):
    if parent is None:
        return ""
    if parent.find("./a:noFill", NS) is not None:
        return ""
    sf = parent.find("./a:solidFill", NS)
    return _srgb(sf)


def _extract_paragraphs(tx_body):
    paras = []
    if tx_body is None:
        return paras
    for p in tx_body.findall("./a:p", NS):
        ppr = p.find("./a:pPr", NS)
        algn = (ppr.attrib.get("algn") if ppr is not None else "") or "l"
        runs = []
        for r in p.findall("./a:r", NS):
            t = r.find("./a:t", NS)
            txt = t.text if (t is not None and t.text) else ""
            if not txt:
                continue
            rpr = r.find("./a:rPr", NS)
            sz = 14.0
            bold = False
            color = ""
            if rpr is not None:
                if rpr.attrib.get("sz"):
                    try:
                        sz = int(rpr.attrib["sz"]) / 100.0
                    except Exception:
                        pass
                bold = rpr.attrib.get("b") in ("1", "true", "True")
                color = _fill_color(rpr)
            runs.append({"text": txt, "size": sz, "bold": bold, "color": color})
        if runs:
            paras.append({"align": algn, "runs": runs})
    return paras


def _xfrm_pct(xfrm, sw, sh):
    if xfrm is None:
        return None
    off = xfrm.find("./a:off", NS)
    ext = xfrm.find("./a:ext", NS)
    if off is None or ext is None:
        return None
    try:
        x = int(off.attrib.get("x", "0")) / sw * 100.0
        y = int(off.attrib.get("y", "0")) / sh * 100.0
        w = int(ext.attrib.get("cx", "0")) / sw * 100.0
        h = int(ext.attrib.get("cy", "0")) / sh * 100.0
        return round(x, 3), round(y, 3), round(w, 3), round(h, 3)
    except Exception:
        return None


def parse_pptx(path):
    with zipfile.ZipFile(path, "r") as z:
        names = set(z.namelist())
        sw, sh = 12192000, 6858000
        if "ppt/presentation.xml" in names:
            pm = ET.fromstring(z.read("ppt/presentation.xml"))
            sz = pm.find(".//p:sldSz", NS)
            if sz is not None:
                sw = int(sz.attrib.get("cx", sw) or sw)
                sh = int(sz.attrib.get("cy", sh) or sh)

        slide_files = sorted(
            [n for n in names if n.startswith("ppt/slides/slide") and n.endswith(".xml")],
            key=lambda s: int("".join(ch for ch in s.rsplit("/", 1)[-1] if ch.isdigit()) or 0),
        )
        slides = []
        for idx, sf in enumerate(slide_files, 1):
            rels = {}
            rel_path = sf.replace("ppt/slides/", "ppt/slides/_rels/") + ".rels"
            if rel_path in names:
                rel_root = ET.fromstring(z.read(rel_path))
                for rel in rel_root:
                    rid = rel.attrib.get("Id")
                    tgt = rel.attrib.get("Target", "")
                    if rid and tgt:
                        rels[rid] = posixpath.normpath(posixpath.join("ppt/slides", tgt))

            root = ET.fromstring(z.read(sf))
            bg_el = root.find(".//p:cSld/p:bg", NS)
            bg = _srgb(bg_el) or "#FFFFFF"
            shapes = []
            sp_tree = root.find(".//p:cSld/p:spTree", NS)
            if sp_tree is not None:
                for node in list(sp_tree):
                    tag = node.tag.split("}")[-1]
                    if tag == "sp":
                        spPr = node.find("./p:spPr", NS)
                        box = _xfrm_pct(spPr.find("./a:xfrm", NS) if spPr is not None else None, sw, sh)
                        if not box:
                            continue
                        x, y, w, h = box
                        geom_el = spPr.find("./a:prstGeom", NS) if spPr is not None else None
                        geom = geom_el.attrib.get("prst", "rect") if geom_el is not None else "rect"
                        fill = _fill_color(spPr)
                        ln = spPr.find("./a:ln", NS) if spPr is not None else None
                        border = _fill_color(ln) if ln is not None else ""
                        paras = _extract_paragraphs(node.find("./p:txBody", NS))
                        if not fill and not border and not paras:
                            continue
                        shapes.append({
                            "kind": "shape", "geom": geom,
                            "x": x, "y": y, "w": w, "h": h,
                            "fill": fill, "border": border, "paragraphs": paras,
                        })
                    elif tag == "pic":
                        spPr = node.find("./p:spPr", NS)
                        box = _xfrm_pct(spPr.find("./a:xfrm", NS) if spPr is not None else None, sw, sh)
                        blip = node.find(".//a:blip", NS)
                        rid = blip.attrib.get(f"{{{NS['r']}}}embed") if blip is not None else ""
                        media = rels.get(rid, "")
                        if box and media and media in names:
                            x, y, w, h = box
                            mime = mimetypes.guess_type(media)[0] or "image/png"
                            b64 = base64.b64encode(z.read(media)).decode("ascii")
                            shapes.append({
                                "kind": "image", "x": x, "y": y, "w": w, "h": h,
                                "src": f"data:{mime};base64,{b64}",
                            })
                    elif tag == "graphicFrame":
                        box = _xfrm_pct(node.find("./p:xfrm", NS), sw, sh)
                        tbl = node.find(".//a:tbl", NS)
                        if box and tbl is not None:
                            x, y, w, h = box
                            rows = []
                            for tr in tbl.findall("./a:tr", NS):
                                row_cells = []
                                for tc in tr.findall("./a:tc", NS):
                                    tcPr = tc.find("./a:tcPr", NS)
                                    c_fill = _fill_color(tcPr)
                                    c_paras = _extract_paragraphs(tc.find("./a:txBody", NS))
                                    row_cells.append({"fill": c_fill, "paragraphs": c_paras})
                                if row_cells:
                                    rows.append(row_cells)
                            if rows:
                                shapes.append({
                                    "kind": "table", "x": x, "y": y, "w": w, "h": h, "rows": rows,
                                })
            slides.append({"index": idx, "bg": bg, "shapes": shapes})
        return {"kind": "pptx", "aspectRatio": round(sw / max(1, sh), 4), "slideCount": len(slides), "slides": slides}


def _w_para(p_el):
    w = f"{{{NS['w']}}}"
    ppr = p_el.find("./w:pPr", NS)
    style = ""
    align = "left"
    if ppr is not None:
        ps = ppr.find("./w:pStyle", NS)
        if ps is not None:
            style = ps.attrib.get(f"{w}val", "")
        jc = ppr.find("./w:jc", NS)
        if jc is not None:
            jval = jc.attrib.get(f"{w}val", "")
            align = {"center": "center", "right": "right", "both": "justify"}.get(jval, "left")
    runs = []
    for r in p_el.findall("./w:r", NS):
        parts = []
        for child in r:
            ctag = child.tag.split("}")[-1]
            if ctag == "t" and child.text:
                parts.append(child.text)
            elif ctag == "br":
                parts.append("\n")
            elif ctag == "tab":
                parts.append("    ")
        txt = "".join(parts)
        if not txt:
            continue
        rpr = r.find("./w:rPr", NS)
        bold = False
        italic = False
        size = 11.0
        color = ""
        if rpr is not None:
            b_el = rpr.find("./w:b", NS)
            if b_el is not None and b_el.attrib.get(f"{w}val", "1") not in ("0", "false"):
                bold = True
            i_el = rpr.find("./w:i", NS)
            if i_el is not None and i_el.attrib.get(f"{w}val", "1") not in ("0", "false"):
                italic = True
            sz_el = rpr.find("./w:sz", NS)
            if sz_el is not None and sz_el.attrib.get(f"{w}val"):
                try:
                    size = int(sz_el.attrib[f"{w}val"]) / 2.0
                except Exception:
                    pass
            c_el = rpr.find("./w:color", NS)
            if c_el is not None:
                cv = c_el.attrib.get(f"{w}val", "")
                if cv and cv.lower() != "auto" and re.fullmatch(r"[0-9a-fA-F]{6}", cv):
                    color = "#" + cv
        runs.append({"text": txt, "bold": bold, "italic": italic, "size": size, "color": color})
    return {"style": style, "align": align, "runs": runs}


def parse_docx(path):
    w = f"{{{NS['w']}}}"
    with zipfile.ZipFile(path, "r") as z:
        names = set(z.namelist())
        if "word/document.xml" not in names:
            raise ValueError("无效的 Word 文档")
        root = ET.fromstring(z.read("word/document.xml"))
        body = root.find("./w:body", NS)
        blocks = []
        if body is not None:
            for node in list(body):
                tag = node.tag.split("}")[-1]
                if tag == "p":
                    para = _w_para(node)
                    if para["runs"]:
                        blocks.append({"kind": "p", **para})
                elif tag == "tbl":
                    rows = []
                    for tr in node.findall("./w:tr", NS):
                        cells = []
                        for tc in tr.findall("./w:tc", NS):
                            tcPr = tc.find("./w:tcPr", NS)
                            fill = ""
                            left_accent = ""
                            if tcPr is not None:
                                shd = tcPr.find("./w:shd", NS)
                                if shd is not None:
                                    fv = shd.attrib.get(f"{w}fill", "")
                                    if fv and fv.lower() != "auto" and re.fullmatch(r"[0-9a-fA-F]{6}", fv):
                                        fill = "#" + fv
                                lb = tcPr.find("./w:tcBorders/w:left", NS)
                                if lb is not None:
                                    lv = lb.attrib.get(f"{w}color", "")
                                    if lv and re.fullmatch(r"[0-9a-fA-F]{6}", lv):
                                        left_accent = "#" + lv
                            c_paras = [_w_para(cp) for cp in tc.findall("./w:p", NS)]
                            c_paras = [cp for cp in c_paras if cp["runs"]]
                            cells.append({"fill": fill, "leftAccent": left_accent, "paragraphs": c_paras})
                        if cells:
                            rows.append(cells)
                    if rows:
                        blocks.append({"kind": "table", "rows": rows})
        return {"kind": "docx", "blockCount": len(blocks), "blocks": blocks[:600]}


def _col_to_idx(ref):
    letters = "".join(ch for ch in str(ref or "") if ch.isalpha()).upper()
    idx = 0
    for ch in letters:
        idx = idx * 26 + (ord(ch) - ord("A") + 1)
    return max(0, idx - 1)


def parse_xlsx(path):
    with zipfile.ZipFile(path, "r") as z:
        names = set(z.namelist())
        shared = []
        if "xl/sharedStrings.xml" in names:
            sroot = ET.fromstring(z.read("xl/sharedStrings.xml"))
            for si in sroot.findall("./s:si", NS):
                shared.append("".join(t.text or "" for t in si.findall(".//s:t", NS)))

        sheet_meta = []
        rels = {}
        if "xl/_rels/workbook.xml.rels" in names:
            rroot = ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))
            for rel in rroot:
                rid = rel.attrib.get("Id")
                tgt = rel.attrib.get("Target", "")
                if rid and tgt:
                    t_clean = tgt.lstrip("/"); rels[rid] = posixpath.normpath(t_clean if t_clean.startswith("xl/") else posixpath.join("xl", t_clean))
        if "xl/workbook.xml" in names:
            wroot = ET.fromstring(z.read("xl/workbook.xml"))
            for sh in wroot.findall(".//s:sheets/s:sheet", NS):
                sname = sh.attrib.get("name", "Sheet")
                rid = sh.attrib.get(f"{{{NS['r']}}}id", "")
                spath = rels.get(rid, "")
                if spath in names:
                    sheet_meta.append((sname, spath))
        if not sheet_meta:
            for n in sorted(x for x in names if x.startswith("xl/worksheets/sheet") and x.endswith(".xml")):
                sheet_meta.append((n.rsplit("/", 1)[-1].replace(".xml", ""), n))

        sheets = []
        for sname, spath in sheet_meta[:12]:
            root = ET.fromstring(z.read(spath))
            rows = []
            max_cols = 0
            truncated = False
            for r_el in root.findall(".//s:sheetData/s:row", NS):
                if len(rows) >= 200:
                    truncated = True
                    break
                row_map = {}
                cur_col = 0
                for c_el in r_el.findall("./s:c", NS):
                    ref = c_el.attrib.get("r", "")
                    col_idx = _col_to_idx(ref) if ref else cur_col
                    cur_col = col_idx + 1
                    if col_idx >= 32:
                        continue
                    ctype = c_el.attrib.get("t", "")
                    val = ""
                    if ctype == "s":
                        v_el = c_el.find("./s:v", NS)
                        if v_el is not None and v_el.text and v_el.text.isdigit():
                            si = int(v_el.text)
                            val = shared[si] if 0 <= si < len(shared) else ""
                    elif ctype == "inlineStr":
                        val = "".join(t.text or "" for t in c_el.findall(".//s:t", NS))
                    elif ctype == "b":
                        v_el = c_el.find("./s:v", NS)
                        val = "TRUE" if (v_el is not None and v_el.text == "1") else "FALSE"
                    else:
                        v_el = c_el.find("./s:v", NS)
                        val = (v_el.text or "") if v_el is not None else ""
                    if val != "":
                        row_map[col_idx] = val
                        if col_idx + 1 > max_cols:
                            max_cols = col_idx + 1
                if row_map:
                    rows.append([row_map.get(ci, "") for ci in range(max_cols)])
            # Normalize row lengths
            norm_rows = [r + [""] * max(0, max_cols - len(r)) for r in rows]
            sheets.append({"name": sname, "rows": norm_rows, "truncated": truncated})
        return {"kind": "xlsx", "sheetCount": len(sheets), "sheets": sheets}


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(1)
    target = sys.argv[1]
    low = target.lower()
    if low.endswith(".pptx"):
        out = parse_pptx(target)
    elif low.endswith(".docx"):
        out = parse_docx(target)
    elif low.endswith(".xlsx"):
        out = parse_xlsx(target)
    else:
        raise ValueError("不支持的文件格式")
    print(json.dumps(out, ensure_ascii=False))
