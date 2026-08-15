import assert from "node:assert/strict";
import test from "node:test";
import { addMappedTag, addTags, applySnapshot, executionPayload, gallerySnapshot, galleryTokens, moveTag, promptText, updateTag } from "../js/model.js";

function gallery() {
	return {
		id: 17,
		properties: {
			booruGalleryState: {
				version: 1,
				prompt: { categories: ["copyright", "character", "general"], replaceUnderscores: true, escapeParentheses: true },
				selections: [{
					originalTags: {
						artist: ["ignored_artist"], copyright: ["series_name"], character: ["alice_(wonderland)"],
						general: ["blue_hair", "watermark", "blue_hair"], meta: ["highres"],
					},
				}],
			},
		},
	};
}

test("Gallery conversion preserves selection, category and tag order", () => {
	assert.deepEqual(galleryTokens(gallery().properties.booruGalleryState, { outputFilterTags: ["watermark"] }), [
		{ text: "series name", category: "copyright" },
		{ text: "alice \\(wonderland\\)", category: "character" },
		{ text: "blue hair", category: "general" },
	]);
});

test("a changed snapshot replaces tags while the same snapshot preserves edits", () => {
	const source = gallerySnapshot(gallery(), { outputFilterTags: ["watermark"] });
	const first = applySnapshot(null, source);
	const edited = updateTag(first, 0, "edited_series");
	assert.deepEqual(applySnapshot(edited, source), edited);
	const cleared = applySnapshot(edited, { tokens: [], signature: "empty" });
	assert.deepEqual(cleared.tags, []);
});

test("editing, adding and dragging produce one ordered English execution payload", () => {
	let state = applySnapshot(null, { signature: "s", tokens: [{ text: "one", category: "general" }, { text: "two", category: "character" }] });
	state = addTags(state, ["three"]);
	state = moveTag(state, 2, 0);
	state = { ...state, displayLanguage: "zh", tags: state.tags.map((tag) => ({ ...tag, translation: `中-${tag.text}` })) };
	assert.deepEqual(executionPayload(state), { version: 1, tags: [{ text: "three" }, { text: "one" }, { text: "two" }] });
	assert.equal(promptText(state), "three, one, two");
});

test("a mapped Chinese suggestion adds one English tag with its translation", () => {
	let state = addMappedTag(null, { text: "white_hair", translation: "白发", category: "general" });
	state = addMappedTag(state, { text: "white_hair", translation: "白发", category: "general" });
	assert.deepEqual(state.tags, [{ text: "white_hair", translation: "白发", category: "general" }]);
	assert.equal(promptText(state), "white_hair");
});
