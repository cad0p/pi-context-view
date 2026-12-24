/** The codemode section split: by source, exact slices, and Usage's categories. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { splitCodemodeSection } from "../src/codemode-tools.ts";
import { analyzeSystemPrompt, type ScriptToolSlice } from "../src/measure.ts";
import { buildSnapshot, PI_SOURCE } from "../src/model.ts";
import { computeUsage } from "../src/usage.ts";

const DECLARED = (name: string, body = "Does it.") =>
	`### \`${name}\`\n${body}\n\ncodemode tool declaration:\n\`\`\`ts\ndeclare const tools: { ${name}(args: {}): Promise<string>; };\n\`\`\`\n`;
const NAMESPACES = "Namespaces of tools scripts can call; a namespace is not a tool:";
const EXTENSION = { id: "tool-source:npm:pi-timer", label: "npm:pi-timer", native: false };

test("groups declared tools by source and keeps the section's own text", () => {
	const body = [
		DECLARED("read"), DECLARED("timer", "Sets a timer.\n\n- wait__long: not a namespace"), NAMESPACES,
		"- mcp__search (connecting): Web search.", "", DECLARED("bash", "### `timer`\n### `other`"),
	].join("\n");
	const split = splitCodemodeSection(body, [
		{ name: "read", source: PI_SOURCE }, { name: "bash", source: PI_SOURCE }, { name: "timer", source: EXTENSION },
	]);

	assert.equal(split?.rest, NAMESPACES);
	assert.deepEqual(split?.groups.map((group) => [
		group.source.label, group.tools.map((tool) => tool.name), group.namespaces.map((namespace) => namespace.name),
	]), [["pi", ["read", "bash"], []], ["npm:pi-timer", ["timer"], []], ["mcp__search", [], ["mcp__search"]]]);
	for (const tool of split?.groups.flatMap((group) => group.tools) ?? []) {
		assert.ok(body.includes(tool.text));
		assert.ok(tool.text.slice(tool.declarationStart).startsWith("codemode tool declaration:"));
	}
});

test("a namespace belongs to its tools' source and lists the ones a script looks up", () => {
	const split = splitCodemodeSection(`${NAMESPACES}\n- timers: Timers.\n\n${DECLARED("set")}`, [
		{ name: "set", source: EXTENSION, namespace: "timers" }, { name: "cancel", source: EXTENSION, namespace: "timers" },
	]);

	assert.equal(split?.groups.length, 1);
	assert.deepEqual(split?.groups[0].tools.map((tool) => tool.name), ["set"]);
	assert.deepEqual(split?.groups[0].namespaces[0].onDemand.map((tool) => tool.name), ["cancel"]);
});

test("a section without a known tool or namespace is not split", () => {
	assert.equal(splitCodemodeSection(DECLARED("read"), []), undefined);
});

test("Usage shows the codemode tools by source, and System Prompt keeps the rest", () => {
	const scriptTools: ScriptToolSlice[] = [
		{ name: "read", description: "", parametersJson: "{}", source: "builtin" },
		{ name: "timer", description: "", parametersJson: "{}", source: "npm:pi-timer" },
	];
	const prompt = `You are pi.\n\n<codemode>\n${DECLARED("read")}\n${DECLARED("timer")}\n${NAMESPACES}\n</codemode>\n\n<cwd>\n/tmp\n</cwd>`;
	const usage = computeUsage({ snapshot: buildSnapshot(analyzeSystemPrompt(prompt, { scriptTools })), messages: [] });
	const codemode = usage.categories.find((category) => category.id === "codemode-tools");

	assert.deepEqual(codemode?.children?.map((child) => child.label).sort(), ["npm:pi-timer", "pi"]);
	assert.equal(codemode?.tokens, codemode?.children?.reduce((sum, child) => sum + child.tokens, 0));
	assert.deepEqual(codemode?.children?.[0].entries?.[0].sections?.map((section) => section.label), ["Description", "Declaration"]);
	const system = usage.categories.find((category) => category.id === "system-prompt");
	assert.ok(!JSON.stringify(system).includes("declare const tools"));
	// Without the tools the section stays one part, as Injections shows it
	assert.ok(!analyzeSystemPrompt(prompt, {}).some((item) => item.kind === "codemode-tools"));
});
