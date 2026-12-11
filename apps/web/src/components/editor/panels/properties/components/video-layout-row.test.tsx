import { afterAll, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { useSplitLayoutRequest } = await import("@/reframe/components/split-layout-dialog");
const { useFacePick, startFacePick } = await import("@/reframe/components/face-pick");
const { VideoLayoutRow } = await import("./video-layout-row");
const { getPropertiesConfig } = await import("../registry");
const { SplitLayoutHost } = await import("@/reframe/components/split-layout-dialog");
const { toast } = await import("sonner");

const dom = new Window();
const keys = ["window", "document", "navigator", "Node", "HTMLElement", "IS_REACT_ACT_ENVIRONMENT"] as const;
const originals = keys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
beforeAll(() => {
	const values = { window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true };
	for (const key of keys) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: values[key] });
});
afterAll(async () => {
	EditorCore.reset();
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else delete (globalThis as Record<string, unknown>)[key];
	}
});

test("a video clip's Layout section splits it into game and facecam, or follows the face, as its menu does", async () => {
	const pause = spyOn(EditorCore.getInstance().playback, "pause").mockImplementation(() => {});
	const { createRoot } = await import("react-dom/client");
	const root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root.render(<LocaleProvider initialLocale="en"><VideoLayoutRow trackId="t1" elementId="e1" /></LocaleProvider>); });
	const button = (action: string) => dom.document.querySelector(`[data-layout-action=${action}]`) as unknown as HTMLElement;
	expect(dom.document.body.textContent).toContain("Layout");
	expect(button("split").textContent).toContain("Split into game and facecam");
	expect(button("follow").textContent).toContain("Follow the face");

	await act(async () => { button("split").click(); });
	expect(useSplitLayoutRequest.getState().clip).toEqual({ trackId: "t1", elementId: "e1" });
	// Following picks a point on the frame on screen: playback stops first.
	const lookup = spyOn(EditorCore.getInstance().timeline, "getElementsWithTracks").mockReturnValue([]);
	await act(async () => { button("follow").click(); });
	lookup.mockRestore();
	expect(pause).toHaveBeenCalledTimes(1);
	expect(useFacePick.getState().clip).toEqual({ trackId: "t1", elementId: "e1" });

	useSplitLayoutRequest.setState({ clip: null });
	useFacePick.setState({ clip: null });
	pause.mockRestore();
	await act(async () => { root.unmount(); });
});

const video = (extra: Record<string, unknown> = {}) =>
	({ id: "e1", type: "video", mediaId: "m1", startTime: 100, duration: 50, hidden: false, ...extra }) as never;

test("the Layout section is on a video clip's Transform tab, not on a transition part's", () => {
	const firstChild = (element: Record<string, unknown>) => {
		const tab = getPropertiesConfig({ element: element as never, mediaAssets: [] }).tabs.find(({ id }) => id === "transform");
		const content = tab?.content({ trackId: "t1" }) as { type?: unknown; props: { children?: unknown } };
		const children = content.props.children;
		return (Array.isArray(children) ? children[0] : content) as { type?: unknown; props?: Record<string, unknown> };
	};
	const row = firstChild(video());
	expect(row.type).toBe(VideoLayoutRow);
	expect(row.props).toEqual({ trackId: "t1", elementId: "e1" });
	expect(firstChild(video({ transitionOf: "e0" })).type).not.toBe(VideoLayoutRow);
});

test("following a face moves a playhead off the clip onto its start, and a hidden clip waits for no click", () => {
	const { playback, timeline } = EditorCore.getInstance();
	const pause = spyOn(playback, "pause").mockImplementation(() => {});
	const seek = spyOn(playback, "seek").mockImplementation(() => {});
	let now = 0;
	const time = spyOn(playback, "getCurrentTime").mockImplementation(() => now as never);
	let element = video();
	const lookup = spyOn(timeline, "getElementsWithTracks").mockImplementation(() => [{ track: {} as never, element }]);
	const clip = { trackId: "t1", elementId: "e1" };
	try {
		for (const [at, moves] of [[0, true], [100, false], [149, false], [150, true]] as const) {
			now = at;
			seek.mockClear();
			expect(startFacePick(EditorCore.getInstance(), clip)).toBe(true);
			expect(seek.mock.calls.map(([{ time: to }]) => Number(to))).toEqual(moves ? [100] : []);
			expect(useFacePick.getState().clip).toEqual(clip);
			useFacePick.setState({ clip: null });
		}
		element = video({ hidden: true });
		pause.mockClear();
		seek.mockClear();
		expect(startFacePick(EditorCore.getInstance(), clip)).toBe(false);
		expect(useFacePick.getState().clip).toBeNull();
		expect(seek).not.toHaveBeenCalled();
		expect(pause).not.toHaveBeenCalled();
	} finally {
		pause.mockRestore();
		seek.mockRestore();
		time.mockRestore();
		lookup.mockRestore();
	}
});

test("a split asked for a clip whose size is not known ends with a message, not a dialog later", async () => {
	const { timeline, media } = EditorCore.getInstance();
	const lookup = spyOn(timeline, "getElementsWithTracks").mockImplementation(() => [{ track: {} as never, element: video() }]);
	const assets = spyOn(media, "getAssets").mockReturnValue([{ id: "m1", type: "video" }] as never);
	const failed = spyOn(toast, "error").mockImplementation(() => "" as never);
	const { createRoot } = await import("react-dom/client");
	const root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	try {
		useSplitLayoutRequest.setState({ clip: { trackId: "t1", elementId: "e1" } });
		await act(async () => { root.render(<LocaleProvider initialLocale="en"><SplitLayoutHost /></LocaleProvider>); });
		expect(useSplitLayoutRequest.getState().clip).toBeNull();
		expect(failed.mock.calls).toEqual([["This clip cannot be split"]]);
	} finally {
		await act(async () => { root.unmount(); });
		useSplitLayoutRequest.setState({ clip: null });
		lookup.mockRestore();
		assets.mockRestore();
		failed.mockRestore();
	}
});
