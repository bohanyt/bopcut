import { describe, expect, spyOn, test } from "bun:test";
import { EncodedPacket } from "mediabunny";
import { KeptFrames, forgetKeptFrames, keptBytes, sameDecoder } from "./kept-frames";
import { fakeDisk } from "./__tests__/fake-disk";
import { fakeKeptLocks, keptFakes } from "./__tests__/kept-fakes";

const FPS = 30000 / 1001;
const config: VideoDecoderConfig = { codec: "avc1.64000a", codedWidth: 16, codedHeight: 16, description: new Uint8Array([1, 100, 0, 10]) };

/** Frame `index` as the encoder gives it: a key frame every 5 s, its number in its bytes. */
const packet = (index: number) => {
	const timestamp = index / FPS;
	const key = index === 0 || Math.floor(timestamp / 5) !== Math.floor((index - 1) / FPS / 5);
	return new EncodedPacket(new Uint8Array([index >> 8, index & 255, 7]), key ? "key" : "delta", timestamp, 1 / FPS);
};
function encode({ kept, from = 0, to }: { kept: KeptFrames; from?: number; to: number }) {
	for (let index = from; index < to; index++) kept.add(packet(index), index === from ? { decoderConfig: config } : undefined);
}
const open = async ({ fakes, key = "a", now }: { fakes: ReturnType<typeof keptFakes>; key?: string; now?: number }) => {
	const kept = await KeptFrames.open({ key, fps: FPS, storage: fakes.storage, locks: fakes.locks, now });
	if (!kept) throw new Error("Expected a place to keep frames");
	return kept;
};

describe("kept frames", () => {
	test("a stopped export leaves its whole parts, and the next one goes on after them", async () => {
		const fakes = keptFakes();
		const first = await open({ fakes });
		expect(first.frames).toBe(0);
		expect(first.decoderConfig).toBeNull();
		encode({ kept: first, to: 400 });
		// Key frames at 150 and 300 closed two parts; the third was not finished.
		expect(await first.stop()).toBe(300);
		expect([...fakes.files.keys()]).toEqual(["a.0", "a.1"]);

		const second = await open({ fakes });
		expect(second.frames).toBe(300);
		expect(sameDecoder(second.decoderConfig!, config)).toBe(true);
		const packets = await Array.fromAsync(second.packets());
		expect(packets).toHaveLength(300);
		for (const index of [0, 149, 150, 299]) {
			const original = packet(index);
			expect(packets[index]).toMatchObject({ type: original.type, timestamp: original.timestamp, duration: original.duration });
			expect([...packets[index].data]).toEqual([...original.data]);
		}
		encode({ kept: second, from: 300, to: 620 });
		expect(await second.stop()).toBe(600);
		const third = await open({ fakes });
		expect((await Array.fromAsync(third.packets())).map(({ data }) => (data[0] << 8) | data[1])).toEqual(Array.from({ length: 600 }, (_, index) => index));
		await third.finish();
		expect(fakes.files.size).toBe(0);
		expect(fakes.held.size).toBe(0);
	});

	test("a part that is cut short, or comes after a missing one, is made again", async () => {
		const fakes = keptFakes();
		const first = await open({ fakes });
		encode({ kept: first, to: 601 });
		expect(await first.stop()).toBe(600);
		fakes.files.set("a.2", fakes.files.get("a.2")!.slice(0, 500));
		const second = await open({ fakes });
		expect(second.frames).toBe(300);
		expect([...fakes.files.keys()]).toEqual(["a.0", "a.1"]);
		await second.stop();
		fakes.files.delete("a.0");
		const third = await open({ fakes });
		expect(third.frames).toBe(0);
		expect(fakes.files.size).toBe(0);
	});

	test("it can let go of what came after a moment, or of everything", async () => {
		const fakes = keptFakes();
		const first = await open({ fakes });
		encode({ kept: first, to: 601 });
		expect(await first.stop({ before: 11 })).toBe(300);
		expect([...fakes.files.keys()]).toEqual(["a.0", "a.1"]);
		const second = await open({ fakes });
		await second.restart();
		expect(second.frames).toBe(0);
		expect(await second.stop()).toBe(0);
		expect(fakes.files.size).toBe(0);
	});

	test("a frame the encoder left out ends the keeping there", async () => {
		const warn = spyOn(console, "warn").mockImplementation(() => {});
		try {
			const fakes = keptFakes();
			const kept = await open({ fakes });
			for (let index = 0; index < 500; index++) {
				if (index !== 200) kept.add(packet(index), index === 0 ? { decoderConfig: config } : undefined);
			}
			expect(await kept.stop()).toBe(150);
		} finally {
			warn.mockRestore();
		}
	});

	test("another tab making the same export keeps nothing, and neither does a browser without storage", async () => {
		const fakes = keptFakes();
		const first = await open({ fakes });
		expect(await KeptFrames.open({ key: "a", fps: FPS, storage: fakes.storage, locks: fakes.locks })).toBeNull();
		await first.stop();
		expect(fakes.held.size).toBe(0);
		expect(await KeptFrames.open({ key: "a", fps: FPS, locks: fakes.locks, storage: {} as never })).toBeNull();
	});

	test("a full disk only means nothing is kept", async () => {
		const warn = spyOn(console, "warn").mockImplementation(() => {});
		try {
			const { storage, files } = fakeDisk({ failWrites: true });
			const { locks } = fakeKeptLocks();
			const kept = await KeptFrames.open({ key: "a", fps: FPS, storage, locks });
			encode({ kept: kept!, to: 400 });
			expect(await kept!.stop()).toBe(0);
			expect([...files.keys()].filter((name) => files.get(name)!.byteLength)).toEqual([]);
		} finally {
			warn.mockRestore();
		}
	});

	test("a disk that hangs holds neither the memory nor the end of the export", async () => {
		const warn = spyOn(console, "warn").mockImplementation(() => {});
		try {
			const fakes = keptFakes();
			const folder = await (await fakes.storage.getDirectory!()).getDirectoryHandle("x", { create: true });
			folder.getFileHandle = () => new Promise(() => {});
			const kept = (await KeptFrames.open({ key: "a", fps: FPS, storage: fakes.storage, locks: fakes.locks, drainMs: 20 }))!;
			const large = new Uint8Array(40 * 1024 * 1024);
			for (let index = 0; index < 460; index++) {
				const { data, type, timestamp, duration } = packet(index);
				kept.add(new EncodedPacket(type === "key" ? large : data, type, timestamp, duration), index === 0 ? { decoderConfig: config } : undefined);
			}
			// The first part waits for the disk; the second would take more than 64 MB.
			expect(warn).toHaveBeenCalledTimes(1);
			expect(await kept.stop()).toBe(0);
			expect(fakes.held.size).toBe(0);
		} finally {
			warn.mockRestore();
		}
	});

	test("what stopped exports take can be told and given back, but for one that runs", async () => {
		const fakes = keptFakes();
		expect(await keptBytes(fakes)).toBe(0);
		for (const key of ["b", "c"]) {
			const kept = await open({ fakes, key });
			encode({ kept, to: 200 });
			if (key === "b") await kept.stop();
			else await Bun.sleep(0);
		}
		expect(await keptBytes(fakes)).toBe([...fakes.files.values()].reduce((sum, { byteLength }) => sum + byteLength, 0));
		await forgetKeptFrames(fakes);
		expect([...fakes.files.keys()]).toEqual(["c.0"]);
	});

	test("of other stopped exports the newest two stay, for three days; one in use is left alone", async () => {
		const fakes = keptFakes();
		for (const key of ["b", "c", "d"]) {
			const kept = await open({ fakes, key });
			encode({ kept, to: 200 });
			if (key !== "b") await kept.stop();
			else await Bun.sleep(0);
		}
		const kept = await open({ fakes });
		expect([...fakes.files.keys()].sort()).toEqual(["b.0", "c.0", "d.0"]);
		await kept.stop();
		await open({ fakes, key: "e", now: Date.now() + 4 * 24 * 60 * 60_000 });
		expect([...fakes.files.keys()]).toEqual(["b.0"]);
	});

	test("encoders are told apart by their codec header and color range", () => {
		expect(sameDecoder(config, { ...config, description: new Uint8Array([1, 100, 0, 10]).buffer })).toBe(true);
		expect(sameDecoder(config, { ...config, description: new Uint8Array([1, 100, 0, 11]) })).toBe(false);
		expect(sameDecoder(config, { ...config, codec: "avc1.4d000a" })).toBe(false);
		expect(sameDecoder({ codec: "vp09.00.10.08" }, { codec: "vp09.00.10.08" })).toBe(true);
		expect(sameDecoder({ codec: "vp09.00.10.08", colorSpace: { fullRange: true } }, { codec: "vp09.00.10.08", colorSpace: { fullRange: false } })).toBe(false);
	});
});
