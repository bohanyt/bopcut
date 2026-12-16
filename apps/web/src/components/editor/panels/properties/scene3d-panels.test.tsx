import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { MediaAsset } from "@/media/types";
import type { GraphicElement, ImageElement, OverlayTrack, TimelineElement } from "@/timeline";
import { fixture, getHost, rect, refs, t, text, video } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { CAMERA_3D_ID } = await import("@/space3d/camera");
const { GROUND_3D_ID, LIGHT_3D_ID } = await import("@/space3d/lights");
const { LIGHT_PRESETS } = await import("@/space3d/light-presets");
const { sceneClipsOf } = await import("@/timeline/scene3d");
const { addTo3dScene, putClipsIn3dScene, set3dScene, setLightLook } = await import("@/timeline/scene3d-actions");
const { CompoundBreadcrumb } = await import("@/timeline/components/compound-breadcrumb");
const { getPropertiesConfig, MODEL3D_IN_SCENE_GROUPS, TRANSFORM_3D_GROUPS } = await import("./registry");
const { rowKeys } = await import("./components/element-params-tab");
const { placeParams, sceneClipGroups } = await import("./scene3d-settings");
const { usePropertiesStore } = await import("./stores/properties-store");
const { PropertiesPanel } = await import("./index");

const dom = new Window();
const globals = {
	window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement,
	HTMLInputElement: dom.HTMLInputElement, HTMLTextAreaElement: dom.HTMLTextAreaElement, IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root | null = null;
beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
});
afterAll(async () => {
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else delete (globalThis as Record<string, unknown>)[key];
	}
});
afterEach(async () => {
	if (root) await act(async () => { root?.unmount(); });
	root = null;
	dom.document.body.innerHTML = "";
	usePropertiesStore.setState({ activeTabPerType: {}, request: null });
	EditorCore.reset();
});

function setup() {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes, currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	return editor;
}
type Editor = ReturnType<typeof setup>;
/** The fixture's title, box and music in a 3D scene, with its clip selected. */
function with3dScene() {
	const editor = setup();
	putClipsIn3dScene(editor, refs);
	const [host] = editor.timeline.getElementsWithTracks({ elements: editor.selection.getSelectedElements() });
	if (host?.element.type !== "compound") throw new Error("no 3D scene");
	const { element, track } = host;
	return { editor, sceneId: element.sceneId, host: { trackId: track.id, element } };
}
const sceneOf = (editor: Editor, id: string) => {
	const found = editor.scenes.getScenes().find((scene) => scene.id === id);
	if (!found) throw new Error(`no scene ${id}`);
	return found;
};
const show = async (node: React.ReactNode) => {
	const { createRoot } = await import("react-dom/client");
	root ??= createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en">{node}</LocaleProvider>); });
};
const click = (selector: string) => act(async () => {
	const button = dom.document.querySelector(selector) as unknown as HTMLElement | null;
	if (!button) throw new Error(`no ${selector}`);
	button.click();
});
const labels = () => [...dom.document.querySelectorAll("input, button[role=switch], [role=combobox]")].map((node) => node.getAttribute("aria-label"));
const checked = (label: string) => dom.document.querySelector(`button[role=switch][aria-label="${label}"]`)?.getAttribute("aria-checked");

const model = { ...video("robot", 0, 5), type: "image", mediaId: "robot" } as unknown as ImageElement;
const robot = { id: "robot", type: "image", name: "robot.glb", file: new File([], "robot.glb") } as unknown as MediaAsset;
const sceneClip = (definitionId: string, params: GraphicElement["params"] = {}) => ({ ...rect("clip", 0, 5), definitionId, params }) as GraphicElement;
const tabs = (element: TimelineElement, in3dScene: boolean) => getPropertiesConfig({ element, mediaAssets: [robot], in3dScene }).tabs.map(({ id }) => id);
const keys = (groups: typeof TRANSFORM_3D_GROUPS) => groups.flatMap(({ rows }) => rows.flatMap(rowKeys));

describe("which settings show in a 3D scene", () => {
	test("a flat clip has its turns and faces the camera, a model turns with its own 3D rotation", () => {
		expect(placeParams("flat", {}).map(({ key }) => key)).toEqual([
			"transform.positionZ", "transform.rotateX", "transform.rotateY", "transform.faceCamera", "transform.castShadow", "transform.receiveShadow",
		]);
		expect(placeParams("model", {}).map(({ key }) => key)).toEqual(["transform.positionZ", "transform.castShadow", "transform.receiveShadow"]);
		// No shadow falls on flat and toon shading.
		// A turn it got from a clip it was attached to can be taken out again.
		expect(placeParams("model", { "transform.rotateX": 20 }).map(({ key }) => key)).toContain("transform.rotateX");
		expect(placeParams("model", { modelShading: "toon" }).map(({ key }) => key)).toEqual(["transform.positionZ", "transform.castShadow"]);
		// Text in 3D has the turns of a flat clip and the shadows of a model.
		expect(placeParams("solidText", {}).map(({ key }) => key)).toEqual(placeParams("flat", {}).map(({ key }) => key));
		expect(placeParams("solidText", { modelShading: "toon" }).map(({ key }) => key)).not.toContain("transform.receiveShadow");
		expect(keys(TRANSFORM_3D_GROUPS)).toEqual(expect.arrayContaining(placeParams("flat", {}).map(({ key }) => key)));
	});

	test("until it is set, the shadow switch shows that a model casts one and a flat clip does not", () => {
		const unset = (stands: "model" | "solidText" | "flat") => placeParams(stands, {}).find(({ key }) => key === "transform.castShadow")?.default;
		expect([unset("model"), unset("solidText"), unset("flat")]).toEqual([true, true, false]);
	});

	test("a camera, light or ground has no tab that does nothing for it", () => {
		expect(tabs(sceneClip(CAMERA_3D_ID), true)).toEqual(["graphic"]);
		expect(tabs(sceneClip(LIGHT_3D_ID), true)).toEqual(["graphic", "animation"]);
		expect(tabs(sceneClip(GROUND_3D_ID), true)).toEqual(["graphic", "animation"]);
		expect(tabs(rect("box", 0, 4), true)).toEqual(["graphic", "transform", "animation", "masks", "effects"]);
	});

	test("a light that shines everywhere has no place, and a ground without an edge only a height", () => {
		const groups = (definitionId: string, params = {}) => keys(sceneClipGroups({ definitionId, params }, { rows: [] }));
		expect(groups(LIGHT_3D_ID)).toEqual(["transform.positionX", "transform.positionY", "transform.positionZ", "opacity"]);
		expect(groups(LIGHT_3D_ID, { lightKind: "ambient" })).toEqual(["opacity"]);
		expect(groups(GROUND_3D_ID)).toEqual(["transform.positionY", "opacity"]);
		expect(groups(GROUND_3D_ID, { groundShow: "color" })).toEqual(["transform.positionX", "transform.positionY", "transform.positionZ", "opacity"]);
	});

	test("a 3D model's own camera, light, shadow and background are left out", () => {
		expect(keys(MODEL3D_IN_SCENE_GROUPS)).toEqual(expect.arrayContaining(["modelShading", "rotationY", "modelScale"]));
		expect(keys(MODEL3D_IN_SCENE_GROUPS).filter((key) => /^(camera|light|ambient|modelShadow|modelBackground|modelGround|sky)/.test(key))).toEqual([]);
	});
});

describe("the panel of a clip in a 3D scene", () => {
	const inScene = async (element: TimelineElement) => {
		const { editor, host, sceneId } = with3dScene();
		await editor.scenes.enterCompound({ trackId: host.trackId, elementId: host.element.id });
		const track = { id: "t-new", name: "new", type: element.type === "text" ? "text" : element.type === "graphic" ? "graphic" : "video", hidden: false, muted: false, elements: [element] } as unknown as OverlayTrack;
		const { tracks } = sceneOf(editor, sceneId);
		editor.timeline.updateTracks({ ...tracks, overlay: [track, ...tracks.overlay] });
		editor.selection.setSelectedElements({ elements: [{ trackId: track.id, elementId: element.id }] });
		await show(<PropertiesPanel />);
		return { editor, stored: () => editor.timeline.getElementsWithTracks({ elements: [{ trackId: "t-new", elementId: element.id }] })[0].element };
	};

	test("a title gets its place, with keyframes where it takes them; facing the camera takes its turns away", async () => {
		const { editor, stored } = await inScene(text("label", 0, 4));
		expect(labels()).toEqual(expect.arrayContaining(["Position Z", "Tilt", "Turn to the side", "Face the camera", "Casts a shadow", "Shadows fall on it"]));
		expect([checked("Casts a shadow"), checked("Shadows fall on it")]).toEqual(["false", "true"]);
		const toggles = [...dom.document.querySelectorAll("button")].map((button) => button.getAttribute("aria-label") ?? "").filter((label) => /keyframe/i.test(label));
		expect(toggles).toEqual(expect.arrayContaining(["Toggle position z keyframe", "Toggle tilt keyframe", "Toggle turn to the side keyframe"]));
		expect(toggles.filter((label) => /face the camera|casts a|fall on/.test(label))).toEqual([]);

		await click('button[role=switch][aria-label="Casts a shadow"]');
		expect(stored().params["transform.castShadow"]).toBe(true);
		expect(checked("Casts a shadow")).toBe("true");
		await click('button[role=switch][aria-label="Face the camera"]');
		expect(labels()).not.toContain("Tilt");
		// Only what was touched is stored.
		expect(Object.keys(stored().params).filter((key) => /Z$|rotate[XY]|receive/.test(key))).toEqual([]);
		editor.command.undo();
		expect(stored().params["transform.faceCamera"]).toBeUndefined();
	});

	test("a spot light's cone shows for a spot light only", async () => {
		await inScene(sceneClip(LIGHT_3D_ID));
		expect(labels()).toContain("Shines at X");
		expect(labels()).not.toContain("Beam angle");
		expect(labels()).toContain("Position Z");
	});

	test("nothing selected: what can be added is in view", async () => {
		const { editor } = await inScene(text("label", 0, 4));
		await act(async () => editor.selection.clearSelection());
		expect(dom.document.querySelectorAll("[data-scene3d-add]").length).toBe(3);
		expect(dom.document.querySelectorAll("[data-light-preset]").length).toBe(LIGHT_PRESETS.length);
	});
});

test("outside a 3D scene a clip shows no place in one, and a camera left there says it does nothing", async () => {
	const editor = setup();
	editor.selection.setSelectedElements({ elements: [{ trackId: "t-text", elementId: "title" }] });
	await show(<PropertiesPanel />);
	expect(labels()).toContain("Position X");
	expect(labels()).not.toContain("Position Z");
	const host = getHost(editor.scenes.getScenes());
	editor.timeline.updateTracks({ ...host.tracks, overlay: [{ id: "t-cam", name: "cam", type: "graphic", hidden: false, elements: [sceneClip(CAMERA_3D_ID)] }, ...host.tracks.overlay] });
	await act(async () => editor.selection.setSelectedElements({ elements: [{ trackId: "t-cam", elementId: "clip" }] }));
	expect(dom.document.querySelector("[data-scene3d-note=onlyInside]")).not.toBeNull();
});

describe("a compound clip's 3D scene", () => {
	test("the switch makes its clips stand in one space, and lie flat again, each as one undo step", async () => {
		const editor = setup();
		const { compound, sceneId } = editor.timeline.createCompound({ elements: refs });
		editor.selection.setSelectedElements({ elements: [compound] });
		await show(<PropertiesPanel />);
		expect(dom.document.querySelector("[data-scene3d-add]")).toBeNull();
		await click('button[role=switch][aria-label="3D scene"]');
		expect(sceneOf(editor, sceneId).space).toBe("3d");
		expect(dom.document.querySelectorAll("[data-scene3d-add]").length).toBe(3);
		// It is seen as it was, by a camera of its own.
		expect(sceneClipsOf(sceneOf(editor, sceneId), CAMERA_3D_ID).length).toBe(1);
		await click('button[role=switch][aria-label="3D scene"]');
		expect(sceneOf(editor, sceneId).space).toBeUndefined();
		expect(sceneClipsOf(sceneOf(editor, sceneId), CAMERA_3D_ID).length).toBe(0);
		editor.command.undo();
		expect(sceneOf(editor, sceneId).space).toBe("3d");
		expect(sceneClipsOf(sceneOf(editor, sceneId), CAMERA_3D_ID).length).toBe(1);
	});

	test("a locked clip inside keeps it as it is", async () => {
		const { editor, sceneId, host } = with3dScene();
		await editor.scenes.enterCompound({ trackId: host.trackId, elementId: host.element.id });
		editor.timeline.setElementsLocked({ elements: sceneClipsOf(sceneOf(editor, sceneId), CAMERA_3D_ID), locked: true });
		const before = editor.scenes.getScenes();
		set3dScene(editor, { sceneId, on: false });
		expect(editor.scenes.getScenes()).toBe(before);
	});

	test("a compound clip with only sound has no switch", async () => {
		const editor = setup();
		const { compound } = editor.timeline.createCompound({ elements: [refs[2]] });
		editor.selection.setSelectedElements({ elements: [compound] });
		await show(<PropertiesPanel />);
		expect(checked("3D scene")).toBeUndefined();
	});

	test("from outside: a ground once, lights, and the scene's clip stays selected", async () => {
		const { editor, sceneId, host } = with3dScene();
		await show(<PropertiesPanel />);
		await click(`[data-scene3d-add=${GROUND_3D_ID}]`);
		expect(sceneClipsOf(sceneOf(editor, sceneId), GROUND_3D_ID).length).toBe(1);
		expect(dom.document.querySelector(`[data-scene3d-add=${GROUND_3D_ID}]`)?.hasAttribute("disabled")).toBe(true);
		await click("[data-light-preset=neon]");
		expect(sceneClipsOf(sceneOf(editor, sceneId), LIGHT_3D_ID).map(({ element }) => element.name)).toEqual(["Neon left", "Neon right", "Ambient light"]);
		expect(editor.selection.getSelectedElements()).toEqual([{ trackId: host.trackId, elementId: host.element.id }]);
	});
});

describe("adding to a 3D scene", () => {
	test("the clips get a numbered scene, whose panel opens; a second try inside it changes nothing", async () => {
		usePropertiesStore.setState({ activeTabPerType: { compound: "transform" } });
		const { editor, sceneId, host } = with3dScene();
		expect(sceneOf(editor, sceneId)).toMatchObject({ name: "3D scene 1", space: "3d" });
		expect(usePropertiesStore.getState().activeTabPerType.compound).toBe("compound");
		await editor.scenes.enterCompound({ trackId: host.trackId, elementId: host.element.id });
		const before = editor.scenes.getScenes();
		putClipsIn3dScene(editor, sceneClipsOf(sceneOf(editor, sceneId), "rectangle"));
		expect(editor.scenes.getScenes()).toBe(before);
	});

	test("a locked clip stays where it is", () => {
		const editor = setup();
		editor.timeline.setElementsLocked({ elements: [refs[0]], locked: true });
		const before = editor.scenes.getScenes();
		putClipsIn3dScene(editor, refs);
		expect(editor.scenes.getScenes()).toBe(before);
	});

	test("a second camera is a cut at the moment on screen, also from outside the scene", () => {
		const { editor, sceneId, host } = with3dScene();
		// The scene starts at 1 s of the video, so 3 s there is 2 s in it.
		editor.playback.seek({ time: t(3) });
		addTo3dScene(editor, { sceneId, definitionId: CAMERA_3D_ID, host });
		const cameras = sceneClipsOf(sceneOf(editor, sceneId), CAMERA_3D_ID);
		expect(cameras.map(({ element }) => [element.name, element.startTime])).toEqual([["Camera 2", t(2)], ["Camera", t(0)]]);
	});

	test("in the open scene the new clip is selected; lighting drops a selected light from the selection, and spares locked ones", async () => {
		const { editor, sceneId, host } = with3dScene();
		await editor.scenes.enterCompound({ trackId: host.trackId, elementId: host.element.id });
		addTo3dScene(editor, { sceneId, definitionId: LIGHT_3D_ID });
		const [light] = sceneClipsOf(sceneOf(editor, sceneId), LIGHT_3D_ID);
		expect(editor.selection.getSelectedElements()).toEqual([{ trackId: light.trackId, elementId: light.elementId }]);
		editor.timeline.setElementsLocked({ elements: [light], locked: true });
		setLightLook(editor, { sceneId, preset: LIGHT_PRESETS[0] });
		expect(sceneClipsOf(sceneOf(editor, sceneId), LIGHT_3D_ID).map(({ elementId }) => elementId)).toEqual([light.elementId]);
		editor.timeline.setElementsLocked({ elements: [light], locked: false });
		setLightLook(editor, { sceneId, preset: LIGHT_PRESETS[0] });
		expect(sceneClipsOf(sceneOf(editor, sceneId), LIGHT_3D_ID).length).toBe(4);
		expect(editor.selection.getSelectedElements()).toEqual([]);
	});

	test("the bar over the timeline has the menu in a 3D scene, and not in a flat compound clip", async () => {
		const { editor, sceneId, host } = with3dScene();
		await editor.scenes.enterCompound({ trackId: host.trackId, elementId: host.element.id });
		await show(<CompoundBreadcrumb />);
		expect(dom.document.querySelector("[data-scene3d-menu]")?.textContent).toBe("Add to scene");
		await act(async () => editor.timeline.setSceneSpace({ sceneId, space: undefined }));
		expect(dom.document.querySelector("[data-scene3d-menu]")).toBeNull();
	});
});

test("a 3D model names whose camera and lights it uses, and that toon shading works from one light", async () => {
	const tab = (params = {}) => getPropertiesConfig({ element: { ...model, params }, mediaAssets: [robot], in3dScene: true }).tabs[0];
	setup();
	await show(tab().content({ trackId: "t" }));
	const note = () => dom.document.querySelector("[data-scene3d-note=modelNote]")?.textContent ?? "";
	expect(note()).toBe("This clip uses the 3D scene's camera and lights.");
	expect(labels()).not.toContain("Camera distance");
	await show(tab({ modelShading: "toon" }).content({ trackId: "t" }));
	expect(note()).toContain("one light");
});
