"""Check the resolved control before dispatching input."""
import unicodedata

def check_target(payload, scope, label, out, force=False):
    actual = unicodedata.normalize("NFKC", str(label)).strip().casefold()
    key = str(scope) + " | " + actual
    approved = payload.get("approved_target")
    if approved is not None:
        if approved == key:
            return
        out({"ok": False, "error": "目标已变化，请重新定位"})
        raise SystemExit
    if force and payload.get('bound_input'):
        out({"ok": False, "approval_target": key})
        raise SystemExit
