<p align="center">
  <img src="assets/banner.jpg" alt="claude-rtl — live right-to-left viewer for Claude Code" title="claude-rtl" width="100%">
</p>

<h1 align="center">🌙 claude-rtl</h1>

<p align="center"><b>A live, right-to-left viewer for Claude Code sessions.</b></p>

Claude Code runs in a terminal, and terminals do not handle RTL text well. Persian, Arabic, and Hebrew come out reversed, broken, or mixed up with English. `claude-rtl` reads your Claude Code transcripts as they are written and shows them in a clean RTL web page on `localhost`, updated live.

<p align="center">
  <img src="https://img.shields.io/badge/python-3.8%2B-blue" alt="Python">
  <img src="https://img.shields.io/badge/platform-macOS-lightgrey" alt="Platform">
  <img src="https://img.shields.io/badge/dependencies-none-green" alt="Dependencies">
</p>

---

## ✨ Features

- ⚡ **Live**: new turns show up within a second, while Claude is still working.
- ↔️ **Correct RTL**: Persian/Arabic text reads right-to-left. English words, code, and paths inside it stay left-to-right.
- 🗂️ **All sessions**: every live session from every project shows in one list. It can jump to the active one by itself.
- 🛠️ **Tool calls made readable**: edits show as diffs, Bash shows as a code block, and other tool calls as short summaries.
- 🧹 **Clean output**: harness tags and system noise are removed. Tool-call XML that leaks into text is cleaned up.
- 🤖 **Subagents**: subagent transcripts are shown with their parent session.
- 🪶 **Cheap**: reads only the new bytes of each transcript (byte offsets), so it stays fast on very large sessions.
- 📦 **No dependencies**: plain Python 3 standard library and one HTML file.

## ⚙️ How it works

```
Claude Code writes transcript   ~/.claude/projects/<project>/<session>.jsonl
        │
        ├─ watcher.py  (daemon, always running, scans all live sessions)
        └─ extract.py  (optional hook, runs after each tool call / turn end)
        │
        ▼
~/.claude/claude-rtl-viewer/sessions/<session>.md   (clean markdown, append-only)
        │
        ▼
python -m http.server on 127.0.0.1:8787  →  index.html renders it RTL
```

The **watcher** is the main engine. The **hook** is an optional backup trigger.

## 📁 Files

| File | Job |
|---|---|
| 🖥️ `index.html` | The viewer. Polls the session files and renders them RTL. |
| 👀 `watcher.py` | Daemon. Scans transcripts, appends new turns to each session `.md`, keeps the session index. |
| 🪝 `extract.py` | Hook script. Reads hook JSON on stdin and updates that one session. |
| 🗑️ `extract.sh` | Old bash version of the hook. Not used. |
| 🔧 `config.json` | Settings (see below). |
| 🧩 `system/` | Example launchd plists, hook config, and shell aliases. |

## 🚀 Install (macOS)

**1️⃣ Clone and link into the runtime folder**

```bash
git clone https://github.com/hpakdaman/claude-rtl.git ~/Sites/claude-rtl
R=~/.claude/claude-rtl-viewer
mkdir -p $R
for f in config.json extract.py index.html watcher.py; do
  ln -s ~/Sites/claude-rtl/$f $R/$f
done
```

The runtime folder holds the data. The repo holds only code. Edit the repo and the runtime follows.

**2️⃣ Start the services**

The plists in `system/` use absolute paths (`/Users/hamed/...`). Change them to your home folder first.

```bash
cp system/*.plist ~/Library/LaunchAgents/
launchctl load ~/Library/LaunchAgents/com.hamed.claude-rtl-viewer.plist
launchctl load ~/Library/LaunchAgents/com.hamed.claude-rtl-viewer-watcher.plist
```

Both services start at login and restart if they stop. The web server listens on localhost only.

**3️⃣ Open it**

```bash
open http://127.0.0.1:8787
```

🪝 **Optional: hook.** Merge `system/claude-hooks.json` into `~/.claude/settings.json` under `hooks` (fix the path to `extract.py`).

⌨️ **Optional: aliases.** `cat system/zshrc-aliases.sh >> ~/.zshrc`

| Alias | Does |
|---|---|
| 🌐 `rtl` | Opens the viewer |
| 📜 `rtl-log` | Tails `watcher.log` |
| 🔄 `rtl-restart` | Restarts the watcher service |

### 🐧 Without launchd (Linux / quick try)

```bash
cd ~/.claude/claude-rtl-viewer
python3 watcher.py &
python3 -m http.server 8787 --bind 127.0.0.1
```

## 🔧 Config

`config.json`:

| Key | Default | Meaning |
|---|---|---|
| 📏 `max_lines` | 10000 | Max lines kept live per session. Older lines move to `archive/`. |
| 🧭 `auto_navigate` | true | Jump to the active session. |
| ⬇️ `auto_scroll` | true | Scroll to the newest text. |
| ⏱️ `refresh_ms` | 800 | How often the page polls (ms). |
| 📂 `collapse_code` | true | Fold code blocks. |
| 📄 `page_size` | 10 | Turns per page. |
| 🟢 `live_window_sec` | 1200 | A session counts as live for 20 minutes after its last write. |

## 💾 Runtime data

Stored in `~/.claude/claude-rtl-viewer/`, never in git:

| Path | What |
|---|---|
| 💬 `sessions/` | One `<session-id>.md` per session, plus `index.tsv` (list) and `active.txt` (current). |
| 🗄️ `archive/` | Lines pushed out after `max_lines`. |
| 📍 `offsets/` | How far each transcript was already read. |
| 📝 `server.log`, `watcher.log` | Service logs. |

## ⚠️ Known issues

- 📈 `server.log` has no rotation and grows forever.
- 🧹 Old session files in `sessions/` and `offsets/` are never cleaned up.
- 📌 The plists and hook use hard-coded user paths.

## 🔒 Privacy

🏠 Everything stays on your machine. The server binds to `127.0.0.1` only. 🔑 Your transcripts can hold secrets, so do not expose port 8787 to a network.

## 🙏 Credits

Banner photo by [Zeynep Sude Emek](https://www.pexels.com/photo/20785886/) on Pexels.
