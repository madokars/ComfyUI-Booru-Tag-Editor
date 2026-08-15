/** Route this editor through LoraManager's text semantics at queue time. */

import { findGraphNode, promptNodesForGraphNode } from "./graph.js";

const EDITOR_NODE = "BooruGalleryTagEditor";
const LORA_PROMPT_NODE = "Prompt (LoraManager)";

function typeOf(node) {
	return node?.comfyClass || node?.type || node?.constructor?.comfyClass || node?.constructor?.nodeData?.name || "";
}

function graphLink(graph, id) {
	if (id == null) return null;
	return typeof graph?.links?.get === "function" ? graph.links.get(id) : graph?.links?.[id] || null;
}

function editorTriggerInputs(node) {
	return (node?.inputs || []).filter((input) => {
		if (!/^trigger_words\d+$/.test(input?.name || "") || input.link == null) return false;
		const link = graphLink(node.graph, input.link);
		return typeOf(link ? findGraphNode(node.graph, link.origin_id) : null) === EDITOR_NODE;
	});
}

/**
 * LoraManager always appends expanded `text` after trigger words. With an empty
 * text widget that creates `editor prompt, `. Moving only the editor link into
 * text in the execution prompt produces exactly the same input as manual text,
 * while leaving the saved graph and any other trigger-word links unchanged.
 */
export function routeEditorTriggerAsText(output, node) {
	if (typeOf(node) !== LORA_PROMPT_NODE || !node?.graph) return 0;
	const editorInputs = editorTriggerInputs(node);
	if (editorInputs.length !== 1) return 0;
	const editorInput = editorInputs[0];
	let changed = 0;
	for (const promptNode of promptNodesForGraphNode(output, node)) {
		const inputs = promptNode?.inputs;
		if (!inputs || typeof inputs.text !== "string" || inputs.text.trim()) continue;
		if (!Array.isArray(inputs[editorInput.name])) continue;
		inputs.text = inputs[editorInput.name];
		delete inputs[editorInput.name];
		changed += 1;
	}
	return changed;
}
