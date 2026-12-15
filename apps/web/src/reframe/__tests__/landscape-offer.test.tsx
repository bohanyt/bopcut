import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { MediaAsset } from "@/media/types";
import type { SceneTracks, TScene, TimelineElement } from "@/timeline";
import { scene, video } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {},
	initializeGpuRenderer: async () => {},
	isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { useSplitLayoutRequest } = await import("../components/split-layout-dialog");
const { LandscapeClipBar } = await import("../components/landscape-clip-bar");
const { createAskedRecordings, fillUpdates, landscapeOffer, offerStands } = await import("../landscape-offer");

const VERTICAL = { width: 1080, height: 1920 };
const WIDE = { width: 1920, height: 1080 };
const camera = { id: "media-cam", name: "cam.mp4", type: "video", width: 1920, height: 1080 } as MediaAsset;
const phone = { id: "media-phone", name: "phone.mp4", type: "video", width: 1080, height: 1920 } as MediaAsset;
// 1920×1080 fit into 1080×1920 is 1080 wide: covering 1920 high takes 1920/607.5 of that.
const FILL = 1920 / 1080 / (1080 / 1920);

const main = (...elements: TimelineElement[]): SceneTracks => ({
	overlay: [],
	main: { id: "t-main", name: "Main Track", type: "video", muted: false, hidden: false, elements: elements as never },
	audio: [],
});
const sized = (element: TimelineElement, scale: number) =>
	({ ...element, params: { ...element.params, "transform.scaleX": scale, "transform.scaleY": scale } }) as TimelineElement;
const notAsked = () => false;

describe("which clip to offer a vertical layout for (#1727)", () => {
	test("a new clip of a landscape recording, in a vertical frame, as it landed, not offered yet", () => {
		const cam = video("cam", 0, 5);
		const offer = (over: Partial<Parameters<typeof landscapeOffer>[0]> = {}) =>
			landscapeOffer({ before: new Set(), tracks: main(cam), assets: [camera, phone], canvas: VERTICAL, asked: notAsked, ...over });
		expect(offer()).toEqual({ clip: { trackId: "t-main", elementId: "cam" }, mediaId: "media-cam" });
		// On the timeline before, offered before, a wide frame, a vertical recording: none.
		expect(offer({ before: new Set(["cam"]) })).toBeNull();
		expect(offer({ asked: (mediaId) => mediaId === "media-cam" })).toBeNull();
		expect(offer({ canvas: WIDE })).toBeNull();
		expect(offer({ canvas: null })).toBeNull();
		expect(offer({ tracks: main(video("phone", 0, 5)) })).toBeNull();
		// A size the person or an agent chose, a lock, a size not known: none either.
		expect(offer({ tracks: main(sized(cam, 2)) })).toBeNull();
		expect(offer({ tracks: main({ ...cam, locked: true } as TimelineElement) })).toBeNull();
		expect(offer({ tracks: { ...main(cam), main: { ...main(cam).main, locked: true } as never } })).toBeNull();
		expect(offer({ assets: [{ ...camera, width: undefined } as MediaAsset] })).toBeNull();
		// A transform animation is a choice too.
		expect(offer({ tracks: main({ ...cam, animations: { "transform.positionX": {} } } as never) })).toBeNull();
	});

	test("the offer stands while the clip is there as it landed", () => {
		const cam = video("cam", 0, 5);
		const clip = { trackId: "t-main", elementId: "cam" };
		expect(offerStands({ tracks: main(cam), clip, canvas: VERTICAL })).toBe(true);
		expect(offerStands({ tracks: main(sized(cam, 1.5)), clip, canvas: VERTICAL })).toBe(false);
		expect(offerStands({ tracks: main(), clip, canvas: VERTICAL })).toBe(false);
		expect(offerStands({ tracks: main({ ...cam, locked: true } as TimelineElement), clip, canvas: VERTICAL })).toBe(false);
		expect(offerStands({ tracks: main(cam), clip, canvas: WIDE })).toBe(false);
	});

	test("Fill the frame sizes every clip of the recording still as it landed, and keeps their other settings", () => {
		const first = { ...video("cam", 0, 5), params: { opacity: 0.5 } } as TimelineElement;
		const second = { ...video("cam2", 5, 5), mediaId: "media-cam" } as TimelineElement;
		const moved = { ...video("cam3", 10, 5), mediaId: "media-cam", params: { "transform.positionX": 40 } } as TimelineElement;
		const other = video("phone", 15, 5);
		const updates = fillUpdates({ tracks: main(first, second, moved, other), mediaId: "media-cam", asset: camera, canvas: VERTICAL });
		expect(updates.map(({ elementId }) => elementId)).toEqual(["cam", "cam2"]);
		expect(updates[0].patch.params as Record<string, unknown>).toEqual({ opacity: 0.5, "transform.scaleX": FILL, "transform.scaleY": FILL });
		expect(fillUpdates({ tracks: main(first), mediaId: "media-cam", asset: null, canvas: VERTICAL })).toEqual([]);
	});

	test("each recording is offered once per project, the oldest forgotten past 300; no storage is no error", () => {
		const store = new Map<string, string>();
		const asked = createAskedRecordings(() => ({ getItem: (key) => store.get(key) ?? null, setItem: (key, value) => void store.set(key, value) }));
		expect(asked.has("p1", "m1")).toBe(false);
		asked.add("p1", "m1");
		asked.add("p1", "m1");
		expect(asked.has("p1", "m1")).toBe(true);
		expect(asked.has("p2", "m1")).toBe(false);
		expect(JSON.parse(store.get("landscape-offers")!)).toEqual(["p1/m1"]);
		for (let i = 0; i < 300; i++) asked.add("p1", `n${i}`);
		expect(asked.has("p1", "m1")).toBe(false);
		expect(asked.has("p1", "n299")).toBe(true);
		store.set("landscape-offers", "{not json");
		expect(asked.has("p1", "n299")).toBe(false);
		const full = createAskedRecordings(() => ({ getItem: () => null, setItem: () => { throw new Error("full"); } }));
		expect(() => full.add("p1", "m1")).not.toThrow();
		expect(createAskedRecordings(() => null).has("p1", "m1")).toBe(false);
	});
});

const dom = new Window({ url: "http://localhost:3000/" });
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	Node: dom.Node,
	HTMLElement: dom.HTMLElement,
	IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root | null = null;

beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
});
afterAll(async () => {
	EditorCore.reset();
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
	dom.localStorage.clear();
	useSplitLayoutRequest.setState({ clip: null });
	EditorCore.reset();
});

/** An editor with a vertical project open: one camera clip on the timeline already. */
function openProject() {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = [scene("main", main(video("cam", 0, 5)))];
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p1", name: "Short", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes,
			currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: VERTICAL },
		} as never,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	editor.media.setAssets({ assets: [camera, phone] });
	return editor;
}

/** Puts clips on the open timeline's main track, as an import or a draft would. */
function land(editor: ReturnType<typeof openProject>, ...elements: TimelineElement[]) {
	const [current] = editor.scenes.getScenes();
	const next: TScene = { ...current, tracks: { ...current.tracks, main: { ...current.tracks.main, elements: [...current.tracks.main.elements, ...elements] as never } } };
	editor.scenes.setScenes({ scenes: [next], activeSceneId: "main" });
}

async function render() {
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en"><LandscapeClipBar /></LocaleProvider>); });
}
const bar = () => dom.document.querySelector("[data-landscape-bar]");
const action = (name: string) => dom.document.querySelector(`[data-landscape-action=${name}]`) as unknown as HTMLButtonElement;
const scaleOf = (editor: ReturnType<typeof openProject>, id: string) =>
	editor.scenes.getScenes()[0].tracks.main.elements.find((element) => element.id === id)?.params["transform.scaleX"];

describe("the bar under the preview", () => {
	test("not for what was on the timeline when it opened; a new landscape clip brings it, and Fill the frame fills the recording in one step", async () => {
		const editor = openProject();
		await render();
		expect(bar()).toBeNull();
		await act(async () => { land(editor, { ...video("cam2", 5, 5), mediaId: "media-cam" } as TimelineElement); });
		expect(bar()?.getAttribute("aria-label")).toBe("This clip is wider than the frame.");
		expect(dom.document.querySelector("[data-landscape-status]")?.textContent).toBe("This clip is wider than the frame.");
		expect([...bar()!.querySelectorAll("button")].map((button) => button.textContent)).toEqual(["Fill the frame", "Game + facecam", "Keep bars"]);
		await act(async () => { action("fill").click(); });
		expect(bar()).toBeNull();
		expect(scaleOf(editor, "cam")).toBeCloseTo(FILL, 6);
		expect(scaleOf(editor, "cam2")).toBeCloseTo(FILL, 6);
		await act(async () => { editor.command.undo(); });
		expect(scaleOf(editor, "cam")).toBeUndefined();
		expect(scaleOf(editor, "cam2")).toBeUndefined();
		// Offered once for this recording: another clip of it brings no bar.
		await act(async () => { land(editor, { ...video("cam3", 10, 5), mediaId: "media-cam" } as TimelineElement); });
		expect(bar()).toBeNull();
	});

	test("Game + facecam opens the split layout for the clip; Keep bars, or sizing the clip, puts the bar away", async () => {
		const editor = openProject();
		await render();
		await act(async () => { land(editor, { ...video("cam2", 5, 5), mediaId: "media-cam" } as TimelineElement); });
		await act(async () => { action("split").click(); });
		expect(useSplitLayoutRequest.getState().clip).toEqual({ trackId: "t-main", elementId: "cam2" });
		expect(bar()).toBeNull();
		dom.localStorage.clear();
		await act(async () => { land(editor, { ...video("cam3", 10, 5), mediaId: "media-cam" } as TimelineElement); });
		await act(async () => { action("keep").click(); });
		expect(bar()).toBeNull();
		dom.localStorage.clear();
		await act(async () => { land(editor, { ...video("cam4", 15, 5), mediaId: "media-cam" } as TimelineElement); });
		expect(bar()).not.toBeNull();
		await act(async () => {
			editor.timeline.updateElements({ updates: [{ trackId: "t-main", elementId: "cam4", patch: { params: { "transform.scaleX": 1.2, "transform.scaleY": 1.2 } } }] });
		});
		expect(bar()).toBeNull();
		expect(dom.document.querySelector("[data-landscape-status]")?.textContent).toBe("");
		// A vertical recording into the vertical frame fits it: no bar.
		await act(async () => { land(editor, video("phone", 20, 5)); });
		expect(bar()).toBeNull();
	});
});
