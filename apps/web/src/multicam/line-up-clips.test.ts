import { describe, expect, test } from "bun:test";
import { audio, fixture, t as ticks, text, video } from "@/timeline/__tests__/compound-fixtures";
import type { SceneTracks, TimelineElement, TimelineTrack } from "@/timeline";
import { chooseLineUp, type FoundPlace, isRecordingClip, placeLinedUp } from "./line-up-clips";
import { TICKS_PER_SECOND } from "@/wasm";

const fps = { numerator: 30, denominator: 1 };
const at = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND);

const [root] = fixture();
const main = (...elements: TimelineElement[]) => ({ ...root.tracks.main, elements }) as SceneTracks["main"];
const track = (id: string, type: "video" | "audio" | "text", ...elements: TimelineElement[]) => ({ id, name: id, type, muted: false, hidden: false, elements }) as TimelineTrack;
const tracksOf = (mainTrack: SceneTracks["main"], overlay: TimelineTrack[] = [], sounds: TimelineTrack[] = []): SceneTracks =>
	({ overlay: overlay as SceneTracks["overlay"], main: mainTrack, audio: sounds as SceneTracks["audio"] });

/** Lines up the clips with these names; places are by clip name, from the one that stays. */
function lineUp(tracks: SceneTracks, names: string[], places: Record<string, FoundPlace>, mute: string[] = []) {
	const all = [...tracks.overlay, tracks.main, ...tracks.audio].flatMap((each) => each.elements.map((element) => ({ trackId: each.id, elementId: element.id })));
	const choice = chooseLineUp({ tracks, refs: all.filter(({ elementId }) => names.includes(elementId)), fps, hasSound: (id) => !mute.includes(id) });
	if (!choice.anchor) return { choice, out: null, rows: choice.left.map(({ name, why }) => ({ name, by: 0, why })), starts: {} as Record<string, number[]> };
	let made = 0;
	const out = placeLinedUp({ tracks, choice: { ...choice, anchor: choice.anchor }, places: new Map(Object.entries(places).map(([id, place]) => [`media-${id}`, place])), fps, newId: () => `new-${++made}` });
	const starts = Object.fromEntries([...out.tracks.overlay, out.tracks.main, ...out.tracks.audio].flatMap((each) =>
		each.elements.map((element) => [element.id, [each.id, element.startTime / TICKS_PER_SECOND, element.trimStart / TICKS_PER_SECOND]])));
	return { choice, out, rows: out.rows.map(({ name, by, why, trimmed }) => ({ name, by, ...(why && { why }), ...(trimmed && { trimmed }) })), starts: starts as Record<string, [string, number, number]> };
}

test("the fixtures count in the editor's ticks", () => expect(ticks(1)).toBe(at(1) as typeof ticks extends (n: number) => infer R ? R : never));

describe("which recording stays", () => {
	const anchorOf = (tracks: SceneTracks, names: string[]) => lineUp(tracks, names, {}).choice.anchor?.name;
	test("the one Main starts with, else a locked one, else one on Main, else the longest", () => {
		expect(anchorOf(tracksOf(main(video("a", 0, 5)), [track("v", "video", { ...video("b", 0, 60), locked: true })]), ["a", "b"])).toBe("a");
		expect(anchorOf(tracksOf(main(video("x", 0, 2), video("a", 3, 5)), [track("v", "video", { ...video("b", 0, 60), locked: true })]), ["a", "b"])).toBe("b");
		expect(anchorOf(tracksOf(main(video("x", 0, 2), video("a", 3, 5)), [track("v", "video", video("b", 0, 60))]), ["a", "b"])).toBe("a");
		expect(anchorOf(tracksOf(main(video("x", 0, 2)), [track("v", "video", video("b", 0, 60))], [track("s", "audio", audio("c", 9, 70))]), ["b", "c"])).toBe("c");
	});
	test("those that cannot be compared are named with the reason", () => {
		const cutUp = [video("d", 0, 2), { ...video("d2", 2, 2), mediaId: "media-d", trimStart: ticks(5) }] as TimelineElement[];
		const tracks = tracksOf(main(video("a", 0, 5)), [
			track("v", "video", video("mute", 0, 4)), track("w", "video", { ...video("fast", 0, 4), retime: { rate: 2 } } as TimelineElement), track("x", "video", ...cutUp),
			track("y", "video", { ...video("held", 0, 4), locked: true }), track("z", "text", text("title", 0, 2)),
		]);
		const { rows } = lineUp(tracks, ["a", "mute", "fast", "d", "d2", "held", "title"], {}, ["media-mute"]);
		// The title is no recording. Only a and the locked one are left, and that cannot move.
		expect(rows).toEqual([{ name: "mute", by: 0, why: "no-sound" }, { name: "fast", by: 0, why: "speed" }, { name: "d", by: 0, why: "cut" }, { name: "held", by: 0, why: "locked" }]);
		expect(lineUp(tracks, ["a", "fast"], {}).choice.anchor).toBeNull();
	});
	test("transition parts, pictures and sounds of the library are none", () => {
		expect(isRecordingClip(audio("a", 0, 1))).toBe(true);
		expect(isRecordingClip({ ...audio("a", 0, 1), sourceType: "library" } as TimelineElement)).toBe(false);
		expect(isRecordingClip({ ...video("a", 0, 1), transitionOf: "b" } as TimelineElement)).toBe(false);
	});
});

describe("moving the others", () => {
	test("to where their file starts next to the one that stays, whatever was trimmed off, on whole frames", () => {
		const tracks = tracksOf(main({ ...video("a", 0, 60), trimStart: ticks(10) } as TimelineElement), [track("v", "video", { ...video("b", 1, 30), trimStart: ticks(4) } as TimelineElement)], [track("s", "audio", audio("c", 2, 30))]);
		const { rows, starts, out } = lineUp(tracks, ["a", "b", "c"], { b: { at: 12.51, drift: 0.05, agreement: 0.97 }, c: { at: 14.004 } });
		// a's file starts at -10 s, so b's does at 2.51 s: its clip, 4 s into it, at 6.51 s. From 1 s that is 165.3 frames.
		expect(starts).toEqual({ a: ["t-main", 0, 10], b: ["v", 6.5, 4], c: ["s", 4, 0] });
		expect(rows).toEqual([{ name: "b", by: 5.5 }, { name: "c", by: 2 }]);
		expect(out?.rows[0]).toMatchObject({ drift: 0.05, agreement: 0.97, clips: [{ trackId: "v", elementId: "b" }] });
		expect([out?.moved, out?.anchor.name]).toEqual([2, "a"]);
	});
	test("files dropped one after another on Main get tracks of their own above it", () => {
		const tracks = tracksOf(main(video("a", 0, 10), video("b", 10, 10), video("c", 20, 10)), [track("t", "text", text("title", 0, 2))]);
		const { starts, out } = lineUp(tracks, ["a", "b", "c"], { b: { at: 1 }, c: { at: 2 } });
		expect(starts).toMatchObject({ a: ["t-main", 0, 0], b: ["new-1", 1, 0], c: ["new-2", 2, 0] });
		expect(out?.tracks.overlay.map(({ id, type }) => [id, type])).toEqual([["t", "text"], ["new-2", "video"], ["new-1", "video"]]);
		expect(out?.rows[0].clips).toEqual([{ trackId: "new-1", elementId: "b" }]);
	});
	test("one with another clip in its way goes to a new track beside its own", () => {
		const tracks = tracksOf(main(video("a", 0, 10)), [track("v", "video", video("b", 8, 4), video("other", 2, 4))], [track("s", "audio", audio("c", 9, 4), audio("bed", 0, 5))]);
		const { starts, out } = lineUp(tracks, ["a", "b", "c"], { b: { at: 3 }, c: { at: 4 } });
		expect(starts).toMatchObject({ b: ["new-1", 3, 0], c: ["new-2", 4, 0], other: ["v", 2, 0], bed: ["s", 0, 0] });
		expect(out?.tracks.overlay.map(({ id }) => id)).toEqual(["new-1", "v"]);
		expect(out?.tracks.audio.map(({ id }) => id)).toEqual(["s", "new-2"]);
	});
	test("one that started before the timeline is trimmed there; one that had ended by then stays", () => {
		const tracks = tracksOf(main({ ...video("a", 0, 10), trimStart: ticks(5) } as TimelineElement), [track("v", "video", video("b", 3, 8))], [track("s", "audio", audio("c", 1, 2))]);
		const { rows, starts, out } = lineUp(tracks, ["a", "b", "c"], { b: { at: 3 }, c: { at: 1 } });
		expect(starts).toMatchObject({ b: ["v", 0, 2], c: ["s", 1, 0] });
		expect(rows).toEqual([{ name: "b", by: -5, trimmed: true }, { name: "c", by: 0, why: "outside" }]);
		expect(out?.tracks.overlay[0].elements[0]).toMatchObject({ id: "b", name: "b", duration: ticks(6) });
	});
	test("pieces that still lie as recorded move together, and the sound taken out of a video with it", () => {
		const parts = [video("b", 1, 3), { ...video("b2", 6, 3), mediaId: "media-b", trimStart: ticks(5) }] as TimelineElement[];
		const sound = { ...audio("b-sound", 1, 3), mediaId: "media-b" } as TimelineElement;
		const tracks = tracksOf(main(video("a", 0, 30)), [track("v", "video", ...parts)], [track("s", "audio", sound)]);
		const { starts } = lineUp(tracks, ["a", "b", "b2"], { b: { at: 4 } });
		expect(starts).toMatchObject({ b: ["v", 4, 0], b2: ["v", 9, 5], "b-sound": ["s", 4, 0] });
	});
	test("its captions come along", () => {
		const caption = { ...text("line", 2, 1), captionOf: "b", caption: { words: [{ text: "hi", start: 0, end: 1 }] } } as TimelineElement;
		const tracks = tracksOf(main(video("a", 0, 30)), [track("t", "text", caption)], [track("s", "audio", audio("b", 1, 5))]);
		expect(lineUp(tracks, ["a", "b"], { b: { at: 4 } }).starts.line).toEqual(["t", 5, 0]);
	});
	test("a weak match stays, and nothing changes when all are in place within half a frame", () => {
		const tracks = tracksOf(main(video("a", 0, 30)), [], [track("s", "audio", audio("b", 1, 5), audio("c", 10, 5))]);
		const { out, rows } = lineUp(tracks, ["a", "b", "c"], { b: { at: 1.01 }, c: null });
		expect(out?.tracks).toBe(tracks);
		expect([out?.moved, rows]).toEqual([0, [{ name: "b", by: 0 }, { name: "c", by: 0, why: "weak" }]]);
	});
});
