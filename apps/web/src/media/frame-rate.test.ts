import { expect, test } from "bun:test";
import { BlobSource, BufferTarget, EncodedPacket, EncodedPacketSink, EncodedVideoPacketSource, Input, MP4, Mp4OutputFormat, Output } from "mediabunny";
import { FRAME_RATE_WINDOWS, FRAME_RATE_WINDOW_PACKETS, estimateFrameRate } from "./video-probe";

const AVC = Uint8Array.from(atob("AAAAAWdkAAqs2V7ARAAAAwAEAAADAMg8SJZYAAAAAWjr48siwAAAAWWIhAAr//72c3wKa22xgQ=="), (byte) => byte.charCodeAt(0));

/**
 * An MP4 whose frames run at each stretch's rate in turn: `[[frames, fps], ...]`. Only its first frame
 * is a key frame. `reordered` stores frames in decode order as B-frames do: each third frame first.
 */
async function video(stretches: Array<[frames: number, fps: number]>, reordered = false) {
	const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target: new BufferTarget() });
	const track = new EncodedVideoPacketSource("avc");
	output.addVideoTrack(track);
	await output.start();
	const frames: Array<{ timestamp: number; duration: number }> = [];
	let timestamp = 0;
	for (const [count, fps] of stretches) {
		for (let frame = 0; frame < count; frame++) {
			frames.push({ timestamp, duration: 1 / fps });
			timestamp += 1 / fps;
		}
	}
	const order = frames.map((_, index) => index);
	if (reordered) {
		for (let index = 1; index + 2 < order.length; index += 3) order.splice(index, 3, index + 2, index, index + 1);
	}
	for (const index of order) {
		await track.add(new EncodedPacket(AVC, index === 0 ? "key" : "delta", frames[index].timestamp, frames[index].duration), {
			decoderConfig: { codec: "avc1.64000a", codedWidth: 16, codedHeight: 16 },
		});
	}
	await output.finalize();
	if (!output.target.buffer) throw new Error("Missing video test data");
	return new Input({ source: new BlobSource(new File([output.target.buffer], "v.mp4")), formats: [MP4] });
}

async function estimate(stretches: Array<[number, number]>, reordered = false) {
	const input = await video(stretches, reordered);
	try {
		const track = await input.getPrimaryVideoTrack();
		if (!track) throw new Error("Missing video test track");
		const firstPackets = (await track.computePacketStats(100)).averagePacketRate;
		return { fps: await estimateFrameRate(track), firstPackets };
	} finally {
		input.dispose();
	}
}

test("a video that speeds up after its first packets reads at its faster rate", async () => {
	const { fps, firstPackets } = await estimate([[300, 30], [600, 60]]);
	expect(firstPackets).toBeCloseTo(30, 1);
	expect(fps).toBeCloseTo(60, 1);
});

test("reordered frames read in the middle of a video do not make it read slow", async () => {
	// Every sampled stretch after the first starts on a B-frame.
	const { fps } = await estimate([[310, 30], [905, 60]], true);
	expect(fps).toBeCloseTo(60, 1);
});

test("a recording that starts on a still screen reads at the rate it moves at", async () => {
	const { fps, firstPackets } = await estimate([[150, 5], [1500, 30]]);
	expect(firstPackets).toBeCloseTo(5, 1);
	expect(fps).toBeCloseTo(30, 1);
});

test("a steady fractional rate stays exact", async () => {
	const { fps } = await estimate([[1200, 30_000 / 1_001]]);
	expect(fps).toBeCloseTo(30_000 / 1_001, 2);
});

test("a short clip uses every packet it has", async () => {
	expect((await estimate([[12, 24]])).fps).toBeCloseTo(24, 1);
});

test("it reads a bounded number of packets, however long the video is", async () => {
	const input = await video([[6000, 60]]);
	const read = { count: 0 };
	const original = EncodedPacketSink.prototype.packets;
	EncodedPacketSink.prototype.packets = async function* (...args) {
		for await (const packet of original.apply(this, args)) {
			read.count++;
			yield packet;
		}
	};
	try {
		const track = await input.getPrimaryVideoTrack();
		if (!track) throw new Error("Missing video test track");
		expect(await estimateFrameRate(track)).toBeCloseTo(60, 1);
		expect(read.count).toBeLessThanOrEqual(FRAME_RATE_WINDOWS * (FRAME_RATE_WINDOW_PACKETS + 1));
	} finally {
		EncodedPacketSink.prototype.packets = original;
		input.dispose();
	}
});
