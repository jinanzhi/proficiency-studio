"""Read-only checks and copy-only editing. Import each format's backend on demand."""
from pathlib import Path
from io import BytesIO


def _save_new(obj, output, suffix):
    path = Path(output)
    if path.suffix.lower() != suffix:
        raise ValueError("Expected " + suffix)
    buffer = BytesIO()
    obj.save(buffer)
    with path.open("xb") as stream:
        stream.write(buffer.getbuffer())


def _paragraphs(container):
    for paragraph in getattr(container, "paragraphs", []):
        yield paragraph
    for table in getattr(container, "tables", []):
        seen = set()
        for row in table.rows:
            for cell in row.cells:
                if cell._tc not in seen:
                    seen.add(cell._tc)
                    yield from _paragraphs(cell)


def _shapes(shapes):
    for shape in shapes:
        if hasattr(shape, "shapes"):
            yield from _shapes(shape.shapes)
        elif shape.has_text_frame:
            yield from shape.text_frame.paragraphs
        elif shape.has_table:
            for row in shape.table.rows:
                for cell in row.cells:
                    yield from cell.text_frame.paragraphs


def replace_text(source, output, old, new):
    """Replace literal text across adjacent runs, keeping the first run's style."""
    suffix = Path(source).suffix.lower()
    if not old or old == new:
        raise ValueError("Supply distinct text")
    if suffix == ".docx":
        from docx import Document
        obj = Document(source)
        paragraphs = _paragraphs(obj)
    elif suffix == ".pptx":
        from pptx import Presentation
        obj = Presentation(source)
        paragraphs = (p for slide in obj.slides for p in _shapes(slide.shapes))
    else:
        raise ValueError("Expected DOCX or PPTX")
    import re
    count = 0
    for paragraph in paragraphs:
        if old not in paragraph.text:
            continue
        runs = paragraph.runs
        if "".join(r.text for r in runs) != paragraph.text:
            raise ValueError("Complex fields or breaks require manual editing")
        offsets, end = [], 0
        for run in runs:
            offsets.append(end)
            end += len(run.text)
        for match in reversed(list(re.finditer(re.escape(old), paragraph.text))):
            start, stop = match.span()
            for run, pos in zip(runs, offsets):
                text = run.text
                if pos >= stop or pos + len(text) <= start or not text:
                    continue
                if suffix == ".docx" and any(child.tag.split("}")[-1] not in ("rPr", "t", "tab", "br") for child in run._r):
                    raise ValueError("Run contains an embedded object or field")
                run.text = (text[:start-pos] + new if pos <= start else "") + text[stop-pos:]
            count += 1
    if not count:
        raise ValueError("No matching editable text")
    _save_new(obj, output, suffix)
    return count


def pdf_copy(sources, output, fields=None):
    """Merge PDFs, or fill a single interactive PDF form. Never overwrite."""
    from pypdf import PdfReader, PdfWriter
    writer = PdfWriter()
    if fields:
        if len(sources) != 1:
            raise ValueError("Fill one form at a time")
        reader = PdfReader(sources[0])
        missing = set(fields).difference(reader.get_fields() or {})
        if missing:
            raise ValueError("Unknown fields: " + ", ".join(sorted(missing)))
        writer.clone_document_from_reader(reader)
        for page in writer.pages:
            if page.get("/Annots"):
                writer.update_page_form_field_values(page, fields, auto_regenerate=False)
    else:
        for source in sources:
            writer.append(source)
    if not writer.pages:
        raise ValueError("No pages")
    buffer = BytesIO()
    writer.write(buffer)
    buffer.seek(0)
    check = PdfReader(buffer)
    if fields:
        saved = check.get_fields() or {}
        if any(str(saved[k].get("/V")) != str(v) for k, v in fields.items()):
            raise ValueError("Form values did not round-trip")
    if Path(output).suffix.lower() != ".pdf":
        raise ValueError("Expected PDF")
    with open(output, "xb") as stream:
        stream.write(buffer.getbuffer())
    return len(check.pages)


def inspect_file(file):
    suffix = Path(file).suffix.lower()
    if suffix == ".pdf":
        from pypdf import PdfReader
        reader = PdfReader(file)
        if not len(reader.pages):
            raise ValueError("No pages")
        return dict(ok=True, pages=len(reader.pages), fields=list(reader.get_fields() or {})[:40])
    import office_kit
    result = {".docx": office_kit.audit_docx, ".pptx": office_kit.audit_pptx,
              ".xlsx": office_kit.audit_xlsx}[suffix](file)
    if suffix == ".xlsx":
        from openpyxl import load_workbook
        book = load_workbook(file, read_only=True)
        try:
            formulas = sum(c.data_type == "f" for s in book for row in s for c in row)
            result.update(formulas=formulas, recalculated=False)
        finally:
            book.close()
    return result


if __name__ == "__main__":
    import json
    import sys
    for arg in sys.argv[1:]:
        try:
            result = inspect_file(arg)
        except Exception as exc:
            result = dict(ok=False, error=str(exc)[:200])
        print(json.dumps(dict(file=Path(arg).name, **result), ensure_ascii=False))
