import { describe, expect, mock, test } from "bun:test";
import type { SceneTracks, TScene, TimelineElement, VideoElement } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";
import type { AgentElement } from "./elements";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { fillScreenColors } = await import("./key-color-prep");
const { computeAgentDraft } = await import("./draft");
const { buildAgentElement } = await import("./elements");
type Op = Parameters<typeof fillScreenColors>[0]["op"];
type Read = Parameters<typeof fillScreenColors>[0]["read"];

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const clip = (extra: Record<string, unknown> = {}) =>
	({ id: "shot", agentId: "shot", type: "video", name: "shot", mediaId: "m-1", startTime: T(10), duration: T(4), trimStart: T(3), trimEnd: T(3), sourceDuration: T(10), params: {}, ...extra }) as unknown as TimelineElement;
const scenesWith = (element: TimelineElement): TScene[] => [{
	id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
	tracks: { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [element] }, overlay: [], audio: [] } as unknown as SceneTracks,
} as TScene];
const set = (effects: unknown, extra: Record<string, unknown> = {}) => ({ op: "set", match: { agentId: "shot" }, effects, ...extra }) as unknown as Op;
/** Fills in the colors of an op and says what was read. */
async function fill(op: Op, { element = clip(), elements = [], read = async () => "#12b04a" }: { element?: TimelineElement; elements?: AgentElement[]; read?: Read } = {}) {
	const asked: unknown[] = [];
	const scenes = scenesWith(element);
	await fillScreenColors({ op, elements, mediaIdOf: () => "m-new", scenes, rootSceneId: "main", read: (source) => { asked.push(source); return read(source); } });
	return { asked, scenes };
}
const effectsOf = (op: Op) => (op as unknown as { effects: unknown }).effects;

describe("a green screen without a color in a draft", () => {
	test("on a clip of the timeline it takes the screen's color of the clip's own picture, into the clip", async () => {
		const op = set([{ type: "green-screen", params: { softness: 80 } }, { type: "blur" }]);
		const { asked, scenes } = await fill(op);
		expect(asked).toEqual([{ mediaId: "m-1", seconds: 4 }]);
		expect(effectsOf(op)).toEqual([{ type: "green-screen", params: { softness: 80, color: "#12b04a" } }, { type: "blur" }]);
		const out = computeAgentDraft({ scenes, rootSceneId: "main", ops: [op], mediaFor: () => undefined, canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false });
		expect((out.scenes[0].tracks.main.elements[0] as VideoElement).effects?.map(({ type, params }) => [type, params]))
			.toEqual([["green-screen", { color: "#12b04a", similarity: 45, softness: 80, spill: 100, showMask: false }], ["blur", { intensity: 15 }]]);
	});

	test("on a new clip it looks past a fade at its start, and in the middle of a short one", async () => {
		const added = { name: "New", media: "a.mp4", start: 0, duration: 6, trimStart: 2, effects: [{ type: "green-screen" }] } as unknown as AgentElement;
		const short = { name: "Short", media: "b.mp4", start: 6, duration: 0.5, effects: [{ type: "green-screen" }] } as unknown as AgentElement;
		const { asked } = await fill({ op: "add", element: added } as unknown as Op, { elements: [added, short] });
		expect(asked).toEqual([{ mediaId: "m-new", seconds: 3 }, { mediaId: "m-new", seconds: 0.25 }]);
		expect([added.effects, short.effects]).toEqual([[{ type: "green-screen", params: { color: "#12b04a" } }], [{ type: "green-screen", params: { color: "#12b04a" } }]] as never);
	});

	test.each([
		["it names a color", set([{ type: "green-screen", params: { color: "#0000ff" } }]), clip()],
		["it changes one by its id", set([{ id: "k", params: { spill: 50 } }]), clip({ effects: [{ id: "k", type: "green-screen", params: { color: "#ff0000" }, enabled: true }] })],
		["the clip has one, which keeps its color", set([{ type: "green-screen", params: { spill: 50 } }]), clip({ effects: [{ id: "k", type: "green-screen", params: { color: "#ff0000" }, enabled: true }] })],
		["the effect is another one", set([{ type: "blur" }]), clip()],
		["no effects are sent", set(undefined), clip()],
		["the clip is not there", { ...set([{ type: "green-screen" }]), match: { agentId: "gone" } } as unknown as Op, clip()],
		["the clip has no picture", set([{ type: "green-screen" }]), clip({ type: "audio" })],
	])("nothing is read when %s", async (_case, op, element) => {
		const before = structuredClone(effectsOf(op));
		const { asked } = await fill(op, { element });
		expect(asked).toEqual([]);
		expect(effectsOf(op)).toEqual(before);
	});

	test("with replace the new one is a new one, so it looks again", async () => {
		const op = set([{ type: "green-screen" }], { effectsMode: "replace" });
		const { asked } = await fill(op, { element: clip({ effects: [{ id: "k", type: "green-screen", params: { color: "#ff0000" }, enabled: true }] }) });
		expect(asked).toHaveLength(1);
	});

	test.each([
		["cannot be read", async () => { throw new Error("no file"); }],
		["shows no screen", async () => null],
	] as [string, Read][])("a picture that %s leaves the usual green and does not stop the draft", async (_case, read) => {
		const op = set([{ type: "green-screen" }]);
		await fill(op, { read });
		expect(effectsOf(op)).toEqual([{ type: "green-screen" }]);
	});
});

describe("where a green screen goes", () => {
	const run = (op: unknown, element = clip()) => computeAgentDraft({
		scenes: scenesWith(element), rootSceneId: "main", ops: [op] as never, mediaFor: () => undefined,
		canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false,
	});

	test("it is put before the clip's other effects, whatever the order sent", () => {
		const out = run(set([{ type: "green-screen" }]), clip({ effects: [{ id: "b", type: "blur", params: { intensity: 15 }, enabled: true }] }));
		expect((out.scenes[0].tracks.main.elements[0] as VideoElement).effects?.map(({ type }) => type)).toEqual(["green-screen", "blur"]);
	});

	test("a text clip is refused", () => {
		const out = run(set([{ type: "green-screen" }]), clip({ type: "text", params: { content: "Hi" } }));
		expect(out.results[0]).toMatchObject({ ok: false });
		expect(JSON.stringify(out.results[0])).toContain("green-screen works on video and image clips, not text");
	});

	test("so is an adjustment layer, with what to send instead", () => {
		const e = { name: "Key", start: 0, duration: 2, effect: "green-screen" } as AgentElement;
		expect(() => buildAgentElement({ e, trackId: "t", canvas: { width: 1920, height: 1080 }, keyframes: [] } as never))
			.toThrow('green-screen is no adjustment layer: give it to the video or image clip itself, in effects: [{"type":"green-screen"}] (Key)');
	});
});
