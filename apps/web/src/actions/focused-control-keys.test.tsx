import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { fixture } from "@/timeline/__tests__/compound-fixtures";
import { TICKS_PER_SECOND } from "@/wasm";
import { toast } from "sonner";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {},
	initializeGpuRenderer: async () => {},
	isGpuAvailable: () => false,
}));
// Loaded before the globals below: some modules choose their code by the presence of a document.
const { EditorCore } = await import("@/core");
const { useEditorActions } = await import("./use-editor-actions");
const { useKeybindingsListener } = await import("./use-keybindings");

const dom = new Window();
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	Node: dom.Node,
	HTMLElement: dom.HTMLElement,
	HTMLInputElement: dom.HTMLInputElement,
	IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root;
let toggles = 0;

function setup() {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes,
			currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	editor.playback.toggle = () => { toggles++; };
}

/**
 * A focused control, reached with the keyboard (Tab) or with a click. As in a browser, it matches
 * :focus-visible either way once a key is pressed on it, so only how it got focus tells them apart.
 */
function focused(html: string, { byKeyboard }: { byKeyboard: boolean }) {
	const holder = dom.document.createElement("div");
	dom.document.body.appendChild(holder);
	holder.innerHTML = html;
	const element = holder.firstElementChild as unknown as HTMLElement;
	const matches = element.matches.bind(element);
	Object.defineProperty(element, "matches", {
		value: (selector: string) => (selector === ":focus-visible" ? true : matches(selector)),
	});
	if (byKeyboard) dom.document.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Tab", code: "Tab", bubbles: true }));
	else element.dispatchEvent(new dom.Event("pointerdown", { bubbles: true }) as unknown as Event);
	element.focus();
	expect(dom.document.activeElement as unknown).toBe(element);
	return element;
}

/** Presses a key on `target`; whether the editor took it (and kept the control's own action from running). */
async function press(key: string, target: HTMLElement, { ctrlKey = false, shiftKey = false, repeat = false } = {}) {
	const code = key === " " ? "Space" : key.length > 1 ? key : `Key${key.toUpperCase()}`;
	const event = new dom.KeyboardEvent("keydown", { key, code, ctrlKey, shiftKey, repeat, bubbles: true, cancelable: true });
	await act(async () => { target.dispatchEvent(event as unknown as Event); });
	return event.defaultPrevented;
}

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
beforeEach(async () => {
	setup();
	toggles = 0;
	const { createRoot } = await import("react-dom/client");
	function Shortcuts() {
		useEditorActions();
		useKeybindingsListener();
		return null;
	}
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root.render(<Shortcuts />); });
});
afterEach(async () => {
	await act(async () => { root.unmount(); });
	dom.document.body.innerHTML = "";
	EditorCore.reset();
});

describe("keys of a control reached with the keyboard", () => {
	test("Space presses a focused button instead of playing; a letter shortcut still works", async () => {
		const editor = EditorCore.getInstance();
		editor.selection.setSelectedElements({ elements: [{ trackId: "t-main", elementId: "bg" }] });
		const button = focused("<button>Export</button>", { byKeyboard: true });
		await press(" ", button);
		expect(toggles).toBe(0);
		await press("a", button);
		expect(editor.selection.getSelectedElements()).toEqual([]);
	});

	test("Space and letters open and search a focused list instead of playing", async () => {
		const select = focused('<div role="combobox" tabindex="0">30 fps</div>', { byKeyboard: true });
		await press(" ", select);
		await press("k", select);
		expect(toggles).toBe(0);
	});

	test("a button that a whole job is done with keeps Enter after a click too; Space plays there", async () => {
		const button = focused('<button data-control-keys="enter">Record</button>', { byKeyboard: false });
		expect(await press("Enter", button)).toBe(false);
		await press(" ", button);
		expect(toggles).toBe(1);
		expect(await press("Enter", focused("<button>Export</button>", { byKeyboard: false }))).toBe(true);
	});

	test("after a click on a button, Space still plays", async () => {
		const button = focused("<button>Export</button>", { byKeyboard: false });
		await press(" ", button);
		expect(toggles).toBe(1);
	});

	test("a checkbox reached with the keyboard keeps Space (it toggles there) instead of playing; after a click Space plays", async () => {
		const checkbox = focused('<input type="checkbox">', { byKeyboard: true });
		expect(await press(" ", checkbox)).toBe(false);
		expect(toggles).toBe(0);
		const clicked = focused('<input type="checkbox">', { byKeyboard: false });
		expect(await press(" ", clicked)).toBe(true);
		expect(toggles).toBe(1);
	});

	test("a slider reached with the keyboard keeps the arrows and Enter; Space plays and Shift+arrows jump", async () => {
		const editor = EditorCore.getInstance();
		const slider = focused('<input type="range" min="0" max="10">', { byKeyboard: true });
		expect(await press("ArrowRight", slider)).toBe(false);
		const playhead = editor.playback.getCurrentTime();
		expect(await press("Enter", slider)).toBe(false);
		expect(editor.playback.getCurrentTime()).toBe(playhead);
		await press(" ", slider);
		expect(toggles).toBe(1);
		expect(await press("ArrowRight", slider, { shiftKey: true })).toBe(true);
		// Home and End are the slider's too: the playhead stays where the jump took it.
		const jumped = editor.playback.getCurrentTime();
		expect(await press("End", slider)).toBe(false);
		expect(await press("Home", slider)).toBe(false);
		expect(editor.playback.getCurrentTime()).toBe(jumped);
	});

	test("after dragging a slider, Space plays, the arrows step frames and letters run their shortcuts", async () => {
		const editor = EditorCore.getInstance();
		editor.selection.setSelectedElements({ elements: [{ trackId: "t-main", elementId: "bg" }] });
		const slider = focused('<input type="range" min="0" max="10">', { byKeyboard: false });
		await press(" ", slider);
		expect(toggles).toBe(1);
		expect(await press("ArrowRight", slider)).toBe(true);
		await press("a", slider);
		expect(editor.selection.getSelectedElements()).toEqual([]);
	});

	test("Ctrl+Z in a focused checkbox runs the editor's Undo", async () => {
		const editor = EditorCore.getInstance();
		let undos = 0;
		editor.command.undo = () => { undos++; };
		const checkbox = focused('<input type="checkbox">', { byKeyboard: true });
		await press("z", checkbox, { ctrlKey: true });
		expect(undos).toBe(1);
	});

	test.each(["text", "number", "date", "time"])("a %s field keeps its keys", async (type) => {
		const field = focused(`<input type="${type}">`, { byKeyboard: false });
		expect(await press(" ", field)).toBe(false);
		expect(await press("ArrowRight", field)).toBe(false);
		expect(toggles).toBe(0);
	});

	test("a point that Delete removes keeps Delete and Backspace, also after a click; its arrows only with the keyboard", async () => {
		const editor = EditorCore.getInstance();
		const point = '<div role="slider" tabindex="0" data-control-keys="arrows delete">point</div>';
		editor.selection.setSelectedElements({ elements: [{ trackId: "t-main", elementId: "bg" }] });
		const reached = focused(point, { byKeyboard: true });
		for (const key of ["Delete", "Backspace", "ArrowUp"]) expect(await press(key, reached)).toBe(false);
		const clicked = focused(point, { byKeyboard: false });
		for (const key of ["Delete", "Backspace"]) expect(await press(key, clicked)).toBe(false);
		expect(await press("ArrowRight", clicked)).toBe(true);
		expect(editor.scenes.getActiveScene().tracks.main.elements.map(({ id }) => id)).toEqual(["bg"]);
	});

	test("Escape is left to a panel that it closes, also after a click in it, and elsewhere it is the editor's", async () => {
		const editor = EditorCore.getInstance();
		const selected = [{ trackId: "t-main", elementId: "bg" }];
		editor.selection.setSelectedElements({ elements: selected });
		for (const byKeyboard of [true, false]) {
			expect(await press("Escape", focused('<div data-control-keys="escape"><button type="button">Sway</button></div>', { byKeyboard }))).toBe(false);
			expect(editor.selection.getSelectedElements()).toEqual(selected);
		}
		expect(await press("Escape", focused('<button type="button">Sway</button>', { byKeyboard: false }))).toBe(true);
		expect(editor.selection.getSelectedElements()).toEqual([]);
	});

	test("Shift+arrows stay the editor's jumps on a point, except one that takes them, reached with the keyboard", async () => {
		const point = (keys: string) => `<div role="slider" tabindex="0" data-control-keys="${keys}">point</div>`;
		const shift = { shiftKey: true };
		expect(await press("ArrowRight", focused(point("arrows delete"), { byKeyboard: true }), shift)).toBe(true);
		expect(await press("ArrowRight", focused(point("arrows shift-arrows delete"), { byKeyboard: true }), shift)).toBe(false);
		expect(await press("ArrowLeft", focused(point("arrows shift-arrows delete"), { byKeyboard: false }), shift)).toBe(true);
	});

	test("a clip reached with the keyboard, then clicked, plays on Space", async () => {
		const clip = focused('<button tabindex="-1">clip</button>', { byKeyboard: true });
		// The click moves no focus: the clip has it already.
		clip.dispatchEvent(new dom.Event("pointerdown", { bubbles: true }) as unknown as Event);
		await press(" ", clip);
		expect(toggles).toBe(1);
	});
});

describe("a clip's trim handle (#1421)", () => {
	const box = { trackId: "t-gfx", elementId: "box" };
	const element = () => EditorCore.getInstance().timeline.getElementsWithTracks({ elements: [box] })[0].element;
	/** The box's start and length, in ticks. */
	const span = () => [Number(element().startTime), Number(element().duration)];
	const frame = TICKS_PER_SECOND / 30;
	const handleRoots: Root[] = [];
	afterEach(async () => {
		await act(async () => { for (const handleRoot of handleRoots.splice(0)) handleRoot.unmount(); });
	});

	/** The box's trim handle on `side`, rendered and focused with the keyboard (Tab) or with a click. */
	async function focusedHandle(side: "left" | "right", { byKeyboard, locked = false }: { byKeyboard: boolean; locked?: boolean }) {
		const { LocaleProvider } = await import("@/i18n/provider");
		const { ResizeHandle } = await import("@/timeline/components/timeline-element");
		const { createRoot } = await import("react-dom/client");
		const holder = dom.document.body.appendChild(dom.document.createElement("div")) as unknown as HTMLElement;
		const handleRoot = createRoot(holder as never);
		handleRoots.push(handleRoot);
		await act(async () => {
			handleRoot.render(
				<LocaleProvider initialLocale="en">
					<ResizeHandle side={side} element={element()} height={40} locked={locked} onResizeStart={() => {}} />
				</LocaleProvider>,
			);
		});
		const handle = holder.querySelector("button") as unknown as HTMLElement;
		if (byKeyboard) dom.document.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Tab", code: "Tab", bubbles: true }));
		else handle.dispatchEvent(new dom.Event("pointerdown", { bubbles: true }) as unknown as Event);
		handle.focus();
		return handle;
	}

	test("it is a slider that says where its edge is", async () => {
		const handle = await focusedHandle("right", { byKeyboard: true });
		expect(handle.getAttribute("role")).toBe("slider");
		expect(handle.getAttribute("aria-label")).toBe("Right resize handle");
		expect(handle.getAttribute("aria-valuenow")).toBe("5");
		expect(handle.getAttribute("aria-valuetext")).toBe("Edge at 5 s");
		// Its range is the timeline's, so the edge is within it.
		expect(handle.getAttribute("aria-valuemin")).toBe("0");
		expect(Number(handle.getAttribute("aria-valuemax"))).toBe(Number(EditorCore.getInstance().timeline.getTotalDuration()) / TICKS_PER_SECOND);
		expect(handle.hasAttribute("aria-disabled")).toBe(false);
		expect((await focusedHandle("right", { byKeyboard: true, locked: true })).getAttribute("aria-disabled")).toBe("true");
	});

	test("Home and End stay the editor's: the playhead goes to the end and the start, and the edge stays", async () => {
		const editor = EditorCore.getInstance();
		const right = await focusedHandle("right", { byKeyboard: true });
		await press("End", right);
		expect(Number(editor.playback.getCurrentTime())).toBe(Number(editor.timeline.getTotalDuration()));
		expect(Number(editor.playback.getCurrentTime())).toBeGreaterThan(0);
		await press("Home", right);
		expect(Number(editor.playback.getCurrentTime())).toBe(0);
		expect(span()[1]).toBe(4 * TICKS_PER_SECOND);
	});

	test("a held arrow moves the edge a frame per repeat, all one Undo step", async () => {
		const editor = EditorCore.getInstance();
		const right = await focusedHandle("right", { byKeyboard: true });
		await press("ArrowRight", right);
		for (let step = 0; step < 3; step++) expect(await press("ArrowRight", right, { repeat: true })).toBe(true);
		expect(span()[1]).toBe(4 * TICKS_PER_SECOND + 4 * frame);
		// Pressed again, the key starts a step of its own.
		await press("ArrowRight", right);
		await act(async () => { editor.command.undo(); });
		expect(span()[1]).toBe(4 * TICKS_PER_SECOND + 4 * frame);
		await act(async () => { editor.command.undo(); });
		expect(span()[1]).toBe(4 * TICKS_PER_SECOND);
		expect(editor.command.canUndo()).toBe(false);
	});

	test("a held arrow after another edit keeps that edit's step and starts its own", async () => {
		const editor = EditorCore.getInstance();
		const right = await focusedHandle("right", { byKeyboard: true });
		await press("ArrowRight", right);
		editor.timeline.updateElements({ updates: [{ ...box, patch: { name: "renamed" } }] });
		await press("ArrowRight", right, { repeat: true });
		expect(span()[1]).toBe(4 * TICKS_PER_SECOND + 2 * frame);
		await act(async () => { editor.command.undo(); });
		expect([span()[1], element().name]).toEqual([4 * TICKS_PER_SECOND + frame, "renamed"]);
	});

	test("focus leaving the handle ends the hold: back on it, a repeat is a step of its own", async () => {
		const editor = EditorCore.getInstance();
		const right = await focusedHandle("right", { byKeyboard: true });
		await press("ArrowRight", right);
		const other = focused("<button>Export</button>", { byKeyboard: true });
		await act(async () => { other.focus(); });
		dom.document.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Tab", code: "Tab", bubbles: true }));
		await act(async () => { right.focus(); });
		await press("ArrowRight", right, { repeat: true });
		expect(span()[1]).toBe(4 * TICKS_PER_SECOND + 2 * frame);
		await act(async () => { editor.command.undo(); });
		expect(span()[1]).toBe(4 * TICKS_PER_SECOND + frame);
	});

	test("a repeat for the other edge or another clip starts its own step, and leaves the held one", async () => {
		const { nudgeTrimEdge } = await import("@/timeline/trim-nudge");
		const editor = EditorCore.getInstance();
		const title = { trackId: "t-text", elementId: "title" };
		const titleLength = () => Number(editor.timeline.getElementsWithTracks({ elements: [title] })[0].element.duration);
		nudgeTrimEdge({ editor, elementId: "box", side: "right", frames: 1 });
		nudgeTrimEdge({ editor, elementId: "box", side: "left", frames: 1, repeat: true });
		nudgeTrimEdge({ editor, elementId: "title", side: "right", frames: 1, repeat: true });
		expect(span()).toEqual([TICKS_PER_SECOND + frame, 4 * TICKS_PER_SECOND]);
		expect(titleLength()).toBe(3 * TICKS_PER_SECOND + frame);
		editor.command.undo();
		expect(titleLength()).toBe(3 * TICKS_PER_SECOND);
		editor.command.undo();
		expect(span()).toEqual([TICKS_PER_SECOND, 4 * TICKS_PER_SECOND + frame]);
	});

	test("letting go of the key ends the hold: the next press is a step of its own", async () => {
		const editor = EditorCore.getInstance();
		const right = await focusedHandle("right", { byKeyboard: true });
		await press("ArrowRight", right);
		await act(async () => { right.dispatchEvent(new dom.KeyboardEvent("keyup", { key: "ArrowRight", bubbles: true }) as unknown as Event); });
		await press("ArrowRight", right, { repeat: true });
		await act(async () => { editor.command.undo(); });
		expect(span()[1]).toBe(4 * TICKS_PER_SECOND + frame);
	});

	test("Shift+arrows stay the editor's 5-second jumps, and the edge stays", async () => {
		const editor = EditorCore.getInstance();
		const right = await focusedHandle("right", { byKeyboard: true });
		await press("ArrowRight", right, { shiftKey: true });
		expect(Number(editor.playback.getCurrentTime())).toBeGreaterThan(0);
		expect(span()[1]).toBe(4 * TICKS_PER_SECOND);
	});

	test("with a dialog open, a shortcut being recorded or a project loading, the arrows leave the edge", async () => {
		const { useKeybindingsStore } = await import("./keybindings-store");
		const right = await focusedHandle("right", { byKeyboard: true });
		for (const busy of [{ overlayDepth: 1 }, { isRecording: true }, { isLoadingProject: true }]) {
			const before = useKeybindingsStore.getState();
			useKeybindingsStore.setState(busy);
			try {
				expect(await press("ArrowRight", right)).toBe(false);
			} finally {
				useKeybindingsStore.setState({ overlayDepth: before.overlayDepth, isRecording: before.isRecording, isLoadingProject: before.isLoadingProject });
			}
		}
		expect(span()[1]).toBe(4 * TICKS_PER_SECOND);
	});

	test("reached with Tab, the arrows move its edge a frame per press, one Undo step each, and the playhead stays", async () => {
		const editor = EditorCore.getInstance();
		const right = await focusedHandle("right", { byKeyboard: true });
		expect(await press("ArrowRight", right)).toBe(true);
		expect(await press("ArrowUp", right)).toBe(true);
		expect(span()[1]).toBe(4 * TICKS_PER_SECOND + 2 * frame);
		const left = await focusedHandle("left", { byKeyboard: true });
		await press("ArrowLeft", left);
		expect(span()).toEqual([TICKS_PER_SECOND - frame, 4 * TICKS_PER_SECOND + 3 * frame]);
		expect(Number(editor.playback.getCurrentTime())).toBe(0);
		for (let step = 0; step < 3; step++) await act(async () => { editor.command.undo(); });
		expect(span()).toEqual([TICKS_PER_SECOND, 4 * TICKS_PER_SECOND]);
		expect(editor.command.canUndo()).toBe(false);
	});

	test("after a click the arrows stay the editor's frame steps, and the edge stays", async () => {
		const editor = EditorCore.getInstance();
		const right = await focusedHandle("right", { byKeyboard: false });
		await press("ArrowRight", right);
		expect(span()[1]).toBe(4 * TICKS_PER_SECOND);
		expect(Number(editor.playback.getCurrentTime())).toBe(frame);
	});

	test("a locked clip's edge does not move, and says why", async () => {
		const editor = EditorCore.getInstance();
		editor.timeline.updateElements({ updates: [{ ...box, patch: { locked: true } }], pushHistory: false });
		const right = await focusedHandle("right", { byKeyboard: true });
		const info = spyOn(toast, "info").mockImplementation(() => 0);
		try {
			await press("ArrowRight", right);
			expect(info.mock.calls.map(([, options]) => (options as { id?: string } | undefined)?.id)).toEqual(["locked-clips"]);
		} finally {
			info.mockRestore();
		}
		expect(span()[1]).toBe(4 * TICKS_PER_SECOND);
	});
});
