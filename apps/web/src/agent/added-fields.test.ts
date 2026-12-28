import { expect, mock, test } from "bun:test";
import type { TScene } from "@/timeline";
import { fixture, scene, text, video } from "@/timeline/__tests__/compound-fixtures";
import { heldFrom, heldShort, heldText } from "@/rendering/held";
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

test("a kept hand-held movement stays when it is left out or sent back by its short name, and another clip can take it", () => {
	const curve = heldText({ ...heldFrom(20, Array.from({ length: 40 }, (_, i) => ({ turn: Math.sin((Math.PI * i) / 20), up: 0, roll: 0, near: 0 }))), from: { name: "walk.mp4", at: 0 } }), short = heldShort(curve);
	const draft = (...ops: unknown[]) => {
		const { scenes: list, results } = computeAgentDraft({
			scenes: project(), rootSceneId: "main", ops: [{ op: "set", match: { agentId: "film" }, params: { "held.like": "video", "held.curve": curve, "held.strength": 0.8 } }, ...ops] as DraftOp[],
			mediaFor: () => undefined, canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false,
		}) as unknown as { scenes: TScene[]; results: { ok: boolean; error?: string }[] };
		const of = (agentId: string) => list[0].tracks.overlay.flatMap((track) => track.elements as { agentId?: string; params: Record<string, unknown> }[]).find((each) => each.agentId === agentId)?.params;
		return { film: of("film"), title: of("title"), dot: of("dot"), last: results.at(-1)! };
	};
	expect(draft({ op: "set", match: { agentId: "film" }, params: { "held.strength": 1.5 } }).film).toMatchObject({ "held.curve": curve, "held.strength": 1.5 });
	expect(draft({ op: "set", match: { agentId: "film" }, params: { "held.like": "video", "held.curve": short, opacity: 0.5 } }).film).toMatchObject({ "held.curve": curve, "held.strength": 0.8, opacity: 0.5 });
	expect(draft({ op: "set", match: { agentId: "title" }, held: `${short}, strength 0.5` }).title).toMatchObject({ "held.like": "video", "held.curve": curve, "held.strength": 0.5 });
	expect(draft({ op: "add", track: { name: "Shapes" }, element: shape({ held: { curve: short } }) }).dot).toMatchObject({ "held.like": "video", "held.curve": curve });
	const unknown = draft({ op: "set", match: { agentId: "title" }, held: { curve: "other.mp4 from 0 s #0000000" } });
	expect(unknown.last).toMatchObject({ ok: false });
	expect(unknown.last.error).toContain('no clip here has the movement "other.mp4 from 0 s #0000000"');
});

test("held: false takes the measured movement off whole: its curve, its strength and where it starts", () => {
	const curve = heldText({ ...heldFrom(20, Array.from({ length: 40 }, (_, i) => ({ turn: Math.sin((Math.PI * i) / 20), up: 0, roll: 0, near: 0 }))), from: { name: "walk.mp4", at: 0 } });
	const moved = { "held.like": "video", "held.curve": curve, "held.strength": 0.8, "held.smooth": 0.2, "held.start": 1, opacity: 0.5 };
	const off = (op: Record<string, unknown>, clip: Record<string, unknown> = {}) => {
		const scenes = project(), film = scenes[0].tracks.overlay[1].elements[0];
		Object.assign(film, { params: moved, ...clip });
		const { scenes: list, results } = computeAgentDraft({
			scenes, rootSceneId: "main", ops: [{ op: "set", match: { agentId: "film" }, ...op }] as unknown as DraftOp[], mediaFor: () => undefined, canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false,
		}) as unknown as { scenes: TScene[]; results: { ok: boolean }[] };
		expect(results[0]).toMatchObject({ ok: true });
		// What the draft was given stays whole: Undo goes back to it.
		expect(film.params).toEqual(moved as never);
		return list[0].tracks.overlay[1].elements[0].params as Record<string, unknown>;
	};
	expect(off({ held: false })).toEqual({ "held.like": "none", opacity: 0.5 });
	expect(off({ params: { "held.like": "none", "held.strength": 0.4 } })).toEqual({ "held.like": "none", "held.strength": 0.4, opacity: 0.5 });
	// Another movement by name takes the curve off as well, and a change of its strength leaves it.
	expect(off({ held: "walk" })).toMatchObject({ "held.like": "walk", "held.curve": "" });
	expect(off({ params: { "held.strength": 0.4 } })).toEqual({ ...moved, "held.strength": 0.4 });
	// A movement the person chose stays whole for an agent that keeps what is theirs.
	expect(off({ held: false, onConflict: "keep" }, { humanFields: ["params.held.like", "params.held.curve"] })).toEqual(moved);
});

test("a new clip does not carry the settings of a movement it does not have", () => {
	const { scenes: list } = computeAgentDraft({
		scenes: project(), rootSceneId: "main", ops: [{ op: "add", track: { name: "Shapes" }, element: shape() }, { op: "compound", agent_id: "scene", name: "Scene", start: 5, duration: 2, elements: [{ track: { name: "Shapes" }, ...shape({ agent_id: "in" }) }] }] as unknown as DraftOp[],
		mediaFor: () => undefined, canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false,
	}) as unknown as { scenes: TScene[] };
	expect(JSON.stringify(list)).toContain('"shake.intensity"');
	expect(JSON.stringify(list)).not.toContain('"held.');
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
