import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { LocaleProvider } = await import("@/i18n/provider");
const { EdgeTrimZone, ResizeHandle } = await import("@/timeline/components/timeline-element");
const { EDITOR_STYLES, trimsAnyClipEdge } = await import("@/editor/editor-style");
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

test("the trim handles come after the keyframe marks in the clip, with no layer of their own", async () => {
	// Painted in the clip's order, they are above a keyframe at the clip's start or end (a trim leaves one
	// there), while a neighbouring clip, later on the track, still keeps its own edge.
	const source = await Bun.file(new URL("../components/timeline-element.tsx", import.meta.url)).text();
	const clip = source.slice(source.indexOf("const renderContent = ("), source.indexOf("<PixelsPerSecondContext.Provider"));
	expect(clip.indexOf("{indicators}")).toBeGreaterThan(-1);
	expect(clip.indexOf("<ResizeHandle side=\"left\"")).toBeGreaterThan(clip.indexOf("{indicators}"));
	expect(clip.indexOf("<ResizeHandle side=\"right\"")).toBeGreaterThan(clip.indexOf("{indicators}"));
	expect(source.match(/<ResizeHandle\b/g)).toHaveLength(2);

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
	for (const handle of dom.document.querySelectorAll("button")) {
		expect(handle.className).not.toMatch(/(?<![\w-])z-/);
		expect(handle.className.split(/\s+/)).toContain("pointer-events-auto");
	}
	await act(async () => root.unmount());
});

test("Premiere Pro, After Effects and Filmora trim any clip at its edge; bopcut and CapCut only the selected one (#1420)", async () => {
	expect(EDITOR_STYLES.filter(trimsAnyClipEdge)).toEqual(["premiere", "after-effects", "resolve", "filmora"]);
	const { createRoot } = await import("react-dom/client");
	const host = dom.document.createElement("div");
	dom.document.body.appendChild(host);
	const root = createRoot(host as never);
	const element = { id: "clip", type: "video" } as never;
	const starts: { side: string; element: unknown }[] = [];
	const onResizeStart = ({ side, element: pressed }: { side: string; element: unknown }) => starts.push({ side, element: pressed });
	const clicks: unknown[] = [];
	const onElementClick = ({ element: clicked }: { element: unknown }) => clicks.push(clicked);
	const presses: { target: unknown; ctrlKey: boolean; button: number; clientX: number }[] = [];
	// As the clip's controller does: it stops the press and measures where on the clip it was.
	const onElementMouseDown = ({ event }: { event: { currentTarget: Element; ctrlKey: boolean; button: number; clientX: number; stopPropagation: () => void } }) => {
		event.stopPropagation();
		event.currentTarget.getBoundingClientRect();
		presses.push({ target: event.currentTarget, ctrlKey: event.ctrlKey, button: event.button, clientX: event.clientX });
	};
	let outside = 0;
	await act(async () => {
		root.render(
			<div onMouseDown={() => { outside++; }}>
				<div data-zones="">
					<EdgeTrimZone side="left" element={element} height={40} onResizeStart={onResizeStart} onElementClick={onElementClick} onElementMouseDown={onElementMouseDown} />
					<EdgeTrimZone side="right" element={element} height={40} onResizeStart={onResizeStart} onElementClick={onElementClick} onElementMouseDown={onElementMouseDown} />
				</div>
			</div>,
		);
	});
	const zones = [...host.querySelectorAll("[data-edge-trim]")];
	expect(zones.map((zone) => [zone.getAttribute("data-edge-trim"), zone.getAttribute("aria-hidden")])).toEqual([["left", "true"], ["right", "true"]]);
	// Inside the clip's edges (a selected neighbour keeps its side of the seam), and a pen or finger trims.
	expect(zones[0].className.split(/\s+/)).toEqual(expect.arrayContaining(["left-0", "cursor-w-resize", "touch-none"]));
	expect(zones[1].className.split(/\s+/)).toEqual(expect.arrayContaining(["right-0", "cursor-e-resize", "touch-none"]));
	// No keyboard stop: the selected clip's handle is the slider.
	expect(host.querySelectorAll("button, [tabindex]").length).toBe(0);
	for (const zone of zones) zone.dispatchEvent(new dom.MouseEvent("mousedown", { bubbles: true, button: 0 }) as never);
	expect(starts).toEqual([{ side: "left", element }, { side: "right", element }]);
	// A click without a drag selects the clip; the click that ends a trim does not.
	zones[0].dispatchEvent(new dom.MouseEvent("mousedown", { bubbles: true, button: 0, clientX: 10 }) as never);
	zones[0].dispatchEvent(new dom.MouseEvent("click", { bubbles: true, button: 0, clientX: 11 }) as never);
	expect(clicks).toEqual([element]);
	zones[1].dispatchEvent(new dom.MouseEvent("mousedown", { bubbles: true, button: 0, clientX: 10 }) as never);
	zones[1].dispatchEvent(new dom.MouseEvent("click", { bubbles: true, button: 0, clientX: 60 }) as never);
	expect(clicks).toEqual([element]);
	expect(presses).toEqual([]);
	// Ctrl or Shift: the press is the clip's own, measured on the whole clip (the zones' layer), and goes no further.
	starts.length = 0;
	outside = 0;
	zones[1].dispatchEvent(new dom.MouseEvent("mousedown", { bubbles: true, button: 0, clientX: 10, ctrlKey: true }) as never);
	zones[0].dispatchEvent(new dom.MouseEvent("mousedown", { bubbles: true, button: 0, clientX: 10, shiftKey: true }) as never);
	const layer = host.querySelector("[data-zones]");
	expect(presses.map(({ ctrlKey, button, clientX }) => [ctrlKey, button, clientX])).toEqual([[true, 0, 10], [false, 0, 10]]);
	expect(presses.every(({ target }) => target === layer)).toBe(true);
	expect(starts).toEqual([]);
	expect(outside).toBe(0);
	// Its click selects nothing more: the press did.
	zones[1].dispatchEvent(new dom.MouseEvent("click", { bubbles: true, button: 0, clientX: 10, ctrlKey: true }) as never);
	expect(clicks).toEqual([element]);
	// A right button press with Ctrl is not the clip's left press.
	zones[1].dispatchEvent(new dom.MouseEvent("mousedown", { bubbles: true, button: 2, clientX: 10, ctrlKey: true }) as never);
	expect(presses).toHaveLength(2);
	await act(async () => root.unmount());

	// On the clip: unselected, not locked, wide enough, mouse only, and after the keyframe marks like the handles.
	const source = (await Bun.file(new URL("../components/timeline-element.tsx", import.meta.url)).text()).replace(/\r\n/g, "\n");
	const clip = source.slice(source.indexOf("const renderContent = ("), source.indexOf("<PixelsPerSecondContext.Provider"));
	expect(clip).toContain("{!isSelected && trimsAnyClipEdge(style) && !(element.locked || track.locked) && elementWidth >= EDGE_TRIM_MIN_WIDTH_PX && (");
	expect(clip).toContain('className="pointer-events-none absolute inset-x-0 top-0 bottom-0 pointer-coarse:hidden"');
	expect(clip.indexOf("<EdgeTrimZone side=\"left\"")).toBeGreaterThan(clip.indexOf("{indicators}"));
});
