import { expect, mock, test } from "bun:test";
import type { TimelineElement } from "@/timeline";
import { audio, scene, t, video } from "@/timeline/__tests__/compound-fixtures";
import type { DraftOp } from "./draft";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("./draft");
const { afterDraftChecks } = await import("./after-draft-checks");

const canvas = { width: 1280, height: 720 };
const clip = (id: string, start: number, duration: number) => ({ ...video(id, start, duration), agentId: id, sourceDuration: t(20), trimEnd: t(20 - duration) }) as unknown as TimelineElement;
const before = scene("main", {
	main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [clip("one", 0, 5), clip("two", 5, 5)] },
	overlay: [],
	audio: [{ id: "t-music", name: "Music", type: "audio", muted: false, elements: [{ ...audio("song", 0, 10), agentId: "song" }] }],
} as never);
/** A file of 4 seconds for every element that names one, and one already in the project. */
const draft = (ops: object[]) => computeAgentDraft({
	scenes: [before], rootSceneId: "main", ops: ops as DraftOp[], canvas, fps: { numerator: 30, denominator: 1 }, ripple: false,
	mediaFor: (element) => (element.asset || element.mediaId ? { id: "file", type: element.name === "Sound" ? "audio" : "video", width: 1280, height: 720, duration: 4 } : undefined),
	wordsOf: () => [{ text: "again", start: 1, end: 1.4 }],
});
const checks = (ops: object[]) => {
	const { scenes, results } = draft(ops);
	expect(results.map(({ error }) => error)).toEqual(ops.map(() => undefined));
	return afterDraftChecks({ before: { root: before, scenes: [before] }, after: { root: scenes[0], scenes }, assets: [], canvas, fps: 30 }).filter((line) => line.includes("lie over each other"));
};
const add = (element: object, track: object = { name: "Main" }) => ({ op: "add", track, element: { agent_id: "b", name: "B", asset: { path: "b.mp4", type: "video", name: "B" }, start: 10, ...element } });

test("a clip made longer onto its neighbour is told, with the ops that undo it (L068)", () => {
	expect(checks([{ op: "set", match: { agentId: "one" }, duration: 8 }])).toEqual([
		'{agentId: "one"} and {agentId: "two"} lie over each other on the track Main from 5 s to 8 s: one hides the other, and both are heard: '
		+ 'send {"op":"set","match":{"agentId":"one"},"duration":5} to end it there, or {"op":"set","match":{"agentId":"two"},"start":8} to start it after the first, or put one of them on another track.',
	]);
	// Moving clips one after another passes through an overlap, and ends without one.
	expect(checks([{ op: "set", match: { agentId: "one" }, duration: 8 }, { op: "set", match: { agentId: "two" }, start: 8 }])).toEqual([]);
	expect(checks([{ op: "set", match: { agentId: "one" }, duration: 3 }])).toEqual([]);
});

test("a clip longer than its file is told, one that starts after its end is refused (L069)", () => {
	const [long] = draft([add({ duration: 10 })]).results;
	expect(long).toMatchObject({ ok: true, warnings: [expect.stringContaining('its file has only 4 s from there: after that its last picture stands still. Unless that is meant, send {"op":"set","match":{"agentId":"b"},"duration":4}')] });
	expect(draft([add({ duration: 3, trimStart: 2, name: "Sound" }, { name: "SFX", type: "audio" })]).results[0].warnings?.join()).toContain("only 2 s from there: after that it is silent");
	// At double speed the file lasts half as long.
	expect(draft([add({ duration: 3, speed: 2 })]).results[0].warnings?.join()).toContain("has only 2 s from there");
	// The length of a clip that is replaced goes to a file that may not have it.
	expect(draft([{ op: "replace", match: { agentId: "two" }, element: { name: "New", asset: { path: "b.mp4", type: "video", name: "B" } } }]).results[0].warnings?.join()).toContain('"duration":4}');
	expect(draft([add({ duration: 4 })]).results[0].warnings).toBeUndefined();
	expect(draft([add({ trimStart: 1 })]).results[0].warnings).toBeUndefined();
	expect(draft([add({ trimStart: 4 })]).results[0].error).toContain("trimStart 4 s is past the end of the file, which lasts 4 s");
});

test("seconds sent as text are refused, not left out (L070)", () => {
	expect(draft([add({ duration: "3" })]).results[0].error).toBe('duration is a number of seconds, such as 3 or 2.5, not "3" (b)');
	expect(draft([add({ start: "10" })]).results[0].error).toContain("start is a number of seconds");
	expect(draft([{ op: "set", match: { agentId: "one" }, trimStart: "2" }]).results[0].error).toContain("trimStart is a number of seconds");
});

test("cut and animate refuse what they do not take: a cut meant for one clip does not cut every track (L071)", () => {
	const { results, scenes } = draft([{ op: "cut", match: { agentId: "song" }, start: 2, end: 4 }]);
	expect(results[0].error).toContain("cut: unknown field match; it takes start and end, and takes that time out of every track. For one clip: set with its duration or trimStart, or delete");
	expect(scenes[0].tracks.main.elements).toHaveLength(2);
	expect(draft([{ op: "animate", match: { agentId: "one" }, in: "fade", duration: 1 }]).results[0].error).toContain("animate: unknown field duration; it takes match, in and out");
	expect(draft([{ op: "animate", match: { agentId: "one" }, in: { type: "fade", duration: 1 } }]).results[0].ok).toBe(true);
});
