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
/** An arm of 0.4 + 0.4 from a shoulder at y 1, and a tool half a unit in front of it. */
const worker = () => {
	const figure = new Group().add(box("Body", 0, 1, 0, box("Arm", 0, 0, 0, box("Fore", 0, -0.4, 0, box("Hand", 0, -0.4, 0)))), box("Tool", 0, 1, 0.5));
	figure.name = "Figure";
	return new Group().add(figure);
};
const asset = { id: "worker", type: "image", name: "worker.glb", file: new File(["model"], "worker.glb") } as unknown as MediaAsset;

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
const labels = () => [...dom.document.querySelectorAll("label")].map((label) => label.textContent);

beforeAll(async () => {
	for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
	await loadModelTools();
	spyOn(GLTFLoader.prototype, "parseAsync").mockImplementation(async () => ({ scene: worker(), animations: [] }) as unknown as GLTF);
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

test("a hand that holds a part shows where, how strongly and which way its elbow points", async () => {
	await render({ "hold.Hand.object": "Tool" });
	expect(find("[data-model-hold]")?.textContent).toBe("Hold with a hand");
	expect(labels()).toEqual(expect.arrayContaining(["Hold with a hand", "Grip X", "Elbow side", "Hold strength", "Forearm", "Upper arm"]));
	expect(find("[data-hold-far]")).toBeNull();
});

test("a part with no arm above it has no hold, and one with an arm starts with nothing held", async () => {
	await render({ "part.Arm.rotationX": 10 });
	expect(find("[data-model-hold]")).toBeNull();
	await act(async () => { root.unmount(); });
	dom.document.body.innerHTML = "";
	await render({ "part.Hand.rotationX": 10 });
	expect(find("[data-model-hold]")?.textContent).toContain("The arm follows the part you choose");
	expect(labels()).not.toContain("Hold strength");
});

test("the panel says when the arm is too short at the playhead", async () => {
	const animations = { "part.Tool.positionZ": { keys: [{ id: "a", time: t(0), value: 0, segmentToNext: "linear" }, { id: "b", time: t(2), value: 2, segmentToNext: "linear" }] } };
	const editor = await render({ "hold.Hand.object": "Tool" });
	await act(async () => { editor.timeline.updateElements({ updates: [{ trackId: "t-main", elementId: "model", patch: { animations } as never }] }); });
	expect(find("[data-hold-far]")).toBeNull();
	await act(async () => { editor.playback.seek({ time: t(2) }); });
	expect(find("[data-hold-far]")?.textContent).toStartWith("Out of reach here");
	await act(async () => { editor.playback.seek({ time: t(0) }); });
	expect(find("[data-hold-far]")).toBeNull();
});

test("Turn into keyframes lets go and leaves the arm where the hold had it, as one Undo step", async () => {
	const editor = await render({ "hold.Hand.object": "Tool" });
	const params = () => editor.timeline.getElementsWithTracks({ elements: [{ trackId: "t-main", elementId: "model" }] })[0].element.params as ParamValues;
	await act(async () => { (find("[data-hold-keys]") as unknown as HTMLElement).click(); });
	expect(params()["hold.Hand.object"]).toBe("");
	expect(params()["part.Arm.rotationX"]).not.toBe(0);
	expect(find("[data-hold-keys]")).toBeNull();
	await act(async () => { editor.command.undo(); });
	expect(params()).toEqual({ "hold.Hand.object": "Tool" });
});
