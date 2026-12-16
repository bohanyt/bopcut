import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { CompoundElement, TimelineElement, TScene } from "@/timeline";
import { t } from "@/timeline/__tests__/compound-fixtures";
import { cutInto, FPS, multicam } from "../__tests__/multicam-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { CompoundTab } = await import("@/components/editor/panels/properties/components/compound-tab");
const { getPropertiesConfig } = await import("@/components/editor/panels/properties/registry");
const { PieceMarks } = await import("./piece-marks");
const { NotLinedUpHost } = await import("./not-lined-up-dialog");
const { useMulticamScene } = await import("./use-multicam-scene");

const dom = new Window();
const globals = {
	window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement,
	HTMLInputElement: dom.HTMLInputElement, IS_REACT_ACT_ENVIRONMENT: true,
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
	EditorCore.reset();
});

const show = async (node: React.ReactNode) => {
	const { createRoot } = await import("react-dom/client");
	root ??= createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en">{node}</LocaleProvider>); });
};
const $ = (selector: string) => {
	const found = dom.document.querySelector(selector) as unknown as HTMLElement | null;
	if (!found) throw new Error(`no ${selector}`);
	return found;
};
const click = (selector: string) => act(async () => { $(selector).click(); });
const $$ = (selector: string) => [...dom.document.querySelectorAll(selector)] as unknown as HTMLElement[];

function open(scenes: TScene[] = cutInto(multicam().scenes, [[0, 10, 1], [10, 60, 2]])) {
	const editor = EditorCore.getInstance();
	editor.save.stop();
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main",
		settings: { fps: FPS, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000" } },
	} as never });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	const pieces = () => editor.scenes.getActiveScene().tracks.main.elements as TimelineElement[] as CompoundElement[];
	return { editor, pieces, content: () => editor.scenes.getScenes().find((scene) => scene.multicam)! };
}

describe("the settings of a multicam clip", () => {
	test("list its angles and sounds; a name, the order and who is heard change for every piece", async () => {
		const { editor, pieces, content } = open();
		await show(<CompoundTab element={pieces()[0]} trackId="t-main" />);
		const names = () => $$("[data-multicam-angles] input").map((input) => (input as HTMLInputElement).value);
		const heard = () => $$("[data-heard]").map((button) => [button.getAttribute("aria-label"), button.getAttribute("aria-pressed")]);
		expect(names()).toEqual(["Host", "Guest"]);
		expect(heard()).toEqual([["Sound of Host", "false"], ["Sound of Guest", "false"], ["Sound of Mic", "true"]]);
		expect(dom.document.querySelector("[data-multicam-echo]")).toBeNull();

		await click('[data-heard="angle-1"]');
		await click('[data-heard="angle-2"]');
		expect(heard().map(([, pressed]) => pressed)).toEqual(["true", "true", "true"]);
		expect($("[data-multicam-echo]").textContent).toContain("This can echo");

		expect(($('[aria-label="Move Host up"]') as HTMLButtonElement).disabled).toBe(true);
		await click('[aria-label="Move Guest up"]');
		expect(names()).toEqual(["Guest", "Host"]);
		expect(content().multicam!.angles).toEqual(["angle-2", "angle-1"]);
		// The pieces go on showing what they showed.
		expect(pieces().map(({ angle }) => angle)).toEqual(["angle-1", "angle-2"]);
		expect(editor.command.getUndoLabel()).toBe("history.changeMulticam");
	});

	test("Fit and Fill size every angle at once, only where a camera has another shape than the frame", async () => {
		const { editor, pieces, content } = open();
		const load = (sizes: Record<string, [number, number]>) => act(async () => {
			editor.media.setAssets({ assets: Object.entries(sizes).map(([id, [width, height]]) => ({ id, name: id, type: "video", width, height, file: new File([], id) })) as never });
		});
		const scales = () => content().tracks.overlay.map(({ elements }) => Number(((elements[0].params["transform.scaleX"] as number) ?? 1).toFixed(3)));
		await load({ "media-cam-1": [1440, 1080], "media-cam-2": [1440, 1080] });
		await show(<CompoundTab element={pieces()[0]} trackId="t-main" />);
		await click('[data-size-angles="fill"]');
		expect(scales()).toEqual([1.333, 1.333]);
		expect(editor.command.getUndoLabel()).toBe("history.changeMulticam");
		// Once more changes nothing, so one Undo is enough.
		await click('[data-size-angles="fill"]');
		await act(async () => { editor.command.undo(); });
		expect(scales()).toEqual([1, 1]);
		expect(editor.command.canUndo()).toBe(false);
		await act(async () => { editor.command.redo(); });
		await click('[data-size-angles="fit"]');
		expect(scales()).toEqual([1, 1]);

		await load({ "media-cam-1": [1920, 1080], "media-cam-2": [1280, 720] });
		expect($$("[data-size-angles]")).toEqual([]);
	});

	test("Edit the sound opens the clip with what is heard selected", async () => {
		const { editor, pieces, content } = open();
		await show(<CompoundTab element={pieces()[1]} trackId="t-main" />);
		const button = $$("button").find(({ textContent }) => textContent === "Edit the sound")!;
		await act(async () => { button.click(); await Bun.sleep(0); });
		expect(editor.scenes.getActiveScene().id).toBe(content().id);
		expect(editor.selection.getSelectedElements()).toEqual([{ trackId: "angle-3", elementId: "mic" }]);
	});

	test("Make normal clips takes the place of Break apart, and an ordinary compound clip has none of it", async () => {
		const { pieces } = open();
		await show(<CompoundTab element={pieces()[0]} trackId="t-main" />);
		const buttons = () => $$("button").map(({ textContent }) => textContent).filter(Boolean);
		expect(buttons()).toContain("Make normal clips");
		expect(buttons()).not.toContain("Break apart");
		expect(getPropertiesConfig({ element: pieces()[0], mediaAssets: [] }).tabs[0]).toMatchObject({ id: "compound", labelKey: "multicam.clip" });
		const { angle: _angle, ...plain } = pieces()[0];
		expect(getPropertiesConfig({ element: plain, mediaAssets: [] }).tabs[0]).toMatchObject({ id: "compound", labelKey: "properties.compound" });
	});
});

function Marks({ piece }: { piece: CompoundElement }) {
	const scene = useMulticamScene(piece.sceneId);
	return scene ? <PieceMarks scene={scene} piece={piece} /> : <p>none</p>;
}

describe("a piece on the timeline", () => {
	test("has the number and name of its angle, stripes where that was not recorded, and follows a new name", async () => {
		const { editor, pieces, content } = open();
		await show(<Marks piece={pieces()[1]} />);
		expect($("[data-piece-angle]").getAttribute("data-piece-angle")).toBe("2");
		expect($(".sr-only").textContent).toBe("Angle 2: Guest");
		const [gap, ...more] = $$("[data-piece-empty]");
		expect(more).toEqual([]);
		expect(gap.getAttribute("aria-label")).toBe("Guest was not recorded here, so there is no picture");
		// 54.5 to 60 s of a piece from 10 s on.
		expect([gap.style.left, gap.style.width]).toEqual(["89%", "11%"]);
		const { renamedTrack } = await import("../edit");
		await act(async () => { editor.timeline.changeMulticam({ sceneId: content().id, change: (scene) => renamedTrack(scene, "angle-2", "Budi") }); });
		expect($(".sr-only").textContent).toBe("Angle 2: Budi");
	});

	test("of an ordinary compound clip has none", async () => {
		const { pieces } = open(multicam().scenes.map(({ multicam: _multicam, ...scene }) => scene));
		await show(<Marks piece={{ ...pieces()[0], duration: t(5) }} />);
		expect($("p").textContent).toBe("none");
	});
});

test("without a question there is no dialog", async () => {
	await show(<NotLinedUpHost />);
	expect(dom.document.querySelector("[role=dialog]")).toBeNull();
});
