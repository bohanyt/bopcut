import { afterEach, describe, expect, mock, test } from "bun:test";
import type { AudioElement, SceneTracks, TScene, TextElement, TimelineElement } from "@/timeline";
import type { ElementClipboardItem } from "@/clipboard";
import type { TProject } from "@/project/types";
import { TICKS_PER_SECOND, mediaTime } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { DuplicateElementsCommand } = await import("@/commands/timeline");
const { PasteCommand } = await import("@/commands/timeline/clipboard");

const T = (seconds: number) => mediaTime({ ticks: Math.round(seconds * TICKS_PER_SECOND) });

// The same voice clip and caption as timeline/__tests__/caption-link.test.ts.
const voice = (): AudioElement => ({
	id: "V", agentId: "vo", type: "audio", sourceType: "upload", name: "V", mediaId: "m-V",
	startTime: T(2), duration: T(4), trimStart: T(1), trimEnd: T(5), sourceDuration: T(10), params: {},
});
const WORDS = [
	{ text: "satu", start: 0.2, end: 0.8 }, { text: "dua", start: 1.2, end: 1.8 },
	{ text: "tiga", start: 2.2, end: 2.8 }, { text: "empat", start: 3.2, end: 3.8 },
];
const caption = (): TextElement => ({
	id: "C", agentId: "cap", type: "text", name: "C", startTime: T(2), duration: T(4), trimStart: T(0), trimEnd: T(0),
	params: { content: WORDS.map(({ text }) => text).join(" ") }, caption: { words: WORDS, approximate: false }, captionOf: "V",
});
const tracksWith = (): SceneTracks => ({
	overlay: [{ id: "t-cap", name: "Captions", type: "text", hidden: false, elements: [caption()] }],
	main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [] },
	audio: [{ id: "t-voice", name: "Voice", type: "audio", muted: false, elements: [voice()] }],
});
const allTracks = (tracks: SceneTracks) => [...tracks.overlay, tracks.main, ...tracks.audio];
const elementsOf = (tracks: SceneTracks): TimelineElement[] => allTracks(tracks).flatMap((track) => track.elements);

function load(tracks: SceneTracks) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes: TScene[] = [{ id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0), tracks }];
	const project: TProject = {
		metadata: { id: "p", name: "p", duration: T(6), createdAt: new Date(0), updatedAt: new Date(0) },
		scenes, currentSceneId: "main", version: 1,
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1080, height: 1920 }, background: { type: "color", color: "#000000" } },
	};
	editor.project.setActiveProject({ project });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	return editor;
}
const tracksNow = () => EditorCore.getInstance().scenes.getActiveScene().tracks;

afterEach(() => EditorCore.reset());

describe("copies of a voice clip and its caption (#1305)", () => {
	test("duplicating the voice clip together with its caption links the copied caption to the copied voice clip, as paste does", () => {
		const editor = load(tracksWith());
		editor.command.execute({ command: new DuplicateElementsCommand({ elements: [
			{ trackId: "t-voice", elementId: "V" },
			{ trackId: "t-cap", elementId: "C" },
		] }) });
		const copies = elementsOf(tracksNow()).filter((element) => element.id !== "V" && element.id !== "C");
		const voiceCopy = copies.find((element) => element.type === "audio");
		const captionCopy = copies.find((element) => element.type === "text");
		expect([voiceCopy?.id !== undefined, captionCopy?.type]).toEqual([true, "text"]);
		expect((captionCopy as TextElement & { captionOf?: string }).captionOf).toBe(voiceCopy?.id);
	});

	test("a caption duplicated without its voice clip is plain text", () => {
		const editor = load(tracksWith());
		editor.command.execute({ command: new DuplicateElementsCommand({ elements: [{ trackId: "t-cap", elementId: "C" }] }) });
		const captionCopy = elementsOf(tracksNow()).find((element) => element.type === "text" && element.id !== "C");
		expect(captionCopy).toBeDefined();
		expect((captionCopy as TextElement & { captionOf?: string }).captionOf).toBeUndefined();
	});

	test("pasting the voice clip together with its caption links the pasted caption to the pasted voice clip", () => {
		const editor = load(tracksWith());
		const copy = (ids: string[]): ElementClipboardItem[] => allTracks(tracksNow()).flatMap((track) => track.elements
			.filter((element) => ids.includes(element.id))
			.map(({ id, ...element }) => ({ trackId: track.id, trackType: track.type, layer: track === tracksNow().main ? 0 : 1, element, copiedId: id })));
		editor.command.execute({ command: new PasteCommand({ time: T(10), clipboardItems: copy(["V", "C"]) }) });
		const voiceCopy = elementsOf(tracksNow()).find((element) => element.type === "audio" && element.id !== "V");
		const captionCopy = elementsOf(tracksNow()).find((element) => element.type === "text" && element.id !== "C");
		expect((captionCopy as TextElement & { captionOf?: string } | undefined)?.captionOf).toBe(voiceCopy?.id);
	});
});
