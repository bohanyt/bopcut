import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { ReactNode } from "react";
import type { Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { text } from "@/timeline/__tests__/compound-fixtures";
import type { TextElement } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
// Loaded before the globals below: some modules choose their code by the presence of a document.
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { TabBar } = await import("./panels/assets/tabbar");
const { useAssetsPanelStore } = await import("./panels/assets/assets-panel-store");
const { DraggableItem } = await import("./panels/assets/draggable-item");
const { MediaDragOverlay } = await import("./panels/assets/drag-overlay");
const { KeyframeToggle } = await import("./panels/properties/components/keyframe-toggle");
const { Progress } = await import("@/components/ui/progress");
const { EditableTimecode } = await import("@/components/editable-timecode");
const { CaptionProperties } = await import("@/text/components/caption-properties");

const en = (node: ReactNode) =>
	renderToStaticMarkup(<LocaleProvider initialLocale="en"><TooltipProvider>{node}</TooltipProvider></LocaleProvider>);

const dom = new Window();
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	Node: dom.Node,
	HTMLElement: dom.HTMLElement,
	HTMLInputElement: dom.HTMLInputElement,
	CustomEvent: dom.CustomEvent,
	ResizeObserver: class { observe() {} disconnect() {} },
	IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root | null = null;

async function mount(node: ReactNode) {
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en"><TooltipProvider>{node}</TooltipProvider></LocaleProvider>); });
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
afterEach(async () => {
	if (root) await act(async () => { root?.unmount(); });
	root = null;
	dom.document.body.innerHTML = "";
	EditorCore.reset();
	useAssetsPanelStore.setState({ lastInPlace: {} });
});

test("the asset categories are a vertical tab list the arrow keys move through", async () => {
	useAssetsPanelStore.getState().setActiveTab("media");
	await mount(<TabBar />);
	const list = dom.document.querySelector("[role='tablist']") as unknown as HTMLElement;
	expect(list.getAttribute("aria-orientation")).toBe("vertical");
	expect(list.getAttribute("aria-label")).toBe("Asset categories");
	const tabs = () => [...dom.document.querySelectorAll("[role='tab']")] as unknown as HTMLElement[];
	expect(tabs().map((tab) => tab.getAttribute("aria-selected"))[0]).toBe("true");
	expect(tabs().filter((tab) => tab.getAttribute("tabindex") === "0")).toHaveLength(1);

	tabs()[0].focus();
	await act(async () => {
		tabs()[0].dispatchEvent(new dom.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }) as unknown as Event);
	});
	// Media, then Text (which holds Text and Captions).
	expect(useAssetsPanelStore.getState().activeTab).toBe("text");
	expect(tabs()[1].getAttribute("aria-selected")).toBe("true");
	expect(dom.document.activeElement as unknown).toBe(tabs()[1]);
	await act(async () => {
		tabs()[1].dispatchEvent(new dom.KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true }) as unknown as Event);
	});
	expect(tabs().at(-1)?.getAttribute("aria-selected")).toBe("true");
	expect(useAssetsPanelStore.getState().activeTab).toBe("brief");
	useAssetsPanelStore.getState().setActiveTab("media");
});

test("an asset card's + button shows when it has keyboard focus and on touch screens", () => {
	const html = en(<DraggableItem name="Blur" preview={<span />} dragData={{ id: "blur", name: "Blur", type: "effect" } as never} onAddToTimeline={() => {}} aspectRatio={1} variant="card" />);
	expect(html).toContain("focus-visible:opacity-100");
	expect(html).toContain("pointer-coarse:opacity-100");
});

test("an import in progress is a named progress bar with its percent, not a button", () => {
	const html = en(<MediaDragOverlay isVisible isProcessing progress={46} />);
	expect(html).not.toContain("<button");
	expect(html).toContain('role="progressbar"');
	expect(html).toContain('aria-valuenow="46"');
	expect(html).toContain('aria-label="Importing files"');
	expect(html).toContain("Processing your files (46%)");
	expect(en(<MediaDragOverlay isVisible onClick={() => {}} />)).toContain("<button");
});

test("an import shows the file it is on and a named Cancel, which turns into Stopping once pressed (#1431)", () => {
	const activity = { name: "long recording.mp4", position: 2, total: 3, stopping: false, onCancel: () => {} };
	const html = en(<MediaDragOverlay isVisible isProcessing progress={33} importActivity={activity} />);
	expect(html).toContain("Reading long recording.mp4 (2 of 3)");
	// Read, its bytes are saved.
	expect(en(<MediaDragOverlay isVisible isProcessing progress={40} importActivity={{ ...activity, saving: true }} />)).toContain("Saving long recording.mp4 (2 of 3)");
	expect(html).toContain('aria-label="Cancel import"');
	expect(html).toContain(">Cancel</button>");
	const stopping = en(<MediaDragOverlay isVisible isProcessing progress={33} importActivity={{ ...activity, stopping: true }} />);
	expect(stopping).toContain("Stopping…");
	// It keeps the focus: marked, not disabled.
	expect(stopping).toMatch(/<button[^>]*aria-disabled="true"/);
	expect(stopping).not.toMatch(/<button[^>]*\sdisabled=""/);
	// Without an import running there is nothing to cancel.
	expect(en(<MediaDragOverlay isVisible isProcessing progress={33} />)).not.toContain("<button");
});

test("the Media panel cancels its import with the progress' Cancel and says so when it is done (#1431)", async () => {
	const source = (await Bun.file(new URL("./panels/assets/views/assets.tsx", import.meta.url)).text()).replace(/\r\n/g, "\n");
	expect(source).toContain("importRuns.cancelAll();");
	expect(source).toContain("const controller = importRuns.start();");
	expect(source).toContain("if (importRuns.finish(controller)) {");
	expect(source).toContain("leftFilesOut({ cancelled: controller.signal.aborted, reported, total: files.length })");
	expect(source).toContain("cancel: controller.signal,");
	expect(source).toContain("onFileStart: ({ index, name }) => setImporting(");
	expect(source).toContain("setProgress(uploadPercent({ index, files: files.length, sent, total }));");
	expect(source.match(/<ImportProgress progress=\{progress\} activity=\{importActivity\}/g)).toHaveLength(2);
	expect(source).toContain("importActivity={importActivity}");
});

test("an empty bin also offers a link, as its own button next to the drop area", () => {
	expect(en(<MediaDragOverlay isVisible onClick={() => {}} />)).not.toContain("Add from a link");
	const html = en(<MediaDragOverlay isVisible onClick={() => {}} onFromUrl={() => {}} />);
	expect(html.match(/<button/g)).toHaveLength(2);
	expect(html).toContain("Add from a link");
	// While files import, only the progress shows.
	expect(en(<MediaDragOverlay isVisible isProcessing progress={10} onFromUrl={() => {}} />)).not.toContain("Add from a link");
});

test("progress bars report how far they are", () => {
	const html = en(<Progress value={42} aria-label="Exporting" />);
	expect(html).toContain('aria-valuenow="42"');
	expect(html).toContain('aria-label="Exporting"');
});

test("the keyframe toggle next to a property is named", () => {
	const html = en(<KeyframeToggle isActive={false} title="Toggle keyframe for opacity" onToggle={() => {}} />);
	expect(html).toContain('aria-label="Toggle keyframe for opacity"');
});

test("the playhead time field is named and says when its entry is invalid", async () => {
	await mount(<EditableTimecode time={0 as MediaTime} duration={(10 * TICKS_PER_SECOND) as MediaTime} fps={{ numerator: 30, denominator: 1 }} onTimeChange={() => {}} />);
	await act(async () => { (dom.document.querySelector("button") as unknown as HTMLElement).click(); });
	const input = dom.document.querySelector("input") as unknown as HTMLInputElement;
	expect(input.getAttribute("aria-label")).toBe("Playhead time (hours:minutes:seconds:frames)");
	expect(input.getAttribute("aria-invalid")).toBe("false");
});

test("caption emphasis words are a named group, and each word says its timing", () => {
	const base = text("title", 0, 4) as TextElement;
	const element: TextElement = {
		...base,
		caption: { words: [{ text: "halo", start: 0, end: 0.5 }, { text: "semua", start: 0.5, end: 1.25, highlight: true }] } as never,
	};
	const html = en(<CaptionProperties element={element} trackId="overlay" />);
	expect(html).toMatch(/role="group" aria-label="Emphasis words"|aria-label="Emphasis words" role="group"/);
	expect(html).toContain("0.50–1.25 s");
	expect(html).toMatch(/semua<span class="sr-only">, 0\.50–1\.25 s<\/span>/);
});

// The page needs the app router; its markup is checked in the source.
test("the agent import page is the main landmark, and a failure is an alert with its reason", async () => {
	const source = await Bun.file(new URL("../../app/agent/page.tsx", import.meta.url)).text();
	expect(source).toMatch(/return \(\s*<main /);
	expect(source).toMatch(/role="alert"[\s\S]*agentImport\.failed[\s\S]*localizeErrorDetail/);
	expect(source).not.toContain("<details");
});
