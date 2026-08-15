import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const extension = readFileSync(new URL("../js/extension.js", import.meta.url), "utf8");
const bridge = readFileSync(new URL("../js/gallery_bridge.js", import.meta.url), "utf8");
const loraRouting = readFileSync(new URL("../js/lora_prompt_routing.js", import.meta.url), "utf8");
const model = readFileSync(new URL("../js/model.js", import.meta.url), "utf8");

test("the standalone plugin registers its own node and immutable queue payload", () => {
	assert.match(extension, /BooruGalleryTagEditor/);
	assert.match(extension, /editor_payload_json/);
	assert.match(extension, /promptNodesForGraphNode/);
	assert.match(extension, /autocomplete-plus\/translation\/resolve-stream/);
	assert.match(extension, /ComfyUI-Prompt-Assistant\/api/);
	assert.match(extension, /Google unavailable; trying configured translation services/);
	assert.match(extension, /const graphNodes = allGraphNodes\(app\.graph\);/);
	assert.match(extension, /routeEditorTriggerAsText/);
	assert.match(extension, /navigator\.clipboard\?\.writeText/);
	assert.match(extension, /execCommand\?\.\("copy"\)/);
	assert.match(extension, /booru-gallery-tag-editor\/local-translations/);
	assert.match(extension, /async localize\(\)/);
	assert.match(loraRouting, /Prompt \(LoraManager\)/);
	assert.doesNotMatch(extension, /ComfyUI\.Aaalice\.BooruTagEditor/);
});

test("live synchronization uses real links and event-driven Gallery observation", () => {
	assert.match(bridge, /origin_slot/);
	assert.match(bridge, /target_slot/);
	assert.match(bridge, /MutationObserver/);
	assert.match(model, /booruGalleryState/);
	assert.doesNotMatch(bridge, /setInterval/);
	assert.doesNotMatch(bridge, /app\.graph.*find/);
});
