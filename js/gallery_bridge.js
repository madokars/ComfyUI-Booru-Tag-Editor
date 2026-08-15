/** Event-driven compatibility bridge to an unmodified Aaalice Booru Gallery plugin. */

import { api } from "../../scripts/api.js";
import { allGraphNodes, findGraphNode } from "./graph.js";
import { gallerySnapshot } from "./model.js";

const GALLERY_NODE = "BooruGalleryNode";
const EDITOR_NODE = "BooruGalleryTagEditor";
const GALLERY_SETTINGS_API = "/aaalice/booru-gallery/settings";
const observers = new WeakMap();
let gallerySettings = { blacklist: [], outputFilterTags: [] };
let settingsDialogObserver = null;

function typeOf(node) {
	return node?.comfyClass || node?.type || node?.constructor?.comfyClass || node?.constructor?.nodeData?.name || "";
}

function graphLink(graph, id) {
	if (id == null) return null;
	return typeof graph?.links?.get === "function" ? graph.links.get(id) : graph?.links?.[id] || null;
}

function inputIndex(node, name) { return (node?.inputs || []).findIndex((input) => input?.name === name); }
function outputIndex(node, name) { return (node?.outputs || []).findIndex((output) => output?.name === name); }

export function linkedGallery(editor) {
	if (typeOf(editor) !== EDITOR_NODE || !editor?.graph) return null;
	const slot = inputIndex(editor, "source_tags");
	const link = graphLink(editor.graph, editor.inputs?.[slot]?.link);
	const gallery = link ? findGraphNode(editor.graph, link.origin_id) : null;
	if (typeOf(gallery) !== GALLERY_NODE) return null;
	const prompts = outputIndex(gallery, "prompts");
	return prompts >= 0 && Number(link.origin_slot) === prompts ? gallery : null;
}

export function snapshotForGallery(gallery) { return gallerySnapshot(gallery, gallerySettings); }

export function notifyLinkedEditors(gallery) {
	if (typeOf(gallery) !== GALLERY_NODE || !gallery?.graph) return;
	const slot = outputIndex(gallery, "prompts");
	if (slot < 0) return;
	const snapshot = snapshotForGallery(gallery);
	for (const linkId of gallery.outputs?.[slot]?.links || []) {
		const link = graphLink(gallery.graph, linkId);
		const editor = link ? findGraphNode(gallery.graph, link.target_id) : null;
		if (typeOf(editor) !== EDITOR_NODE || editor.inputs?.[link.target_slot]?.name !== "source_tags") continue;
		editor._booruGalleryTagEditor?.applySnapshot?.(snapshot);
	}
}

function galleryRoot(gallery) {
	return gallery?._aaGalleryRoot || gallery?._aaGalleryRuntime?.nodeSurface?.root || null;
}

export function watchGallery(gallery, attempt = 0) {
	if (typeOf(gallery) !== GALLERY_NODE || observers.has(gallery)) return Boolean(observers.get(gallery));
	const root = galleryRoot(gallery);
	if (!root) {
		if (attempt < 4) requestAnimationFrame(() => watchGallery(gallery, attempt + 1));
		return false;
	}
	let queued = false;
	const sync = () => {
		if (queued) return;
		queued = true;
		queueMicrotask(() => { queued = false; notifyLinkedEditors(gallery); });
	};
	const observer = new MutationObserver(sync);
	observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "aria-selected", "data-mode"] });
	observers.set(gallery, observer);
	const previousRemoved = gallery.onRemoved;
	gallery.onRemoved = function () {
		observer.disconnect(); observers.delete(this);
		return previousRemoved?.apply(this, arguments);
	};
	sync();
	return true;
}

export async function loadGallerySettings() {
	try {
		const response = await api.fetchApi(GALLERY_SETTINGS_API);
		if (!response.ok) throw new Error(`Gallery settings HTTP ${response.status}`);
		const value = await response.json();
		gallerySettings = {
			blacklist: Array.isArray(value?.blacklist) ? value.blacklist : [],
			outputFilterTags: Array.isArray(value?.outputFilterTags) ? value.outputFilterTags : [],
		};
		return true;
	} catch (error) {
		console.warn("[Booru Gallery Tag Editor] Could not read Gallery output filters", error);
		return false;
	}
}

function removedSettingsDialog(mutations) {
	for (const mutation of mutations) for (const node of mutation.removedNodes || []) {
		if (!(node instanceof Element)) continue;
		if (node.matches?.(".aa-gallery-settings-dialog, .aa-gallery-settings") || node.querySelector?.(".aa-gallery-settings-dialog, .aa-gallery-settings")) return true;
	}
	return false;
}

export function installGalleryBridge(app) {
	const galleries = () => allGraphNodes(app.graph).filter((node) => typeOf(node) === GALLERY_NODE);
	for (const gallery of galleries()) watchGallery(gallery);
	void loadGallerySettings().then(() => galleries().forEach(notifyLinkedEditors));
	if (settingsDialogObserver || !document.body) return;
	settingsDialogObserver = new MutationObserver((mutations) => {
		if (!removedSettingsDialog(mutations)) return;
		void loadGallerySettings().then(() => galleries().forEach(notifyLinkedEditors));
	});
	settingsDialogObserver.observe(document.body, { childList: true, subtree: true });
}
