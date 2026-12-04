<div align="center">

<img src="https://trapay.net/images/oss/claude-rtl-banner.png" alt="claude-rtl — broken Persian in the terminal vs clean RTL Persian in the viewer" title="claude-rtl" width="100%">

# 🌙 claude-rtl

### Read your Claude Code sessions in Persian, Arabic, or Hebrew — the right way.

A tiny local web viewer that follows your Claude Code transcripts **live**
and shows them **right-to-left**, with code and English kept left-to-right.

<p>
  <img src="https://img.shields.io/badge/Python-3.8%2B-3776AB?style=for-the-badge&logo=python&logoColor=white" alt="Python 3.8+">
  <img src="https://img.shields.io/badge/macOS-ready-000000?style=for-the-badge&logo=apple&logoColor=white" alt="macOS">
  <img src="https://img.shields.io/badge/dependencies-zero-2EA44F?style=for-the-badge" alt="Zero dependencies">
  <img src="https://img.shields.io/badge/runs-100%25%20local-E8B86B?style=for-the-badge" alt="100% local">
</p>

[✨ Features](#-features) ·
[🚀 Quick start](#-quick-start) ·
[🍏 Mac app](#-mac-app) ·
[⚙️ How it works](#️-how-it-works) ·
[🔧 Config](#-config) ·
[❓ FAQ](#-faq)

</div>

---

## 🤔 Why?

Terminals are built for left-to-right text. When Claude answers in Persian or Arabic, you get this:

| 😵 In the terminal | 😌 In claude-rtl |
|---|---|
| Words in reverse order | Text reads right-to-left |
| English and code mixed into the wrong place | English, paths, and code stay left-to-right |
| Long answers scroll away | Paged, searchable history for every session |
| One session at a time | All live sessions in one list |

**claude-rtl fixes this without changing how you use Claude Code.** Keep working in the terminal. Read in the browser.

---

## ✨ Features

<table>
<tr>
<td width="50%" valign="top">

### ⚡ Live
New turns show up within a second, while Claude is still working.

### ↔️ Correct bidi
RTL paragraphs, LTR code, paths, and English words — each in the right direction.

### 🗂️ Every session
All live sessions from all projects in one list. Jumps to the active one by itself.

### 🤖 Subagents too
Subagent transcripts show next to their parent session.

</td>
<td width="50%" valign="top">

### 🛠️ Readable tool calls
Edits show as diffs. Bash shows as a code block. Other tools as short summaries.

### 🧹 Clean output
Harness tags and system noise are removed. Leaked tool-call XML is cleaned up.

### 🪶 Light and fast
Reads only the new bytes of each transcript, so huge sessions stay fast.

### 📦 Zero dependencies
Python 3 standard library + one HTML file. Nothing to `pip install`.

</td>
</tr>
</table>

---

## 🚀 Quick start

Try it in 30 seconds (any OS with Python 3):

```bash
git clone https://github.com/hpakdaman/claude-rtl.git ~/Sites/claude-rtl
mkdir -p ~/.claude/claude-rtl-viewer && cd ~/.claude/claude-rtl-viewer
for f in config.json extract.py index.html watcher.py; do ln -sf ~/Sites/claude-rtl/$f .; done

python3 watcher.py &                                # 👀 follow transcripts
python3 -m http.server 8787 --bind 127.0.0.1        # 🌐 serve the viewer
```

Open the viewer, then start a Claude Code session. 🎉

```bash
open http://127.0.0.1:8787
```

## 🍏 Mac app

**Claude View** is a small native macOS app (Swift + WebKit) that opens the viewer in its own window. You don't need a browser tab.

- 🪟 Own window that remembers its size and place
- ↔️ One-click toggle between wide and narrow (500px) width
- 🔄 `⌘R` reload, `⇧⌘R` hard reload, plus copy/paste and back/forward swipe
- 🪶 About 600 KB, macOS 12+

**Download:** grab `Claude-View-macOS.zip` from [Releases](https://github.com/hpakdaman/claude-rtl/releases), unzip it, and move it to `/Applications`.

The app is ad-hoc signed, not notarized. On first launch, right-click it and choose **Open**, or run:

```bash
xattr -dr com.apple.quarantine "/Applications/Claude View.app"
```

**Or build it yourself** (needs Xcode command line tools):

```bash
cd ~/Sites/claude-rtl/macapp
./build-app.sh
cp -R "Claude View.app" /Applications/
```

> The app only shows the viewer. Keep `watcher.py` and the web server running (see below).

<details>
<summary><b>🍏 Run it forever on macOS (launchd)</b></summary>

<br>

The plists in `system/` use absolute paths. **Change them to your home folder first:**

```bash
sed -i '' "s#/Users/hamed#$HOME#g" ~/Sites/claude-rtl/system/*.plist
```

Then install and load them:

```bash
cp ~/Sites/claude-rtl/system/*.plist ~/Library/LaunchAgents/
launchctl load ~/Library/LaunchAgents/com.hamed.claude-rtl-viewer.plist
launchctl load ~/Library/LaunchAgents/com.hamed.claude-rtl-viewer-watcher.plist
```

Both services start at login and restart if they stop.

</details>

<details>
<summary><b>🪝 Optional: Claude Code hook</b></summary>

<br>

The watcher is enough. The hook is a backup trigger that updates a session right after each tool call.

Add this to `~/.claude/settings.json` (full file: [`system/claude-hooks.json`](system/claude-hooks.json)). Fix the path to `extract.py`:

```json
{
  "hooks": {
    "PostToolUse": [
      { "hooks": [{ "type": "command", "command": "python3 ~/Sites/claude-rtl/extract.py", "timeout": 10, "async": true }] }
    ],
    "Stop": [
      { "hooks": [{ "type": "command", "command": "python3 ~/Sites/claude-rtl/extract.py", "timeout": 10 }] }
    ]
  }
}
```

</details>

<details>
<summary><b>⌨️ Optional: shell aliases</b></summary>

<br>

```bash
cat ~/Sites/claude-rtl/system/zshrc-aliases.sh >> ~/.zshrc
```

| Alias | Does |
|---|---|
| `rtl` | 🌐 Opens the viewer |
| `rtl-log` | 📜 Tails `watcher.log` |
| `rtl-restart` | 🔄 Restarts the watcher service |

</details>

---

## ⚙️ How it works

```mermaid
flowchart LR
    A["🧠 Claude Code<br/>~/.claude/projects/*/*.jsonl"] --> B["👀 watcher.py<br/>daemon"]
    A -. "optional hook" .-> C["🪝 extract.py"]
    B --> D["📝 sessions/&lt;id&gt;.md<br/>clean, append-only"]
    C --> D
    D --> E["🌐 http.server :8787"]
    E --> F["🖥️ index.html<br/>RTL render"]
```

1. Claude Code writes every session to a `.jsonl` transcript.
2. **`watcher.py`** scans live transcripts, reads only new bytes, and writes clean markdown.
3. **`index.html`** polls those files and renders them right-to-left.

<details>
<summary><b>📁 Files in this repo</b></summary>

<br>

| File | Job |
|---|---|
| 🖥️ `index.html` | The viewer. Polls session files and renders them RTL. |
| 👀 `watcher.py` | Daemon. Appends new turns to each session `.md` and keeps the index. |
| 🪝 `extract.py` | Hook script. Reads hook JSON on stdin and updates that one session. |
| 🗑️ `extract.sh` | Old bash version of the hook. Not used. |
| 🔧 `config.json` | Settings. |
| 🧩 `system/` | Example launchd plists, hook config, and shell aliases. |
| 🍏 `macapp/` | Source of the **Claude View** macOS app (Swift Package + build script). |
| 🖼️ `assets/` | Banner image and the HTML it is rendered from. |

</details>

<details>
<summary><b>💾 Runtime data (not in git)</b></summary>

<br>

Stored in `~/.claude/claude-rtl-viewer/`:

| Path | What |
|---|---|
| 💬 `sessions/` | One `<session-id>.md` per session, plus `index.tsv` (list) and `active.txt` (current). |
| 🗄️ `archive/` | Lines pushed out after `max_lines`. |
| 📍 `offsets/` | How far each transcript was already read. |
| 📝 `*.log` | Service logs. |

</details>

---

## 🔧 Config

Edit `config.json`. The page and watcher pick up changes on the next poll.

```json
{
  "max_lines": 10000,
  "auto_navigate": true,
  "auto_scroll": true,
  "refresh_ms": 800,
  "collapse_code": true,
  "page_size": 10,
  "live_window_sec": 1200
}
```

| Key | Default | Meaning |
|---|---|---|
| 📏 `max_lines` | `10000` | Lines kept live per session. Older lines move to `archive/`. |
| 🧭 `auto_navigate` | `true` | Jump to the active session. |
| ⬇️ `auto_scroll` | `true` | Scroll to the newest text. |
| ⏱️ `refresh_ms` | `800` | How often the page polls, in ms. |
| 📂 `collapse_code` | `true` | Fold code blocks. |
| 📄 `page_size` | `10` | Turns per page. |
| 🟢 `live_window_sec` | `1200` | A session counts as live for 20 min after its last write. |

---

## ❓ FAQ

<details>
<summary><b>Does it send my data anywhere?</b></summary>

<br>

🏠 No. Everything stays on your machine, and the server binds to `127.0.0.1` only.
🔑 Your transcripts can hold secrets, so never expose port `8787` to a network. Check it listens on localhost only:

```bash
lsof -iTCP:8787 -sTCP:LISTEN
```

</details>

<details>
<summary><b>Does it change how Claude Code works?</b></summary>

<br>

No. It only **reads** transcripts. The optional hook runs async and never blocks Claude.

</details>

<details>
<summary><b>Does it work on Linux / Windows?</b></summary>

<br>

The watcher and viewer are plain Python + HTML, so yes. Only the `launchd` plists are macOS-only — use `systemd` or Task Scheduler instead.

</details>

---

## 🗺️ Roadmap

- [ ] 📈 Rotate `server.log` (it grows forever today)
- [ ] 🧹 Clean up old files in `sessions/` and `offsets/`
- [ ] 📌 Remove hard-coded user paths from plists and hook
- [ ] 🛠️ One-line install script

---

<div align="center">

**Made for everyone who talks to Claude in a right-to-left language. 💛**

<sub>Banner photo by <a href="https://www.pexels.com/photo/20785886/">Zeynep Sude Emek</a> on Pexels.</sub>

</div>
