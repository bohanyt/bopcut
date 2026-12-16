import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act, createRef } from "react";
import type { Root } from "react-dom/client";
import type { AudioElement, ImageElement, SceneTracks, VideoElement } from "@/timeline";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
// Loaded before the globals below: some modules choose their code by the presence of a document.
const { EditorCore } = await import("@/core");
const { invokeAction } = await import("@/actions");
const { useEditorActions } = await import("@/actions/use-editor-actions");
const { useKeybindingsListener } = await import("@/actions/use-keybindings");
const { useKeybindingsStore } = await import("@/actions/keybindings-store");
const { LocaleProvider } = await import("@/i18n/provider");
const { BASE_TIMELINE_PIXELS_PER_SECOND } = await import("@/timeline/scale");
const { CutZones, cutZoneBox, FineTrimMarks } = await import("@/timeline/components/cut-zones");
const { FineTrimPanel } = await import("@/timeline/components/fine-trim-panel");
const { FineTrimToolMark, FINE_TRIM_TOOLS, toolsForClip } = await import("@/timeline/components/fine-trim-tools");
const { useTimelineKeyboard } = await import("@/timeline/components/timeline-keyboard");
const { useFineTrim } = await import("@/timeline/hooks/use-fine-trim");
const { FINE_TRIM_SHOWN_MS, useFineTrimStore } = await import("@/timeline/fine-trim-store");
const { useTimelineStore } = await import("@/timeline/timeline-store");
const { useEditor } = await import("@/editor/use-editor");

const dom = new Window();
const globals = {
	window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, Element: dom.Element, HTMLElement: dom.HTMLElement,
	HTMLInputElement: dom.HTMLInputElement, HTMLButtonElement: dom.HTMLButtonElement, MouseEvent: dom.MouseEvent, CSS: dom.CSS, IS_REACT_ACT_ENVIRONMENT: true,
};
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

const T = (seconds: number) => mediaTime({ ticks: Math.round(seconds * TICKS_PER_SECOND) });
const FRAME = TICKS_PER_SECOND / 30;
/** 3 px a frame. */
const ZOOM = 90 / BASE_TIMELINE_PIXELS_PER_SECOND;
const PX = 3;

const video = (id: string, start: number, from = 3) => ({
	id, type: "video", name: id, mediaId: `m-${id}`, startTime: T(start), duration: T(2), trimStart: T(from), trimEnd: T(8 - from), sourceDuration: T(10), params: {},
}) as VideoElement;
const picture = (id: string, start: number) => ({ id, type: "image", name: id, mediaId: `m-${id}`, startTime: T(start), duration: T(2), trimStart: T(0), trimEnd: T(0), params: {} }) as ImageElement;
const sound = (id: string, start: number) => ({ ...video(id, start), type: "audio", sourceType: "upload" }) as unknown as AudioElement;

/** A, B (starting 0.5 s into its recording) and C touch; D, a picture, stands alone. Two sounds touch under them. */
const tracks = (): SceneTracks => ({
	main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [video("A", 0), video("B", 2, 0.5), video("C", 4), picture("D", 10)] },
	overlay: [],
	audio: [{ id: "t-audio", name: "Audio", type: "audio", muted: false, elements: [sound("S1", 0), sound("S2", 2)] }],
});

const editor = () => EditorCore.getInstance();
const now = () => editor().scenes.getActiveScene().tracks;
const shown = () => editor().timeline.getPreviewTracks() ?? now();
const clipOf = (from: SceneTracks, id: string) => [from.main, ...from.audio].flatMap((track) => [...track.elements]).find((element) => element.id === id)!;
/** Where clips are, in frames: start, length, start in the recording. */
const spans = (from: SceneTracks, ...ids: string[]) => ids.map((id) => {
	const { startTime, duration, trimStart } = clipOf(from, id);
	return [startTime, duration, trimStart].map((time) => Math.round(time / FRAME));
});
const START = [[0, 60, 90], [60, 60, 15], [120, 60, 90]];
const steps = () => {
	let count = 0;
	act(() => { while (editor().command.canUndo()) { editor().command.undo(); count++; } });
	return count;
};

let root: Root;
const normalPresses: string[] = [];

/** The rows as the timeline draws them, with plain boxes for the clips. */
function Rows() {
	useEditorActions();
	useKeybindingsListener();
	const scroll = createRef<HTMLDivElement>();
	const all = useEditor((e) => e.scenes.getActiveScene().tracks);
	const selected = useEditor((e) => e.selection.getSelectedElements());
	const ids = new Set(selected.map(({ elementId }) => elementId));
	const { onCutPress, onClipPress } = useFineTrim({ zoomLevel: ZOOM, tracksScrollRef: scroll, onElementMouseDown: ({ element }) => { normalPresses.push(element.id); } });
	const rows = [all.main, ...all.audio];
	const keyboard = useTimelineKeyboard(rows, () => []);
	return (
		<>
			<FineTrimToolMark />
			<div {...keyboard.bindings}>
				{rows.map((track) => (
					<div key={track.id} data-timeline-track-id={track.id}>
						{track.elements.map((element) => (
							<div
								key={element.id}
								data-timeline-element-id={element.id}
								onPointerDown={(event) => onClipPress({ event, element, track })}
								onMouseDown={(event) => onClipPress({ event, element, track })}
								onClick={() => editor().selection.setSelectedElements({ elements: [{ trackId: track.id, elementId: element.id }] })}
							>
								{ids.has(element.id) && <button type="button" data-handle={element.id}>handle</button>}
							</div>
						))}
						<CutZones track={track} zoomLevel={ZOOM} selectedIds={ids} windowStart={0} windowEnd={Infinity} onPress={onCutPress} onClipPress={onClipPress} />
						<FineTrimMarks trackId={track.id} zoomLevel={ZOOM} height={44} />
					</div>
				))}
			</div>
			<FineTrimPanel />
		</>
	);
}

beforeEach(async () => {
	EditorCore.reset();
	editor().save.stop();
	const scenes = [{ id: "main", name: "main", isMain: true, tracks: tracks(), bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0) }];
	editor().project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes, currentSceneId: "main", settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor().scenes.setScenes({ scenes: scenes as never, activeSceneId: "main" });
	if (useTimelineStore.getState().snappingEnabled) useTimelineStore.getState().toggleSnapping();
	normalPresses.length = 0;
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root.render(<LocaleProvider initialLocale="en"><Rows /></LocaleProvider>); });
});
afterEach(async () => {
	await act(async () => { root.unmount(); });
	dom.document.body.innerHTML = "";
	useKeybindingsStore.getState().setEditorStyle("bopcut");
	EditorCore.reset();
});

const query = (selector: string) => dom.document.querySelector(selector) as unknown as HTMLElement | null;
const zone = (after: string) => query(`[data-cut-zone="${after}"]`)!;
const clip = (id: string) => query(`[data-timeline-element-id="${id}"]`)!;
const text = (selector: string) => query(selector)?.textContent ?? null;
const run = (work: () => void) => act(async () => { work(); });
const mouse = (target: unknown, type: string, init: Record<string, unknown> = {}) =>
	run(() => { (target as HTMLElement).dispatchEvent(new dom.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...init }) as unknown as Event); });
const down = (target: unknown, init?: Record<string, unknown>) => mouse(target, "mousedown", { clientX: 500, ...init });
const moveTo = (frames: number, extra = 0) => mouse(dom.document, "mousemove", { clientX: 500 + frames * PX + extra });
const up = () => mouse(dom.document, "mouseup");
const key = async (name: string, init: Record<string, unknown> = {}) => {
	const event = new dom.KeyboardEvent("keydown", { key: name, code: name.length === 1 ? `Key${name.toUpperCase()}` : name, bubbles: true, cancelable: true, ...init });
	await run(() => { (dom.document.activeElement ?? dom.document.body).dispatchEvent(event as never); });
	return event.defaultPrevented;
};
const select = (...ids: string[]) => run(() => editor().selection.setSelectedElements({
	elements: ids.map((elementId) => ({ trackId: elementId.startsWith("S") ? "t-audio" : "t-main", elementId })),
}));
const tool = () => useFineTrimStore.getState().tool;

describe("the cut and the trim handles", () => {
	const cut = { before: video("A", 0), after: video("B", 2) };
	const box = (pixelsPerSecond: number, touch = false, rowHeight = 44) => cutZoneBox({ cut, pixelsPerTick: pixelsPerSecond / TICKS_PER_SECOND, rowHeight, touch });

	test("the cut takes the bottom of the row, a few pixels each side; the handles keep the rest", () => {
		expect(box(90)).toEqual({ left: 174, width: 12, top: 26, height: 18, cutAt: 6 });
		expect(box(90, true, 52)).toEqual({ left: 166, width: 28, top: 31, height: 21, cutAt: 14 });
	});

	test("it takes no more than a quarter of a narrow clip, and leaves a very narrow one alone", () => {
		expect(box(8)).toMatchObject({ width: 8, cutAt: 4 });
		expect(box(5)).toBeNull();
	});

	test("every cut has one, also between sounds; a gap and a locked clip have none", async () => {
		const zones = () => [...dom.document.querySelectorAll("[data-cut-zone]")].map((node) => node.getAttribute("data-cut-zone"));
		expect(zones()).toEqual(["B", "C", "S2"]);
		await run(() => editor().timeline.updateElements({ updates: [{ trackId: "t-main", elementId: "C", patch: { locked: true } }] as never }));
		expect(zones()).toEqual(["B", "S2"]);
	});

	test("it is a named slider, and a Tab stop only beside a selected clip, after the clip's own controls", async () => {
		expect([zone("B").getAttribute("role"), zone("B").getAttribute("aria-label"), zone("B").getAttribute("aria-valuetext")]).toEqual(["slider", "Cut between A and B", "Cut at 2 s"]);
		expect(zone("B").tabIndex).toBe(-1);
		await select("B");
		expect([zone("B").tabIndex, zone("C").tabIndex, zone("S2").tabIndex]).toEqual([0, 0, -1]);
		const handle = query('[data-handle="B"]')!;
		handle.focus();
		await key("Tab");
		expect(dom.document.activeElement as unknown).toBe(zone("B"));
		await key("Tab");
		expect(dom.document.activeElement as unknown).toBe(zone("C"));
		await key("Tab", { shiftKey: true });
		await key("Tab", { shiftKey: true });
		expect(dom.document.activeElement as unknown).toBe(handle);
	});

	test("with Ctrl or Shift, and with the right button, the press is the clip's", async () => {
		await down(zone("B"), { ctrlKey: true });
		await mouse(zone("B"), "click", { ctrlKey: true });
		await down(zone("B"), { button: 2 });
		expect(normalPresses).toEqual(["B", "B"]);
		expect(useFineTrimStore.getState().picked).toBeNull();
		let menus = 0;
		clip("B").addEventListener("contextmenu", () => { menus++; });
		await mouse(zone("B"), "contextmenu", { button: 2, clientX: 500 });
		expect(menus).toBe(1);
	});
});

describe("dragging the cut, with no tool on", () => {
	test("rolls it: shown while it moves, one Undo step when it is let go", async () => {
		await down(zone("B"));
		await moveTo(5);
		await moveTo(10);
		expect(spans(now(), "A", "B", "C")).toEqual(START);
		expect(spans(shown(), "A", "B", "C")).toEqual([[0, 70, 90], [70, 50, 25], [120, 60, 90]]);
		expect(query("[data-fine-trim-mark]")!.style.left).toBe(`${70 * PX}px`);
		await up();
		expect(spans(now(), "A", "B", "C")).toEqual([[0, 70, 90], [70, 50, 25], [120, 60, 90]]);
		expect([query("[data-fine-trim-panel]"), query("[data-fine-trim-mark]")]).toEqual([null, null]);
		expect(editor().command.getUndoLabel()).toBe("history.roll");
		expect(steps()).toBe(1);
		expect(spans(now(), "A", "B", "C")).toEqual(START);
	});

	test("says how far it moved, and in words what stops it", async () => {
		await down(zone("B"));
		await moveTo(1);
		expect(text("[data-fine-trim-moved]")).toBe("1 frame later");
		await moveTo(30);
		expect([text("[data-fine-trim-moved]"), text("[data-fine-trim-place]")]).toEqual(["30 frames later (1 s)", "Cut at 3 s"]);
		// B starts 15 frames into its recording.
		await moveTo(-40);
		expect([text("[data-fine-trim-moved]"), text("[data-fine-trim-limit]")]).toEqual(["15 frames earlier", "No more recording in the clip after"]);
		expect(query("[data-fine-trim-limit]")!.querySelector("svg")).not.toBeNull();
		await moveTo(80);
		expect(text("[data-fine-trim-limit]")).toBe("Only one frame left of the clip after");
		await moveTo(2);
		expect(text("[data-fine-trim-limit]")).toBe("");
		await up();
		expect(spans(now(), "B")).toEqual([[62, 58, 17]]);
	});

	test("shows the two frames that meet at the cut", async () => {
		await down(zone("B"));
		await moveTo(4);
		expect([...dom.document.querySelectorAll("[data-fine-trim-frame]")].map((node) => node.getAttribute("data-fine-trim-frame"))).toEqual(["before", "after"]);
		await up();
		await down(zone("S2"));
		await moveTo(4);
		// Sounds have no picture: the amount alone.
		expect([dom.document.querySelectorAll("[data-fine-trim-frame]").length, text("[data-fine-trim-moved]")]).toEqual([0, "4 frames later"]);
		await up();
	});

	test("Escape cancels it: nothing changes, and no step is left", async () => {
		await down(zone("B"));
		await moveTo(10);
		await key("Escape");
		expect(editor().timeline.isPreviewActive()).toBe(false);
		expect(query("[data-fine-trim-panel]")).toBeNull();
		await moveTo(20);
		await up();
		expect(spans(now(), "A", "B", "C")).toEqual(START);
		expect(editor().command.canUndo()).toBe(false);
	});

	test("dragged back to where it was, it changes nothing", async () => {
		await down(zone("B"));
		await moveTo(10);
		await moveTo(0);
		expect(spans(shown(), "A", "B")).toEqual(START.slice(0, 2));
		await up();
		expect(editor().command.canUndo()).toBe(false);
	});

	test("snaps to the playhead, and not with Shift held", async () => {
		await run(() => {
			useTimelineStore.getState().toggleSnapping();
			editor().playback.seek({ time: T(2.5) });
		});
		await down(zone("B"));
		await moveTo(14);
		expect(spans(shown(), "B")[0][0]).toBe(75);
		await run(() => { dom.document.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Shift", bubbles: true })); });
		await moveTo(14, 1);
		expect(spans(shown(), "B")[0][0]).toBe(74);
		await run(() => { dom.document.dispatchEvent(new dom.KeyboardEvent("keyup", { key: "Shift", bubbles: true })); });
		await up();
	});

	test("a finger drags it too, and only that finger", async () => {
		await select("B");
		const pointer = (target: unknown, type: string, frames: number, pointerId = 7) => run(() => {
			const event = new dom.PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerType: "touch", pointerId, clientX: 500 + frames * PX });
			(target as HTMLElement).dispatchEvent(event as unknown as Event);
		});
		await pointer(zone("B"), "pointerdown", 0);
		await pointer(dom.document, "pointermove", 6);
		await pointer(dom.document, "pointermove", 30, 8);
		await pointer(dom.document, "pointerup", 6);
		expect(spans(now(), "B")).toEqual([[66, 54, 21]]);
		expect(steps()).toBe(1);
	});
});

describe("a picked cut", () => {
	const pick = async () => {
		await down(zone("B"));
		await up();
		await mouse(zone("B"), "click");
	};

	test("a click picks it: the arrows move it by a frame, with Shift by ten, until a press elsewhere", async () => {
		await pick();
		expect(zone("B").hasAttribute("data-picked")).toBe(true);
		expect(await key("ArrowRight")).toBe(true);
		expect(await key("ArrowRight", { shiftKey: true })).toBe(true);
		expect(spans(now(), "B")[0][0]).toBe(71);
		expect(text("[data-fine-trim-status]")).toBe("10 frames later. Cut at 2.37 s");
		await run(() => { dom.document.body.dispatchEvent(new dom.Event("pointerdown", { bubbles: true })); });
		expect(zone("B").hasAttribute("data-picked")).toBe(false);
		await key("ArrowRight");
		expect(spans(now(), "B")[0][0]).toBe(71);
		expect(steps()).toBe(2);
	});

	test("the click that ends a drag picks nothing; a press right after it has its own click", async () => {
		const send = (type: string, target: { dispatchEvent: (event: never) => unknown }, clientX = 0) =>
			target.dispatchEvent(new dom.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX }) as never);
		await down(zone("B"));
		await run(() => {
			send("mousemove", dom.document, 518);
			send("mouseup", dom.document, 518);
			send("click", zone("B"));
		});
		expect(zone("B").hasAttribute("data-picked")).toBe(false);
		await down(zone("B"));
		// In one go, so no timer runs between the release and the next press.
		await run(() => {
			send("mousemove", dom.document, 518);
			send("mouseup", dom.document, 518);
			send("mousedown", zone("B"));
			send("mouseup", dom.document);
			send("click", zone("B"));
		});
		expect(zone("B").hasAttribute("data-picked")).toBe(true);
		expect(steps()).toBe(2);
	});

	test("a held arrow is one Undo step, and one held at the limit stays there", async () => {
		await pick();
		await key("ArrowLeft", { shiftKey: true });
		for (let index = 0; index < 4; index++) await key("ArrowLeft", { shiftKey: true, repeat: true });
		expect(spans(now(), "B")[0][0]).toBe(45);
		expect(text("[data-fine-trim-limit]")).toBe("No more recording in the clip after");
		await key("ArrowLeft");
		expect(spans(now(), "B")[0][0]).toBe(45);
		expect(steps()).toBe(1);
		expect(spans(now(), "A", "B", "C")).toEqual(START);
	});

	test("Escape lets it go and keeps the selection", async () => {
		await select("A");
		await pick();
		await key("Escape");
		expect(useFineTrimStore.getState().picked).toBeNull();
		expect(editor().selection.getSelectedElements()).toHaveLength(1);
	});

	test("reached with Tab, it takes the arrows itself and says its new place", async () => {
		await select("B");
		query('[data-handle="B"]')!.focus();
		await key("Tab");
		await key("ArrowUp");
		await key("ArrowRight", { shiftKey: true });
		expect(spans(now(), "B")[0][0]).toBe(71);
		expect(zone("B").getAttribute("aria-valuetext")).toBe("Cut at 2.37 s");
		// Not said a second time by the panel's spoken line.
		expect(text("[data-fine-trim-status]")).toBe("");
	});
});

describe("the tools", () => {
	test("a key turns one on, its name shows, and Escape, V or the key again goes back", async () => {
		expect(query("[data-fine-trim-on]")).toBeNull();
		await key("y");
		expect([tool(), text("[data-fine-trim-on]")]).toEqual(["slip", "Slip the content"]);
		await select("B");
		await key("Escape");
		expect([tool(), editor().selection.getSelectedElements().length]).toEqual([null, 1]);
		await key("U", { shiftKey: true });
		expect(tool()).toBe("slide");
		await key("v");
		expect(tool()).toBeNull();
		await key("N", { shiftKey: true });
		expect(tool()).toBe("roll");
		await key("N", { shiftKey: true });
		expect(tool()).toBeNull();
		await key("y");
		await mouse(query("[data-fine-trim-on]"), "click");
		expect(tool()).toBeNull();
	});

	test("with none on, a press on a clip is the clip's own", async () => {
		await down(clip("B"));
		await moveTo(10);
		await up();
		expect(normalPresses).toEqual(["B"]);
		expect(spans(now(), "A", "B", "C")).toEqual(START);
	});

	test("Slip: the content follows the hand, the clip stays", async () => {
		await run(() => invokeAction("slip-tool"));
		await down(clip("B"));
		await moveTo(-10);
		expect(text("[data-fine-trim-moved]")).toBe("10 frames later in the recording");
		expect([...dom.document.querySelectorAll("[data-fine-trim-frame]")].map((node) => node.getAttribute("data-fine-trim-frame"))).toEqual(["first", "last"]);
		await up();
		expect(normalPresses).toEqual([]);
		expect(spans(now(), "A", "B", "C")).toEqual([START[0], [60, 60, 25], START[2]]);
		// The clip is selected, so the arrows go on with it: right brings earlier footage in.
		await key("ArrowRight");
		expect(spans(now(), "B")).toEqual([[60, 60, 24]]);
		expect(steps()).toBe(2);
	});

	test("Slide: the clip moves between its neighbours, with both cuts shown", async () => {
		await run(() => invokeAction("slide-tool"));
		await down(clip("B"));
		await moveTo(10);
		expect(dom.document.querySelectorAll("[data-fine-trim-mark]")).toHaveLength(2);
		expect(dom.document.querySelectorAll("[data-fine-trim-frame]")).toHaveLength(4);
		await up();
		expect(spans(now(), "A", "B", "C")).toEqual([[0, 70, 90], [70, 60, 15], [130, 50, 100]]);
		expect(steps()).toBe(1);
	});

	test("Roll: a drag anywhere on a clip takes its nearest cut, and the arrows go on with it", async () => {
		await run(() => invokeAction("roll-tool"));
		// The last clip of three has one cut, at its start.
		await down(clip("C"));
		await moveTo(6);
		await up();
		expect(spans(now(), "B", "C")).toEqual([[60, 66, 15], [126, 54, 96]]);
		await key("ArrowLeft");
		expect(spans(now(), "C")[0][0]).toBe(125);
	});

	test("a click with a tool on still selects the clip, and the drag's own click does nothing more", async () => {
		await run(() => invokeAction("slip-tool"));
		await down(clip("A"));
		await up();
		await mouse(clip("A"), "click");
		expect(editor().selection.getSelectedElements().map(({ elementId }) => elementId)).toEqual(["A"]);
	});

	test("the arrows step frames while nothing is selected, and ask for one clip when several are", async () => {
		await run(() => invokeAction("slip-tool"));
		await run(() => editor().playback.seek({ time: T(1) }));
		await key("ArrowRight");
		expect(Math.round(editor().playback.getCurrentTime() / FRAME)).toBe(31);
		await select("A", "C");
		await key("ArrowRight");
		expect(text("[data-fine-trim-notice]")).toBe("Select one clip: the arrows move one at a time.");
		expect(text("[data-fine-trim-status]")).toBe("Select one clip: the arrows move one at a time.");
		expect(editor().command.canUndo()).toBe(false);
	});

	test("Roll with two touching clips selected moves the cut between them", async () => {
		await run(() => invokeAction("roll-tool"));
		await select("C", "B");
		await key("ArrowRight");
		expect(spans(now(), "B", "C")).toEqual([[60, 61, 15], [121, 59, 91]]);
	});

	test("what cannot start says why, and what works instead", async () => {
		await run(() => invokeAction("roll-tool"));
		await down(clip("D"));
		await moveTo(5);
		expect(text("[data-fine-trim-notice]")).toBe("No clip touches this one here. Close the gap first, or drag the clip's edge to trim it.");
		await up();
		await run(() => invokeAction("slide-tool"));
		expect(query("[data-fine-trim-notice]")).toBeNull();
		await down(clip("A"));
		await moveTo(5);
		expect(text("[data-fine-trim-notice]")).toContain("Sliding needs a touching clip on both sides.");
		await up();
		await run(() => invokeAction("slip-tool"));
		await down(clip("D"));
		await moveTo(5);
		expect(text("[data-fine-trim-notice]")).toContain("This clip has no recording");
		await up();
		expect(editor().command.canUndo()).toBe(false);
	});

	test("the menus offer what a clip can do", () => {
		expect(FINE_TRIM_TOOLS.map(({ action }) => action)).toEqual(["pointer-tool", "roll-tool", "slip-tool", "slide-tool"]);
		expect(toolsForClip(video("A", 0)).map(({ tool: kind }) => kind)).toEqual(["roll", "slip", "slide"]);
		expect(toolsForClip(picture("D", 0)).map(({ tool: kind }) => kind)).toEqual(["roll", "slide"]);
		expect(toolsForClip({ ...video("X", 0), transitionOf: "A" })).toEqual([]);
	});

	test("the panel for the arrows goes away by itself", async () => {
		const before = FINE_TRIM_SHOWN_MS.keys;
		try {
			await run(() => invokeAction("slip-tool"));
			await select("B");
			await key("ArrowRight");
			expect(query("[data-fine-trim-panel]")).not.toBeNull();
			// Short only from here: a slow machine could close it before the check above.
			FINE_TRIM_SHOWN_MS.keys = 5;
			await key("ArrowRight");
			for (let tries = 0; tries < 100 && query("[data-fine-trim-panel]"); tries++) {
				await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
			}
			expect(query("[data-fine-trim-panel]")).toBeNull();
		} finally {
			FINE_TRIM_SHOWN_MS.keys = before;
		}
	});
});

describe("Premiere Pro's keys", () => {
	test("N rolls, Y slips, U slides, V selects", async () => {
		await run(() => useKeybindingsStore.getState().setEditorStyle("premiere"));
		for (const [name, kind] of [["n", "roll"], ["y", "slip"], ["u", "slide"]] as const) {
			await key(name);
			expect(tool()).toBe(kind);
		}
		await key("v");
		expect(tool()).toBeNull();
	});
});
