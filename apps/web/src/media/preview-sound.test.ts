import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { TestAudioBuffer } from "@/media/__tests__/audio-buffer";
import { PreviewSoundReader, type SoundPort } from "@/media/preview-sound";
import { BLOCKS_AHEAD, type OpenSound, serveSound, type SoundReply } from "@/media/preview-sound-server";
import { type SoundBlock, SoundJoiner } from "@/media/sound-blocks";

const original = globalThis.AudioBuffer;
beforeAll(() => { globalThis.AudioBuffer = TestAudioBuffer as unknown as typeof AudioBuffer; });
afterAll(() => { globalThis.AudioBuffer = original; });

const RATE = 8000;
const file = new File(["sound"], "sound.wav");
/** A packet of `frames` samples that count up from their place in the file. */
const packet = (timestamp: number, frames = 200, channels = 1): SoundBlock => ({
	timestamp, sampleRate: RATE,
	channels: Array.from({ length: channels }, (_, channel) => Float32Array.from({ length: frames }, (_, i) => Math.round(timestamp * RATE) + i + channel * 1e6)),
});

/** The reader and the worker's side of it, joined without a worker. */
function linked(sound: OpenSound | null | Error) {
	const replies: SoundReply[] = [];
	const terminate = mock(() => {});
	const port: SoundPort = { postMessage: () => {}, terminate, onmessage: null, onerror: null };
	const answer = serveSound((message) => {
		replies.push(message);
		queueMicrotask(() => port.onmessage?.({ data: message } as MessageEvent<SoundReply>));
	}, async () => {
		if (sound instanceof Error) throw sound;
		return sound;
	});
	port.postMessage = (message: unknown) => { queueMicrotask(() => answer(message as Parameters<typeof answer>[0])); };
	return { reader: new PreviewSoundReader(() => port), port, replies, terminate };
}

/** Packets of 25 ms from `start` on, for `seconds` in all; counts what is read and whether it was closed. */
function counting(seconds: number) {
	const seen = { packets: 0, ended: 0, closed: 0 };
	const sound: OpenSound = {
		async *packets(start, end) {
			try {
				for (let at = Math.floor(start / 0.025); at * 0.025 < Math.min(end, seconds); at++) {
					seen.packets++;
					yield packet(at * 0.025);
				}
			} finally {
				seen.ended++;
			}
		},
		close: () => { seen.closed++; },
	};
	return { seen, sound };
}

test("packets are joined into blocks, short ones first, with every sample in its place", () => {
	const joiner = new SoundJoiner();
	const blocks = [...Array.from({ length: 80 }, (_, i) => joiner.add(packet(i * 0.025))).flat(), ...joiner.flush()];
	expect(blocks.map(({ channels }) => channels[0].length / RATE)).toEqual([0.1, 0.25, 0.5, 0.5, 0.5, 0.15]);
	const samples = blocks.flatMap(({ channels }) => [...channels[0]]);
	expect(samples).toEqual(Array.from({ length: 80 * 200 }, (_, i) => i));
	for (const { timestamp, channels } of blocks) expect(channels[0][0]).toBe(Math.round(timestamp * RATE));
});

test("a hole in the sound, another rate or another number of channels starts a new block", () => {
	const joiner = new SoundJoiner();
	// Times rounded to the millisecond, as some files have them, are no hole.
	expect(joiner.add(packet(0))).toEqual([]);
	expect(joiner.add(packet(0.026))).toEqual([]);
	expect(joiner.add(packet(0.2)).map(({ timestamp, channels }) => [timestamp, channels[0].length])).toEqual([[0, 400]]);
	expect(joiner.add(packet(0.225, 200, 2)).map(({ timestamp, channels }) => [timestamp, channels.length])).toEqual([[0.2, 1]]);
	expect(joiner.add({ ...packet(0.25, 200, 2), sampleRate: 16000 }).map(({ timestamp }) => timestamp)).toEqual([0.225]);
	expect(joiner.flush().map(({ sampleRate }) => sampleRate)).toEqual([16000]);
	expect(joiner.flush()).toEqual([]);
});

test("surround sound is mixed to stereo in the worker", () => {
	const joiner = new SoundJoiner();
	const channels = [1, 2, 0, 0, 0, 0].map((value) => new Float32Array(800).fill(value));
	const [block] = joiner.add({ timestamp: 0, sampleRate: RATE, channels });
	expect(block.channels.map((samples) => samples[10])).toEqual([1, 2]);
});

test("a read gives the part asked for as audio buffers, and is a few blocks ahead at most", async () => {
	const { seen, sound } = counting(60);
	const { reader, replies } = linked(sound);
	const source = reader.open(file)!;
	expect(await source.opened).toBe("opened");
	const read = source.buffers(1, 60);
	const first = (await read.next()).value!;
	expect(first.timestamp).toBe(1);
	expect(first.buffer.duration).toBeCloseTo(0.1);
	expect(first.buffer.getChannelData(0)[0]).toBe(RATE);
	await Bun.sleep(5);
	expect(replies.filter(({ type }) => type === "block")).toHaveLength(1 + BLOCKS_AHEAD);
	const before = seen.packets;
	await Bun.sleep(5);
	expect(seen.packets).toBe(before);

	let end = first.timestamp + first.duration;
	for (let i = 0; i < 6; i++) {
		const { timestamp, duration } = (await read.next()).value!;
		expect(timestamp).toBeCloseTo(end, 9);
		end = timestamp + duration;
	}
	await read.return();
	await Bun.sleep(5);
	expect(seen.ended).toBe(1);
});

test("a read ends with the file's sound", async () => {
	const { sound } = counting(0.4);
	const { reader } = linked(sound);
	let seconds = 0;
	for await (const { duration } of reader.open(file)!.buffers(0, 10)) seconds += duration;
	expect(seconds).toBeCloseTo(0.4);
});

test("stopping playback ends a read that waits for the worker, and the worker stops decoding", async () => {
	let release = () => {};
	const held = new Promise<void>((resolve) => { release = resolve; });
	const ended = mock(() => {});
	const { reader } = linked({ async *packets() { try { await held; yield packet(0, 8000); yield packet(1, 8000); } finally { ended(); } }, close: () => {} });
	const stop = new AbortController();
	const next = reader.open(file)!.buffers(0, 10, stop.signal).next();
	await Bun.sleep(1);
	stop.abort();
	expect((await next).done).toBe(true);
	release();
	await Bun.sleep(1);
	expect(ended).toHaveBeenCalledTimes(1);
});

test("a file with no sound is silent; one the worker cannot decode is left to the page", async () => {
	const warn = console.warn;
	console.warn = () => {};
	try {
		expect(await linked(null).reader.open(file)!.opened).toBe("silent");
		expect(await linked(new Error("no decoder")).reader.open(file)!.opened).toBe("failed");
	} finally {
		console.warn = warn;
	}
});

test("a worker that breaks fails what it was reading, and the page decodes from then on", async () => {
	const warn = console.warn;
	console.warn = () => {};
	try {
		const { reader, port, terminate } = linked({ async *packets() { await new Promise(() => {}); }, close: () => {} });
		const source = reader.open(file)!;
		await source.opened;
		const next = source.buffers(0, 1).next();
		const failure = next.catch((error: Error) => error.message);
		port.onerror?.({ message: "out of memory" } as ErrorEvent);
		expect(await failure).toBe("out of memory");
		expect(terminate).toHaveBeenCalledTimes(1);
		expect(reader.open(file)).toBeNull();
		expect(new PreviewSoundReader(() => { throw new Error("blocked"); }).open(file)).toBeNull();
	} finally {
		console.warn = warn;
	}
});

test("closing a file ends its reads and lets go of it; closing all stops the worker", async () => {
	const { seen, sound } = counting(60);
	const { reader, terminate } = linked(sound);
	const source = reader.open(file)!;
	const read = source.buffers(0, 60);
	await read.next();
	source.dispose();
	expect((await read.next()).done).toBe(true);
	await Bun.sleep(1);
	expect(seen).toMatchObject({ ended: 1, closed: 1 });
	reader.dispose();
	expect(terminate).toHaveBeenCalledTimes(1);
});
