"""Clean up model output into properly written Persian."""
from __future__ import annotations

import re

ZWNJ = "‌"
_FA = "؀-ۿ"

_PREFIX_MI = re.compile(rf"(^|[\s(«])(ن?می)\s+(?=[{_FA}])")
_SUFFIX_HA = re.compile(rf"(?<=[{_FA}])\s+(ها|های|هایی|هایم|هایت|هایش|هایمان|هایتان|هایشان)(?=$|[\s.,،؛:!؟)»])")
_PUNCT = str.maketrans({"?": "؟", ";": "؛", ",": "،"})
_ARABIC = str.maketrans({"ي": "ی", "ك": "ک", "ى": "ی"})


def is_persian_char(ch: str) -> bool:
    return "؀" <= ch <= "ۿ"


def normalize(text: str) -> str:
    """Half-spaces (می‌رود, کتاب‌ها), Persian letters and punctuation."""
    text = text.translate(_ARABIC)
    text = _PREFIX_MI.sub(lambda m: m.group(1) + m.group(2) + ZWNJ, text)
    text = _SUFFIX_HA.sub(lambda m: ZWNJ + m.group(1), text)
    return text.translate(_PUNCT)


def persian_ratio(text: str) -> float:
    fa = sum(1 for c in text if is_persian_char(c))
    latin = sum(1 for c in text if c.isascii() and c.isalpha())
    return fa / (fa + latin) if fa + latin else 0.0
