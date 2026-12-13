import { expect, test } from "bun:test";
import { type Input, InputVideoTrack } from "mediabunny";
import { UndecodableVideo, getDecodableVideoTrack, softwareVideoTrack, withSoftwareRetry } from "./video-probe";

const track = (): InputVideoTrack => Object.create(InputVideoTrack.prototype, {
	displayWidth: { value: 1920 },
	getDecoderConfig: { value: async () => ({ codec: "avc1.640028" }) },
});

const acceleration = async (decoded: InputVideoTrack) => (await decoded.getDecoderConfig())?.hardwareAcceleration;

test("a software track is the same track, with a decoder asked for software", async () => {
	const original = track();
	const software = softwareVideoTrack(original);
	expect(software).toBeInstanceOf(InputVideoTrack);
	expect(software.displayWidth).toBe(1920);
	expect(await software.getDecoderConfig()).toEqual({ codec: "avc1.640028", hardwareAcceleration: "prefer-software" });
	expect(await original.getDecoderConfig()).toEqual({ codec: "avc1.640028" });
});

test("a decode that fails is tried once more in software", async () => {
	const tried: unknown[] = [];
	const frame = await withSoftwareRetry(track(), undefined, async (decoded) => {
		const mode = await acceleration(decoded);
		tried.push(mode);
		if (mode !== "prefer-software") throw new Error("Decoding error");
		return "frame";
	});
	expect(frame).toBe("frame");
	expect(tried).toEqual([undefined, "prefer-software"]);
});

test("when software fails too, its error is reported", async () => {
	const decode = async (decoded: InputVideoTrack) => {
		throw new Error(await acceleration(decoded) ? "Invalid packet" : "Decoding error");
	};
	await expect(withSoftwareRetry(track(), undefined, decode)).rejects.toThrow("Invalid packet");
});

test("an aborted decode is not tried again", async () => {
	const controller = new AbortController();
	let calls = 0;
	const decode = async () => {
		calls++;
		controller.abort();
		throw new Error("read stopped");
	};
	await expect(withSoftwareRetry(track(), controller.signal, decode)).rejects.toThrow();
	expect(calls).toBe(1);
});

test.each([
	["SHQ7", null, false, "SHQ7 cannot be decoded in this browser. Convert it to VP9 WebM with alpha to keep its transparency, or to H.264 MP4 if it has none."],
	["ap4h", null, false, "AP4H cannot be decoded in this browser. Convert it to VP9 WebM with alpha to keep its transparency, or to H.264 MP4 if it has none."],
	["Hap5", null, false, "HAP5 cannot be decoded in this browser. Convert it to VP9 WebM with alpha to keep its transparency, or to H.264 MP4 if it has none."],
	["Hap1", null, false, "HAP1 cannot be decoded in this browser. Convert it to H.264 MP4."],
	["rle ", null, false, "RLE cannot be decoded in this browser. Convert it to VP9 WebM with alpha to keep its transparency, or to H.264 MP4 if it has none."],
	["V_VP9", "vp9", true, "VP9 cannot be decoded in this browser. Convert it to VP9 WebM with alpha to keep its transparency, or to H.264 MP4 if it has none."],
	["SHQ2", null, false, "SHQ2 cannot be decoded in this browser. Convert it to H.264 MP4."],
	["hvc1", "hevc", false, "HEVC cannot be decoded in this browser. Convert it to H.264 MP4 or try importing it in Safari."],
] as const)("an undecodable %s track gets advice that keeps transparency where the codec can have it (#1643)", async (internalCodecId, codec, transparent, message) => {
	const track: InputVideoTrack = Object.create(InputVideoTrack.prototype, {
		codec: { value: codec },
		internalCodecId: { value: internalCodecId },
		canDecode: { value: async () => false },
		canBeTransparent: { value: async () => transparent },
	});
	const input = { getPrimaryVideoTrack: async () => track } as unknown as Input;
	const error = await getDecodableVideoTrack(input).catch((reason: unknown) => reason);
	expect(error).toBeInstanceOf(UndecodableVideo);
	expect((error as Error).message).toBe(message);
	// The same as data, for a draft's result (#1645).
	const alpha = message.includes("VP9 WebM with alpha");
	expect(error).toMatchObject({ codec: message.slice(0, message.indexOf(" cannot")), hasAlpha: alpha, target: alpha ? "vp9-webm-alpha" : "h264-mp4" });
});

test("H.264 without a decoder would become VP9 WebM, and a codec the file does not name is null (#1645)", async () => {
	const undecodable = async (codec: string | null, internalCodecId: string | null) => getDecodableVideoTrack({
		getPrimaryVideoTrack: async () => Object.create(InputVideoTrack.prototype, {
			codec: { value: codec }, internalCodecId: { value: internalCodecId }, canDecode: { value: async () => false }, canBeTransparent: { value: async () => false },
		}),
	} as unknown as Input).catch((reason: unknown) => reason);
	expect(await undecodable("avc", "avc1")).toMatchObject({ codec: "H.264", hasAlpha: false, target: "vp9-webm" });
	expect(await undecodable(null, null)).toMatchObject({ message: "The video codec cannot be decoded in this browser. Convert it to H.264 MP4.", codec: null, hasAlpha: false, target: "h264-mp4" });
});
