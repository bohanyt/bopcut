import { describe, expect, test } from "bun:test";
import type { SceneTracks, VideoElement } from "@/timeline";
import { TICKS_PER_SECOND, type MediaTime } from "@/wasm";
import { clipFrames, cutTimes, findSceneCuts, sceneCutsOfClip, sceneSignalBuilder, splitClipAtTimes } from "../scene-cuts";

const W = 48, H = 27;
const FPS = { numerator: 30, denominator: 1 };

/** A shot's picture: stripes and a soft blob, `look` picking the shot, `x` sliding it sideways (a pan). */
function picture(look: number, x: number, { brightness = 0, noise = 1 }: { brightness?: number; noise?: number } = {}): Uint8Array {
	const data = new Uint8Array(W * H);
	let seed = (look * 7919 + Math.round(x) * 104729) >>> 0;
	for (let row = 0; row < H; row++) {
		for (let col = 0; col < W; col++) {
			seed = (seed * 1664525 + 1013904223) >>> 0;
			const stripes = 60 * Math.sin((col + x) * (0.25 + 0.1 * look) + look * 1.7) * Math.cos(row * (0.2 + 0.05 * look) + look);
			const blob = 50 * Math.exp(-(((col - 10 - 6 * look) ** 2) + (row - 6 - 3 * look) ** 2) / 60);
			data[row * W + col] = Math.max(0, Math.min(255, 110 + stripes + blob + brightness + noise * ((seed / 2 ** 32) * 2 - 1)));
		}
	}
	return data;
}

function signalOf(frames: Uint8Array[]) {
	const builder = sceneSignalBuilder();
	for (const frame of frames) builder.add(frame, W, H);
	return builder.done();
}

const cutsOf = (frames: Uint8Array[], { sensitivity = 50, shortest = 0.5 } = {}) =>
	findSceneCuts(signalOf(frames), { sensitivity, shortestFrames: shortest * 30, settleFrames: 0.25 * 30 });

/** `length` frames of shot `look`, drifting `speed` pixels a frame from `from`. */
const shot = (look: number, length: number, speed = 0.3, from = 0, options?: { brightness?: number; noise?: number }) =>
	Array.from({ length }, (_, i) => picture(look, from + i * speed, options));

describe("finding shot changes", () => {
	test("a cut between two shots is found on its first frame, and nothing else", () => {
		expect(cutsOf([...shot(0, 60), ...shot(1, 60), ...shot(2, 45)])).toEqual([60, 120]);
	});

	test("a fast pan is not taken for cuts: each frame changes as much as the ones around it", () => {
		const pan = shot(0, 90, 5);
		const signal = signalOf(pan);
		// The pan changes every frame by more than a cut needs at the default sensitivity...
		expect(signal.changes[40]).toBeGreaterThan(17);
		expect(cutsOf(pan)).toEqual([]);
		// ...and a cut between two shots that pan more slowly still shows.
		expect(cutsOf([...shot(0, 60, 1), ...shot(3, 60, 1)])).toEqual([60]);
	});

	test("a source at half the project's frame rate: its repeated frames do not make a pan's frames look like cuts", () => {
		// Each source frame shows on two project frames, so every other change is exactly 0.
		const twice = (frames: Uint8Array[]) => frames.flatMap((frame) => [frame, frame]);
		const pan = twice(shot(0, 45, 3));
		expect(cutsOf(pan, { sensitivity: 100, shortest: 0.1 })).toEqual([]);
		expect(cutsOf(twice([...shot(0, 30, 1), ...shot(3, 30, 1)]), { sensitivity: 100 })).toEqual([60]);
	});

	test("a flash that goes back to the same picture is not a cut", () => {
		const frames = shot(0, 90);
		const white = new Uint8Array(W * H).fill(250);
		frames[40] = white;
		frames[41] = white;
		expect(cutsOf(frames)).toEqual([]);
	});

	test("a cut to black before the next shot fades in is a cut, though the fade passes the old shot's brightness", () => {
		const black = new Uint8Array(W * H);
		const fadeIn = shot(1, 12).map((frame, i) => Uint8Array.from(frame, (value) => Math.round(value * (i + 1) / 12)));
		expect(cutsOf([...shot(0, 60, 0.3, 0, { brightness: -60 }), black, black, ...fadeIn, ...shot(1, 50, 0.3, 3.6)])).toEqual([60]);
	});

	test("no shot is shorter than the shortest shot: of two cuts too close, the bigger change stays", () => {
		const frames = [...shot(0, 60), ...shot(1, 5), ...shot(2, 60)];
		const signal = signalOf(frames);
		const bigger = signal.changes[60] >= signal.changes[65] ? 60 : 65;
		expect(cutsOf(frames)).toEqual([bigger]);
		expect(cutsOf(frames, { shortest: 0.1 })).toEqual([60, 65]);
		// Nor at either end of the clip.
		expect(cutsOf([...shot(0, 8), ...shot(1, 80)])).toEqual([]);
	});

	test("sensitivity: a faint change of light shows only when it is raised", () => {
		const frames = [...shot(0, 60, 0), ...shot(0, 60, 0, 0, { brightness: 8 })];
		expect(cutsOf(frames, { sensitivity: 50 })).toEqual([]);
		expect(cutsOf(frames, { sensitivity: 100 })).toEqual([60]);
		// And 0 finds only the clearest cuts.
		expect(cutsOf([...shot(0, 60), ...shot(1, 60)], { sensitivity: 0 })).toEqual([60]);
	});
});

const clip = (patch: Partial<VideoElement> = {}): VideoElement => ({
	id: "v", type: "video", mediaId: "m", name: "Interview", startTime: 2 * TICKS_PER_SECOND, duration: 4 * TICKS_PER_SECOND,
	trimStart: 10 * TICKS_PER_SECOND, trimEnd: 0, params: {}, ...patch,
} as VideoElement);

describe("the clip's frames and cuts on the timeline", () => {
	test("each project frame the clip shows is read at its middle, after the trim and speed", () => {
		const frames = clipFrames(clip(), FPS);
		expect(frames.first).toBe(60);
		expect(frames.times.length).toBe(120);
		expect(frames.times[0]).toBeCloseTo(10 + 0.5 / 30, 9);
		expect(frames.times[119]).toBeCloseTo(10 + 119.5 / 30, 9);
		const fast = clipFrames(clip({ retime: { rate: 2 } }), FPS);
		expect(fast.times[3]).toBeCloseTo(10 + (2 * 3.5) / 30, 9);
		// A cut at frame index 30 splits the timeline one second into the clip.
		expect(cutTimes(frames, [30])).toEqual([3 * TICKS_PER_SECOND as MediaTime]);
	});

	test("the cuts of a clip come out as timeline times on its frames", () => {
		const element = clip();
		const frames = clipFrames(element, FPS);
		const signal = signalOf([...shot(0, 45), ...shot(1, 75)]);
		expect(sceneCutsOfClip({ signal, frames, fps: FPS })).toEqual([(2 + 1.5) * TICKS_PER_SECOND as MediaTime]);
	});
});

describe("splitting a clip into its shots", () => {
	const tracks = (element: VideoElement, locked = false): SceneTracks => ({
		main: { id: "main", name: "Main", type: "video", muted: false, hidden: false, locked, elements: [element] },
		overlay: [],
		audio: [],
	} as unknown as SceneTracks);
	let ids = 0;
	const newId = () => `part-${++ids}`;

	test("one part per shot, end to end, each named as the clip; the first keeps its id", () => {
		ids = 0;
		const element = clip({ params: { fadeIn: 0.5, fadeOut: 0.5 } as never });
		const s = TICKS_PER_SECOND;
		const out = splitClipAtTimes({ tracks: tracks(element), trackId: "main", elementId: "v", times: [4 * s, 3 * s, 3 * s, 9 * s] as MediaTime[], newId })!;
		expect(out.parts).toEqual(["v", "part-1", "part-2"]);
		const parts = out.tracks.main.elements as VideoElement[];
		expect(parts.map(({ startTime, duration, trimStart }) => [startTime / s, duration / s, trimStart / s])).toEqual([[2, 1, 10], [3, 1, 11], [4, 2, 12]]);
		expect(parts.map(({ name }) => name)).toEqual(["Interview", "Interview", "Interview"]);
		// The first part keeps the fade in, the last the fade out.
		expect(parts.map(({ params }) => [params.fadeIn, params.fadeOut])).toEqual([[0.5, 0], [0, 0], [0, 0.5]]);
	});

	test("a locked clip, or no time inside the clip, splits nothing", () => {
		const s = TICKS_PER_SECOND;
		expect(splitClipAtTimes({ tracks: tracks(clip(), true), trackId: "main", elementId: "v", times: [3 * s] as MediaTime[], newId })).toBeNull();
		expect(splitClipAtTimes({ tracks: tracks(clip({ locked: true })), trackId: "main", elementId: "v", times: [3 * s] as MediaTime[], newId })).toBeNull();
		expect(splitClipAtTimes({ tracks: tracks(clip()), trackId: "main", elementId: "v", times: [2 * s, 6 * s] as MediaTime[], newId })).toBeNull();
	});
});
