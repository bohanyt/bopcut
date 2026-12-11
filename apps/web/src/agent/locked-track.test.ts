import { expect, mock, test } from "bun:test";
import type { SceneTracks, TScene, TimelineElement } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("./draft");

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const card = { id: "card", agentId: "card", type: "text", name: "card", startTime: T(0), duration: T(2), trimStart: T(0), trimEnd: T(0), params: { content: "Old" } } as unknown as TimelineElement;
const scene = {
	id: "root", name: "Main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
	tracks: {
		// The editor's own name; the agent reaches it as "Main".
		main: { id: "t-main", name: "Main Track", type: "video", muted: false, hidden: false, locked: true, elements: [] },
		overlay: [
			{ id: "t-cards", name: "Cards", type: "text", hidden: false, elements: [card] },
			{ id: "t-evidence", name: "Evidence", type: "text", hidden: false, locked: true, elements: [] },
		],
		audio: [],
	} as unknown as SceneTracks,
} as unknown as TScene;
const image = { id: "m-img", type: "image", width: 1920, height: 1080 };
const run = (op: Record<string, unknown>) => computeAgentDraft({
	scenes: [scene], rootSceneId: "root", ops: [op as never], canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false,
	mediaFor: (e) => (e.mediaId === "m-img" ? image : undefined) as never,
});

test("an agent's clip never lands on a locked track reached by alias or by a replace", () => {
	const added = run({ op: "add", track: { name: "Main" }, element: { agent_id: "img", name: "img", mediaId: "m-img", start: 0, duration: 2 } });
	expect(added.results[0]).toMatchObject({ ok: false, error: expect.stringContaining("locked: track Main Track") });
	const replaced = run({ op: "replace", match: { agentId: "card" }, track: { name: "Evidence" }, element: { text: "New", start: 0, duration: 2 } });
	expect(replaced.results[0]).toMatchObject({ ok: false, error: expect.stringContaining("locked: track Evidence") });
	expect(added.scenes[0].tracks.main.elements).toEqual([]);
	expect(replaced.scenes[0].tracks.overlay.map((track) => track.elements.map(({ id }) => id))).toEqual([["card"], []]);
});

test("a transition flash goes on a new track above the cut, not the locked flash track there", () => {
	const video = (id: string, start: number) => ({ id, agentId: id, type: "video", mediaId: `m-${id}`, name: id, startTime: T(start), duration: T(2), trimStart: T(0), trimEnd: T(0), sourceDuration: T(2), params: {} });
	const cut = {
		...scene,
		tracks: {
			main: { id: "t-main", name: "Main Track", type: "video", muted: false, hidden: false, elements: [video("A", 0), video("B", 2)] },
			overlay: [{ id: "t-flash", name: "Transition flashes", type: "graphic", hidden: false, locked: true, elements: [] }],
			audio: [],
		},
	} as unknown as TScene;
	const out = computeAgentDraft({
		scenes: [cut], rootSceneId: "root", ops: [{ op: "transition", match: { agentId: "B" }, type: "flash" } as never],
		canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false, mediaFor: () => undefined,
	});
	expect(out.results[0]).toMatchObject({ ok: true });
	const overlay = out.scenes[0].tracks.overlay;
	expect(overlay.find((track) => track.id === "t-flash")?.elements).toEqual([]);
	expect(overlay.filter((track) => track.name === "Transition flashes").flatMap((track): TimelineElement[] => track.elements)).toHaveLength(1);
});
