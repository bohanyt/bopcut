import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { fixture } from "@/timeline/__tests__/compound-fixtures";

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
async function press(key: string, target: HTMLElement, { ctrlKey = false, shiftKey = false } = {}) {
	const code = key === " " ? "Space" : key.startsWith("Arrow") || key === "Enter" ? key : `Key${key.toUpperCase()}`;
	const event = new dom.KeyboardEvent("keydown", { key, code, ctrlKey, shiftKey, bubbles: true, cancelable: true });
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

	test("a clip reached with the keyboard, then clicked, plays on Space", async () => {
		const clip = focused('<button tabindex="-1">clip</button>', { byKeyboard: true });
		// The click moves no focus: the clip has it already.
		clip.dispatchEvent(new dom.Event("pointerdown", { bubbles: true }) as unknown as Event);
		await press(" ", clip);
		expect(toggles).toBe(1);
	});
});
