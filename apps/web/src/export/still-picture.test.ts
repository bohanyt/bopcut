import { describe, expect, test } from "bun:test";
import { audio, t, video } from "@/timeline/__tests__/compound-fixtures";
import type { SceneTracks, TimelineElement } from "@/timeline";
import { stillSpan } from "./still-picture";

const clip = (type: string, id: string, start: number, seconds: number, more: object = {}) =>
	({ ...video(id, start, seconds), type, mediaId: `media-${id}`, ...more }) as unknown as TimelineElement;
const tracks = (main: TimelineElement[], ...overlay: TimelineElement[][]) => ({
	main: { id: "main", name: "Main", type: "video", muted: false, hidden: false, elements: main },
	overlay: overlay.map((elements, index) => ({ id: `o${index}`, name: `o${index}`, type: "text", hidden: false, elements })),
	audio: [],
}) as unknown as SceneTracks;
const files = [{ id: "media-bg", file: new File([], "frame.png") }, { id: "media-move", file: new File([], "move.lottie") }];
const span = (from: number, to: number) => ({ from: t(from), to: t(to) });

describe("a scene that is one still picture", () => {
	test("pictures, text, graphics and effects over the same stretch; a clip shifted in time leaves the stretch where all show", () => {
		expect(stillSpan(tracks([clip("image", "bg", 0, 5)], [clip("text", "title", 0, 5)], [clip("graphic", "bar", 0, 5)], [clip("effect", "grain", 0, 5)]), files)).toEqual(span(0, 5));
		expect(stillSpan(tracks([clip("image", "bg", 0, 5)], [clip("text", "title", 1, 3)]), files)).toEqual(span(1, 4));
		// Empty settings left by a removed keyframe are no movement.
		expect(stillSpan(tracks([clip("image", "bg", 0, 5, { animations: {} })]), files)).toEqual(span(0, 5));
	});

	test("not with a video, a sound, a compound clip, a caption, a Lottie animation or anything that moves", () => {
		const bg = clip("image", "bg", 0, 5);
		expect(stillSpan(tracks([video("cam", 0, 5)]), files)).toBeNull();
		expect(stillSpan(tracks([bg], [clip("compound", "group", 0, 5)]), files)).toBeNull();
		expect(stillSpan(tracks([bg], [clip("text", "words", 0, 5, { caption: { words: [] } })]), files)).toBeNull();
		expect(stillSpan(tracks([clip("image", "move", 0, 5)]), files)).toBeNull();
		expect(stillSpan(tracks([bg], [clip("text", "title", 0, 5, { animations: { opacity: { keys: [] } } })]), files)).toBeNull();
		const music = { ...tracks([bg]), audio: [{ id: "a", name: "Music", type: "audio", muted: false, elements: [audio("song", 0, 5)] }] } as unknown as SceneTracks;
		expect(stillSpan(music, files)).toBeNull();
	});

	test("not pictures one after another, nor an empty scene or one of effects only; hidden clips do not count", () => {
		expect(stillSpan(tracks([clip("image", "bg", 0, 5), clip("image", "next", 5, 5)]), files)).toBeNull();
		expect(stillSpan(tracks([]), files)).toBeNull();
		expect(stillSpan(tracks([], [clip("effect", "grain", 0, 5)]), files)).toBeNull();
		expect(stillSpan(tracks([clip("image", "bg", 0, 5)], [clip("compound", "old", 9, 5, { hidden: true })]), files)).toEqual(span(0, 5));
	});
});
