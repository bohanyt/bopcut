import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import { audio, fixture, scene, t, text, video } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {},
	initializeGpuRenderer: async () => {},
	isGpuAvailable: () => false,
}));
// Loaded before the globals below: some modules choose their code by the presence of a document.
const { EditorCore } = await import("@/core");
const { calculateTotalDuration } = await import("@/timeline");
const { formatTime } = await import("@/retrieval/time");
const { TICKS_PER_SECOND } = await import("@/wasm");
const { LocaleProvider } = await import("@/i18n/provider");
const { exportStageText, loudnessStages } = await import("@/export");
const { ExportButton, ExportError, exportCheckMessage, exportSavedMessage, exportSecondsLeft, exportSettingsSummary, exportStageMessage, exportTimeLeftMessage, gifSettingsSummary, keepsExportPanelOpen, nextExportPace } = await import("./export-button");
const { PopoverContent } = await import("@/components/ui/popover");
const { createTranslator } = await import("@/i18n/translate");
const { useExportChoicesStore } = await import("@/export/choices-store");
const { useRangeMarksStore } = await import("@/editing/range-marks-store");
const { toast } = await import("sonner");
import type { VideoCheckReply } from "@/export/video-check";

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
let cancelled = 0;
let cleared = 0;

function setup({ isExporting, result = null }: { isExporting: boolean; result?: { success: boolean; error?: string } | null }) {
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
	const state = { isExporting, progress: isExporting ? 0.42 : 0, result };
	editor.project.getExportState = () => state;
	editor.project.cancelExport = () => { cancelled++; };
	editor.project.clearExportState = () => { cleared++; };
}

async function render() {
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root.render(<LocaleProvider initialLocale="en"><ExportButton /></LocaleProvider>); });
}
const trigger = () => dom.document.querySelector("button")!;
// The panel's content does not render in happy-dom; the trigger tells whether it is open.
const panelOpen = () => trigger().getAttribute("aria-expanded") === "true";

/** Opens the panel, then closes it with the Export button again (like Escape or a click outside). */
async function openThenClose() {
	await act(async () => { trigger().click(); });
	expect(panelOpen()).toBe(true);
	await act(async () => { trigger().click(); });
	expect(panelOpen()).toBe(false);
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
beforeEach(() => {
	cancelled = 0;
	cleared = 0;
});
afterEach(async () => {
	await act(async () => { root.unmount(); });
	dom.document.body.innerHTML = "";
	useRangeMarksStore.getState().clear();
	useExportChoicesStore.getState().choose({ format: "mp4", quality: "very_high", includeAudio: true, size: undefined, loudness: undefined, pace: "fast" });
	EditorCore.reset();
});

describe("closing the Export panel", () => {
	test("during an export keeps it running, and the button shows how far it is", async () => {
		setup({ isExporting: true });
		await render();
		await openThenClose();
		expect([cancelled, cleared]).toEqual([0, 0]);
		expect(trigger().textContent).toContain("42%");
	});

	test("with no export running clears what the last one left", async () => {
		setup({ isExporting: false });
		await render();
		await openThenClose();
		expect([cancelled, cleared]).toEqual([0, 1]);
		expect(trigger().textContent).not.toContain("%");
		expect(trigger().textContent).not.toContain("Export failed");
	});

	test("a failed export says how much of the video the next one does not make again", async () => {
		const { createRoot } = await import("react-dom/client");
		root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
		const nothing = () => {};
		const show = (kept?: number) => act(async () => root.render(<LocaleProvider initialLocale="en">
			<ExportError result={{ success: false, error: "The graphics device was lost", kept }} isRetrying={false} onRetry={nothing} onBack={nothing} onAllowMissing={nothing} />
		</LocaleProvider>));
		await show(0.6249);
		expect(dom.document.body.textContent).toContain("62% of the video is kept: exporting again continues from there.");
		await show(0.004);
		expect(dom.document.body.textContent).not.toContain("is kept");
	});

	test("after a failed export keeps the failure, and the button marks it until it is seen", async () => {
		setup({ isExporting: false, result: { success: false, error: "Width and height must be even" } });
		await render();
		expect(trigger().textContent).toContain("Export failed");
		await openThenClose();
		expect([cancelled, cleared]).toEqual([0, 0]);
		expect(trigger().textContent).toContain("Export failed");
	});
});

describe("a press outside the Export panel", () => {
	test("in the app menu, a language switch or a message leaves it open; elsewhere it closes", () => {
		const page = dom.document.createElement("div");
		page.innerHTML = '<button data-app-menu></button><div data-app-menu><span id="in-menu"></span></div><div data-language-switch><span id="in-language"></span></div><ol data-sonner-toaster><li><button id="in-message"></button></li></ol><button id="elsewhere"></button>';
		const pick = (selector: string) => page.querySelector(selector) as unknown as Element;
		expect(keepsExportPanelOpen(pick("button[data-app-menu]"))).toBe(true);
		expect(keepsExportPanelOpen(pick("#in-menu"))).toBe(true);
		expect(keepsExportPanelOpen(pick("#in-language"))).toBe(true);
		expect(keepsExportPanelOpen(pick("#in-message"))).toBe(true);
		expect(keepsExportPanelOpen(pick("#elsewhere"))).toBe(false);
		expect(keepsExportPanelOpen(null)).toBe(false);
	});
});

describe("a finished export", () => {
	test("says the video was downloaded and its file name, in both languages", () => {
		expect(exportSavedMessage({ t: createTranslator("en"), filename: "Trip.mp4", skipped: 0 })).toBe("Video downloaded: Trip.mp4");
		expect(exportSavedMessage({ t: createTranslator("id"), filename: "Trip.mp4", skipped: 0 })).toBe("Video terunduh: Trip.mp4");
	});

	test("after Export without missing media, says how many were left out", () => {
		expect(exportSavedMessage({ t: createTranslator("en"), filename: "Trip.webm", skipped: 2 })).toBe("Video downloaded without 2 missing media: Trip.webm");
		expect(exportSavedMessage({ t: createTranslator("id"), filename: "Trip.webm", skipped: 1 })).toBe("Video terunduh tanpa 1 media yang hilang: Trip.webm");
	});

	test("a GIF says it is a GIF", () => {
		expect(exportSavedMessage({ t: createTranslator("en"), filename: "Trip 270p.gif", skipped: 0, gif: true })).toBe("GIF downloaded: Trip 270p.gif");
		expect(exportSavedMessage({ t: createTranslator("id"), filename: "Trip 270p.gif", skipped: 2, gif: true })).toBe("GIF terunduh tanpa 2 media yang hilang: Trip 270p.gif");
		expect(exportSavedMessage({ t: createTranslator("en"), filename: "Trip.wav", skipped: 0, soundOnly: true })).toBe("Sound downloaded: Trip.wav");
		expect(exportSavedMessage({ t: createTranslator("id"), filename: "Trip.wav", skipped: 1, soundOnly: true })).toBe("Suara terunduh tanpa 1 media yang hilang: Trip.wav");
	});

	test("says it as the download starts: in the open panel, or in a message once the panel was closed", async () => {
		const source = await Bun.file(new URL("./export-button.tsx", import.meta.url)).text();
		const success = source.slice(source.indexOf("if (result.success && result.file)"), source.indexOf("// Go there:"));
		expect(success).toContain("const saved = exportSavedMessage({ t, filename, skipped, gif: format === \"gif\", soundOnly });");
		expect(success).toContain("if (!shown) {\n\t\t\t\ttoast.success(saved);");
		expect(success).toContain("downloadBlob(");
		expect(success).toContain("exportFileName({");
		expect(success).toContain("const skipped = allowMissing ? retryResult?.missingMedia?.length ?? 0 : 0;");
	});
});

describe("a running export's time left", () => {
	test("comes from its pace since it started to count", () => {
		const start = { time: 1_000, progress: 0 };
		// 10% in 5 s: the other 90% takes 45 s more.
		expect(exportSecondsLeft({ start, now: 6_000, progress: 0.1 })).toBe(45);
		// Counted from 40%: 10% more in 5 s leaves 50% for 25 s.
		expect(exportSecondsLeft({ start: { time: 0, progress: 0.4 }, now: 5_000, progress: 0.5 })).toBe(25);
		// Almost done never reads 0.
		expect(exportSecondsLeft({ start, now: 60_000, progress: 0.98 })).toBe(1);
	});

	test("is not guessed before 2 s and 2% since then, or from 99% on while the file is finished", () => {
		const start = { time: 0, progress: 0.3 };
		expect(exportSecondsLeft({ start, now: 1_500, progress: 0.5 })).toBeNull();
		expect(exportSecondsLeft({ start, now: 10_000, progress: 0.31 })).toBeNull();
		expect(exportSecondsLeft({ start, now: 10_000, progress: 0.99 })).toBeNull();
		expect(exportSecondsLeft({ start, now: 10_000, progress: 1 })).toBeNull();
	});

	test("starts at the first progress, keeps its start, and a finished export clears it for the next", () => {
		// 15 s measuring loudness without progress does not count.
		let pace = nextExportPace(null, { isExporting: true, now: 0, progress: 0 });
		pace = nextExportPace(pace.start, { isExporting: true, now: 15_000, progress: 0 });
		expect(pace).toEqual({ start: null, secondsLeft: null });
		pace = nextExportPace(pace.start, { isExporting: true, now: 15_000, progress: 0.05 });
		expect(pace).toEqual({ start: { time: 15_000, progress: 0.05 }, secondsLeft: null });
		pace = nextExportPace(pace.start, { isExporting: true, now: 20_000, progress: 0.15 });
		expect(pace).toEqual({ start: { time: 15_000, progress: 0.05 }, secondsLeft: 43 });
		// The export ends: the next one counts from its own first progress.
		pace = nextExportPace(pace.start, { isExporting: false, now: 80_000, progress: 1 });
		expect(pace).toEqual({ start: null, secondsLeft: null });
		pace = nextExportPace(pace.start, { isExporting: true, now: 90_000, progress: 0.1 });
		expect(pace.start).toEqual({ time: 90_000, progress: 0.1 });
	});

	test("after a stopped export counts from its first new frame, not from the frames it reads back", () => {
		let pace = nextExportPace(null, { isExporting: true, now: 0, progress: 0.05 });
		pace = nextExportPace(pace.start, { isExporting: true, continuing: true, now: 1000, progress: 0.62 });
		expect(pace).toEqual({ start: null, secondsLeft: null });
		pace = nextExportPace(pace.start, { isExporting: true, now: 3000, progress: 0.62 });
		expect(pace).toEqual({ start: { time: 3000, progress: 0.62 }, secondsLeft: null });
		expect(exportStageMessage({ t: createTranslator("en"), stage: { kind: "continuing", from: 62, read: 40 }, encoding: false })).toBe("Continuing from 62%, where it stopped…");
		expect(exportStageMessage({ t: createTranslator("id"), stage: { kind: "continuing", from: 62, read: 40 }, encoding: false })).toBe("Melanjutkan dari 62%, tempat berhentinya tadi…");
	});

	test("reads in seconds, then in minutes from a minute and a half, in both languages", () => {
		expect(exportTimeLeftMessage({ t: createTranslator("en"), seconds: 45 })).toBe("About 45 s left");
		expect(exportTimeLeftMessage({ t: createTranslator("id"), seconds: 45 })).toBe("Sekitar 45 detik lagi");
		expect(exportTimeLeftMessage({ t: createTranslator("en"), seconds: 200 })).toBe("About 3 min left");
		expect(exportTimeLeftMessage({ t: createTranslator("id"), seconds: 89 })).toBe("Sekitar 89 detik lagi");
		expect(exportTimeLeftMessage({ t: createTranslator("id"), seconds: 90 })).toBe("Sekitar 2 menit lagi");
	});

	test("the stage reads in both languages; before any stage it is getting ready, and while frames encode nothing (#1443)", () => {
		const en = createTranslator("en");
		const id = createTranslator("id");
		expect(exportStageMessage({ t: en, stage: undefined, encoding: false })).toBe("Getting the media ready…");
		expect(exportStageMessage({ t: en, stage: { kind: "checking-videos", checked: 3, total: 10 }, encoding: false })).toBe("Checking videos (3 of 10)…");
		expect(exportStageMessage({ t: id, stage: { kind: "checking-videos", checked: 3, total: 10 }, encoding: false })).toBe("Memeriksa video (3 dari 10)…");
		expect(exportStageMessage({ t: en, stage: { kind: "measuring-loudness" }, encoding: false })).toBe("Measuring loudness…");
		expect(exportStageMessage({ t: id, stage: { kind: "measuring-loudness" }, encoding: false })).toBe("Mengukur kenyaringan…");
		// After its frames, a GIF is made on the editor's server.
		expect(exportStageMessage({ t: en, stage: { kind: "making-gif" }, encoding: true })).toBe("Making the GIF…");
		expect(exportStageMessage({ t: id, stage: { kind: "making-gif" }, encoding: true })).toBe("Membuat GIF…");
		expect(exportStageText({ kind: "making-gif" })).toBe("making the GIF");
		// Each pass over the mix shows its percent; the passes after the first check it after the limiter.
		expect(exportStageMessage({ t: en, stage: { kind: "measuring-loudness", pass: 1, percent: 40 }, encoding: false })).toBe("Measuring loudness… 40%");
		expect(exportStageMessage({ t: id, stage: { kind: "measuring-loudness", pass: 1, percent: 40 }, encoding: false })).toBe("Mengukur kenyaringan… 40%");
		expect(exportStageMessage({ t: en, stage: { kind: "measuring-loudness", pass: 2, percent: 7 }, encoding: false })).toBe("Checking the loudness after the limiter… 7%");
		expect(exportStageMessage({ t: id, stage: { kind: "measuring-loudness", pass: 2, percent: 7 }, encoding: false })).toBe("Memeriksa kenyaringan setelah limiter… 7%");
		// A second check after the gain was corrected starts from 0% again, and says it is again.
		expect(exportStageMessage({ t: en, stage: { kind: "measuring-loudness", pass: 3, percent: 0 }, encoding: false })).toBe("Checking the loudness again after the limiter… 0%");
		expect(exportStageMessage({ t: id, stage: { kind: "measuring-loudness", pass: 3, percent: 0 }, encoding: false })).toBe("Memeriksa kenyaringan lagi setelah limiter… 0%");
		expect(exportStageText({ kind: "measuring-loudness", pass: 3, percent: 0 })).toBe("checking loudness again after the limiter 0%");
		expect(exportStageText({ kind: "measuring-loudness" })).toBe("measuring loudness");
		expect(exportStageText({ kind: "measuring-loudness", pass: 1, percent: 40 })).toBe("measuring loudness 40%");
		expect(exportStageText({ kind: "measuring-loudness", pass: 2, percent: 7 })).toBe("checking loudness after the limiter 7%");
		// Reported at most every half second within a pass; a new pass at once.
		let clock = 0;
		const stages: unknown[] = [];
		const report = loudnessStages({ onStage: (stage) => stages.push(stage), now: () => clock });
		report({ pass: 1, done: 0.1 });
		clock = 300; report({ pass: 1, done: 0.2 });
		clock = 600; report({ pass: 1, done: 0.304 });
		clock = 700; report({ pass: 2, done: 0.01 });
		// The same whole percent later in the pass is not said again.
		clock = 1300; report({ pass: 2, done: 0.019 });
		clock = 1400; report({ pass: 2, done: 0.02 });
		expect(stages).toEqual([
			{ kind: "measuring-loudness", pass: 1, percent: 10 },
			{ kind: "measuring-loudness", pass: 1, percent: 30 },
			{ kind: "measuring-loudness", pass: 2, percent: 1 },
			{ kind: "measuring-loudness", pass: 2, percent: 2 },
		]);
		expect(exportStageMessage({ t: en, stage: { kind: "mixing-audio" }, encoding: false })).toBe("Mixing the audio…");
		expect(exportStageMessage({ t: en, stage: { kind: "starting-encoding" }, encoding: false })).toBe("Starting to encode the video…");
		expect(exportStageMessage({ t: en, stage: { kind: "finalizing" }, encoding: true })).toBe("Finishing the file…");
		// The frames are being encoded, also at 0% (an export without audio): the percent says it.
		expect(exportStageMessage({ t: en, stage: undefined, encoding: true })).toBeNull();
	});

	test("on a touch screen the open panel says to keep the page open, since another app pauses it (#1444)", async () => {
		setup({ isExporting: true });
		const editor = EditorCore.getInstance();
		const portal = spyOn(
			PopoverContent as unknown as { render: (props: { children?: ReactNode }) => ReactNode },
			"render",
		).mockImplementation(({ children }) => <div>{children}</div>);
		const media = spyOn(dom, "matchMedia").mockImplementation(((query: string) => ({ matches: query === "(pointer: coarse)" })) as never);
		try {
			await render();
			await act(async () => { trigger().click(); });
			const shown = () => dom.document.body.textContent ?? "";
			expect(shown()).toContain("Keep this page open until the export finishes");
			expect(shown()).not.toContain("Closing this panel keeps the export going");
			// With a mouse, closing the panel is what to know.
			media.mockRestore();
			const next = { isExporting: true, progress: 0.5, result: null };
			editor.project.getExportState = () => next;
			await act(async () => { (editor.project as unknown as { notify(): void }).notify(); });
			expect(shown()).toContain("Closing this panel keeps the export going");
		} finally {
			media.mockRestore();
			portal.mockRestore();
		}
	});

	test("the open panel says the stage under a bar with no value until there is progress (#1443)", async () => {
		setup({ isExporting: true });
		const editor = EditorCore.getInstance();
		let state: { isExporting: boolean; progress: number; stage?: { kind: "measuring-loudness" }; encoding?: true; result: null } = { isExporting: true, progress: 0, result: null };
		editor.project.getExportState = () => state as never;
		const portal = spyOn(
			PopoverContent as unknown as { render: (props: { children?: ReactNode }) => ReactNode },
			"render",
		).mockImplementation(({ children }) => <div>{children}</div>);
		try {
			await render();
			await act(async () => { trigger().click(); });
			const stage = () => dom.document.querySelector("[data-export-stage]")?.textContent ?? null;
			const bar = () => dom.document.querySelector('[role="progressbar"]')!;
			expect(stage()).toBe("Getting the media ready…");
			expect(bar().hasAttribute("aria-valuenow")).toBe(false);
			expect(bar().querySelector("[data-indeterminate]")?.className).toContain("animate-progress-indeterminate");
			// No percent before the frames.
			expect(dom.document.body.textContent).not.toContain("0%");
			state = { ...state, stage: { kind: "measuring-loudness" } };
			await act(async () => { (editor.project as unknown as { notify(): void }).notify(); });
			expect(stage()).toBe("Measuring loudness…");
			// The first frame of an export without audio: 0%, with a value.
			state = { isExporting: true, progress: 0, encoding: true, result: null };
			await act(async () => { (editor.project as unknown as { notify(): void }).notify(); });
			expect(stage()).toBe("");
			expect(bar().getAttribute("aria-valuenow")).toBe("0");
			expect(dom.document.body.textContent).toContain("0%");
			state = { isExporting: true, progress: 0.4, encoding: true, result: null };
			await act(async () => { (editor.project as unknown as { notify(): void }).notify(); });
			expect(stage()).toBe("");
			expect(bar().getAttribute("aria-valuenow")).toBe("40");
			expect(bar().querySelector("[data-indeterminate]")).toBeNull();
		} finally {
			portal.mockRestore();
		}
	});

	test("shows in the open panel next to the percentage, from the first progress until the file is finished", async () => {
		setup({ isExporting: true });
		const editor = EditorCore.getInstance();
		let state = { isExporting: true, progress: 0, result: null };
		editor.project.getExportState = () => state;
		let now = 0;
		const update = async (next: { now: number; progress: number }) => {
			now = next.now;
			state = { ...state, progress: next.progress };
			await act(async () => { (editor.project as unknown as { notify(): void }).notify(); });
		};
		const clock = spyOn(performance, "now").mockImplementation(() => now);
		// Render the real panel without a portal in happy-dom.
		const portal = spyOn(
			PopoverContent as unknown as { render: (props: { children?: ReactNode }) => ReactNode },
			"render",
		).mockImplementation(({ children }) => <div>{children}</div>);
		try {
			await render();
			await act(async () => { trigger().click(); });
			const shown = () => dom.document.body.textContent ?? "";
			expect(shown()).toContain("Getting the media ready…");
			expect(shown()).not.toContain("100%");
			await update({ now: 15_000, progress: 0 });
			await update({ now: 15_000, progress: 0.05 });
			expect(shown()).not.toMatch(/About \d+ (s|min) left/);
			await update({ now: 20_000, progress: 0.15 });
			expect(shown()).toContain("15%");
			expect(shown()).toContain("About 43 s left");
			await update({ now: 60_000, progress: 0.995 });
			expect(shown()).not.toMatch(/About \d+ (s|min) left/);
		} finally {
			portal.mockRestore();
			clock.mockRestore();
		}
	});
});

describe("the person's export choices", () => {
	test("open the panel as last chosen, and Export writes them", async () => {
		setup({ isExporting: false });
		const editor = EditorCore.getInstance();
		const exported: unknown[] = [];
		editor.project.export = (async ({ options }: { options: unknown }) => {
			exported.push(options);
			return { success: false, cancelled: true };
		}) as never;
		const portal = spyOn(
			PopoverContent as unknown as { render: (props: { children?: ReactNode }) => ReactNode },
			"render",
		).mockImplementation(({ children }) => <div>{children}</div>);
		// The panel's collapsible sections read their element's style.
		const computedStyle = Object.getOwnPropertyDescriptor(globalThis, "getComputedStyle");
		Object.defineProperty(globalThis, "getComputedStyle", { configurable: true, writable: true, value: dom.getComputedStyle.bind(dom) });
		try {
			useExportChoicesStore.getState().choose({ format: "webm", quality: "low", includeAudio: true, size: 2160, loudness: -14, pace: "gentle" });
			await render();
			await act(async () => { trigger().click(); });
			expect(dom.document.querySelector("[data-export-summary]")?.textContent).toBe("3840×2160 · 30 fps · WebM · Low · audio");
			const exportButton = [...dom.document.querySelectorAll("button")].find((button) => button.textContent === "Export" && button !== trigger());
			await act(async () => { (exportButton as unknown as HTMLButtonElement).click(); });
			expect(exported).toEqual([expect.objectContaining({ format: "webm", quality: "low", includeAudio: true, size: 2160, loudness: -14, pace: "gentle" })]);
			// Keep my computer usable, ticked off: the person's export takes all it can, with no pace sent.
			const gentle = dom.document.getElementById("export-gentle") as unknown as HTMLButtonElement;
			expect(gentle.getAttribute("aria-checked")).toBe("true");
			await act(async () => { gentle.click(); });
			expect(useExportChoicesStore.getState().pace).toBe("fast");
			await act(async () => { (exportButton as unknown as HTMLButtonElement).click(); });
			expect(exported[1]).not.toHaveProperty("pace");
			// Picking another one keeps it.
			const radio = (value: string) => dom.document.querySelector(`button[role="radio"][value="${value}"]`) as unknown as HTMLButtonElement;
			await act(async () => { radio("mp4").click(); });
			await act(async () => { radio("-16").click(); });
			expect(useExportChoicesStore.getState()).toMatchObject({ format: "mp4", loudness: -16 });
		} finally {
			// Back to the defaults while the panel still renders without a portal.
			await act(async () => {
				useExportChoicesStore.getState().choose({ format: "mp4", quality: "very_high", includeAudio: true, size: undefined, loudness: undefined, pace: "fast" });
			});
			portal.mockRestore();
			if (computedStyle) Object.defineProperty(globalThis, "getComputedStyle", computedStyle);
			else Reflect.deleteProperty(globalThis, "getComputedStyle");
		}
	});
});

describe("a GIF export", () => {
	test("shows its own settings instead of quality, resolution and audio, and Export writes them", async () => {
		setup({ isExporting: false });
		const editor = EditorCore.getInstance();
		const exported: unknown[] = [];
		editor.project.export = (async ({ options }: { options: unknown }) => {
			exported.push(options);
			return { success: false, cancelled: true };
		}) as never;
		const portal = spyOn(
			PopoverContent as unknown as { render: (props: { children?: ReactNode }) => ReactNode },
			"render",
		).mockImplementation(({ children }) => <div>{children}</div>);
		const computedStyle = Object.getOwnPropertyDescriptor(globalThis, "getComputedStyle");
		Object.defineProperty(globalThis, "getComputedStyle", { configurable: true, writable: true, value: dom.getComputedStyle.bind(dom) });
		try {
			useExportChoicesStore.getState().choose({ format: "gif", gif: { width: 480, fps: 15, loop: true, colors: "smaller" } });
			await render();
			await act(async () => { trigger().click(); });
			const text = dom.document.body.textContent ?? "";
			expect(text).toContain("A GIF has no sound.");
			expect(text).not.toContain("Quality");
			expect(text).not.toContain("Include audio in export");
			// The 1920 × 1080 canvas at 480 wide.
			expect(dom.document.querySelector("[data-export-summary]")?.textContent).toMatch(/^480×270 · 15 fps · GIF · about [\d.]+ MB$/);
			const radio = (value: string) => dom.document.querySelector(`button[role="radio"][value="${value}"]`) as unknown as HTMLButtonElement;
			await act(async () => { radio("320").click(); });
			await act(async () => { radio("10").click(); });
			await act(async () => { radio("better").click(); });
			expect(useExportChoicesStore.getState().gif).toEqual({ width: 320, fps: 10, loop: true, colors: "better" });
			expect(dom.document.querySelector("[data-export-summary]")?.textContent).toMatch(/^320×180 · 10 fps · GIF · about [\d.]+ MB$/);
			const exportButton = [...dom.document.querySelectorAll("button")].find((button) => button.textContent === "Export" && button !== trigger());
			await act(async () => { (exportButton as unknown as HTMLButtonElement).click(); });
			expect(exported).toEqual([{ format: "gif", quality: "very_high", includeAudio: false, allowMissing: false, gif: { width: 320, fps: 10, loop: true, colors: "better" } }]);
		} finally {
			await act(async () => {
				useExportChoicesStore.getState().choose({ format: "mp4", gif: { width: 480, fps: 15, loop: true, colors: "smaller" } });
			});
			portal.mockRestore();
			if (computedStyle) Object.defineProperty(globalThis, "getComputedStyle", computedStyle);
			else Reflect.deleteProperty(globalThis, "getComputedStyle");
		}
	});

	test("its summary says about how large it gets, in both languages", () => {
		const gif = { width: 480, fps: 15, loop: true, colors: "smaller" } as const;
		const summary = gifSettingsSummary(createTranslator("en"), { canvas: { width: 1920, height: 1080 }, gif, seconds: 10 });
		// 480 × 270 × 150 frames × 0.3 bytes ≈ 5.6 MB.
		expect(summary.line).toBe("480×270 · 15 fps · GIF · about 5.6 MB");
		expect(gifSettingsSummary(createTranslator("id"), { canvas: { width: 1920, height: 1080 }, gif, seconds: 60 }).line).toBe("480×270 · 15 fps · GIF · sekitar 33 MB");
	});
});

describe("the Export panel's summary", () => {
	const portrait = { width: 1080, height: 1920 };
	const fps = { numerator: 30, denominator: 1 };
	test("says the size, frame rate, format, quality and audio that will be written", () => {
		const summary = exportSettingsSummary(createTranslator("en"), { canvas: portrait, fps, format: "mp4", quality: "high", includeAudio: true });
		expect(summary).toMatchObject({ size: "1080×1920", fps: "30", format: "MP4", quality: "High", audio: "On" });
		expect(summary.line).toBe("1080×1920 · 30 fps · MP4 · High · audio");
	});

	test("a larger size, an NTSC rate, WebM without audio, and in Indonesian", () => {
		const summary = exportSettingsSummary(createTranslator("id"), {
			canvas: { width: 720, height: 1280 }, size: 1080, fps: { numerator: 30000, denominator: 1001 }, format: "webm", quality: "very_high", includeAudio: false,
		});
		expect(summary.line).toBe("1080×1920 · 29.97 fps · WebM · Sangat tinggi · tanpa audio");
		expect(summary.audio).toBe("Mati");
	});

	test("each section shows its value on its header, and the line sits above Export", async () => {
		const source = await Bun.file(new URL("./export-button.tsx", import.meta.url)).text();
		for (const title of ["export.format", "export.quality", "export.resolution", "export.audio"]) {
			expect(source).toContain(`<TitleWithValue title={t("${title}")}`);
		}
		expect(source.indexOf("data-export-summary")).toBeLessThan(source.lastIndexOf('"export.anyway" : "export.action"'));
	});
});

describe("the check before export and the Done view (#1732)", () => {
	/** Renders the open panel without its portal (happy-dom never mounts one), then runs `body`. */
	async function withPanel(body: () => Promise<void>) {
		const portal = spyOn(
			PopoverContent as unknown as { render: (props: { children?: ReactNode }) => ReactNode },
			"render",
		).mockImplementation(({ children }) => <div>{children}</div>);
		const computedStyle = Object.getOwnPropertyDescriptor(globalThis, "getComputedStyle");
		Object.defineProperty(globalThis, "getComputedStyle", { configurable: true, writable: true, value: dom.getComputedStyle.bind(dom) });
		try {
			await render();
			await act(async () => { trigger().click(); });
			// The check is worked out once the panel shows.
			await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
			await body();
		} finally {
			portal.mockRestore();
			if (computedStyle) Object.defineProperty(globalThis, "getComputedStyle", computedStyle);
			else Reflect.deleteProperty(globalThis, "getComputedStyle");
		}
	}
	const buttonNamed = (name: string) =>
		[...dom.document.querySelectorAll("button")].find((button) => button.textContent === name && button !== trigger()) as unknown as HTMLButtonElement | undefined;
	/** Main with a gap from 4 s to 5 s, and nothing else. */
	function withGap() {
		const main = fixture()[0].tracks.main;
		const root = scene("main", { overlay: [], main: { ...main, elements: [video("a", 0, 4), video("b", 5, 3)] }, audio: [] });
		EditorCore.getInstance().scenes.setScenes({ scenes: [root], activeSceneId: "main" });
	}

	test("lists a gap on Main; Export says Export anyway, and Go there closes the panel on the gap", async () => {
		setup({ isExporting: false });
		withGap();
		await withPanel(async () => {
			const found = dom.document.querySelector('[data-export-check="gap"]');
			expect(found?.textContent).toContain("Gap at 0:04");
			expect(buttonNamed("Export anyway")).toBeDefined();
			await act(async () => { buttonNamed("Go there")!.click(); });
			expect(panelOpen()).toBe(false);
			expect(EditorCore.getInstance().playback.getCurrentTime()).toBe(480_000 as never);
		});
	});

	/** Exports with the panel's settings; each call's options and the file name the Done view says. */
	const fakeExport = () => {
		const options: Record<string, unknown>[] = [];
		EditorCore.getInstance().project.export = (async (call: { options: Record<string, unknown> }) => {
			options.push(call.options);
			return { success: true, file: new Blob(["file"]) };
		}) as never;
		return options;
	};
	const radio = (value: string) => dom.document.querySelector(`button[role="radio"][value="${value}"]`) as unknown as HTMLButtonElement;
	const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });

	test("Range shows with In or Out marks: the whole timeline first, or only that part, with its findings (#1987)", async () => {
		setup({ isExporting: false });
		withGap();
		const exported = fakeExport();
		await withPanel(async () => {
			expect(dom.document.querySelector("[data-export-range]")).toBeNull();
			await act(async () => { useRangeMarksStore.getState().markIn("main", t(1)); useRangeMarksStore.getState().markOut("main", t(3)); });
			const range = () => dom.document.querySelector("[data-export-range]");
			expect(range()?.textContent).toBe("Whole timeline (0:08)In to Out: 0:01–0:03 (0:02)");
			expect(radio("all").getAttribute("aria-checked")).toBe("true");
			expect(buttonNamed("Export anyway")).toBeDefined();
			await act(async () => { radio("part").click(); });
			await settle();
			// The gap at 4 s is not in it.
			expect(dom.document.querySelector("[data-export-check]")).toBeNull();
			expect(dom.document.querySelector("[data-export-summary]")?.textContent).toEndWith(" · 0:02");
			await act(async () => { buttonNamed("Export")!.click(); });
			await settle();
			expect(exported[0]).toMatchObject({ format: "mp4", range: { start: t(1), end: t(3) } });
			expect(dom.document.querySelector("[data-export-done]")?.textContent).toContain("p - 0m01s-0m03s 1080p.mp4");
			await act(async () => { buttonNamed("Export again")!.click(); });
			// Marks gone, or without a frame between them: the whole timeline again.
			await act(async () => { useRangeMarksStore.getState().clear(); });
			expect(range()).toBeNull();
			await act(async () => { useRangeMarksStore.getState().markIn("main", t(20)); });
			expect(range()).toBeNull();
			await act(async () => { useRangeMarksStore.getState().markIn("other", t(1)); });
			expect(range()).toBeNull();
			await settle();
			await act(async () => { buttonNamed("Export anyway")!.click(); });
			await settle();
			expect(exported[1]).not.toHaveProperty("range");
		});
	});

	test("a timeline whose first picture comes later starts at that picture, or empty when that is chosen", async () => {
		setup({ isExporting: false });
		const later = (sounds: ReturnType<typeof audio>[]) => scene("main", {
			overlay: [], main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [video("b", 3, 3)] },
			audio: [{ id: "t-audio", name: "Audio", type: "audio", muted: false, elements: sounds }],
		});
		const show = (root: ReturnType<typeof later>) => EditorCore.getInstance().scenes.setScenes({ scenes: [root], activeSceneId: "main" });
		show(later([]));
		const exported = fakeExport();
		const box = () => dom.document.getElementById("export-empty-start") as unknown as HTMLButtonElement | null;
		await withPanel(async () => {
			expect(box()?.getAttribute("aria-checked")).toBe("false");
			expect(dom.document.body.textContent).toContain("Start with 3 s of empty screen");
			expect(dom.document.querySelector("[data-export-summary]")?.textContent).toEndWith(" · 0:03");
			await act(async () => { buttonNamed("Export")!.click(); });
			await settle();
			expect(exported[0]).toMatchObject({ range: { start: t(3), end: t(6) } });
			// The whole video as the person sees it: no times in its name.
			expect(dom.document.querySelector("[data-export-done]")?.textContent).toContain("p 1080p.mp4");
			await act(async () => { buttonNamed("Export again")!.click(); });
			await act(async () => { box()!.click(); });
			await settle();
			await act(async () => { buttonNamed("Export")!.click(); });
			await settle();
			expect(exported[1]).not.toHaveProperty("range");
			await act(async () => { buttonNamed("Export again")!.click(); });
			// Only the sound: it has no empty screen.
			await act(async () => { useExportChoicesStore.getState().choose({ format: "wav" }); });
			expect(box()).toBeNull();
			await act(async () => { useExportChoicesStore.getState().choose({ format: "mp4" }); });
			await act(async () => { show(fixture()[0]); });
			expect(box()).toBeNull();
		});
	});

	test("WAV leaves only the loudness to choose, and the Done view plays a sound (#1987)", async () => {
		setup({ isExporting: false });
		withGap();
		const exported = fakeExport();
		await withPanel(async () => {
			await act(async () => { useExportChoicesStore.getState().choose({ format: "wav", includeAudio: false, loudness: -16, pace: "gentle" }); });
			await settle();
			// Gaps in the picture are not heard.
			expect(dom.document.querySelector('[data-export-check="gap"]')).toBeNull();
			expect(dom.document.querySelector("[data-export-summary]")?.textContent).toBe("WAV · 0:08 · 44.1 kHz stereo");
			expect(dom.document.getElementById("include-audio")).toBeNull();
			expect(dom.document.getElementById("export-gentle")).toBeNull();
			expect(radio("very_high")).toBeNull();
			expect(radio("-16").getAttribute("aria-checked")).toBe("true");
			expect(radio("-16").disabled).toBe(false);
			await act(async () => { buttonNamed("Export")!.click(); });
			await settle();
			expect(exported).toEqual([expect.objectContaining({ format: "wav", includeAudio: true, loudness: -16 })]);
			expect(exported[0]).not.toHaveProperty("pace");
			const done = dom.document.querySelector("[data-export-done]")!;
			expect(done.querySelector("h3")?.textContent).toBe("Your sound is ready");
			expect(done.textContent).toContain("Sound downloaded: p.wav");
			expect(done.querySelector("[data-video-check]")).toBeNull();
			await act(async () => { buttonNamed("Play")!.click(); });
			expect(done.querySelector("audio")).not.toBeNull();
			expect(done.querySelector("video")).toBeNull();
		});
	});

	test("a clean timeline says so and keeps Export; a finished export shows the Done view, not a message", async () => {
		setup({ isExporting: false });
		const editor = EditorCore.getInstance();
		const main = fixture()[0].tracks.main;
		const root = scene("main", { overlay: [], main: { ...main, elements: [video("a", 0, 4)] }, audio: [] });
		editor.scenes.setScenes({ scenes: [root], activeSceneId: "main" });
		editor.project.export = (async () => ({ success: true, file: new Blob(["video"]) })) as never;
		const success = spyOn(toast, "success");
		try {
			await withPanel(async () => {
				expect(dom.document.querySelector("[data-export-checks]")?.textContent).toContain("No offline media");
				await act(async () => { buttonNamed("Export")!.click(); });
				await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
				const done = dom.document.querySelector("[data-export-done]");
				expect(done?.querySelector("h3")?.textContent).toBe("Your video is ready");
				expect(done?.textContent).toContain("Video downloaded: ");
				expect(success).not.toHaveBeenCalled();
				expect(dom.document.activeElement?.textContent).toBe("Play");
				// Export again goes back to the settings, checked again.
				await act(async () => { buttonNamed("Export again")!.click(); });
				await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
				expect(dom.document.querySelector("[data-export-done]")).toBeNull();
				expect(buttonNamed("Export")).toBeDefined();
				expect(dom.document.activeElement).toBe(buttonNamed("Export") as never);
			});
		} finally {
			success.mockRestore();
		}
	});

	test("a scene that is one still picture is saved as a PNG first, with a video one press away and a way back", async () => {
		setup({ isExporting: false });
		const editor = EditorCore.getInstance();
		const main = fixture()[0].tracks.main;
		const still = (id: string) => ({ ...video(id, 0, 5), type: "image" }) as never;
		const title = { id: "t", name: "T", type: "text", hidden: false, elements: [{ ...video("line", 0, 5), type: "text", params: { content: "YOUR TITLE" } }] } as never;
		const cover = scene("cover", { overlay: [title], main: { ...main, elements: [still("bg")] }, audio: [] }, { name: "Cover", isMain: false, canvasSize: { width: 1080, height: 1920 } } as never);
		editor.scenes.setScenes({ scenes: [scene("main", { overlay: [], main: { ...main, elements: [video("a", 0, 4)] }, audio: [] }), cover], activeSceneId: "cover" });
		// The playhead past the picture's end: the moment saved is one that shows it.
		editor.playback.getCurrentTime = () => 900_000 as never;
		const asked: unknown[] = [];
		editor.renderer.createSnapshot = (async (options: unknown) => {
			asked.push(options);
			return { success: true, blob: new Blob(["png"], { type: "image/png" }), filename: "p-00.png" };
		}) as never;
		const saved: string[] = [];
		const link = spyOn(dom.HTMLAnchorElement.prototype, "click").mockImplementation(function (this: { download: string }) { saved.push(this.download); } as never);
		const success = spyOn(toast, "success").mockImplementation((() => "") as never);
		try {
			await withPanel(async () => {
				const view = () => dom.document.querySelector("[data-export-picture]");
				expect(view()?.textContent).toContain("a PNG of 1080 × 1920");
				expect(view()?.textContent).toContain("A line still has the sample words.");
				expect(dom.document.activeElement?.textContent).toBe("Save PNG");
				await act(async () => { buttonNamed("Export as a video instead")!.click(); });
				expect(view()).toBeNull();
				// The title is where an app's buttons go: the check says so once text can be measured (a test before this one set that up).
				expect(dom.document.activeElement?.textContent).toMatch(/^Export( anyway)?$/);
				expect(dom.document.activeElement === (trigger() as unknown)).toBe(false);
				await act(async () => { buttonNamed("Save as a picture")!.click(); });
				const transparent = dom.document.getElementById("picture-transparent") as unknown as HTMLElement;
				await act(async () => { transparent.click(); });
				expect(view()?.textContent).toContain("Saved without the background");
				await act(async () => { transparent.click(); });
				await act(async () => { buttonNamed("Save PNG")!.click(); });
				expect(asked).toEqual([{ time: 0, transparent: false }]);
				expect(saved).toEqual(["p - Cover 1080p.png"]);
				expect(success).toHaveBeenCalledWith("Picture downloaded: p - Cover 1080p.png");
				expect(panelOpen()).toBe(false);
			});
		} finally {
			link.mockRestore();
			success.mockRestore();
		}
	});

	test("the file is named after the version that was rendered, not one opened meanwhile", async () => {
		setup({ isExporting: false });
		const editor = EditorCore.getInstance();
		const main = fixture()[0].tracks.main;
		const root = scene("main", { overlay: [], main: { ...main, elements: [video("a", 0, 4)] }, audio: [] });
		editor.scenes.setScenes({ scenes: [root, scene("short", root.tracks, { name: "Short", isMain: false } as never)], activeSceneId: "short" });
		editor.project.export = (async () => {
			trigger().click();
			await new Promise((resolve) => setTimeout(resolve, 1));
			await editor.scenes.switchToScene({ sceneId: "main" });
			return { success: true, file: new Blob(["video"]) };
		}) as never;
		const success = spyOn(toast, "success").mockImplementation((() => "") as never);
		try {
			await withPanel(async () => {
				await act(async () => { buttonNamed("Export")!.click(); });
				await settle();
				expect(editor.scenes.getActiveSceneOrNull()?.id).toBe("main");
				expect(String(success.mock.calls[0][0])).toContain("p - Short 1080p.mp4");
			});
		} finally {
			success.mockRestore();
		}
	});

	test("inside a compound clip the panel says the length of the whole timeline it exports", async () => {
		setup({ isExporting: false });
		const editor = EditorCore.getInstance();
		const host = fixture()[0];
		const inside = scene("inside", { overlay: [], main: { ...host.tracks.main, elements: [video("a", 0, 3)] }, audio: [] });
		const scenes = [host, inside];
		const whole = calculateTotalDuration({ tracks: scenes[0].tracks });
		editor.scenes.setScenes({ scenes, activeSceneId: inside.id });
		editor.scenes.getCompoundPath = () => [{ sceneId: "main", name: "main" }, { sceneId: inside.id, name: inside.name }] as never;
		await withPanel(async () => {
			await act(async () => { useExportChoicesStore.getState().choose({ format: "wav" }); });
			expect(dom.document.querySelector("[data-export-summary]")?.textContent).toContain(formatTime(whole / TICKS_PER_SECOND));
		});
	});

	test("Make another clip starts an empty scene with the exported one's frame; one Undo takes it away", async () => {
		setup({ isExporting: false });
		const editor = EditorCore.getInstance();
		const main = fixture()[0].tracks.main;
		const root = scene("main", { overlay: [], main: { ...main, elements: [video("a", 0, 4)] }, audio: [] });
		editor.scenes.setScenes({ scenes: [root, scene("taken", root.tracks, { name: "Clip 3", isMain: false, canvasSize: { width: 1080, height: 1920 } } as never)], activeSceneId: "taken" });
		editor.project.export = (async () => ({ success: true, file: new Blob(["video"]) })) as never;
		const success = spyOn(toast, "success").mockImplementation((() => "") as never);
		try {
			await withPanel(async () => {
				await act(async () => { buttonNamed("Export")!.click(); });
				await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
				await act(async () => { buttonNamed("Make another clip")!.click(); });
				expect(panelOpen()).toBe(false);
				const made = editor.scenes.getActiveSceneOrNull()!;
				expect(made).toMatchObject({ name: "Clip 4", isMain: false, canvasSize: { width: 1080, height: 1920 } });
				expect([made.tracks.overlay, made.tracks.main.elements, made.tracks.audio]).toEqual([[], [], []]);
				expect(success.mock.calls[0][0]).toBe("Now editing “Clip 4”");
				await act(async () => { editor.command.undo(); });
				expect(editor.scenes.getScenes().map(({ id }) => id)).toEqual(["main", "taken"]);
			});
		} finally {
			success.mockRestore();
		}
	});

	test("the Done view lists the credits the video's sounds ask for, ready to copy (#1712)", async () => {
		setup({ isExporting: false });
		const editor = EditorCore.getInstance();
		const main = fixture()[0].tracks.main;
		const root = scene("main", { overlay: [], main: { ...main, elements: [video("a", 0, 4)] }, audio: [
			{ id: "t-sfx", name: "Sounds", type: "audio", muted: false, elements: [audio("whoosh", 1, 1)] },
		] });
		editor.scenes.setScenes({ scenes: [root], activeSceneId: "main" });
		const line = '"Whoosh" by Kinoton, CC BY-SA 4.0';
		const assets = spyOn(editor.media, "getAssets").mockReturnValue([
			{ id: "media-whoosh", name: "Whoosh", type: "audio", credit: { license: "CC BY-SA 4.0", attributionRequired: true, shareAlike: true, credit: line } },
		] as never);
		editor.project.export = (async () => ({ success: true, file: new Blob(["video"]) })) as never;
		let copied = "";
		Object.defineProperty(dom.navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { copied = text; } } });
		try {
			await withPanel(async () => {
				await act(async () => { buttonNamed("Export")!.click(); });
				await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
				const credits = dom.document.querySelector("[data-export-credits]");
				expect((credits?.querySelector("textarea") as unknown as HTMLTextAreaElement | null)?.value).toBe(line);
				expect(credits?.textContent).toContain("share the video under the same licence");
				await act(async () => { buttonNamed("Copy credits")!.click(); });
				expect(copied).toBe(line);
				expect(buttonNamed("Copied")).toBeDefined();
			});
		} finally {
			assets.mockRestore();
		}
	});

	test("the Done view offers the captions as a subtitle file and the chapter notes as lines to copy (#1983)", async () => {
		setup({ isExporting: false });
		const editor = EditorCore.getInstance();
		const main = fixture()[0].tracks.main;
		const caption = { ...text("c1", 0.5, 2), params: { content: "Hello there" }, caption: { words: [], approximate: true } };
		const root = scene("main", {
			overlay: [{ id: "t-cap", name: "Captions", type: "text", hidden: false, elements: [caption, text("Title", 3, 1)] }],
			main: { ...main, elements: [video("a", 0, 40)] }, audio: [],
		}, { bookmarks: [{ time: t(12), note: "Chapter: Part two" }, { time: t(25), note: "Chapter: The end" }] });
		editor.scenes.setScenes({ scenes: [root], activeSceneId: "main" });
		editor.project.export = (async () => ({ success: true, file: new Blob(["video"]) })) as never;
		const made: Blob[] = [];
		const objectUrl = spyOn(URL, "createObjectURL").mockImplementation(((blob: Blob) => { made.push(blob); return "blob:test"; }) as never);
		let copied = "";
		Object.defineProperty(dom.navigator, "clipboard", { configurable: true, value: { writeText: async (value: string) => { copied = value; } } });
		try {
			await withPanel(async () => {
				// The check before export may find something in these text clips (then it says Export anyway); this test is about the Done view.
				await act(async () => { (buttonNamed("Export") ?? buttonNamed("Export anyway"))!.click(); });
				await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
				const subtitles = dom.document.querySelector("[data-export-subtitles]");
				expect(subtitles?.textContent).toContain("The captions as a file");
				await act(async () => { (subtitles?.querySelector("[data-subtitles='srt']") as unknown as HTMLButtonElement).click(); });
				expect(await made.at(-1)?.text()).toBe("1\n00:00:00,500 --> 00:00:02,500\nHello there\n");
				await act(async () => { (subtitles?.querySelector("[data-subtitles='vtt']") as unknown as HTMLButtonElement).click(); });
				expect(await made.at(-1)?.text()).toBe("WEBVTT\n\n00:00:00.500 --> 00:00:02.500\nHello there\n");
				const chapters = dom.document.querySelector("[data-export-chapters]");
				const lines = "0:00 Intro\n0:12 Part two\n0:25 The end";
				expect((chapters?.querySelector("textarea") as unknown as HTMLTextAreaElement | null)?.value).toBe(lines);
				// Three chapters of 10 s or more from 0:00: nothing to warn about.
				expect(chapters?.textContent).not.toContain("YouTube shows chapters only");
				await act(async () => { buttonNamed("Copy chapters")!.click(); });
				expect(copied).toBe(lines);
			});
		} finally {
			objectUrl.mockRestore();
		}
	});

	/** The worker that checks a finished video, answered by the test. */
	class FakeWorker {
		static last: FakeWorker;
		onmessage: ((event: { data: VideoCheckReply }) => void) | null = null;
		sent: { file: Blob; sound: boolean } | null = null;
		stopped = false;
		constructor() { FakeWorker.last = this; }
		postMessage(message: { file: Blob; sound: boolean }) { this.sent = message; }
		terminate() { this.stopped = true; }
		async answer(data: VideoCheckReply) { await act(async () => { this.onmessage?.({ data }); }); }
	}
	/** A finished export of one clip, shown in the Done view; then `body`. */
	async function withFinished(body: (editor: ReturnType<typeof EditorCore.getInstance>) => Promise<void>) {
		setup({ isExporting: false });
		const editor = EditorCore.getInstance();
		const main = fixture()[0].tracks.main;
		const root = scene("main", { overlay: [], main: { ...main, elements: [video("a", 0, 30)] }, audio: [] });
		editor.scenes.setScenes({ scenes: [root], activeSceneId: "main" });
		editor.project.export = (async () => ({ success: true, file: new Blob(["video"]) })) as never;
		const worker = Object.getOwnPropertyDescriptor(globalThis, "Worker");
		Object.defineProperty(globalThis, "Worker", { configurable: true, writable: true, value: FakeWorker });
		try {
			await withPanel(async () => {
				await act(async () => { buttonNamed("Export")!.click(); });
				await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
				await body(editor);
			});
		} finally {
			if (worker) Object.defineProperty(globalThis, "Worker", worker);
			else Reflect.deleteProperty(globalThis, "Worker");
		}
	}
	const section = () => dom.document.querySelector("[data-video-check]");
	const found: VideoCheckReply = { type: "done", check: { heard: true, findings: [{ kind: "black", at: 4, to: 5.5 }, { kind: "silent", at: 12, to: 14 }] } };

	test("Check the video looks through the file on a press only, and Go there keeps the list for the next place (#1888)", async () => {
		await withFinished(async (editor) => {
			expect(section()?.getAttribute("data-video-check")).toBe("");
			await act(async () => { buttonNamed("Check the video")!.click(); });
			const worker = FakeWorker.last;
			expect(worker.sent?.sound).toBe(true);
			expect(worker.sent?.file.size).toBe(5);
			await worker.answer({ type: "progress", fraction: 0.4 });
			expect(section()?.textContent).toContain("40%");
			await worker.answer(found);
			expect(worker.stopped).toBe(true);
			expect(section()?.textContent).toContain("2 places to look at");
			const rows = [...dom.document.querySelectorAll("[data-export-check]")].map((row) => row.querySelector("span span")?.textContent);
			expect(rows).toEqual(["Black picture from 0:04 to 0:05.5", "No sound from 0:12 to 0:14"]);

			await act(async () => { buttonNamed("Go there")!.click(); });
			expect(panelOpen()).toBe(false);
			expect(editor.playback.getCurrentTime()).toBe(480_000 as never);
			// A change on the timeline moves what follows it: the list says so.
			await act(async () => { editor.scenes.setScenes({ scenes: editor.scenes.getScenes().map((scene) => ({ ...scene })), activeSceneId: "main" }); });
			await act(async () => { trigger().click(); });
			expect(section()?.textContent).toContain("No sound from 0:12 to 0:14");
			expect(section()?.textContent).toContain("these places may have moved");
			await act(async () => { buttonNamed("Export again")!.click(); });
			expect(dom.document.querySelector("[data-export-done]")).toBeNull();
		});
	});

	test("the check goes on with the panel closed and says what it found; Cancel stops it", async () => {
		const message = spyOn(toast, "success").mockImplementation((() => "") as never);
		try {
			await withFinished(async () => {
				await act(async () => { buttonNamed("Check the video")!.click(); });
				const cancelledWorker = FakeWorker.last;
				await act(async () => { buttonNamed("Cancel")!.click(); });
				expect(cancelledWorker.stopped).toBe(true);
				await act(async () => { buttonNamed("Check the video")!.click(); });
				await act(async () => { trigger().click(); });
				expect(panelOpen()).toBe(false);
				expect(FakeWorker.last.stopped).toBe(false);
				await FakeWorker.last.answer({ type: "done", check: { heard: true, findings: [] } });
				expect(message.mock.calls.map(([text]) => text)).toEqual(["Checked: no black picture and no missing sound."]);
				// Nothing to look at: the panel opens on its settings again.
				await act(async () => { trigger().click(); });
				expect(dom.document.querySelector("[data-export-done]")).toBeNull();
			});
		} finally {
			message.mockRestore();
		}
	});

	test("on another clip the panel has that one's settings, the check goes on, and Show goes back to what it found", async () => {
		const success = spyOn(toast, "success").mockImplementation((() => "") as never);
		const said: Array<{ text: string; show: () => void }> = [];
		try {
			await withFinished(async (editor) => {
				await act(async () => { buttonNamed("Check the video")!.click(); });
				const worker = FakeWorker.last;
				await act(async () => { buttonNamed("Make another clip")!.click(); });
				expect(editor.scenes.getActiveSceneOrNull()?.id).not.toBe("main");
				await act(async () => { trigger().click(); });
				expect(dom.document.querySelector("[data-export-done]")).toBeNull();
				expect(buttonNamed("Export")).toBeDefined();
				await act(async () => { trigger().click(); });
				expect(worker.stopped).toBe(false);
				await worker.answer(found);
				for (const item of toast.getHistory()) {
					if ("title" in item && item.title === "2 places to look at") said.push({ text: String(item.title), show: () => (item.action as { onClick: (event: never) => void }).onClick({} as never) });
				}
				expect(said).toHaveLength(1);
				await act(async () => { said[0].show(); await new Promise((resolve) => setTimeout(resolve, 5)); });
				expect(editor.scenes.getActiveSceneOrNull()?.id).toBe("main");
				expect(panelOpen()).toBe(true);
				expect(section()?.textContent).toContain("No sound from 0:12 to 0:14");
			});
		} finally {
			success.mockRestore();
			toast.dismiss();
		}
	});

	test("a check that fails behind a closed panel leaves the video there to play or try again", async () => {
		const warned = spyOn(console, "warn").mockImplementation(() => {});
		const error = spyOn(toast, "error").mockImplementation((() => "") as never);
		try {
			await withFinished(async () => {
				await act(async () => { buttonNamed("Check the video")!.click(); });
				await act(async () => { trigger().click(); });
				await FakeWorker.last.answer({ type: "error", message: "broken" });
				expect(error).toHaveBeenCalledTimes(1);
				await act(async () => { trigger().click(); });
				expect(section()?.textContent).toContain("could not be checked");
				expect(buttonNamed("Play")).toBeDefined();
				// Seen, and closed again: the next time has the settings.
				await act(async () => { trigger().click(); });
				await act(async () => { trigger().click(); });
				expect(dom.document.querySelector("[data-export-done]")).toBeNull();
			});
		} finally {
			warned.mockRestore();
			error.mockRestore();
		}
	});

	test("a video that cannot be read says so and can be tried again; unread sound is not called fine", async () => {
		const warned = spyOn(console, "warn").mockImplementation(() => {});
		try {
			await withFinished(async () => {
				await act(async () => { buttonNamed("Check the video")!.click(); });
				await FakeWorker.last.answer({ type: "error", message: "broken" });
				expect(section()?.textContent).toContain("could not be checked");
				await act(async () => { buttonNamed("Check the video")!.click(); });
				await FakeWorker.last.answer({ type: "done", check: { heard: false, findings: [] } });
				expect(section()?.textContent).toContain("Checked: no black picture.");
				expect(section()?.textContent).toContain("only the picture was checked");
			});
		} finally {
			warned.mockRestore();
		}
	});

	test("the findings read in both languages", () => {
		const check = { kind: "text-outside", at: 65.5, elementId: "x" } as const;
		expect(exportCheckMessage(createTranslator("en"), check)).toBe("Text is outside the frame at 1:05.5");
		expect(exportCheckMessage(createTranslator("id"), { kind: "cut-word", at: 3, elementId: "x", word: "kata" })).toBe("Ada kata terpotong di 0:03");
	});
});
