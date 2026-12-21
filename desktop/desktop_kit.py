#!/usr/bin/env python3
"""
desktop_kit.py - Layer 3 Windows Desktop GUI operator for 熟练度系统.
Priority 1: Windows UI Automation control tree (pywinauto) -> zero visual token bloat.
Priority 2: Visual screenshot + coordinate mouse/keyboard fallback (mss/PIL + pyautogui).
Reads JSON payload from stdin and writes JSON result to stdout.
"""
from automation_guard import check_target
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
    matches=[]
    for w in wins:
        try:
            t = w.window_text() or ""
            if kw and kw in t.lower():
                matches.append(w)
        except Exception:
            continue
    exact=[w for w in matches if w.window_text().lower()==kw]
    targets=exact or matches
    return targets[0] if len(targets)==1 else None


def window_mouse(win, payload, frame):
    import win32gui as gui
    root=win.handle
    if payload.get("frame")!=frame:
        raise ValueError("窗口或尺寸已变化，请重新截图")
    def point(x,y):
        x,y=int(x),int(y)
        if not 0<=x<frame["width"] or not 0<=y<frame["height"]:
            raise ValueError("坐标超出窗口")
        return gui.ClientToScreen(root,(x,y))
    start=point(payload["x"],payload["y"])
    target=root
    for _ in range(24):
        child=gui.ChildWindowFromPointEx(target,gui.ScreenToClient(target,start),7)
        if not child or child==target:
            break
        target=child
    if payload.get("action") in ("click_xy","drag_xy"):
        label = gui.GetWindowText(target) if target!=root and "button" in gui.GetClassName(target).lower() else ""
        check_target(payload,root,label,out,force=gui.GetClassName(root)=="#32770" and bool(label))
    if target!=root and not gui.IsChild(root,target):
        raise ValueError("目标已变化")
    def pack(p):
        return (p[0]&65535)|((p[1]&65535)<<16)
    def send(msg,keys,p):
        gui.PostMessage(target,msg,keys,pack(gui.ScreenToClient(target,p)))
    action=payload["action"]
    end=point(payload["to_x"],payload["to_y"]) if action=="drag_xy" else start
    before=gui.GetForegroundWindow()
    if action=="scroll_xy":
        steps=max(-50,min(50,int(payload.get("amount",-3))))
        gui.PostMessage(target,0x20A,(steps*120&65535)<<16,pack(start))
    else:
        send(0x200,0,start)
        if action!="move_xy":
            down,flag={"left":(0x201,1),"right":(0x204,2),"middle":(0x207,16)}[payload.get("button","left")]
            send(down,flag,start)
            try:
                if action=="drag_xy":
                    for i in range(1,17):
                        send(0x200,flag,tuple(round(a+(b-a)*i/16) for a,b in zip(start,end)))
                        time.sleep(.012)
            finally:
                send(down+1,0,end)
    time.sleep(.25)
    return {"delivered":True,"verified":None,"pointer":gui.ScreenToClient(root,end),
            "activated":before!=root and gui.GetForegroundWindow()==root}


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

    virtual=action in ("move_xy","click_xy","drag_xy","scroll_xy") and payload.get("foreground") is not True
    if virtual and not payload.get("window_title"):
        out({"ok":False,"error":"先截取目标窗口"})
        return
    if action == "screenshot" or virtual:
        out_path = str(payload.get("out_path") or "").strip()
        if not out_path:
            out({"ok": False, "error": "screenshot 缺少输出路径 out_path"})
            return
        os.makedirs(os.path.dirname(out_path), exist_ok=True)
        try:
            if payload.get("window_title"):
                from PIL import ImageGrab
                win=find_uia_window(payload["window_title"])
                if not win:
                    out({"ok":False,"error":"未找到指定窗口"})
                    return
                import ctypes, win32gui, win32ui
                from PIL import Image
                hwnd=win.handle
                import win32process
                if win32gui.IsIconic(hwnd):
                    raise ValueError("窗口已最小化，无法获得可靠画面")
                # Match the drawing application's logical pixels, including mixed DPI.
                user=ctypes.windll.user32
                user.GetWindowDpiAwarenessContext.restype=ctypes.c_void_p
                context=user.GetWindowDpiAwarenessContext(ctypes.c_void_p(hwnd))
                if context:
                    user.SetThreadDpiAwarenessContext(ctypes.c_void_p(context))
                _,_,width,height=win32gui.GetClientRect(hwnd)
                frame=dict(hwnd=hwnd,pid=win32process.GetWindowThreadProcessId(hwnd)[1],width=width,height=height)
                info=window_mouse(win,payload,frame) if virtual else {}
                dc=win32gui.GetDC(hwnd)
                source=win32ui.CreateDCFromHandle(dc)
                dest=source.CreateCompatibleDC()
                bmp=win32ui.CreateBitmap()
                try:
                    bmp.CreateCompatibleBitmap(source,width,height)
                    dest.SelectObject(bmp)
                    if not ctypes.windll.user32.PrintWindow(hwnd,dest.GetSafeHdc(),3):
                        raise RuntimeError("窗口不支持后台截图")
                    img=Image.frombytes("RGB",(width,height),bmp.GetBitmapBits(True),"raw","BGRX")
                finally:
                    dest.DeleteDC()
                    source.DeleteDC()
                    win32gui.ReleaseDC(hwnd,dc)
                    win32gui.DeleteObject(bmp.GetHandle())
                if all(lo==hi for lo,hi in img.getextrema()):
                    out({"ok":False,"error":"窗口仅返回纯色画面，请使用 inspect_window"})
                    return
                img.save(out_path)
                out({"ok":True,"path":out_path,"width":img.width,"height":img.height,"frame":frame,**info})
                return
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
            out({"ok": False, "error": f"窗口画面或操作失败：{e}",**locals().get("info",{})})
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
                allow_types = {"Text", "Button", "Edit", "Document", "MenuItem", "TabItem", "ListItem", "CheckBox", "ComboBox", "Hyperlink", "TreeItem"}
                controls = []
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
                        controls.append(f'{ctype} "{name or "(输入区)"}"')
                    except Exception:
                        continue
                out({"ok": True, "window": win.window_text(), "control_count": len(controls), "controls": "\n".join(controls)})
                return

            target_name = str(payload.get("control_name") or "").strip()
            target_type = str(payload.get("control_type") or "").strip()
            if not target_name and not target_type:
                out({"ok": False, "error": f"{action} 需要提供 control_name 或 control_type"})
                return
            matches = []
            for ctrl in win.descendants():
                try:
                    ctype = ctrl.element_info.control_type or ""
                    name = (ctrl.window_text() or ctrl.element_info.name or "").strip()
                    if target_type and ctype.lower() != target_type.lower():
                        continue
                    if target_name and target_name.lower() not in name.lower():
                        continue
                    matches.append(ctrl)
                except Exception:
                    continue
            if len(matches)>1:
                out({"ok":False,"error":"多个控件匹配，请指定唯一名称和类型"})
                return
            matched=matches[0] if matches else None
            if not matched:
                out({"ok": False, "error": f"在窗口「{win.window_text()}」中未找到控件（name={target_name}, type={target_type}）"})
                return

            import win32gui
            if action == "click_control":
                check_target(payload,win.handle,matched.window_text() or matched.element_info.name or "",out,force=win32gui.GetClassName(win.handle)=="#32770")
            hwnd=matched.handle
            native=win32gui.GetClassName(hwnd).lower().split(".") if hwnd else []
            if not matched.is_enabled():
                out({"ok":False,"error":"控件不可用"})
                return
            # UIA providers can activate the window even without set_focus().
            # Native text updates and push-button notifications need no keyboard input.
            def send_background(target,msg,wparam,lparam):
                import ctypes
                from ctypes import wintypes
                send=ctypes.windll.user32.SendMessageTimeoutW
                send.argtypes=[wintypes.HWND,wintypes.UINT,wintypes.WPARAM,wintypes.LPARAM,wintypes.UINT,wintypes.UINT,ctypes.POINTER(ctypes.c_size_t)]
                result=ctypes.c_size_t()
                if not send(target,msg,wparam,lparam,2,2000,ctypes.byref(result)):
                    raise RuntimeError("控件未响应")
                return result.value

            def interface(name):
                try:
                    return getattr(matched, name)
                except Exception:
                    return None
            if action == "click_control" and not (payload.get("double_click") or payload.get("right_click")):
                invoke = interface("iface_invoke")
                push="button" in native and matched.element_info.control_type=="Button" and (win32gui.GetWindowLong(hwnd,-16)&15) in (0,1,11)
                if push or invoke is not None:
                    if push:
                        send_background(win32gui.GetParent(hwnd),0x111,win32gui.GetDlgCtrlID(hwnd)&65535,hwnd)
                    else:
                        invoke.Invoke()
                    time.sleep(0.25)
                    try:
                        labels=[c.window_text() for c in win.descendants(control_type="Text")][:16]
                    except Exception:
                        labels=[]
                    out({"ok": True, "background": True if push else None, "clicked": target_name,"observed":labels})
                    return
            if action == "type_control":
                if payload.get("plain_input") and (matched.element_info.control_type!="Edit" or matched.element_info.element.CurrentIsPassword or win.window_text().casefold()!=win_kw.casefold()):
                    out({"ok":False,"error":"请指定完整窗口标题和普通编辑框"})
                    return
                value = interface("iface_value")
                if value is not None and not value.CurrentIsReadOnly:
                    content, src_file = read_text_payload(payload)
                    expected = ("" if payload.get("clear") else value.CurrentValue) + content
                    if "edit" in native:
                        import ctypes
                        buf=ctypes.create_unicode_buffer(expected)
                        send_background(hwnd,0x000C,0,ctypes.addressof(buf))
                    else:
                        value.SetValue(expected)
                    if value.CurrentValue != expected:
                        out({"ok":False,"verified":False,"error":"输入回读不一致"})
                        return
                    out({"ok": True, "background": True if "edit" in native else None, "verified": True, "typed_chars": len(content), "from_file": src_file})
                    return
            if payload.get("foreground") is not True:
                out({"ok":False,"needs_foreground":True,"error":"控件不支持后台操作，可申请 foreground"})
                return
            win.set_focus()
            time.sleep(0.15)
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
            if payload.get("bound_input"):
                import win32gui as gui
                win=find_uia_window(payload.get('window_title'))
                if not win or gui.GetForegroundWindow()!=win.handle:
                    raise ValueError("目标窗口不在前台，已停止输入")
                for x,y in [('x','y'),('to_x','to_y')]:
                    if x not in payload and y not in payload:
                        continue
                    handle=gui.WindowFromPoint((int(payload[x]),int(payload[y])))
                    if handle!=win.handle and not gui.IsChild(win.handle,handle):
                        raise ValueError("坐标已超出目标窗口")
                check_target(payload,win.handle,action,out,force=gui.GetClassName(win.handle)=="#32770")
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
                amount = max(-50,min(50,int(payload.get("amount") or -3)))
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
