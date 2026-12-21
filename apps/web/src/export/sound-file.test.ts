import { expect, test } from "bun:test";
import { ALL_FORMATS, BlobSource, Input } from "mediabunny";
import { writeSoundFile } from "./sound-file";

const RATE = 44_100;
/** A block of a mix: the few things of an AudioBuffer that writing it needs. */
class Block {
	readonly numberOfChannels = 2;
	readonly sampleRate = RATE;
	readonly duration: number;
	constructor(readonly length: number, private readonly level: number) {
		this.duration = length / RATE;
	}
	getChannelData(channel: number) {
		return new Float32Array(this.length).fill(channel ? -this.level : this.level);
	}
	copyFromChannel(target: Float32Array, channel: number, start = 0) {
		target.set(this.getChannelData(channel).subarray(start, start + target.length));
	}
}

async function* rest(blocks: Block[]) {
	for (const block of blocks) yield block as unknown as AudioBuffer;
}

async function write(signal = new AbortController().signal, shares: number[] = []) {
	const holder = globalThis as { AudioBuffer?: unknown };
	const before = holder.AudioBuffer;
	holder.AudioBuffer = Block;
	try {
		return await writeSoundFile({
			first: new Block(RATE, 0.5) as unknown as AudioBuffer, blocks: rest([new Block(RATE, 0.25), new Block(RATE / 2, 0)]),
			frames: RATE * 2.5, signal, onProgress: (share) => shares.push(share),
		});
	} finally {
		if (before === undefined) delete holder.AudioBuffer;
		else holder.AudioBuffer = before;
	}
}

test("a WAV holds every block of the mix, 16-bit stereo at the mix's rate", async () => {
	const shares: number[] = [];
	const file = await write(undefined, shares);
	expect(shares).toEqual([0.4, 0.8, 1]);
	const bytes = new DataView(await file!.arrayBuffer());
	expect(String.fromCharCode(...new Uint8Array(bytes.buffer, 0, 4))).toBe("RIFF");
	const input = new Input({ source: new BlobSource(file!), formats: ALL_FORMATS });
	const track = await input.getPrimaryAudioTrack();
	expect({ codec: track?.codec, channels: track?.numberOfChannels, rate: track?.sampleRate }).toEqual({ codec: "pcm-s16", channels: 2, rate: RATE });
	expect(await input.computeDuration()).toBeCloseTo(2.5, 6);
	// The last bytes are the samples: 2.5 s of 2 channels of 2 bytes; the first are half of full scale, left up and right down.
	const samples = RATE * 2.5 * 4, at = bytes.byteLength - samples;
	expect(bytes.getInt16(at, true)).toBeCloseTo(16384, -1);
	expect(bytes.getInt16(at + 2, true)).toBeCloseTo(-16384, -1);
	expect(bytes.getInt16(at + RATE * 4 + 40, true)).toBeCloseTo(8192, -1);
	expect(bytes.getInt16(bytes.byteLength - 2, true)).toBe(0);
});

test("a cancelled one writes no file", async () => {
	const controller = new AbortController();
	controller.abort(new Error("stop"));
	expect(write(controller.signal)).rejects.toThrow("stop");
});
