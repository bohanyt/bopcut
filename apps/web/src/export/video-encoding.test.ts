import { afterEach, expect, test } from "bun:test";
import { findVideoEncoding } from "./video-encoding";

const asked: VideoEncoderConfig[] = [];
/** A browser whose encoder takes the configurations `supports` accepts. */
function browserEncoder(supports: (config: VideoEncoderConfig) => boolean) {
	class TestVideoEncoder {
		static isConfigSupported = async (config: VideoEncoderConfig) => {
			asked.push(config);
			return { supported: supports(config), config };
		};
	}
	Object.defineProperty(globalThis, "VideoEncoder", { value: TestVideoEncoder, configurable: true, writable: true });
}
afterEach(() => {
	Reflect.deleteProperty(globalThis, "VideoEncoder");
	asked.length = 0;
});

const video = { codec: "avc", width: 1920, height: 1080, bitrate: 12_000_000 } as const;

test("a browser that encodes the video as it prefers needs nothing more", async () => {
	browserEncoder(() => true);
	expect(await findVideoEncoding(video)).toEqual({ settings: {}, encoder: "hardware" });
	expect(asked.map((config) => config.hardwareAcceleration)).toEqual([undefined, "prefer-hardware"]);
	expect(asked[0]).toMatchObject({ width: 1920, height: 1080, bitrate: 12_000_000, bitrateMode: "constant" });
	expect(asked[0].codec).toStartWith("avc1.");
});

test("a browser without a hardware encoder for the video says so, and is still asked for nothing", async () => {
	browserEncoder((config) => config.hardwareAcceleration !== "prefer-hardware");
	expect(await findVideoEncoding(video)).toEqual({ settings: {}, encoder: "software" });
});

test("a browser whose usual encoder refuses the video encodes it in software", async () => {
	browserEncoder((config) => config.hardwareAcceleration === "prefer-software");
	expect(await findVideoEncoding({ ...video, codec: "vp9" })).toEqual({ settings: { hardwareAcceleration: "prefer-software" }, encoder: "software" });
	expect(asked.map((config) => config.hardwareAcceleration)).toEqual([undefined, "prefer-software"]);
	expect(asked[0].codec).toStartWith("vp09.");
});

test("a browser that cannot encode the video at all: null, also when it has no encoder or the question fails", async () => {
	browserEncoder(() => false);
	expect(await findVideoEncoding(video)).toBeNull();
	expect(asked).toHaveLength(2);
	browserEncoder(() => {
		throw new TypeError("unknown codec");
	});
	expect(await findVideoEncoding(video)).toBeNull();
	Reflect.deleteProperty(globalThis, "VideoEncoder");
	expect(await findVideoEncoding(video)).toBeNull();
});
