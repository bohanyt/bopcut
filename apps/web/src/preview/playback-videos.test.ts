import { expect, test } from "bun:test";
import { CompoundNode } from "@/services/renderer/nodes/compound-node";
import { RootNode } from "@/services/renderer/nodes/root-node";
import { VideoNode } from "@/services/renderer/nodes/video-node";
import { startingVideos } from "@/services/renderer/resolve";
import type { VideoCache } from "@/services/video-cache/service";
import { TICKS_PER_SECOND } from "@/wasm";
import { createPlaybackVideos } from "./playback-videos";

const t = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND);
const look = { transform: { scaleX: 1, scaleY: 1, position: { x: 0, y: 0 }, rotate: 0 }, opacity: 1, trimEnd: 0 };
const files = Object.fromEntries(["a", "b", "c"].map((name) => [name, new File([], `${name}.mp4`)]));
/** A clip of a file: on the timeline from `start` to `end`, showing the file from `from` on. */
const clip = (name: string, start: number, end: number, from = 0) => new VideoNode({
	...look, mediaId: name, file: files[name], url: "", timeOffset: t(start), duration: t(end - start), trimStart: t(from),
});
const tree = (...clips: (VideoNode | CompoundNode)[]) => clips.reduce((root, node) => root.add(node), new RootNode({ duration: t(60) }));
const starts = (root: RootNode, time: number, until: number) => startingVideos(root, t(time), t(until)).map(({ at, file, seconds }) => [at / t(1), file.name, seconds]);

test("the videos of the next cuts, in order, also inside a compound clip", () => {
	const root = tree(clip("a", 0, 10), clip("b", 10, 12, 30), clip("a", 12, 20, 50), clip("c", 5, 40));
	expect(starts(root, 6, 13)).toEqual([[10, "b.mp4", 30], [12, "a.mp4", 50]]);
	expect(starts(root, 10, 12)).toEqual([[12, "a.mp4", 50]]);
	// The compound clip shows its content from 4 s on: the cut at 6 s inside comes at 12 s.
	const nested = new CompoundNode({ ...look, content: tree(clip("a", 0, 6), clip("b", 6, 20, 3)), timeOffset: t(10), duration: t(5), trimStart: t(4) });
	expect(starts(tree(clip("c", 0, 10), nested), 9, 20)).toEqual([[10, "a.mp4", 4], [12, "b.mp4", 3]]);
});

test("a clip that was split and goes on needs nothing new; the same file from another moment does", () => {
	expect(starts(tree(clip("a", 0, 10, 2), clip("a", 10, 20, 12)), 9, 12)).toEqual([]);
	expect(starts(tree(clip("a", 0, 10, 2), clip("a", 10, 20, 13)), 9, 12)).toEqual([[10, "a.mp4", 13]]);
});

/** A cache that only notes what is asked for, with `open` to say which files are. */
function fake({ refuses = false } = {}) {
	const open = new Set<string>();
	const asked: (readonly [string, number])[][] = [];
	const cache = {
		isOpenAt: (file: File, time: number) => open.has(file.name) || open.has(`${file.name} ${time}`),
		opensAhead: () => !refuses,
		readAhead: (wanted: { file: File; time: number }[]) => void asked.push(wanted.map(({ file, time }) => [file.name, time])),
	} as unknown as VideoCache;
	const ready = new Map(Object.entries(files).map(([id, file]) => [id, { file, id }]));
	return { open, asked, ready, videos: createPlaybackVideos(() => cache) };
}

test("the next cut is opened two seconds before it, and looked up twice a second", () => {
	const { asked, videos } = fake();
	const root = tree(clip("a", 0, 3), clip("b", 3, 8, 20), clip("c", 8, 20));
	const play = (from: number, to: number, rate = 1) => { for (let time = from; time <= to + 1e-6; time += 0.1) videos.drawn({ tree: root, time: t(time), rate }); };
	play(0, 0.9);
	expect(asked).toEqual([[], []]);
	play(1, 2.9);
	expect(asked.slice(2)).toEqual([[["b.mp4", 20]], [["b.mp4", 20]], [["b.mp4", 20]], [["b.mp4", 20]]]);
	play(3, 3.4);
	// Past the cut it is the clip that plays.
	expect(asked.slice(6)).toEqual([[]]);
	videos.stop();
	expect(asked).toHaveLength(7);
	play(6.5, 6.5);
	videos.stop();
	expect(asked.slice(7)).toEqual([[["c.mp4", 0]], []]);
	// Twice as fast, twice as far ahead.
	play(4.5, 4.5, 2);
	expect(asked.at(-1)).toEqual([["c.mp4", 0]]);
});

test("a switched angle shows its small preview until the recording is open, which then stays for the frame that uses it", () => {
	const { open, asked, ready, videos } = fake();
	open.add("a.mp4");
	const before = tree(clip("a", 0, 20));
	const after = tree(clip("a", 0, 5), clip("b", 5, 20, 5));
	const frame = (root: RootNode, time: number, rate = 1) => [...(videos.missing({ tree: root, time: t(time), rate, ready }) ?? new Map()).keys()];
	expect(frame(before, 4.9)).toEqual([]);
	videos.drawn({ tree: before, time: t(4.9), rate: 1 });
	expect(frame(after, 5)).toEqual(["b"]);
	expect(asked.at(-1)).toEqual([["b.mp4", 5.25]]);
	expect(frame(after, 5.1)).toEqual(["b"]);
	expect(asked).toHaveLength(2);
	open.add("b.mp4");
	expect(frame(after, 5.3)).toEqual([]);
	// Not let go before that frame is drawn.
	expect(asked).toHaveLength(2);
	videos.drawn({ tree: after, time: t(5.3), rate: 1 });
	expect(asked.at(-1)).toEqual([]);
});

test("one that opened too late is opened again, further on", () => {
	const { asked, ready, videos } = fake();
	const root = tree(clip("a", 0, 20));
	const play = (...times: number[]) => { for (const time of times) videos.missing({ tree: root, time: t(time), rate: 1, ready }); };
	play(0, 0.5, 0.7, 0.8, 1.2);
	expect(asked).toEqual([[["a.mp4", 0.25]], [["a.mp4", 1.3]]]);
	// Playback was moved, on and back: no later than it already was.
	play(10, 10.1, 3, 3.1);
	expect(asked.slice(2)).toEqual([[["a.mp4", 10.5]], [["a.mp4", 3.5]]]);
});

test("how far on the next one is opened follows how long the last one took", () => {
	const { open, asked, ready, videos } = fake();
	const root = tree(clip("a", 0, 20));
	const play = (...times: number[]) => { for (const time of times) videos.missing({ tree: root, time: t(time), rate: 1, ready }); };
	play(0, 1);
	open.add("a.mp4 1.5");
	// Ready 0.4 s after it was asked for.
	play(1.2, 1.4, 10);
	open.add("a.mp4 10.4");
	play(10.1, 15);
	expect(asked).toEqual([[["a.mp4", 0.25]], [["a.mp4", 1.5]], [["a.mp4", 10.4]], [["a.mp4", 15.25]]]);
});

test("two clips of one file are drawn from the same one of the two, and both stay open until they can be drawn", () => {
	const { open, asked, ready, videos } = fake();
	const root = tree(clip("a", 0, 20), clip("a", 0, 20, 30));
	const frame = (time: number) => videos.missing({ tree: root, time: t(time), rate: 1, ready })?.size;
	expect(frame(1)).toBe(1);
	expect(asked).toEqual([[["a.mp4", 1.25], ["a.mp4", 31.25]]]);
	open.add("a.mp4 1.3");
	expect(frame(1.3)).toBe(1);
	videos.drawn({ tree: root, time: t(1.3), rate: 1 });
	expect(asked.at(-1)).toEqual([["a.mp4", 1.25], ["a.mp4", 31.25]]);
	open.add("a.mp4");
	expect(frame(1.4)).toBeUndefined();
});

test("played so fast that each frame is a seek, a clip comes from its small preview", () => {
	const { asked, ready, videos } = fake();
	const fast = new VideoNode({ ...look, mediaId: "a", file: files.a, url: "", timeOffset: 0, duration: t(10), trimStart: 0, retime: { rate: 5 } });
	expect(videos.missing({ tree: tree(fast), time: t(2), rate: 8, ready })?.size).toBe(1);
	expect(asked).toEqual([]);
});

test("backwards every frame comes from the small preview; without previews or a decoder to spare the recordings are read as before", () => {
	const root = tree(clip("a", 0, 20));
	const back = fake();
	expect(back.videos.missing({ tree: root, time: t(9), rate: -1, ready: back.ready })?.size).toBe(1);
	expect(back.asked).toEqual([]);
	expect(back.videos.missing({ tree: root, time: t(9), rate: 1, ready: new Map() })).toBeUndefined();
	const phone = fake({ refuses: true });
	expect(phone.videos.missing({ tree: root, time: t(9), rate: 1, ready: phone.ready })).toBeUndefined();
});
