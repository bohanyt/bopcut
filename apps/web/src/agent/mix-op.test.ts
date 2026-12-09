import { describe, expect, mock, test } from "bun:test";
import type { CompoundElement, TScene, TimelineElement } from "@/timeline";
import { allElements, allTracks, fixture } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("./draft");

const TALL = { width: 1080, height: 1920 };
const run = (scenes: TScene[], ops: any[], rootSceneId = "main") =>
	computeAgentDraft({ scenes, rootSceneId, ops, mediaFor: () => undefined, canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false });
const elementsOf = (scene: TScene): TimelineElement[] => allElements(allTracks(scene.tracks));
const byName = (scenes: TScene[], name: string) => scenes.find((scene) => scene.name === name) as TScene;

/** The fixture's clips carry agentIds, the title and box are grouped, and main has a note. */
function project(): TScene[] {
	const [main] = fixture();
	const named = (element: TimelineElement) => ({ ...element, agentId: `a-${element.id}` }) as TimelineElement;
	const tracks = {
		overlay: main.tracks.overlay.map((track) => ({ ...track, elements: track.elements.map(named) })),
		main: { ...main.tracks.main, elements: main.tracks.main.elements.map(named) },
		audio: main.tracks.audio.map((track) => ({ ...track, elements: track.elements.map(named) })),
	} as TScene["tracks"];
	const grouped = run([{ ...main, tracks }], [{ op: "group", agent_id: "lower-third", match: [{ agentId: "a-title" }, { agentId: "a-box" }] }]);
	expect(grouped.results[0]).toMatchObject({ ok: true });
	const noted = run(grouped.scenes, [{ op: "note", text: "check the intro", start: 1 }]);
	return noted.scenes;
}

describe("the mix op makes a Mix from a cut (#1240)", () => {
	const before = project();
	const made = run(before, [{ op: "mix", name: "Short", width: TALL.width, height: TALL.height }]);
	const short = byName(made.scenes, "Short");
	const main = made.scenes.find((scene) => scene.id === "main") as TScene;

	test("a copy with its own frame, new ids and the same agentIds; notes stay behind", () => {
		expect(made.results[0]).toMatchObject({ ok: true, op: "mix", name: "Short", from: "main", canvas: TALL, sceneId: short.id });
		expect(short).toMatchObject({ isMain: false, canvasSize: TALL, bookmarks: [] });
		expect(main.bookmarks).toHaveLength(1);
		const copies = elementsOf(short), originals = elementsOf(main);
		expect(copies.map((element) => element.agentId).sort()).toEqual(originals.map((element) => element.agentId).sort());
		expect(copies.some((element) => originals.some((original) => original.id === element.id))).toBe(false);
		const trackIds = new Set(allTracks(main.tracks).map((track) => track.id));
		expect(allTracks(short.tracks).some((track) => trackIds.has(track.id))).toBe(false);
	});

	test("a compound clip gets its own content, so editing the copy leaves the main cut as it was", () => {
		const group = elementsOf(short).find((element) => element.type === "compound") as CompoundElement;
		const original = elementsOf(main).find((element) => element.type === "compound") as CompoundElement;
		expect(group.agentId).toBe("lower-third");
		expect(group.sceneId).not.toBe(original.sceneId);
		const content = made.scenes.find((scene) => scene.id === group.sceneId) as TScene;
		expect(content.kind).toBe("compound");
		// Ungroup puts the content back on the Short's tracks, never on the main cut's.
		const mainTracks = new Set(allTracks(main.tracks).map((track) => track.id));
		const origin = content.compoundOrigin!;
		expect([...origin.hostTrackOrder, ...Object.values(origin.trackSources)].some((id) => mainTracks.has(id))).toBe(false);
		expect(origin.hostTrackOrder.some((id) => allTracks(short.tracks).some((track) => track.id === id))).toBe(true);

		const edited = run(made.scenes, [{ op: "set", match: { agentId: "a-bg" }, params: { opacity: 0.25 } }], short.id);
		expect(edited.results[0]).toMatchObject({ ok: true });
		const after = (id: string) => elementsOf(edited.scenes.find((scene) => scene.id === id) as TScene).find((element) => element.agentId === "a-bg");
		expect(after(short.id)?.params.opacity).toBe(0.25);
		expect(after("main")?.params.opacity).not.toBe(0.25);
	});

	test("a copy of another Mix by name keeps its frame; an empty Mix has only a main track", () => {
		const again = run(made.scenes, [{ op: "mix", name: "Short B", from: "Short" }, { op: "mix", name: "Blank", empty: true }]);
		expect(again.results.map((result) => result.ok)).toEqual([true, true]);
		expect(byName(again.scenes, "Short B").canvasSize).toEqual(TALL);
		const blank = byName(again.scenes, "Blank");
		expect(elementsOf(blank)).toHaveLength(0);
		expect("canvasSize" in blank).toBe(false);
	});

	test("names, sources and frames are checked", () => {
		const bad = run(made.scenes, [
			{ op: "mix", name: "Short" },
			{ op: "mix", name: "  " },
			{ op: "mix", name: "Wide", width: 1920 },
			{ op: "mix", name: "Huge", width: 9000, height: 1080 },
			{ op: "mix", name: "Odd", from: "nowhere" },
		]);
		expect(bad.results.map((result) => result.ok)).toEqual([false, false, false, false, false]);
		expect(bad.results[0].error).toContain('a scene is already named "Short"');
		expect(bad.results[1].error).toContain("mix needs a name");
		expect(bad.results[2].error).toContain("width and height must be whole pixels");
		expect(bad.results[3].error).toContain("2 to 8192");
		expect(bad.results[4].error).toContain("from: no scene nowhere");
		expect(bad.scenes).toBe(made.scenes);
	});
});
