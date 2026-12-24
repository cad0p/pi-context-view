/**
 * Split pi's `codemode` prompt section into the tools it declares and the
 * namespaces it names, grouped by who contributed them. In codemode's `only`
 * mode the model is offered codemode alone, so this section is where every
 * other tool costs its tokens. Pure functions over the rendered text: no pi
 * API and no UI, so other hosts of pi's codemode can use them as they are.
 */
import type { InjectionSource } from "./model.ts";

/** One tool scripts can call, as its host registers it. */
export interface CodemodeToolInfo {
	readonly name: string;
	readonly source: InjectionSource;
	readonly description?: string;
	/** JSON-serialized parameter schema. */
	readonly parametersJson?: string;
	/** Namespace the section names it under; such a tool need not be declared in the section. */
	readonly namespace?: string;
}

/** One declared tool. */
export interface CodemodeTool {
	readonly name: string;
	/** Exact slice of the section, without its surrounding blank lines. */
	readonly text: string;
	/** Where in `text` the TypeScript declaration of parameters and result starts; its length when there is none. */
	readonly declarationStart: number;
}

/** One namespace line, with the tools a script has to look up because the section leaves them out. */
export interface CodemodeNamespace {
	readonly name: string;
	readonly text: string;
	readonly onDemand: readonly CodemodeToolInfo[];
}

/** What one source contributed to the section. */
export interface CodemodeGroup {
	readonly source: InjectionSource;
	readonly tools: readonly CodemodeTool[];
	readonly namespaces: readonly CodemodeNamespace[];
}

/** The section's text that belongs to no tool, and everything else by source, in section order. */
export interface CodemodeSplit {
	readonly rest: string;
	readonly groups: readonly CodemodeGroup[];
}

/** A line that starts a tool, a namespace, or the section's own text. */
interface Marker {
	readonly type: "tool" | "namespace" | "rest";
	readonly name: string;
	readonly start: number;
}

const NAMESPACES_LINE = "Namespaces of tools scripts can call";
const DECLARATION_LINE = "codemode tool declaration:";

/**
 * Split the body of a `codemode` section. A heading counts as a tool only when
 * `tools` has its name, so a heading inside a description stays in it.
 * Undefined when the section declares no known tool and names no namespace.
 */
export function splitCodemodeSection(body: string, tools: readonly CodemodeToolInfo[]): CodemodeSplit | undefined {
	const byName = new Map(tools.map((tool) => [tool.name, tool]));
	const byNamespace = Map.groupBy(tools.filter((tool) => tool.namespace !== undefined), (tool) => tool.namespace);
	const markers = findMarkers(body, byName, new Set(byNamespace.keys()));
	const groups = new Map<string, { source: InjectionSource; tools: CodemodeTool[]; namespaces: CodemodeNamespace[] }>();
	const groupOf = (source: InjectionSource) => {
		const group = groups.get(source.id) ?? { source, tools: [], namespaces: [] };
		groups.set(source.id, group);

		return group;
	};
	const declared = new Set(markers.filter((marker) => marker.type === "tool").map((marker) => marker.name));
	const rest = [body.slice(0, markers[0]?.start ?? body.length)];
	for (const [index, marker] of markers.entries()) {
		const text = body.slice(marker.start, markers[index + 1]?.start ?? body.length);
		const tool = byName.get(marker.name);
		if (marker.type === "tool" && tool !== undefined) {
			const slice = text.trim();
			const declaration = slice.lastIndexOf(`\n${DECLARATION_LINE}`);
			groupOf(tool.source).tools.push({
				name: marker.name, text: slice, declarationStart: declaration === -1 ? slice.length : declaration + 1,
			});
		} else if (marker.type === "namespace") {
			const members = byNamespace.get(marker.name) ?? [];
			groupOf(members[0]?.source ?? namespaceSource(marker.name)).namespaces.push({
				name: marker.name, text: text.trim(), onDemand: members.filter((member) => !declared.has(member.name)),
			});
		} else {
			rest.push(text);
		}
	}

	return groups.size === 0
		? undefined
		: { rest: rest.map((text) => text.trim()).filter((text) => text !== "").join("\n\n"), groups: [...groups.values()] };
}

/** Markers in section order; a line inside a fenced block starts nothing. */
function findMarkers(
	body: string,
	tools: ReadonlyMap<string, CodemodeToolInfo>,
	namespaces: ReadonlySet<string | undefined>,
): Marker[] {
	const markers: Marker[] = [];
	const seen = new Set<string>();
	let fence: string | undefined;
	let listing = false;
	for (const line of body.matchAll(/^.*$/gm)) {
		const text = line[0];
		const start = line.index;
		const marks = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(text);
		if (marks !== null) {
			if (fence === undefined)
				fence = marks[1];
			else if (marks[1][0] === fence[0] && marks[1].length >= fence.length && marks[2].trim() === "")
				fence = undefined;
			continue;
		}
		if (fence !== undefined)
			continue;

		const heading = /^### `([^`]+)`$/.exec(text)?.[1];
		if (heading !== undefined && tools.has(heading) && !seen.has(heading)) {
			seen.add(heading);
			markers.push({ type: "tool", name: heading, start });
			continue;
		}
		if (text.startsWith(NAMESPACES_LINE)) {
			listing = true;
			markers.push({ type: "rest", name: "", start });
			continue;
		}
		// A bullet in a tool's own guidelines may look alike, so an unknown name needs a namespace's `__`
		const bullet = listing ? /^- ([\w-]+)(?: \([^)]*\))?:/.exec(text)?.[1] : undefined;
		if (bullet !== undefined && (namespaces.has(bullet) || bullet.includes("__")))
			markers.push({ type: "namespace", name: bullet, start });
	}

	return markers;
}

/** A namespace none of the known tools is in, such as an MCP server still connecting, is a source of its own. */
function namespaceSource(name: string): InjectionSource {
	return { id: `codemode-namespace:${name}`, label: name, native: false };
}
