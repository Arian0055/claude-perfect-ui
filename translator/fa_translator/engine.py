"""The translation model: CTranslate2 + SentencePiece, loaded once, batched calls."""
from __future__ import annotations

import json
import threading
from collections import OrderedDict
from pathlib import Path
from typing import Sequence


class Engine:
    """Sentence-level translator with an in-memory LRU of recent sentences."""

    def __init__(self, model_dir: Path, threads: int = 4, beam_size: int = 2, lru_size: int = 20_000) -> None:
        import ctranslate2            # imported here so tests can run without the model
        import sentencepiece

        if not (model_dir / "model" / "model.bin").is_file():
            raise FileNotFoundError(f"model not found in {model_dir} (run translator/install.sh)")
        self.model_dir = model_dir
        self.info = json.loads((model_dir / "metadata.json").read_text()) if (model_dir / "metadata.json").is_file() else {}
        self._tr = ctranslate2.Translator(str(model_dir / "model"), device="cpu", compute_type="int8",
                                          inter_threads=1, intra_threads=threads)
        self._sp = sentencepiece.SentencePieceProcessor(model_file=str(model_dir / "sentencepiece.model"))
        self._beam = beam_size
        self._lock = threading.Lock()   # one batch at a time; each batch already uses all threads
        self._lru: OrderedDict[str, str] = OrderedDict()
        self._lru_size = lru_size

    @property
    def model_id(self) -> str:
        return f"{self.info.get('from_code', 'en')}-{self.info.get('to_code', 'fa')}-{self.info.get('package_version', '?')}"

    def translate(self, sentences: Sequence[str]) -> list[str]:
        todo = [s for s in dict.fromkeys(sentences) if s not in self._lru]
        if todo:
            with self._lock:
                tokens = [self._sp.encode(s, out_type=str) for s in todo]
                results = self._tr.translate_batch(tokens, beam_size=self._beam, max_decoding_length=512,
                                                   max_batch_size=32, repetition_penalty=1.1)
            for src, res in zip(todo, results):
                self._remember(src, self._sp.decode(res.hypotheses[0]).strip())
        out = []
        for s in sentences:
            self._lru.move_to_end(s)
            out.append(self._lru[s])
        return out

    def _remember(self, src: str, dst: str) -> None:
        self._lru[src] = dst
        while len(self._lru) > self._lru_size:
            self._lru.popitem(last=False)
