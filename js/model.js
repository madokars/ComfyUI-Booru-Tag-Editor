/** Pure state and Aaalice Booru Gallery snapshot conversion. */

export const EDITOR_STATE_VERSION = 1;
export const CATEGORIES = ["artist", "copyright", "character", "general", "meta"];

function entry(value) {
	const text = String(value?.text ?? value ?? "").trim();
	if (!text) return null;
	const category = CATEGORIES.includes(value?.category) ? value.category : "general";
	const translation = String(value?.translation || "").trim();
	return { text, category, ...(translation ? { translation } : {}) };
}

export function defaultState() {
	return { version: EDITOR_STATE_VERSION, displayLanguage: "en", sourceSignature: "", tags: [] };
}

export function normalizeState(value) {
	if (!value || typeof value !== "object" || value.version !== EDITOR_STATE_VERSION) return defaultState();
	return {
		version: EDITOR_STATE_VERSION,
		displayLanguage: value.displayLanguage === "zh" ? "zh" : "en",
		sourceSignature: String(value.sourceSignature || ""),
		tags: (Array.isArray(value.tags) ? value.tags : []).map(entry).filter(Boolean).slice(0, 500),
	};
}

function strings(value) {
	const source = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[,\n]/) : [];
	return [...new Set(source.map((item) => String(item).trim()).filter(Boolean))];
}

function renderTag(tag, prompt) {
	let text = String(tag);
	if (prompt.replaceUnderscores) text = text.replaceAll("_", " ");
	if (prompt.escapeParentheses) text = text.replaceAll("(", "\\(").replaceAll(")", "\\)");
	return text;
}

export function galleryTokens(galleryState, settings = {}) {
	const categories = new Set(strings(galleryState?.prompt?.categories));
	const excluded = new Set([...strings(settings.blacklist), ...strings(settings.outputFilterTags)]);
	const prompt = galleryState?.prompt || {};
	const result = [];
	for (const selection of Array.isArray(galleryState?.selections) ? galleryState.selections : []) {
		const groups = selection?.editedTags || selection?.originalTags || {};
		const seen = new Set();
		for (const category of CATEGORIES) {
			if (!categories.has(category)) continue;
			for (const raw of Array.isArray(groups?.[category]) ? groups[category] : []) {
				const tag = String(raw).trim();
				if (!tag || seen.has(tag) || excluded.has(tag)) continue;
				seen.add(tag);
				result.push({ text: renderTag(tag, prompt), category });
			}
		}
	}
	return result;
}

export function gallerySnapshot(gallery, settings = {}) {
	const tokens = galleryTokens(gallery?.properties?.booruGalleryState, settings);
	return { tokens, signature: JSON.stringify([String(gallery?.id ?? ""), tokens.map((tag) => [tag.category, tag.text])]) };
}

export function applySnapshot(value, snapshot) {
	const state = normalizeState(value);
	if (!snapshot || snapshot.signature === state.sourceSignature) return state;
	const translations = new Map(state.tags.filter((tag) => tag.translation).map((tag) => [tag.text, tag.translation]));
	return {
		...state,
		sourceSignature: String(snapshot.signature || ""),
		tags: (snapshot.tokens || []).map(entry).filter(Boolean).map((tag) => ({
			...tag,
			...(translations.has(tag.text) ? { translation: translations.get(tag.text) } : {}),
		})),
	};
}

export function updateTag(value, index, text) {
	const state = normalizeState(value);
	const tags = state.tags.map((tag) => ({ ...tag }));
	if (!Number.isInteger(index) || index < 0 || index >= tags.length) return state;
	const next = String(text || "").trim();
	if (!next) tags.splice(index, 1);
	else tags[index] = { text: next, category: tags[index].category };
	return { ...state, tags };
}

export function addTags(value, values, category = "general") {
	const state = normalizeState(value);
	const tags = state.tags.map((tag) => ({ ...tag }));
	for (const raw of values || []) {
		const next = entry({ text: raw, category });
		if (next && tags.length < 500) tags.push(next);
	}
	return { ...state, tags };
}

export function addMappedTag(value, mapped) {
	const state = normalizeState(value);
	const next = entry(mapped);
	if (!next || state.tags.some((tag) => tag.text === next.text) || state.tags.length >= 500) return state;
	return { ...state, tags: [...state.tags.map((tag) => ({ ...tag })), next] };
}

export function moveTag(value, from, to) {
	const state = normalizeState(value);
	const tags = state.tags.map((tag) => ({ ...tag }));
	if (![from, to].every(Number.isInteger) || from < 0 || to < 0 || from >= tags.length || to >= tags.length || from === to) return state;
	const [item] = tags.splice(from, 1);
	tags.splice(to, 0, item);
	return { ...state, tags };
}

export function executionPayload(value) {
	return { version: EDITOR_STATE_VERSION, tags: normalizeState(value).tags.map(({ text }) => ({ text })) };
}

export function promptText(value) {
	return normalizeState(value).tags.map(({ text }) => text).join(", ");
}
