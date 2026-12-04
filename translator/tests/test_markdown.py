import unittest

from fa_translator.markdown import translate_markdown
from fa_translator.persian import normalize, ZWNJ


def fake(sentences):
    """Stand-in model: marks text, keeps placeholders (lowercased, like the real model sometimes does)."""
    return ["ت " + s.lower() for s in sentences]


class MarkdownTests(unittest.TestCase):
    def tr(self, md):
        return translate_markdown(md, fake)

    def test_code_fence_untouched(self):
        md = "Run this:\n```bash\necho Hello World\n```\nDone."
        out = self.tr(md).split("\n")
        self.assertEqual(out[1:4], ["```bash", "echo Hello World", "```"])
        self.assertTrue(out[0].startswith("ت "))

    def test_inline_code_paths_urls_kept(self):
        out = self.tr("Edit `main.go` in ~/Projects/app and see https://example.com/a?b=1 now")
        for keep in ("`main.go`", "~/Projects/app", "https://example.com/a?b=1"):
            self.assertIn(keep, out)

    def test_structure_kept(self):
        out = self.tr("## Setup steps\n- First item here\n1. Numbered item\n> Quoted text")
        lines = out.split("\n")
        self.assertTrue(lines[0].startswith("## ت"))
        self.assertTrue(lines[1].startswith("- ت"))
        self.assertTrue(lines[2].startswith("1. ت"))
        self.assertTrue(lines[3].startswith("> ت"))

    def test_lead_bold(self):
        self.assertTrue(self.tr("**Note:** this is important").startswith("**ت note:** ت"))

    def test_table(self):
        out = self.tr("| Name | Does |\n|---|---|\n| `--yes` | Skip the questions |").split("\n")
        self.assertEqual(out[1], "|---|---|")
        self.assertIn("`--yes`", out[2])
        self.assertIn("ت skip", out[2])

    def test_persian_and_code_only_lines_skipped(self):
        self.assertEqual(self.tr("این متن فارسی است"), "این متن فارسی است")
        self.assertEqual(self.tr("`npm install`"), "`npm install`")

    def test_lost_placeholder_is_appended(self):
        out = translate_markdown("Open `a.txt` now", lambda s: ["باز کن" for _ in s])
        self.assertIn("`a.txt`", out)


class PlaceholderTests(unittest.TestCase):
    def test_no_duplicate_when_restored(self):
        out = translate_markdown("Open `a.txt` now", fake)
        self.assertEqual(out.count("`a.txt`"), 1)

    def test_fallback_style_when_text_has_x1(self):
        out = translate_markdown("Model X1 uses `cfg.yml` today", fake)
        self.assertIn("x1", out)
        self.assertEqual(out.count("`cfg.yml`"), 1)

    def test_url_keeps_bold(self):
        out = translate_markdown("Running at **http://127.0.0.1:8787**. Done here.", fake)
        self.assertIn("**http://127.0.0.1:8787**", out)


class PersianTests(unittest.TestCase):
    def test_zwnj(self):
        self.assertEqual(normalize("من می روم"), f"من می{ZWNJ}روم")
        self.assertEqual(normalize("تست ها را"), f"تست{ZWNJ}ها را")
        self.assertEqual(normalize("چرا?"), "چرا؟")


if __name__ == "__main__":
    unittest.main()
