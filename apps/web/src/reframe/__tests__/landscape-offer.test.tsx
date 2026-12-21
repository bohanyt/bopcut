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
const { UpdateProjectSettingsCommand } = await import("@/commands/project/update-project-settings");
const { createAskedRecordings, createTimelineMemory, fillUpdates, landscapeOffer, offerStands } = await import("../landscape-offer");

const VERTICAL = { width: 1080, height: 1920 };
const WIDE = { width: 1920, height: 1080 };
const wide = (id: string) => ({ id, name: `${id}.mp4`, type: "video", width: 1920, height: 1080 }) as MediaAsset;
const camera = wide("media-cam");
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
			landscapeOffer({ known: new Set(), tracks: main(cam), assets: [camera, phone], canvas: VERTICAL, asked: notAsked, ...over });
		expect(offer()).toEqual({ clip: { trackId: "t-main", elementId: "cam" }, mediaId: "media-cam" });
		// A recording the timeline had already, offered before, a wide frame, a vertical recording: none.
		expect(offer({ known: new Set(["media-cam"]) })).toBeNull();
		expect(offer({ asked: (mediaId) => mediaId === "media-cam" })).toBeNull();
		expect(offer({ canvas: WIDE })).toBeNull();
		expect(offer({ canvas: null })).toBeNull();
		expect(offer({ tracks: main(video("phone", 0, 5)) })).toBeNull();
		// A size the person or an agent chose, a lock, a size not known: none either.
		expect(offer({ tracks: main(sized(cam, 2)) })).toBeNull();
		expect(offer({ tracks: main({ ...cam, locked: true } as TimelineElement) })).toBeNull();
		expect(offer({ tracks: { ...main(cam), main: { ...main(cam).main, locked: true } as never } })).toBeNull();
		expect(offer({ assets: [{ ...camera, width: undefined } as MediaAsset] })).toBeNull();
		// A transform animation or a mask is a choice too.
		expect(offer({ tracks: main({ ...cam, animations: { "transform.positionX": {} } } as never) })).toBeNull();
		expect(offer({ tracks: main({ ...cam, masks: [{ id: "m" }] } as never) })).toBeNull();
		expect(offer({ tracks: main({ ...cam, attachedTo: { to: ["x"] } } as never) })).toBeNull();
	});

	test("the offer stands while the clip is there as it landed", () => {
		const cam = video("cam", 0, 5);
		const clip = { trackId: "t-main", elementId: "cam" };
		expect(offerStands({ tracks: main(cam), clip, canvas: VERTICAL })).toBe(true);
		expect(offerStands({ tracks: main(sized(cam, 1.5)), clip, canvas: VERTICAL })).toBe(false);
		expect(offerStands({ tracks: main(), clip, canvas: VERTICAL })).toBe(false);
		expect(offerStands({ tracks: main({ ...cam, locked: true } as TimelineElement), clip, canvas: VERTICAL })).toBe(false);
		expect(offerStands({ tracks: main({ ...cam, masks: [{ id: "m" }] } as never), clip, canvas: VERTICAL })).toBe(false);
		expect(offerStands({ tracks: main(cam), clip, canvas: WIDE })).toBe(false);
	});

	test("Fill the frame sizes every clip of the recording still as it landed, patching only the size", () => {
		const first = { ...video("cam", 0, 5), params: { opacity: 0.5 } } as TimelineElement;
		const second = { ...video("cam2", 5, 5), mediaId: "media-cam" } as TimelineElement;
		const moved = { ...video("cam3", 10, 5), mediaId: "media-cam", params: { "transform.positionX": 40 } } as TimelineElement;
		const other = video("phone", 15, 5);
		const updates = fillUpdates({ tracks: main(first, second, moved, other), mediaId: "media-cam", asset: camera, canvas: VERTICAL });
		expect(updates.map(({ elementId }) => elementId)).toEqual(["cam", "cam2"]);
		expect(updates[0].patch.params as Record<string, unknown>).toEqual({ "transform.scaleX": FILL, "transform.scaleY": FILL });
		expect(fillUpdates({ tracks: main(first), mediaId: "media-cam", asset: null, canvas: VERTICAL })).toEqual([]);
	});

	test("what a timeline had: nothing is new at first sight, recordings only add up, and a frame turning vertical makes them new", () => {
		const memory = createTimelineMemory();
		const cam = video("cam", 0, 5);
		expect(memory.look("p1/main", main(cam), VERTICAL)).toBeNull();
		expect([...memory.look("p1/main", main(), VERTICAL)!.known]).toEqual(["media-cam"]);
		// Deleted, then back with Undo (or split into a clip with a new id): still known.
		expect([...memory.look("p1/main", main({ ...cam, id: "cam-b" } as TimelineElement), VERTICAL)!.known]).toEqual(["media-cam"]);
		// Another Mix, or the same one in another project, is looked at on its own.
		expect(memory.look("p1/short", main(cam), VERTICAL)).toBeNull();
		expect(memory.look("p2/main", main(cam), WIDE)).toBeNull();
		expect([...memory.look("p2/main", main(cam), WIDE)!.known]).toEqual(["media-cam"]);
		expect([...memory.look("p2/main", main(cam), VERTICAL)!.known]).toEqual([]);
		expect([...memory.look("p2/main", main(cam), VERTICAL)!.known]).toEqual(["media-cam"]);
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

let projects = 0;
/** An editor with a project open (a new one each time: what timelines had is kept for the tab), with one camera clip on it already. */
function openProject(canvasSize = VERTICAL) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = [scene("main", main(video("cam", 0, 5)))];
	editor.project.setActiveProject({
		project: {
			metadata: { id: `p${++projects}`, name: "Short", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes,
			currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize },
		} as never,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	editor.media.setAssets({ assets: [camera, phone, ...["a", "b", "c", "d"].map((id) => wide(`media-${id}`))] });
	return editor;
}
/** A clip of recording `media` (one of the wide ones). */
const clipOf = (id: string, media: string, start: number) => ({ ...video(id, start, 5), mediaId: `media-${media}` }) as TimelineElement;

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
async function unmount() {
	await act(async () => { root?.unmount(); });
	root = null;
}
const bar = () => dom.document.querySelector("[data-landscape-bar]");
const action = (name: string) => dom.document.querySelector(`[data-landscape-action=${name}]`) as unknown as HTMLButtonElement;
const scaleOf = (editor: ReturnType<typeof openProject>, id: string) =>
	editor.scenes.getScenes()[0].tracks.main.elements.find((element) => element.id === id)?.params["transform.scaleX"];

describe("the bar under the preview", () => {
	test("not for what was on the timeline when it opened; a new landscape recording brings it, and Fill the frame fills its clips in one step", async () => {
		const editor = openProject();
		await render();
		expect(bar()).toBeNull();
		// Two cuts of one new recording, as an import or a draft brings them.
		await act(async () => { land(editor, clipOf("a1", "a", 5), { ...clipOf("a2", "a", 10), params: { opacity: 0.5 } } as TimelineElement); });
		expect(bar()?.getAttribute("aria-label")).toBe("This clip is wider than the frame.");
		expect(dom.document.querySelector("[data-landscape-status]")?.textContent).toBe("This clip is wider than the frame.");
		expect([...bar()!.querySelectorAll("button")].map((button) => button.textContent)).toEqual(["Fill the frame", "Game + facecam", "Keep bars"]);
		// On a phone, one row of buttons: two rows left the preview a thumbnail; the sentence is still read out.
		expect(bar()!.className).toContain("max-sm:flex-nowrap");
		expect(bar()!.querySelector("span")!.className).toContain("max-sm:sr-only");
		action("fill").focus();
		await act(async () => { action("fill").click(); });
		expect(bar()).toBeNull();
		// Focus stays by the preview, not on the page.
		expect(dom.document.activeElement === dom.document.querySelector("[data-landscape-status]")!.parentElement).toBe(true);
		expect(scaleOf(editor, "a1")).toBeCloseTo(FILL, 6);
		expect(scaleOf(editor, "a2")).toBeCloseTo(FILL, 6);
		expect(editor.scenes.getScenes()[0].tracks.main.elements.find(({ id }) => id === "a2")?.params.opacity).toBe(0.5);
		// The clip that was there before is another recording: left as it was.
		expect(scaleOf(editor, "cam")).toBeUndefined();
		await act(async () => { editor.command.undo(); });
		expect(scaleOf(editor, "a1")).toBeUndefined();
		expect(scaleOf(editor, "a2")).toBeUndefined();
		// Offered once for this recording: another clip of it brings no bar.
		await act(async () => { land(editor, clipOf("a3", "a", 15)); });
		expect(bar()).toBeNull();
	});

	test("a clip of a recording the timeline had, back with Undo or cut off by a split, brings no bar", async () => {
		const editor = openProject();
		await render();
		await act(async () => { editor.timeline.deleteElements({ elements: [{ trackId: "t-main", elementId: "cam" }] }); });
		await act(async () => { editor.command.undo(); });
		expect(editor.scenes.getScenes()[0].tracks.main.elements.map(({ id }) => id)).toEqual(["cam"]);
		expect(bar()).toBeNull();
		await act(async () => { land(editor, { ...video("cam-right", 5, 5), mediaId: "media-cam" } as TimelineElement); });
		expect(bar()).toBeNull();
	});

	test("Game + facecam opens the split layout for the clip; Keep bars, or sizing the clip, puts the bar away", async () => {
		const editor = openProject();
		await render();
		await act(async () => { land(editor, clipOf("a1", "a", 5)); });
		await act(async () => { action("split").click(); });
		expect(useSplitLayoutRequest.getState().clip).toEqual({ trackId: "t-main", elementId: "a1" });
		expect(bar()).toBeNull();
		await act(async () => { land(editor, clipOf("b1", "b", 10)); });
		await act(async () => { action("keep").click(); });
		expect(bar()).toBeNull();
		await act(async () => { land(editor, clipOf("c1", "c", 15)); });
		expect(bar()).not.toBeNull();
		await act(async () => {
			editor.timeline.updateElements({ updates: [{ trackId: "t-main", elementId: "c1", patch: { params: { "transform.scaleX": 1.2, "transform.scaleY": 1.2 } } }] });
		});
		expect(bar()).toBeNull();
		expect(dom.document.querySelector("[data-landscape-status]")?.textContent).toBe("");
		// A vertical recording into the vertical frame fits it: no bar.
		await act(async () => { land(editor, video("phone", 20, 5)); });
		expect(bar()).toBeNull();
	});

	test("a frame turned vertical offers the landscape clip under it", async () => {
		const editor = openProject(WIDE);
		await render();
		expect(bar()).toBeNull();
		await act(async () => {
			editor.command.execute({ command: new UpdateProjectSettingsCommand({ canvasSize: VERTICAL, canvasSizeMode: "preset" }) });
		});
		expect(bar()).not.toBeNull();
		await act(async () => { action("keep").click(); });
		expect(bar()).toBeNull();
	});

	test("the preview mounting again (fullscreen, another layout) keeps what the timeline had", async () => {
		const editor = openProject();
		await render();
		await unmount();
		// Landed while the bar was not there: still new when it comes back.
		land(editor, clipOf("d1", "d", 5));
		await render();
		expect(bar()).not.toBeNull();
		// Hidden (fullscreen), the offer waits.
		await act(async () => { root?.render(<LocaleProvider initialLocale="en"><LandscapeClipBar hidden /></LocaleProvider>); });
		expect(bar()).toBeNull();
		await act(async () => { root?.render(<LocaleProvider initialLocale="en"><LandscapeClipBar /></LocaleProvider>); });
		expect(bar()).not.toBeNull();
	});
});
