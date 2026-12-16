import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import { fixture, getHost, text, video } from "@/timeline/__tests__/compound-fixtures";
import type { TextElement, VideoElement } from "@/timeline";

// The Radix dialog does not render in happy-dom: a plain stand-in shows its content while open.
const realDialog = { ...(await import("@/components/ui/dialog")) };
const plain = ({ children, className }: { children?: ReactNode; className?: string }) => <div className={className}>{children}</div>;
mock.module("@/components/ui/dialog", () => ({
	...realDialog,
	Dialog: ({ open, children }: { open: boolean; children?: ReactNode }) => (open ? <div>{children}</div> : null),
	DialogBody: plain, DialogContent: plain, DialogHeader: plain, DialogTitle: plain, DialogDescription: plain, DialogFooter: plain,
}));
mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { TICKS_PER_SECOND } = await import("@/wasm");
type MediaTime = import("@/wasm").MediaTime;
const { sceneSignalBuilder } = await import("../scene-cuts");
const { applyShotSplit, ShotSplitHost, useShotSplitPreview, useShotSplitRequest } = await import("../components/shot-split-dialog");
const { ShotCutMarks } = await import("../components/timeline-element");

const dom = new Window();
const globals = {
	window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement,
	HTMLInputElement: dom.HTMLInputElement, getComputedStyle: dom.getComputedStyle.bind(dom), Event: dom.Event,
	IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root | null = null;
beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
});
afterEach(async () => {
	if (root) await act(async () => { root?.unmount(); });
	root = null;
	dom.document.body.innerHTML = "";
	useShotSplitRequest.setState({ clip: null });
});
afterAll(async () => {
	mock.module("@/components/ui/dialog", () => realDialog);
	EditorCore.reset();
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else delete (globalThis as Record<string, unknown>)[key];
	}
});

const S = TICKS_PER_SECOND;
/** A timeline time from seconds. */
const at = (seconds: number) => (seconds * S) as MediaTime;

function setup() {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	const host = getHost(scenes);
	host.tracks.main.elements = [video("stream", 0, 4)];
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
		scenes, currentSceneId: "main",
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000" } },
	} as never });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	editor.media.setAssets({ assets: [{ id: "media-stream", name: "Stream", type: "video", width: 1920, height: 1080, file: new File(["v"], "v.mp4") }] });
	return { editor, clip: { trackId: host.tracks.main.id, elementId: "stream" } };
}

/** Three shots in the clip's 120 frames: new ones start at frames 30 and 75 (1 s and 2.5 s). */
function threeShots(count: number) {
	const builder = sceneSignalBuilder();
	for (let i = 0; i < count; i++) {
		const level = i < 30 ? 40 : i < 75 ? 140 : 220;
		builder.add(Uint8Array.from({ length: 48 * 27 }, (_, pixel) => level + ((pixel * 7 + i) % 3)), 48, 27);
	}
	return builder.done();
}

async function render(node: ReactNode) {
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en">{node}</LocaleProvider>); });
	await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
}

const parts = (editor: ReturnType<typeof EditorCore.getInstance>) =>
	(editor.scenes.getActiveScene().tracks.main.elements as VideoElement[]).map(({ startTime, duration }) => [startTime / S, duration / S]);

describe("Split into shots", () => {
	test("the cuts show on the clip; an unticked one is kept whole; the rest split it in one Undo step", async () => {
		const { editor, clip } = setup();
		const asked: number[] = [];
		useShotSplitRequest.setState({ clip });
		await render(<ShotSplitHost read={async ({ times, onProgress }) => {
			asked.push(times.length);
			onProgress?.(times.length, times.length);
			return threeShots(times.length);
		}} />);
		expect(asked).toEqual([120]);
		expect(useShotSplitPreview.getState()).toEqual({ elementId: "stream", cuts: [{ at: at(1), skipped: false }, { at: at(2.5), skipped: false }] });
		expect(dom.document.body.textContent).toContain("Cuts found: 2; 2 ticked.");
		const boxes = [...dom.document.querySelectorAll("[data-shot-cuts] [role='checkbox']")] as unknown as HTMLButtonElement[];
		expect(boxes.length).toBe(2);
		await act(async () => { boxes[0].click(); });
		expect(useShotSplitPreview.getState().cuts).toEqual([{ at: at(1), skipped: true }, { at: at(2.5), skipped: false }]);
		const apply = [...dom.document.querySelectorAll("button")].find((button) => button.textContent === "Split into 2 clips") as unknown as HTMLButtonElement;
		expect(apply.disabled).toBe(false);
		// happy-dom does not submit a form from its submit button: the form is sent as the click would.
		await act(async () => { apply.closest("form")!.dispatchEvent(new dom.Event("submit", { bubbles: true, cancelable: true }) as never); });
		expect(parts(editor)).toEqual([[0, 2.5], [2.5, 1.5]]);
		expect(editor.command.getUndoLabel()).toBe("history.splitShots");
		expect(useShotSplitRequest.getState().clip).toBeNull();
		expect(useShotSplitPreview.getState().cuts).toEqual([]);
		expect(editor.selection.getSelectedElements().length).toBe(2);
		editor.command.undo();
		expect(parts(editor)).toEqual([[0, 4]]);
	});

	test("raising the shortest shot drops the cut that would leave too short a first shot", async () => {
		const { clip } = setup();
		useShotSplitRequest.setState({ clip });
		await render(<ShotSplitHost read={async ({ times }) => threeShots(times.length)} />);
		const field = dom.document.querySelector("#shots-shortest") as unknown as HTMLInputElement;
		await act(async () => {
			const setter = Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")!.set!;
			setter.call(field, "1.2");
			field.dispatchEvent(new dom.Event("input", { bubbles: true }) as never);
		});
		expect(useShotSplitPreview.getState().cuts).toEqual([{ at: at(2.5), skipped: false }]);
	});

	test("frames that cannot be read say so and split nothing", async () => {
		const { editor, clip } = setup();
		useShotSplitRequest.setState({ clip });
		await render(<ShotSplitHost read={async () => { throw new Error("no decoder"); }} />);
		expect(dom.document.body.textContent).toContain("The frames of this clip could not be read.");
		expect(useShotSplitPreview.getState().cuts).toEqual([]);
		expect(editor.command.canUndo()).toBe(false);
	});

	test("the clip's captions are split with it, each piece's words going with the shot that plays them", () => {
		const { editor, clip } = setup();
		const words = [{ text: "one", start: 0.2, end: 0.8 }, { text: "two", start: 1.2, end: 1.8 }, { text: "three", start: 2.6, end: 3.4 }];
		const caption = {
			...text("cap", 0, 4), params: { content: "one two three" }, caption: { words, approximate: false }, captionOf: "stream",
		} as TextElement;
		const tracks = editor.scenes.getActiveScene().tracks;
		editor.timeline.updateTracks({ ...tracks, overlay: [{ id: "t-text", name: "Text", type: "text", hidden: false, elements: [caption] }, ...tracks.overlay.slice(1)] });
		const read = editor.scenes.getActiveScene().tracks.main.elements[0] as VideoElement;
		expect(applyShotSplit(editor, { clip, read, times: [at(1), at(2.5)] })).toBe(true);
		const pieces = editor.scenes.getActiveScene().tracks.main.elements.map(({ id }) => id);
		const captions = editor.scenes.getActiveScene().tracks.overlay[0].elements as TextElement[];
		expect(captions.map(({ params, captionOf }) => [params.content, captionOf])).toEqual([["one", pieces[0]], ["two", pieces[1]], ["three", pieces[2]]]);
		editor.command.undo();
		expect(editor.scenes.getActiveScene().tracks.overlay[0].elements).toEqual([caption]);
	});

	test("a clip trimmed after its frames were read is not split", () => {
		const { editor, clip } = setup();
		const read = editor.scenes.getActiveScene().tracks.main.elements[0] as VideoElement;
		editor.timeline.updateElements({ updates: [{ ...clip, patch: { trimStart: at(1) } }] });
		expect(applyShotSplit(editor, { clip, read, times: [at(1)] })).toBe(false);
		expect(applyShotSplit(editor, { clip, read: editor.scenes.getActiveScene().tracks.main.elements[0] as VideoElement, times: [at(1)] })).toBe(true);
		expect(parts(editor)).toEqual([[0, 1], [1, 3]]);
	});

	test("the timeline draws a line on the clip at each cut, faint where it is unticked", async () => {
		useShotSplitPreview.setState({ elementId: "stream", cuts: [{ at: at(1), skipped: false }, { at: at(3), skipped: true }] });
		await render(<ShotCutMarks element={video("stream", 0, 4)} />);
		const marks = [...dom.document.querySelectorAll("[data-shot-cut]")] as unknown as HTMLElement[];
		expect(marks.map((mark) => [mark.getAttribute("data-shot-cut"), mark.style.left])).toEqual([["split", "25%"], ["skipped", "75%"]]);
		await act(async () => { useShotSplitPreview.setState({ elementId: "other", cuts: [] }); });
		expect(dom.document.querySelectorAll("[data-shot-cut]").length).toBe(0);
	});
});
