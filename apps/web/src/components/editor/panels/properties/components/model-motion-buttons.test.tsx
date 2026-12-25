import { afterAll, afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { BoxGeometry, Group, Mesh, MeshBasicMaterial } from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { MediaAsset } from "@/media/types";
import type { ParamValues } from "@/params";
import { fixture, getHost, t, video } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {},
	initializeGpuRenderer: async () => {},
	isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { useEditor } = await import("@/editor/use-editor");
const { LocaleProvider } = await import("@/i18n/provider");
const { loadModelTools } = await import("@/model3d/graphics");
const { ModelPartsSection } = await import("./model-parts-section");
// Loaded with the first click in the editor; here before the tests, so none waits for it.
await import("@/agent/motion-clip");

const dom = new Window();
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	Node: dom.Node,
	Element: dom.Element,
	HTMLElement: dom.HTMLElement,
	HTMLInputElement: dom.HTMLInputElement,
	IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root;

const box = (name: string, x: number, y: number, z: number, ...children: Mesh[]) => {
	const mesh = new Mesh(new BoxGeometry(0.05, 0.05, 0.05), new MeshBasicMaterial());
	mesh.name = name;
	mesh.position.set(x, y, z);
	if (children.length) mesh.add(...children);
	return mesh;
};
/** A figure with the parts of a blocky character, or without its legs. */
const figure = (legs = true) => new Group().add(box("Body", 0, 1, 0, box("Head", 0, 0.4, 0), box("ArmR", -0.2, 0.3, 0), box("ArmL", 0.2, 0.3, 0)), ...(legs ? [box("LegR", -0.1, 0.5, 0), box("LegL", 0.1, 0.5, 0)] : []));
let shown = figure();
const asset = { id: "actor", type: "image", name: "actor.glb", file: new File(["model"], "actor.glb") } as unknown as MediaAsset;

function Panel() {
	const editor = useEditor();
	useEditor((e) => e.scenes.getActiveSceneOrNull());
	const [selected] = editor.timeline.getElementsWithTracks({ elements: [{ trackId: "t-main", elementId: "model" }] });
	return selected ? <ModelPartsSection element={selected.element as never} trackId="t-main" mediaAsset={asset} /> : null;
}

async function render(params: ParamValues) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	getHost(scenes).tracks.main.elements = [{ ...video("model", 0, 4), type: "image", params } as never];
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes,
			currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root.render(<LocaleProvider initialLocale="en"><Panel /></LocaleProvider>); });
	// The model is read before its parts are listed.
	for (let wait = 0; wait < 50 && !dom.document.querySelector("[data-model-parts]"); wait++) await act(() => Bun.sleep(5));
	return editor;
}
const find = (selector: string) => dom.document.querySelector(selector);
const press = async (motion: string) => {
	await act(async () => { (find(`[data-motion="${motion}"]`) as unknown as HTMLElement).click(); await Bun.sleep(5); });
};
const animations = (editor: Awaited<ReturnType<typeof render>>) => editor.timeline.getElementsWithTracks({ elements: [{ trackId: "t-main", elementId: "model" }] })[0].element.animations ?? {};
const times = (editor: Awaited<ReturnType<typeof render>>, path: string) => ((animations(editor)[path] as unknown as { keys: { time: number }[] } | undefined)?.keys ?? []).map(({ time }) => time);

beforeAll(async () => {
	for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
	await loadModelTools();
	spyOn(GLTFLoader.prototype, "parseAsync").mockImplementation(async () => ({ scene: shown, animations: [] }) as unknown as GLTF);
});
afterAll(async () => {
	mock.restore();
	(await loadModelTools()).releaseModels();
	await dom.close();
	for (const [name, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, name, descriptor);
		else delete (globalThis as Record<string, unknown>)[name];
	}
});
afterEach(async () => {
	await act(async () => { root.unmount(); });
	dom.document.body.innerHTML = "";
	EditorCore.reset();
});

test("a motion goes on the clip at the playhead in one undo step, and breathing fills the time around it", async () => {
	const editor = await render({});
	await act(async () => { editor.playback.seek({ time: t(1) }); });
	await press("wave");
	expect([times(editor, "part.ArmR.rotationZ")[0], times(editor, "part.ArmR.rotationZ").at(-1)]).toEqual([t(1), t(3)]);
	const waved = times(editor, "part.ArmR.rotationZ");
	await press("idle");
	expect(times(editor, "part.ArmR.rotationZ")).toEqual(expect.arrayContaining(waved));
	expect(times(editor, "part.ArmL.rotationZ")[0]).toBe(t(0));
	await act(async () => { editor.command.undo(); });
	expect(times(editor, "part.ArmR.rotationZ")).toEqual(waved);
	await act(async () => { editor.command.undo(); });
	expect(animations(editor)).toEqual({});
});

test("two motions pressed before the first is on the clip are both on it", async () => {
	const editor = await render({});
	const buttons = ["wave", "walk"].map((motion) => find(`[data-motion="${motion}"]`) as unknown as HTMLElement);
	await act(async () => { for (const button of buttons) button.click(); await Bun.sleep(5); });
	expect(times(editor, "part.LegR.rotationX")).not.toEqual([]);
	expect(times(editor, "part.ArmR.rotationZ")).not.toEqual([]);
	await act(async () => { editor.command.undo(); });
	expect(times(editor, "part.LegR.rotationX")).toEqual([]);
	expect(times(editor, "part.ArmR.rotationZ")).not.toEqual([]);
});

test("a model without the parts of a character offers no motions", async () => {
	expect((await loadModelTools()).releaseModels()).toBeUndefined();
	shown = figure(false);
	await render({ "part.Head.rotationX": 5 });
	expect(find("[data-model-parts]")).not.toBeNull();
	expect(find("[data-model-motions]")).toBeNull();
});
