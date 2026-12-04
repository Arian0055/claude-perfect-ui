#!/usr/bin/env python3
"""
Add or remove the claude-perfect-ui hooks in Claude Code's settings.json.
Used by install.sh and install.ps1. Never touches other keys.

  settings_hook.py add    <settings.json> <python> <extract.py>
  settings_hook.py remove <settings.json>

The hook command is built here (not by the shell) so quoting is right on every OS:
"<python>" "<extract.py>", with forward slashes on Windows (works in cmd and Git Bash).

Prints one word: added (or updated) | present | removed | none
A backup (settings.json.bak-claude-perfect-ui-<time>) is written before any change.
"""
import json, os, shutil, sys, time

EVENTS = ("PostToolUse", "Stop")


def is_ours(h):
    cmd = (h or {}).get("command", "") if isinstance(h, dict) else ""
    return "extract.py" in cmd and ("claude-perfect-ui" in cmd or "claude-rtl" in cmd)  # old name too, so old hooks get updated


def has_ours(groups):
    return any(is_ours(h) for g in groups or [] if isinstance(g, dict) for h in g.get("hooks") or [])


def load(path):
    if not os.path.exists(path):
        return {}
    with open(path, encoding="utf-8-sig") as f:
        text = f.read()
    if not text.strip():
        return {}
    data = json.loads(text)
    if not isinstance(data, dict):
        raise ValueError("settings.json is not a JSON object")
    return data


def save(path, data):
    if os.path.exists(path):
        shutil.copy2(path, "%s.bak-claude-perfect-ui-%s" % (path, time.strftime("%Y%m%d-%H%M%S")))
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    tmp = path + ".tmp-claude-perfect-ui"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
        f.write("\n")
    os.replace(tmp, path)


def hook_command(py, script):
    if os.name == "nt":
        py, script = py.replace("\\", "/"), script.replace("\\", "/")
    return '"%s" "%s"' % (py, script)


def add(path, cmd):
    data = load(path)
    hooks = data.get("hooks")
    if hooks is None:
        hooks = {}
    if not isinstance(hooks, dict):
        raise ValueError('"hooks" in settings.json is not an object')
    changed = False
    for ev in EVENTS:
        groups = hooks.get(ev)
        if groups is None:
            groups = []
        if not isinstance(groups, list):
            raise ValueError('"hooks.%s" in settings.json is not a list' % ev)
        if has_ours(groups):  # already there: just point it at the current path
            for g in groups:
                for h in (g.get("hooks") or []) if isinstance(g, dict) else []:
                    if is_ours(h) and h.get("command") != cmd:
                        h["command"] = cmd
                        changed = True
            continue
        h = {"type": "command", "command": cmd, "timeout": 10}
        if ev == "PostToolUse":
            h["async"] = True
        groups.append({"hooks": [h]})
        hooks[ev] = groups
        changed = True
    if not changed:
        return "present"
    data["hooks"] = hooks
    save(path, data)
    return "added"  # or updated


def remove(path):
    data = load(path)
    hooks = data.get("hooks")
    if not isinstance(hooks, dict):
        return "none"
    changed = False
    for ev in list(hooks):
        groups = hooks[ev]
        if not isinstance(groups, list) or not has_ours(groups):
            continue
        keep = []
        for g in groups:
            if isinstance(g, dict) and isinstance(g.get("hooks"), list):
                rest = [h for h in g["hooks"] if not is_ours(h)]
                if not rest:
                    continue
                g["hooks"] = rest
            keep.append(g)
        if keep:
            hooks[ev] = keep
        else:
            del hooks[ev]
        changed = True
    if not changed:
        return "none"
    if not hooks:
        del data["hooks"]
    save(path, data)
    return "removed"


def main(argv):
    if len(argv) >= 5 and argv[1] == "add":
        print(add(argv[2], hook_command(argv[3], argv[4])))
    elif len(argv) >= 3 and argv[1] == "remove":
        print(remove(argv[2]))
    else:
        print(__doc__.strip(), file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv))
    except Exception as e:  # bad JSON etc. -> leave the file alone
        print("error: %s" % e, file=sys.stderr)
        sys.exit(1)
