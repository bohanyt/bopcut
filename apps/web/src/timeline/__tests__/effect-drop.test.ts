import { expect, test } from "bun:test";
import { DragDropController, type DragDropConfig } from "@/timeline/controllers/drag-drop-controller";
import { TimelineDragSource } from "@/timeline/drag-source";
import type { TimelineDragData } from "@/timeline/drag";
import { fixture, getHost, t, video } from "./compound-fixtures";

/** An effect card dragged over a timeline whose only clip covers 0–2 s. */
const effect = (clipsOnly: boolean): TimelineDragData => ({ id: "fx", name: "Effect", type: "effect", effectType: clipsOnly ? "green-screen" : "blur", targetElementTypes: ["video", "image"], clipsOnly });
function setup(dragData: TimelineDragData, more: Partial<DragDropConfig> = {}) {
	const tracks = getHost(fixture()).tracks;
	tracks.main.elements = [video("existing", 0, 2)];
	tracks.overlay = [];
	tracks.audio = [];
	const rect = { left: 0, top: 0, width: 1200, height: 400, right: 1200, bottom: 400 };
	const dragSource = new TimelineDragSource();
	const dataTransfer = { types: [], dropEffect: "", setData() {} } as unknown as DataTransfer;
	const calls: string[] = [];
	let seen = 0;
	dragSource.begin({ dataTransfer, dragData });
	const config: DragDropConfig = {
		dragSource, zoomLevel: 1,
		getContainerEl: () => ({ getBoundingClientRect: () => rect }) as HTMLDivElement, getHeaderEl: () => null,
		getTracksScrollEl: () => ({ scrollLeft: 0, scrollTop: 0, getBoundingClientRect: () => rect }) as HTMLDivElement,
		getActiveProjectFps: () => ({ numerator: 30, denominator: 1 }), startMediaImport: () => null,
		getSceneId: () => "main", getSceneTracks: () => tracks, getCurrentPlayheadTime: () => t(0), getMediaAssets: () => [],
		importMediaFile: async () => null,
		executeCommand: () => { calls.push("track"); },
		insertElement: () => { calls.push("layer"); },
		// As the timeline: a cut at the end of the only clip, for a pointer over it.
		cutAt: ({ track, time }) => (track.id === tracks.main.id && time < t(2) ? { at: t(2), clipId: "existing" } : null),
		addTransition: ({ trackId, elementId, type }) => { calls.push(`${type} into ${elementId} on ${trackId === tracks.main.id ? "main" : trackId} at ${(controller.dropTarget?.xPosition ?? seen) / t(1)}`); },
		addClipEffect: ({ elementId, effectType }) => { calls.push(`${effectType} on ${elementId}`); },
		...more,
	};
	const controller = new DragDropController({ configRef: { current: config } });
	const drop = (clientX: number) => {
		const event = { clientX, clientY: 20, preventDefault() {}, dataTransfer } as unknown as React.DragEvent;
		controller.onDragEnter(event);
		controller.onDragOver(event);
		seen = controller.dropTarget?.xPosition ?? 0;
		const shown = { target: controller.dropTarget !== null, effect: dataTransfer.dropEffect };
		controller.onDrop(event);
		return { ...shown, calls: calls.splice(0) };
	};
	return drop;
}

test("a dragged transition lands at a cut only, and marks it", () => {
	const drop = setup({ id: "whip", name: "Whip", type: "transition", transition: "whip" });
	expect(drop(30)).toEqual({ target: true, effect: "copy", calls: ["whip into existing on main at 2"] });
	expect(drop(900)).toEqual({ target: false, effect: "none", calls: [] });
});

test("an effect that needs a clip's own picture lands on a clip only", () => {
	const drop = setup(effect(true));
	expect(drop(30)).toEqual({ target: true, effect: "copy", calls: ["green-screen on existing"] });
	expect(drop(900)).toEqual({ target: false, effect: "none", calls: [] });
});

test("any other effect dropped off a clip is an adjustment layer, as before", () => {
	const drop = setup(effect(false));
	expect(drop(30).calls).toEqual(["blur on existing"]);
	const off = drop(900);
	expect([off.target, off.effect, off.calls.length]).toEqual([true, "copy", 1]);
});

test("a dropped sticker has its picture's shape, and stays out of a scene opened while that was read", async () => {
	let sceneId = "main";
	const inserted: { type: string; intrinsicWidth?: number; intrinsicHeight?: number }[] = [];
	const drop = setup({ id: "flags:id", name: "Flag", type: "sticker", stickerId: "flags:id" }, {
		getSceneId: () => sceneId,
		executeCommand: (command) => { inserted.push((command as unknown as { commands: { element?: never }[] }).commands[1].element!); },
	});
	const image = globalThis.Image;
	globalThis.Image = class { naturalWidth = 640; naturalHeight = 480; onload = () => {}; set src(_: string) { setTimeout(() => this.onload(), 1); } } as never;
	try {
		drop(900);
		expect(inserted).toEqual([]);
		await Bun.sleep(10);
		expect(inserted).toMatchObject([{ type: "sticker", intrinsicWidth: 640, intrinsicHeight: 480 }]);
		drop(900);
		sceneId = "other";
		await Bun.sleep(10);
		expect(inserted).toHaveLength(1);
	} finally {
		globalThis.Image = image;
	}
});
