import { describe, expect, test } from "bun:test";
import { PRESET_PARAM } from "@/animation/presets";
import { audio, t, video } from "@/timeline/__tests__/compound-fixtures";
import type { SceneTracks, TimelineElement } from "@/timeline";
import { pictureMoment, pictureSpan } from "./still-picture";

const clip = (type: string, id: string, start: number, seconds: number, more: object = {}) =>
	({ ...video(id, start, seconds), type, mediaId: `media-${id}`, ...more }) as unknown as TimelineElement;
const tracks = (main: TimelineElement[], ...overlay: TimelineElement[][]) => ({
	main: { id: "main", name: "Main", type: "video", muted: false, hidden: false, elements: main },
	overlay: overlay.map((elements, index) => ({ id: `o${index}`, name: `o${index}`, type: "text", hidden: false, elements })),
	audio: [],
}) as unknown as SceneTracks;
const files = [{ id: "media-bg", file: new File([], "frame.png") }, { id: "media-move", file: new File([], "move.lottie") }, { id: "media-prop", file: new File([], "prop.glb") }];
const span = (from: number, to: number, moves = false) => ({ from: t(from), to: t(to), moves });

describe("a scene that can be saved as one picture", () => {
	test("pictures, text, graphics and effects over the same stretch; a clip shifted in time leaves the stretch where all show", () => {
		expect(pictureSpan(tracks([clip("image", "bg", 0, 5)], [clip("text", "title", 0, 5)], [clip("graphic", "bar", 0, 5, { definitionId: "rectangle" })], [clip("effect", "grain", 0, 5)]), files)).toEqual(span(0, 5));
		expect(pictureSpan(tracks([clip("image", "bg", 0, 5)], [clip("text", "title", 1, 3)]), files)).toEqual(span(1, 4));
		// Empty settings left by a removed keyframe are no movement.
		expect(pictureSpan(tracks([clip("image", "bg", 0, 5, { animations: {} })]), files)).toEqual(span(0, 5));
	});

	test("not with a video, a sound, a compound clip, a caption or a Lottie animation", () => {
		const bg = clip("image", "bg", 0, 5);
		expect(pictureSpan(tracks([video("cam", 0, 5)]), files)).toBeNull();
		expect(pictureSpan(tracks([bg], [clip("compound", "group", 0, 5)]), files)).toBeNull();
		expect(pictureSpan(tracks([bg], [clip("text", "words", 0, 5, { caption: { words: [] } })]), files)).toBeNull();
		expect(pictureSpan(tracks([clip("image", "move", 0, 5)]), files)).toBeNull();
		const music = { ...tracks([bg]), audio: [{ id: "a", name: "Music", type: "audio", muted: false, elements: [audio("song", 0, 5)] }] } as unknown as SceneTracks;
		expect(pictureSpan(music, files)).toBeNull();
	});

	test("keyframes, a way in or out, a drawing that draws itself and a 3D model that may play are movement", () => {
		const bg = clip("image", "bg", 0, 5);
		const with_ = (more: TimelineElement) => pictureSpan(tracks([bg], [more]), files);
		expect(with_(clip("text", "title", 0, 5, { animations: { opacity: { keys: [] } } }))).toEqual(span(0, 5, true));
		expect(with_(clip("text", "title", 0, 5, { params: { [PRESET_PARAM.in]: "fade" } }))).toEqual(span(0, 5, true));
		expect(with_(clip("graphic", "arrow", 0, 5, { definitionId: "hand-arrow" }))).toEqual(span(0, 5, true));
		expect(with_(clip("image", "prop", 0, 5, { params: {} }))).toEqual(span(0, 5, true));
		expect(with_(clip("image", "prop", 0, 5, { params: { modelAnimation: "still" } }))).toEqual(span(0, 5));
	});

	test("the moment saved is the playhead's, or one with every clip when it is elsewhere", () => {
		expect(pictureMoment(span(1, 5), t(2))).toBe(t(2));
		expect(pictureMoment(span(1, 5), t(0))).toBe(t(1));
		expect(pictureMoment(span(1, 5), t(5))).toBe(t(1));
		expect(pictureMoment(span(1, 5, true), t(0))).toBe(t(3));
	});

	test("not pictures one after another, nor an empty scene or one of effects only; hidden clips do not count", () => {
		expect(pictureSpan(tracks([clip("image", "bg", 0, 5), clip("image", "next", 5, 5)]), files)).toBeNull();
		expect(pictureSpan(tracks([]), files)).toBeNull();
		expect(pictureSpan(tracks([], [clip("effect", "grain", 0, 5)]), files)).toBeNull();
		expect(pictureSpan(tracks([clip("image", "bg", 0, 5)], [clip("compound", "old", 9, 5, { hidden: true })]), files)).toEqual(span(0, 5));
	});
});
