import { afterAll, afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { fixture } from "@/timeline/__tests__/compound-fixtures";

const RATE = 48_000;
const BUCKET = 128;
/** Loud speech in [0, 0.5) and [1.5, 2), a quiet second between: one pause to shorten. */
function takeSummary() {
	const amplitudes = new Float32Array(Math.ceil((2 * RATE) / BUCKET));
	for (let i = 0; i < amplitudes.length; i++) {
		const t = (i * BUCKET) / RATE;
		amplitudes[i] = t < 0.5 || t >= 1.5 ? 0.3 : 0.002;
	}
	return { sourceKey: "media:media-music", amplitudes, bucketSize: BUCKET, sampleRate: RATE, totalSamples: 2 * RATE };
}

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {},
	initializeGpuRenderer: async () => {},
	isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { waveformCache } = await import("@/services/waveform-cache/service");
const { LocaleProvider } = await import("@/i18n/provider");
const { visibleWordMarks } = await import("@/timeline/components/audio-waveform");
const { CutWarningEdges, CutWarningMark, WordsMark } = await import("@/timeline/components/timeline-element");
const { cutWarnings } = await import("@/timeline/word-cuts");
const { TICKS_PER_SECOND } = await import("@/wasm");
const { TightenPausesHost, TightenPausesSection, useTightenPausesPreview, useTightenPausesRequest } = await import("./components/tighten-pauses-dialog");

const WORDS = [
	{ text: "satu", start: 0.5, end: 0.9 },
	{ text: "dua", start: 1.0, end: 1.4 },
	{ text: "tiga", start: 1.6, end: 2.0 },
	{ text: "empat", start: 3.0, end: 3.4 },
];

describe("word marks on a take's waveform", () => {
	test("start at the clip's trim, end at its end, and each label is bounded by the next word", () => {
		const marks = visibleWordMarks({ words: WORDS, fromPx: 0, toPx: 1000, pixelsPerSecond: 100, sourceStartSec: 1, clipDurationSec: 1.5 });
		expect(marks.map(({ text, x, nextX }) => [text, Math.round(x), Math.round(nextX)])).toEqual([
			["dua", 0, 60],
			["tiga", 60, 150],
		]);
	});

	test("follow a sped-up clip, and only the visible part is drawn", () => {
		const fast = visibleWordMarks({ words: WORDS, fromPx: 0, toPx: 1000, pixelsPerSecond: 100, sourceStartSec: 0, clipDurationSec: 2, retime: { rate: 2 } });
		expect(fast.map(({ text, x }) => [text, Math.round(x)])).toEqual([["satu", 25], ["dua", 50], ["tiga", 80], ["empat", 150]]);
		const scrolled = visibleWordMarks({ words: WORDS, fromPx: 55, toPx: 70, pixelsPerSecond: 100, sourceStartSec: 1, clipDurationSec: 1.5 });
		expect(scrolled.map(({ text }) => text)).toEqual(["tiga"]);
	});

	test("none without words or room", () => {
		expect(visibleWordMarks({ words: [], fromPx: 0, toPx: 100, pixelsPerSecond: 100, sourceStartSec: 0, clipDurationSec: 1 })).toEqual([]);
		expect(visibleWordMarks({ words: WORDS, fromPx: 50, toPx: 50, pixelsPerSecond: 100, sourceStartSec: 0, clipDurationSec: 4 })).toEqual([]);
	});
});

describe("the editor offers the voice-over tools", () => {
	test("Tighten pauses on an audio clip's menu and in Properties for the selected takes, not the toolbar", async () => {
		const toolbar = await Bun.file(new URL("../timeline/components/timeline-toolbar.tsx", import.meta.url)).text();
		expect(toolbar).not.toContain("pauses.menu");
		const menu = await Bun.file(new URL("../timeline/components/timeline-element.tsx", import.meta.url)).text();
		expect(menu).toContain('t("pauses.menu")');
		// Several takes selected: Properties offers it for all of them, also without a pointer.
		const properties = await Bun.file(new URL("../components/editor/panels/properties/index.tsx", import.meta.url)).text();
		expect(properties).toContain("{takes.length > 0 && <TightenPausesSection takes={takes} />}");
	});

	test("Tighten pauses in an audio clip's Audio tab", async () => {
		const registry = await Bun.file(new URL("../components/editor/panels/properties/registry.tsx", import.meta.url)).text();
		expect(registry).toContain('{element.type === "audio" && <TightenPausesSection takes={[{ trackId, elementId: element.id }]} />}');
	});
});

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
let root: Root | null = null;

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
	useTightenPausesRequest.setState({ takes: null });
});

async function render(node: React.ReactNode) {
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en">{node}</LocaleProvider>); });
}

describe("a take's word mark", () => {
	test("says whether its words are ready, coming, or failed; nothing for audio without words", async () => {
		await render(<>
			<WordsMark hasWords status="failed" />
			<WordsMark hasWords={false} status="transcribing" />
			<WordsMark hasWords={false} status="failed" />
			<WordsMark hasWords={false} />
		</>);
		const marks = [...dom.document.querySelectorAll("[data-words]")];
		expect(marks.map((mark) => [mark.getAttribute("data-words"), mark.getAttribute("aria-label")])).toEqual([
			["ready", "Words ready"],
			["transcribing", "Getting the words…"],
			["failed", "Could not get the words"],
		]);
	});
});

describe("a cut inside a spoken word", () => {
	const take = (trimStart: number, duration: number) => ({
		trimStart: Math.round(trimStart * TICKS_PER_SECOND), duration: Math.round(duration * TICKS_PER_SECOND), trimEnd: 0,
	}) as Parameters<typeof cutWarnings>[0];

	test("is named in the clip's header and marked red on that edge; a clip cut between words shows nothing", async () => {
		// Starts 0.2 s into "dua" and ends 0.2 s into "tiga".
		const chopped = cutWarnings(take(1.2, 0.6), WORDS);
		// Starts and ends in the pauses around "dua".
		const clean = cutWarnings(take(0.95, 0.5), WORDS);
		expect(clean).toEqual([]);
		await render(<>
			<CutWarningMark warnings={chopped} />
			<CutWarningEdges warnings={chopped} />
			<CutWarningMark warnings={clean} />
			<CutWarningEdges warnings={clean} />
		</>);
		const marks = [...dom.document.querySelectorAll("[data-cut-warning]")];
		expect(marks.map((mark) => mark.getAttribute("aria-label"))).toEqual(['The start cuts into the word "dua". The end cuts into the word "tiga".']);
		expect([...dom.document.querySelectorAll("[data-cut-warning-edge]")].map((edge) => edge.getAttribute("data-cut-warning-edge"))).toEqual(["start", "end"]);
	});

	test("shows on audio takes and on video clips in the timeline", async () => {
		const element = await Bun.file(new URL("../timeline/components/timeline-element.tsx", import.meta.url)).text();
		expect(element.match(/<CutWarningEdges warnings=\{warnings\} \/>/g)).toHaveLength(2);
		expect(element.match(/<CutWarningMark warnings=\{warnings\} \/>/g)).toHaveLength(2);
	});
});

describe("Tighten pauses", () => {
	test("from the Audio tab asks for that clip", async () => {
		await render(<TightenPausesSection takes={[{ trackId: "t-voice", elementId: "a1" }]} />);
		const button = dom.document.querySelector("button") as unknown as HTMLButtonElement;
		expect(button.textContent).toBe("Tighten pauses");
		await act(async () => { button.click(); });
		expect(useTightenPausesRequest.getState().takes).toEqual([{ trackId: "t-voice", elementId: "a1" }]);
	});

	test("for several selected takes asks for all of them", async () => {
		const takes = [{ trackId: "t-voice", elementId: "a1" }, { trackId: "t-voice", elementId: "a2" }];
		await render(<TightenPausesSection takes={takes} />);
		await act(async () => { (dom.document.querySelector("[data-tighten-pauses]") as unknown as HTMLButtonElement).click(); });
		expect(useTightenPausesRequest.getState().takes).toEqual(takes);
	});

	test("shows its cuts on the take while the dialog is open, and none after", async () => {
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
		const read = spyOn(waveformCache, "getSourceSummary").mockImplementation(async () => takeSummary() as never);
		useTightenPausesRequest.setState({ takes: [{ trackId: "t-music", elementId: "music" }] });
		await render(<TightenPausesHost />);
		read.mockRestore();
		await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
		const cuts = useTightenPausesPreview.getState().cuts;
		expect(cuts.length).toBe(1);
		expect(cuts[0].elementId).toBe("music");
		await act(async () => { useTightenPausesRequest.setState({ takes: null }); });
		expect(useTightenPausesPreview.getState().cuts).toEqual([]);
		EditorCore.reset();
	});
});
