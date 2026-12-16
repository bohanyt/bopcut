import { afterAll, afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { toast } from "sonner";
import { fixture, getHost, video } from "@/timeline/__tests__/compound-fixtures";
import type { RetimeConfig, TimelineElement, VideoElement } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm/ticks";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
// Loaded before the globals below: some modules choose their code by the presence of a document.
const { EditorCore } = await import("@/core");
const { useEditor } = await import("@/editor/use-editor");
const { LocaleProvider } = await import("@/i18n/provider");
const { useEditorActions } = await import("@/actions/use-editor-actions");
const { useKeybindingsListener } = await import("@/actions/use-keybindings");
const { useKeybindingsStore } = await import("@/actions/keybindings-store");
const { SpeedTab } = await import("./speed-tab");
const { slowDownHere } = await import("./slow-down-here");

const s = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const RAMP: RetimeConfig = { rate: 1, points: [{ time: s(0), rate: 1 }, { time: s(5), rate: 1 }, { time: s(10), rate: 1 }] };

const dom = new Window();
const globals = {
	window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, Element: dom.Element, HTMLElement: dom.HTMLElement,
	HTMLInputElement: dom.HTMLInputElement, IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root | null = null;

function setup(elements: TimelineElement[]) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	getHost(scenes).tracks.main.elements = elements as VideoElement[];
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes, currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	return editor;
}
const stored = (id = "bg") => EditorCore.getInstance().scenes.getActiveScene().tracks.main.elements.find((element) => element.id === id) as VideoElement;
const find = (selector: string) => dom.document.querySelector(selector) as unknown as HTMLElement;
const point = (index: number) => find(`[data-ramp-point="${index}"]`);
const button = (text: string) => [...dom.document.querySelectorAll("button")].find((node) => node.textContent?.trim() === text) as unknown as HTMLElement;
const click = (target: HTMLElement) => act(async () => target.click());

function Panel({ keys }: { keys: boolean }) {
	useEditor((e) => e.scenes.getActiveSceneOrNull());
	const element = stored();
	return <>{keys && <Keys />}{element && <SpeedTab element={element} trackId="t-main" />}</>;
}
function Keys() {
	useEditorActions();
	useKeybindingsListener();
	return null;
}

async function render(retime?: RetimeConfig, { next, keys = false }: { next?: TimelineElement; keys?: boolean } = {}) {
	const editor = setup([{ ...video("bg", 0, 10), ...(retime && { retime }) } as VideoElement, ...(next ? [next] : [])]);
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en"><Panel keys={keys} /></LocaleProvider>); });
	return editor;
}
function size() {
	find("[data-ramp-plot]").getBoundingClientRect = () => ({ left: 0, top: 0, right: 200, bottom: 100, width: 200, height: 100, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
}
async function pointer(target: Element, type: string, x: number, y: number) {
	await act(async () => {
		target.dispatchEvent(new dom.PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, button: 0 }) as never);
	});
}
async function key(target: Element, name: string) {
	const event = new dom.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true });
	await act(async () => { target.dispatchEvent(event as never); });
	return event;
}

beforeAll(() => {
	for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
	const proto = dom.HTMLElement.prototype as unknown as { setPointerCapture: () => void; releasePointerCapture: () => void };
	proto.setPointerCapture = () => {};
	proto.releasePointerCapture = () => {};
});
afterEach(async () => {
	await act(async () => { root?.unmount(); });
	root = null;
	dom.document.body.innerHTML = "";
	EditorCore.reset();
});
afterAll(async () => {
	await dom.close();
	for (const [name, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, name, descriptor);
		else Reflect.deleteProperty(globalThis, name);
	}
});

test("a clip without a ramp has the ready-made ones and no graph; one makes a ramp at the playhead in one Undo step", async () => {
	const editor = await render();
	expect(find("[data-ramp-graph]")).toBeNull();
	expect([...dom.document.querySelectorAll("[data-ramp-preset]")].map((node) => node.textContent)).toEqual([
		"Ease into slow motion", "Ease out of slow motion", "Speed up in the middle", "Slow down on a moment",
	]);
	editor.playback.seek({ time: s(3) });
	await click(find('[data-ramp-preset="slowIn"]'));
	const { points, rate } = stored().retime ?? {};
	expect(rate).toBe(1);
	expect(points?.map((item) => item.rate)).toEqual([1, 0.3]);
	// Around the playhead, and the clip got longer.
	expect(points![0].time).toBeLessThan(s(3));
	expect(points![1].time).toBeGreaterThan(s(3));
	expect(stored().duration).toBeGreaterThan(s(10));
	expect(find("[data-ramp-graph]")).not.toBeNull();
	await act(async () => { editor.command.undo(); });
	expect(stored().retime).toBeUndefined();
	expect(editor.command.canUndo()).toBe(false);
	expect(find("[data-ramp-graph]")).toBeNull();
});

test("dragging a point is previewed while it moves and is one Undo step when let go", async () => {
	const editor = await render(RAMP);
	size();
	expect(point(1).getAttribute("aria-valuetext")).toBe("1x at 5 s");
	await pointer(point(1), "pointerdown", 100, 41);
	await pointer(point(1), "pointermove", 110, 60);
	await pointer(point(1), "pointermove", 120, 70);
	expect(stored().retime?.points?.[1].rate).toBe(1);
	const shown = (editor.timeline.getPreviewTracks()?.main.elements[0] as VideoElement).retime?.points?.[1];
	expect(shown?.time).toBe(s(6));
	expect(find("[data-ramp-readout]").textContent).toStartWith(`${shown?.rate}x`);
	await pointer(point(1), "pointerup", 120, 70);
	expect(stored().retime?.points?.[1]).toEqual(shown!);
	expect(find("[data-ramp-readout]")).toBeNull();
	expect(editor.timeline.isPreviewActive()).toBe(false);
	await act(async () => { editor.command.undo(); });
	expect(stored().retime).toEqual(RAMP);
	expect(editor.command.canUndo()).toBe(false);
});

test("a press without a move only picks the point; a cancelled drag (Escape) puts it back", async () => {
	const editor = await render(RAMP);
	size();
	await pointer(point(2), "pointerdown", 200, 41);
	await pointer(point(2), "pointerup", 201, 41);
	expect(point(2).getAttribute("aria-current")).toBe("true");
	await pointer(point(1), "pointerdown", 100, 41);
	await pointer(point(1), "pointermove", 100, 90);
	expect(editor.timeline.isPreviewActive()).toBe(true);
	await act(async () => { editor.timeline.cancelPreviewGesture(); });
	expect(editor.timeline.isPreviewActive()).toBe(false);
	expect(point(1).getAttribute("aria-valuenow")).toBe("1");
	await pointer(point(1), "pointermove", 100, 20);
	await pointer(point(1), "pointerup", 100, 20);
	expect(stored().retime).toEqual(RAMP);
	expect(editor.command.canUndo()).toBe(false);
});

test("a drag with no room for the longer clip says so and leaves the clip as it was", async () => {
	const warning = spyOn(toast, "warning");
	try {
		const editor = await render(RAMP, { next: video("after", 10, 2) });
		size();
		await pointer(point(1), "pointerdown", 100, 41);
		await pointer(point(1), "pointermove", 100, 80);
		// The point stays under the pointer meanwhile.
		expect(Number(point(1).getAttribute("aria-valuenow"))).toBeLessThan(0.5);
		await pointer(point(1), "pointerup", 100, 80);
		expect(warning).toHaveBeenCalledWith("This speed would overlap the next clip. Enable Ripple or make room on the track.");
		expect(stored().retime).toEqual(RAMP);
		expect(point(1).getAttribute("aria-valuenow")).toBe("1");
		expect(editor.command.canUndo()).toBe(false);
	} finally {
		warning.mockRestore();
	}
});

test("a double-click adds a point where it is, the button adds one at the playhead, and neither doubles a point", async () => {
	const editor = await render(RAMP);
	size();
	await act(async () => { find("[data-ramp-plot]").dispatchEvent(new dom.MouseEvent("dblclick", { bubbles: true, clientX: 50, clientY: 10 }) as never); });
	expect(stored().retime?.points?.map(({ time }) => time)).toEqual([s(0), s(2.5), s(5), s(10)]);
	expect(point(1).getAttribute("aria-current")).toBe("true");
	await act(async () => { editor.playback.seek({ time: s(7) }); });
	expect(find("[data-ramp-playhead]").style.left).toBe("70%");
	await click(button("Add point at playhead"));
	expect(stored().retime?.points?.map(({ time }) => time)).toEqual([s(0), s(2.5), s(5), s(7), s(10)]);
	await click(button("Add point at playhead"));
	expect(stored().retime?.points).toHaveLength(5);
});

test("the picked point's speed is typed, and its way to the next point picked; the last one has no next", async () => {
	await render(RAMP);
	const field = find("input[aria-label='Speed at this point']") as HTMLInputElement;
	await act(async () => field.focus());
	await act(async () => {
		const set = Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")?.set;
		set?.call(field, "0.25");
		field.dispatchEvent(new dom.Event("input", { bubbles: true }) as never);
	});
	expect(point(0).getAttribute("aria-valuenow")).toBe("0.25");
	expect(stored().retime?.points?.[0].rate).toBe(1);
	await act(async () => field.blur());
	expect(stored().retime?.points?.[0].rate).toBe(0.25);
	await click(find('[data-ramp-easing="hold"]'));
	expect(stored().retime?.points?.[0]).toEqual({ time: s(0), rate: 0.25, easing: "hold" });
	await act(async () => point(2).focus());
	expect(find("[data-ramp-easing]")).toBeNull();
});

test("arrows move a point reached with Tab, and Delete removes the point, not the clip, also after a click", async () => {
	useKeybindingsStore.getState().resetToDefaults();
	const editor = await render(RAMP, { keys: true });
	size();
	await act(async () => editor.selection.setSelectedElements({ elements: [{ trackId: "t-main", elementId: "bg" }] }));
	await key(dom.document.body as never, "Tab");
	await act(async () => point(1).focus());
	await key(point(1), "ArrowUp");
	expect(stored().retime?.points?.[1].rate).toBe(1.05);
	await pointer(point(2), "pointerdown", 200, 41);
	await pointer(point(2), "pointerup", 200, 41);
	await key(point(2), "Delete");
	expect(stored().retime?.points).toHaveLength(2);
	// The next one has the focus, so Delete goes on there; without its last two the clip has its one speed.
	expect(dom.document.activeElement?.getAttribute("data-ramp-point")).toBe("1");
	await key(point(1), "Backspace");
	expect(stored()).toBeDefined();
	expect(stored().retime?.points).toBeUndefined();
});

test("mute and pitch keep the ramp, the speed field names it, and one speed replaces it", async () => {
	await render(RAMP);
	const toggle = (label: string) => {
		const id = [...dom.document.querySelectorAll("label")].find((node) => node.textContent === label)?.getAttribute("for");
		return dom.document.getElementById(id ?? "") as unknown as HTMLElement;
	};
	await click(toggle("Mute sound during the ramp"));
	expect(stored().retime).toEqual({ ...RAMP, muteRamp: true });
	await click(toggle("Pitch follows speed"));
	expect(stored().retime).toEqual({ ...RAMP, muteRamp: true, maintainPitch: true });
	await click(toggle("Mute sound during the ramp"));
	expect(stored().retime).toEqual({ ...RAMP, maintainPitch: true });

	const field = find("input[aria-label='Speed']") as HTMLInputElement;
	expect([field.value, field.placeholder]).toEqual(["", "Speed ramp"]);
	expect(find("[data-speed-replaces-ramp]").textContent).toBe("Setting one speed replaces the speed ramp.");
	await act(async () => field.focus());
	await act(async () => {
		Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")?.set?.call(field, "2");
		field.dispatchEvent(new dom.Event("input", { bubbles: true }) as never);
	});
	await act(async () => field.blur());
	expect(stored().retime).toEqual({ rate: 2, maintainPitch: true });
	expect(find("[data-speed-replaces-ramp]")).toBeNull();
});

test("Remove speed ramp goes back to the clip's one speed", async () => {
	await render({ ...RAMP, rate: 2, muteRamp: true });
	await click(find("[data-ramp-remove]"));
	expect(stored().retime).toEqual({ rate: 2 });
	expect(stored().duration).toBe(s(5));
	expect(find("[data-ramp-graph]")).toBeNull();
});

test("points outside the part the clip plays are counted, not drawn", async () => {
	await render({ rate: 1, points: [{ time: s(2), rate: 1 }, { time: s(40), rate: 1 }] });
	expect(dom.document.querySelectorAll("[data-ramp-point]")).toHaveLength(1);
	expect(find("[data-ramp-length]").textContent).toBe("Clip length: 10 s · 1 more point(s) outside the part this clip plays");
});

test("a short ramp opens zoomed in, and zooming out shows the whole clip", async () => {
	const editor = await render();
	editor.playback.seek({ time: s(5) });
	await click(find('[data-ramp-preset="slowMoment"]'));
	const zoomOut = () => find("[aria-label='Zoom the graph out']") as HTMLButtonElement;
	expect(dom.document.querySelectorAll("[data-ramp-point]")).toHaveLength(4);
	expect(find("[data-ramp-length]").textContent).toContain(" s of ");
	const apart = () => Number.parseFloat(point(3).style.left) - Number.parseFloat(point(0).style.left);
	expect(apart()).toBeCloseTo(50, 0);
	for (let step = 0; step < 5 && !zoomOut().disabled; step++) await click(zoomOut());
	expect(find("[data-ramp-length]").textContent).toStartWith("Clip length: ");
	expect(apart()).toBeLessThan(15);
	await click(find("[aria-label='Zoom the graph in']"));
	expect(zoomOut().disabled).toBe(false);
});

test("Slow down here slows the selected clip, or else the one under the playhead, and says why when it cannot", () => {
	const info = spyOn(toast, "info");
	const warning = spyOn(toast, "warning");
	try {
		let editor = setup([video("a", 0, 4), video("b", 6, 4)]);
		editor.playback.seek({ time: s(8) });
		slowDownHere(editor);
		expect(stored("a").retime).toBeUndefined();
		expect(Math.min(...stored("b").retime!.points!.map(({ rate }) => rate))).toBe(0.3);
		expect(stored("b").duration).toBeGreaterThan(s(4));
		expect(editor.command.getUndoLabel()).toBe("timeline.slowDownHere");
		editor.command.undo();
		expect([stored("b").retime, editor.command.canUndo()]).toEqual([undefined, false]);

		// A selected clip away from the playhead: nothing changes.
		editor.selection.setSelectedElements({ elements: [{ trackId: "t-main", elementId: "a" }] });
		slowDownHere(editor);
		expect(info).toHaveBeenLastCalledWith("Put the playhead on a video or audio clip first.", { id: "slow-down-here" });
		expect(editor.command.canUndo()).toBe(false);

		editor = setup([video("a", 0, 4), video("b", 4, 4)]);
		editor.playback.seek({ time: s(2) });
		slowDownHere(editor);
		expect(warning).toHaveBeenLastCalledWith("This speed would overlap the next clip. Enable Ripple or make room on the track.");

		editor = setup([{ ...video("a", 0, 4), locked: true } as VideoElement]);
		editor.playback.seek({ time: s(2) });
		slowDownHere(editor);
		expect(warning).toHaveBeenLastCalledWith("This speed would change or run into a locked clip. Unlock it or make room on the track.");
		expect([stored("a").retime, editor.command.canUndo()]).toEqual([undefined, false]);
	} finally {
		info.mockRestore();
		warning.mockRestore();
	}
});
