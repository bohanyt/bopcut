import { afterEach, describe, expect, mock, test } from "bun:test";
import type { AudioElement, SceneTracks, TScene, TextElement, TimelineElement, TimelineTrack } from "@/timeline";
import type { ElementClipboardItem } from "@/clipboard";
import type { TProject } from "@/project/types";
import type { DraftOp } from "@/agent/draft";
import { TICKS_PER_SECOND, mediaTime } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { DeleteElementsCommand, SplitElementsCommand, UpdateElementsCommand } = await import("@/commands/timeline");
const { PasteCommand } = await import("@/commands/timeline/clipboard");
const { computeAgentDraft } = await import("@/agent/draft");
const { followCaptionSources, followClipLinks } = await import("../caption-link");
const { cutRange } = await import("../range-cut");

const T = (seconds: number) => mediaTime({ ticks: Math.round(seconds * TICKS_PER_SECOND) });
const s = (ticks: number) => Math.round((ticks / TICKS_PER_SECOND) * 1000) / 1000;

/** The voice clip: 4 s on the timeline from 2 s, playing 1 s to 5 s of its file. */
const voice = (): AudioElement => ({
	id: "V", agentId: "vo", type: "audio", sourceType: "upload", name: "V", mediaId: "m-V",
	startTime: T(2), duration: T(4), trimStart: T(1), trimEnd: T(5), sourceDuration: T(10), params: {},
});
const WORDS = [
	{ text: "satu", start: 0.2, end: 0.8 }, { text: "dua", start: 1.2, end: 1.8 },
	{ text: "tiga", start: 2.2, end: 2.8 }, { text: "empat", start: 3.2, end: 3.8 },
];
/** Its caption, over the same 4 s, one word per second. */
const caption = (extra: Partial<TextElement> = {}): TextElement => ({
	id: "C", agentId: "cap", type: "text", name: "C", startTime: T(2), duration: T(4), trimStart: T(0), trimEnd: T(0),
	params: { content: WORDS.map(({ text }) => text).join(" ") }, caption: { words: WORDS, approximate: false }, captionOf: "V", ...extra,
});
const tracksWith = (text: TextElement = caption(), locked = false): SceneTracks => ({
	overlay: [{ id: "t-cap", name: "Captions", type: "text", hidden: false, ...(locked && { locked }), elements: [text] }],
	main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [] },
	audio: [{ id: "t-voice", name: "Voice", type: "audio", muted: false, elements: [voice()] }],
});
/** `tracks` with the voice clip changed (null removes it). */
const editVoice = (tracks: SceneTracks, change: (clip: AudioElement) => AudioElement | null): SceneTracks => ({
	...tracks,
	audio: tracks.audio.map((track) => ({ ...track, elements: track.elements.flatMap((element) => {
		if (element.id !== "V" || element.type !== "audio") return [element];
		const changed = change(element);
		return changed ? [changed] : [];
	}) })),
});
const allTracks = (tracks: SceneTracks): TimelineTrack[] => [...tracks.overlay, tracks.main, ...tracks.audio];
const captions = (tracks: SceneTracks) => allTracks(tracks).flatMap((track): TimelineElement[] => track.elements)
	.filter((element): element is TextElement => element.type === "text");
/** Each caption as [start, duration, text, its words as [text, start, end]], in seconds. */
const shown = (tracks: SceneTracks) => captions(tracks).map((element) => [
	s(element.startTime), s(element.duration), element.params.content,
	element.caption?.words.map(({ text, start, end }) => [text, start, end]),
]);
const follow = (change: (clip: AudioElement) => AudioElement | null, text?: TextElement) => {
	const before = tracksWith(text);
	return followCaptionSources({ before, after: editVoice(before, change) });
};

describe("followCaptionSources", () => {
	test("a moved voice clip takes its caption along, keys and all", () => {
		const keyed = caption({ animations: { opacity: { keys: [] } } } as Partial<TextElement>);
		const after = follow((clip) => ({ ...clip, startTime: T(5) }), keyed);
		const [moved] = captions(after);
		expect([moved.id, s(moved.startTime), s(moved.duration), moved.captionOf]).toEqual(["C", 5, 4, "V"]);
		expect(moved.caption?.words).toEqual(WORDS);
		expect(moved.animations).toEqual(keyed.animations);
	});

	test("trimming the start drops the words it no longer plays", () => {
		// The first second goes: the clip plays 2 s to 5 s of its file, from 3 s.
		const after = follow((clip) => ({ ...clip, startTime: T(3), duration: T(3), trimStart: T(2) }));
		expect(shown(after)).toEqual([[3.2, 2.8, "dua tiga empat", [["dua", 0, 0.6], ["tiga", 1, 1.6], ["empat", 2, 2.6]]]]);
		expect(captions(after)[0].id).toBe("C");
	});

	test("trimming the end drops the words after it, and the caption ends with its last word", () => {
		const after = follow((clip) => ({ ...clip, duration: T(2.5), trimEnd: T(6.5) }));
		expect(shown(after)).toEqual([[2, 1.8, "satu dua", [["satu", 0.2, 0.8], ["dua", 1.2, 1.8]]]]);
	});

	test("deleting the voice clip deletes its caption", () => {
		expect(captions(follow(() => null))).toEqual([]);
	});

	test("a text without word timings counts as one word over its length", () => {
		const plain = caption({ caption: undefined, params: { content: "halo" } });
		const after = follow((clip) => ({ ...clip, duration: T(2.5), trimEnd: T(6.5) }), plain);
		expect(shown(after)).toEqual([[2, 2.5, "halo", undefined]]);
	});

	test("a caption the same edit changed, a locked one, or an edit that leaves the clip as it was changes nothing", () => {
		const before = tracksWith();
		const both = editVoice(before, (clip) => ({ ...clip, startTime: T(5) }));
		const movedToo: SceneTracks = { ...both, overlay: both.overlay.map((track) => ({ ...track, elements: track.elements.map((element) => ({ ...element, startTime: T(3) })) })) as SceneTracks["overlay"] };
		expect(followCaptionSources({ before, after: movedToo })).toBe(movedToo);

		const locked = tracksWith(caption(), true);
		const moved = editVoice(locked, (clip) => ({ ...clip, startTime: T(5) }));
		expect(followCaptionSources({ before: locked, after: moved })).toBe(moved);

		const renamed = editVoice(before, (clip) => ({ ...clip, name: "renamed" }));
		expect(followCaptionSources({ before, after: renamed })).toBe(renamed);
	});

	test("a caption without a link stays where it is", () => {
		const free = caption({ captionOf: undefined });
		const before = tracksWith(free);
		const after = editVoice(before, (clip) => ({ ...clip, startTime: T(5) }));
		expect(followCaptionSources({ before, after })).toBe(after);
	});
});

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
const V = { trackId: "t-voice", elementId: "V" } as const;

afterEach(() => EditorCore.reset());

describe("in the editor", () => {
	test("splitting the voice clip splits its caption between the pieces; Undo joins them again", () => {
		const editor = load(tracksWith());
		editor.command.execute({ command: new SplitElementsCommand({ elements: [V], splitTime: T(4) }) });
		const rest = tracksNow().audio[0].elements.find((element) => element.id !== "V");
		const [left, right] = captions(tracksNow());
		expect(shown(tracksNow())).toEqual([
			[2, 1.8, "satu dua", [["satu", 0.2, 0.8], ["dua", 1.2, 1.8]]],
			[4.2, 1.8, "tiga empat", [["tiga", 0, 0.6], ["empat", 1, 1.6]]],
		]);
		expect([left.id, left.captionOf, left.agentId]).toEqual(["C", "V", "cap"]);
		expect([right.captionOf, right.agentId]).toEqual([rest?.id, undefined]);
		editor.command.undo();
		expect(captions(tracksNow())).toEqual([caption()]);
	});

	test("splitting the voice and its caption at once shares the words out the same way, and each half belongs to the voice under it", () => {
		const editor = load(tracksWith());
		editor.command.execute({ command: new SplitElementsCommand({ elements: [V, { trackId: "t-cap", elementId: "C" }], splitTime: T(4) }) });
		const rest = tracksNow().audio[0].elements.find((element) => element.id !== "V")!;
		expect(captions(tracksNow()).map((each) => [s(each.startTime), s(each.duration), each.params.content, each.captionOf])).toEqual([
			[2, 2, "satu dua", "V"], [4, 2, "tiga empat", rest.id],
		]);
		// The left voice goes: only its half goes with it.
		editor.command.execute({ command: new DeleteElementsCommand({ elements: [V] }) });
		expect(captions(tracksNow()).map((each) => each.params.content)).toEqual(["tiga empat"]);
		editor.command.undo();
		editor.command.undo();
		expect(captions(tracksNow())).toEqual([caption()]);
	});

	test("a half with no words left goes; splitting only the caption leaves both halves as they are", () => {
		const editor = load(tracksWith());
		editor.command.execute({ command: new SplitElementsCommand({ elements: [V, { trackId: "t-cap", elementId: "C" }], splitTime: T(2.2) }) });
		expect(captions(tracksNow()).map((each) => each.params.content)).toEqual(["satu dua tiga empat"]);
		editor.command.undo();
		editor.command.execute({ command: new SplitElementsCommand({ elements: [{ trackId: "t-cap", elementId: "C" }], splitTime: T(4) }) });
		expect(captions(tracksNow()).map((each) => [each.params.content, each.captionOf])).toEqual([["satu dua tiga empat", "V"], ["satu dua tiga empat", "V"]]);
	});

	test("a caption started earlier than its own beginning keeps its words on the speech; Undo puts it back", () => {
		const editor = load(tracksWith(caption({ startTime: T(3), duration: T(3), captionOf: undefined })));
		const C = { trackId: "t-cap", elementId: "C" };
		editor.command.execute({ command: new UpdateElementsCommand({ updates: [{ ...C, patch: { startTime: T(2.5), duration: T(3.5), trimStart: T(0), trimEnd: T(0) } }] }) });
		const [early] = captions(tracksNow());
		expect([s(early.startTime), early.caption?.words.map(({ start }) => Math.round(start * 10) / 10)]).toEqual([2.5, [0.7, 1.7, 2.7, 3.7]]);
		// Back in again: the trim takes it, the words stay.
		editor.command.execute({ command: new UpdateElementsCommand({ updates: [{ ...C, patch: { startTime: T(3), duration: T(3), trimStart: T(0.5) } }] }) });
		expect(captions(tracksNow())[0].caption?.words).toEqual(early.caption!.words);
		editor.command.undo();
		editor.command.undo();
		expect(captions(tracksNow())[0].caption?.words).toEqual(WORDS);
	});

	test("Delete takes the caption along, and Undo brings both back", () => {
		const editor = load(tracksWith());
		editor.command.execute({ command: new DeleteElementsCommand({ elements: [V] }) });
		expect(captions(tracksNow())).toEqual([]);
		editor.command.undo();
		expect(captions(tracksNow())).toEqual([caption()]);
	});

	test("a trim from a command or a gesture carries over, and Undo puts the words back", () => {
		const editor = load(tracksWith());
		editor.command.execute({ command: new UpdateElementsCommand({ updates: [{ ...V, patch: { duration: T(2.5), trimEnd: T(6.5) } }] }) });
		expect(shown(tracksNow())[0].slice(0, 3)).toEqual([2, 1.8, "satu dua"]);
		editor.command.undo();
		expect(captions(tracksNow())).toEqual([caption()]);

		editor.timeline.previewElements({ updates: [{ ...V, updates: { startTime: T(4) } }] });
		editor.timeline.commitPreview();
		expect(shown(tracksNow())[0].slice(0, 3)).toEqual([4, 4, "satu dua tiga empat"]);
	});

	test("a caption copied with its voice clip belongs to the copy; copied alone it is plain text", () => {
		const copy = (tracks: SceneTracks, ids: string[]): ElementClipboardItem[] => allTracks(tracks).flatMap((track) => track.elements
			.filter((element) => ids.includes(element.id))
			.map(({ id, ...element }) => ({ trackId: track.id, trackType: track.type, layer: track === tracks.main ? 0 : 1, element, copiedId: id })));
		const editor = load(tracksWith());
		editor.command.execute({ command: new PasteCommand({ time: T(10), clipboardItems: copy(tracksNow(), ["V", "C"]) }) });
		const clip = tracksNow().audio.flatMap((track) => track.elements).find((element) => element.id !== "V");
		const pasted = captions(tracksNow()).find((element) => element.id !== "C");
		expect([pasted && s(pasted.startTime), pasted?.captionOf]).toEqual([10, clip?.id]);
		expect(captions(tracksNow()).find((element) => element.id === "C")?.captionOf).toBe("V");
		editor.command.undo();

		editor.command.execute({ command: new PasteCommand({ time: T(10), clipboardItems: copy(tracksNow(), ["C"]) }) });
		expect(captions(tracksNow()).find((element) => element.id !== "C")?.captionOf).toBeUndefined();
	});
});

describe("cutting a range out of every track", () => {
	/** `C` over the voice's 2 to 6 s, and a later caption of the same voice (6 to 8 s, the voice being 6 s long). */
	const long = (): SceneTracks => {
		const tracks = tracksWith();
		tracks.audio[0].elements = [{ ...voice(), duration: T(6), trimEnd: T(3) }] as never;
		(tracks.overlay[0].elements as TextElement[]).push(caption({ id: "D", agentId: "cap2", startTime: T(6), duration: T(2), params: { content: "lima" }, caption: { words: [{ text: "lima", start: 0.5, end: 1 }], approximate: false } }));
		return tracks;
	};
	const cut = (tracks: SceneTracks, start: number, end: number) => {
		let n = 0;
		const out = cutRange({ tracks, start: T(start), end: T(end), newId: () => `n${++n}` });
		return { ...out, tracks: followClipLinks({ before: tracks, after: out.tracks }) };
	};
	const told = (tracks: SceneTracks) => captions(tracks).map((each) => [s(each.startTime), each.params.content, each.captionOf]);

	test("the words cut out go from the caption, and what comes after belongs to the voice's part after the cut (L074)", () => {
		const out = cut(long(), 4, 5);
		const rest = out.tracks.audio[0].elements.find(({ id }) => id !== "V")!;
		expect(told(out.tracks)).toEqual([[2, "satu dua", "V"], [4, "empat", rest.id], [5, "lima", rest.id]]);
		expect(out.kept.filter(({ type }) => type === "text").map(({ params }) => params.content)).toEqual(["satu dua", "empat"]);
		// Deleting the first part of the voice leaves the captions of the second.
		const gone: SceneTracks = { ...out.tracks, audio: out.tracks.audio.map((track) => ({ ...track, elements: track.elements.filter(({ id }) => id !== "V") })) };
		expect(told(followCaptionSources({ before: out.tracks, after: gone }))).toEqual([[4, "empat", rest.id], [5, "lima", rest.id]]);
	});

	test("a voice that starts inside the range keeps its id, and so do its captions' links; a caption with no words left goes", () => {
		expect(told(cut(long(), 1, 5).tracks)).toEqual([[1, "empat", "V"], [2, "lima", "V"]]);
		expect(told(cut(long(), 2.1, 5.9).tracks).map(([, text]) => text)).toEqual(["lima"]);
	});
});

describe("agent drafts", () => {
	const draft = (ops: DraftOp[], text = caption({ captionOf: undefined })) => computeAgentDraft({
		scenes: [{ id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0), tracks: tracksWith(text) }],
		rootSceneId: "main", ops, mediaFor: () => ({ id: "m-W", type: "audio", duration: 10 }), canvas: { width: 1080, height: 1920 }, fps: { numerator: 30, denominator: 1 }, ripple: false,
	});
	const add = (captionOf: string, track = "Lines"): DraftOp => ({ op: "add", track: { name: track }, element: {
		agent_id: "line", name: "line", start: 2, duration: 4, captionOf, caption: { text: "satu dua tiga empat", words: WORDS },
	} } as DraftOp);

	test("an added caption names its voice clip by agent_id, and follows a later trim of it", () => {
		const out = draft([add("vo"), { op: "set", match: { agentId: "vo" }, trimStart: 2 }]);
		for (const result of out.results) expect(result).toMatchObject({ ok: true });
		const line = captions(out.scenes[0].tracks).find((element) => element.agentId === "line");
		expect(line?.captionOf).toBe("V");
		expect(line && [s(line.startTime), line.params.content]).toEqual([2.2, "dua tiga empat"]);
	});

	test("a new take a replace op puts in the clip's place keeps the caption, which then names it", () => {
		const out = draft([{ op: "replace", match: { agentId: "vo" }, element: { mediaId: "m-W" } } as DraftOp], caption());
		for (const result of out.results) expect(result).toMatchObject({ ok: true });
		const take = out.scenes[0].tracks.audio[0].elements[0];
		expect(take.id !== "V" && take.type === "audio" && take.sourceType === "upload" && take.mediaId).toBe("m-W");
		expect(captions(out.scenes[0].tracks)).toEqual([caption({ captionOf: take.id })]);
	});

	test("captionOf must name an audio or video clip", () => {
		expect(draft([add("nothing")]).results[0]).toMatchObject({ ok: false, error: expect.stringContaining("captionOf: no audio or video clip nothing") });
		expect(draft([add("cap")]).results[0]).toMatchObject({ ok: false, error: expect.stringContaining("captionOf: no audio or video clip cap") });
	});
});

test("a clip with hundreds of captions is looked up once per edit", () => {
	const before = tracksWith();
	before.overlay[0].elements = Array.from({ length: 300 }, (_, i) => caption({ id: `C${i}`, startTime: T(2 + i / 100), duration: T(0.01), caption: undefined })) as never;
	let looked = 0;
	const added = Object.defineProperty({ ...voice(), id: "other", mediaId: "m-other" }, "type", { enumerable: true, get: () => { looked++; return "audio"; } });
	const moved = editVoice(before, (clip) => ({ ...clip, startTime: T(3) }));
	const after = followCaptionSources({ before, after: { ...moved, audio: [...moved.audio, { id: "t-other", name: "Other", type: "audio", muted: false, elements: [added] }] } });
	expect(after.overlay[0].elements.map(({ startTime }) => s(startTime)).slice(0, 2)).toEqual([3, 3.01]);
	expect(looked).toBeLessThan(10);
});
