/** Small read-only helpers for root graphs and nested subgraphs. */

export function rootGraph(graph) { return graph?.rootGraph || graph || null; }

function entries(root, revisitShared = false) {
	const start = rootGraph(root); if (!start) return [];
	const result = []; const visited = new Set();
	const walk = (graph, path, lineage) => {
		if (!graph || lineage.has(graph) || (!revisitShared && visited.has(graph))) return;
		visited.add(graph); result.push({ graph, path });
		const next = new Set(lineage); next.add(graph);
		for (const wrapper of (graph._nodes || []).filter((node) => node?.subgraph)) walk(wrapper.subgraph, [...path, wrapper], next);
	};
	walk(start, [], new Set()); return result;
}

export function allGraphNodes(root) { return entries(root).flatMap(({ graph }) => graph?._nodes || []); }

export function findGraphNode(graph, id) {
	if (!graph || id == null) return null;
	if (typeof graph.getNodeById === "function") return graph.getNodeById(id);
	if (typeof graph._nodes_by_id?.get === "function") return graph._nodes_by_id.get(id) || null;
	return graph._nodes_by_id?.[id] || (graph._nodes || []).find((node) => String(node?.id) === String(id)) || null;
}

function executionIds(node) {
	if (!node?.graph || node.id == null) return [];
	return entries(rootGraph(node.graph), true)
		.filter(({ graph }) => graph === node.graph)
		.map(({ path }) => [...path.map((wrapper) => wrapper.id), node.id].join(":"));
}

export function promptNodesForGraphNode(output, node) {
	if (!output || typeof output !== "object") return [];
	return executionIds(node).map((id) => output[id]).filter(Boolean);
}
