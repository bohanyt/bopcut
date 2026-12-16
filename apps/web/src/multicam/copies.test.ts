// Copies of the pieces of a multicam clip: on the same timeline they stay pieces of it, elsewhere they get their own.
import { afterEach, describe, expect, mock, test } from "bun:test";
import type { CompoundElement, TScene, TimelineElement } from "@/timeline";
import { t } from "@/timeline/__tests__/compound-fixtures";
import { cutInto, FPS, multicam } from "./__tests__/multicam-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { anglesIn } = await import("@/agent/angles-server");
const { computeAgentDraft } = await import("@/agent/draft");
const { ElementsClipboardHandler } = await import("@/clipboard/handlers/elements");
const { DuplicateElementsCommand } = await import("@/commands/timeline");
const { buildDefaultScene } = await import("@/timeline/scenes");
const { angleOf } = await import("./angles");
const { renamedTrack } = await import("./edit");

afterEach(() => EditorCore.reset());

/** Host until 10 s, then Guest; and a second, empty timeline. */
function open() {
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes: TScene[] = [...cutInto(multicam().scenes, [[0, 10, 1], [10, 40, 2]]), { ...buildDefaultScene({ name: "Short", isMain: false }), id: "short" }];
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main",
		settings: { fps: FPS, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000" } },
	} as never });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	editor.media.setAssets({ assets: ["media-cam-1", "media-cam-2", "media-mic"].map((id) => ({ id, name: id, type: "video", file: new File([], id) })) as never });
	const pieces = () => { const { overlay, main } = editor.scenes.getActiveScene().tracks; return [...overlay, main].flatMap((track) => (track.elements as TimelineElement[]).filter((element): element is CompoundElement => element.type === "compound").map((element) => ({ ref: { trackId: track.id, elementId: element.id }, element }))); };
	const contents = () => editor.scenes.getScenes().filter((scene) => scene.multicam);
	const refs = (...ids: string[]) => ids.map((elementId) => ({ trackId: "t-main", elementId }));
	const copy = (...ids: string[]) => ElementsClipboardHandler.copy({ editor, selectedElements: refs(...ids), selectedKeyframes: [] })!;
	const paste = (entry: ReturnType<typeof copy>, seconds: number) => {
		const was = new Set(pieces().map(({ element }) => element.id));
		editor.command.execute({ command: ElementsClipboardHandler.paste({ entry, context: { editor, time: t(seconds) } as never })! });
		return pieces().filter(({ element }) => !was.has(element.id)).map(({ element }) => element);
	};
	return { editor, pieces, contents, refs, copy, paste };
}

describe("a piece pasted on the same timeline", () => {
	test("shows its angle of the same clip, follows a later repair, and is one Undo step", () => {
		const { editor, contents, copy, paste } = open();
		const [content] = contents();
		const entry = copy("piece-2");
		const [pasted] = paste(entry, 70);
		expect(contents()).toEqual([content]);
		expect(pasted).toMatchObject({ sceneId: content.id, angle: "angle-2", startTime: t(70), name: "Episode" });
		editor.timeline.changeMulticam({ sceneId: content.id, change: (scene) => renamedTrack(scene, "angle-2", "Budi") });
		expect(angleOf(contents()[0], pasted)!.track.name).toBe("Budi");
		// Copied before the repair and pasted after it: the repaired one shows.
		const [later] = paste(entry, 140);
		expect(angleOf(contents()[0], later)!.track.name).toBe("Budi");
		editor.command.undo();
		expect(contents()).toHaveLength(1);
		editor.command.redo();
		expect(contents()).toHaveLength(1);
	});

	test("keeps its own copy when no piece of the clip is left, or its angle is gone", () => {
		const { editor, contents, refs, copy, paste } = open();
		const entry = copy("piece-2");
		const before = contents()[0];
		editor.timeline.changeMulticam({ sceneId: before.id, change: (scene) => ({ ...scene, multicam: { angles: ["angle-1"] } }) });
		const [own] = paste(entry, 70);
		expect(own.sceneId).not.toBe(before.id);
		expect(angleOf(contents().find(({ id }) => id === own.sceneId)!, own)).toMatchObject({ number: 2, track: { name: "Guest" } });

		EditorCore.reset();
		const again = open();
		const cut = again.copy("piece-2");
		again.editor.timeline.deleteElements({ elements: refs("piece-2", again.pieces()[0].element.id) });
		const [alone] = again.paste(cut, 0);
		expect(angleOf(again.contents().find(({ id }) => id === alone.sceneId)!, alone)!.track.name).toBe("Guest");
		expect(alone.sceneId).not.toBe(before.id);
	});
});

test("an agent reads a copy with the rest of its track, and its cuts sent back change nothing", () => {
	const { editor, copy, paste } = open();
	// Right after the end, where it does not go on from what is before it.
	paste(copy("piece-2"), 40);
	const scenes = editor.scenes.getScenes();
	const [{ match, cuts }, ...others] = anglesIn(scenes);
	expect(others).toEqual([]);
	expect(cuts).toEqual([[0, 1], [10, 2]]);
	const run = (list: [number, number][]) => computeAgentDraft({ scenes, rootSceneId: "main", ops: [{ op: "angles", match, cuts: list }] as never, mediaFor: () => undefined, canvas: { width: 1920, height: 1080 }, fps: FPS, ripple: false });
	const same = run(cuts!);
	expect(same.results[0].ok).toBe(true);
	expect(same.scenes.find(({ id }) => id === "main")!.tracks).toEqual(scenes.find(({ id }) => id === "main")!.tracks);
	// The copy can show another angle than what it was copied from.
	const changed = run([...cuts!, [42, 1]]).scenes.find(({ id }) => id === "main")!.tracks.main.elements as TimelineElement[] as CompoundElement[];
	expect(changed.map(({ startTime, angle }) => [startTime / t(1), angle])).toEqual([[0, "angle-1"], [10, "angle-2"], [40, "angle-2"], [42, "angle-1"]]);
});

test("a piece pasted on another timeline has its own content, for a crop of its own", () => {
	const { editor, contents, copy, paste } = open();
	const entry = copy("piece-2");
	const [{ id }] = contents();
	editor.scenes.setScenes({ scenes: editor.scenes.getScenes(), activeSceneId: "short" });
	const [there] = paste(entry, 0);
	expect(there.sceneId).not.toBe(id);
	expect(contents()).toHaveLength(2);
	expect(angleOf(contents().find((scene) => scene.id === there.sceneId)!, there)!.number).toBe(2);
});

test("a duplicated piece is another piece of the clip, with the clip's name", () => {
	const { editor, pieces, contents, refs } = open();
	const { name } = pieces()[0].element;
	editor.command.execute({ command: new DuplicateElementsCommand({ elements: refs("piece-2") }) });
	expect(contents()).toHaveLength(1);
	expect(pieces().map(({ element }) => [element.name, element.sceneId, element.angle])).toEqual([[name, contents()[0].id, "angle-2"], [name, contents()[0].id, "angle-1"], [name, contents()[0].id, "angle-2"]]);
});
