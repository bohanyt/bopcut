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
const { useFacePick } = await import("@/reframe/components/face-pick");
const { VideoLayoutRow } = await import("./video-layout-row");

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
	await act(async () => { button("follow").click(); });
	expect(pause).toHaveBeenCalledTimes(1);
	expect(useFacePick.getState().clip).toEqual({ trackId: "t1", elementId: "e1" });

	useSplitLayoutRequest.setState({ clip: null });
	useFacePick.setState({ clip: null });
	pause.mockRestore();
	await act(async () => { root.unmount(); });
});
