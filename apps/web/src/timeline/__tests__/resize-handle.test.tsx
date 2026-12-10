import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { LocaleProvider } = await import("@/i18n/provider");
const { ResizeHandle } = await import("@/timeline/components/timeline-element");
const { getTrackHeight } = await import("@/timeline/components/track-layout");

const dom = new Window();
const globals = { window: dom, document: dom.document, navigator: dom.navigator, HTMLElement: dom.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true };
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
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

test("the trim handles cover the clip's own row, not its keyframe lanes (a keyframe at the clip's start is clickable)", async () => {
	const { createRoot } = await import("react-dom/client");
	const host = dom.document.body.appendChild(dom.document.createElement("div"));
	const root = createRoot(host as never);
	const height = getTrackHeight({ type: "graphic" });
	const element = { id: "box", type: "graphic" } as never;
	await act(async () => {
		root.render(
			<LocaleProvider initialLocale="en">
				<ResizeHandle side="left" element={element} height={height} onResizeStart={() => {}} />
				<ResizeHandle side="right" element={element} height={height} onResizeStart={() => {}} />
			</LocaleProvider>,
		);
	});
	const handles = [...dom.document.querySelectorAll("button")];
	expect(handles.map((handle) => handle.getAttribute("aria-label"))).toEqual(["Left resize handle", "Right resize handle"]);
	for (const handle of handles) {
		expect(handle.style.height).toBe(`${height}px`);
		expect(handle.className.split(/\s+/)).not.toContain("bottom-0");
	}
	await act(async () => root.unmount());
});

test("the trim handles sit above the keyframe marks on the clip's row (a keyframe at the clip's end leaves the edge draggable)", async () => {
	const { createRoot } = await import("react-dom/client");
	const host = dom.document.body.appendChild(dom.document.createElement("div"));
	const root = createRoot(host as never);
	const element = { id: "box", type: "graphic" } as never;
	await act(async () => {
		root.render(
			<LocaleProvider initialLocale="en">
				<ResizeHandle side="left" element={element} height={40} onResizeStart={() => {}} />
				<ResizeHandle side="right" element={element} height={40} onResizeStart={() => {}} />
			</LocaleProvider>,
		);
	});
	const layer = (className: string) => Math.max(0, ...[...className.matchAll(/(?<![\w-])z-(\d+)(?![\w-])/g)].map((match) => Number(match[1])));
	// The marks come after the handles in the clip, so a handle needs a higher layer to stay on top.
	const source = await Bun.file(new URL("../components/timeline-element.tsx", import.meta.url)).text();
	const marks = source.slice(source.indexOf("export function KeyframeIndicators"), source.indexOf("aria-pressed={isIndicatorSelected}"));
	const markLayer = layer(marks.match(/className=\{cn\("([^"]*cursor-grab[^"]*)"/)![1]);
	for (const handle of dom.document.querySelectorAll("button")) expect(layer(handle.className)).toBeGreaterThan(markLayer);
	await act(async () => root.unmount());
});
