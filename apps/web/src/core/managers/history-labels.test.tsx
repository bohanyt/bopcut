import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { fixture, getHost, t, video } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { BatchCommand } = await import("@/commands/batch-command");
const { DeleteElementsCommand } = await import("@/commands/timeline/element/delete-elements");
const { AddMediaAssetCommand } = await import("@/commands/media/add-media-asset");
const { InsertElementCommand } = await import("@/commands/timeline/element/insert-element");
const { SplitElementsCommand } = await import("@/commands/timeline/element/split-elements");
const { LocaleProvider } = await import("@/i18n/provider");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { TimelineToolbar, splitMenuActions } = await import("@/timeline/components/timeline-toolbar");
const { createTranslator } = await import("@/i18n/translate");
const { MAX_UNDO_STEPS } = await import("./commands");

let editor: ReturnType<typeof EditorCore.getInstance>;
const bg = { trackId: "t-main", elementId: "bg" };
const next = { trackId: "t-main", elementId: "next" };

beforeEach(() => {
	EditorCore.reset();
	editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	const host = getHost(scenes);
	host.tracks = { overlay: [], main: { ...host.tracks.main, elements: [video("bg", 0, 4), video("next", 4, 4)] }, audio: [] };
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes,
			currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
});
afterEach(() => EditorCore.reset());

test("Undo and Redo know the name of the step they take back or do again", () => {
	expect([editor.command.getUndoLabel(), editor.command.getRedoLabel()]).toEqual([null, null]);
	editor.timeline.splitElements({ elements: [bg], splitTime: t(1) });
	expect(editor.command.getUndoLabel()).toBe("history.split");
	editor.timeline.deleteElements({ elements: [next] });
	expect(editor.command.getUndoLabel()).toBe("history.delete");
	editor.command.undo();
	expect([editor.command.getUndoLabel(), editor.command.getRedoLabel()]).toEqual(["history.split", "history.delete"]);
	editor.command.undo();
	expect([editor.command.getUndoLabel(), editor.command.getRedoLabel()]).toEqual([null, "history.split"]);
	editor.command.redo();
	expect([editor.command.getUndoLabel(), editor.command.getRedoLabel()]).toEqual(["history.split", "history.delete"]);
});

test("a batch is named after the steps in it when they share one name, and unnamed when they differ", () => {
	const remove = (ref: typeof bg) => new DeleteElementsCommand({ elements: [ref] });
	expect(new BatchCommand([remove(bg), remove(next)]).label).toBe("history.delete");
	// Adding the media is not a step of its own: adding it and its clip is the clip's step.
	const addMedia = new AddMediaAssetCommand({ projectId: "p", assetId: "a", ratchetFps: false });
	expect(addMedia.label).toBeNull();
	expect(new BatchCommand([addMedia, remove(bg)]).label).toBe("history.delete");
	editor.timeline.splitElements({ elements: [bg], splitTime: t(1) });
	const split = editor.command.getUndoLabel();
	expect(new BatchCommand([remove(bg), { label: split } as never]).label).toBeNull();
	expect(new BatchCommand([addMedia]).label).toBeNull();
	// A tool can name the batch itself (a drop on a new track is the element's step).
	expect(new BatchCommand([addMedia, remove(bg)], undefined, "history.addText").label).toBe("history.addText");
});

test("adding is named after what is added, and keeping one side of a split is a trim", () => {
	const added = (type: string) => new InsertElementCommand({ element: { type } as never, placement: { mode: "auto" } as never }).label;
	expect(["video", "image", "audio", "compound", "text", "sticker", "graphic", "effect"].map(added)).toEqual([
		"history.add", "history.add", "history.add", "history.add",
		"history.addText", "history.addSticker", "history.addGraphic", "history.addEffect",
	]);
	const icon = new InsertElementCommand({ element: { type: "graphic", definitionId: "icon" } as never, placement: { mode: "auto" } as never });
	expect(icon.label).toBe("history.addSticker");
	const kept = (retainSide: "both" | "left" | "right") => new SplitElementsCommand({ elements: [bg], splitTime: t(1), retainSide }).label;
	expect([kept("both"), kept("left"), kept("right")]).toEqual(["history.split", "history.trim", "history.trim"]);
});

test("a tool names the steps it makes, also on Redo, and only while it runs", () => {
	editor.command.named("history.cut", () => editor.timeline.deleteElements({ elements: [next] }));
	expect(editor.command.getUndoLabel()).toBe("history.cut");
	editor.command.undo();
	expect(editor.command.getRedoLabel()).toBe("history.cut");
	editor.command.redo();
	expect(editor.command.getUndoLabel()).toBe("history.cut");
	expect(() => editor.command.named("history.cut", () => { throw new Error("stop"); })).toThrow("stop");
	editor.timeline.splitElements({ elements: [bg], splitTime: t(1) });
	expect(editor.command.getUndoLabel()).toBe("history.split");
});

test("the toolbar's Undo and Redo say the step, in the style's words", async () => {
	const dom = new Window();
	const globals = {
		window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement,
		getComputedStyle: dom.getComputedStyle.bind(dom), ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
		IS_REACT_ACT_ENVIRONMENT: true,
	};
	const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	const { createRoot } = await import("react-dom/client");
	const root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	const labels = async (style: "bopcut" | "premiere" | "capcut", locale: "en" | "id" = "en") => {
		await act(async () => {
			root.render(
				<LocaleProvider key={`${style}-${locale}`} initialLocale={locale} initialStyle={style}>
					<TooltipProvider><TimelineToolbar zoomLevel={1} minZoom={0.1} setZoomLevel={() => {}} /></TooltipProvider>
				</LocaleProvider>,
			);
		});
		return read();
	};
	const read = () => [...dom.document.querySelectorAll("button[aria-label]")]
		.map((button) => button.getAttribute("aria-label") ?? "")
		.filter((name) => /^(Undo|Redo|Urungkan|Ulangi)\b/.test(name));
	try {
		expect(await labels("bopcut")).toEqual(["Undo", "Redo"]);
		await act(async () => {
			editor.timeline.splitElements({ elements: [bg], splitTime: t(1) });
			editor.timeline.deleteElements({ elements: [next] });
			editor.command.undo();
		});
		expect(await labels("bopcut")).toEqual(["Undo Split", "Redo Delete"]);
		expect(await labels("premiere")).toEqual(["Undo Add Edit", "Redo Delete"]);
		expect(await labels("bopcut", "id")).toEqual(["Undo Bagi", "Redo Hapus"]);
		expect(await labels("capcut", "id")).toEqual(["Urungkan Bagi", "Ulangi Hapus"]);
		// Each step changes the names by itself, without rendering the toolbar again from outside.
		await labels("bopcut");
		await act(async () => { editor.command.undo(); });
		expect(read()).toEqual(["Undo", "Redo Split"]);
		await act(async () => { editor.command.redo(); });
		expect(read()).toEqual(["Undo Split", "Redo Delete"]);

		// The cuts other than Split sit under the arrow beside it; CapCut keeps Delete left and right in view.
		const names = () => [...dom.document.querySelectorAll("button[aria-label]")].map((button) => button.getAttribute("aria-label"));
		await act(async () => { editor.selection.clearSelection(); });
		for (const style of ["bopcut", "premiere", "capcut"] as const) {
			const tr = createTranslator("en", style);
			await labels(style);
			const shown = names();
			expect(shown).toContain(tr("timeline.splitElement"));
			// With nothing selected, Split cuts every clip; CapCut's does nothing.
			const split = [...dom.document.querySelectorAll("button[aria-label]")].find((button) => button.getAttribute("aria-label") === tr("timeline.splitElement"));
			expect(split?.hasAttribute("disabled")).toBe(style === "capcut");
			expect(shown).toContain(tr("timeline.moreSplits"));
			for (const gone of ["timeline.splitLeftClose", "timeline.freezeFrame", "pauses.menu", "timeline.extractAudio", "timeline.recoverAudio"] as const) {
				expect(shown).not.toContain(tr(gone));
			}
			for (const side of ["timeline.splitLeft", "timeline.splitRight"] as const) {
				expect(shown.includes(tr(side))).toBe(style === "capcut");
			}
			// Duplicate and Delete have nothing to work on yet either. Delete also takes selected keys away.
			const off = () => (["timeline.duplicateElement", "timeline.deleteElement"] as const).map((key) =>
				[...dom.document.querySelectorAll("button[aria-label]")].find((button) => button.getAttribute("aria-label") === tr(key))?.hasAttribute("disabled"));
			expect(off()).toEqual([true, true]);
			await act(async () => { editor.selection.setSelectedElements({ elements: [bg] }); });
			expect(off()).toEqual([false, false]);
			await act(async () => {
				editor.selection.setSelectedElements({ elements: [] });
				editor.selection.setSelectedKeyframes({ keyframes: [{ ...bg, propertyPath: "opacity", keyframeId: "k" }] });
			});
			expect(off()).toEqual([true, false]);
			await act(async () => { editor.selection.clearSelection(); });
		}
		// What the arrow's menu holds: CapCut's has no second Delete left and right.
		expect(splitMenuActions("bopcut")).toEqual(["split-left", "split-right", "split-left-close", "close-gap", "freeze-frame"]);
		expect(splitMenuActions("premiere")).toEqual(["split-left", "split-right", "split-left-close", "close-gap", "freeze-frame"]);
		expect(splitMenuActions("capcut")).toEqual(["split-left-close", "close-gap", "freeze-frame"]);

		// With nothing to undo Undo is off, unless older steps were let go: then it says so (#1438).
		await labels("bopcut");
		const undoButton = () => [...dom.document.querySelectorAll("button[aria-label]")].find((button) => button.getAttribute("aria-label") === "Undo");
		await act(async () => { while (editor.command.canUndo()) editor.command.undo(); });
		expect(undoButton()?.hasAttribute("disabled")).toBe(true);
		await act(async () => {
			for (let step = 0; step <= MAX_UNDO_STEPS; step++) editor.timeline.updateElements({ updates: [{ ...bg, patch: { name: `take ${step}` } }] });
			while (editor.command.canUndo()) editor.command.undo();
		});
		expect(undoButton()?.hasAttribute("disabled")).toBe(false);
	} finally {
		await act(async () => { root.unmount(); });
		await dom.close();
		for (const [key, descriptor] of originals) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor);
			else delete (globalThis as Record<string, unknown>)[key];
		}
	}
});

test("every step name reads in both languages and takes the style's words", () => {
	const premiere = createTranslator("en", "premiere");
	expect(premiere("history.undoNamed", { step: premiere("history.bookmark") })).toBe("Undo Marker");
	expect(premiere("history.newScene")).toBe("New sequence");
	expect(premiere("history.createCompound")).toBe("Nest");
	expect(createTranslator("id", "after-effects")("history.deleteScene")).toBe("Hapus composition");
	expect(createTranslator("en", "after-effects")("history.split")).toBe("Split Layer");
	expect(premiere("history.cutRange")).toBe("Extract");
	expect(premiere("history.rippleDelete")).toBe("Ripple Delete");
	expect(createTranslator("id", "premiere")("history.rippleTrim")).toBe("Ripple Trim");
	expect(createTranslator("id", "capcut")("history.undoNamed", { step: createTranslator("id", "capcut")("history.trim") })).toBe("Urungkan Hapus");
	expect(createTranslator("id")("history.trim")).toBe("Pangkas");
	expect(createTranslator("en")("history.addText")).toBe("Add text");
});
