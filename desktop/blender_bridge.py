"""Lightweight Blender 3D bridge for local LLM workflows.

Supports two modes with zero external dependencies:
1. Live viewport mode via Blender MCP add-on TCP socket (127.0.0.1:9876).
2. Headless background mode via `blender --background --python <script.py>`.
"""
from __future__ import annotations

import glob
import json
import os
import shutil
import socket
import subprocess
import tempfile
from pathlib import Path
from typing import Any


def find_blender() -> str | None:
    """Locate blender.exe on Windows / macOS / Linux."""
    env_bin = os.environ.get("BLENDER_BIN", "").strip()
    if env_bin and os.path.isfile(env_bin):
        return env_bin

    prof_root = os.environ.get("PROFICIENCY_ROOT", "").strip()
    if prof_root:
        for rel in ("blender.exe", "blender", os.path.join("blender", "blender.exe"), os.path.join("blender", "blender")):
            cand = os.path.join(prof_root, "apps", "tools", rel)
            if os.path.isfile(cand):
                return cand

    in_path = shutil.which("blender")
    if in_path:
        return in_path

    candidates: list[str] = []
    if os.name == "nt":
        roots = [
            os.environ.get("ProgramFiles", r"C:\Program Files"),
            os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)"),
            r"D:\Program Files",
            r"E:\Program Files",
            os.path.join(os.environ.get("LOCALAPPDATA", ""), "Programs"),
        ]
        for root in roots:
            if not root:
                continue
            candidates.extend(glob.glob(os.path.join(root, "Blender Foundation", "Blender*", "blender.exe")))
            candidates.extend(glob.glob(os.path.join(root, "Blender*", "blender.exe")))
        local_app = os.environ.get("LOCALAPPDATA", "")
        if local_app:
            win_apps = os.path.join(local_app, "Microsoft", "WindowsApps", "blender.exe")
            if os.path.isfile(win_apps):
                candidates.append(win_apps)
    else:
        candidates.extend([
            "/Applications/Blender.app/Contents/MacOS/Blender",
            "/usr/bin/blender",
            "/usr/local/bin/blender",
        ])

    existing = [p for p in candidates if os.path.isfile(p)]
    if not existing:
        return None
    # Prefer highest version directory (lexicographical descending handles 5.3 > 5.1 > 4.5)
    existing.sort(reverse=True)
    return existing[0]


def is_live_ready(host: str = "127.0.0.1", port: int = 9876, timeout: float = 1.5) -> bool:
    """Return True if a Blender MCP add-on socket is accepting connections."""
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


def send_mcp_command(
    cmd_type: str,
    params: dict[str, Any] | None = None,
    host: str = "127.0.0.1",
    port: int = 9876,
    timeout: float = 60.0,
) -> dict[str, Any]:
    """Send a JSON command to Blender MCP add-on over TCP and return parsed response."""
    payload = json.dumps({"type": cmd_type, "params": params or {}}, ensure_ascii=False).encode("utf-8")
    with socket.create_connection((host, port), timeout=timeout) as sock:
        sock.settimeout(timeout)
        sock.sendall(payload)
        chunks: list[bytes] = []
        while True:
            try:
                data = sock.recv(65536)
            except socket.timeout:
                if chunks:
                    break
                raise TimeoutError(f"Blender MCP timed out after {timeout}s")
            if not data:
                break
            chunks.append(data)
            try:
                return json.loads(b"".join(chunks).decode("utf-8"))
            except json.JSONDecodeError:
                continue
    raw = b"".join(chunks).decode("utf-8", errors="replace").strip()
    if not raw:
        raise RuntimeError("Empty response from Blender MCP socket")
    return json.loads(raw)


def exec_live(
    code: str,
    host: str = "127.0.0.1",
    port: int = 9876,
    timeout: float = 60.0,
) -> dict[str, Any]:
    """Execute Python (bpy) code in an open Blender instance via MCP add-on."""
    return send_mcp_command("execute_code", {"code": code}, host=host, port=port, timeout=timeout)


def get_scene_info(host: str = "127.0.0.1", port: int = 9876, timeout: float = 15.0) -> dict[str, Any]:
    """Inspect active objects, lights, and cameras in the live Blender viewport."""
    return send_mcp_command("get_scene_info", {}, host=host, port=port, timeout=timeout)


def render_headless(
    bpy_code: str,
    blend_file: str | None = None,
    timeout: int = 180,
    blender_bin: str | None = None,
) -> dict[str, Any]:
    """Run a bpy Python script in headless Blender (`blender --background --python`).

    Returns a dict with ok, returncode, blender, stdout, stderr.
    Save rendered PNG/MP4/.blend to the current working directory (`.`) so the
    desktop workbench automatically displays them to the user.
    """
    exe = blender_bin or find_blender()
    if not exe:
        return {
            "ok": False,
            "returncode": -1,
            "blender": None,
            "stdout": "",
            "stderr": "未找到 blender.exe，请确认已安装 Blender 或设置环境变量 BLENDER_BIN。",
        }

    with tempfile.NamedTemporaryFile("w", suffix=".py", encoding="utf-8", delete=False) as tf:
        tf.write(bpy_code)
        script_path = tf.name

    try:
        cmd = [exe, "--background"]
        if blend_file:
            cmd.append(str(blend_file))
        cmd.extend(["--python", script_path])
        env = {**os.environ, "PYTHONIOENCODING": "utf-8"}
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            cwd=os.getcwd(),
            env=env,
        )
        return {
            "ok": proc.returncode == 0,
            "returncode": proc.returncode,
            "blender": exe,
            "stdout": (proc.stdout or "")[-4000:],
            "stderr": (proc.stderr or "")[-4000:],
        }
    except subprocess.TimeoutExpired as exc:
        return {
            "ok": False,
            "returncode": -2,
            "blender": exe,
            "stdout": str(exc.stdout or "")[-2000:],
            "stderr": f"Blender 渲染超时（>{timeout}s），建议降低分辨率/采样数或改用 EEVEE。",
        }
    finally:
        try:
            Path(script_path).unlink(missing_ok=True)
        except OSError:
            pass
