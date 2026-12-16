import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { toast } from "sonner";
import { EDITOR_STYLES } from "@/editor/editor-style";
import type { CompoundElement, TimelineElement, TScene } from "@/timeline";
import { getHost, t } from "@/timeline/__tests__/compound-fixtures";
import { cutInto, FPS, multicam } from "../__tests__/multicam-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { getBrowserTranslator } = await import("@/i18n/browser");
const { useEditorActions } = await import("@/actions/use-editor-actions");
const { useKeybindingsListener } = await import("@/actions/use-keybindings");
const { useKeybindingsStore } = await import("@/actions/keybindings-store");
const { useSceneTools } = await import("@/preview/scene3d-tools-store");
const { Scene3dBar } = await import("@/preview/components/scene3d-bar");
const { angleOf } = await import("../angles");
const { closeAngles, openAngles, useAngles } = await import("../angles-store");
const { AnglesButton, AnglesPanel, PhoneAngles, tileLayout } = await import("./angles-panel");

const dom = new Window();
const globals = {
	window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement,
	HTMLInputElement: dom.HTMLInputElement, IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} disconnect() {} },
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root | null = null;
let told: string[] = [];
const spies: { mockRestore(): void }[] = [];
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
beforeEach(() => {
	told = [];
	closeAngles();
	spies.push(spyOn(toast, "info").mockImplementation(((message: string) => { told.push(message); return 1; }) as never));
});
afterEach(async () => {
	if (root) await act(async () => { root?.unmount(); });
	root = null;
	dom.document.body.innerHTML = "";
	for (const spy of spies.splice(0)) spy.mockRestore();
	closeAngles();
	useKeybindingsStore.getState().setEditorStyle("bopcut");
	useSceneTools.setState({ tool: "move" });
	EditorCore.reset();
});

const ROOM = { width: 800, height: 600 };
function Editor({ children }: { children: React.ReactNode }) {
	useEditorActions();
	useKeybindingsListener();
	return children;
}
/** The whole clip on angle 1, unless `pieces`: Host has a picture for 0-60 s, Guest for 4.5-54.5 s. */
async function open({ pieces = [[0, 60, 1]], change = () => {}, node = <><AnglesButton /><AnglesPanel place="below" room={ROOM} /></> }: {
	pieces?: readonly (readonly [number, number, number])[]; change?: (scenes: TScene[]) => void; node?: React.ReactNode;
} = {}) {
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = cutInto(multicam().scenes, pieces);
	change(scenes);
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main",
		settings: { fps: FPS, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000" } },
	} as never });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en"><Editor>{node}</Editor></LocaleProvider>); });
	const seek = (seconds: number) => act(async () => { editor.playback.seek({ time: t(seconds) }); });
	const pieceOnMain = () => editor.scenes.getActiveScene().tracks.main.elements as TimelineElement[] as CompoundElement[];
	const read = () => {
		const content = editor.scenes.getScenes().find((scene) => scene.multicam)!;
		return pieceOnMain().map((piece) => [piece.startTime / t(1), angleOf(content, piece)!.number]);
	};
	return { editor, seek, read, pieces: pieceOnMain };
}
const $$ = (selector: string) => [...dom.document.querySelectorAll(selector)] as unknown as HTMLElement[];
const tile = (number: number) => $$(`[data-angle-tile='${number}']`)[0] as HTMLButtonElement;
const click = (element: HTMLElement, altKey = false) => act(async () => { element.dispatchEvent(new dom.MouseEvent("click", { bubbles: true, altKey }) as never); });
const press = (key: string, { alt = false, repeat = false } = {}) => act(async () => {
	dom.document.body.dispatchEvent(new dom.KeyboardEvent("keydown", { key, altKey: alt, repeat, bubbles: true, cancelable: true }));
});
const show = () => act(async () => openAngles());

describe("the tiles", () => {
	test("open from the preview's bar, say what shows and what was not recorded, and close", async () => {
		const { seek } = await open();
		expect($$("[data-angles]")).toHaveLength(0);
		await click($$("[data-angles-button]")[0]);
		const state = () => [1, 2].map((number) => [tile(number).getAttribute("aria-pressed"), tile(number).disabled]);
		expect([1, 2].map((number) => tile(number).getAttribute("aria-label"))).toEqual(["Angle 1: Host", "Angle 2: Guest"]);
		expect(state()).toEqual([["true", false], ["false", true]]);
		expect(tile(2).textContent).toContain("No picture here");
		expect($$("[data-angles]")[0].textContent).toContain("Sound: Mic");
		await seek(10);
		expect(state()).toEqual([["true", false], ["false", false]]);
		await click($$("[data-angles-close]")[0]);
		expect($$("[data-angles]")).toHaveLength(0);
	});

	test("a press cuts at the playhead in one step; on the whole piece it cuts nothing, and Alt does that once", async () => {
		const { editor, seek, read } = await open({ pieces: [[0, 30, 1], [30, 60, 2]] });
		await show();
		await seek(10);
		await click(tile(2));
		expect(read()).toEqual([[0, 1], [10, 2]]);
		expect(editor.command.getUndoLabel()).toBe("history.cutAngle");
		expect(tile(2).getAttribute("aria-pressed")).toBe("true");
		await act(async () => editor.command.undo());
		expect(read()).toEqual([[0, 1], [30, 2]]);
		await click(tile(2), true);
		expect(read()).toEqual([[0, 2]]);
		expect(editor.command.getUndoLabel()).toBe("history.changeAngle");
		await act(async () => editor.command.undo());
		await click($$("[data-angles-whole='true']")[0]);
		await click(tile(2));
		expect(read()).toEqual([[0, 2]]);
		// It opens on cutting again.
		await click($$("[data-angles-close]")[0]);
		await show();
		expect($$("[data-angles-whole='false']")[0].getAttribute("aria-pressed")).toBe("true");
	});

	test("away from a multicam clip they wait, with a line that says so; a timeline without one has no button", async () => {
		const { editor, seek } = await open({ pieces: [[0, 10, 1], [20, 60, 2]] });
		await show();
		await seek(15);
		expect($$("[data-angles-note]")[0].textContent).toBe("Move the playhead over a multicam clip to switch angles");
		expect([tile(1).disabled, tile(2).disabled]).toEqual([true, true]);
		await act(async () => editor.timeline.deleteElements({ elements: editor.scenes.getActiveScene().tracks.main.elements.map(({ id }) => ({ trackId: "t-main", elementId: id })) }));
		expect([$$("[data-angles]").length, $$("[data-angles-button]").length]).toEqual([0, 0]);
	});

	test("on a phone they take the place of the panels' buttons", async () => {
		await open({ node: <PhoneAngles><button type="button" data-panels="">Assets</button></PhoneAngles> });
		expect($$("[data-panels]")).toHaveLength(1);
		await click($$("[data-angles-button]")[0]);
		expect($$("[data-panels]")).toHaveLength(0);
	});

	test("a clip on a hidden track leaves a phone its panels' buttons, also while the angles are open", async () => {
		const { editor } = await open({ node: <PhoneAngles><button type="button" data-panels="">Assets</button></PhoneAngles> });
		await show();
		expect($$("[data-panels]")).toHaveLength(0);
		await act(async () => editor.timeline.toggleTrackVisibility({ trackId: "t-main" }));
		expect([$$("[data-panels]").length, $$("[data-angles-button]").length]).toEqual([1, 0]);
	});

	test("fit the preview: four in a row on a phone, two rows from five on, a column beside a vertical picture", () => {
		const phone = { width: 344, height: Number.POSITIVE_INFINITY };
		expect(tileLayout({ count: 4, place: "strip", room: phone })).toEqual({ columns: 4, width: 81 });
		expect(tileLayout({ count: 9, place: "strip", room: phone })).toEqual({ columns: 5, width: 64 });
		expect(tileLayout({ count: 2, place: "below", room: { width: 900, height: 800 } })).toEqual({ columns: 2, width: 240 });
		// The picture itself stays larger than the angles below it.
		expect(tileLayout({ count: 2, place: "below", room: { width: 700, height: 412 } }).width).toBeLessThan(190);
		expect(tileLayout({ count: 4, place: "below", room: { width: 900, height: 300 } }).width).toBeLessThan(190);
		expect(tileLayout({ count: 4, place: "beside", room: { width: 450, height: 700 } })).toEqual({ columns: 1, width: 180 });
		expect(tileLayout({ count: 6, place: "beside", room: { width: 900, height: 700 } }).columns).toBe(2);
	});
});

describe("a choice", () => {
	test("where the recording ends before the next cut says what shows there", async () => {
		const { seek, read } = await open();
		await show();
		await seek(50);
		await click(tile(2));
		expect(read()).toEqual([[0, 1], [50, 2], [54.5, 1]]);
		expect(told).toEqual([getBrowserTranslator()("multicam.ended", { name: "Guest", back: "Host" })]);
	});

	test("on a locked piece changes nothing and says so; on the last frame it changes that frame", async () => {
		const { seek, read, pieces } = await open({ change: (scenes) => { getHost(scenes).tracks.main.locked = true; } });
		await show();
		await seek(10);
		await click(tile(2));
		expect([read(), told]).toEqual([[[0, 1]], [getBrowserTranslator()("timeline.lockedClips", { count: 1 })]]);
		expect(pieces()).toHaveLength(1);
	});

	test("at the end of the timeline is about its last frame", async () => {
		const { seek, read } = await open({ pieces: [[0, 50, 1]] });
		await show();
		await seek(50);
		await click(tile(2));
		expect(read()).toEqual([[0, 1], [50 - 1 / 30, 2]]);
	});

	test("that joins the selected piece to the one before it leaves the selection without it", async () => {
		const { editor, seek, read } = await open({ pieces: [[0, 10, 1], [10, 50, 2]] });
		await show();
		await act(async () => editor.selection.setSelectedElements({ elements: [{ trackId: "t-main", elementId: "piece-2" }] }));
		await seek(10);
		await click(tile(1));
		expect(read()).toEqual([[0, 1]]);
		expect(editor.selection.getSelectedElements()).toEqual([]);
		await act(async () => editor.command.undo());
		expect(editor.selection.getSelectedElements()).toEqual([{ trackId: "t-main", elementId: "piece-2" }]);
	});

	test("while playing, right after a cut, corrects that cut; later, or paused, it cuts again", async () => {
		const run = async (playing: boolean, next: number) => {
			const { editor, seek, read } = await open({ change: (scenes) => {
				// A third camera, recorded all the time.
				const content = scenes.find((scene) => scene.multicam)!;
				const host = content.tracks.overlay.find(({ id }) => id === "angle-1")!;
				content.tracks.overlay = [{ ...host, id: "angle-9", name: "Wide", elements: host.elements.map((element) => ({ ...element, id: "wide" })) } as never, ...content.tracks.overlay];
				content.multicam = { angles: [...content.multicam!.angles, "angle-9"] };
			} });
			await show();
			spies.push(spyOn(editor.playback, "getIsPlaying").mockReturnValue(playing));
			await seek(10);
			await click(tile(2));
			await seek(next);
			await click(tile(3));
			const result = read();
			await act(async () => { root?.unmount(); });
			root = null;
			for (const spy of spies.splice(1)) spy.mockRestore();
			EditorCore.reset();
			return result;
		};
		expect(await run(true, 10.2)).toEqual([[0, 1], [10, 3]]);
		expect(await run(true, 10.4)).toEqual([[0, 1], [10, 2], [10.4, 3]]);
		expect(await run(false, 10.2)).toEqual([[0, 1], [10, 2], [10.2, 3]]);
	});
});

describe("the keys", () => {
	test.each([...EDITOR_STYLES])("1 to 9 choose an angle in the %s style, with Alt on the whole piece, only while the angles are open", async (style) => {
		const { editor, seek, read } = await open({ pieces: [[0, 30, 1]] });
		await act(async () => useKeybindingsStore.getState().setEditorStyle(style));
		await seek(10);
		await press("2");
		expect(read()).toEqual([[0, 1]]);
		await show();
		await press("2");
		expect(read()).toEqual([[0, 1], [10, 2]]);
		await press("2", { repeat: true });
		await press("7");
		expect(read()).toEqual([[0, 1], [10, 2]]);
		await act(async () => editor.command.undo());
		await press("2", { alt: true });
		expect(read()).toEqual([[0, 2]]);
	});

	test("inside a 3D scene they stay those of its handles", async () => {
		const { editor } = await open({ node: <Scene3dBar />, change: (scenes) => { scenes.push({ ...getHost(scenes), id: "room", kind: "compound", space: "3d", isMain: false, tracks: { ...getHost(scenes).tracks, main: { ...getHost(scenes).tracks.main, elements: [] } } } as never); } });
		await show();
		await act(async () => editor.scenes.setScenes({ scenes: editor.scenes.getScenes(), activeSceneId: "room" }));
		await press("2");
		expect(useSceneTools.getState().tool).toBe("turn");
	});

	test("Esc closes the angles once nothing is selected", async () => {
		const { editor } = await open();
		await show();
		await act(async () => editor.selection.setSelectedElements({ elements: [{ trackId: "t-main", elementId: editor.scenes.getActiveScene().tracks.main.elements[0].id }] }));
		await press("Escape");
		expect([editor.selection.getSelectedElements().length, useAngles.getState().open]).toEqual([0, true]);
		await press("Escape");
		expect(useAngles.getState().open).toBe(false);
	});
});
