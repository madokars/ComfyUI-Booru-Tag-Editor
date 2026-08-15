import assert from "node:assert/strict";
import test from "node:test";

import { routeEditorTriggerAsText } from "../js/lora_prompt_routing.js";

function fixture({ text = "", extraTrigger = false, twoEditors = false, editorSource = true } = {}) {
	const editor = { id: 1, comfyClass: editorSource ? "BooruGalleryTagEditor" : "OtherStringNode" };
	const other = { id: 3, comfyClass: "OtherStringNode" };
	const prompt = {
		id: 2,
		comfyClass: "Prompt (LoraManager)",
		inputs: [
			{ name: "text", link: null },
			...(extraTrigger ? [{ name: "trigger_words1", link: 11 }] : []),
			{ name: extraTrigger ? "trigger_words2" : "trigger_words1", link: 10 },
			...(twoEditors ? [{ name: "trigger_words3", link: 12 }] : []),
		],
	};
	const graph = {
		_nodes: [editor, other, prompt],
		links: {
			10: { origin_id: 1, target_id: 2 },
			...(extraTrigger ? { 11: { origin_id: 3, target_id: 2 } } : {}),
			...(twoEditors ? { 12: { origin_id: 1, target_id: 2 } } : {}),
		},
	};
	editor.graph = graph;
	other.graph = graph;
	prompt.graph = graph;
	const inputs = { text };
	if (extraTrigger) inputs.trigger_words1 = ["3", 0];
	inputs[extraTrigger ? "trigger_words2" : "trigger_words1"] = ["1", 0];
	if (twoEditors) inputs.trigger_words3 = ["1", 0];
	return { prompt, output: { "2": { inputs } } };
}

test("editor trigger is routed as empty LoraManager text without changing other triggers", () => {
	const { output, prompt } = fixture({ extraTrigger: true });
	assert.equal(routeEditorTriggerAsText(output, prompt), 1);
	assert.deepEqual(output["2"].inputs, {
		text: ["1", 0],
		trigger_words1: ["3", 0],
	});
});

test("routing does not overwrite text or guess between multiple editor inputs", () => {
	for (const setup of [{ text: "manual prompt" }, { twoEditors: true }, { editorSource: false }]) {
		const { output, prompt } = fixture(setup);
		const before = structuredClone(output);
		assert.equal(routeEditorTriggerAsText(output, prompt), 0);
		assert.deepEqual(output, before);
	}
});
