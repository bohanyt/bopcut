import { describe, expect, test } from "bun:test";
import type { ImageElement, SceneTracks, TScene, TimelineElement, UploadAudioElement, VideoElement } from "@/timeline";
import { hasUnlockedClip, relinkKind, replaceClipMedia, replaceMediaInScenes, replaceMediaMismatch, usedMediaKind } from "@/timeline/replace-media";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const s = (ticks: number) => Math.round((ticks / TICKS_PER_SECOND) * 1000) / 1000;
const fps = { numerator: 30, denominator: 1 };

/** A 10 s file, trimmed to play 2–6 s, at 3 s on the timeline. */
const video = (id: string, extra: Partial<VideoElement> = {}) => ({
	id, type: "video", mediaId: "old", name: id, startTime: T(3), duration: T(4), trimStart: T(2), trimEnd: T(4), sourceDuration: T(10),
	params: { opacity: 0.5 }, effects: [{ id: "fx", type: "blur", params: {} }], animations: { opacity: { keys: [] } }, ...extra,
}) as unknown as VideoElement;
const image = (id: string, extra: Partial<ImageElement> = {}) => ({
	id, type: "image", mediaId: "old", name: id, startTime: T(0), duration: T(5), trimStart: T(0), trimEnd: T(0), params: {}, ...extra,
}) as unknown as ImageElement;
const timing = (element: TimelineElement) => [s(element.startTime), s(element.duration), s(element.trimStart), s(element.trimEnd), s(element.sourceDuration ?? 0)];

describe("replacing the file of a clip", () => {
	test("a long enough file plays the same part: place, length, trim, settings, effects and keys stay", () => {
		const { element, fit } = replaceClipMedia(video("A"), { id: "new", type: "video", duration: 12 }, { fps });
		expect(fit).toBe("kept");
		expect(element.mediaId).toBe("new");
		expect(timing(element)).toEqual([3, 4, 2, 6, 12]);
		expect(element.params).toEqual({ opacity: 0.5 });
		expect(element.effects).toEqual(video("A").effects);
		expect(element.animations).toEqual(video("A").animations);
	});

	test("a file too short for the trim moves the trim back and keeps the length", () => {
		const { element, fit } = replaceClipMedia(video("A"), { id: "new", type: "video", duration: 5 }, { fps });
		expect(fit).toBe("moved-trim");
		expect(timing(element)).toEqual([3, 4, 1, 0, 5]);
	});

	test("a file shorter than the clip shortens it, on a whole frame, from the same start", () => {
		const { element, fit } = replaceClipMedia(video("A"), { id: "new", type: "video", duration: 2.51 }, { fps });
		expect(fit).toBe("shortened");
		expect(s(element.startTime)).toBe(3);
		expect(s(element.trimStart)).toBe(0);
		// 2.51 s floors to 75 frames at 30 fps: 2.5 s, and the rest of the file is the trimmed end.
		expect(s(element.duration)).toBe(2.5);
		expect(s(element.trimEnd)).toBe(0.01);
		expect(s(element.sourceDuration!)).toBe(2.51);
	});

	test("a sped-up clip covers more source: the same part plays when it fits, and a short file shortens it by the speed", () => {
		// At 2x the 4 s clip plays 8 s of source, from 1 s.
		const fast = video("A", { retime: { rate: 2 }, trimStart: T(1), trimEnd: T(1), sourceDuration: T(10) });
		expect(timing(replaceClipMedia(fast, { id: "new", type: "video", duration: 9 }, { fps }).element)).toEqual([3, 4, 1, 0, 9]);
		const short = replaceClipMedia(fast, { id: "new", type: "video", duration: 6 }, { fps });
		expect(short.fit).toBe("shortened");
		expect(timing(short.element)).toEqual([3, 3, 0, 0, 6]);
	});

	test("images and 3D models have no length: only the file changes", () => {
		const { element, fit } = replaceClipMedia(image("I"), { id: "model", type: "model" });
		expect(fit).toBe("kept");
		expect(element.mediaId).toBe("model");
		expect(timing(element)).toEqual([0, 5, 0, 0, 0]);
	});

	test("the new file must suit the clip", () => {
		expect(replaceMediaMismatch(video("A"), { type: "image" })).toContain("a video clip needs a video file");
		expect(replaceMediaMismatch(image("I"), { type: "video" })).toContain("an image clip needs an image or 3D model file");
		const audio = { ...video("S"), type: "audio", sourceType: "upload" } as unknown as UploadAudioElement;
		expect(replaceMediaMismatch(audio, { type: "video" })).toBeNull();
		expect(replaceMediaMismatch(audio, { type: "image" })).toContain("an audio clip needs");
		expect(() => replaceClipMedia(video("A"), { id: "x", type: "audio", duration: 9 })).toThrow("a video clip needs a video file, not an audio");
	});
});

describe("replacing a file in every clip", () => {
	const scene = (id: string, main: TimelineElement[], overlay: TimelineElement[] = [], locked = false): TScene => ({
		id, name: id, isMain: id === "root", bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
		tracks: {
			main: { id: `${id}-main`, name: "Main", type: "video", muted: false, hidden: false, elements: main },
			overlay: [{ id: `${id}-over`, name: "Over", type: "video", muted: false, hidden: false, locked, elements: overlay }],
			audio: [],
		} as unknown as SceneTracks,
	}) as TScene;

	test("reaches compound content, leaves other files and locked clips alone, and keeps untouched scenes as they were", () => {
		const other = video("other", { mediaId: "else" });
		const scenes = [
			scene("root", [video("A"), other]),
			scene("inside", [video("B")], [video("C")], true),
			scene("unrelated", [other]),
		];
		const { scenes: next, outcome } = replaceMediaInScenes({ scenes, fromId: "old", media: { id: "new", type: "video", duration: 3 }, fps });
		expect(outcome.replaced).toEqual([
			{ sceneId: "root", elementId: "A", fit: "shortened" },
			{ sceneId: "inside", elementId: "B", fit: "shortened" },
		]);
		expect(outcome.locked).toBe(1);
		const mediaIds = (sceneIndex: number) => [next[sceneIndex].tracks.main, ...next[sceneIndex].tracks.overlay]
			.flatMap((track) => track.elements.map((element) => [element.id, (element as VideoElement).mediaId]));
		expect(mediaIds(0)).toEqual([["A", "new"], ["other", "else"]]);
		expect(mediaIds(1)).toEqual([["B", "new"], ["C", "old"]]);
		expect(next[2]).toBe(scenes[2]);
		expect(next[0].tracks.main.elements[1]).toBe(other);
	});

	test("a clip the file cannot serve throws, or with skipMismatched stays as it was and is counted (#1432)", () => {
		const sound = { ...video("S"), type: "audio", sourceType: "upload" } as unknown as TimelineElement;
		const scenes = [scene("root", [video("A")], [sound])];
		const silent = { id: "new", type: "video", duration: 20, hasAudio: false } as const;
		expect(() => replaceMediaInScenes({ scenes, fromId: "old", media: silent })).toThrow("an audio clip needs sound");
		const { scenes: next, outcome } = replaceMediaInScenes({ scenes, fromId: "old", media: silent, skipMismatched: true });
		expect(outcome.replaced.map(({ elementId }) => elementId)).toEqual(["A"]);
		expect(outcome.mismatched).toBe(1);
		expect(outcome.mismatch).toContain("an audio clip needs sound");
		expect((next[0].tracks.overlay[0].elements[0] as VideoElement).mediaId).toBe("old");
		const fine = replaceMediaInScenes({ scenes, fromId: "old", media: { ...silent, hasAudio: true }, skipMismatched: true }).outcome;
		expect(fine).toMatchObject({ mismatched: 0, mismatch: null });
		expect(fine.replaced).toHaveLength(2);
	});

	test("a relink asks for a video when a video clip uses the file, else the clip's own kind (#1432)", () => {
		const sound = { ...video("S", { mediaId: "voice" }), type: "audio", sourceType: "upload" } as unknown as TimelineElement;
		const scenes = [scene("root", [sound]), scene("inside", [video("A")])];
		expect(relinkKind({ scenes, id: "old", kind: "audio" })).toBe("video");
		expect(relinkKind({ scenes, id: "voice", kind: "audio" })).toBe("audio");
		// From the bin, where only the clips tell the kind: none shows it, nothing to relink.
		expect(usedMediaKind({ scenes, id: "old" })).toBe("video");
		expect(usedMediaKind({ scenes, id: "voice" })).toBe("audio");
		expect(usedMediaKind({ scenes, id: "nobody" })).toBeNull();
		// A video clip anywhere wins over a sound or picture clip found first.
		const both = [scene("root", [{ ...video("S"), type: "audio", sourceType: "upload" } as unknown as TimelineElement, image("P")]), scene("inside", [video("V")])];
		expect(usedMediaKind({ scenes: both, id: "old" })).toBe("video");
		expect(usedMediaKind({ scenes: [scene("root", [image("P")])], id: "old" })).toBe("image");
		// Only clips that show a file of the project count (not library sound that happens to carry the id).
		const library = { ...video("L"), type: "audio", sourceType: "library" } as unknown as TimelineElement;
		expect(usedMediaKind({ scenes: [scene("root", [library])], id: "old" })).toBeNull();
		// A relink can change only clips that are not locked, themselves or by their track.
		expect(hasUnlockedClip({ scenes: [scene("root", [video("A")])], id: "old" })).toBe(true);
		expect(hasUnlockedClip({ scenes: [scene("root", [video("A", { locked: true })])], id: "old" })).toBe(false);
		expect(hasUnlockedClip({ scenes: [scene("root", [], [video("A")], true)], id: "old" })).toBe(false);
		expect(hasUnlockedClip({ scenes: [scene("root", [video("A", { locked: true })]), scene("inside", [], [video("B")])], id: "old" })).toBe(true);
		expect(hasUnlockedClip({ scenes: [scene("root", [video("A")])], id: "nobody" })).toBe(false);
		expect(hasUnlockedClip({ scenes: [scene("root", [library])], id: "old" })).toBe(false);
	});

	test("only the listed clips, when given", () => {
		const scenes = [scene("root", [video("A"), video("B")])];
		const { scenes: next, outcome } = replaceMediaInScenes({ scenes, fromId: "old", media: { id: "new", type: "video", duration: 20 }, clips: ["B"] });
		expect(outcome.replaced.map(({ elementId }) => elementId)).toEqual(["B"]);
		expect(next[0].tracks.main.elements.map((element) => (element as VideoElement).mediaId)).toEqual(["old", "new"]);
	});
});
