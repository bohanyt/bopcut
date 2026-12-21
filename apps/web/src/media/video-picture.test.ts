import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { EncodedPacket, EncodedPacketSink, InputVideoTrack, VideoSampleSink } from "mediabunny";
import { isFlat, videoPicture } from "./video-picture";

const pixels = (values: number[]) => values.flatMap((value) => [value, value, value, 255]);

test("a picture is flat when no color varies more than compression makes it", () => {
	expect(isFlat(pixels([0, 0, 0, 0]))).toBe(true);
	expect(isFlat(pixels([12, 20, 9, 16]))).toBe(true);
	expect(isFlat(pixels([250, 255, 248, 255]))).toBe(true);
	expect(isFlat(pixels([0, 0, 90, 0]))).toBe(false);
	// One channel is enough: a dark blue shape on black.
	expect(isFlat([0, 0, 0, 255, 0, 0, 60, 255])).toBe(false);
});

// A canvas that remembers which frame was drawn on it, and gives that frame's brightness back as its pixels.
type Shown = { at: number };
const stubs: { mockRestore(): void }[] = [];
const saved = Object.getOwnPropertyDescriptor(globalThis, "document");
let shows: (time: number) => boolean, read: number[], length: number, keyEvery: number, closed: number;

beforeEach(() => {
	read = []; closed = 0; length = 600; keyEvery = 5; shows = () => true;
	const canvas = () => {
		const shown: Shown = { at: Number.NaN };
		const context = {
			drawImage: (source: { shown: Shown }) => { shown.at = source.shown.at; },
			getImageData: () => ({ data: pixels(shows(shown.at) ? [0, 200] : [3, 0]) }),
		};
		const self = { shown, width: 0, height: 0, getContext: () => Object.assign(context, { canvas: self, shown }), toDataURL: () => `picture at ${shown.at}` };
		return self;
	};
	Object.defineProperty(globalThis, "document", { value: { createElement: canvas }, configurable: true, writable: true });
	stubs.push(
		spyOn(VideoSampleSink.prototype, "samples").mockImplementation((time = 0) => (async function* () {
			read.push(time);
			const sample = { timestamp: time, colorSpace: undefined, draw: (context: { shown: Shown }) => { context.shown.at = time; }, close: () => { closed++; } };
			yield sample as never;
		})()),
		spyOn(EncodedPacketSink.prototype, "getKeyPacket").mockImplementation(async (time) =>
			new EncodedPacket(Uint8Array.of(1), "key", Math.floor(time / keyEvery) * keyEvery, 1 / 30)),
	);
});
afterEach(() => {
	for (const stub of stubs.splice(0)) stub.mockRestore();
	if (saved) Object.defineProperty(globalThis, "document", saved);
	else Reflect.deleteProperty(globalThis, "document");
});

const track = (computeDuration = async () => length) => Object.create(InputVideoTrack.prototype, {
	displayWidth: { value: 640 }, displayHeight: { value: 360 },
	getFirstTimestamp: { value: async () => 0 }, computeDuration: { value: computeDuration },
}) as InputVideoTrack;

test("a video whose first frame shows something is read once", async () => {
	expect(await videoPicture(track())).toBe("picture at 0");
	expect(read).toEqual([0]);
	expect(EncodedPacketSink.prototype.getKeyPacket).not.toHaveBeenCalled();
});

test("a video that opens on black gets the first later moment that shows something", async () => {
	shows = (time) => time >= 2;
	expect(await videoPicture(track())).toBe("picture at 3");
	expect(read).toEqual([0, 1, 3]);
	shows = (time) => time > 100;
	read = [];
	// Far into the video only key frames are decoded.
	expect(await videoPicture(track())).toBe("picture at 150");
	expect(read).toEqual([0, 1, 3, 10, 150]);
	expect(closed).toBe(3 + 5);
});

test("a video that is flat throughout keeps its first frame, and no key frame is read twice", async () => {
	shows = () => false;
	expect(await videoPicture(track())).toBe("picture at 0");
	expect(read).toEqual([0, 1, 3, 10, 150, 300]);
	read = []; keyEvery = 1000;
	expect(await videoPicture(track())).toBe("picture at 0");
	expect(read).toEqual([0, 1, 3]);
	read = []; length = 0.5;
	expect(await videoPicture(track())).toBe("picture at 0");
	expect(read).toEqual([0]);
});

test("a later frame that cannot be read leaves the first one; a cancelled import stops", async () => {
	shows = (time) => time >= 2;
	const samples = spyOn(VideoSampleSink.prototype, "samples");
	const works = samples.getMockImplementation();
	if (!works) throw new Error("The reader is not stubbed");
	samples.mockImplementation((time = 0) => time > 0 ? (async function* () { throw new Error("damaged"); })() : works(time));
	expect(await videoPicture(track())).toBe("picture at 0");
	samples.mockImplementation(works);
	const cancel = new AbortController();
	const ending = async () => { cancel.abort(new Error("cancelled")); return 600; };
	await expect(videoPicture(track(ending), cancel.signal)).rejects.toThrow("cancelled");
});
