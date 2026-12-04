<div align="center">

<img src="https://trapay.net/images/oss/claude-rtl-banner.png" alt="claude-rtl — broken Persian in the terminal vs clean RTL Persian in the viewer" title="claude-rtl" width="100%">

# 🌙 claude-rtl

### Read your Claude Code sessions in Persian, Arabic, or Hebrew — the right way.

A tiny local web viewer that follows your Claude Code transcripts **live**
and shows them **right-to-left**, with code and English kept left-to-right.

<p>
  <img src="https://img.shields.io/badge/Python-3.8%2B-3776AB?style=for-the-badge&logo=python&logoColor=white" alt="Python 3.8+">
  <img src="https://img.shields.io/badge/macOS-ready-000000?style=for-the-badge&logo=apple&logoColor=white" alt="macOS">
  <img src="https://img.shields.io/badge/Linux-ready-FCC624?style=for-the-badge&logo=linux&logoColor=black" alt="Linux">
  <img src="https://img.shields.io/badge/Windows-ready-0078D6?style=for-the-badge&logo=windows&logoColor=white" alt="Windows">
  <img src="https://img.shields.io/badge/dependencies-zero-2EA44F?style=for-the-badge" alt="Zero dependencies">
  <img src="https://img.shields.io/badge/runs-100%25%20local-E8B86B?style=for-the-badge" alt="100% local">
  <img src="https://img.shields.io/badge/license-MIT-blue?style=for-the-badge" alt="MIT license">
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

<p align="center">
  <img src="assets/screenshot.png" alt="claude-rtl viewer showing a Persian Claude Code session: right-to-left text, left-to-right code, tool calls as diffs and commands" title="claude-rtl viewer" width="90%">
  <br><sub>📸 A demo session in the viewer: Persian reads right-to-left, code stays left-to-right.</sub>
</p>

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

One command. It needs Python 3.8+ and Claude Code.

**🍏 macOS / 🐧 Linux**

```bash
curl -fsSL https://raw.githubusercontent.com/hpakdaman/claude-rtl/main/install.sh | bash
```

**🪟 Windows (PowerShell)**

```powershell
irm https://raw.githubusercontent.com/hpakdaman/claude-rtl/main/install.ps1 | iex
```

Then start a Claude Code session and open **http://127.0.0.1:8787**. 🎉

What the installer does:

- 📥 Gets the code from GitHub into `~/.claude-rtl` (`git clone`, or a zip if git is missing)
- 🔗 Links the viewer files into `~/.claude/claude-rtl-viewer/` (your `config.json` is kept)
- ⚙️ Starts the watcher and the web server, and makes them start at login
- 🪝 Adds the Claude Code hook to `~/.claude/settings.json` (backup first, other settings untouched)
- ⌨️ Adds `rtl`, `rtl-log`, `rtl-restart` to your shell
- 🍏 macOS: asks to install the **Claude View** app
- ✅ Checks the viewer answers, then opens it

🔄 **Update:** run the same command again.

<details>
<summary><b>🧰 Options, local install, uninstall</b></summary>

<br>

Run from a clone (uses that folder, no download):

```bash
git clone https://github.com/hpakdaman/claude-rtl.git && cd claude-rtl
./install.sh            # Windows: .\install.ps1
```

Pass options after `bash -s --`:

```bash
curl -fsSL https://raw.githubusercontent.com/hpakdaman/claude-rtl/main/install.sh | bash -s -- --no-app --no-hook
```

| Option (sh) | Option (PowerShell) | Does |
|---|---|---|
| `--yes` | `-Yes` | 🤐 No questions (default when piped) |
| `--no-app` | — | 🍏 Skip the Claude View app |
| `--no-hook` | `-NoHook` | 🪝 Don't touch `settings.json` |
| `--no-aliases` | `-NoAliases` | ⌨️ Don't touch your shell profile |
| `--uninstall` | `-Uninstall` | 🧹 Remove services, hook, aliases, links |
| `--purge` | `-Purge` | 🗑️ With uninstall: also delete sessions and `~/.claude-rtl` |
| `--dry-run` | `-DryRun` | 🧪 Write files only, don't start anything |

Uninstall:

```bash
curl -fsSL https://raw.githubusercontent.com/hpakdaman/claude-rtl/main/install.sh | bash -s -- --uninstall
```

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/hpakdaman/claude-rtl/main/install.ps1))) -Uninstall
```

Session data stays in `~/.claude/claude-rtl-viewer/` unless you add `--purge`.

</details>

<details>
<summary><b>🍏 macOS details</b></summary>

<br>

- Services: `launchd` agents `com.claude-rtl.server` and `com.claude-rtl.watcher` in `~/Library/LaunchAgents/`. They start at login and restart if they stop.
- Made from the template [`system/launchd.plist.in`](system/launchd.plist.in) with your real home folder and Python path.
- Old `com.hamed.claude-rtl-viewer*` agents are unloaded and removed.
- Aliases go into `~/.zshrc` (or `~/.bashrc`) between `# >>> claude-rtl >>>` markers.

</details>

<details>
<summary><b>🐧 Linux details</b></summary>

<br>

- Services: `systemd --user` units `claude-rtl-server` and `claude-rtl-watcher` in `~/.config/systemd/user/` (template: [`system/systemd.service.in`](system/systemd.service.in)).
- No systemd user session (WSL, some containers)? The installer starts both in the background and adds `rtl-start` to your shell. Run it after login.
- `rtl` uses `xdg-open`.

```bash
systemctl --user status claude-rtl-server claude-rtl-watcher
```

</details>

<details>
<summary><b>🪟 Windows details</b></summary>

<br>

- Services: Task Scheduler tasks `\claude-rtl\server` and `\claude-rtl\watcher`. They run hidden (`pythonw`) at logon. If Task Scheduler is not allowed, a `claude-rtl.cmd` goes into your Startup folder instead.
- Files are linked when Windows allows it, else copied. Copies are refreshed each time you run the installer.
- `rtl`, `rtl-log`, `rtl-restart` are added to your PowerShell `$PROFILE`. If PowerShell blocks profiles, run:

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

</details>

<details>
<summary><b>🛠️ Manual setup (no installer)</b></summary>

<br>

```bash
git clone https://github.com/hpakdaman/claude-rtl.git ~/.claude-rtl
mkdir -p ~/.claude/claude-rtl-viewer && cd ~/.claude/claude-rtl-viewer
for f in extract.py index.html server.py watcher.py css js; do ln -sfn ~/.claude-rtl/$f .; done
cp ~/.claude-rtl/config.json .

python3 watcher.py &                                # 👀 follow transcripts
python3 server.py                                   # 🌐 serve the viewer on 127.0.0.1:8787
```

The hook is optional (the watcher is enough). Example: [`system/claude-hooks.json`](system/claude-hooks.json).

</details>

## 🍏 Mac app

**Claude View** is a small native macOS app (Swift + WebKit) that opens the viewer in its own window. You don't need a browser tab.

- 🪟 Own window that remembers its size and place
- ↔️ One-click toggle between wide and narrow (500px) width
- 🔄 `⌘R` reload, `⇧⌘R` hard reload, plus copy/paste and back/forward swipe
- 🪶 About 600 KB, macOS 12+

**Install:** the macOS installer asks for it. Or grab `Claude-View-macOS.zip` from [Releases](https://github.com/hpakdaman/claude-rtl/releases), unzip it, and move it to `/Applications`.

The app is ad-hoc signed, not notarized. The installer clears the quarantine flag for you. If you downloaded it by hand, right-click it and choose **Open** on first launch, or run:

```bash
xattr -dr com.apple.quarantine "/Applications/Claude View.app"
```

**Or build it yourself** (needs Xcode command line tools):

```bash
cd ~/.claude-rtl/macapp
./build-app.sh
cp -R "Claude View.app" /Applications/
```

> The app only shows the viewer. The installer keeps `watcher.py` and the web server running.

---

## ⚙️ How it works

```mermaid
flowchart LR
    A["🧠 Claude Code<br/>~/.claude/projects/*/*.jsonl"] --> B["👀 watcher.py<br/>daemon"]
    A -. "optional hook" .-> C["🪝 extract.py"]
    B --> D["📝 sessions/&lt;id&gt;.md<br/>clean, append-only"]
    C --> D
    D --> E["🌐 server.py :8787"]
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
| 🖥️ `index.html` | The viewer page (markup only). Loads `css/` and `js/`. |
| 🎨 `css/viewer.css` | All viewer styles. |
| 🧩 `js/` | Viewer code, plain scripts, no build: `store` (shared state + settings), `core` (parsing, text direction), `render` (messages, tools), `data` (polling), `modal` (links and files), `controls`, `i18n` (Persian / Arabic / English UI), `settings`, `main` (start). |
| ⚛️ `js/ui/` | Interactive parts in [Preact](https://preactjs.com) + htm, loaded as ES modules from a CDN (no build): top bar, settings panel, scroll dock, "Claude is working" row, prompt box. |
| 👀 `watcher.py` | Daemon. Writes typed events (prompts, replies, tools, agent reports) per session and per subagent, saves images to `media/`, keeps the index with token stats. |
| 🌐 `server.py` | Local web server. Serves the viewer and `/file?path=` so clicked files open in the page (home folder only, secret files blocked). |
| 🪝 `extract.py` | Hook script. Reads hook JSON on stdin and updates that one session. |
| 🔧 `config.json` | Settings. |
| 📥 `install.sh` / `install.ps1` | One-command installers (macOS + Linux / Windows). Re-run to update. |
| 🧩 `system/` | Service templates (launchd, systemd), the hook helper `settings_hook.py`, and an example hook config. |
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
  "live_window_sec": 1200,
  "keep_days": 30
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
| 🗓️ `keep_days` | `30` | Delete saved sessions not touched for this many days (checked once an hour; live sessions are never deleted). `0` = keep forever. |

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

Yes. The installer sets up `systemd --user` on Linux and Task Scheduler on Windows. See [Quick start](#-quick-start).

</details>

---

## 🗺️ Roadmap

- [x] 📈 Stop `server.log` growing forever (`server.py` keeps no access log)
- [ ] 🧹 Clean up old files in `sessions/` and `offsets/`
- [x] 📌 Remove hard-coded user paths from plists and hook
- [x] 🛠️ One-line install script

---

<div align="center">

**Made for everyone who talks to Claude in a right-to-left language. 💛**

<sub>Banner photo by <a href="https://www.pexels.com/photo/20785886/">Zeynep Sude Emek</a> on Pexels.</sub>

</div>

## 📄 License

[MIT](LICENSE) — free to use, change, and share.
