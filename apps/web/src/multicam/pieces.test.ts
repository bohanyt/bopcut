// What the rest of the editor does with the angle a piece shows: the picture, exports, trims, transitions,
// copies, saving, and the pictures that are kept.
import { afterEach, describe, expect, mock, test } from "bun:test";
import type { CompoundElement, SceneTracks, TScene, TimelineElement } from "@/timeline";
import { getHost, t } from "@/timeline/__tests__/compound-fixtures";
import { CLIPS, cutInto, FPS, multicam, pieceOf, recordings } from "./__tests__/multicam-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { computeAgentDraft } = await import("@/agent/draft");
const { removedMedia } = await import("@/agent/frames");
const { visibleRangeElements } = await import("@/agent/range-view-project");
const { buildScene, collectVisibleMedia, pictureSpans } = await import("@/services/renderer/scene-builder");
const { firstFrameElements } = await import("@/project/thumbnail-key");
const { CURRENT_PROJECT_VERSION, MULTICAM_PROJECT_VERSION, storedVersion } = await import("@/services/storage/migrations/version");
const { scenesFromStored, scenesToStored } = await import("@/sync/stored-scenes");
const { getCompoundThumbnailKey } = await import("@/timeline/compound-thumbnails");
const { startFineTrim } = await import("@/timeline/fine-trim");
const { recordHumanTrackEdit } = await import("@/timeline/human-fields");
const { copyMix } = await import("@/timeline/mixes");
const { cutRange } = await import("@/timeline/range-cut");
const { transitionRoom } = await import("@/timeline/transition-link");
const { angleOf } = await import("./angles");
const { withAngle } = await import("./edit");

afterEach(() => EditorCore.reset());
const S = t(1);
/** Host for 10 s, Guest for 40 s, Host until 60 s. */
const cut = () => cutInto(multicam().scenes, [[0, 10, 1], [10, 50, 2], [50, 60, 1]]);
const main = (scenes: TScene[]) => getHost(scenes).tracks.main.elements as TimelineElement[] as CompoundElement[];
const window = (scenes: TScene[], duration = t(60)) => ({ tracks: getHost(scenes).tracks, scenes, duration });
const contentOf = (scenes: TScene[]) => scenes.find(({ id }) => id === pieceOf(scenes).sceneId)!;

describe("the picture", () => {
	test("an export needs the media of the angles that show, and only while they do", () => {
		const media = (scenes: TScene[], duration?: number) => collectVisibleMedia(window(scenes, duration as never)).map(({ mediaId }) => mediaId);
		expect(media(cut())).toEqual(["media-cam-1", "media-cam-2", "media-cam-1"]);
		expect(media(cut(), t(10))).toEqual(["media-cam-1"]);
		expect(media(cutInto(multicam().scenes, [[10, 50, 2]]))).toEqual(["media-cam-2"]);
	});

	test("where the angle was not recorded no picture is expected to show", () => {
		const spans = pictureSpans(window(cutInto(multicam().scenes, [[0, 10, 1], [10, 60, 2]])));
		expect(spans.map(([from, to]) => [from / S, to / S])).toEqual([[0, 10], [10, 54.5]]);
	});

	test("each piece draws its own angle", () => {
		const scenes = cut();
		const root = buildScene({ tracks: getHost(scenes).tracks, scenes, mediaAssets: ["cam-1", "cam-2"].map((name) => ({ id: `media-${name}`, name, type: "video", file: new File([], `${name}.mp4`), url: "blob:x" })) as never, duration: t(60), canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000000" } });
		const drawn: string[][] = [];
		const walk = (node: { children?: unknown[]; params?: Record<string, unknown> }, into: string[]): void => {
			if (typeof node.params?.mediaId === "string") into.push(node.params.mediaId);
			const content = node.params?.content as { children?: unknown[] } | undefined;
			if (content) { const inside: string[] = []; drawn.push(inside); walk(content as never, inside); }
			for (const child of node.children ?? []) walk(child as never, into);
		};
		walk(root as never, []);
		expect(drawn).toEqual([["media-cam-1"], ["media-cam-2"], ["media-cam-1"]]);
	});

	test("the project's picture, what an agent sees, and missing media follow the angle", () => {
		const second = cutInto(multicam().scenes, [[5, 50, 2]]).map((scene) => (scene.id === "main" ? { ...scene, tracks: { ...scene.tracks, main: { ...scene.tracks.main, elements: main([scene]).map((piece) => ({ ...piece, startTime: t(0) })) } } } : scene));
		expect(firstFrameElements(second, "main").map(({ name }) => name)).toEqual(["Episode", "Guest.mp4"]);
		const seen = [...visibleRangeElements(getHost(second), second, { from: 0, to: 45, rows: 4 })].filter(({ element }) => element.type === "video").map(({ element }) => element.name);
		expect(seen).toEqual(["Guest.mp4"]);
		const editor = EditorCore.getInstance();
		editor.save.stop();
		expect(removedMedia({ scenes: cut(), rootSceneId: "main" } as never)).toEqual(["media-cam-1", "media-cam-2"]);
		expect(removedMedia({ scenes: second, rootSceneId: "main" } as never)).toEqual(["media-cam-2"]);
	});

	test("the strip of a piece is kept per angle and order of the angles", () => {
		const scenes = cut();
		const mediaAssets = {};
		const key = (element: CompoundElement, of = scenes) => getCompoundThumbnailKey({ element, scenes: of, canvasSize: { width: 1920, height: 1080 }, background: null, mediaAssets });
		const [piece] = main(scenes);
		expect(key(piece)).toBe(key({ ...piece }));
		expect(key({ ...piece, angle: "angle-2" })).not.toBe(key(piece));
		const { angle: _angle, ...unnamed } = piece;
		expect(key(unnamed, scenes.map((scene) => (scene.multicam ? { ...scene, multicam: { angles: ["angle-2", "angle-1"] } } : scene)))).not.toBe(key(unnamed));
	});
});

describe("edits", () => {
	test("a roll stops where the shown angle's recording does, not where the longest one does", () => {
		const scenes = cut();
		const roll = (of: readonly TScene[]) => startFineTrim({ tracks: getHost(scenes).tracks, scenes: of, kind: "roll", ref: { trackId: "t-main", elementId: "piece-3" }, fps: FPS });
		const trim = roll(scenes);
		if ("refused" in trim) throw new Error(trim.refused);
		// Guest ends at 54.5 s, the cut is at 50 s.
		expect(trim.at(10_000)).toMatchObject({ frames: 135, limit: { reason: "recording", elementId: "piece-2" } });
		// Guest starts at 4.5 s, so the cut at 10 s goes back as far as that.
		const first = startFineTrim({ tracks: getHost(scenes).tracks, scenes, kind: "roll", ref: { trackId: "t-main", elementId: "piece-2" }, fps: FPS });
		if ("refused" in first) throw new Error(first.refused);
		expect(first.at(-10_000)).toMatchObject({ frames: -165, limit: { reason: "recording", elementId: "piece-2" } });
	});

	test("a crossfade goes on showing the angle of the piece before it, also after that one changes", () => {
		const scenes = cut();
		const out = computeAgentDraft({ scenes, rootSceneId: "main", ops: [{ op: "transition", match: { id: "piece-3" }, type: "crossfade", duration: 1 }], mediaFor: () => undefined, canvas: { width: 1920, height: 1080 }, fps: FPS, ripple: false });
		expect(out.results[0]).toMatchObject({ ok: true });
		const part = (tracks: SceneTracks) => tracks.overlay.flatMap((track) => track.elements as TimelineElement[]).find(({ transitionOf }) => transitionOf === "piece-3") as CompoundElement;
		const { tracks } = getHost(out.scenes);
		expect(part(tracks).angle).toBe("angle-2");
		expect(part(withAngle({ tracks, scenes: out.scenes, refs: [{ trackId: "t-main", elementId: "piece-2" }], number: 1 })).angle).toBe("angle-1");
		// It is as long as the angle has recording left.
		const late = cutInto(multicam().scenes, [[0, 54, 2], [54, 60, 1]]);
		expect(transitionRoom({ tracks: getHost(late).tracks, scenes: late, elementId: "piece-2", fps: FPS })?.continuation).toBe(0.5);
	});

	test("a range cut out of a piece leaves both parts on its angle", () => {
		const scenes = cut();
		let next = 0;
		const { tracks } = cutRange({ tracks: getHost(scenes).tracks, start: t(20), end: t(30), newId: () => `new-${++next}` } as never);
		const shown = (tracks.main.elements as CompoundElement[]).map((piece) => [piece.startTime / S, piece.duration / S, angleOf(contentOf(scenes), piece)?.number]);
		expect(shown).toEqual([[0, 10, 1], [10, 10, 2], [20, 20, 2], [40, 10, 1]]);
		// Cut as often as the camera changes, it keeps its name.
		expect(new Set(tracks.main.elements.map(({ name }) => name))).toEqual(new Set(["Episode"]));
	});

	test("the angle a person chooses for an agent's piece is marked as theirs", () => {
		const scenes = cutInto(multicam().scenes, [[0, 10, 1], [10, 20, 2]]).map((scene) => (scene.id === "main" ? { ...scene, tracks: { ...scene.tracks, main: { ...scene.tracks.main, elements: main([scene]).map((piece) => ({ ...piece, agentId: piece.id })) } } } : scene));
		const before = getHost(scenes).tracks;
		const after = recordHumanTrackEdit(before, withAngle({ tracks: before, scenes, refs: [{ trackId: "t-main", elementId: "piece-2" }], number: 1 }));
		expect((after.main.elements as TimelineElement[]).map(({ humanFields }) => humanFields)).toEqual([undefined, ["angle"]]);
	});

	test("a new Mix has its own copy, showing the same angles", () => {
		const scenes = cut();
		const { mix, nested } = copyMix({ scenes, source: getHost(scenes), name: "Short" });
		const pieces = mix.tracks.main.elements as CompoundElement[];
		expect(pieces[0].sceneId).not.toBe(pieceOf(scenes).sceneId);
		expect(pieces.map((piece) => angleOf(nested.find(({ id }) => id === piece.sceneId)!, piece)?.number)).toEqual([1, 2, 1]);
	});
});

describe("saving", () => {
	test("angles and what the pieces show come back as they were", () => {
		const scenes = cut();
		const back = scenesFromStored(JSON.parse(JSON.stringify(scenesToStored(scenes))));
		expect(contentOf(back).multicam).toEqual({ angles: ["angle-1", "angle-2"] });
		expect(main(back).map(({ angle }) => angle)).toEqual(["angle-1", "angle-2", "angle-1"]);
	});

	test("only a project with a multicam clip needs this version of bopcut", () => {
		expect(storedVersion(CURRENT_PROJECT_VERSION, cut())).toBe(MULTICAM_PROJECT_VERSION);
		expect(storedVersion(CURRENT_PROJECT_VERSION, recordings())).toBe(CURRENT_PROJECT_VERSION);
		// Its last one was made normal clips again.
		expect(storedVersion(MULTICAM_PROJECT_VERSION, recordings())).toBe(CURRENT_PROJECT_VERSION);
		expect(CLIPS).toHaveLength(3);
	});
});
