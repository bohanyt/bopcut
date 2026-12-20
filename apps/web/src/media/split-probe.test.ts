import { afterEach, expect, spyOn, test } from "bun:test";
import { Input, InputAudioTrack, InputVideoTrack } from "mediabunny";
import { quickTime } from "./__tests__/quicktime-fixture";
import { probeFileForSplit } from "./split-probe";

const stubs: { mockRestore: () => void }[] = [];
afterEach(() => {
	for (const stub of stubs.splice(0)) stub.mockRestore();
});

/** A SpeedHQ track the browser cannot decode: its format is still read from the index. */
const shq7 = ({ fps = 29.97, duration = 60 } = {}) => Object.create(InputVideoTrack.prototype, {
	codec: { value: null }, internalCodecId: { value: "shq7" }, displayWidth: { value: 1920 }, displayHeight: { value: 1080 },
	canDecode: { value: async () => false }, canBeTransparent: { value: async () => false },
	computeDuration: { value: async () => duration },
	computePacketStats: { value: async () => ({ packetCount: fps ? 120 : 0, averagePacketRate: fps, averageBitrate: 1 }) },
}) as InputVideoTrack;
const stereo = Object.create(InputAudioTrack.prototype, { numberOfChannels: { value: 2 }, sampleRate: { value: 48_000 } }) as InputAudioTrack;
const file = () => new File(["moov"], "arti (2).mov", { type: "video/quicktime", lastModified: Date.UTC(2026, 11, 13, 20, 1, 0) });

test("reads an undecodable recording's format, length and times without decoding it (#1621)", async () => {
	stubs.push(
		spyOn(Input.prototype, "getPrimaryVideoTrack").mockResolvedValue(shq7()),
		spyOn(Input.prototype, "getPrimaryAudioTrack").mockResolvedValue(stereo),
		// The sound runs on past the picture: the part's length is the picture's.
		spyOn(Input.prototype, "computeDuration").mockResolvedValue(60.5),
		spyOn(Input.prototype, "getMetadataTags").mockResolvedValue({ date: new Date(Date.UTC(2026, 11, 13, 20, 0, 0)) }),
	);
	expect(await probeFileForSplit(file())).toEqual({
		name: "arti (2).mov", readable: true, codec: "shq7", width: 1920, height: 1080, fps: 29.97, alpha: true, playable: false, duration: 60,
		audio: { channels: 2, sampleRate: 48_000 }, timecode: null, createdAt: Date.UTC(2026, 11, 13, 20, 0, 0), lastModified: Date.UTC(2026, 11, 13, 20, 1, 0),
	});
});

test("takes the timecode and the movie header's time from a QuickTime index (#1622)", async () => {
	stubs.push(
		spyOn(Input.prototype, "getPrimaryVideoTrack").mockResolvedValue(shq7()),
		spyOn(Input.prototype, "getPrimaryAudioTrack").mockResolvedValue(stereo),
		spyOn(Input.prototype, "getMetadataTags").mockResolvedValue({ date: new Date(Date.UTC(2020, 0, 1)) }),
	);
	const made = Date.UTC(2026, 11, 13, 20, 0, 0);
	const recording = new File([quickTime({ frame: 20 * 3600 * 30, createdAt: made })], "arti (2).mov", { type: "video/quicktime" });
	expect(await probeFileForSplit(recording)).toMatchObject({ readable: true, timecode: "20:00:00:00", createdAt: made });
});

test("no video, or an index that does not read, is unreadable; a missing date tag is no time (#1621)", async () => {
	stubs.push(spyOn(Input.prototype, "getPrimaryVideoTrack").mockResolvedValue(null));
	expect(await probeFileForSplit(file())).toEqual({ name: "arti (2).mov", readable: false, lastModified: Date.UTC(2026, 11, 13, 20, 1, 0) });
	stubs.splice(0).forEach((stub) => stub.mockRestore());
	stubs.push(spyOn(Input.prototype, "getPrimaryVideoTrack").mockRejectedValue(new Error("moov atom not found")));
	expect(await probeFileForSplit(file())).toMatchObject({ readable: false });
	stubs.splice(0).forEach((stub) => stub.mockRestore());
	stubs.push(
		spyOn(Input.prototype, "getPrimaryVideoTrack").mockResolvedValue(shq7()),
		spyOn(Input.prototype, "getPrimaryAudioTrack").mockResolvedValue(null),
		spyOn(Input.prototype, "getMetadataTags").mockRejectedValue(new Error("no tags")),
	);
	expect(await probeFileForSplit(file())).toMatchObject({ readable: true, audio: null, createdAt: null });
	// No packets yet: a recording still being written.
	stubs.splice(0).forEach((stub) => stub.mockRestore());
	stubs.push(spyOn(Input.prototype, "getPrimaryVideoTrack").mockResolvedValue(shq7({ fps: 0, duration: 0 })), spyOn(Input.prototype, "getPrimaryAudioTrack").mockResolvedValue(null));
	expect(await probeFileForSplit(file())).toMatchObject({ readable: false });
});

test("a stopped probe throws instead of calling the file unreadable (#1621)", async () => {
	const controller = new AbortController();
	stubs.push(spyOn(Input.prototype, "getPrimaryVideoTrack").mockImplementation(async () => {
		controller.abort();
		throw new Error("read stopped");
	}));
	await expect(probeFileForSplit(file(), controller.signal)).rejects.toThrow();
});
