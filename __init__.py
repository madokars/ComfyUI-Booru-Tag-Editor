"""Standalone Booru Gallery tag editor for ComfyUI."""

from __future__ import annotations

import asyncio
import csv
import json
from collections import OrderedDict
from pathlib import Path
from typing import Any

import aiohttp
from aiohttp import web
from comfy_api.latest import ComfyExtension, io
from typing_extensions import override

WEB_DIRECTORY = "./js"

PAYLOAD_VERSION = 1
MAX_TAGS = 500
MAX_TAG_LENGTH = 512
MAX_PROMPT_LENGTH = 100_000
TRANSLATE_API = "/booru-gallery-tag-editor/translate"
LOCAL_TRANSLATE_API = "/booru-gallery-tag-editor/local-translations"
TAG_SEARCH_API = "/booru-gallery-tag-editor/tag-search"
GOOGLE_TRANSLATE_URL = "https://translate.googleapis.com/translate_a/single"
LOCAL_TRANSLATION_PATH = Path(__file__).resolve().parent / "data" / "danbooru-tags.zh.csv"
MAX_TRANSLATION_TAGS = 100
_CACHE_LIMIT = 4096
_translation_cache: OrderedDict[str, str] = OrderedDict()
_local_translation_map: dict[str, str] | None = None
_local_tag_rows: list[tuple[str, str, str, int]] | None = None
_routes_registered = False


def _first_text(value: Any) -> str:
    if isinstance(value, list):
        return next((str(item).strip() for item in value if str(item or "").strip()), "")
    return str(value or "").strip()


def parse_editor_payload(value: Any) -> list[str] | None:
    """Return the ordered English tag snapshot, or None when no UI payload exists."""
    text = _first_text(value)
    if not text:
        return None
    try:
        payload = json.loads(text)
    except json.JSONDecodeError as exc:
        raise ValueError("editor_payload_json must be valid JSON") from exc
    if not isinstance(payload, dict) or payload.get("version") != PAYLOAD_VERSION:
        raise ValueError("editor_payload_json has an unsupported version")
    raw_tags = payload.get("tags")
    if not isinstance(raw_tags, list) or len(raw_tags) > MAX_TAGS:
        raise ValueError(f"editor_payload_json must contain at most {MAX_TAGS} tags")
    tags: list[str] = []
    total = 0
    for index, item in enumerate(raw_tags):
        value = item.get("text") if isinstance(item, dict) else item
        if not isinstance(value, str) or not value.strip():
            raise ValueError(f"editor_payload_json tag {index} must contain text")
        tag = value.strip()
        if len(tag) > MAX_TAG_LENGTH:
            raise ValueError(f"editor_payload_json tag {index} is too long")
        total += len(tag)
        if total > MAX_PROMPT_LENGTH:
            raise ValueError("editor_payload_json prompt is too long")
        tags.append(tag)
    return tags


def compose_prompt(source_tags: Any, editor_payload_json: Any = "") -> str:
    edited = parse_editor_payload(editor_payload_json)
    if edited is not None:
        return ", ".join(edited)
    values = source_tags if isinstance(source_tags, list) else [source_tags]
    return ", ".join(str(value).strip() for value in values if str(value or "").strip())


class BooruGalleryTagEditor(io.ComfyNode):
    """Edit an immutable frontend snapshot and emit one CLIP-ready string."""

    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="BooruGalleryTagEditor",
            display_name="🏷️ Booru Gallery Tag Editor",
            category="prompt",
            description="Live-edit tags from a connected Aaalice Booru Gallery.",
            inputs=[io.String.Input(
                "source_tags",
                optional=True,
                force_input=True,
                tooltip="Connect the Booru Gallery prompts output.",
            )],
            outputs=[io.String.Output(
                "prompt",
                display_name="Prompt",
                tooltip="Ordered English tags for CLIP Text Encode.",
            )],
            is_input_list=True,
            accept_all_inputs=True,
        )

    @classmethod
    def validate_inputs(cls, editor_payload_json: Any = ""):
        try:
            parse_editor_payload(editor_payload_json)
        except ValueError as exc:
            return str(exc)
        return True

    @classmethod
    def execute(
        cls,
        source_tags: list[str] | str | None = None,
        editor_payload_json: Any = "",
        **_kwargs,
    ) -> io.NodeOutput:
        return io.NodeOutput(compose_prompt(source_tags, editor_payload_json))


def _normalize_translation_tags(value: Any) -> list[str]:
    if not isinstance(value, list) or len(value) > MAX_TRANSLATION_TAGS:
        raise ValueError(f"tags must be a list with at most {MAX_TRANSLATION_TAGS} entries")
    result: list[str] = []
    seen: set[str] = set()
    for item in value:
        if not isinstance(item, str) or not item.strip() or len(item.strip()) > 256:
            raise ValueError("every tag must be a non-empty string of at most 256 characters")
        tag = item.strip()
        if tag not in seen:
            seen.add(tag)
            result.append(tag)
    return result


def _local_tag_key(value: Any) -> str:
    return str(value or "").strip().replace("\\(", "(").replace("\\)", ")").replace(" ", "_").casefold()


def _load_local_translation_map() -> dict[str, str]:
    global _local_translation_map, _local_tag_rows
    if _local_translation_map is not None and _local_tag_rows is not None:
        return _local_translation_map
    records: dict[str, tuple[str, str, str, int]] = {}
    order: list[str] = []
    conflicts: set[str] = set()
    with LOCAL_TRANSLATION_PATH.open("r", encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        if not reader.fieldnames or not {"tag_en", "tag_zh"}.issubset(reader.fieldnames):
            raise RuntimeError("local Danbooru translation CSV has an unsupported header")
        for row in reader:
            key = _local_tag_key(row.get("tag_en"))
            translation = str(row.get("tag_zh") or "").strip()
            if not key or not translation or key in conflicts:
                continue
            previous = records.get(key)
            if previous is None:
                category = str(row.get("category") or "general").strip().casefold()
                if category not in {"artist", "copyright", "character", "general", "meta"}:
                    category = "general"
                try:
                    post_count = max(0, int(row.get("post_count") or 0))
                except (TypeError, ValueError):
                    post_count = 0
                records[key] = (str(row.get("tag_en") or "").strip(), translation, category, post_count)
                order.append(key)
            elif previous[1] == translation:
                continue
            else:
                conflicts.add(key)
                records.pop(key, None)
    _local_tag_rows = [records[key] for key in order if key in records]
    _local_translation_map = {_local_tag_key(tag_en): tag_zh for tag_en, tag_zh, _category, _count in _local_tag_rows}
    return _local_translation_map


def local_translate(tags: list[str]) -> dict[str, str]:
    translations = _load_local_translation_map()
    return {tag: translations[key] for tag in tags if (key := _local_tag_key(tag)) in translations}


def search_local_tags(query: str) -> list[dict[str, Any]]:
    terms = tuple(dict.fromkeys(part.casefold() for part in str(query or "").split() if part))
    if not terms:
        return []
    _load_local_translation_map()
    assert _local_tag_rows is not None
    return [
        {"text": tag_en, "translation": tag_zh, "category": category, "post_count": post_count}
        for tag_en, tag_zh, category, post_count in _local_tag_rows
        if all(term in tag_zh.casefold() for term in terms)
    ]


def _translation_text(payload: Any) -> str:
    if not isinstance(payload, list) or not payload or not isinstance(payload[0], list):
        raise RuntimeError("Google Translate returned an unexpected response")
    text = "".join(str(part[0]) for part in payload[0] if isinstance(part, list) and part and part[0])
    if not text.strip():
        raise RuntimeError("Google Translate returned an empty translation")
    return text.strip()


def _cache_translation(tag: str, translation: str) -> None:
    _translation_cache[tag] = translation
    _translation_cache.move_to_end(tag)
    while len(_translation_cache) > _CACHE_LIMIT:
        _translation_cache.popitem(last=False)


async def google_translate(tags: list[str]) -> dict[str, str]:
    result = {tag: _translation_cache[tag] for tag in tags if tag in _translation_cache}
    pending = [tag for tag in tags if tag not in result]
    if not pending:
        return result
    timeout = aiohttp.ClientTimeout(total=10, connect=3)
    semaphore = asyncio.Semaphore(6)
    # ComfyUI is commonly used behind a Windows system proxy. aiohttp ignores
    # environment/OS proxy settings by default, so Google would otherwise time out
    # even when the user's browser can reach it.
    try:
        async with aiohttp.ClientSession(timeout=timeout, trust_env=True) as session:

            async def translate_one(tag: str) -> tuple[str, str]:
                params = {"client": "gtx", "sl": "en", "tl": "zh-CN", "dt": "t", "q": tag.replace("_", " ")}
                async with semaphore, session.get(GOOGLE_TRANSLATE_URL, params=params) as response:
                    response.raise_for_status()
                    return tag, _translation_text(await response.json(content_type=None))

            for tag, translation in await asyncio.gather(*(translate_one(tag) for tag in pending)):
                _cache_translation(tag, translation)
                result[tag] = translation
    except (aiohttp.ClientError, asyncio.TimeoutError, RuntimeError):
        if not result:
            raise
    return result


async def translate_route(request: web.Request) -> web.Response:
    try:
        body = await request.json()
        if not isinstance(body, dict):
            raise ValueError("request body must be a JSON object")
        tags = _normalize_translation_tags(body.get("tags"))
        return web.json_response({"translations": await google_translate(tags)})
    except ValueError as exc:
        return web.json_response({"error": type(exc).__name__, "message": str(exc)}, status=400)
    except (aiohttp.ClientError, asyncio.TimeoutError, RuntimeError) as exc:
        return web.json_response({"error": type(exc).__name__, "message": str(exc)}, status=502)


async def local_translate_route(request: web.Request) -> web.Response:
    try:
        body = await request.json()
        if not isinstance(body, dict):
            raise ValueError("request body must be a JSON object")
        tags = _normalize_translation_tags(body.get("tags"))
        return web.json_response({"translations": local_translate(tags)})
    except ValueError as exc:
        return web.json_response({"error": type(exc).__name__, "message": str(exc)}, status=400)
    except (OSError, csv.Error, RuntimeError) as exc:
        return web.json_response({"error": type(exc).__name__, "message": str(exc)}, status=500)


async def tag_search_route(request: web.Request) -> web.Response:
    try:
        body = await request.json()
        if not isinstance(body, dict):
            raise ValueError("request body must be a JSON object")
        query = body.get("query")
        if not isinstance(query, str) or not query.strip():
            raise ValueError("query must be a non-empty string")
        if len(query.strip()) > 64:
            raise ValueError("query must contain at most 64 characters")
        results = search_local_tags(query)
        return web.json_response({"query": query.strip(), "count": len(results), "results": results})
    except ValueError as exc:
        return web.json_response({"error": type(exc).__name__, "message": str(exc)}, status=400)
    except (OSError, csv.Error, RuntimeError) as exc:
        return web.json_response({"error": type(exc).__name__, "message": str(exc)}, status=500)


def _register_routes() -> None:
    global _routes_registered
    if _routes_registered:
        return
    from server import PromptServer

    PromptServer.instance.routes.post(TRANSLATE_API)(translate_route)
    PromptServer.instance.routes.post(LOCAL_TRANSLATE_API)(local_translate_route)
    PromptServer.instance.routes.post(TAG_SEARCH_API)(tag_search_route)
    _routes_registered = True


class BooruGalleryTagEditorExtension(ComfyExtension):
    @override
    async def get_node_list(self) -> list[type[io.ComfyNode]]:
        return [BooruGalleryTagEditor]


async def comfy_entrypoint() -> BooruGalleryTagEditorExtension:
    _register_routes()
    return BooruGalleryTagEditorExtension()


__all__ = ["WEB_DIRECTORY", "BooruGalleryTagEditor", "comfy_entrypoint"]
