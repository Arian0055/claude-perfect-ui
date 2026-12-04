# claude-rtl-viewer — RTL Persian viewer for Claude sessions (http://127.0.0.1:8787)
alias rtl='open http://127.0.0.1:8787'
alias rtl-log='tail -f ~/.claude/claude-rtl-viewer/watcher.log'
alias rtl-restart='launchctl unload ~/Library/LaunchAgents/com.hamed.claude-rtl-viewer-watcher.plist 2>/dev/null; launchctl load ~/Library/LaunchAgents/com.hamed.claude-rtl-viewer-watcher.plist; echo "watcher restarted"'
