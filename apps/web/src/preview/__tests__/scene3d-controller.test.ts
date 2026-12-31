import { afterEach, describe, expect, mock, test } from "bun:test";
import type { PointerEvent as ReactPointerEvent } from "react";
import type { GraphicElement, SceneTracks, TimelineElement, TimelineTrack } from "@/timeline";
import { getHost, t } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { registerDefaultGraphics } = await import("@/graphics/definitions");
const { PreviewPointerCapture } = await import("@/preview/pointer-capture");
const { Scene3dController } = await import("@/preview/controllers/scene3d-controller");
const { endFreeViewElsewhere, frameInFreeView, giveCameraFreeView, startFreeView } = await import("@/preview/free-view-actions");
const { endFreeView, useFreeView } = await import("@/preview/free-view-store");
const { loadModelTools } = await import("@/model3d/graphics");
const { usePoseStore } = await import("@/model3d/pose-store");
const { readScene3d } = await import("@/preview/scene3d-reader");
const { useSceneTools } = await import("@/preview/scene3d-tools-store");
const { CAMERA_3D_ID } = await import("@/space3d/camera");
const { orbited } = await import("@/space3d/free-view");
const { GROUND_3D_ID, LIGHT_3D_ID } = await import("@/space3d/lights");
const { project } = await import("@/space3d/sight");
const { graphic, previewEditor } = await import("./controller-harness");
type Deps = import("@/preview/controllers/scene3d-controller").Scene3dDeps;

registerDefaultGraphics();
afterEach(() => {
	endFreeView();
	useSceneTools.setState({ tool: "move", aiming: null });
	usePoseStore.setState({ elementId: null, part: null, isChosen: false });
	EditorCore.reset();
});

/** A press, a move and a release on the canvas, or on one of the handles. */
function fingers(controller: InstanceType<typeof Scene3dController>) {
	const captured = new Set<number>();
	const currentTarget = {
		ownerDocument: Object.assign(new EventTarget(), { activeElement: null }),
		setPointerCapture: (id: number) => { captured.add(id); },
		hasPointerCapture: (id: number) => captured.has(id),
		releasePointerCapture: (id: number) => { captured.delete(id); },
	};
	const event = (type: string, [x, y]: readonly number[], { grab, id = 1, ...more }: { grab?: string; id?: number; shiftKey?: boolean; pointerType?: string; altKey?: boolean; button?: number } = {}) => ({
		type, clientX: x, clientY: y, pointerId: id, button: 0, shiftKey: false, altKey: false, pointerType: "mouse", currentTarget,
		target: { closest: () => (grab ? { getAttribute: () => grab } : null) }, preventDefault() {}, stopPropagation() {}, ...more,
	}) as unknown as ReactPointerEvent;
	return {
		down: (at: readonly number[], more?: Parameters<typeof event>[2]) => controller.onPointerDown(event("pointerdown", at, more)),
		move: (at: readonly number[], more?: Parameters<typeof event>[2]) => controller.onPointerMove(event("pointermove", at, more)),
		up: (at: readonly number[], more?: Parameters<typeof event>[2]) => controller.onPointerUp(event("pointerup", at, more)),
		drag(from: readonly number[], to: readonly number[], more?: Parameters<typeof event>[2]) {
			this.down(from, more);
			this.move(to, more);
			this.up(to, more);
		},
	};
}

/** The open scene as a 3D one with these clips, each on its own track, from the bottom one up. */
function setup(clips: TimelineElement[], { locked }: { locked?: string } = {}) {
	const { editor, scenes } = previewEditor();
	const overlay = [...clips].reverse().map((element) => ({
		id: `t-${element.id}`, name: element.id, type: "graphic", hidden: false, locked: element.id === locked, elements: [element],
	}) as unknown as TimelineTrack);
	const host = getHost(scenes);
	host.space = "3d";
	host.tracks = { overlay, main: { ...host.tracks.main, elements: [] }, audio: [] } as SceneTracks;
	editor.scenes.setScenes({ scenes: [...scenes], activeSceneId: host.id });
	const open = () => readScene3d(editor)!;
	const viewport = {
		pointerCapture: new PreviewPointerCapture(),
		screenToCanvas: ({ clientX, clientY }: { clientX: number; clientY: number }) => ({ x: clientX, y: clientY }),
		screenPixelsToLogicalThreshold: ({ screenPixels }: { screenPixels: number }) => ({ x: screenPixels, y: screenPixels }),
	};
	const deps: Deps = {
		viewport,
		scene: { isOpen: () => readScene3d(editor) !== null, getSight: () => open().sight, getObjects: () => open().objects, getTracks: () => open().tracks, getTime: () => open().time, getMediaAssets: () => open().models.mediaAssets },
		freeView: { isOn: () => open().isFree, look: (camera) => useFreeView.getState().lookFrom({ sceneId: open().sceneId, camera }) },
		handles: { getRingSize: () => 80, getAiming: () => useSceneTools.getState().aiming, aim: (id) => useSceneTools.getState().aim(id) },
		selection: {
			get: () => editor.selection.getSelectedElements(),
			set: (elements) => editor.selection.setSelectedElements({ elements: [...elements] }),
			clear: () => editor.selection.clearSelection(),
		},
		timeline: {
			previewElements: (updates, options) => editor.timeline.previewElements({ updates, ...options }),
			commitPreview: () => editor.timeline.commitPreview(),
			beginPreviewGesture: editor.timeline.beginPreviewGesture,
		},
		editText: () => {},
		isEditingText: () => false,
	};
	const controller = new Scene3dController({ current: deps });
	const element = (id: string) => editor.scenes.getActiveScene().tracks.overlay.flatMap((track) => track.elements as TimelineElement[]).find((each) => each.id === id) as GraphicElement;
	const select = (...ids: string[]) => editor.selection.setSelectedElements({ elements: ids.map((elementId) => ({ trackId: `t-${elementId}`, elementId })) });
	const selected = () => editor.selection.getSelectedElements().map(({ elementId }) => elementId);
	return { editor, scenes, controller, on: fingers(controller), element, select, selected, open };
}
const card = (id: string, params: Record<string, number | string> = {}) => graphic(id, params);
const special = (id: string, definitionId: string, params: Record<string, number | string> = {}) => ({ ...graphic(id, params), definitionId });
const x = "transform.positionX", y = "transform.positionY", z = "transform.positionZ";

describe("picking in an open 3D scene", () => {
	test("a click picks the nearest clip under it, and empty space picks nothing", () => {
		const { on, selected } = setup([card("near", { [z]: 200 }), card("far", { [z]: -200 })]);
		on.drag([960, 540], [961, 540]);
		expect(selected()).toEqual(["near"]);
		on.drag([5, 5], [5, 5]);
		expect(selected()).toEqual([]);
	});
});

describe("dragging in an open 3D scene", () => {
	test("a clip goes with the pointer, as one Undo step that gives everything back", () => {
		const { editor, on, element, selected } = setup([card("a", { [x]: 100, [y]: 50 })]);
		on.down([1060, 590]);
		on.move([1100, 620]);
		on.move([1160, 630]);
		on.up([1160, 630]);
		expect(selected()).toEqual(["a"]);
		expect(element("a").params).toMatchObject({ [x]: 200, [y]: 90 });
		editor.command.undo();
		expect(element("a").params).toMatchObject({ [x]: 100, [y]: 50 });
		expect(editor.command.canUndo()).toBe(false);
	});

	test("an arrow moves along its direction only, and Escape takes it back", () => {
		const { editor, controller, on, element, select } = setup([card("a", { [x]: 100, [y]: 50 })]);
		select("a");
		on.drag([1150, 590], [1250, 650], { grab: "arrow:x" });
		const moved = element("a").params;
		expect(Math.abs(Number(moved[x]) - 200)).toBeLessThan(3);
		expect(moved[y]).toBe(50);
		expect(controller.getDrag()).toBeNull();
		on.down([1150, 590], { grab: "arrow:y" });
		on.move([1150, 400], { grab: "arrow:y" });
		expect(controller.getDrag()?.readout).toBe("Y -140");
		controller.cancel();
		on.up([1150, 400]);
		expect(element("a").params).toEqual(moved);
		editor.command.undo();
		expect(editor.command.canUndo()).toBe(false);
	});

	test("a ring turns, in steps of 15° with Shift, and a corner scales all sizes by the same share", () => {
		const { on, element, select } = setup([card("a", { "transform.scaleX": 2 })]);
		select("a");
		const start = [960 + 80, 540];
		const at = (degrees: number) => [960 + 80 * Math.cos((degrees * Math.PI) / 180), 540 + 80 * Math.sin((degrees * Math.PI) / 180)];
		on.drag(start, at(50), { grab: "ring:transform.rotate", shiftKey: true });
		expect(element("a").params["transform.rotate"]).toBe(45);
		on.drag([1060, 540], [1110, 540], { grab: "size" });
		expect(element("a").params).toMatchObject({ "transform.scaleX": 3, "transform.scaleY": 1.5 });
	});

	test("a clip with keyframes gets one at the playhead and keeps its setting", () => {
		const animated = { ...card("a"), animations: { [x]: { keys: [{ id: "k", time: t(5), value: 0, segmentToNext: "linear" }] } } } as unknown as GraphicElement;
		const { editor, on, element, select } = setup([animated]);
		select("a");
		editor.playback.seek({ time: t(2) });
		on.drag([1000, 540], [1100, 540], { grab: "arrow:x" });
		expect(element("a").params[x]).toBe(0);
		const keys = (element("a").animations as unknown as Record<string, { keys: { time: number; value: number }[] }>)[x].keys;
		expect(keys.map(({ time, value }) => [time, value])).toContainEqual([t(2), 100]);
	});

	test("a model on the ground goes along it, and its Y arrow lifts it", () => {
		const robot = { ...card("robot", { [y]: 100 }), type: "image", mediaId: "robot", definitionId: undefined } as unknown as TimelineElement;
		const { editor, on, element, select, open } = setup([robot, special("cam", CAMERA_3D_ID, { cameraElevation: 20 }), special("floor", GROUND_3D_ID)]);
		editor.media.getAssets = () => [{ id: "robot", name: "robot.glb", type: "image", file: new File([""], "robot.glb") }] as unknown as ReturnType<typeof editor.media.getAssets>;
		const ground = element("floor");
		ground.params = { ...ground.params, [y]: Math.max(...open().objects.find(({ elementId }) => elementId === "robot")!.corners.map((corner) => corner[1])) };
		editor.scenes.setScenes({ scenes: [...editor.scenes.getScenes()], activeSceneId: editor.scenes.getActiveScene().id });
		on.drag([960, 560], [1060, 480]);
		const moved = element("robot").params;
		expect(moved[y]).toBe(100);
		expect(Number(moved[x])).toBeGreaterThan(80);
		expect(Number(moved[z])).toBeLessThan(-80);
		select("robot");
		on.drag([960, 400], [960, 300], { grab: "arrow:y" });
		expect(Number(element("robot").params[y])).toBeLessThan(20);
		expect(element("robot").params).toMatchObject({ [x]: moved[x], [z]: moved[z] });
		// In the air it goes with the pointer, as any clip does.
		on.drag([1000, 480], [1000, 420]);
		expect(Number(element("robot").params[y])).toBeLessThan(-30);
	});

	/** A body, and a flag that hangs to the right of the middle it turns about. */
	const robotFile = () => new File(["o Body\nv -1.6 -1 0\nv 0 -1 0\nv 0 1 0\nv -1.6 1 0\nf 1 2 3 4\no Flag\nv 0 -0.2 0\nv 1.6 -0.2 0\nv 1.6 0.2 0\nv 0 0.2 0\nf 5 6 7 8\n"], "robot.obj");
	const robot = { ...card("robot"), type: "image", mediaId: "posed", definitionId: undefined } as unknown as TimelineElement;

	test("a part chosen in the list is turned wherever the model is dragged, and a click on it chooses another", async () => {
		const file = robotFile();
		const { modelPartNames } = await loadModelTools();
		await modelPartNames("posed", file);
		const { editor, on, element, select } = setup([robot]);
		editor.media.getAssets = () => [{ id: "posed", name: "robot.obj", type: "image", file }] as unknown as ReturnType<typeof editor.media.getAssets>;
		select("robot");
		usePoseStore.getState().start("robot", "Body", true);
		// On the flag, but the body was chosen.
		on.drag([1100, 540], [960, 400]);
		const turned = () => Object.keys(element("robot").params).filter((key) => key.startsWith("part."));
		expect(new Set(turned().map((key) => key.split(".")[1]))).toEqual(new Set(["Body"]));
		editor.command.undo();
		on.drag([1100, 540], [1101, 541]);
		expect(usePoseStore.getState().part).toBe("Flag");
		expect(turned()).toEqual([]);
		on.drag([1100, 540], [960, 400]);
		expect(element("robot").params["part.Flag.rotationZ"]).toBeCloseTo(90, 0);
	});

	test("a clip in front of a posed model keeps its own presses", async () => {
		const file = robotFile();
		const { modelPartNames } = await loadModelTools();
		await modelPartNames("posed", file);
		const { editor, on, element, select, selected } = setup([robot, card("front", { [z]: 200, "transform.scaleX": 0.3, "transform.scaleY": 0.3 })]);
		editor.media.getAssets = () => [{ id: "posed", name: "robot.obj", type: "image", file }] as unknown as ReturnType<typeof editor.media.getAssets>;
		select("robot");
		usePoseStore.getState().start("robot", "Body", true);
		const before = element("robot").params;
		on.drag([960, 540], [960, 540]);
		expect(selected()).toEqual(["front"]);
		expect(element("robot").params).toEqual(before);
	});

	test("a picture that covers all of a posed model, and one behind it, leave it its presses", async () => {
		const file = robotFile();
		const { modelPartNames } = await loadModelTools();
		await modelPartNames("posed", file);
		const wide = { "transform.scaleX": 20, "transform.scaleY": 20 };
		const { editor, on, element, select } = setup([card("back", { [z]: -400, ...wide }), robot, card("glass", { [z]: 200, ...wide })]);
		editor.media.getAssets = () => [{ id: "posed", name: "robot.obj", type: "image", file }] as unknown as ReturnType<typeof editor.media.getAssets>;
		select("robot");
		usePoseStore.getState().start("robot", "Body", true);
		on.drag([1100, 540], [960, 400]);
		expect(Object.keys(element("robot").params).some((key) => key.startsWith("part.Body.rotation"))).toBe(true);
		for (const id of ["back", "glass"]) expect(Number(element(id).params[x] ?? 0)).toBe(0);
	});

	test("while a model is posed a drag on it turns the part under the pointer, and one next to it does what it did", async () => {
		const file = robotFile();
		const { modelPartNames } = await loadModelTools();
		expect(await modelPartNames("posed", file)).toEqual(["Body", "Flag"]);
		const { editor, on, element, selected, select, open } = setup([robot]);
		editor.media.getAssets = () => [{ id: "posed", name: "robot.obj", type: "image", file }] as unknown as ReturnType<typeof editor.media.getAssets>;
		select("robot");
		usePoseStore.getState().start("robot", "Body");
		const before = element("robot").params;
		on.drag([1100, 540], [1101, 541]);
		expect(usePoseStore.getState().part).toBe("Flag");
		expect(element("robot").params).toEqual(before);
		// From the right of its pivot to above it: a quarter turn counterclockwise.
		on.drag([1100, 540], [960, 400]);
		const { "part.Flag.rotationZ": turned, ...rest } = element("robot").params;
		expect(turned).toBeCloseTo(90, 0);
		expect(rest).toMatchObject({ [x]: 0, [y]: 0 });
		expect(Object.keys(rest).filter((key) => key.startsWith("part.Body"))).toEqual([]);
		// Up there it is out of the box around the model at rest, and is taken again all the same.
		const high = 540 - project(open().sight, [0, Math.min(...open().objects[0].corners.map((corner) => corner[1])), 0])!.y;
		on.drag([960, 540 - high * 1.3], [1100, 540]);
		expect(element("robot").params["part.Flag.rotationZ"]).toBeCloseTo(0, 0);
		editor.command.undo();
		editor.command.undo();
		expect(element("robot").params).toEqual(before);
		expect(editor.command.canUndo()).toBe(false);
		on.drag([5, 5], [5, 5]);
		expect(selected()).toEqual([]);
		usePoseStore.getState().stop();
		on.drag([1100, 540], [1200, 540]);
		expect(Number(element("robot").params[x])).toBeCloseTo(100, 0);
	});

	test("a clip on a locked track stays", () => {
		const { editor, on, element } = setup([card("a")], { locked: "a" });
		on.drag([960, 540], [1200, 540]);
		expect(element("a").params[x]).toBe(0);
		expect(editor.command.canUndo()).toBe(false);
	});

	test("a light goes by its icon, and the point it shines at by its own", () => {
		const { on, element, open } = setup([special("lamp", LIGHT_3D_ID, { lightKind: "spot", [x]: 200, lightTargetX: 0, lightTargetY: 0, lightTargetZ: 0 })]);
		const { sight } = open();
		const from = project(sight, [200, 0, 0])!;
		on.drag([from.x, from.y], [from.x + 100, from.y], { grab: "icon:lamp" });
		expect(element("lamp").params).toMatchObject({ [x]: 300, lightTargetX: 0 });
		on.drag([960, 540], [1010, 540], { grab: "aim:lamp" });
		expect(element("lamp").params).toMatchObject({ [x]: 300, lightTargetX: 50 });
	});
});

describe("the free view", () => {
	test("goes around by a drag on empty space or on a clip that is not selected, and changes nothing", () => {
		const { editor, on, selected, open } = setup([card("a"), special("cam", CAMERA_3D_ID)]);
		const before = JSON.stringify(editor.scenes.getScenes());
		startFreeView(editor);
		const { camera } = open();
		on.drag([5, 5], [200, 90]);
		const turned = open().sight.camera;
		expect(turned.orbit).not.toBeCloseTo(camera.orbit, 2);
		on.drag([960, 540], [900, 540]);
		on.drag([5, 5], [200, 90], { shiftKey: true });
		expect(open().sight.camera.target.x).not.toBeCloseTo(0, 1);
		expect(selected()).toEqual([]);
		expect(open().camera).toEqual(camera);
		expect(JSON.stringify(editor.scenes.getScenes())).toBe(before);
		expect(editor.command.canUndo()).toBe(false);
	});

	test("goes around by a drag on the icon of a camera or a light that is not selected; a click selects it", () => {
		const { editor, on, element, selected, open } = setup([card("a"), special("cam", CAMERA_3D_ID)]);
		editor.scenes.getActiveScene().tracks.overlay.flatMap((track) => track.elements as TimelineElement[]).forEach((each) => { each.groupId = "all"; });
		const before = JSON.stringify(element("cam"));
		startFreeView(editor);
		const { orbit } = open().sight.camera;
		on.drag([960, 540], [1100, 580], { grab: "icon:cam" });
		expect(open().sight.camera.orbit).not.toBeCloseTo(orbit, 2);
		expect(JSON.stringify(element("cam"))).toBe(before);
		expect(selected()).toEqual([]);
		on.down([960, 540], { grab: "icon:cam" });
		on.up([960, 540], { grab: "icon:cam" });
		expect(selected()).toEqual(["cam"]);
		on.drag([960, 540], [1100, 580], { grab: "icon:cam" });
		expect(JSON.stringify(element("cam"))).not.toBe(before);
	});

	test("drags the selected clip as it is seen there", () => {
		const { editor, on, element, select, open } = setup([card("a", { [x]: 120 })]);
		startFreeView(editor);
		const { sight, sceneId } = open();
		useFreeView.getState().lookFrom({ sceneId, camera: orbited(sight.camera, -540, 0, 1080) });
		select("a");
		// Seen from the side, across the picture is the scene's depth.
		const from = project(open().sight, [120, 0, 0])!;
		on.drag([from.x, from.y], [from.x + 150, from.y], { grab: "arrow:z" });
		expect(element("a").params[x]).toBe(120);
		expect(Math.abs(Number(element("a").params[z]))).toBeGreaterThan(100);
	});

	test("two fingers zoom, and a finger that goes does not leave the view in a drag", () => {
		const { editor, controller, on, open } = setup([card("a")]);
		startFreeView(editor);
		const { distance } = open().sight.camera;
		const touch = { pointerType: "touch" };
		on.down([400, 900], touch);
		on.down([600, 900], { ...touch, id: 2 });
		on.move([300, 900], touch);
		on.move([700, 900], { ...touch, id: 2 });
		expect(open().sight.camera.distance).toBeCloseTo(distance / 2, 4);
		on.up([700, 900], { ...touch, id: 2 });
		expect(controller.getDrag()).toBeNull();
	});

	test("ends when another scene is open", () => {
		const { editor, scenes } = setup([card("a")]);
		startFreeView(editor);
		endFreeViewElsewhere(editor);
		expect(useFreeView.getState().view).not.toBeNull();
		const flat = { ...getHost(scenes), id: "flat", space: undefined };
		editor.scenes.setScenes({ scenes: [...scenes, flat], activeSceneId: flat.id });
		endFreeViewElsewhere(editor);
		expect(useFreeView.getState().view).toBeNull();
	});

	test("is given to the camera that looks now, in one Undo step", () => {
		const { editor, element, open, select } = setup([card("a", { [x]: 400 }), special("cam", CAMERA_3D_ID)]);
		select("a");
		frameInFreeView(editor);
		const view = open().sight.camera;
		giveCameraFreeView(editor);
		expect(open().isFree).toBe(false);
		expect(open().sight.camera.distance).toBeCloseTo(view.distance, 2);
		expect(open().sight.camera.target.x).toBeCloseTo(view.target.x, 1);
		expect(element("cam").params[x]).toBeCloseTo(view.target.x, 1);
		editor.command.undo();
		expect(editor.command.canUndo()).toBe(false);
		expect(open().sight.camera.target.x).toBe(0);
	});

	test("at the end of the scene it is the last frame that is seen and changed", () => {
		const { editor, element, open, select } = setup([card("a", { [x]: 400 }), special("cam", CAMERA_3D_ID, { [x]: 100 })]);
		select("a");
		editor.playback.seek({ time: editor.timeline.getTotalDuration() });
		expect(open().sight.camera.target.x).toBeCloseTo(100, 1);
		expect(open().objects.map(({ elementId }) => elementId)).toContain("a");
		frameInFreeView(editor);
		const view = open().sight.camera;
		giveCameraFreeView(editor);
		expect(open().objects.filter(({ kind }) => kind === "camera")).toHaveLength(1);
		expect(element("cam").params[x]).toBeCloseTo(view.target.x, 1);
	});

	test("without a camera adds one that has it", () => {
		const { editor, open, select } = setup([card("a", { [x]: 400 })]);
		select("a");
		frameInFreeView(editor);
		const view = open().sight.camera;
		giveCameraFreeView(editor);
		expect(open().objects.filter(({ kind }) => kind === "camera")).toHaveLength(1);
		expect(open().sight.camera.target.x).toBeCloseTo(view.target.x, 1);
		editor.command.undo();
		expect(open().objects.some(({ kind }) => kind === "camera")).toBe(false);
	});
});
