/** Standalone ComfyUI frontend entry. */

import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import { allGraphNodes, promptNodesForGraphNode } from "./graph.js";
import { installGalleryBridge, linkedGallery, snapshotForGallery, watchGallery } from "./gallery_bridge.js";
import { routeEditorTriggerAsText } from "./lora_prompt_routing.js";
import { addMappedTag, addTags, applySnapshot, executionPayload, moveTag, normalizeState, promptText, updateTag } from "./model.js";

const EDITOR = "BooruGalleryTagEditor";
const GALLERY = "BooruGalleryNode";
const PROPERTY = "booruGalleryTagEditorState";
const TRANSLATE_API = "/booru-gallery-tag-editor/translate";
const LOCAL_TRANSLATE_API = "/booru-gallery-tag-editor/local-translations";
const TAG_SEARCH_API = "/booru-gallery-tag-editor/tag-search";
const FALLBACK_TRANSLATE_API = "/autocomplete-plus/translation/resolve-stream";
const PROMPT_ASSISTANT_APIS = ["/ComfyUI-Prompt-Assistant/api", "/prompt-assistant/api"];
const CATEGORY_CODES = { general: 0, artist: 1, copyright: 3, character: 4, meta: 5 };
const DEFAULT_SIZE = [520, 420];
const MIN_SIZE = [400, 300];
const SEARCH_BATCH_SIZE = 80;
let widgetInstance = 0;
let promptAssistantBase = "";

const zh = String(navigator.language || "").toLowerCase().startsWith("zh");
const TEXT = {
	linked: zh ? "已连接画廊" : "Gallery linked",
	unlinked: zh ? "连接画廊的 prompts 输出" : "Connect Gallery prompts",
	translate: zh ? "补全翻译" : "Fill translations",
	translating: zh ? "翻译中…" : "Translating…",
	copy: zh ? "复制 Tag" : "Copy tags",
	copied: zh ? "已复制" : "Copied",
	copyFailed: zh ? "复制标签失败" : "Failed to copy tags",
	reset: zh ? "重新同步" : "Resync",
	empty: zh ? "在已连接的画廊中选择图片，或在下方添加标签。" : "Select an image in the connected Gallery, or add a tag below.",
	add: zh ? "输入中文联想或英文标签，按 Enter 添加" : "Type Chinese to search or English tags to add",
	searching: zh ? "正在搜索本地映射…" : "Searching local tags…",
	searchCount: (n) => zh ? `找到 ${n.toLocaleString()} 个本地 Tag` : `${n.toLocaleString()} local tags found`,
	searchEmpty: zh ? "本地映射中没有匹配项" : "No matching local tags",
	count: (n) => zh ? `${n} 个标签` : `${n} tags`,
	order: zh ? "拖动标签可调整输出顺序" : "Drag tags to change output order",
	zhReadOnly: zh ? "中文为翻译预览；切换到 EN 后编辑英文标签" : "Chinese is a translation preview; switch to EN to edit English tags",
	translationFailed: zh ? "标签翻译失败" : "Tag translation failed",
	remove: zh ? "移除" : "Remove",
};

function typeOf(node) {
	return node?.comfyClass || node?.type || node?.constructor?.comfyClass || node?.constructor?.nodeData?.name || "";
}

function isEditor(node) { return typeOf(node) === EDITOR; }
function stateFor(node) {
	node.properties ||= {};
	node.properties[PROPERTY] = normalizeState(node.properties[PROPERTY]);
	return node.properties[PROPERTY];
}

function commit(node, value, render = true) {
	node.graph?.beforeChange?.();
	try { node.properties[PROPERTY] = normalizeState(value); }
	finally {
		node.graph?.afterChange?.(); node.graph?.change?.(); node.graph?.setDirtyCanvas?.(true, true);
	}
	if (render) node._booruGalleryTagEditor?.render?.();
}

function element(tag, className = "", text = "") {
	const node = document.createElement(tag);
	if (className) node.className = className;
	if (text) node.textContent = text;
	return node;
}

function action(text, className = "") {
	const control = element("button", `bgte-button ${className}`.trim(), text);
	control.type = "button";
	return control;
}

function guardClipboard(root) {
	for (const type of ["copy", "cut", "paste"]) root.addEventListener(type, (event) => event.stopPropagation());
}

async function writeClipboard(text) {
	if (navigator.clipboard?.writeText) {
		try { await navigator.clipboard.writeText(text); return; }
		catch (error) { console.warn("[Booru Gallery Tag Editor] Clipboard API unavailable; trying fallback", error); }
	}
	const active = document.activeElement;
	const textarea = document.createElement("textarea");
	textarea.value = text; textarea.readOnly = true; textarea.style.position = "fixed"; textarea.style.opacity = "0";
	document.body.append(textarea); textarea.select();
	try {
		if (!document.execCommand?.("copy")) throw new Error("Browser rejected the copy command");
	} finally {
		textarea.remove(); active?.focus?.({ preventScroll: true });
	}
}

function installResizePassthrough(node, root) {
	const previousHit = node.getWidgetOnPos;
	node.getWidgetOnPos = function (x, y) {
		if (this.findResizeDirection?.(x, y)) return undefined;
		return previousHit?.apply(this, arguments);
	};
	const previousResize = node.onResize;
	node.onResize = function (size) {
		if (Array.isArray(size)) { size[0] = Math.max(MIN_SIZE[0], Number(size[0]) || 0); size[1] = Math.max(MIN_SIZE[1], Number(size[1]) || 0); }
		if (app.canvas?.resizing_node === this) {
			root.classList.add("is-resizing");
			const done = () => { root.classList.remove("is-resizing"); document.removeEventListener("pointerup", done, true); document.removeEventListener("pointercancel", done, true); };
			document.addEventListener("pointerup", done, true); document.addEventListener("pointercancel", done, true);
		}
		return previousResize?.apply(this, arguments);
	};
}

function createView(node, runtime) {
	const root = element("div", "bgte-root");
	root.setAttribute("data-capture-wheel", "true");
	const toolbar = element("header", "bgte-toolbar");
	const status = element("span", "bgte-status");
	const statusDot = element("i"); const statusText = element("span"); status.append(statusDot, statusText);
	const languages = element("div", "bgte-languages"); languages.setAttribute("role", "group");
	const enButton = action("EN"); const zhButton = action("中文"); languages.append(enButton, zhButton);
	const copy = action(TEXT.copy, "bgte-copy");
	const translate = action(TEXT.translate, "bgte-translate");
	const reset = action(TEXT.reset, "bgte-reset");
	toolbar.append(status, languages, copy, translate, reset);
	const scroll = element("div", "bgte-scroll"); scroll.tabIndex = 0;
	const list = element("div", "bgte-list"); const empty = element("p", "bgte-empty", TEXT.empty); scroll.append(list, empty);
	const addRow = element("div", "bgte-add"); const addInput = element("input"); addInput.type = "text"; addInput.placeholder = TEXT.add; addInput.autocomplete = "off";
	addInput.setAttribute("role", "combobox"); addInput.setAttribute("aria-autocomplete", "list"); addInput.setAttribute("aria-expanded", "false");
	const suggestions = element("section", "bgte-suggestions"); suggestions.hidden = true;
	const suggestionStatus = element("div", "bgte-suggestion-status");
	const suggestionList = element("div", "bgte-suggestion-list"); suggestionList.setAttribute("role", "listbox"); suggestionList.tabIndex = -1;
	suggestions.append(suggestionStatus, suggestionList); addRow.append("＋", addInput, suggestions);
	const footer = element("footer", "bgte-footer"); const count = element("span"); const hint = element("span", "bgte-hint"); footer.append(count, hint);
	root.append(toolbar, scroll, addRow, footer); guardClipboard(root);

	const setLanguage = (language) => {
		commit(node, { ...stateFor(node), displayLanguage: language });
		if (language === "zh") void runtime.localize();
	};
	enButton.addEventListener("click", () => setLanguage("en")); zhButton.addEventListener("click", () => setLanguage("zh"));
	let searchResults = []; let renderedResults = 0; let activeResult = -1; let suggestionPointerActive = false;
	const countFormat = new Intl.NumberFormat();
	const closeSuggestions = () => {
		suggestions.hidden = true; addInput.setAttribute("aria-expanded", "false");
		searchResults = []; renderedResults = 0; activeResult = -1; suggestionList.replaceChildren();
	};
	const setActiveResult = (index) => {
		if (!searchResults.length) { activeResult = -1; return; }
		activeResult = Math.max(0, Math.min(index, searchResults.length - 1));
		while (renderedResults <= activeResult) appendSuggestionBatch();
		for (const child of suggestionList.children) child.classList.toggle("is-active", Number(child.dataset.index) === activeResult);
		suggestionList.querySelector(`[data-index="${activeResult}"]`)?.scrollIntoView?.({ block: "nearest" });
	};
	const chooseSuggestion = (index) => {
		const result = searchResults[index]; if (!result) return;
		suggestionPointerActive = false; commit(node, addMappedTag(stateFor(node), result)); addInput.value = ""; closeSuggestions(); addInput.focus({ preventScroll: true });
	};
	function appendSuggestionBatch() {
		const end = Math.min(renderedResults + SEARCH_BATCH_SIZE, searchResults.length);
		for (let index = renderedResults; index < end; index += 1) {
			const result = searchResults[index];
			const option = element("button", `bgte-suggestion is-${result.category || "general"}`); option.type = "button"; option.dataset.index = String(index); option.setAttribute("role", "option");
			const translation = element("span", "bgte-suggestion-translation", result.translation);
			const detail = element("span", "bgte-suggestion-detail", `${result.text} · ${result.category || "general"} · ${countFormat.format(Number(result.post_count) || 0)}`);
			option.append(translation, detail); option.addEventListener("pointerdown", (event) => { event.preventDefault(); chooseSuggestion(index); });
			suggestionList.append(option);
		}
		renderedResults = end;
	};
	const scheduleSearch = () => {
		const query = addInput.value.trim(); runtime.searchSequence += 1; const sequence = runtime.searchSequence;
		runtime.searchTimer && clearTimeout(runtime.searchTimer); runtime.searchTimer = null; runtime.searchAbort?.abort();
		if (!query) { closeSuggestions(); return; }
		suggestions.hidden = false; addInput.setAttribute("aria-expanded", "true"); suggestionStatus.textContent = TEXT.searching; suggestionList.replaceChildren();
		runtime.searchTimer = setTimeout(() => void (async () => {
			const controller = new AbortController(); runtime.searchAbort = controller;
			try {
				const response = await api.fetchApi(TAG_SEARCH_API, {
					method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query }), signal: controller.signal,
				});
				const data = await response.json().catch(() => ({}));
				if (!response.ok) throw new Error(data.message || `Local tag search HTTP ${response.status}`);
				if (sequence !== runtime.searchSequence || query !== addInput.value.trim()) return;
				searchResults = Array.isArray(data.results) ? data.results : []; renderedResults = 0; activeResult = searchResults.length ? 0 : -1; suggestionList.replaceChildren();
				suggestionStatus.textContent = searchResults.length ? TEXT.searchCount(searchResults.length) : TEXT.searchEmpty;
				appendSuggestionBatch(); setActiveResult(activeResult);
			} catch (error) {
				if (error?.name !== "AbortError" && sequence === runtime.searchSequence) {
					console.warn("[Booru Gallery Tag Editor] local tag search failed", error); suggestionStatus.textContent = error.message; searchResults = []; suggestionList.replaceChildren();
				}
			} finally {
				if (runtime.searchAbort === controller) runtime.searchAbort = null;
			}
		})(), 160);
	};
	copy.addEventListener("click", () => void (async () => {
		const value = promptText(stateFor(node)); if (!value) return;
		try {
			await writeClipboard(value); runtime.copyState = "copied";
			runtime.copyTimer && clearTimeout(runtime.copyTimer);
			runtime.copyTimer = setTimeout(() => { runtime.copyState = ""; runtime.copyTimer = null; runtime.render(); }, 1400);
		} catch (error) {
			console.error("[Booru Gallery Tag Editor] copy failed", error); runtime.copyState = "";
			app.extensionManager?.toast?.add?.({ severity: "error", summary: TEXT.copyFailed, detail: error.message, life: 4000 });
		}
		runtime.render();
	})());
	translate.addEventListener("click", () => void runtime.translate());
	reset.addEventListener("click", () => {
		const gallery = linkedGallery(node); if (!gallery) return;
		commit(node, { ...stateFor(node), sourceSignature: "" }, false);
		runtime.applySnapshot(snapshotForGallery(gallery));
	});
	addInput.addEventListener("keydown", (event) => {
		if (event.key === "ArrowDown" && searchResults.length) { event.preventDefault(); setActiveResult(activeResult + 1); return; }
		if (event.key === "ArrowUp" && searchResults.length) { event.preventDefault(); setActiveResult(activeResult - 1); return; }
		if (event.key === "Escape") { event.preventDefault(); closeSuggestions(); return; }
		if (event.key !== "Enter") return;
		event.preventDefault();
		if (!suggestions.hidden && searchResults.length) { chooseSuggestion(activeResult >= 0 ? activeResult : 0); return; }
		const values = addInput.value.split(/[,，、\n]+/).map((value) => value.trim()).filter(Boolean);
		if (!values.length) return;
		commit(node, addTags(stateFor(node), values)); addInput.value = ""; closeSuggestions();
	});
	addInput.addEventListener("input", scheduleSearch);
	addInput.addEventListener("focus", () => { if (suggestions.hidden && addInput.value.trim()) scheduleSearch(); });
	addInput.addEventListener("blur", () => setTimeout(() => {
		if (!suggestionPointerActive && !suggestions.matches(":hover") && !suggestions.contains(document.activeElement)) closeSuggestions();
	}, 120));
	for (const type of ["pointerdown", "mousedown", "touchstart"]) suggestions.addEventListener(type, (event) => {
		event.stopPropagation(); if (!suggestions.hidden) suggestionPointerActive = true;
	});
	for (const type of ["pointerup", "pointercancel"]) suggestions.addEventListener(type, (event) => {
		suggestionPointerActive = false; event.stopPropagation(); if (!suggestions.hidden) addInput.focus({ preventScroll: true });
	});
	suggestions.addEventListener("wheel", (event) => {
		event.preventDefault(); event.stopPropagation();
		const scale = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? suggestionList.clientHeight : 1;
		suggestionList.scrollTop += event.deltaY * scale;
	}, { passive: false });
	suggestionList.addEventListener("scroll", () => {
		if (suggestionList.scrollTop + suggestionList.clientHeight >= suggestionList.scrollHeight - 80) appendSuggestionBatch();
	});
	scroll.addEventListener("pointerenter", () => {
		if (!root.contains(document.activeElement) && !document.activeElement?.matches?.("input, textarea, [contenteditable=true]")) scroll.focus({ preventScroll: true });
	});

	function renderTags() {
		const state = stateFor(node); list.replaceChildren();
		state.tags.forEach((tag, index) => {
			const pill = element("div", `bgte-pill is-${tag.category}`); pill.draggable = true; pill.dataset.index = String(index);
			const grip = element("span", "bgte-grip", "⋮⋮"); grip.title = TEXT.order;
			if (state.displayLanguage === "en") {
				const input = element("input", "bgte-tag-input"); input.value = tag.text; input.title = tag.text;
				input.addEventListener("change", () => commit(node, updateTag(stateFor(node), index, input.value)));
				input.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); input.blur(); } });
				pill.append(grip, input);
			} else {
				const translated = element("span", `bgte-translation${tag.translation ? "" : " is-missing"}`, tag.translation || tag.text);
				translated.title = `${tag.text}\n${TEXT.zhReadOnly}`; pill.append(grip, translated);
			}
			const remove = action("×", "bgte-remove"); remove.title = `${TEXT.remove}: ${tag.text}`;
			remove.addEventListener("click", () => commit(node, updateTag(stateFor(node), index, "")));
			pill.append(remove);
			pill.addEventListener("dragstart", (event) => { event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/x-bgte-index", String(index)); pill.classList.add("is-dragging"); });
			pill.addEventListener("dragend", () => pill.classList.remove("is-dragging"));
			pill.addEventListener("dragover", (event) => { event.preventDefault(); event.dataTransfer.dropEffect = "move"; });
			pill.addEventListener("drop", (event) => { event.preventDefault(); const from = Number(event.dataTransfer.getData("text/x-bgte-index")); commit(node, moveTag(stateFor(node), from, index)); });
			list.append(pill);
		});
		empty.hidden = Boolean(state.tags.length);
	}

	return {
		root,
		render() {
			const state = stateFor(node); const gallery = linkedGallery(node); const linked = Boolean(gallery);
			status.classList.toggle("is-linked", linked); statusText.textContent = linked ? TEXT.linked : TEXT.unlinked;
			enButton.classList.toggle("is-active", state.displayLanguage === "en"); zhButton.classList.toggle("is-active", state.displayLanguage === "zh");
			copy.disabled = !state.tags.length; copy.textContent = runtime.copyState === "copied" ? TEXT.copied : TEXT.copy;
			translate.disabled = runtime.translating || !state.tags.some((tag) => !tag.translation); translate.textContent = runtime.translating ? TEXT.translating : TEXT.translate;
			reset.disabled = !linked; count.textContent = TEXT.count(state.tags.length); hint.textContent = state.displayLanguage === "zh" ? TEXT.zhReadOnly : TEXT.order;
			renderTags();
		},
	};
}

async function googleTranslateChunks(tags, signal) {
	const translations = {};
	const unique = [...new Set(tags.map((tag) => tag.text))];
	for (let index = 0; index < unique.length; index += 20) {
		const response = await api.fetchApi(TRANSLATE_API, {
			method: "POST", headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ tags: unique.slice(index, index + 20) }), signal,
		});
		const data = await response.json().catch(() => ({}));
		if (!response.ok) throw new Error(data.message || `Google Translate HTTP ${response.status}`);
		Object.assign(translations, data.translations || {});
	}
	return translations;
}

async function localTranslateChunks(tags, signal) {
	const translations = {};
	const unique = [...new Set(tags.map((tag) => tag.text))];
	for (let index = 0; index < unique.length; index += 100) {
		const response = await api.fetchApi(LOCAL_TRANSLATE_API, {
			method: "POST", headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ tags: unique.slice(index, index + 100) }), signal,
		});
		const data = await response.json().catch(() => ({}));
		if (!response.ok) throw new Error(data.message || `Local translation HTTP ${response.status}`);
		Object.assign(translations, data.translations || {});
	}
	return translations;
}

function jsonArray(text) {
	const source = String(text || "").trim(); const first = source.indexOf("["); const last = source.lastIndexOf("]");
	if (first < 0 || last <= first) return null;
	try { return JSON.parse(source.slice(first, last + 1)); } catch { return null; }
}

async function promptAssistantCall(text, signal) {
	const candidates = promptAssistantBase ? [promptAssistantBase] : PROMPT_ASSISTANT_APIS;
	let lastError = new Error("Prompt Assistant translation is unavailable");
	for (const base of candidates) {
		for (const route of ["baidu/translate", "llm/translate"]) {
			try {
				const response = await api.fetchApi(`${base}/${route}`, {
					method: "POST", headers: { "Content-Type": "application/json" }, signal,
					body: JSON.stringify({ text, from: "en", to: "zh", request_id: crypto.randomUUID(), is_auto: false }),
				});
				if (response.status === 404) continue;
				const data = await response.json().catch(() => ({}));
				if (!response.ok || !data.success) throw new Error(data.error || `Prompt Assistant HTTP ${response.status}`);
				promptAssistantBase = base;
				const translated = data.data?.translated || data.data?.expanded || data.data?.content || data.translated || data.content;
				if (!String(translated || "").trim()) throw new Error("Prompt Assistant returned an empty translation");
				return String(translated).trim();
			} catch (error) {
				if (error?.name === "AbortError") throw error;
				lastError = error;
			}
		}
	}
	throw lastError;
}

async function promptAssistantTranslate(tags, signal) {
	if (!tags.length) return {};
	const indexed = tags.map((tag, id) => ({ id, text: tag.text }));
	const instruction = [
		"Translate every text value in this JSON array from English to Simplified Chinese.",
		"Keep every id unchanged and return only a JSON array of objects with id and text.",
		JSON.stringify(indexed),
	].join("\n");
	const content = await promptAssistantCall(instruction, signal);
	const parsed = jsonArray(content); const result = {};
	if (Array.isArray(parsed)) {
		for (const item of parsed) {
			const id = Number(item?.id); const value = String(item?.text ?? "").trim();
			if (Number.isInteger(id) && tags[id] && value) result[tags[id].text] = value;
		}
		if (Object.keys(result).length === tags.length) return result;
	}
	// Plain translation providers may translate the batch instruction instead of
	// following it. Fall back to bounded individual calls for exact tag alignment.
	const missing = tags.filter((tag) => !result[tag.text]);
	for (let index = 0; index < missing.length; index += 4) {
		const batch = missing.slice(index, index + 4);
		const values = await Promise.all(batch.map((tag) => promptAssistantCall(tag.text.replaceAll("_", " "), signal)));
		batch.forEach((tag, offset) => { if (values[offset]) result[tag.text] = values[offset]; });
	}
	return result;
}

function fallbackLookup(text) {
	return String(text).replaceAll("\\(", "(").replaceAll("\\)", ")").replaceAll(" ", "_");
}

async function autocompleteTranslate(tags, signal) {
	const lookups = tags.map((tag) => ({ text: tag.text, name: fallbackLookup(tag.text), category: CATEGORY_CODES[tag.category] ?? 0 }));
	const unique = [...new Map(lookups.map((tag) => [`${tag.category}:${tag.name}`, { name: tag.name, category: tag.category }])).values()];
	const response = await api.fetchApi(FALLBACK_TRANSLATE_API, {
		method: "POST", headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ locale: "zh", tags: unique }), signal,
	});
	if (!response.ok || !response.body) throw new Error(`Autocomplete-Plus translation HTTP ${response.status}`);
	const reader = response.body.getReader(); const decoder = new TextDecoder();
	const translations = {}; let buffer = "";
	const accept = (line) => {
		let chunk; try { chunk = JSON.parse(line); } catch { return; }
		const values = chunk?.translations && typeof chunk.translations === "object" ? chunk.translations : {};
		for (const tag of lookups) if (values[tag.name]) translations[tag.text] = values[tag.name];
	};
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		buffer += decoder.decode(value, { stream: true });
		let newline;
		while ((newline = buffer.indexOf("\n")) >= 0) {
			const line = buffer.slice(0, newline).trim(); buffer = buffer.slice(newline + 1);
			if (line) accept(line);
		}
	}
	if (buffer.trim()) accept(buffer.trim());
	return translations;
}

async function translateTags(tags, signal) {
	const translations = {};
	try { Object.assign(translations, await localTranslateChunks(tags, signal)); }
	catch (error) {
		if (error?.name === "AbortError") throw error;
		console.warn("[Booru Gallery Tag Editor] Local tag dictionary unavailable", error);
	}
	let missing = tags.filter((tag) => !translations[tag.text]);
	if (!missing.length) return translations;
	let googleError = null;
	try {
		Object.assign(translations, await googleTranslateChunks(missing, signal));
	} catch (error) {
		if (error?.name === "AbortError") throw error;
		googleError = error;
		console.warn("[Booru Gallery Tag Editor] Google unavailable; trying configured translation services", error);
	}
	missing = tags.filter((tag) => !translations[tag.text]);
	if (!missing.length) return translations;
	let assistantError = null;
	try { Object.assign(translations, await promptAssistantTranslate(missing, signal)); }
	catch (error) { if (error?.name === "AbortError") throw error; assistantError = error; }
	missing = tags.filter((tag) => !translations[tag.text]);
	if (!missing.length) return translations;
	try { Object.assign(translations, await autocompleteTranslate(missing, signal)); }
	catch (fallbackError) {
		if (fallbackError?.name === "AbortError") throw fallbackError;
		if (Object.keys(translations).length) return translations;
		throw new Error(`${googleError?.message || "Google unavailable"}; Prompt Assistant: ${assistantError?.message || "unavailable"}; Gallery fallback: ${fallbackError.message}`);
	}
	return translations;
}

function setupEditor(node, initializeSize = false) {
	if (!isEditor(node) || node._booruGalleryTagEditor) return;
	stateFor(node);
	const runtime = {
		view: null, translating: false, abort: null, localAbort: null, localLookupKey: "", searchAbort: null, searchTimer: null, searchSequence: 0, copyState: "", copyTimer: null,
		applySnapshot(snapshot) {
			const current = stateFor(node); const next = applySnapshot(current, snapshot);
			if (next.sourceSignature !== current.sourceSignature) { runtime.localLookupKey = ""; commit(node, next); }
			else runtime.render();
			void runtime.localize();
		},
		render() { runtime.view?.render(); },
		syncConnection() {
			const gallery = linkedGallery(node); if (gallery) runtime.applySnapshot(snapshotForGallery(gallery)); else runtime.render();
		},
		async localize() {
			const tags = stateFor(node).tags.filter((tag) => !tag.translation);
			if (!tags.length) { runtime.localLookupKey = ""; return; }
			const lookupKey = tags.map((tag) => tag.text).join("\u0000");
			if (lookupKey === runtime.localLookupKey) return;
			runtime.localLookupKey = lookupKey;
			runtime.localAbort?.abort(); const controller = new AbortController(); runtime.localAbort = controller;
			try {
				const translations = await localTranslateChunks(tags, controller.signal);
				if (!Object.keys(translations).length) return;
				const current = stateFor(node);
				commit(node, { ...current, tags: current.tags.map((tag) => ({ ...tag, ...(translations[tag.text] ? { translation: translations[tag.text] } : {}) })) });
			} catch (error) {
				if (error?.name !== "AbortError") {
					if (runtime.localLookupKey === lookupKey) runtime.localLookupKey = "";
					console.warn("[Booru Gallery Tag Editor] local translation lookup failed", error);
				}
			} finally {
				if (runtime.localAbort === controller) runtime.localAbort = null;
			}
		},
		async translate() {
			if (runtime.translating || !stateFor(node).tags.length) return;
			runtime.localAbort?.abort(); runtime.abort?.abort(); runtime.abort = new AbortController(); runtime.translating = true; runtime.render();
			try {
				const current = stateFor(node);
				const missing = current.tags.filter((tag) => !tag.translation);
				const translations = await translateTags(missing, runtime.abort.signal);
				commit(node, { ...current, displayLanguage: "zh", tags: current.tags.map((tag) => ({ ...tag, ...(translations[tag.text] ? { translation: translations[tag.text] } : {}) })) });
			} catch (error) {
				if (error?.name !== "AbortError") {
					console.error("[Booru Gallery Tag Editor] translation failed", error);
					app.extensionManager?.toast?.add?.({ severity: "error", summary: TEXT.translationFailed, detail: error.message, life: 5000 });
				}
			} finally { runtime.translating = false; runtime.abort = null; runtime.render(); }
		},
	};
	node._booruGalleryTagEditor = runtime; runtime.view = createView(node, runtime);
	widgetInstance += 1;
	node.addDOMWidget("booru_gallery_tag_editor", `custom__bgte_${widgetInstance.toString(36)}`, runtime.view.root, {
		serialize: false, hideOnZoom: true, margin: 0, getMinHeight: () => MIN_SIZE[1], getValue: () => "", setValue: () => {},
	});
	installResizePassthrough(node, runtime.view.root);
	const previousCompute = node.computeSize;
	node.computeSize = function () { const size = previousCompute?.apply(this, arguments) || DEFAULT_SIZE; return [Math.max(MIN_SIZE[0], Number(size[0]) || 0), MIN_SIZE[1]]; };
	const previousConnections = node.onConnectionsChange;
	node.onConnectionsChange = function () { const result = previousConnections?.apply(this, arguments); queueMicrotask(() => runtime.syncConnection()); return result; };
	const previousConfigure = node.onConfigure;
	node.onConfigure = function () { const result = previousConfigure?.apply(this, arguments); this.properties[PROPERTY] = normalizeState(this.properties?.[PROPERTY]); queueMicrotask(() => runtime.syncConnection()); return result; };
	const previousClone = node.clone;
	node.clone = function () { const clone = previousClone?.apply(this, arguments); if (clone?.properties?.[PROPERTY]) clone.properties[PROPERTY] = structuredClone(clone.properties[PROPERTY]); return clone; };
	const previousRemoved = node.onRemoved;
	node.onRemoved = function () { runtime.abort?.abort(); runtime.localAbort?.abort(); runtime.searchAbort?.abort(); runtime.searchTimer && clearTimeout(runtime.searchTimer); runtime.copyTimer && clearTimeout(runtime.copyTimer); this._booruGalleryTagEditor = null; return previousRemoved?.apply(this, arguments); };
	if (initializeSize) node.setSize?.([...DEFAULT_SIZE]);
	runtime.syncConnection();
}

function injectStyle() {
	if (document.getElementById("booru-gallery-tag-editor-css")) return;
	const link = document.createElement("link"); link.id = "booru-gallery-tag-editor-css"; link.rel = "stylesheet";
	link.href = new URL("./style.css", import.meta.url).href; document.head.append(link);
}

function installPromptHook() {
	if (app._booruGalleryTagEditorPromptHook) return;
	app._booruGalleryTagEditorPromptHook = true;
	const previous = app.graphToPrompt?.bind(app);
	if (!previous) throw new Error("graphToPrompt is unavailable for Booru Gallery Tag Editor");
	app.graphToPrompt = async function (...args) {
		const result = await previous(...args); const output = result?.output ?? result;
		const graphNodes = allGraphNodes(app.graph);
		for (const node of graphNodes) {
			if (!isEditor(node)) continue;
			const payload = JSON.stringify(executionPayload(stateFor(node)));
			for (const promptNode of promptNodesForGraphNode(output, node)) { promptNode.inputs ||= {}; promptNode.inputs.editor_payload_json = payload; }
		}
		for (const node of graphNodes) routeEditorTriggerAsText(output, node);
		return result;
	};
}

function hookEditorPrototype(nodeType) {
	if (!nodeType || nodeType.__bgteHooked) return; nodeType.__bgteHooked = true;
	const previous = nodeType.prototype.onNodeCreated;
	nodeType.prototype.onNodeCreated = function () { const result = previous?.apply(this, arguments); setupEditor(this, true); return result; };
}

function hookGalleryPrototype(nodeType) {
	if (!nodeType || nodeType.__bgteGalleryHooked) return; nodeType.__bgteGalleryHooked = true;
	const previous = nodeType.prototype.onNodeCreated;
	nodeType.prototype.onNodeCreated = function () { const result = previous?.apply(this, arguments); queueMicrotask(() => watchGallery(this)); return result; };
}

app.registerExtension({
	name: "Standalone.BooruGalleryTagEditor",
	beforeRegisterNodeDef(nodeType, nodeData) {
		if (nodeData?.name === EDITOR) hookEditorPrototype(nodeType);
		if (nodeData?.name === GALLERY) hookGalleryPrototype(nodeType);
	},
	nodeCreated(node) {
		if (isEditor(node)) setupEditor(node, true);
		if (typeOf(node) === GALLERY) queueMicrotask(() => watchGallery(node));
	},
	loadedGraphNode(node) {
		if (isEditor(node)) setupEditor(node, false);
		if (typeOf(node) === GALLERY) queueMicrotask(() => watchGallery(node));
	},
	setup() {
		injectStyle(); installPromptHook(); installGalleryBridge(app);
		for (const node of allGraphNodes(app.graph)) {
			if (isEditor(node)) setupEditor(node, false);
			if (typeOf(node) === GALLERY) watchGallery(node);
		}
	},
});
