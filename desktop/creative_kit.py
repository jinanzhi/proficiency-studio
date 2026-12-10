"""Portable local creative tools bridge for 熟练度系统.

Integrates three lightweight offline open-source engines with zero extra overhead:
1. D2      (`d2.exe`)      — Automatic layout vector architecture/flow diagrams (.svg/.png)
2. Typst   (`typst.exe`)   — Sub-second publication-grade PDF reports/resumes (.pdf/.png)
3. VTracer (`vtracer` py / `vtracer.exe`) — Raster PNG/JPG to clean editable color SVG

Binary search order (100% portable for open-source bundling):
  1. Explicit env var (`D2_BIN` / `TYPST_BIN` / `VTRACER_BIN`)
  2. Portable folder `<workspace_root>/apps/tools/<name>.exe`
  3. System `PATH`
"""
from __future__ import annotations

import os
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Any


def _candidate_tool_dirs() -> list[Path]:
    dirs: list[Path] = []
    env_root = os.environ.get("PROFICIENCY_ROOT", "").strip()
    if env_root:
        dirs.append(Path(env_root) / "apps" / "tools")
    here = Path(__file__).resolve().parent
    # Walk up from both this script and cwd to locate <root>/apps/tools
    for base in (here, Path.cwd()):
        for p in (base, *base.parents[:5]):
            cand = p / "apps" / "tools"
            if cand.is_dir() and cand not in dirs:
                dirs.append(cand)
    return dirs


def find_tool(name: str) -> str | None:
    """Locate a portable or system-installed CLI binary (d2, typst, vtracer)."""
    env_key = f"{name.upper()}_BIN"
    env_val = os.environ.get(env_key, "").strip()
    if env_val and os.path.isfile(env_val):
        return env_val

    exe_names = [f"{name}.exe", name] if os.name == "nt" else [name]
    for folder in _candidate_tool_dirs():
        for exe in exe_names:
            cand = folder / exe
            if cand.is_file():
                return str(cand)
            # Also check one subfolder deep (e.g. apps/tools/typst/typst.exe)
            sub = folder / name / exe
            if sub.is_file():
                return str(sub)
        if name.lower() == "godot":
            for cand in sorted(folder.glob("Godot_v*.exe"), reverse=True):
                if cand.is_file() and "console" not in cand.name.lower():
                    return str(cand)

    found = shutil.which(name)
    return found


def tools_status() -> dict[str, Any]:
    """Return availability and resolved paths for all portable creative tools."""
    has_vtracer_py = False
    try:
        import vtracer  # type: ignore  # noqa: F401
        has_vtracer_py = True
    except Exception:
        pass
    return {
        "d2": find_tool("d2"),
        "typst": find_tool("typst"),
        "vtracer_cli": find_tool("vtracer"),
        "vtracer_py": has_vtracer_py,
        "godot": find_tool("godot"),
        "forma": find_forma(),
    }


def render_d2(
    code: str,
    output_path: str = "diagram.svg",
    theme: int = 0,
    layout: str = "dagre",
    sketch: bool = False,
    pad: int = 60,
    timeout: int = 60,
) -> dict[str, Any]:
    """Compile a D2 diagram script into a clean vector SVG (or PNG)."""
    exe = find_tool("d2")
    if not exe:
        return {
            "ok": False,
            "output_path": output_path,
            "stderr": "未找到 d2.exe。请运行 desktop\\install-creative-tools.ps1 或将 d2.exe 放入 apps\\tools\\。",
        }

    out_abs = str(Path(output_path).resolve())
    with tempfile.NamedTemporaryFile("w", suffix=".d2", encoding="utf-8", delete=False) as tf:
        tf.write(code)
        src_path = tf.name

    try:
        cmd = [exe, f"--theme={int(theme)}", f"--layout={layout}", f"--pad={int(pad)}"]
        if sketch:
            cmd.append("--sketch")
        cmd.extend([src_path, out_abs])
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            env={**os.environ, "PYTHONIOENCODING": "utf-8"},
        )
        return {
            "ok": proc.returncode == 0 and Path(out_abs).is_file(),
            "output_path": out_abs,
            "stdout": (proc.stdout or "")[-2000:],
            "stderr": (proc.stderr or "")[-2000:],
        }
    finally:
        try:
            Path(src_path).unlink(missing_ok=True)
        except OSError:
            pass


def render_typst(
    code: str,
    output_path: str = "document.pdf",
    font_paths: list[str] | None = None,
    timeout: int = 60,
) -> dict[str, Any]:
    """Compile Typst markup into a publication-grade PDF (or PNG/SVG)."""
    exe = find_tool("typst")
    if not exe:
        return {
            "ok": False,
            "output_path": output_path,
            "stderr": "未找到 typst.exe。请运行 desktop\\install-creative-tools.ps1 或将 typst.exe 放入 apps\\tools\\。",
        }

    out_abs = str(Path(output_path).resolve())
    with tempfile.NamedTemporaryFile("w", suffix=".typ", encoding="utf-8", delete=False) as tf:
        tf.write(code)
        src_path = tf.name

    try:
        cmd = [exe, "compile"]
        extra_fonts = list(font_paths or [])
        if os.name == "nt":
            win_fonts = os.path.join(os.environ.get("WINDIR", ""), "Fonts")
            if os.path.isdir(win_fonts) and win_fonts not in extra_fonts:
                extra_fonts.append(win_fonts)
        for fp in extra_fonts:
            cmd.extend(["--font-path", str(fp)])
        cmd.extend([src_path, out_abs])
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            env={**os.environ, "PYTHONIOENCODING": "utf-8"},
        )
        return {
            "ok": proc.returncode == 0 and Path(out_abs).is_file(),
            "output_path": out_abs,
            "stdout": (proc.stdout or "")[-2000:],
            "stderr": (proc.stderr or "")[-2000:],
        }
    finally:
        try:
            Path(src_path).unlink(missing_ok=True)
        except OSError:
            pass


def trace_to_svg(
    input_image: str,
    output_svg: str = "traced.svg",
    colormode: str = "color",
    mode: str = "spline",
    filter_speckle: int = 4,
    color_precision: int = 6,
    timeout: int = 60,
) -> dict[str, Any]:
    """Convert a raster PNG/JPG (e.g. SD logo/illustration) to clean editable SVG."""
    in_abs = str(Path(input_image).resolve())
    out_abs = str(Path(output_svg).resolve())
    if not Path(in_abs).is_file():
        return {"ok": False, "output_path": out_abs, "stderr": f"输入图片不存在：{in_abs}"}

    # Prefer native Python vtracer extension if installed
    try:
        import vtracer  # type: ignore

        if hasattr(vtracer, "convert_image_to_svg_py"):
            vtracer.convert_image_to_svg_py(
                in_abs,
                out_abs,
                colormode=colormode,
                mode=mode,
                filter_speckle=int(filter_speckle),
                color_precision=int(color_precision),
            )
            return {"ok": Path(out_abs).is_file(), "output_path": out_abs, "backend": "vtracer-py", "stderr": ""}
        if hasattr(vtracer, "Config"):
            cfg = vtracer.Config(
                colormode=colormode,
                mode=mode,
                filter_speckle=int(filter_speckle),
                color_precision=int(color_precision),
            )
            cfg.convert_file(in_abs, out_abs)
            return {"ok": Path(out_abs).is_file(), "output_path": out_abs, "backend": "vtracer-py", "stderr": ""}
        if hasattr(vtracer, "convert_file"):
            vtracer.convert_file(in_abs, out_abs)
            return {"ok": Path(out_abs).is_file(), "output_path": out_abs, "backend": "vtracer-py", "stderr": ""}
    except ImportError:
        pass
    except Exception as exc:
        return {"ok": False, "output_path": out_abs, "backend": "vtracer-py", "stderr": str(exc)}

    # Fallback to portable vtracer.exe CLI
    exe = find_tool("vtracer")
    if not exe:
        return {
            "ok": False,
            "output_path": out_abs,
            "stderr": "未找到 vtracer（Python 包或 apps\\tools\\vtracer.exe）。请运行 desktop\\install-creative-tools.ps1 安装。",
        }
    cmd = [
        exe,
        "--input", in_abs,
        "--output", out_abs,
        "--colormode", colormode,
        "--mode", mode,
        "--filter_speckle", str(int(filter_speckle)),
        "--color_precision", str(int(color_precision)),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=timeout)
    return {
        "ok": proc.returncode == 0 and Path(out_abs).is_file(),
        "output_path": out_abs,
        "backend": "vtracer-cli",
        "stderr": (proc.stderr or "")[-2000:],
    }


def check_godot_project(project_dir: str, timeout: int = 30) -> dict[str, Any]:
    """Run Godot headless import/script check (`--headless --quit`) on a project directory."""
    exe = find_tool("godot")
    if not exe:
        return {
            "ok": False,
            "stderr": "未找到 godot.exe。请运行 desktop\\install-creative-tools.ps1 或将 Godot 4 放入 apps\\tools\\。",
        }
    proj = str(Path(project_dir).resolve())
    proc = subprocess.run(
        [exe, "--headless", "--path", proj, "--quit"],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
    )
    out = (proc.stdout or "")[-3000:]
    err = (proc.stderr or "")[-3000:]
    has_err = "SCRIPT ERROR" in err or "Parse Error" in err
    return {
        "ok": proc.returncode == 0 and not has_err,
        "returncode": proc.returncode,
        "godot": exe,
        "stdout": out,
        "stderr": err,
    }


def launch_godot_game(project_dir: str, scene: str | None = None) -> dict[str, Any]:
    """Launch a native Godot 4 game window detached so run_python returns immediately."""
    exe = find_tool("godot")
    if not exe:
        return {
            "ok": False,
            "stderr": "未找到 godot.exe。请运行 desktop\\install-creative-tools.ps1 或将 Godot 4 放入 apps\\tools\\。",
        }
    proj = str(Path(project_dir).resolve())
    cmd = [exe, "--path", proj]
    if scene:
        cmd.append(scene)
    kwargs: dict[str, Any] = {"cwd": proj, "stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL}
    if os.name == "nt":
        kwargs["creationflags"] = subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP
    else:
        kwargs["start_new_session"] = True
    proc = subprocess.Popen(cmd, **kwargs)
    return {"ok": True, "pid": proc.pid, "godot": exe, "project_dir": proj}
def find_forma() -> list[str] | None:
    """Locate portable or system-installed Forma CLI (forma.exe or npm forma-3d)."""
    env_val = os.environ.get("FORMA_BIN", "").strip()
    if env_val and os.path.isfile(env_val):
        return ["cmd", "/c", env_val] if os.name == "nt" and env_val.lower().endswith(".cmd") else [env_val]

    rel_candidates = (
        ["forma.exe", "forma", "forma/forma.exe", "forma/node_modules/.bin/forma-3d.cmd", "forma/node_modules/.bin/forma.cmd"]
        if os.name == "nt"
        else ["forma", "forma/forma", "forma/node_modules/.bin/forma-3d", "forma/node_modules/.bin/forma"]
    )
    for folder in _candidate_tool_dirs():
        for rel in rel_candidates:
            cand = folder / rel
            if cand.is_file():
                s = str(cand)
                return ["cmd", "/c", s] if os.name == "nt" and s.lower().endswith(".cmd") else [s]

    for name in ("forma", "forma-3d"):
        hit = shutil.which(name)
        if hit:
            return ["cmd", "/c", hit] if os.name == "nt" and hit.lower().endswith(".cmd") else [hit]
    return None


def forma_spec(timeout: int = 15) -> dict[str, Any]:
    """Return Forma's concise official language specification (~485 tokens)."""
    cmd = find_forma()
    if not cmd:
        return {
            "ok": False,
            "stderr": "未找到 Forma。请运行 desktop\install-creative-tools.ps1 或 npm install --prefix apps\tools\forma forma-3d。",
        }
    proc = subprocess.run(
        [*cmd, "spec"],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
    )
    return {
        "ok": proc.returncode == 0,
        "stdout": (proc.stdout or "")[-6000:],
        "stderr": (proc.stderr or "")[-2000:],
    }


def build_forma_model(
    code: str,
    output_path: str = "model.glb",
    preview_png: str | None = "preview.png",
    blueprint_svg: str | None = None,
    strict: bool = True,
    critique: bool = True,
    timeout: int = 60,
) -> dict[str, Any]:
    """Compile a Forma parametric 3D script to GLB/STL/3MF/OBJ/STEP with optional 4-view preview and blueprint."""
    cmd = find_forma()
    if not cmd:
        return {
            "ok": False,
            "output_path": output_path,
            "stderr": "未找到 Forma。请运行 desktop\install-creative-tools.ps1 或 npm install --prefix apps\tools\forma forma-3d。",
        }

    out_abs = str(Path(output_path).resolve())
    prev_abs = str(Path(preview_png).resolve()) if preview_png else None
    bp_abs = str(Path(blueprint_svg).resolve()) if blueprint_svg else None

    with tempfile.NamedTemporaryFile("w", suffix=".forma", encoding="utf-8", delete=False) as tf:
        tf.write(code)
        src_path = tf.name

    try:
        eval_cmd = [*cmd, "eval"]
        if strict:
            eval_cmd.append("--strict")
        if critique:
            eval_cmd.append("--critique")
        eval_cmd.extend(["--out", out_abs, src_path])
        proc = subprocess.run(
            eval_cmd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            env={**os.environ, "PYTHONIOENCODING": "utf-8"},
        )
        ok = proc.returncode == 0 and Path(out_abs).is_file()
        stdout = (proc.stdout or "")[-3000:]
        stderr = (proc.stderr or "")[-2000:]

        preview_ok = False
        if ok and prev_abs:
            rp = subprocess.run(
                [*cmd, "render", "--out", prev_abs, src_path],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=timeout,
            )
            preview_ok = rp.returncode == 0 and Path(prev_abs).is_file()
            if not preview_ok and rp.stderr:
                stderr = (stderr + "\n" + rp.stderr).strip()[-2000:]

        bp_ok = False
        if ok and bp_abs:
            dp = subprocess.run(
                [*cmd, "draw", "--out", bp_abs, src_path],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=timeout,
            )
            bp_ok = dp.returncode == 0 and Path(bp_abs).is_file()
            if not bp_ok and dp.stderr:
                stderr = (stderr + "\n" + dp.stderr).strip()[-2000:]

        return {
            "ok": ok,
            "output_path": out_abs,
            "preview_path": prev_abs if preview_ok else None,
            "blueprint_path": bp_abs if bp_ok else None,
            "stdout": stdout,
            "stderr": stderr,
        }
    finally:
        try:
            Path(src_path).unlink(missing_ok=True)
        except OSError:
            pass
