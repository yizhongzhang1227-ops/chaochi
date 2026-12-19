"""Keep the model index auditable without downloading a model or contacting a service."""
import json
import re
import unittest
from pathlib import Path

from watch_assistant import MODEL


ROOT = Path(__file__).resolve().parents[1]
INDEX = (ROOT / "CITATIONS.md").read_text(encoding="utf-8")
BIB = (ROOT / "references.bib").read_text(encoding="utf-8")
FILES = json.loads((ROOT / "models.json").read_text(encoding="utf-8"))


class ModelCitations(unittest.TestCase):
    def test_inventory(self):
        inventory = INDEX.split("## 文件与用途")[1].split("## 权重出处与许可")[0]
        names = re.findall(r"`([\w.-]+\.(?:onnx|safetensors|npy|npz))`", inventory)
        self.assertCountEqual(names, list(FILES))
        basic = inventory.split("### 增强")[0]
        for name, spec in FILES.items():
            self.assertEqual(f"`{name}`" in basic, bool(spec["urls"]), name)
        self.assertIn(MODEL, INDEX)

    def test_weight_revisions(self):
        for name, spec in FILES.items():
            if not spec["urls"] and not spec.get("converted"):
                continue
            upstream = spec["urls"][0] if spec["urls"] else spec["source"]
            revision = re.search(r"/([0-9a-f]{40})/", upstream).group(1)
            row = next(s for s in INDEX.splitlines() if f"`{name}`" in s)
            weight = re.search(r"\[W(\d+)\]", row).group(1)
            entry = INDEX.split(f'**[W{weight}]**')[1].split("\n\n")[0]
            self.assertIn(revision, entry)
            self.assertIn(revision, BIB.split("chaochiW" + weight + ",")[1].split("\n}")[0])
            if "license" in spec:
                self.assertIn(spec["license"], entry)

    def test_reference_targets(self):
        urls = re.findall(r"^  url = \{([^}]+)\}", BIB, flags=re.MULTILINE)
        self.assertEqual(len(set(urls)), len(urls))
        self.assertEqual(len(urls), len(re.findall(r'^<a id="', INDEX, flags=re.MULTILINE)))
        for url in urls:
            self.assertIn(url, INDEX)
        for link in re.findall(r"\]\(([^)]+)\)", INDEX):
            if link.startswith("#"):
                self.assertIn(f'id="{link[1:]}"', INDEX)
            elif not link.startswith("https://"):
                self.assertTrue((ROOT / link).is_file(), link)

    def test_guide(self):
        guide = (ROOT / "web/guide.html").read_text(encoding="utf-8")
        targets = re.findall(r'id="paper-(W?\d+)"', guide)
        citations = re.findall(r'href="#paper-(W?\d+)"', guide)
        self.assertEqual(len(targets), len(set(targets)))
        self.assertEqual(set(citations), set(targets))
        for url in re.findall(r"^  url = \{([^}]+)\}", BIB, flags=re.MULTILINE):
            self.assertIn(f'href="{url}"', guide)
        self.assertIn(MODEL, guide)
