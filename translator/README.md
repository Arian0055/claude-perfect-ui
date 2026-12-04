# Offline Farsi translator (optional)

Shows Claude's English replies in Farsi, inside the viewer. Translation runs on your own machine
with an open-source model ([Argos Translate](https://github.com/argosopentech/argos-translate) en→fa,
on [CTranslate2](https://github.com/OpenNMT/CTranslate2)). The model is downloaded once (~130 MB);
after that nothing leaves your machine — no API, no account.

## Install

```bash
translator/install.sh              # install or update (re-run after editing the code)
translator/install.sh --uninstall  # stop and remove the service, keep the model
translator/install.sh --purge      # also delete the model, venv and cache
```

It needs Python 3.9+. It creates a venv and downloads the model into `~/.claude/claude-perfect-ui/translator/`,
then runs the service on `127.0.0.1:8789` (launchd on macOS, `systemd --user` on Linux).

## Use

- **فا** button on each English reply: show / hide its Farsi translation.
- **Settings → Translate replies to Farsi**, or key **F**: translate every reply automatically.
  Only replies near the screen are translated; results are cached in memory and on disk.

Without the service running, the viewer works as before; the button just says the translator is not running.

## What is translated

Only prose. Code blocks, inline code, paths, URLs, flags and identifiers are kept as they are, and the
markdown structure (headings, lists, quotes, tables, bold lead-ins) is preserved. Output gets Persian
half-spaces (می‌شود، تست‌ها) and punctuation (؟ ، ؛).

## API

```
GET  /health                       -> {"ok": true, "model": "en-fa-1.5", "version": "1.0.0"}
POST /translate {"texts": [md, …]} -> {"texts": [md, …], "ms": 12}
```

Bound to 127.0.0.1 only; requests from origins other than the viewer (`RTL_VIEWER_PORT`, default 8787) are refused.
Settings by environment: `FA_TRANSLATOR_PORT`, `FA_TRANSLATOR_HOME`, `FA_TRANSLATOR_MODEL`,
`FA_TRANSLATOR_THREADS`, `FA_TRANSLATOR_BEAM`, `FA_TRANSLATOR_ORIGINS`. The page reads another
service URL from `localStorage['faview-tr-url']`.

## Layout

```
translator/
  install.sh          service install / update / uninstall
  requirements.txt    pinned ctranslate2 + sentencepiece
  fa_translator/
    config.py         settings from the environment
    engine.py         model wrapper (batched, sentence LRU)
    markdown.py       markdown-aware segmentation, protected spans, restore
    persian.py        half-spaces, letters, punctuation
    cache.py          SQLite cache of finished translations
    server.py         HTTP API + CORS
  tests/              python -m unittest discover -s tests -t .
```
