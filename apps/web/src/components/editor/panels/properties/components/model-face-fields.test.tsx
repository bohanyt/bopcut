import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { tmpdir } from "node:os";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { readFacePack } from "@/agent/face-pack";
import type { MediaAsset } from "@/media/types";
import { buildBlockyCharacter } from "@/model3d/blocky-character";
import { drawSkin } from "@/model3d/draw-skin";
import { maskFace } from "@/model3d/face-mask";
import { readOwnCharacter } from "@/model3d/own-character";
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
const { ModelFaceFields } = await import("./model-face-fields");
await import("@/agent/face-pick");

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

const { pack } = await readFacePack("basic", tmpdir()), plain = buildBlockyCharacter(drawSkin({}));
const assetOf = (glb: Uint8Array) => ({ id: "actor", type: "image", name: "actor.glb", file: new File([glb as BlobPart], "actor.glb") }) as unknown as MediaAsset;
const masked = assetOf(maskFace(readOwnCharacter(plain).build(), pack).glb), bare = assetOf(plain);
let asset = masked;

function Panel() {
	const editor = useEditor();
	useEditor((e) => e.scenes.getActiveSceneOrNull());
	const [selected] = editor.timeline.getElementsWithTracks({ elements: [{ trackId: "t-main", elementId: "model" }] });
	return selected ? <ModelFaceFields element={selected.element as never} trackId="t-main" mediaAsset={asset} /> : null;
}

async function render() {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	getHost(scenes).tracks.main.elements = [{ ...video("model", 0, 4), type: "image", params: {} } as never];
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
	// The file is read before its face shows.
	for (let wait = 0; wait < 50 && !dom.document.querySelector("[data-model-face]"); wait++) await act(() => Bun.sleep(5));
	return editor;
}
const find = (selector: string) => dom.document.querySelector(selector);
const press = async (selector: string) => { await act(async () => { (find(selector) as unknown as HTMLElement).click(); }); };
const animations = (editor: Awaited<ReturnType<typeof render>>) => editor.timeline.getElementsWithTracks({ elements: [{ trackId: "t-main", elementId: "model" }] })[0].element.animations ?? {};
beforeAll(async () => {
	for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
});
afterAll(async () => {
	mock.restore();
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

test("a feeling and an extra go on the face at the playhead, one undo step each", async () => {
	asset = masked;
	const editor = await render();
	expect([...dom.document.querySelectorAll("[data-face]")].map((each) => each.textContent)).toEqual(["Open", "Open", "Smile"]);
	await act(async () => { editor.playback.seek({ time: t(1) }); });
	await press('[data-feeling="angry"]');
	expect([...dom.document.querySelectorAll("[data-face]")].map((each) => each.textContent)).toEqual(["Angry", "Angry", "Angry"]);
	await press('[data-extra="tears"]');
	expect(find('[data-extra="tears"]')!.getAttribute("aria-pressed")).toBe("true");
	expect(Object.keys(animations(editor))).toEqual(expect.arrayContaining(["part.EyeR_angry.positionZ", "part.Mouth_Angry.positionZ", "part.Extra_tears.positionZ"]));
	// Before the playhead it is as it was.
	await act(async () => { editor.playback.seek({ time: t(0) }); });
	expect(find('[data-face="eyeL"]')!.textContent).toBe("Open");
	await act(async () => { editor.command.undo(); editor.command.undo(); });
	expect(animations(editor)).toEqual({});
});

test("a character without stickers has nothing to pick", async () => {
	asset = bare;
	await render();
	expect(find("[data-model-face]")).toBeNull();
});
