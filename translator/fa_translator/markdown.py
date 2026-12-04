"""Markdown-aware translation: only prose is sent to the model.

Kept as-is: fenced and indented code, inline code, URLs, file paths, flags,
identifiers, HTML, images and links' targets. Line structure (headings, lists,
quotes, tables) is preserved, so the translated text renders the same way.
"""
from __future__ import annotations

import re
from typing import Callable, Sequence

from .persian import normalize, persian_ratio

TranslateFn = Callable[[Sequence[str]], list[str]]

_FENCE = re.compile(r"^\s*(```|~~~)")
_PREFIX = re.compile(r"^(\s*(?:>\s*)*(?:#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|\d{1,3}[.)]\s+)?)")
_TABLE_SEP = re.compile(r"^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$")
_LEAD_BOLD = re.compile(r"^\*\*(.+?)\*\*(\s*)(.*)$")

# spans the model must never see (order matters: first match wins)
_PROTECT = re.compile(
    r"\*\*(?:`[^`]+`|https?://[^\s*]+|[~./][^\s*]*)\*\*"   # bold code / url / path (keeps the bold)
    r"|`[^`]+`"                                 # inline code
    r"|!?\[[^\]]*\]\([^)]+\)"                   # links / images (kept whole)
    r"|<[^>\s][^>]*>"                           # html tags, autolinks
    r"|\bhttps?://[^\s*<>`]*[^\s*<>`.,;:!?)\]]"  # bare urls (stop before ** and punctuation)
    r"|(?:~|\.{1,2})?/[\w.@%+~-]+(?:/[\w.@%+~-]*)*"     # paths
    r"|\b[\w-]+(?:/[\w.-]+)+"                  # a/b/c
    r"|\b[\w-]+\.(?:[a-z]{1,5}\d?)\b(?!\.\w)"  # file.ext
    r"|(?<![\w-])--?[a-zA-Z][\w-]*"             # --flags
    r"|\b\w+_\w+\b"                             # snake_case
    r"|\b[a-z]+[A-Z]\w*\b"                      # camelCase
    r"|\b[A-Z0-9]{2,}[_-][A-Z0-9_-]+\b"         # CONST-NAMES
    r"|@[\w-]+"                                 # @mentions
)
# placeholder styles the model copies verbatim (measured: X0 and L0N survive 8/8); the second
# is used when the text itself already contains something that looks like the first
_PH_STYLES = (("X{}", re.compile(r"(?<![A-Za-z])X\s?(\d{1,3})(?!\d)", re.I)),
              ("L{}N", re.compile(r"(?<![A-Za-z])L(\d{1,3})N(?![A-Za-z])", re.I)))
_SENT_SPLIT = re.compile(r"(?<=[.!?])\s+(?=[A-Z\"'(\[])")
_HAS_WORD = re.compile(r"[A-Za-z]{2,}")


class _Job:
    """One translatable line: prefix + protected text, plus where its result goes."""

    __slots__ = ("prefix", "bold", "spans", "sentences", "suffix", "_ph", "_back", "_used")

    def __init__(self, prefix: str, bold: str | None, text: str, suffix: str = "") -> None:
        self.prefix, self.suffix = prefix, suffix
        self._ph, self._back = next(((f, r) for f, r in _PH_STYLES if not r.search((bold or "") + text)), _PH_STYLES[-1])
        self._used: set[int] = set()
        self.bold = None
        self.spans: list[str] = []
        if bold is not None:
            self.bold = self._protect(bold)
        self.sentences = [s for s in _SENT_SPLIT.split(self._protect(text)) if s.strip()] if text.strip() else []

    def _protect(self, text: str) -> str:
        def sub(m: re.Match[str]) -> str:
            self.spans.append(m.group(0))
            return self._ph.format(len(self.spans) - 1)
        text = _PROTECT.sub(sub, text)
        return text.replace("**", "").replace("__", "")      # inner emphasis can't survive word reordering

    def pieces(self) -> list[str]:
        return ([self.bold] if self.bold is not None else []) + self.sentences

    def build(self, out: list[str]) -> str:
        it = iter(out)
        bold = self._restore(next(it)) if self.bold is not None else None
        body = " ".join(self._restore(s) for s in it)
        lost = [s for i, s in enumerate(self.spans) if i not in self._used]
        if lost:                                             # never drop code the model skipped
            body = (body + " " + " ".join(lost)).strip()
        line = f"**{bold}** {body}".rstrip() if bold is not None else body
        return self.prefix + line + self.suffix

    def _restore(self, text: str) -> str:
        text = normalize(text)
        def back(m: re.Match[str]) -> str:
            i = int(m.group(1))
            if i >= len(self.spans):
                return m.group(0)
            self._used.add(i)
            return self.spans[i]
        return self._back.sub(back, text)


def _worth_translating(text: str) -> bool:
    plain = _PROTECT.sub(" ", text)
    return bool(_HAS_WORD.search(plain)) and persian_ratio(plain) < 0.3


def _make_job(line: str) -> _Job | None:
    prefix = _PREFIX.match(line).group(1)  # type: ignore[union-attr]
    rest = line[len(prefix):]
    if not _worth_translating(rest):
        return None
    m = _LEAD_BOLD.match(rest)
    if m and _worth_translating(m.group(1)):
        return _Job(prefix, m.group(1), m.group(3))
    return _Job(prefix, None, rest)


def translate_markdown(md: str, translate: TranslateFn) -> str:
    """Translate one markdown document. `translate` gets a batch of sentences."""
    return translate_many([md], translate)[0]


def translate_many(docs: Sequence[str], translate: TranslateFn) -> list[str]:
    """Translate several documents with a single batched model call."""
    plans: list[list[str | _Job | list]] = []
    for md in docs:
        plan: list = []
        fence: str | None = None
        prev_blank = True
        for line in md.split("\n"):
            m = _FENCE.match(line)
            if fence:
                plan.append(line)
                if m and m.group(1) == fence:
                    fence = None
            elif m:
                fence = m.group(1)
                plan.append(line)
            elif not line.strip() or (prev_blank and line.startswith(("    ", "\t"))) or line.lstrip().startswith("<"):
                plan.append(line)
            elif "|" in line and line.strip().startswith("|"):
                plan.append(line if _TABLE_SEP.match(line) else _table_row(line))
            else:
                plan.append(_make_job(line) or line)
            prev_blank = not line.strip()
        plans.append(plan)

    jobs = [j for plan in plans for item in plan for j in (item if isinstance(item, list) else [item]) if isinstance(j, _Job)]
    flat = [p for j in jobs for p in j.pieces()]
    unique = list(dict.fromkeys(flat))
    done = dict(zip(unique, translate(unique))) if unique else {}

    out: list[str] = []
    for plan in plans:
        lines = []
        for item in plan:
            if isinstance(item, _Job):
                lines.append(item.build([done[p] for p in item.pieces()]))
            elif isinstance(item, list):
                lines.append("|" + "|".join(c.build([done[p] for p in c.pieces()]) if isinstance(c, _Job) else c for c in item) + "|")
            else:
                lines.append(item)
        out.append("\n".join(lines))
    return out


def _table_row(line: str) -> list:
    cells = line.strip().strip("|").split("|")
    row: list = []
    for c in cells:
        lead = c[: len(c) - len(c.lstrip())]
        trail = c[len(c.rstrip()):]
        job = _make_job(c.strip()) if c.strip() else None
        if job:
            job.prefix, job.suffix = lead + job.prefix, trail
        row.append(job or c)
    return row
