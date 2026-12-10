#!/usr/bin/env python3
"""
desktop_kit.py - Layer 3 Windows Desktop GUI operator for 熟练度系统.
Priority 1: Windows UI Automation control tree (pywinauto) -> zero visual token bloat.
Priority 2: Visual screenshot + coordinate mouse/keyboard fallback (mss/PIL + pyautogui).
Reads JSON payload from stdin and writes JSON result to stdout.
"""
import json
import os
import subprocess
import sys
import time


def out(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False))
    sys.stdout.flush()


def has_mod(name):
    try:
        __import__(name)
        return True
    except Exception:
        return False


def set_clipboard_text(text):
    if has_mod("pyperclip"):
        import pyperclip
        pyperclip.copy(text)
        return True
    if sys.platform == "win32":
        p = subprocess.Popen(
            ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", "Set-Clipboard -Value ([Console]::In.ReadToEnd())"],
            stdin=subprocess.PIPE,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        p.communicate(input=text.encode("utf-8"), timeout=5)
        return p.returncode == 0
    return False


def read_text_payload(payload):
    fp = str(payload.get("file_path") or "").strip()
    if fp:
        if not os.path.isfile(fp):
            raise FileNotFoundError(f"文件不存在：{fp}")
        with open(fp, "r", encoding="utf-8") as f:
            return f.read(), fp
    return str(payload.get("text") if payload.get("text") is not None else ""), ""


def find_uia_window(title_kw):
    from pywinauto import Desktop
    desk = Desktop(backend="uia")
    wins = desk.windows()
    kw = str(title_kw or "").strip().lower()
    for w in wins:
        try:
            t = w.window_text() or ""
            if kw and kw in t.lower():
                return w
        except Exception:
            continue
    return None


def main():
    try:
        raw_in = sys.stdin.read()
        payload = json.loads(raw_in) if raw_in.strip() else {}
    except Exception as e:
        out({"ok": False, "error": f"参数 JSON 无效：{e}"})
        return

    action = str(payload.get("action") or "status").strip().lower()

    if action == "status":
        mods = {
            "pywinauto": has_mod("pywinauto"),
            "pyautogui": has_mod("pyautogui"),
            "mss": has_mod("mss"),
            "PIL": has_mod("PIL"),
        }
        missing = [k for k, v in mods.items() if not v]
        out({
            "ok": True,
            "platform": sys.platform,
            "modules": mods,
            "hint": ("全部桌面操控依赖已就绪。" if not missing else f"缺少可选库：{', '.join(missing)}。可运行 `pip install pywinauto pyautogui mss pillow` 或执行 setup-desktop-agent.ps1。"),
        })
        return

    if action == "screenshot":
        out_path = str(payload.get("out_path") or "").strip()
        if not out_path:
            out({"ok": False, "error": "screenshot 缺少输出路径 out_path"})
            return
        os.makedirs(os.path.dirname(out_path), exist_ok=True)
        try:
            if has_mod("mss"):
                import mss
                with mss.mss() as sct:
                    mon = sct.monitors[1] if len(sct.monitors) > 1 else sct.monitors[0]
                    sct.shot(mon=1 if len(sct.monitors) > 1 else 0, output=out_path)
                    out({"ok": True, "path": out_path, "width": mon["width"], "height": mon["height"]})
                    return
            if has_mod("PIL"):
                from PIL import ImageGrab
                img = ImageGrab.grab()
                img.save(out_path)
                out({"ok": True, "path": out_path, "width": img.width, "height": img.height})
                return
            if has_mod("pyautogui"):
                import pyautogui
                img = pyautogui.screenshot()
                img.save(out_path)
                out({"ok": True, "path": out_path, "width": img.width, "height": img.height})
                return
            out({"ok": False, "error": "缺少截屏库（mss / pillow / pyautogui）。请运行 `pip install mss pillow pyautogui`。"})
            return
        except Exception as e:
            out({"ok": False, "error": f"截屏失败：{e}"})
            return

    if action in ("list_windows", "focus_window", "inspect_window", "click_control", "type_control"):
        if sys.platform != "win32":
            out({"ok": False, "error": "UIA 控件树操控仅支持 Windows 系统"})
            return
        if not has_mod("pywinauto"):
            out({"ok": False, "error": "未安装 pywinauto。请运行 `pip install pywinauto` 或执行 setup-desktop-agent.ps1。"})
            return
        try:
            from pywinauto import Desktop
            if action == "list_windows":
                desk = Desktop(backend="uia")
                items = []
                for w in desk.windows():
                    try:
                        title = (w.window_text() or "").strip()
                        if not title or not w.is_visible():
                            continue
                        rect = w.rectangle()
                        if rect.width() < 40 or rect.height() < 40:
                            continue
                        items.append({"index": len(items), "title": title[:100], "rect": [rect.left, rect.top, rect.right, rect.bottom]})
                        if len(items) >= 40:
                            break
                    except Exception:
                        continue
                out({"ok": True, "windows": items})
                return

            win_kw = str(payload.get("window_title") or "").strip()
            if not win_kw:
                out({"ok": False, "error": f"{action} 需要提供 window_title（窗口标题关键词）"})
                return
            win = find_uia_window(win_kw)
            if not win:
                out({"ok": False, "error": f"未找到标题包含「{win_kw}」的可见窗口"})
                return

            if action == "focus_window":
                win.set_focus()
                out({"ok": True, "focused": win.window_text()})
                return

            if action == "inspect_window":
                allow_types = {"Button", "Edit", "Document", "MenuItem", "TabItem", "ListItem", "CheckBox", "ComboBox", "Hyperlink", "TreeItem"}
                controls = []
                idx = 1
                for ctrl in win.descendants():
                    if len(controls) >= 80:
                        break
                    try:
                        ctype = ctrl.element_info.control_type or ""
                        if ctype not in allow_types:
                            continue
                        name = (ctrl.window_text() or ctrl.element_info.name or "").strip().replace("\n", " ")[:60]
                        if not name and ctype not in ("Edit", "Document"):
                            continue
                        controls.append(f'[w{idx}] {ctype} "{name or "(输入区)"}"')
                        idx += 1
                    except Exception:
                        continue
                out({"ok": True, "window": win.window_text(), "control_count": len(controls), "controls": "\n".join(controls)})
                return

            target_name = str(payload.get("control_name") or "").strip()
            target_type = str(payload.get("control_type") or "").strip()
            if not target_name and not target_type:
                out({"ok": False, "error": f"{action} 需要提供 control_name 或 control_type"})
                return
            win.set_focus()
            time.sleep(0.15)
            matched = None
            for ctrl in win.descendants():
                try:
                    ctype = ctrl.element_info.control_type or ""
                    name = (ctrl.window_text() or ctrl.element_info.name or "").strip()
                    if target_type and ctype.lower() != target_type.lower():
                        continue
                    if target_name and target_name.lower() not in name.lower():
                        continue
                    matched = ctrl
                    break
                except Exception:
                    continue
            if not matched:
                out({"ok": False, "error": f"在窗口「{win.window_text()}」中未找到控件（name={target_name}, type={target_type}）"})
                return

            if action == "click_control":
                if payload.get("double_click"):
                    matched.double_click_input()
                elif payload.get("right_click"):
                    matched.right_click_input()
                else:
                    matched.click_input()
                out({"ok": True, "window": win.window_text(), "clicked": matched.window_text() or target_name})
                return

            if action == "type_control":
                content, src_file = read_text_payload(payload)
                matched.click_input()
                time.sleep(0.1)
                if payload.get("clear", False):
                    matched.type_keys("^a{BACKSPACE}")
                if set_clipboard_text(content):
                    matched.type_keys("^v")
                else:
                    matched.type_keys(content, with_spaces=True)
                out({"ok": True, "window": win.window_text(), "typed_chars": len(content), "from_file": src_file})
                return
        except Exception as e:
            out({"ok": False, "error": str(e)[:600]})
            return

    if action in ("hotkey", "click_xy", "drag_xy", "scroll_xy"):
        if not has_mod("pyautogui"):
            out({"ok": False, "error": "未安装 pyautogui。请运行 `pip install pyautogui` 或执行 setup-desktop-agent.ps1。"})
            return
        try:
            import pyautogui
            pyautogui.FAILSAFE = True
            if action == "hotkey":
                keys = payload.get("keys") or []
                if isinstance(keys, str):
                    keys = [k.strip() for k in keys.replace("+", ",").split(",") if k.strip()]
                if not keys:
                    out({"ok": False, "error": "hotkey 需要提供 keys，如 ['ctrl', 's']"})
                    return
                pyautogui.hotkey(*keys)
                out({"ok": True, "hotkey": keys})
                return
            if action == "click_xy":
                x, y = int(payload["x"]), int(payload["y"])
                btn = str(payload.get("button") or "left")
                clicks = int(payload.get("clicks") or 1)
                pyautogui.click(x=x, y=y, clicks=clicks, button=btn)
                out({"ok": True, "clicked_xy": [x, y], "button": btn, "clicks": clicks})
                return
            if action == "drag_xy":
                x, y = int(payload["x"]), int(payload["y"])
                tx, ty = int(payload["to_x"]), int(payload["to_y"])
                pyautogui.moveTo(x, y)
                pyautogui.dragTo(tx, ty, duration=0.35, button="left")
                out({"ok": True, "dragged": [[x, y], [tx, ty]]})
                return
            if action == "scroll_xy":
                amount = int(payload.get("amount") or -500)
                if payload.get("x") is not None and payload.get("y") is not None:
                    pyautogui.scroll(amount, x=int(payload["x"]), y=int(payload["y"]))
                else:
                    pyautogui.scroll(amount)
                out({"ok": True, "scrolled": amount})
                return
        except Exception as e:
            out({"ok": False, "error": str(e)[:600]})
            return

    out({"ok": False, "error": f"未知桌面动作：{action}"})


if __name__ == "__main__":
    main()
