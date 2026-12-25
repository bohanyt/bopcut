import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { toast } from "sonner";
import type { CompoundElement, ElementRef, SceneTracks, TimelineElement, VideoElement } from "@/timeline";
import { allTracks, audio, fixture, getHost, scene, t, text, video } from "@/timeline/__tests__/compound-fixtures";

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
const { useKeybindingsStore } = await import("./keybindings-store");
const { useRangeMarksStore } = await import("@/editing/range-marks-store");
const { registerSourceControls, useSourceView } = await import("@/media/source-view");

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
let editor: ReturnType<typeof setup>;

function setup() {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	const host = getHost(scenes);
	host.tracks = {
		overlay: [{ id: "text", name: "Text", type: "text", hidden: false, elements: [text("title", 0, 4)] }],
		main: { ...host.tracks.main, elements: [video("bg", 0, 4), video("next", 4, 4)] },
		audio: [{ id: "audio", name: "Audio", type: "audio", muted: false, elements: [audio("music", 0, 4)] }],
	};
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes,
			currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	return editor;
}

const source = (name: string) => name.replace(/ \((left|right)\)$/, "");
/** Start and end of every clip in seconds, by the name of the clip it came from. */
function clips() {
	const parts: Record<string, number[][]> = {};
	for (const track of allTracks(editor.scenes.getActiveScene().tracks)) {
		for (const { name, startTime, duration } of track.elements) {
			(parts[source(name)] ??= []).push([startTime / t(1), (startTime + duration) / t(1)]);
		}
	}
	return parts;
}

async function press(key: string, target: { dispatchEvent(event: unknown): boolean } = dom.document.body, repeat = false) {
	await act(async () => { target.dispatchEvent(new dom.KeyboardEvent("keydown", { key, repeat, bubbles: true, cancelable: true })); });
}
async function select(...elements: ElementRef[]) {
	await act(async () => { editor.selection.setSelectedElements({ elements }); });
}
const selectedNames = () => editor.timeline.getElementsWithTracks({ elements: editor.selection.getSelectedElements() })
	.map(({ element }) => `${source(element.name)}@${element.startTime / t(1)}`);

const title = { trackId: "text", elementId: "title" };
const bg = { trackId: "t-main", elementId: "bg" };
const next = { trackId: "t-main", elementId: "next" };
const whole = { title: [[0, 4]], bg: [[0, 4]], next: [[4, 8]], music: [[0, 4]] };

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
	editor = setup();
	const { createRoot } = await import("react-dom/client");
	function Shortcuts() {
		useEditorActions();
		useKeybindingsListener();
		return null;
	}
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root.render(<Shortcuts />); });
	await act(async () => { editor.playback.seek({ time: t(1) }); });
});
afterEach(async () => {
	await act(async () => { root.unmount(); });
	EditorCore.reset();
});

describe("shortcut recording", () => {
	test("a conflicting key ends recording, so editor shortcuts keep working", async () => {
		// The Radix dialog does not render in happy-dom; this test is about what the dialog does with keys.
		const plain = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>;
		// Module mocks last for the whole test process: the real dialog is put back at the end.
		const realDialog = { ...(await import("@/components/ui/dialog")) };
		mock.module("@/components/ui/dialog", () => ({
			Dialog: ({ open, children }: { open: boolean; children?: React.ReactNode }) => (open ? <div>{children}</div> : null),
			DialogBody: plain, DialogContent: plain, DialogFooter: plain, DialogHeader: plain, DialogTitle: plain,
		}));
		const { ShortcutsDialog } = await import("./components/shortcuts-dialog");
		const { useKeybindingsStore } = await import("./keybindings-store");
		const { createRoot } = await import("react-dom/client");
		const dialogRoot = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
		await act(async () => { dialogRoot.render(<ShortcutsDialog isOpen onOpenChange={() => {}} />); });
		try {
			const chips = [...dom.document.querySelectorAll("button[title]")] as unknown as HTMLButtonElement[];
			const chip = chips.find((button) => button.textContent?.trim().toLowerCase() === "w");
			if (!chip) throw new Error("Expected the W chip");
			await act(async () => { chip.click(); });
			expect(useKeybindingsStore.getState().isRecording).toBe(true);
			// S already splits: recording W's action on it is a conflict.
			await press("s");
			expect(useKeybindingsStore.getState().isRecording).toBe(false);
		} finally {
			await act(async () => { dialogRoot.unmount(); });
			mock.module("@/components/ui/dialog", () => realDialog);
		}
		expect(useKeybindingsStore.getState().isRecording).toBe(false);
		await press("s");
		expect(clips().bg).toEqual([[0, 1], [1, 4]]);
	});

	test("an action with no key is listed as not set, and can get one", async () => {
		const plain = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>;
		const realDialog = { ...(await import("@/components/ui/dialog")) };
		mock.module("@/components/ui/dialog", () => ({
			Dialog: ({ open, children }: { open: boolean; children?: React.ReactNode }) => (open ? <div>{children}</div> : null),
			DialogBody: plain, DialogContent: plain, DialogFooter: plain, DialogHeader: plain, DialogTitle: plain,
		}));
		const { ShortcutsDialog } = await import("./components/shortcuts-dialog");
		const { useKeybindingsStore } = await import("./keybindings-store");
		const { ACTIONS, isActionWithOptionalArgs } = await import("./definitions");
		const { createRoot } = await import("react-dom/client");
		const dialogRoot = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
		await act(async () => { dialogRoot.render(<ShortcutsDialog isOpen onOpenChange={() => {}} />); });
		try {
			const rows = [...dom.document.querySelectorAll("span.text-sm")].map((span) => span.textContent);
			// Every action a key can start is listed once; the two that need a media id are not.
			expect(rows).toHaveLength(Object.keys(ACTIONS).filter(isActionWithOptionalArgs).length);
			expect(rows).toContain("Freeze the frame at the playhead");
			expect(rows).not.toContain("Remove media asset");
			const row = [...dom.document.querySelectorAll("span.text-sm")]
				.find((span) => span.textContent === "Freeze the frame at the playhead")
				?.parentElement?.parentElement;
			const chip = [...(row?.querySelectorAll("button") ?? [])].find((button) => button.textContent === "Not set");
			if (!chip) throw new Error("Expected the Not set chip on the freeze frame row");
			await act(async () => { (chip as unknown as HTMLButtonElement).click(); });
			expect(useKeybindingsStore.getState().isRecording).toBe(true);
			await press("g");
			expect(useKeybindingsStore.getState().isRecording).toBe(false);
			expect(useKeybindingsStore.getState().keybindings.get("g")).toBe("freeze-frame");
			expect([...(row?.querySelectorAll("button") ?? [])].map((button) => button.textContent)).toEqual(["G"]);
		} finally {
			await act(async () => { dialogRoot.unmount(); });
			mock.module("@/components/ui/dialog", () => realDialog);
			useKeybindingsStore.getState().resetToDefaults();
		}
	});
});

describe("a held key", () => {
	test("a switch given a key in Shortcuts flips once per press, not on the key's repeats", async () => {
		const { useKeybindingsStore } = await import("./keybindings-store");
		try {
			// In act: the listener reads the keys from its last render.
			await act(async () => { useKeybindingsStore.getState().updateKeybinding({ key: "m", action: "toggle-bookmark" }); });
			await press("m");
			// A repeat that ran would take the bookmark away again.
			await press("m", dom.document.body, true);
			expect(editor.scenes.getActiveScene().bookmarks).toHaveLength(1);
			await act(async () => { editor.command.undo(); });
			expect(editor.scenes.getActiveScene().bookmarks).toHaveLength(0);
			expect(editor.command.canUndo()).toBe(false);
		} finally {
			useKeybindingsStore.getState().resetToDefaults();
		}
	});

	test("Space held starts playback once instead of starting and stopping it on every repeat", async () => {
		// Playback asks for animation frames, which the test runtime does not have.
		const raf = Object.getOwnPropertyDescriptor(globalThis, "requestAnimationFrame");
		const cancel = Object.getOwnPropertyDescriptor(globalThis, "cancelAnimationFrame");
		Object.defineProperty(globalThis, "requestAnimationFrame", { configurable: true, value: () => 1 });
		Object.defineProperty(globalThis, "cancelAnimationFrame", { configurable: true, value: () => {} });
		try {
			await press(" ");
			expect(editor.playback.getIsPlaying()).toBe(true);
			// One repeat: run, it would stop playback again.
			await press(" ", dom.document.body, true);
			expect(editor.playback.getIsPlaying()).toBe(true);
			await press(" ");
			expect(editor.playback.getIsPlaying()).toBe(false);
		} finally {
			if (raf) Object.defineProperty(globalThis, "requestAnimationFrame", raf);
			else Reflect.deleteProperty(globalThis, "requestAnimationFrame");
			if (cancel) Object.defineProperty(globalThis, "cancelAnimationFrame", cancel);
			else Reflect.deleteProperty(globalThis, "cancelAnimationFrame");
		}
	});

	test("Esc held leaves one compound clip level, not every level up to the top", async () => {
		const nest = (id: string, sceneId: string) => ({ ...video(id, 0, 4), type: "compound", sceneId }) as unknown as CompoundElement;
		const tracks = (elements: TimelineElement[]): SceneTracks => ({
			overlay: [],
			main: { id: "t-main", name: "Main Track", type: "video", muted: false, hidden: false, elements: elements as VideoElement[] },
			audio: [],
		});
		const main = editor.scenes.getActiveScene();
		// The project's scene holds compound clip c1, which holds compound clip c2.
		const scenes = [
			{ ...main, tracks: { ...main.tracks, main: { ...main.tracks.main, elements: [nest("outer", "c1")] } } },
			scene("c1", tracks([nest("inner", "c2")]), { kind: "compound" }),
			scene("c2", tracks([video("deep", 0, 4)]), { kind: "compound" }),
		];
		await act(async () => { editor.scenes.setScenes({ scenes, activeSceneId: "c2" }); });
		await press("Escape");
		expect(editor.scenes.getActiveScene().id).toBe("c1");
		// A repeat that ran would leave c1 too.
		await press("Escape", dom.document.body, true);
		expect(editor.scenes.getActiveScene().id).toBe("c1");
	});

	test("N held turns snapping off once", async () => {
		const { useTimelineStore } = await import("@/timeline/timeline-store");
		const before = useTimelineStore.getState().snappingEnabled;
		try {
			await press("n");
			await press("n", dom.document.body, true);
			expect(useTimelineStore.getState().snappingEnabled).toBe(!before);
		} finally {
			useTimelineStore.setState({ snappingEnabled: before });
		}
	});

	test("Ctrl+V held pastes once", async () => {
		withoutClipboard();
		editor.media.setAssets({ assets: ["media-bg"].map((id) => ({ id, name: id, type: "video", duration: 10 })) as never });
		await select(bg);
		await pressKey("c", "KeyC", { ctrlKey: true });
		await act(async () => { editor.playback.seek({ time: t(8) }); });
		await pressKey("v", "KeyV", { ctrlKey: true });
		await pressKey("v", "KeyV", { ctrlKey: true, repeat: true });
		await pressKey("v", "KeyV", { ctrlKey: true, repeat: true });
		expect(clips().bg).toEqual([[0, 4], [8, 12]]);
	});
});

describe("split shortcuts", () => {
	test.each(["q", "w", "e"])("%s does nothing without a selection or beside the selected clip", async (key) => {
		await press(key);
		await select(next);
		await press(key);
		expect(clips()).toEqual(whole);
		expect(editor.command.canUndo()).toBe(false);
	});

	test.each([
		["q", "q", "KeyQ", false],
		["w", "w", "KeyW", false],
		["e", "e", "KeyE", false],
		["shift+q", "Q", "KeyQ", true],
	] as const)("%s without a selection says to select the clips first", async (_name, key, code, shiftKey) => {
		const info = spyOn(toast, "info");
		try {
			await pressKey(key, code, { shiftKey });
			expect(clips()).toEqual(whole);
			expect(info).toHaveBeenCalledTimes(1);
			expect(info.mock.calls[0]).toEqual(["Select the clips to split first, or press S to split the clips under the playhead.", { id: "split-nothing" }]);
		} finally {
			info.mockRestore();
		}
	});

	test("the message names the key the person set for splitting at the playhead, or none", async () => {
		const { useKeybindingsStore } = await import("./keybindings-store");
		const info = spyOn(toast, "info");
		try {
			useKeybindingsStore.getState().removeKeybinding("s");
			useKeybindingsStore.getState().updateKeybinding({ key: "y", action: "split" });
			await press("w");
			useKeybindingsStore.getState().removeKeybinding("y");
			await press("w");
			expect(info.mock.calls.map(([message]) => message)).toEqual([
				"Select the clips to split first, or press Y to split the clips under the playhead.",
				"Select the clips to split first.",
			]);
		} finally {
			info.mockRestore();
			useKeybindingsStore.getState().resetToDefaults();
		}
	});

	test.each([
		["q", [[1, 4]], "history.trim"],
		["e", [[0, 1]], "history.trim"],
		["w", [[0, 1], [1, 4]], "history.split"],
	] as const)("%s changes only the selected clip, in one Undo step", async (key, expected, step) => {
		await select(title);
		await press(key);
		expect(clips()).toEqual({ ...whole, title: expected.map((part) => [...part]) });
		// Keeping one side (Delete left, Delete right) is a trim, not a split.
		expect(editor.command.getUndoLabel()).toBe(step);
		await act(async () => { editor.command.undo(); });
		expect(clips()).toEqual(whole);
		expect(editor.command.canUndo()).toBe(false);
	});

	test("w selects the right part", async () => {
		await select(bg);
		await press("w");
		expect(selectedNames()).toEqual(["bg@1"]);
	});

	test("s splits every clip at the playhead in one Undo step and selects nothing new", async () => {
		await press("s");
		const split = { title: [[0, 1], [1, 4]], bg: [[0, 1], [1, 4]], next: [[4, 8]], music: [[0, 1], [1, 4]] };
		expect(clips()).toEqual(split);
		expect(editor.selection.getSelectedElements()).toEqual([]);
		await act(async () => { editor.command.undo(); });
		expect(clips()).toEqual(whole);
		expect(editor.command.canUndo()).toBe(false);
		await act(async () => { editor.command.redo(); });
		expect(clips()).toEqual(split);
	});

	test("s splits every clip although one is selected, which stays selected as its right part", async () => {
		await select(title, next);
		await press("s");
		expect(clips()).toEqual({ title: [[0, 1], [1, 4]], bg: [[0, 1], [1, 4]], next: [[4, 8]], music: [[0, 1], [1, 4]] });
		expect(selectedNames().sort()).toEqual(["next@4", "title@1"]);
	});

	test.each(["s", "w"])("a held %s splits once, also while the playhead moves", async (key) => {
		await select(bg);
		await press(key);
		const once = clips();
		await act(async () => { editor.playback.seek({ time: t(2) }); });
		await select(...editor.selection.getSelectedElements());
		await press(key, dom.document.body, true);
		expect(clips()).toEqual(once);
	});

	test("typing in a field splits nothing", async () => {
		await select(title);
		const field = dom.document.createElement("input");
		dom.document.body.append(field);
		field.focus();
		for (const key of ["q", "w", "e", "s"]) await press(key, field);
		expect(clips()).toEqual(whole);
		field.remove();
	});
});

describe("select all", () => {
	async function ctrlA(target: { dispatchEvent(event: unknown): boolean }) {
		const event = new dom.KeyboardEvent("keydown", { key: "a", code: "KeyA", ctrlKey: true, bubbles: true, cancelable: true });
		await act(async () => { target.dispatchEvent(event); });
		return event;
	}
	const field = (type: string) => {
		const input = dom.document.createElement("input");
		input.type = type;
		dom.document.body.append(input);
		input.focus();
		return input;
	};

	test.each(["range", "checkbox"])("Ctrl+A in a %s selects every clip, not the page's text", async (type) => {
		const control = field(type);
		const event = await ctrlA(control);
		expect(event.defaultPrevented).toBe(true);
		expect(selectedNames().sort()).toEqual(["bg@0", "music@0", "next@4", "title@0"]);
		control.remove();
	});

	test("A deselects what Ctrl+A selected; typed in a text field it deselects nothing", async () => {
		await ctrlA(dom.document.body);
		const input = field("text");
		await pressKey("a", "KeyA");
		expect(editor.selection.getSelectedElements()).toHaveLength(4);
		input.remove();
		await pressKey("a", "KeyA");
		expect(editor.selection.getSelectedElements()).toEqual([]);
	});

	test.each(["text", "number"])("Ctrl+A in a %s field selects its own text", async (type) => {
		const input = field(type);
		const event = await ctrlA(input);
		expect(event.defaultPrevented).toBe(false);
		expect(editor.selection.getSelectedElements()).toEqual([]);
		input.remove();
	});
});

async function pressKey(key: string, code: string, modifiers: { ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean; repeat?: boolean } = {}) {
	await act(async () => {
		dom.document.body.dispatchEvent(new dom.KeyboardEvent("keydown", { key, code, ...modifiers, bubbles: true, cancelable: true }));
	});
}

/** A plain-HTTP page: the key pastes the clips itself. Elsewhere the browser's paste event does (timeline-history.test.tsx). */
function withoutClipboard() {
	Object.defineProperty(dom.navigator, "clipboard", { configurable: true, value: undefined });
}

describe("cut", () => {
	test("Ctrl+X removes the selected clips in one Undo step, and Ctrl+V pastes them with their spacing", async () => {
		withoutClipboard();
		await select(bg, next);
		await pressKey("x", "KeyX", { ctrlKey: true });
		expect(clips()).toEqual({ title: [[0, 4]], music: [[0, 4]] });
		expect(editor.command.getUndoLabel()).toBe("history.cut");
		await act(async () => { editor.command.undo(); });
		expect(clips()).toEqual(whole);
		expect(editor.command.canUndo()).toBe(false);
		// Pasting checks that the clips' media are in the project.
		editor.media.setAssets({ assets: ["media-bg", "media-next"].map((id) => ({ id, name: id, type: "video", duration: 10 })) as never });
		await act(async () => { editor.playback.seek({ time: t(8) }); });
		await pressKey("v", "KeyV", { ctrlKey: true });
		expect(clips().bg).toEqual([[0, 4], [8, 12]]);
		expect(clips().next).toEqual([[4, 8], [12, 16]]);
	});

	test("Ctrl+X leaves locked clips on the timeline and off the clipboard", async () => {
		await act(async () => { editor.timeline.updateElements({ updates: [{ ...bg, patch: { locked: true } }] }); });
		await select(bg, next);
		await pressKey("x", "KeyX", { ctrlKey: true });
		expect(clips()).toEqual({ ...whole, next: undefined } as never);
		const entry = editor.clipboard.getEntry();
		expect(entry?.type === "elements" ? entry.items.map(({ element }) => element.name) : entry).toEqual(["next"]);
		// Only locked clips selected: nothing is cut and nothing is copied.
		await select(bg);
		await pressKey("x", "KeyX", { ctrlKey: true });
		expect(clips().bg).toEqual([[0, 4]]);
		expect(editor.clipboard.getEntry()).toBe(entry);
	});

	test("Ctrl+X without a selection changes nothing", async () => {
		await pressKey("x", "KeyX", { ctrlKey: true });
		expect(clips()).toEqual(whole);
		expect(editor.command.canUndo()).toBe(false);
	});

	test("with no clip selected, Ctrl+C and Ctrl+X stay the browser's, so selected page text is copied", async () => {
		const keep = async (key: string) => {
			const event = new dom.KeyboardEvent("keydown", { key, code: `Key${key.toUpperCase()}`, ctrlKey: true, bubbles: true, cancelable: true });
			await act(async () => { dom.document.body.dispatchEvent(event); });
			return event.defaultPrevented;
		};
		expect([await keep("c"), await keep("x")]).toEqual([false, false]);
		// With a clip selected, the editor takes them.
		await select(next);
		expect(await keep("c")).toBe(true);
		// A mask point selected on the clip: Copy still takes the clip.
		await act(async () => { editor.selection.setSelectedMaskPoints({ selection: { trackId: "t-main", elementId: "next", maskId: "m", pointIds: ["p"] } as never }); });
		expect(await keep("c")).toBe(true);
		expect(editor.clipboard.getEntry()?.type).toBe("elements");
		await select(next);
		expect(await keep("x")).toBe(true);
		expect(clips().next).toBeUndefined();
	});
});

describe("paste attributes", () => {
	const opacityOf = (ref: ElementRef) => editor.timeline.getElementsWithTracks({ elements: [ref] })[0]?.element.params.opacity;
	test("a locked clip keeps its look; unlocked, it takes the copied clip's", async () => {
		await act(async () => { editor.timeline.updateElements({ updates: [{ ...next, patch: { params: { opacity: 0.5 } } }] }); });
		await select(next);
		await pressKey("c", "KeyC", { ctrlKey: true });
		const before = opacityOf(bg);
		await act(async () => { editor.timeline.setElementsLocked({ elements: [bg], locked: true }); });
		await select(bg);
		await pressKey("v", "KeyV", { ctrlKey: true, shiftKey: true });
		expect(opacityOf(bg)).toBe(before);
		await act(async () => { editor.timeline.setElementsLocked({ elements: [bg], locked: false }); });
		await select(bg);
		await pressKey("v", "KeyV", { ctrlKey: true, shiftKey: true });
		expect(opacityOf(bg)).toBe(0.5);
	});
});

describe("deleting media", () => {
	const removedText = (count: number) => getBrowserTranslator()("assets.removedWithClips", { count });
	const remove = (assetIds: string[]) => act(async () => { invokeAction("remove-media-assets", { projectId: "p", assetIds }); });
	let invokeAction: typeof import("./registry").invokeAction;
	let getBrowserTranslator: typeof import("@/i18n/browser").getBrowserTranslator;
	beforeEach(async () => {
		({ invokeAction } = await import("./registry"));
		({ getBrowserTranslator } = await import("@/i18n/browser"));
		spyOn(editor.media, "persistBinChange").mockResolvedValue(undefined as never);
		await act(async () => {
			editor.media.setAssets({ assets: ["media-bg", "media-next", "media-spare"].map((id) => ({ id, name: id, type: "video", file: new File([new Uint8Array(4)], `${id}.mp4`) })) as never });
		});
	});

	test("deleting media that clips play says how many clips went with it, and Undo brings them back", async () => {
		const info = spyOn(toast, "info");
		try {
			// Media no clip plays goes quietly.
			await remove(["media-spare"]);
			expect(info).not.toHaveBeenCalled();
			await remove(["media-bg", "media-next"]);
			expect(clips().bg).toBeUndefined();
			expect(clips().next).toBeUndefined();
			expect(info).toHaveBeenCalledTimes(1);
			const [message, options] = info.mock.calls[0] as unknown as [string, { action: { onClick: () => void } }];
			expect(message).toBe(removedText(2));
			await act(async () => { options.action.onClick(); });
			expect(clips().bg).toEqual([[0, 4]]);
			expect(clips().next).toEqual([[4, 8]]);
		} finally {
			info.mockRestore();
		}
	});

	test("the notice's Undo does not undo a later edit in the delete's place", async () => {
		const info = spyOn(toast, "info");
		try {
			await remove(["media-bg"]);
			const [, options] = info.mock.calls[0] as unknown as [string, { action: { onClick: () => void } }];
			// Another edit after the delete: the notice's Undo leaves it, and the delete, alone.
			await act(async () => { editor.timeline.toggleElementsMuted({ elements: [{ trackId: "audio", elementId: "music" }] }); });
			const after = editor.command.getUndoLabel();
			expect(after).not.toBe("history.removeMedia");
			await act(async () => { options.action.onClick(); });
			expect(editor.command.getUndoLabel()).toBe(after);
			expect(clips().bg).toBeUndefined();
			expect(info.mock.calls.at(-1)?.[0]).toBe(getBrowserTranslator()("assets.undoGone"));
		} finally {
			info.mockRestore();
		}
	});

	test("the single-item action says it too", async () => {
		const info = spyOn(toast, "info");
		try {
			await act(async () => { invokeAction("remove-media-asset", { projectId: "p", assetId: "media-bg" }); });
			expect(clips().bg).toBeUndefined();
			expect(info.mock.calls[0]?.[0]).toBe(removedText(1));
		} finally {
			info.mockRestore();
		}
	});

	test("media a locked clip plays is not deleted", async () => {
		const info = spyOn(toast, "info");
		try {
			await act(async () => { editor.timeline.setElementsLocked({ elements: [bg], locked: true }); });
			await remove(["media-bg"]);
			expect(clips().bg).toEqual([[0, 4]]);
			expect(editor.media.getAssets().some(({ id }) => id === "media-bg")).toBe(true);
			expect(info.mock.calls[0]?.[0]).toBe(getBrowserTranslator()("assets.keptLocked", { count: 1 }));
		} finally {
			info.mockRestore();
		}
	});
});

describe("editor style keys", () => {
	// In act: the listener reads the keys from its last render.
	const useStyle = (style: "bopcut" | "premiere" | "capcut") => act(async () => { useKeybindingsStore.getState().setEditorStyle(style); });
	const markOneSecond = async () => {
		await act(async () => { editor.playback.seek({ time: t(1) }); });
		await pressKey("i", "KeyI");
		await act(async () => { editor.playback.seek({ time: t(2) }); });
		await pressKey("o", "KeyO");
	};
	afterEach(async () => {
		await useStyle("bopcut");
		useRangeMarksStore.getState().clear();
	});

	test("in Premiere Pro style the ' key extracts the marked range, wherever the layout puts it, and Shift+Delete does not", async () => {
		await markOneSecond();
		// bopcut's own style has nothing on the key.
		await pressKey("'", "Quote");
		expect(clips()).toEqual(whole);
		await pressKey("Delete", "Delete", { shiftKey: true });
		const extracted = clips();
		expect(extracted).not.toEqual(whole);
		expect(editor.command.getUndoLabel()).toBe("history.cutRange");
		await act(async () => { editor.command.undo(); });
		expect(clips()).toEqual(whole);

		await useStyle("premiere");
		await markOneSecond();
		await pressKey("Delete", "Delete", { shiftKey: true });
		expect(clips()).toEqual(whole);
		await pressKey("'", "Quote");
		expect(clips()).toEqual(extracted);
		// The same key as a dead key (US-International), and as another character (German Ä).
		for (const key of ["Dead", "ä"]) {
			await act(async () => { editor.command.undo(); });
			expect(clips()).toEqual(whole);
			await markOneSecond();
			await pressKey(key, "Quote");
			expect(clips()).toEqual(extracted);
		}
	});

	test("in Premiere Pro style Q and W trim to the playhead and move later clips back, with ripple editing off", async () => {
		const { useTimelineStore } = await import("@/timeline/timeline-store");
		expect(useTimelineStore.getState().rippleEditingEnabled).toBe(false);
		await useStyle("premiere");
		await select(bg);
		await pressKey("q", "KeyQ");
		expect(clips()).toEqual({ ...whole, bg: [[0, 3]], next: [[3, 7]] });
		expect(editor.playback.getCurrentTime()).toBe(t(0));
		expect(editor.command.getUndoLabel()).toBe("history.rippleTrim");
		// One Undo step, and Redo ripples again.
		await act(async () => { editor.command.undo(); });
		expect(clips()).toEqual(whole);
		expect(editor.command.getRedoLabel()).toBe("history.rippleTrim");
		await act(async () => { editor.command.redo(); });
		expect(clips()).toEqual({ ...whole, bg: [[0, 3]], next: [[3, 7]] });
		expect(editor.command.getUndoLabel()).toBe("history.rippleTrim");
		await act(async () => { editor.command.undo(); });

		await act(async () => { editor.playback.seek({ time: t(1) }); });
		await select(bg);
		await pressKey("w", "KeyW");
		expect(clips()).toEqual({ ...whole, bg: [[0, 1]], next: [[1, 5]] });
		expect(editor.playback.getCurrentTime()).toBe(t(1));
		expect(useTimelineStore.getState().rippleEditingEnabled).toBe(false);
		expect(editor.command.isRippleEnabled).toBe(false);
		// Trim Previous and Next Edit to Playhead leave the gap.
		await act(async () => { editor.command.undo(); });
		await select(bg);
		await pressKey("q", "KeyQ", { altKey: true });
		expect(clips()).toEqual({ ...whole, bg: [[1, 4]] });
		expect(editor.command.getUndoLabel()).toBe("history.trim");
	});

	test("in CapCut style Q and W close the gap on Main, not on other tracks, and not where the person turned that off (#1722)", async () => {
		const { useTimelineStore } = await import("@/timeline/timeline-store");
		const page = dom.document.documentElement as unknown as HTMLElement;
		page.dataset.editorStyle = "capcut";
		await useStyle("capcut");
		try {
			await select(bg);
			await pressKey("q", "KeyQ");
			expect(clips()).toEqual({ ...whole, bg: [[0, 3]], next: [[3, 7]] });
			expect(editor.playback.getCurrentTime()).toBe(t(0));
			await act(async () => { editor.command.undo(); editor.playback.seek({ time: t(1) }); });
			await select(next);
			await act(async () => { editor.playback.seek({ time: t(5) }); });
			await pressKey("q", "KeyQ");
			expect(clips()).toEqual({ ...whole, next: [[4, 7]] });
			await act(async () => { editor.command.undo(); editor.playback.seek({ time: t(1) }); });
			await select(bg);
			await pressKey("w", "KeyW");
			expect(clips()).toEqual({ ...whole, bg: [[0, 1]], next: [[1, 5]] });
			await act(async () => { editor.command.undo(); });
			await select(title);
			await pressKey("q", "KeyQ");
			expect(clips()).toEqual({ ...whole, title: [[1, 4]] });
			await act(async () => { editor.command.undo(); });

			// A project made with the gaps on Main closed: the ripple button's shortcut turns that off, and Q leaves them then.
			await act(async () => { editor.project.setActiveProject({ project: { ...editor.project.getActive(), settings: { ...editor.project.getActive().settings, ripplesMain: true } } }); });
			const { invokeAction } = await import("@/actions");
			await act(async () => { invokeAction("toggle-ripple-editing"); });
			expect(useTimelineStore.getState()).toMatchObject({ mainRippleEnabled: false, rippleEditingEnabled: false });
			await select(bg);
			await pressKey("q", "KeyQ");
			expect(clips()).toEqual({ ...whole, bg: [[1, 4]] });
		} finally {
			delete page.dataset.editorStyle;
			useTimelineStore.setState({ mainRippleEnabled: true });
		}
	});

	test("in Premiere Pro style Q with nothing selected trims every clip under the playhead", async () => {
		await useStyle("premiere");
		await pressKey("q", "KeyQ");
		expect(clips()).toEqual({ title: [[0, 3]], bg: [[0, 3]], next: [[3, 7]], music: [[0, 3]] });
	});

	test("in Premiere Pro style Shift+Delete is Ripple Delete, and Delete leaves the gap", async () => {
		await useStyle("premiere");
		await select(title);
		await pressKey("Delete", "Delete");
		expect(clips().title).toBeUndefined();
		await act(async () => { editor.command.undo(); });
		await select(bg);
		await pressKey("Delete", "Delete");
		expect(clips()).toEqual({ title: [[0, 4]], next: [[4, 8]], music: [[0, 4]] });
		expect(editor.command.getUndoLabel()).toBe("history.delete");
		await act(async () => { editor.command.undo(); });
		await select(bg);
		await pressKey("Delete", "Delete", { shiftKey: true });
		expect(clips()).toEqual({ title: [[0, 4]], next: [[0, 4]], music: [[0, 4]] });
		expect(editor.command.getUndoLabel()).toBe("history.rippleDelete");
		await act(async () => { editor.command.undo(); });
		expect(clips()).toEqual(whole);
		await select(bg);
		await pressKey("Backspace", "Backspace", { altKey: true });
		expect(clips()).toEqual({ title: [[0, 4]], next: [[0, 4]], music: [[0, 4]] });
		expect(editor.command.getUndoLabel()).toBe("history.rippleDelete");
		// The next edit is named after its own tool again.
		await select(next);
		await pressKey("Delete", "Delete");
		expect(editor.command.getUndoLabel()).toBe("history.delete");
		// Selected keys do not ripple: Shift+Delete removes them under their own name.
		await act(async () => {
			editor.timeline.upsertKeyframes({ keyframes: [{ ...title, propertyPath: "opacity", time: t(1), value: 0.5, keyframeId: "k" }] });
			editor.selection.setSelectedKeyframes({ keyframes: [{ ...title, propertyPath: "opacity", keyframeId: "k" }] });
		});
		await pressKey("Delete", "Delete", { shiftKey: true });
		expect(editor.command.getUndoLabel()).toBe("history.deleteKeyframe");
	});

	test("typing ' in a text field cuts nothing", async () => {
		await useStyle("premiere");
		await markOneSecond();
		const input = dom.document.createElement("input");
		dom.document.body.append(input);
		input.focus();
		try {
			for (const key of ["'", "Dead"]) {
				await act(async () => { input.dispatchEvent(new dom.KeyboardEvent("keydown", { key, code: "Quote", bubbles: true, cancelable: true })); });
			}
			expect(clips()).toEqual(whole);
			// A cut would have cleared the marks.
			expect(useRangeMarksStore.getState().marks?.out).toBeDefined();
		} finally {
			input.remove();
		}
	});
});

describe("select beside the playhead", () => {
	test("] selects what ends after the playhead, [ what starts before it, both with the clips under it", async () => {
		// At 4 s the clips only touch the playhead with an edge: each is on one side.
		await act(async () => { editor.playback.seek({ time: t(4) }); });
		await pressKey("]", "BracketRight");
		expect(selectedNames()).toEqual(["next@4"]);
		await pressKey("[", "BracketLeft");
		expect(selectedNames().sort()).toEqual(["bg@0", "music@0", "title@0"]);
		// At 2 s three clips are under the playhead: both keys take them.
		await act(async () => { editor.playback.seek({ time: t(2) }); });
		await pressKey("]", "BracketRight");
		expect(selectedNames().sort()).toEqual(["bg@0", "music@0", "next@4", "title@0"]);
		await pressKey("[", "BracketLeft");
		expect(selectedNames().sort()).toEqual(["bg@0", "music@0", "title@0"]);
	});

	test("clips on a hidden track are left out", async () => {
		const scene = editor.scenes.getActiveScene();
		await act(async () => {
			editor.scenes.setScenes({
				scenes: editor.scenes.getScenes().map((item) => item.id === scene.id
					? { ...item, tracks: { ...item.tracks, overlay: item.tracks.overlay.map((track) => ({ ...track, hidden: true })) } }
					: item),
				activeSceneId: scene.id,
			});
			editor.playback.seek({ time: t(4) });
		});
		await pressKey("[", "BracketLeft");
		expect(selectedNames().sort()).toEqual(["bg@0", "music@0"]);
	});
});

describe("select beside the playhead on picked tracks", () => {
	test("Shift+] and Shift+[ stay on the selected clips' tracks; with nothing selected they take every track", async () => {
		await select(bg);
		await act(async () => { editor.playback.seek({ time: t(2) }); });
		await pressKey("]", "BracketRight", { shiftKey: true });
		expect(selectedNames().sort()).toEqual(["bg@0", "next@4"]);
		await pressKey("[", "BracketLeft", { shiftKey: true });
		expect(selectedNames()).toEqual(["bg@0"]);
		await select();
		await pressKey("]", "BracketRight", { shiftKey: true });
		expect(selectedNames().sort()).toEqual(["bg@0", "music@0", "next@4", "title@0"]);
	});
});

describe("J/K/L shuttle", () => {
	test("a shuttle that cannot start, or that an edit stops, leaves no speed for the next Play", async () => {
		const frame = globalThis.requestAnimationFrame;
		globalThis.requestAnimationFrame = () => 0;
		const state = () => [editor.playback.getIsPlaying(), editor.playback.getRate()];
		try {
			// Backwards from the start there is nothing to play.
			await act(async () => editor.playback.seek({ time: t(0) }));
			await pressKey("j", "KeyJ");
			expect(state()).toEqual([false, 1]);
			await act(async () => editor.playback.toggle());
			expect(state()).toEqual([true, 1]);
			await pressKey("l", "KeyL");
			expect(state()).toEqual([true, 2]);
			await act(async () => {
				editor.playback.seek({ time: t(7) });
				editor.timeline.deleteElements({ elements: [next] });
			});
			expect(state()).toEqual([false, 1]);
		} finally {
			globalThis.requestAnimationFrame = frame;
		}
	});

	test("L, L, L plays at 1×, 2× and 4×; K stops at normal speed; J plays backward; Shift+L still steps 1 s", async () => {
		const raf = Object.getOwnPropertyDescriptor(globalThis, "requestAnimationFrame");
		const cancel = Object.getOwnPropertyDescriptor(globalThis, "cancelAnimationFrame");
		Object.defineProperty(globalThis, "requestAnimationFrame", { configurable: true, value: () => 1 });
		Object.defineProperty(globalThis, "cancelAnimationFrame", { configurable: true, value: () => {} });
		const state = () => [editor.playback.getIsPlaying(), editor.playback.getRate()];
		try {
			await pressKey("l", "KeyL");
			expect(state()).toEqual([true, 1]);
			await pressKey("l", "KeyL");
			expect(state()).toEqual([true, 2]);
			await pressKey("l", "KeyL");
			expect(state()).toEqual([true, 4]);
			await pressKey("k", "KeyK");
			expect(state()).toEqual([false, 1]);
			await pressKey("j", "KeyJ");
			expect(state()).toEqual([true, -1]);
			await pressKey("l", "KeyL");
			expect(state()).toEqual([true, 1]);
			await pressKey("k", "KeyK");
			const before = editor.playback.getCurrentTime();
			await pressKey("L", "KeyL", { shiftKey: true });
			expect(editor.playback.getCurrentTime() - before).toBe(t(1));
		} finally {
			if (raf) Object.defineProperty(globalThis, "requestAnimationFrame", raf);
			else Reflect.deleteProperty(globalThis, "requestAnimationFrame");
			if (cancel) Object.defineProperty(globalThis, "cancelAnimationFrame", cancel);
			else Reflect.deleteProperty(globalThis, "cancelAnimationFrame");
		}
	});
});

describe("grouping keys (#1466)", () => {
	async function ctrlG(target: { dispatchEvent(event: unknown): boolean } = dom.document.body, init: { shiftKey?: boolean; repeat?: boolean } = {}) {
		const event = new dom.KeyboardEvent("keydown", { key: init.shiftKey ? "G" : "g", code: "KeyG", ctrlKey: true, ...init, bubbles: true, cancelable: true });
		await act(async () => { target.dispatchEvent(event); });
		return event;
	}
	const groupOf = (ref: ElementRef) => editor.timeline.getElementsWithTracks({ elements: [ref] })[0]?.element.groupId;

	test("Ctrl+G groups the selected clips once per press, and Ctrl+Shift+G ungroups them, without the preview", async () => {
		await select(bg, next);
		expect((await ctrlG()).defaultPrevented).toBe(true);
		const group = groupOf(bg);
		expect(group).toBeString();
		expect(groupOf(next)).toBe(group);
		expect(groupOf(title)).toBeUndefined();
		// A held key: the repeats make no new group.
		await ctrlG(dom.document.body, { repeat: true });
		expect(groupOf(bg)).toBe(group);
		await ctrlG(dom.document.body, { shiftKey: true });
		expect([groupOf(bg), groupOf(next)]).toEqual([undefined, undefined]);
		await act(async () => { editor.command.undo(); });
		expect(groupOf(next)).toBe(group);
		await act(async () => { editor.command.undo(); });
		expect(editor.command.canUndo()).toBe(false);
	});

	test("in a text field Ctrl+G is the field's; on a slider it groups", async () => {
		await select(bg, next);
		const field = dom.document.createElement("input");
		dom.document.body.append(field);
		field.focus();
		expect((await ctrlG(field)).defaultPrevented).toBe(false);
		expect(groupOf(bg)).toBeUndefined();
		field.type = "range";
		await ctrlG(field);
		expect(groupOf(bg)).toBeString();
		field.remove();
	});

	test("under an open menu, or while a project loads, Ctrl+G groups nothing and still never reaches the browser's find", async () => {
		const { useKeybindingsStore } = await import("./keybindings-store");
		await select(bg, next);
		await act(async () => { useKeybindingsStore.getState().openOverlay("menu"); });
		try {
			expect((await ctrlG()).defaultPrevented).toBe(true);
			expect(groupOf(bg)).toBeUndefined();
		} finally {
			await act(async () => { useKeybindingsStore.getState().closeOverlay("menu"); });
		}
		await act(async () => { useKeybindingsStore.getState().setLoadingProject(true); });
		try {
			expect((await ctrlG(dom.document.body, { shiftKey: true })).defaultPrevented).toBe(true);
		} finally {
			await act(async () => { useKeybindingsStore.getState().setLoadingProject(false); });
		}
		expect(groupOf(bg)).toBeUndefined();
	});

	test("the keys are set in Shortcuts like any other: Ctrl+G given to another action does only that", async () => {
		const { useKeybindingsStore } = await import("./keybindings-store");
		try {
			await act(async () => { useKeybindingsStore.getState().updateKeybinding({ key: "ctrl+g", action: "toggle-bookmark" }); });
			await select(bg, next);
			await ctrlG();
			expect(groupOf(bg)).toBeUndefined();
			expect(editor.scenes.getActiveScene().bookmarks).toHaveLength(1);
		} finally {
			useKeybindingsStore.getState().resetToDefaults();
		}
	});
});

describe("an open source view", () => {
	afterEach(() => {
		useSourceView.getState().close();
		registerSourceControls(null);
	});

	test("takes Esc, J, K, L and the jumps; the timeline's playhead and selection stay (#1726)", async () => {
		const source = { at: 60, playing: false };
		registerSourceControls({
			toggle: () => { source.playing = !source.playing; },
			play: () => { source.playing = true; },
			pause: () => { source.playing = false; },
			time: () => source.at,
			seek: (seconds) => { source.at = seconds; },
			step: (seconds) => { source.at += seconds; },
			frame: () => 1 / 30,
		});
		await select(title);
		await act(async () => { useSourceView.getState().open("talk"); });
		const playhead = editor.playback.getCurrentTime();

		await press("l");
		expect([source.playing, editor.playback.getIsPlaying()]).toEqual([true, false]);
		await press("k");
		expect(source.playing).toBe(false);
		await pressKey("ArrowRight", "ArrowRight", { shiftKey: true });
		await pressKey("ArrowLeft", "ArrowLeft", { shiftKey: true });
		await pressKey("ArrowRight", "ArrowRight", { shiftKey: true });
		expect(source.at).toBe(65);
		expect(editor.playback.getCurrentTime()).toBe(playhead);

		await press("Escape");
		expect(useSourceView.getState().mediaId).toBeNull();
		expect(selectedNames()).toEqual(["title@0"]);
		// Closed: Esc is the timeline's again.
		await press("Escape");
		expect(selectedNames()).toEqual([]);
	});
});

describe("moving through the timeline by keys (#1982)", () => {
	const at = () => editor.playback.getCurrentTime() / t(1);

	test("Down and Up go from cut to cut, and Shift+M and Ctrl+Shift+M from marker to marker", async () => {
		await pressKey("ArrowDown", "ArrowDown");
		expect(at()).toBe(4);
		await pressKey("ArrowDown", "ArrowDown");
		expect(at()).toBe(8);
		// No cut after the end: the playhead stays.
		await pressKey("ArrowDown", "ArrowDown");
		expect(at()).toBe(8);
		await pressKey("ArrowUp", "ArrowUp");
		await pressKey("ArrowUp", "ArrowUp");
		expect(at()).toBe(0);

		// M adds a marker in bopcut's own style too.
		await act(async () => { editor.playback.seek({ time: t(6) }); });
		await pressKey("m", "KeyM");
		await act(async () => { editor.playback.seek({ time: t(2) }); });
		await pressKey("m", "KeyM");
		expect(editor.scenes.getActiveScene().bookmarks).toHaveLength(2);
		await act(async () => { editor.playback.seek({ time: t(0) }); });
		await pressKey("M", "KeyM", { shiftKey: true });
		expect(at()).toBe(2);
		await pressKey("M", "KeyM", { shiftKey: true });
		expect(at()).toBe(6);
		await pressKey("M", "KeyM", { ctrlKey: true, shiftKey: true });
		expect(at()).toBe(2);
	});

	test("Alt+Right and Alt+Left move the selected clips by a frame, five with Shift, one Undo each", async () => {
		await select(title);
		await pressKey("ArrowRight", "ArrowRight", { altKey: true });
		expect(clips().title).toEqual([[1 / 30, 4 + 1 / 30]]);
		await pressKey("ArrowRight", "ArrowRight", { altKey: true, shiftKey: true });
		expect(clips().title[0][0]).toBeCloseTo(6 / 30, 9);
		// The playhead stays where it was.
		expect(at()).toBe(1);
		await act(async () => { editor.command.undo(); });
		expect(clips().title).toEqual([[1 / 30, 4 + 1 / 30]]);
		await act(async () => { editor.command.undo(); });
		expect(clips()).toEqual(whole);

		// The clip before it is in the way: nothing moves, and it says so.
		const info = spyOn(toast, "info");
		try {
			await select(next);
			await pressKey("ArrowLeft", "ArrowLeft", { altKey: true });
			expect(clips()).toEqual(whole);
			expect(info).toHaveBeenCalledTimes(1);
		} finally {
			info.mockRestore();
		}
	});

	test("Shift+Delete with nothing marked ripple deletes the selection; with In and Out it cuts the range", async () => {
		await select(bg);
		await pressKey("Delete", "Delete", { shiftKey: true });
		expect(clips().next).toEqual([[0, 4]]);
		expect(clips().bg).toBeUndefined();
		await act(async () => { editor.command.undo(); });
		expect(clips()).toEqual(whole);

		// Marked from 1 s to 2 s: that second goes from every track, whatever is selected.
		await press("i");
		await act(async () => { editor.playback.seek({ time: t(2) }); });
		await press("o");
		await select(bg);
		await pressKey("Delete", "Delete", { shiftKey: true });
		expect(clips().next).toEqual([[3, 7]]);
	});

	test("= and - zoom the timeline and Shift+Z fits it, by the key's place on the keyboard", async () => {
		const { bindAction, unbindAction } = await import("./registry");
		const calls: string[] = [];
		const handlers = (["timeline-zoom-in", "timeline-zoom-out", "timeline-zoom-fit"] as const).map((action) => {
			const handler = () => { calls.push(action); };
			bindAction(action, handler);
			return [action, handler] as const;
		});
		try {
			await pressKey("=", "Equal");
			await pressKey("-", "Minus");
			// Shift+= types +: still the key of =, so not bound to anything here.
			await pressKey("+", "Equal", { shiftKey: true });
			await pressKey("+", "NumpadAdd");
			await pressKey("Z", "KeyZ", { shiftKey: true });
			expect(calls).toEqual(["timeline-zoom-in", "timeline-zoom-out", "timeline-zoom-in", "timeline-zoom-fit"]);
		} finally {
			for (const [action, handler] of handlers) unbindAction(action, handler);
		}
	});
});
