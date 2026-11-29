import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { fixture } from "@/timeline/__tests__/compound-fixtures";
import { localizeErrorDetail } from "./error-details";
import { createTranslator } from "./translate";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
// Loaded before the globals below: some modules choose their code by the presence of a document.
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("./provider");
const { TextView } = await import("@/text/components/assets-view");
const { BezierGraph } = await import("@/timeline/components/graph-editor/bezier-graph");
const { BUILTIN_PRESETS } = await import("@/timeline/components/graph-editor/easing-presets");
const { getBuiltInElementParams } = await import("@/params/registry");

const id = createTranslator("id");
const en = createTranslator("en");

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
	EditorCore.reset();
});

test("the Text card's + button adds the text the card shows, in Indonesian", async () => {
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
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="id"><TextView /></LocaleProvider>); });

	const add = dom.document.querySelector(`button[aria-label="${id("sounds.addToTimeline")}"]`) as unknown as HTMLElement;
	await act(async () => { add.click(); });
	const contents = editor.scenes.getActiveScene().tracks.overlay
		.flatMap((track): readonly { type: string; params: Record<string, unknown> }[] => track.elements)
		.filter((element) => element.type === "text")
		.map((element) => element.params.content);
	expect(contents).toContain("Teks bawaan");
});

test("download and cookie errors are shown in Indonesian", () => {
	const cases: Array<[string, string]> = [
		["HEIC/HEIF photos are not supported; use a JPEG or PNG of it", "Foto HEIC/HEIF tidak didukung. Gunakan JPEG atau PNG."],
		["yt-dlp was not found. Install it or set BOPENCUT_YTDLP (for example `python -m yt_dlp`).",
			"yt-dlp tidak ditemukan. Instal alat tersebut atau atur BOPENCUT_YTDLP (misalnya `python -m yt_dlp`)."],
		["ffmpeg was not found. Install it or set BOPENCUT_FFMPEG.", "ffmpeg tidak ditemukan. Instal alat tersebut atau atur BOPENCUT_FFMPEG."],
		["yt-dlp failed while using the private cookie copy", "yt-dlp gagal saat memakai salinan cookie pribadi."],
		["yt-dlp failed to initialize private cookies; check its configuration and version",
			"yt-dlp gagal menyiapkan cookie pribadi. Periksa konfigurasi dan versinya."],
		["ffmpeg failed: No such file or directory", "ffmpeg gagal: No such file or directory"],
		["The check was cancelled.", "Pengujian dibatalkan."],
		["yt-dlp did not read the cookies within 60 s.", "yt-dlp tidak membaca cookie dalam 60 dtk."],
		["yt-dlp did not read any cookies from this browser.", "yt-dlp tidak membaca cookie apa pun dari browser ini."],
	];
	for (const [detail, shown] of cases) expect(localizeErrorDetail(detail, id)).toBe(shown);
	// English keeps the same words.
	for (const [detail] of cases) expect(localizeErrorDetail(detail, en)).toBe(detail);
});

test("blend modes are named in Indonesian, except words Indonesian editors use as they are", () => {
	const blend = getBuiltInElementParams({ type: "image" }).find((param) => param.key === "blendMode");
	if (!blend || blend.type !== "select") throw new Error("no blend mode select");
	const same = blend.options.filter((option) => id(option.labelKey) === en(option.labelKey)).map((option) => option.value);
	expect(same).toEqual(["normal", "overlay"]);
});

test("the ease-in-out preset reads like its neighbours in English", () => {
	const labels = BUILTIN_PRESETS.map((preset) => en(preset.labelKey));
	expect(labels).toContain("Ease in and out");
	expect(labels).not.toContain("In out");
});

test("a curve handle's value is read in the UI's language", () => {
	const html = renderToStaticMarkup(<LocaleProvider initialLocale="id"><BezierGraph value={[0.25, 0.1, 0.25, 1]} /></LocaleProvider>);
	expect(html).toContain('aria-valuetext="x 0,25; y 0,1"');
	EditorCore.reset();
});

test("a page's link preview carries its title and description in the UI's language", async () => {
	const { pageMetadata } = await import("@/app/metadata");
	const base = {
		title: "Changelog - OpenCut",
		openGraph: { title: "Changelog - OpenCut", description: "Every update", images: ["/a.jpg"] },
		twitter: { card: "summary_large_image" as const, title: "Changelog - OpenCut", description: "What's new", images: ["/a.jpg"] },
	};
	const page = pageMetadata(base, { title: "Catatan rilis - OpenCut", description: id("changelog.description") });
	expect([page.title, page.description]).toEqual(["Catatan rilis - OpenCut", id("changelog.description")]);
	expect(page.openGraph).toMatchObject({ title: "Catatan rilis - OpenCut", description: id("changelog.description"), images: ["/a.jpg"] });
	expect(page.twitter).toMatchObject({ card: "summary_large_image", title: "Catatan rilis - OpenCut", description: id("changelog.description") });
});
