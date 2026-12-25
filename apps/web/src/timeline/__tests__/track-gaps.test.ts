import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { toast } from "sonner";
import type { AudioElement, SceneTracks, TextElement, TimelineElement, TimelineTrack, VideoElement } from "@/timeline";
import type { TProject } from "@/project/types";
import type { ElementClipboardItem } from "@/clipboard/types";
import { audio, rect, scene, t, text, video } from "./compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { closeTrackGaps, gapAt, trackGaps } = await import("../track-gaps");
const { closeAllGaps, closeGapAt, closeGapAtPlayhead, closeMainStartGap } = await import("../close-gaps");
const { showMainStartHint } = await import("../main-start");
const { SplitElementsCommand } = await import("@/commands/timeline");
const { PasteCommand } = await import("@/commands/timeline/clipboard/paste");

const restore: Array<() => void> = [];
afterEach(() => {
	for (const undo of restore.splice(0)) undo();
	EditorCore.reset();
});
const toasts = () => {
	const info = spyOn(toast, "info").mockImplementation(() => "");
	restore.push(() => info.mockRestore());
	return info;
};

const s = (ticks: number) => Math.round(ticks / t(1) * 1000) / 1000;
const tracksOf = (tracks: SceneTracks): TimelineTrack[] => [...tracks.overlay, tracks.main, ...tracks.audio];
/** Each clip as [id, start] in seconds, track by track. */
const starts = (tracks: SceneTracks) => Object.fromEntries(tracksOf(tracks).map((track) => [track.id, track.elements.map((element) => [element.id, s(element.startTime)])]));

/** A voice clip's video with its sound taken out (Extract audio): the audio plays the same seconds of the same file. */
const separated = (of: VideoElement, id: string) =>
	({ ...audio(id, 0, 0), mediaId: of.mediaId, startTime: of.startTime, duration: of.duration, trimStart: of.trimStart }) as AudioElement;

function tracksWith({ main, overlay = [], sound = [], lockedMain = false }: {
	main: TimelineElement[]; overlay?: TimelineElement[]; sound?: TimelineElement[]; lockedMain?: boolean;
}): SceneTracks {
	return {
		overlay: [{ id: "t-over", name: "Text", type: "text", hidden: false, elements: overlay as TextElement[] }],
		main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, ...(lockedMain && { locked: true }), elements: main as VideoElement[] },
		audio: [{ id: "t-sound", name: "Sound", type: "audio", muted: false, elements: sound as AudioElement[] }],
	};
}

describe("gaps on a track", () => {
	test("are the empty times between its clips, not the time before the first one", () => {
		const track = tracksWith({ main: [video("a", 1, 2), video("c", 8, 1), video("b", 4, 2)] }).main;
		expect(trackGaps(track).map(({ from, to }) => [s(from), s(to)])).toEqual([[3, 4], [6, 8]]);
		expect(gapAt(track, t(5))).toBeNull();
		expect(gapAt(track, t(0.5))).toBeNull();
		expect(s(gapAt(track, t(7))!.from)).toBe(6);
		// Clips that overlap leave no gap where one still plays.
		expect(trackGaps(tracksWith({ main: [video("a", 0, 5), video("b", 2, 1), video("c", 6, 1)] }).main).map(({ from }) => s(from))).toEqual([5]);
	});

	test("closing one moves the clips after it back by its length; those before it stay", () => {
		const tracks = tracksWith({ main: [video("a", 0, 2), video("b", 3, 2), video("c", 6, 1)] });
		const closed = closeTrackGaps({ tracks, gaps: [gapAt(tracks.main, t(2.5))!] });
		expect(starts(closed.tracks)["t-main"]).toEqual([["a", 0], ["b", 2], ["c", 5]]);
		expect(closed.moved).toBe(2);
		const all = closeTrackGaps({ tracks, gaps: trackGaps(tracks.main) });
		expect(starts(all.tracks)["t-main"]).toEqual([["a", 0], ["b", 2], ["c", 4]]);
	});

	test("a locked clip stays, and the gap before it stays open; with one right after the gap nothing moves", () => {
		const tracks = tracksWith({ main: [video("a", 0, 2), video("b", 3, 2), { ...video("c", 6, 1), locked: true }, video("d", 8, 1)] });
		const closed = closeTrackGaps({ tracks, gaps: trackGaps(tracks.main) });
		// The gap after the locked clip closes too.
		expect(starts(closed.tracks)["t-main"]).toEqual([["a", 0], ["b", 2], ["c", 6], ["d", 7]]);
		const held = tracksWith({ main: [video("a", 0, 2), { ...video("b", 3, 2), locked: true }] });
		expect(closeTrackGaps({ tracks: held, gaps: trackGaps(held.main) }).moved).toBe(0);
		const lockedTrack = tracksWith({ main: [video("a", 0, 2), video("b", 3, 2)], lockedMain: true });
		expect(closeTrackGaps({ tracks: lockedTrack, gaps: trackGaps(lockedTrack.main) }).moved).toBe(0);
	});

	test("a caption follows its clip, the audio taken out of a moved video moves with it, and what else stayed is counted", () => {
		const b = video("b", 3, 2);
		const caption: TextElement = { ...text("cap", 3, 2), captionOf: "b", caption: { words: [{ text: "hi", start: 0.2, end: 0.6 }], approximate: false } };
		const tracks = tracksWith({
			main: [video("a", 0, 2), b],
			overlay: [text("title", 0, 1), caption, text("sticker", 4, 1)],
			sound: [audio("music", 0, 1), separated(b, "b-sound")],
		});
		const closed = closeTrackGaps({ tracks, gaps: trackGaps(tracks.main) });
		const now = starts(closed.tracks);
		expect(now["t-main"]).toEqual([["a", 0], ["b", 2]]);
		expect(now["t-over"]).toEqual([["title", 0], ["cap", 2], ["sticker", 4]]);
		expect(now["t-sound"]).toEqual([["music", 0], ["b-sound", 2]]);
		// b and its sound moved; the sticker, from the gap on, did not.
		expect([closed.moved, closed.stayed]).toEqual([2, 1]);
	});

	test("on another track, what a clip elsewhere places stays with that clip: captions, taken-out audio", () => {
		const a = video("a", 0, 2), b = video("b", 5, 2);
		const caption = (id: string, of: string, start: number): TextElement =>
			({ ...text(id, start, 2), captionOf: of, caption: { words: [{ text: id, start: 0.2, end: 0.6 }], approximate: false } });
		const tracks = tracksWith({
			main: [a, b],
			overlay: [caption("c1", "a", 0), caption("c2", "b", 5), text("note", 8, 1)],
			sound: [audio("music", 0, 4), separated(b, "b-sound"), audio("sfx", 9, 1)],
		});
		// Captions of clips on Main stay with them; a plain text after them still moves back.
		const overlay = closeTrackGaps({ tracks, gaps: trackGaps(tracks.overlay[0]) });
		expect(starts(overlay.tracks)["t-over"]).toEqual([["c1", 0], ["c2", 5], ["note", 7]]);
		// So does a transition part of a clip on Main (a dip into b).
		const dip = tracksWith({ main: [a, b], overlay: [text("title", 0, 1), { ...rect("dip", 4.5, 1), transitionOf: "b" } as never, text("end", 8, 1)] });
		expect(starts(closeTrackGaps({ tracks: dip, gaps: trackGaps(dip.overlay[0]) }).tracks)["t-over"]).toEqual([["title", 0], ["dip", 4.5], ["end", 5.5]]);
		// With only captions, nothing moves, and it says why.
		const captionsOnly = tracksWith({ main: [a, b], overlay: [caption("c1", "a", 0), caption("c2", "b", 5)] });
		expect(closeTrackGaps({ tracks: captionsOnly, gaps: trackGaps(captionsOnly.overlay[0]) })).toMatchObject({ moved: 0, held: "linked" });
		// The audio taken out of b stays under b; the sound after it moves back.
		const sound = closeTrackGaps({ tracks, gaps: trackGaps(tracks.audio[0]) });
		expect(starts(sound.tracks)["t-sound"]).toEqual([["music", 0], ["b-sound", 5], ["sfx", 7]]);
		expect(starts(sound.tracks)["t-main"]).toEqual([["a", 0], ["b", 5]]);
	});

	test("what stayed is what lay under a clip that moved: a long clip over the gap counts, one beside a locked clip does not", () => {
		const spanning = tracksWith({ main: [video("a", 0, 2), video("b", 3, 1)], overlay: [text("long", 0, 10)] });
		expect(closeTrackGaps({ tracks: spanning, gaps: trackGaps(spanning.main) }).stayed).toBe(1);
		const besideLocked = tracksWith({ main: [video("a", 0, 2), video("b", 3, 2), { ...video("l", 8, 1), locked: true }], overlay: [text("x", 8, 1)] });
		expect(closeTrackGaps({ tracks: besideLocked, gaps: trackGaps(besideLocked.main) }).stayed).toBe(0);
	});

	test("taken-out audio that would land on another clip on its track stays where it is", () => {
		const b = video("b", 3, 2);
		const tracks = tracksWith({ main: [video("a", 0, 2), b], sound: [audio("music", 1, 1.5), separated(b, "b-sound")] });
		const closed = closeTrackGaps({ tracks, gaps: trackGaps(tracks.main) });
		expect(starts(closed.tracks)["t-sound"]).toEqual([["music", 1], ["b-sound", 3]]);
		expect([closed.moved, closed.stayed]).toEqual([1, 1]);
	});
});

function editorWith(tracks: SceneTracks) {
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = [scene("main", tracks)];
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
const mainOf = (editor: ReturnType<typeof editorWith>) => starts(editor.scenes.getActiveScene().tracks)["t-main"];

describe("Close gap in the editor", () => {
	test("is one step in Undo, named after it, and says what stayed behind", () => {
		const info = toasts();
		const editor = editorWith(tracksWith({ main: [video("a", 0, 2), video("b", 3, 2), video("c", 6, 1)], overlay: [text("title", 4, 1)] }));
		expect(closeGapAt(editor, { trackId: "t-main", time: t(2.5) })).toBe(true);
		expect(mainOf(editor)).toEqual([["a", 0], ["b", 2], ["c", 5]]);
		expect(editor.command.getUndoLabel()).toBe("history.closeGap");
		expect(info.mock.calls.at(-1)?.[0]).toBe("Gap closed. 1 clip(s) on other tracks stayed where they were.");
		editor.command.undo();
		expect(mainOf(editor)).toEqual([["a", 0], ["b", 3], ["c", 6]]);
		expect(closeAllGaps(editor, { trackId: "t-main" })).toBe(true);
		expect(mainOf(editor)).toEqual([["a", 0], ["b", 2], ["c", 4]]);
		expect(editor.command.getUndoLabel()).toBe("history.closeGaps");
		// Not in a gap: nothing happens.
		expect(closeGapAt(editor, { trackId: "t-main", time: t(1) })).toBe(false);
	});

	test("a locked clip after the gap: nothing changes, and the person is told why", () => {
		const info = toasts();
		const editor = editorWith(tracksWith({ main: [video("a", 0, 2), { ...video("b", 3, 2), locked: true }] }));
		expect(closeGapAt(editor, { trackId: "t-main", time: t(2.5) })).toBe(false);
		expect(mainOf(editor)).toEqual([["a", 0], ["b", 3]]);
		expect(editor.command.canUndo()).toBe(false);
		expect(info.mock.calls.at(-1)?.[0]).toBe("The gap stays: the clip after it is locked.");
	});

	test("the shortcut closes the gap at the playhead on a selected clip's track, or else on Main", () => {
		const info = toasts();
		const editor = editorWith(tracksWith({ main: [video("a", 0, 2), video("b", 3, 2)], overlay: [text("x", 0, 1), text("y", 4, 1)] }));
		editor.playback.seek({ time: t(3.5) });
		editor.selection.setSelectedElements({ elements: [{ trackId: "t-over", elementId: "x" }] });
		expect(closeGapAtPlayhead(editor)).toBe(true);
		expect(starts(editor.scenes.getActiveScene().tracks)["t-over"]).toEqual([["x", 0], ["y", 1]]);
		expect(mainOf(editor)).toEqual([["a", 0], ["b", 3]]);
		editor.selection.clearSelection();
		editor.playback.seek({ time: t(2.5) });
		expect(closeGapAtPlayhead(editor)).toBe(true);
		expect(mainOf(editor)).toEqual([["a", 0], ["b", 2]]);
		expect(closeGapAtPlayhead(editor)).toBe(false);
		expect(info.mock.calls.at(-1)?.[0]).toBe("No gap at the playhead on the selected clip's track or the main track.");
	});

	test("the hint after trimming Main's first clip offers Close the gap, which closes the gap after that clip", () => {
		const info = toasts();
		const editor = editorWith(tracksWith({ main: [video("a", 0, 2), video("b", 3, 2), video("c", 6, 1)] }));
		showMainStartHint("trim", () => closeMainStartGap(editor));
		const options = info.mock.calls.at(-1)?.[1] as { action?: { label: string; onClick: () => void } };
		expect(options.action?.label).toBe("Close the gap");
		options.action?.onClick();
		expect(mainOf(editor)).toEqual([["a", 0], ["b", 2], ["c", 5]]);
		// A drag held at the start has no gap to close.
		showMainStartHint("move", () => closeMainStartGap(editor));
		expect((info.mock.calls.at(-1)?.[1] as { action?: unknown }).action).toBeUndefined();
	});
});

describe("ripple on Main (#1722)", () => {
	const rippling = (tracks: SceneTracks) => {
		const editor = editorWith(tracks);
		editor.command.rippleScope = "main";
		return editor;
	};
	const now = (editor: ReturnType<typeof editorWith>) => starts(editor.scenes.getActiveScene().tracks);
	const abc = () => [video("a", 0, 2), video("b", 2, 2), video("c", 4, 1)];
	const remove = (editor: ReturnType<typeof editorWith>, trackId: string, elementId: string) => editor.timeline.deleteElements({ elements: [{ trackId, elementId }] });

	test("deleting a clip there closes the gap in the same step; its captions and taken-out audio come along", () => {
		const info = toasts(), [a, b, c] = abc();
		const caption: TextElement = { ...text("cap", 4, 1), captionOf: "c", caption: { words: [{ text: "hi", start: 0.2, end: 0.6 }], approximate: false } };
		const editor = rippling(tracksWith({ main: [a, b, c], overlay: [caption], sound: [separated(c, "c-sound")] }));
		remove(editor, "t-main", "b");
		expect(now(editor)).toEqual({ "t-main": [["a", 0], ["c", 2]], "t-over": [["cap", 2]], "t-sound": [["c-sound", 2]] });
		expect(info).not.toHaveBeenCalled();
		editor.command.undo();
		expect(mainOf(editor)).toEqual([["a", 0], ["b", 2], ["c", 4]]);
		editor.command.redo();
		expect(now(editor)).toEqual({ "t-main": [["a", 0], ["c", 2]], "t-over": [["cap", 2]], "t-sound": [["c-sound", 2]] });
	});

	test("other tracks keep their gaps, and clips there that a moved clip leaves behind are counted", () => {
		const info = toasts();
		const editor = rippling(tracksWith({ main: abc(), overlay: [text("x", 0, 1), text("y", 1, 1), text("z", 4, 1)] }));
		remove(editor, "t-over", "x");
		expect(now(editor)["t-over"]).toEqual([["y", 1], ["z", 4]]);
		expect(info).not.toHaveBeenCalled();
		remove(editor, "t-main", "b");
		expect(now(editor)).toMatchObject({ "t-main": [["a", 0], ["c", 2]], "t-over": [["y", 1], ["z", 4]] });
		expect(info.mock.calls).toEqual([["Gap closed. 1 clip(s) on other tracks stayed where they were.", { id: "close-gap" }]]);
	});

	test("trimming either edge closes the gap, also while it is dragged; a rolled cut has none", () => {
		const editor = rippling(tracksWith({ main: abc() }));
		const trim = (elementId: string, patch: object) => ({ updates: [{ trackId: "t-main", elementId, patch }] });
		const start = trim("b", { startTime: t(3), duration: t(1), trimStart: t(1) });
		editor.timeline.previewElementUpdates(start);
		expect(starts(editor.timeline.getPreviewTracks()!)["t-main"]).toEqual([["a", 0], ["b", 2], ["c", 3]]);
		editor.timeline.discardPreview();
		editor.timeline.updateElements(start);
		expect(mainOf(editor)).toEqual([["a", 0], ["b", 2], ["c", 3]]);
		editor.timeline.updateElements(trim("a", { duration: t(1) }));
		expect(mainOf(editor)).toEqual([["a", 0], ["b", 1], ["c", 2]]);
		// The cut between b and c, half a second later.
		editor.timeline.updateElements({ updates: [...trim("b", { duration: t(1.5) }).updates, ...trim("c", { startTime: t(2.5), duration: t(0.5) }).updates] });
		expect(mainOf(editor)).toEqual([["a", 0], ["b", 1], ["c", 2.5]]);
	});

	test("a clip pasted after Main's end goes right at its end, with no note about clips under where it was put", () => {
		const info = toasts();
		const editor = rippling(tracksWith({ main: [video("a", 0, 2), video("c", 5, 1)], sound: [audio("song", 0, 60)] }));
		const paste = (at: number) => {
			const { id: _, ...element } = video("copy", 0, 1);
			const item = { trackId: "t-main", trackType: "video", layer: 0, element } as ElementClipboardItem;
			editor.command.execute({ command: new PasteCommand({ time: t(at), clipboardItems: [item] }) });
		};
		paste(40);
		expect(mainOf(editor).map(([, at]) => at)).toEqual([0, 5, 6]);
		expect(info).not.toHaveBeenCalled();
		// One step: Undo takes the copy away.
		editor.command.undo();
		expect(mainOf(editor)).toEqual([["a", 0], ["c", 5]]);
		// Into a gap Main already had, it stays where it was put.
		paste(3);
		const sorted = () => mainOf(editor).map(([, at]) => at as number).sort((a, b) => a - b);
		expect(sorted()).toEqual([0, 3, 5]);
		// An agent's keeps its time, as on the server.
		editor.command.asAgent(() => paste(20));
		expect(sorted()).toEqual([0, 3, 5, 20]);
	});

	test("a clip cut or deleted together with its caption: that caption's words, and the later captions, stay on their speech", () => {
		const caption = (id: string, start: number, of: string): TextElement => ({
			...text(id, start, 2), captionOf: of, params: { content: "one two" },
			caption: { words: [{ text: "one", start: 0.2, end: 0.8 }, { text: "two", start: 1.2, end: 1.8 }], approximate: false },
		});
		for (const scope of ["main", "all"] as const) {
			const tracks = tracksWith({ main: [video("a", 0, 10), video("b", 10, 4)], overlay: [caption("cap-a", 4, "a"), caption("cap-b", 11, "b")] });
			const editor = rippling(tracks);
			editor.command.rippleScope = scope;
			const both = [{ trackId: "t-main", elementId: "a" }, { trackId: "t-over", elementId: "cap-a" }];
			const captions = () => editor.scenes.getActiveScene().tracks.overlay[0].elements.map((each) => [each.params.content, s(each.startTime)]);
			// Q at 5 s: the first 5 s of the clip go, with the first word.
			editor.command.execute({ command: new SplitElementsCommand({ elements: both, splitTime: t(5), retainSide: "right" }) });
			expect(mainOf(editor).map(([, at]) => at)).toEqual([0, 5]);
			expect(captions()).toEqual([["two", 0], ["one two", 6]]);
			editor.command.undo();
			expect(editor.scenes.getActiveScene().tracks).toEqual(tracks);
			editor.timeline.deleteElements({ elements: both });
			expect(now(editor)).toMatchObject({ "t-main": [["b", 0]], "t-over": [["cap-b", 1]] });
			EditorCore.reset();
		}
	});

	test("what is pasted with a clip after Main's end goes to its end with it", () => {
		const editor = rippling(tracksWith({ main: [video("a", 0, 2)] }));
		const { id: _, ...clip } = video("copy", 0, 3);
		const { id: __, ...title } = text("title", 1, 1);
		editor.command.execute({ command: new PasteCommand({ time: t(40), clipboardItems: [
			{ trackId: "t-main", trackType: "video", layer: 0, element: clip } as ElementClipboardItem,
			{ trackId: "t-over", trackType: "text", layer: 1, element: title } as ElementClipboardItem,
		] }) });
		expect(mainOf(editor).map(([, at]) => at)).toEqual([0, 2]);
		expect(now(editor)["t-over"].map(([, at]) => at)).toEqual([3]);
		editor.command.undo();
		expect(now(editor)).toEqual({ "t-main": [["a", 0]], "t-over": [], "t-sound": [] });
	});

	test("what an agent does there leaves gaps, as on the server", () => {
		const editor = rippling(tracksWith({ main: abc() }));
		editor.command.asAgent(() => remove(editor, "t-main", "b"));
		expect(mainOf(editor)).toEqual([["a", 0], ["c", 4]]);
		editor.command.rippleScope = "all";
		editor.command.asAgent(() => remove(editor, "t-main", "a"));
		expect(mainOf(editor)).toEqual([["c", 2]]);
	});
});
