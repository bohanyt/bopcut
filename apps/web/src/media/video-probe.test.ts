import { expect, test } from "bun:test";
import { InputVideoTrack } from "mediabunny";
import { softwareVideoTrack, withSoftwareRetry } from "./video-probe";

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

test("when software fails too, the first error is reported", async () => {
	const decode = async (decoded: InputVideoTrack) => {
		throw new Error(await acceleration(decoded) ? "software failed" : "Invalid packet");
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
