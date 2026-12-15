#!/usr/bin/env python3
"""
browser_kit.py - Persistent Edge/Chrome CDP browser operator for 熟练度系统.
Reads a JSON command from stdin (UTF-8) and outputs a single JSON object to stdout.
Uses compact numbered control trees (data-ai-ref="b1"...) so pure-text local models
can operate web apps accurately without visual tokens or HTML bloat.
"""
import json
import os
import shutil
import subprocess
import sys
import time
import urllib.request


SNAPSHOT_JS = r"""
() => {
  const MAX_ITEMS = 90;
  const selector = [
    'a[href]', 'button', 'input', 'textarea', 'select',
    '[contenteditable="true"]', '[contenteditable=""]',
    '[role="button"]', '[role="link"]', '[role="textbox"]',
    '[role="tab"]', '[role="menuitem"]', '[role="checkbox"]',
    '[role="switch"]', '[role="combobox"]'
  ].join(',');

  // Clear old refs
  document.querySelectorAll('[data-ai-ref]').forEach(el => el.removeAttribute('data-ai-ref'));

  const isVisible = (el) => {
    const st = window.getComputedStyle(el);
    if (!st || st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    if (r.bottom < -200 || r.top > window.innerHeight + 600) return false;
    return true;
  };

  const clean = (s, maxLen = 70) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, maxLen);

  const raw = Array.from(document.querySelectorAll(selector));
  const controls = [];
  let idx = 1;

  for (const el of raw) {
    if (controls.length >= MAX_ITEMS) break;
    if (!isVisible(el)) continue;
    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute('role') || '';
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (tag === 'input' && type === 'hidden') continue;

    const isEditable = el.isContentEditable || tag === 'textarea' || (tag === 'input' && !['button', 'submit', 'reset', 'checkbox', 'radio', 'file'].includes(type));
    const label = clean(
      el.getAttribute('aria-label') ||
      el.getAttribute('placeholder') ||
      el.getAttribute('title') ||
      el.innerText ||
      el.value ||
      el.getAttribute('name') ||
      ''
    );
    if (!label && !isEditable && tag !== 'input' && tag !== 'select') continue;

    const ref = 'b' + (idx++);
    el.setAttribute('data-ai-ref', ref);

    let kind = tag;
    if (el.isContentEditable && tag !== 'input' && tag !== 'textarea') kind = 'contenteditable';
    else if (tag === 'input') kind = type ? `input(${type})` : 'input(text)';
    else if (role) kind = role;

    const val = (tag === 'input' || tag === 'textarea' || tag === 'select')
      ? clean(el.value || '', 40)
      : (el.isContentEditable ? `${(el.innerText || '').trim().length} chars` : '');

    controls.push({
      ref,
      kind,
      label: label || '(未命名控件)',
      value: val,
      disabled: !!el.disabled
    });
  }

  const bodyText = clean(document.body ? document.body.innerText : '', 1800);
  return {
    title: document.title || '',
    url: location.href || '',
    controls,
    text_excerpt: bodyText
  };
}
"""


session_downloads = []


def save_session_download(download, state_file):
    import tempfile
    folder = os.path.join(os.path.dirname(state_file), "downloads")
    os.makedirs(folder, exist_ok=True)
    suffix = os.path.splitext(os.path.basename(download.suggested_filename))[1]
    if not suffix[1:].isalnum() or len(suffix) > 12:
        suffix = ".bin"
    fd, target = tempfile.mkstemp(prefix="download_", suffix=suffix, dir=folder)
    os.close(fd)
    try:
        download.save_as(target)
        session_downloads.append({"name": os.path.basename(target), "path": target})
    except Exception:
        os.unlink(target)
        raise


def out(obj):
    if session_downloads:
        obj["downloads"] = session_downloads
    sys.stdout.write(json.dumps(obj, ensure_ascii=False))
    sys.stdout.flush()


def cdp_is_alive(cdp_url):
    try:
        req = urllib.request.Request(cdp_url.rstrip("/") + "/json/version")
        with urllib.request.urlopen(req, timeout=1.5) as r:
            return json.loads(r.read().decode("utf-8", errors="ignore"))
    except Exception:
        return None


def find_browser_exe():
    if sys.platform == "win32":
        candidates = [
            os.path.join(os.environ.get("PROGRAMFILES(X86)", ""), r"Microsoft\Edge\Application\msedge.exe"),
            os.path.join(os.environ.get("PROGRAMFILES", ""), r"Microsoft\Edge\Application\msedge.exe"),
            os.path.join(os.environ.get("PROGRAMFILES", ""), r"Google\Chrome\Application\chrome.exe"),
            os.path.join(os.environ.get("PROGRAMFILES(X86)", ""), r"Google\Chrome\Application\chrome.exe"),
            os.path.join(os.environ.get("LOCALAPPDATA", ""), r"Google\Chrome\Application\chrome.exe"),
        ]
        for p in candidates:
            if p and os.path.isfile(p):
                return p
    for name in ("msedge", "google-chrome", "chromium", "chromium-browser"):
        found = shutil.which(name)
        if found:
            return found
    return ""


def parse_port(cdp_url):
    try:
        tail = cdp_url.split("://", 1)[-1].split("/", 1)[0]
        return int(tail.split(":")[-1])
    except Exception:
        return 9222


def launch_browser(cdp_url, profile_dir, start_url=""):
    alive = cdp_is_alive(cdp_url)
    if alive:
        return {"ok": True, "already_running": True, "cdp_url": cdp_url, "browser": alive.get("Browser", "")}
    exe = find_browser_exe()
    if not exe:
        return {"ok": False, "error": "未在本机找到 Microsoft Edge 或 Google Chrome，请先安装浏览器或手动以 --remote-debugging-port=9222 启动。"}
    port = parse_port(cdp_url)
    os.makedirs(profile_dir, exist_ok=True)
    cmd = [
        exe,
        f"--remote-debugging-port={port}",
        f"--user-data-dir={profile_dir}",
        "--disk-cache-size=67108864",
        "--no-first-run",
        "--no-default-browser-check",
    ]
    if start_url:
        cmd.append(start_url)
    kwargs = {"stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL}
    if sys.platform == "win32":
        kwargs["creationflags"] = 0x00000008 | 0x00000200  # DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
    else:
        kwargs["start_new_session"] = True
    subprocess.Popen(cmd, **kwargs)
    for _ in range(32):
        time.sleep(0.25)
        alive = cdp_is_alive(cdp_url)
        if alive:
            return {"ok": True, "launched": True, "exe": exe, "profile_dir": profile_dir, "cdp_url": cdp_url, "browser": alive.get("Browser", "")}
    return {"ok": False, "error": f"已启动浏览器（{exe}），但在 8 秒内未检测到 CDP 端口 {port} 就绪。"}


def get_pages(browser):
    pages = []
    for ctx in browser.contexts:
        for p in ctx.pages:
            pages.append(p)
    return pages


def pick_page(browser, tab_index=None):
    pages = get_pages(browser)
    if not pages:
        ctx = browser.contexts[0] if browser.contexts else browser.new_context()
        return ctx.new_page()
    if tab_index is not None:
        idx = int(tab_index)
        if 0 <= idx < len(pages):
            return pages[idx]
    # Prefer the last non-blank page
    for p in reversed(pages):
        if p.url and not p.url.startswith("about:") and not p.url.startswith("edge://") and not p.url.startswith("chrome://"):
            return p
    return pages[-1]


def take_snapshot(page, state_file=""):
    data = page.evaluate(SNAPSHOT_JS)
    controls = data.get("controls", [])
    compact_lines = []
    ref_map = {}
    for c in controls:
        ref = c["ref"]
        ref_map[ref] = {"kind": c["kind"], "label": c["label"]}
        val_part = f' val="{c["value"]}"' if c.get("value") else ""
        dis_part = " [disabled]" if c.get("disabled") else ""
        compact_lines.append(f'[{ref}] {c["kind"]} "{c["label"]}"{val_part}{dis_part}')
    if state_file:
        try:
            os.makedirs(os.path.dirname(state_file), exist_ok=True)
            with open(state_file, "w", encoding="utf-8") as f:
                json.dump({"url": data.get("url", ""), "title": data.get("title", ""), "refs": ref_map}, f, ensure_ascii=False)
        except Exception:
            pass
    return {
        "ok": True,
        "title": data.get("title", ""),
        "url": data.get("url", ""),
        "control_count": len(controls),
        "controls": "\n".join(compact_lines),
        "text_excerpt": data.get("text_excerpt", ""),
    }


def read_fill_content(payload):
    fp = str(payload.get("file_path") or "").strip()
    if fp:
        if not os.path.isfile(fp):
            raise FileNotFoundError(f"要注入的本地文件不存在：{fp}")
        with open(fp, "r", encoding="utf-8") as f:
            raw = f.read()
        s_line = payload.get("start_line")
        e_line = payload.get("end_line")
        if s_line or e_line:
            lines = raw.splitlines()
            s = max(1, int(s_line or 1))
            e = min(len(lines), int(e_line or len(lines)))
            raw = "\n".join(lines[s - 1 : e])
        return raw, fp
    return str(payload.get("text") if payload.get("text") is not None else ""), ""


def main():
    try:
        raw_in = sys.stdin.read()
        payload = json.loads(raw_in) if raw_in.strip() else {}
    except Exception as e:
        out({"ok": False, "error": f"参数 JSON 无效：{e}"})
        return

    action = str(payload.get("action") or "status").strip().lower()
    cdp_url = str(payload.get("cdp_url") or "http://127.0.0.1:9222").strip()
    profile_dir = str(payload.get("profile_dir") or "").strip()
    state_file = str(payload.get("state_file") or "").strip()

    if action == "launch":
        out(launch_browser(cdp_url, profile_dir or os.path.join(os.getcwd(), "browser_profile"), str(payload.get("url") or "")))
        return

    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        if action == "status":
            alive = cdp_is_alive(cdp_url)
            out({
                "ok": False,
                "playwright_installed": False,
                "cdp_alive": bool(alive),
                "error": "未安装 Python playwright 库。请运行 `pip install playwright`（无需额外下载浏览器内核，将直接复用本机 Edge/Chrome）。",
            })
            return
        out({"ok": False, "error": "未安装 Python playwright 库。请先运行 `pip install playwright` 或执行工作台目录中的 setup-desktop-agent.ps1。"})
        return

    if action == "status":
        alive = cdp_is_alive(cdp_url)
        if not alive:
            out({
                "ok": True,
                "playwright_installed": True,
                "cdp_alive": False,
                "cdp_url": cdp_url,
                "hint": "尚未检测到已开启调试端口的浏览器。可调用 browser_control(action='launch') 启动专属持久化 Edge/Chrome。",
            })
            return
        with sync_playwright() as p:
            browser = p.chromium.connect_over_cdp(cdp_url)
            tabs = [{"index": i, "title": pg.title(), "url": pg.url} for i, pg in enumerate(get_pages(browser))]
            browser.close()
        out({"ok": True, "playwright_installed": True, "cdp_alive": True, "cdp_url": cdp_url, "browser": alive.get("Browser", ""), "tabs": tabs})
        return

    # Auto-check CDP before operations
    if not cdp_is_alive(cdp_url):
        if action == "open" and profile_dir:
            res = launch_browser(cdp_url, profile_dir, "")
            if not res.get("ok"):
                out(res)
                return
        else:
            out({"ok": False, "error": f"未连接到浏览器调试端口（{cdp_url}）。请先调用 browser_control(action='launch') 启动持久化浏览器。"})
            return

    try:
        with sync_playwright() as p:
            browser = p.chromium.connect_over_cdp(cdp_url)
            try:
                if action == "tabs":
                    tabs = [{"index": i, "title": pg.title(), "url": pg.url} for i, pg in enumerate(get_pages(browser))]
                    out({"ok": True, "tabs": tabs})
                    return

                if action == "switch_tab":
                    pages = get_pages(browser)
                    target = None
                    if payload.get("tab_index") is not None:
                        idx = int(payload["tab_index"])
                        if 0 <= idx < len(pages):
                            target = pages[idx]
                    elif payload.get("title_contains"):
                        kw = str(payload["title_contains"]).lower()
                        for pg in pages:
                            if kw in (pg.title() or "").lower() or kw in (pg.url or "").lower():
                                target = pg
                                break
                    if not target:
                        out({"ok": False, "error": "未找到匹配的标签页"})
                        return
                    target.bring_to_front()
                    out(take_snapshot(target, state_file))
                    return

                page = pick_page(browser, payload.get("tab_index"))

                def watch_downloads(target):
                    if state_file:
                        target.on("download", lambda download: save_session_download(download, state_file))

                watch_downloads(page)

                if action == "open":
                    url = str(payload.get("url") or "").strip()
                    if not url:
                        out({"ok": False, "error": "open 操作需要提供 url"})
                        return
                    if not url.startswith(("http://", "https://", "file://")):
                        url = "https://" + url
                    if payload.get("new_tab"):
                        page = browser.contexts[0].new_page()
                        watch_downloads(page)
                    page.bring_to_front()
                    page.goto(url, wait_until="domcontentloaded", timeout=30000)
                    page.wait_for_timeout(800)
                    out(take_snapshot(page, state_file))
                    return

                if action == "snapshot":
                    page.bring_to_front()
                    out(take_snapshot(page, state_file))
                    return

                if action == "click":
                    ref = str(payload.get("ref") or "").strip()
                    selector = str(payload.get("selector") or "").strip()
                    text = str(payload.get("text") or "").strip()
                    page.bring_to_front()
                    if ref:
                        loc = page.locator(f'[data-ai-ref="{ref}"]').first
                    elif selector:
                        loc = page.locator(selector).first
                    elif text:
                        loc = page.get_by_text(text, exact=False).first
                    else:
                        out({"ok": False, "error": "click 需要提供 ref（如 b3）、selector 或 text"})
                        return
                    loc.scroll_into_view_if_needed(timeout=5000)
                    loc.click(timeout=10000)
                    page.wait_for_timeout(700)
                    snap = take_snapshot(page, state_file)
                    snap["clicked"] = ref or selector or text
                    out(snap)
                    return

                if action == "fill":
                    ref = str(payload.get("ref") or "").strip()
                    selector = str(payload.get("selector") or "").strip()
                    if not ref and not selector:
                        out({"ok": False, "error": "fill 需要提供 ref（如 b2）或 selector"})
                        return
                    content, src_file = read_fill_content(payload)
                    page.bring_to_front()
                    loc = page.locator(f'[data-ai-ref="{ref}"]').first if ref else page.locator(selector).first
                    loc.scroll_into_view_if_needed(timeout=5000)
                    tag_info = loc.evaluate("el => ({tag: el.tagName.toLowerCase(), ce: !!el.isContentEditable})")
                    if tag_info.get("tag") in ("input", "textarea"):
                        loc.fill(content, timeout=15000)
                    else:
                        loc.click(timeout=10000)
                        if payload.get("clear", True):
                            page.keyboard.press("Control+a")
                            page.keyboard.press("Backspace")
                        page.keyboard.insert_text(content)
                    out({
                        "ok": True,
                        "filled": ref or selector,
                        "chars": len(content),
                        "from_file": src_file,
                        "title": page.title(),
                        "url": page.url,
                    })
                    return

                if action == "press":
                    key = str(payload.get("key") or "Enter").strip()
                    page.bring_to_front()
                    page.keyboard.press(key)
                    page.wait_for_timeout(500)
                    out({"ok": True, "pressed": key, "title": page.title(), "url": page.url})
                    return

                if action == "scroll":
                    direction = str(payload.get("direction") or "down").strip().lower()
                    amount = int(payload.get("amount") or 650)
                    delta = amount if direction == "down" else -amount
                    page.bring_to_front()
                    page.mouse.wheel(0, delta)
                    page.wait_for_timeout(400)
                    out(take_snapshot(page, state_file))
                    return

                if action == "upload":
                    fp = str(payload.get("file_path") or "").strip()
                    if not fp or not os.path.isfile(fp):
                        out({"ok": False, "error": f"上传文件不存在：{fp}"})
                        return
                    ref = str(payload.get("ref") or "").strip()
                    selector = str(payload.get("selector") or 'input[type="file"]').strip()
                    loc = page.locator(f'[data-ai-ref="{ref}"]').first if ref else page.locator(selector).first
                    loc.set_input_files(fp, timeout=10000)
                    page.wait_for_timeout(600)
                    out({"ok": True, "uploaded": fp, "title": page.title(), "url": page.url})
                    return

                if action == "wait":
                    secs = max(0.5, min(15.0, float(payload.get("seconds") or 2)))
                    wait_text = str(payload.get("text") or "").strip()
                    if wait_text:
                        page.get_by_text(wait_text, exact=False).first.wait_for(timeout=int(secs * 1000))
                    else:
                        page.wait_for_timeout(int(secs * 1000))
                    out(take_snapshot(page, state_file))
                    return

                if action == "eval_js":
                    expr = str(payload.get("script") or "").strip()
                    if not expr:
                        out({"ok": False, "error": "eval_js 需要提供 script"})
                        return
                    res = page.evaluate(expr)
                    out({"ok": True, "result": res})
                    return

                out({"ok": False, "error": f"未知浏览器动作：{action}"})
            finally:
                browser.close()
    except Exception as e:
        out({"ok": False, "error": str(e)[:600]})


if __name__ == "__main__":
    main()
