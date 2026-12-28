import { expect, mock, test } from "bun:test";
import type { TScene } from "@/timeline";
import { fixture, scene, text, video } from "@/timeline/__tests__/compound-fixtures";
import type { DraftOp } from "./draft";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("./draft");

const project = (): TScene[] => [scene("main", { ...fixture()[0].tracks, overlay: [
	{ id: "t-text", name: "Text", type: "text", hidden: false, elements: [{ ...text("title", 1, 2), agentId: "title" }] },
	{ id: "t-film", name: "Film", type: "video", muted: false, hidden: false, elements: [{ ...video("film", 0, 4), agentId: "film" }] },
] } as never)];
const run = (...ops: unknown[]) => computeAgentDraft({
	scenes: project(), rootSceneId: "main", ops: ops as DraftOp[], mediaFor: () => undefined, canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false,
}).results as { ok: boolean; error?: string; warnings?: string[] }[];
const shape = (more: Record<string, unknown> = {}, params: Record<string, unknown> = {}) =>
	({ agent_id: "dot", name: "Dot", start: 0, duration: 2, graphic: { definitionId: "ellipse", params }, ...more });
const add = (element: Record<string, unknown>, name = "Shapes") => run({ op: "add", track: { name }, element })[0];

test("a field an added clip does not read fails the op and says where it goes", () => {
	const placed = add(shape({ position: [300, 0] }));
	expect(placed.ok).toBe(false);
	expect(placed.error).toContain('unknown field position (position: its place goes in params, in pixels from the middle of the frame: "transform.positionX" and "transform.positionY"; or in place: {on: a clip, point: {x, y}, width}, in fractions, or {fill: true} to cover the frame) (dot)');
	expect(add(shape({ opacity: 0.5, agentId: "x" })).error).toContain('unknown fields opacity, agentId (opacity goes in params: {"opacity": …}; agentId: the name you find it by is agent_id) (dot)');
	// Nothing near: what an element takes.
	expect(add(shape({ sparkle: 1 })).error).toContain("unknown field sparkle; an element takes agent_id, name, start, duration,");
	// Read from a timeline, a clip says its type: no harm.
	expect(add({ type: "text", agent_id: "t", name: "t", start: 5, duration: 1, text: "Hi" }, "Text")).toMatchObject({ ok: true });
});

test("the clips inside a compound are checked too, and those name their track themselves", () => {
	const compound = (element: Record<string, unknown>) => run({ op: "compound", agent_id: "scene", name: "Scene", start: 0, duration: 2, elements: [{ track: { name: "Shapes" }, ...element }] })[0];
	expect(compound(shape())).toMatchObject({ ok: true });
	expect(compound(shape({ x: 3 })).error).toContain("unknown field x (x: its place goes in params");
	const overlay = run({ op: "add", track: { name: "C" }, element: { agent_id: "c", name: "C", start: 0, duration: 2, compound: { overlay: [{ name: "S", type: "graphic", elements: [shape({ track: { name: "S" } })] }] } } })[0];
	expect(overlay.error).toContain("unknown field track (track: track goes beside element) (dot)");
});

test("replace refuses it as add does", () => {
	expect(run({ op: "set", match: { agentId: "title" }, animate: { in: "pop" } })[0].error).toContain("unknown field animate (how it comes in and goes out has its own op");
	expect(run({ op: "replace", match: { agentId: "title" }, element: { text: "New", colour: "#fff" } })[0].error).toContain("unknown field colour;");
	expect(run({ op: "replace", match: { agentId: "title" }, element: { text: "New" } })[0]).toMatchObject({ ok: true });
});

test("a param the clip does not have, or of another kind, is told but does not stop the op", () => {
	expect(add(shape({ params: { "transform.postionX": 300, positionY: 20, opacity: "half" } }, { strokeAlign: "middle", fil: "#ff0000" }))).toMatchObject({
		ok: true,
		warnings: [
			'dot: "strokeAlign" takes one of inside, center, outside, not "middle"',
			'dot: this graphic clip has no param "fil", so it does nothing; did you mean "fill"?',
			'dot: this graphic clip has no param "transform.postionX", so it does nothing; did you mean "transform.positionX"?',
			'dot: this graphic clip has no param "positionY", so it does nothing; did you mean "transform.positionY"?',
			'dot: "opacity" takes a number, not "half"',
		],
	});
	expect(run({ op: "set", match: { agentId: "title" }, params: { fontsize: 8, sides: 4 } })[0]).toMatchObject({ ok: true, warnings: [
		'title: this text clip has no param "fontsize", so it does nothing; did you mean "fontSize"?', 'title: this text clip has no param "sides", so it does nothing',
	] });
});

test("nothing is added to the answer when all is right, also for settings the clip stores only once they are set", () => {
	const right = [
		add(shape({ params: { "transform.positionX": 300, opacity: 0.5, "transform.positionZ": 40, "animation.in": "fade", "animation.inDuration": 0.4 } }, { fill: "#ff0000" })),
		run({ op: "set", match: { agentId: "film" }, params: { volume: -6, "shake.intensity": 20 } })[0],
		run({ op: "set", match: { agentId: "title" }, params: { content: "Hi", "background.enabled": true, "animation.out": "typewriter" } })[0],
	];
	for (const result of right) {
		expect(result.ok).toBe(true);
		expect("warnings" in result).toBe(false);
	}
});

test("an added adjustment layer takes its settings in effectParams", () => {
	expect(add({ agent_id: "grade", name: "Grade", start: 0, duration: 2, effect: "blur", params: { intensity: 20 } }, "Grade").error).toContain("an adjustment layer takes its settings in effectParams, not params (grade)");
});
