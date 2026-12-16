import { expect, test } from "bun:test";
import { DragDropController, type DragDropConfig } from "@/timeline/controllers/drag-drop-controller";
import { TimelineDragSource } from "@/timeline/drag-source";
import { fixture, getHost, t, video } from "./compound-fixtures";

/** An effect card dragged over a timeline whose only clip covers 0–2 s. */
function setup(clipsOnly: boolean) {
	const tracks = getHost(fixture()).tracks;
	tracks.main.elements = [video("existing", 0, 2)];
	tracks.overlay = [];
	tracks.audio = [];
	const rect = { left: 0, top: 0, width: 1200, height: 400, right: 1200, bottom: 400 };
	const dragSource = new TimelineDragSource();
	const dataTransfer = { types: [], dropEffect: "", setData() {} } as unknown as DataTransfer;
	const calls: string[] = [];
	dragSource.begin({ dataTransfer, dragData: { id: "fx", name: "Effect", type: "effect", effectType: clipsOnly ? "green-screen" : "blur", targetElementTypes: ["video", "image"], clipsOnly } });
	const config: DragDropConfig = {
		dragSource, zoomLevel: 1,
		getContainerEl: () => ({ getBoundingClientRect: () => rect }) as HTMLDivElement, getHeaderEl: () => null,
		getTracksScrollEl: () => ({ scrollLeft: 0, scrollTop: 0, getBoundingClientRect: () => rect }) as HTMLDivElement,
		getActiveProjectFps: () => ({ numerator: 30, denominator: 1 }), startMediaImport: () => null,
		getSceneId: () => "main", getSceneTracks: () => tracks, getCurrentPlayheadTime: () => t(0), getMediaAssets: () => [],
		importMediaFile: async () => null,
		executeCommand: () => { calls.push("track"); },
		insertElement: () => { calls.push("layer"); },
		addClipEffect: ({ elementId, effectType }) => { calls.push(`${effectType} on ${elementId}`); },
	};
	const controller = new DragDropController({ configRef: { current: config } });
	const drop = (clientX: number) => {
		const event = { clientX, clientY: 20, preventDefault() {}, dataTransfer } as unknown as React.DragEvent;
		controller.onDragEnter(event);
		controller.onDragOver(event);
		const shown = { target: controller.dropTarget !== null, effect: dataTransfer.dropEffect };
		controller.onDrop(event);
		return { ...shown, calls: calls.splice(0) };
	};
	return drop;
}

test("an effect that needs a clip's own picture lands on a clip only", () => {
	const drop = setup(true);
	expect(drop(30)).toEqual({ target: true, effect: "copy", calls: ["green-screen on existing"] });
	expect(drop(900)).toEqual({ target: false, effect: "none", calls: [] });
});

test("any other effect dropped off a clip is an adjustment layer, as before", () => {
	const drop = setup(false);
	expect(drop(30).calls).toEqual(["blur on existing"]);
	const off = drop(900);
	expect([off.target, off.effect, off.calls.length]).toEqual([true, "copy", 1]);
});
