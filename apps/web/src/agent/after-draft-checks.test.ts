import { expect, test } from "bun:test";
import { createCanvas } from "@napi-rs/canvas";
import type { MediaAsset } from "@/media/types";
import { audio, scene, text, video } from "@/timeline/__tests__/compound-fixtures";
import type { TextElement, TimelineElement, TScene } from "@/timeline";
import { afterDraftChecks, changedPart, MAX_CHECK_LINES } from "./after-draft-checks";

const measure = createCanvas(1, 1).getContext("2d") as unknown as CanvasRenderingContext2D;
const canvas = { width: 640, height: 360 };
const assets = ["a", "b", "c"].map((id) => ({ id: `media-${id}`, name: id, type: "video", width: 640, height: 360 }) as MediaAsset);
const caption = (id: string, start: number, params: Record<string, number | string> = {}) =>
	({ ...text(id, start, 1), agentId: id, params: { content: "Hello there", fontSize: 6, ...params } }) as TextElement;

function timeline(main: TimelineElement[], texts: TimelineElement[] = []): TScene {
	return scene("main", {
		overlay: [{ id: "t-text", name: "Text", type: "text", hidden: false, elements: texts as TextElement[] }],
		main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: main as never },
		audio: [],
	});
}
const checks = (before: TScene, after: TScene) =>
	afterDraftChecks({ before: { root: before, scenes: [before] }, after: { root: after, scenes: [after] }, assets, canvas, fps: 30, measure });
const main = () => [video("a", 0, 4), video("b", 4, 4), video("c", 8, 4)];

test("a text set far too big, and one put at Y 5000, each come back with one line that names the fix; a good draft with none", () => {
	const before = timeline(main(), [caption("fine", 1)]);
	expect(checks(before, timeline(main(), [caption("fine", 1), caption("ok", 5, { content: "Nice" })]))).toEqual([]);
	const big = checks(before, timeline(main(), [caption("fine", 1), caption("big", 5, { fontSize: 60 })]));
	expect(big).toEqual([expect.stringMatching(/^Text "Hello there" \{agentId: "big"\} at 5 s goes outside the frame: set params\.fontSize [\d.]+, or keep it large and break the line in params\.content with \\n\.$/)]);
	// The size it names is one that fits, whatever font this machine measures with.
	const fits = Number(/fontSize ([\d.]+),/.exec(big[0])![1]);
	expect(checks(before, timeline(main(), [caption("fine", 1), caption("big", 5, { fontSize: fits })]))).toEqual([]);
	const low = checks(before, timeline(main(), [caption("fine", 1), caption("low", 5, { "transform.positionY": 5000 })]));
	expect(low).toHaveLength(1);
	expect(low[0]).toStartWith(`Text "Hello there" {agentId: "low"} at 5 s goes outside the frame`);
});

test("a wide caption in a tall frame is under the app's buttons in the middle, not above them, and the fix says what helps (L017)", () => {
	const tall = { width: 1080, height: 1920 };
	const filled = () => main().map((clip) => ({ ...clip, params: { "transform.scaleX": 3.2, "transform.scaleY": 3.2 } }) as TimelineElement);
	const at = (positionY: number) => {
		const before = timeline(filled());
		const after = timeline(filled(), [caption("wide", 1, { content: "i", fontSize: 1, "transform.positionX": 440, "transform.positionY": positionY })]);
		return afterDraftChecks({ before: { root: before, scenes: [before] }, after: { root: after, scenes: [after] }, assets, canvas: tall, fps: 30, measure });
	};
	expect(at(-470)).toEqual([]);
	expect(at(200)).toEqual([expect.stringContaining("sits where a phone app's buttons cover it: make it narrower")]);
	expect(at(650)).toEqual([expect.stringContaining("set params.transform.positionY smaller, to move it up")]);
});

test("text the draft did not change is not its finding, also when a cut before it moved it along", () => {
	const outside = caption("old", 9, { "transform.positionX": 700 });
	const before = timeline(main(), [outside]);
	expect(checks(before, timeline(main(), [outside, caption("ok", 2)]))).toEqual([]);
	const moved = { ...outside, startTime: outside.startTime - 120_000 * 2 } as TextElement;
	const cut = timeline([video("a", 0, 4), { ...video("b", 4, 2), duration: 120_000 * 2 } as never, { ...video("c", 6, 4) }], [moved]);
	const part = changedPart({ root: before, scenes: [before] }, { root: cut, scenes: [cut] });
	expect(part).toMatchObject({ from: 4, to: 10 });
	expect([...part!.tops]).toEqual(["b"]);
	expect(checks(before, cut)).toEqual([]);
});

test("a clip taken out of Main leaves a gap, answered with the cut that closes it", () => {
	const before = timeline(main());
	expect(checks(before, timeline([video("a", 0, 4), video("c", 8, 4)]))).toEqual([
		"Main is empty from 4 s to 8 s: cut {start: 4, end: 8} closes it.",
	]);
});

test("a gap on Main under a voice is not answered with the cut alone, which would take the voice out too (L088)", () => {
	const spoken = (clips: TimelineElement[]) => {
		const at = timeline(clips);
		return { ...at, tracks: { ...at.tracks, audio: [{ id: "t-voice", name: "Voice", type: "audio" as const, muted: false, elements: [audio("voice", 0, 12)] }] } };
	};
	const [line] = checks(spoken(main()), spoken([video("a", 0, 4), video("c", 8, 4)]));
	expect(line).toStartWith("Main is empty from 4 s to 8 s: put a picture there, or make the clip before it longer; cut {start: 4, end: 8} closes it too, but takes those seconds out of ");
	expect(line).toContain("voice");
});

test("clips taken off the end of Main under a longer song leave only sound there, answered with the trim", () => {
	const withSong = (clips: TimelineElement[]) => {
		const at = timeline(clips);
		return { ...at, tracks: { ...at.tracks, audio: [{ id: "t-song", name: "Song", type: "audio" as const, muted: false, elements: [audio("song", 0, 12)] }] } };
	};
	expect(checks(withSong(main()), withSong([video("a", 0, 4), video("b", 4, 4)]))).toEqual([
		"Only sound plays from 8 s to the end at 12 s: trim the sound clips that run past the picture, or put a clip there.",
	]);
});

test("three alike fold into one line, and more than five kinds of finding end with how many more", () => {
	const before = timeline(main());
	const many = timeline(main(), [1, 3, 5, 7].map((at) => caption(`c${at}`, at, { "transform.positionX": 700 })));
	expect(checks(before, many)).toEqual([
		`4 like this, the first: Text "Hello there" {agentId: "c1"} at 1 s goes outside the frame: set params.transform.positionX/Y nearer 0. All of them at once: match {track: "Text"}.`,
	]);
	// One that sits right on that track would be moved too, so it is not proposed.
	expect(checks(before, timeline(main(), [...[1, 3, 5, 7].map((at) => caption(`c${at}`, at, { "transform.positionX": 700 })), caption("fine", 9)]))[0]).not.toContain("at once");
	// Six lines, past the limit: two texts outside, a flash of one frame, a gap, two texts at the edge.
	const frame = 1 / 30;
	const busy = timeline([video("a", 0, 4), video("c", 8, 2), video("b", 10, frame), video("d", 10 + frame, 2 - frame)], [
		caption("x1", 1, { "transform.positionX": 700 }), caption("x2", 3, { "transform.positionX": 700 }),
		caption("e1", 9, { "transform.positionY": -165 }), caption("e2", 10.5, { "transform.positionY": -165 }),
	]);
	const lines = checks(before, busy);
	expect(lines).toHaveLength(MAX_CHECK_LINES);
	expect(lines.slice(0, 4).map((line) => line.split(":")[0])).toEqual([
		`Text "Hello there" {agentId`, `Text "Hello there" {agentId`, "A 1-frame flash at 10 s", "Main is empty from 4 s to 8 s",
	]);
	expect(lines[4]).toBe("2 more between 1 s and 12 s.");
});

test("a piece left with bars beside a clip of the same recording that fills the frame is told of, with the zoom that fills it", () => {
	const tall = { width: 360, height: 640 };
	const piece = (id: string, start: number, params = {}, mediaId = "media-a") => ({ ...video(id, start, 4), agentId: id, mediaId, params }) as TimelineElement;
	const fill = { "transform.scaleX": 3.2, "transform.scaleY": 3.2 };
	const look = (...clips: TimelineElement[]) => afterDraftChecks({ before: { root: timeline([]), scenes: [timeline([])] }, after: { root: timeline(clips), scenes: [timeline(clips)] }, assets, canvas: tall, fps: 30, measure });
	const told = look(piece("a", 0, fill), piece("a~after", 4));
	expect(told).toHaveLength(1);
	expect(told[0]).toStartWith(`The clip {agentId: "a~after"} at 4 s has bars around it`);
	expect(told[0]).toContain("face-follow it, or set params.transform.scaleX and scaleY 3.17");
	// All of them with bars, another recording, or one the person made small on purpose: as wanted.
	const bars = (lines: string[]) => lines.filter((line) => line.includes("bars around it"));
	expect(bars(look(piece("a", 0), piece("a~after", 4)))).toEqual([]);
	expect(bars(look(piece("a", 0, fill), piece("b", 4, {}, "media-b")))).toEqual([]);
	expect(bars(look(piece("a", 0, fill), piece("a~after", 4, { "transform.scaleX": 0.6, "transform.scaleY": 0.6 })))).toEqual([]);
});

test("a wide video put into a tall frame as it is, most of it empty, is told of with the ops that fill it (L030)", () => {
	const tall = { width: 360, height: 640 }, wide = { width: 640, height: 360 };
	const empty = { root: timeline([]), scenes: [timeline([])] };
	const piece = (id: string, start: number, params = {}) => ({ ...video(id, start, 4), agentId: id, mediaId: "media-a", params }) as TimelineElement;
	const look = (root: TScene, more = {}) => afterDraftChecks({ before: empty, after: { root, scenes: [root] }, assets, canvas: tall, fps: 30, measure, ...more });
	const told = look(timeline([piece("a", 0)]));
	expect(told).toHaveLength(1);
	expect(told[0]).toMatch(/^Only 3\d% of the tall frame is filled at 0 s, by the wide video \{agentId: "a"\}; the rest is empty bars: send \{"op":"face-follow","match":\{"agentId":"a"\},"seen":.*"at":2\}, seen being the nose in get_frames of 2 s\./);
	expect(told[0]).toContain("scaleX and scaleY 3.17");
	// Cut into pieces it is said once.
	expect(look(timeline([0, 4, 8, 12].map((at) => piece(`p${at}`, at))))).toHaveLength(1);
	// A dark box behind it only colors the bars.
	const box = { ...piece("box", 0, { "transform.scaleX": 2, "transform.scaleY": 2 }), type: "graphic", definitionId: "rectangle", mediaId: undefined } as never;
	expect(look(timeline([piece("a", 0)], [box]))).toEqual(told);
	// Made to fill it, over a blurred copy, in a wide frame, or two that share the frame: nothing to say.
	expect(look(timeline([piece("a", 0, { "transform.scaleX": 3.2, "transform.scaleY": 3.2 })]))).toEqual([]);
	expect(look(timeline([piece("a", 0)]), { background: { type: "blur", blurIntensity: 20 } })).toEqual([]);
	expect(look(timeline([piece("a", 0)]), { canvas: wide })).toEqual([]);
	const half = { "transform.scaleX": 1.6, "transform.scaleY": 1.6 };
	const shared = timeline([piece("game", 0, { ...half, "transform.positionY": -160 })], [piece("cam", 0, { ...half, "transform.positionY": 160 })]);
	expect(look(shared)).toEqual([]);
});

test("an icon as large as the frame is told of with the size that suits one, a small one is not (L034)", () => {
	const tall = { width: 1080, height: 1920 };
	const empty = timeline([]);
	const icon = (id: string, start: number, params = {}, more = {}) =>
		({ ...video(id, start, 2), type: "graphic", definitionId: "icon", mediaId: undefined, agentId: id, params, ...more }) as unknown as TimelineElement;
	const filled = { ...video("a", 0, 4), agentId: "talk", params: { "transform.scaleX": 3.2, "transform.scaleY": 3.2 } } as TimelineElement;
	const look = (...icons: TimelineElement[]) => {
		const root = timeline([filled], icons);
		return afterDraftChecks({ before: { root: empty, scenes: [empty] }, after: { root, scenes: [root] }, assets, canvas: tall, fps: 30, measure });
	};
	const size = (scale: number) => ({ "transform.scaleX": scale, "transform.scaleY": scale });
	expect(look(icon("cat", 1, size(0.9)))).toEqual([
		'The icon {agentId: "cat"} at 1 s is 90% as wide as the frame and covers what is behind it: set params.transform.scaleX and scaleY about 0.25, beside the face and clear of the captions.',
	]);
	// No size given is size 1; a shape is a panel, not an icon.
	expect(look(icon("cat", 1))[0]).toContain("is 100% as wide");
	expect(look(icon("cat", 1, size(0.3)))).toEqual([]);
	expect(look(icon("panel", 1, {}, { definitionId: "rectangle" }))).toEqual([]);
});

test("a tall video in which somebody talks without captions is told of until it has them (L033)", () => {
	const tall = { width: 1080, height: 1920 };
	const said = "so my printer broke on monday and the cat sat down on it until friday";
	const words = said.split(" ").map((text, i) => ({ text, start: i / 4, end: i / 4 + 0.2 }));
	const heard = assets.map((asset) => (asset.id === "media-a" ? { ...asset, hasAudio: true, words } : asset)) as MediaAsset[];
	const talk = (more = {}) => ({ ...video("a", 0, 4), agentId: "talk", params: { "transform.scaleX": 3.2, "transform.scaleY": 3.2 }, ...more }) as TimelineElement;
	const empty = timeline([]);
	const look = (root: TScene, more = {}) => afterDraftChecks({ before: { root: empty, scenes: [empty] }, after: { root, scenes: [root] }, assets: heard, canvas: tall, fps: 30, measure, ...more });
	const hook = caption("hook", 0, { content: "THE PRINTER", fontSize: 1.5 });
	expect(look(timeline([talk()], [hook]))).toEqual([
		'15 words are spoken in this tall video and no captions show them: send {"op":"captions","count":3} after the last cut. A talking short needs them also when nobody asked for them: many watch without sound. Skip them only if the person said no captions, or the recording already shows its words.',
	]);
	// Captioned, by the op or by texts put there by hand; a wide frame; a muted recording; one whose words nobody heard; a few words.
	expect(look(timeline([talk()], [{ ...hook, captionOf: "a" } as TextElement]))).toEqual([]);
	const byHand = [0, 1, 2, 3].map((at) => ({ ...caption(`t${at}`, at, { content: words.slice(at * 4, at * 4 + 4).map(({ text }) => text.toUpperCase()).join(" "), fontSize: 1.5 }) }));
	expect(look(timeline([talk()], byHand))).toEqual([]);
	expect(look(timeline([talk({ params: {} })]), { canvas })).toEqual([]);
	expect(look(timeline([talk({ isSourceAudioEnabled: false })]))).toEqual([]);
	expect(look(timeline([talk()]), { assets })).toEqual([]);
	expect(look(timeline([{ ...talk(), duration: 120_000 * 2 } as TimelineElement]))).toEqual([]);
});
