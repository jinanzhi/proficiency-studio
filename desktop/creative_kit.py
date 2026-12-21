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
            win_fonts = os.path.join(os.environ.get("WINDIR", r"C:\Windows"), "Fonts")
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


def _project_path(project_dir):
    requested = Path(project_dir)
    workspace = Path(os.environ.get("PROFICIENCY_WORKSPACE") or Path.cwd())
    local = Path.cwd() / requested
    edited = workspace / requested
    if not requested.is_absolute() and (edited / "project.godot").is_file():
        if (local / "project.godot").is_file() and local.resolve() != edited.resolve():
            raise ValueError("Multiple projects: use an absolute path")
        return edited.resolve()
    return local.resolve()


def stage_godot_asset(filename: str, project_dir: str) -> str:
    """Copy a session GLB into the project without replacing existing assets."""
    source = Path(filename)
    if source.name != filename or source.suffix.lower() != ".glb" or source.is_symlink():
        raise ValueError("Use the generated GLB filename")
    if not source.exists() and os.environ.get("PROFICIENCY_OUTPUT"):
        source = Path(os.environ["PROFICIENCY_OUTPUT"]) / filename
        if source.is_symlink():
            raise ValueError("Invalid asset link")
    with source.open("rb") as stream:
        if stream.read(4) != b"glTF":
            raise ValueError("Invalid GLB")
    project = _project_path(project_dir)
    if not (project / "project.godot").is_file():
        raise ValueError("Missing project.godot")
    folder = project / "assets"
    folder.mkdir(exist_ok=True)
    if folder.resolve().parent != project:
        raise ValueError("Invalid assets directory")
    destination = folder / filename
    if destination.is_symlink():
        raise ValueError("Invalid destination")
    if destination.exists():
        import filecmp
        if not filecmp.cmp(source, destination, shallow=False):
            raise FileExistsError(destination)
    else:
        with source.open("rb") as src, destination.open("xb") as dst:
            shutil.copyfileobj(src, dst)
    return "res://assets/" + filename


def check_godot_project(project_dir: str, timeout: int = 30) -> dict[str, Any]:
    """Run Godot headless import/script check (`--headless --quit`) on a project directory."""
    exe = find_tool("godot")
    if not exe:
        return {
            "ok": False,
            "stderr": "未找到 godot.exe。请运行 desktop\\install-creative-tools.ps1 或将 Godot 4 放入 apps\\tools\\。",
        }
    proj = str(_project_path(project_dir))
    flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    imported = subprocess.run([exe, "--headless", "--path", proj, "--import"],
                              capture_output=True, text=True, encoding="utf-8",
                              errors="replace", timeout=timeout, creationflags=flags)
    if imported.returncode or "ERROR:" in imported.stderr:
        return {"ok": False, "stage": "import", "stderr": imported.stderr[-3000:]}
    proc = subprocess.run(
        [exe, "--headless", "--path", proj, "--quit"],
        creationflags=flags,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
    )
    out = (proc.stdout or "")[-3000:]
    err = (proc.stderr or "")[-3000:]
    has_err = "ERROR:" in err or "Parse Error" in err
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
    proj = str(_project_path(project_dir))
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
