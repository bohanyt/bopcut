import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import type { MediaAsset } from "@/media/types";
import type { TProject } from "@/project/types";
import type { TScene, TextElement, TimelineElement, UploadAudioElement } from "@/timeline";
import { fixture, getHost, t, text } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { loadReadAloud, readAloud, readTyped, resetReadAloud, spokenCaption, useReadAloud, useTypedVoice, useVoiceChoice } = await import("./read-aloud");
const { useClipToolRuns } = await import("./clip-tool");

const line = (id: string, start: number, duration: number, content: string, extra: Partial<TextElement> = {}) =>
	({ ...text(id, start, duration), name: id, params: { content }, ...extra }) as TextElement;

function setup(texts: TextElement[], { locked = false } = {}) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes: TScene[] = fixture();
	const host = getHost(scenes);
	host.tracks.overlay = [{ id: "t-text", name: "Text", type: "text", hidden: false, ...(locked && { locked }), elements: texts } as never];
	host.tracks.main.elements = [];
	host.tracks.audio = [];
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes, currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as unknown as TProject,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	return editor;
}

const tracks = () => EditorCore.getInstance().scenes.getActiveScene().tracks;
const texts = () => tracks().overlay.flatMap((track): TimelineElement[] => track.elements) as TextElement[];
const voices = () => tracks().audio.flatMap((track): TimelineElement[] => track.elements) as UploadAudioElement[];
const ref = (elementId: string) => ({ trackId: "t-text", elementId });
const quarter = (spoken: string) => spoken.split(" ").map((word, i) => ({ text: word, start: i / 4, end: (i + 1) / 4 }));

/** A server that speaks every text a quarter second per word, with word times. */
function server({ words = quarter, onPost }: { words?: (spoken: string) => unknown; onPost?: (spoken: string) => Promise<void> | void } = {}) {
	const posted: string[] = [];
	const fetchImpl = (async (url: string, init?: RequestInit) => {
		if (url !== "/api/agent/voice") return new Response(new Uint8Array(8));
		const spoken = JSON.parse(String(init?.body)).text as string;
		posted.push(spoken);
		await onPost?.(spoken);
		init?.signal?.throwIfAborted();
		return Response.json({ path: `voice/${spoken.length}.wav`, duration: spoken.split(" ").length / 4, words: words(spoken) });
	}) as unknown as typeof fetch;
	return { posted, fetchImpl };
}

function importing(editor: ReturnType<typeof EditorCore.getInstance>) {
	const imported: Array<{ name?: string; file: string; words?: unknown }> = [];
	editor.media.importFile = (async ({ file, name, words }: { file: File; name?: string; words?: unknown }) => {
		imported.push({ name, file: `${file.name} | ${file.type}`, ...(words !== undefined && { words }) });
		return { id: `voice-${imported.length}`, duration: 1 } as MediaAsset;
	}) as unknown as typeof editor.media.importFile;
	return imported;
}

afterEach(() => {
	EditorCore.reset();
	resetReadAloud();
	useClipToolRuns.setState({ running: [] });
	useVoiceChoice.setState({ voice: "Kore", style: "", ownVoice: "", speed: 1 });
});

describe("Read aloud", () => {
	test("the menu asks the server once whether it can read aloud", async () => {
		let asked = 0;
		const fetchImpl = (async () => { asked += 1; return Response.json({ available: true }); }) as unknown as typeof fetch;
		await Promise.all([loadReadAloud(fetchImpl), loadReadAloud(fetchImpl)]);
		expect(asked).toBe(1);
		expect(useReadAloud.getState().available).toBe(true);
		resetReadAloud();
		await loadReadAloud((async () => new Response("nope", { status: 404 })) as unknown as typeof fetch);
		expect(useReadAloud.getState().available).toBe(false);
	});

	test("the spoken words time the text's words, punctuation and case aside, from where the clip is trimmed", () => {
		const trimmed = line("hook", 2, 3, "Siapa yang MENANG?", { trimStart: t(1) });
		expect(spokenCaption(trimmed, [{ text: "siapa", start: 0, end: 0.4 }, { text: "yang", start: 0.4, end: 0.7 }, { text: "menang", start: 0.7, end: 1.2 }]))
			.toEqual({ approximate: false, words: [
				{ text: "Siapa", start: 1, end: 1.4 }, { text: "yang", start: 1.4, end: 1.7 }, { text: "MENANG?", start: 1.7, end: 2.2 },
			] });
		// Other words, a word missing, or words spoken after the text is gone: the text keeps its timing.
		expect(spokenCaption(trimmed, [{ text: "siapa", start: 0, end: 0.4 }, { text: "kalah", start: 0.4, end: 0.7 }, { text: "menang", start: 0.7, end: 1 }])).toBeNull();
		expect(spokenCaption(trimmed, [{ text: "siapa", start: 0, end: 0.4 }, { text: "menang", start: 0.4, end: 1 }])).toBeNull();
		expect(spokenCaption(trimmed, [{ text: "siapa", start: 0, end: 1 }, { text: "yang", start: 1, end: 2 }, { text: "menang", start: 2, end: 3.5 }])).toBeNull();
		expect(spokenCaption(trimmed, undefined)).toBeNull();
	});

	test("emphasised words stay emphasised, and a word with no length or overlapping the one before still times the text", () => {
		const emphasised = line("hook", 0, 3, "ini *gokil banget", {
			caption: { approximate: true, words: [{ text: "ini", start: 0, end: 1 }, { text: "*gokil", start: 1, end: 2, highlight: true }, { text: "banget", start: 2, end: 3 }] },
		});
		expect(spokenCaption(emphasised, [{ text: "ini", start: 0, end: 0.5 }, { text: "gokil", start: 0.4, end: 0.4 }, { text: "banget", start: 0.6, end: 1 }]))
			.toEqual({ approximate: false, words: [
				{ text: "ini", start: 0, end: 0.5 }, { text: "*gokil", start: 0.5, end: 0.51, highlight: true }, { text: "banget", start: 0.6, end: 1 },
			] });
	});

	test("each selected text is spoken, comes into Media, and one Undo step lays the voices under the texts", async () => {
		const editor = setup([line("second", 6, 3, "dua tiga"), line("first", 1, 3, "Halo semua!"), line("empty", 10, 2, "   ")]);
		const imported = importing(editor);
		const { posted, fetchImpl } = server();
		await readAloud({ editor, clips: [ref("second"), ref("first"), ref("empty")], fetchImpl });
		expect(posted).toEqual(["Halo semua!", "dua tiga"]);
		expect(imported).toEqual([
			{ name: "first · voice", file: "first · voice.wav | audio/wav", words: quarter("Halo semua!") },
			{ name: "second · voice", file: "second · voice.wav | audio/wav", words: quarter("dua tiga") },
		]);
		expect(voices().map(({ mediaId, name, startTime, duration }) => ({ mediaId, name, startTime, duration }))).toEqual([
			{ mediaId: "voice-1", name: "first · voice", startTime: t(1), duration: t(1) },
			{ mediaId: "voice-2", name: "second · voice", startTime: t(6), duration: t(1) },
		]);
		expect(texts().find(({ id }) => id === "first")?.caption).toEqual({ approximate: false, words: [
			{ text: "Halo", start: 0, end: 0.25 }, { text: "semua!", start: 0.25, end: 0.5 },
		] });
		editor.command.undo();
		expect(voices()).toEqual([]);
		expect(texts().every(({ caption }) => caption === undefined)).toBe(true);
		expect(useClipToolRuns.getState().running).toEqual([]);
	});

	test("words that do not match the text still place the voice, and the text keeps its timing", async () => {
		const editor = setup([line("hook", 1, 3, "Halo semua")]);
		importing(editor);
		await readAloud({ editor, clips: [ref("hook")], fetchImpl: server({ words: () => quarter("hallo semuanya") }).fetchImpl });
		expect(voices().map(({ name }) => name)).toEqual(["hook · voice"]);
		expect(texts()[0].caption).toBeUndefined();
	});

	test("a text edited or trimmed while it is read gets no voice on the timeline; locked texts are not read", async () => {
		for (const patch of [{ params: { content: "Halo kalian" } }, { duration: t(1) }, { trimStart: t(0.5) }]) {
			const editor = setup([line("hook", 1, 3, "Halo semua")]);
			importing(editor);
			const { fetchImpl } = server({
				onPost: () => { editor.timeline.updateElements({ updates: [{ trackId: "t-text", elementId: "hook", patch }] }); },
			});
			await readAloud({ editor, clips: [ref("hook")], fetchImpl });
			expect(voices()).toEqual([]);
			expect(texts()[0].caption).toBeUndefined();
		}

		const lockedEditor = setup([line("hook", 1, 3, "Halo semua")], { locked: true });
		importing(lockedEditor);
		const locked = server();
		await readAloud({ editor: lockedEditor, clips: [ref("hook")], fetchImpl: locked.fetchImpl });
		expect(locked.posted).toEqual([]);
	});

	test("typed words go to the playhead in the voice last chosen, one Undo step; not into another timeline opened meanwhile", async () => {
		const editor = setup([]);
		const imported = importing(editor);
		spyOn(editor.playback, "getCurrentTime").mockImplementation(() => t(2.5));
		useVoiceChoice.setState({ voice: "Puck", style: "  calm " });
		const bodies: unknown[] = [];
		const { fetchImpl } = server();
		const watched = (async (url: string, init?: RequestInit) => {
			if (init?.body) bodies.push(JSON.parse(String(init.body)));
			return fetchImpl(url, init);
		}) as unknown as typeof fetch;
		await readTyped({ editor, text: " Halo semua, hari ini kita mulai dari yang paling gampang ", fetchImpl: watched });
		expect(bodies).toEqual([{ text: "Halo semua, hari ini kita mulai dari yang paling gampang", voice: "Puck", style: "calm" }]);
		expect(voices().map(({ name, startTime, duration }) => ({ name, startTime, duration }))).toEqual([{ name: "Halo semua, hari ini kita mulai… · voice", startTime: t(2.5), duration: t(1) }]);
		editor.command.undo();
		expect(voices()).toEqual([]);
		// A command of the person's own is asked for its own voice and speed, and never for a style.
		useReadAloud.setState({ available: true, by: "command" });
		await readTyped({ editor, text: "Halo", fetchImpl: watched });
		useVoiceChoice.setState({ ownVoice: "id-f1", speed: 1.25 });
		await readTyped({ editor, text: "Halo", fetchImpl: watched });
		expect(bodies.slice(1)).toEqual([{ text: "Halo" }, { text: "Halo", voice: "id-f1", speed: 1.25 }]);
		editor.command.undo();
		editor.command.undo();
		imported.length = 1;
		// Another timeline is open when the voice is there.
		const open = editor.scenes.getActiveScene();
		const elsewhere = server({ onPost: () => { spyOn(editor.scenes, "getActiveSceneOrNull").mockImplementation(() => ({ ...open, id: "other" })); } });
		await readTyped({ editor, text: "Halo", fetchImpl: elsewhere.fetchImpl });
		expect(voices()).toEqual([]);
		expect(imported).toHaveLength(2);
		expect(useTypedVoice.getState().running).toBe(false);
	});

	test("a server error or a cancel places nothing and frees the texts", async () => {
		const editor = setup([line("hook", 1, 3, "Halo semua")]);
		const imported = importing(editor);
		const failing = (async () => Response.json({ error: "voice model missing" }, { status: 400 })) as unknown as typeof fetch;
		await readAloud({ editor, clips: [ref("hook")], fetchImpl: failing });
		expect(imported).toEqual([]);
		expect(voices()).toEqual([]);
		expect(useClipToolRuns.getState().running).toEqual([]);

		let release!: () => void;
		const held = new Promise<void>((resolve) => { release = resolve; });
		const slow = server({ onPost: () => held });
		const run = readAloud({ editor, clips: [ref("hook")], fetchImpl: slow.fetchImpl });
		expect(useClipToolRuns.getState().running).toEqual(["hook"]);
		await readAloud({ editor, clips: [ref("hook")], fetchImpl: slow.fetchImpl });
		expect(slow.posted).toEqual(["Halo semua"]);
		editor.project.closeProject();
		release();
		await run;
		expect(useClipToolRuns.getState().running).toEqual([]);
	});
});
