from __future__ import annotations

import importlib.util
import inspect
import json
from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("booru_gallery_tag_editor", ROOT / "__init__.py")
MODULE = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(MODULE)


class BackendTests(unittest.TestCase):
    def test_payload_preserves_order_and_overrides_connected_source(self):
        payload = json.dumps({"version": 1, "tags": [{"text": "three"}, {"text": "one"}, {"text": "two"}]})
        self.assertEqual(MODULE.compose_prompt(["gallery one", "gallery two"], [payload]), "three, one, two")

    def test_empty_snapshot_is_not_missing_snapshot(self):
        self.assertEqual(MODULE.compose_prompt(["gallery prompt"], json.dumps({"version": 1, "tags": []})), "")
        self.assertEqual(MODULE.compose_prompt(["gallery prompt"], ""), "gallery prompt")

    def test_schema_consumes_gallery_list_once(self):
        schema = MODULE.BooruGalleryTagEditor.define_schema()
        self.assertTrue(schema.is_input_list)
        self.assertTrue(schema.accept_all_inputs)
        self.assertEqual(schema.outputs[0].id, "prompt")

    def test_translation_validation_and_parser(self):
        self.assertEqual(MODULE._normalize_translation_tags(["blue_hair", "blue_hair"]), ["blue_hair"])
        self.assertEqual(MODULE._translation_text([[["蓝色头发", "blue hair"]]]), "蓝色头发")
        with self.assertRaises(ValueError):
            MODULE._normalize_translation_tags([""])

    def test_embedded_danbooru_translations_are_local_and_normalized(self):
        self.assertEqual(
            MODULE.local_translate(["1girl", "long hair", r"hoshino_\(blue_archive\)", "not_a_real_tag_123456"]),
            {"1girl": "1个女孩", "long hair": "长发", r"hoshino_\(blue_archive\)": "星野 (碧蓝档案)"},
        )
        self.assertNotIn(MODULE._local_tag_key("#NAME?"), MODULE._load_local_translation_map())

    def test_chinese_search_returns_every_contains_match_in_source_order(self):
        broad = MODULE.search_local_tags("白")
        narrow = MODULE.search_local_tags("白色")
        self.assertEqual(len(broad), 2850)
        self.assertEqual(len(narrow), 253)
        self.assertEqual(broad[0]["text"], "white_background")
        self.assertEqual(narrow[0], {
            "text": "white_background",
            "translation": "白色背景",
            "category": "general",
            "post_count": 2212555,
        })
        self.assertTrue(all("白" in item["translation"] for item in broad))
        self.assertTrue(all("白色" in item["translation"] for item in narrow))

    def test_chinese_search_space_separated_terms_use_and_matching(self):
        results = MODULE.search_local_tags("白 色")
        self.assertEqual(results, MODULE.search_local_tags(" 色　白 "))
        self.assertEqual(results[0]["text"], "white_background")
        self.assertTrue(all("白" in item["translation"] and "色" in item["translation"] for item in results))
        self.assertTrue(any("白色" not in item["translation"] for item in results))

    def test_google_client_uses_environment_and_windows_proxy_settings(self):
        self.assertIn("trust_env=True", inspect.getsource(MODULE.google_translate))


if __name__ == "__main__":
    unittest.main()
