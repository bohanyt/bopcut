import { describe, expect, test } from "bun:test";
import { ALL_FORMATS, BlobSource, EncodedPacket, EncodedPacketSink, EncodedVideoPacketSource, Input, Output, WebMOutputFormat } from "mediabunny";
import { type ExportStorage, createExportOutput, releaseExportFile } from "./output-file";
import { fakeDisk, fakeLocks } from "./__tests__/fake-disk";

// A single black 16 × 16 VP9 keyframe, in place of browser encoding.
const FRAME = Uint8Array.from(atob("gkmDQgAA8AD2ADgkHBhKAAAwYAAAEL///UiMAA=="), (byte) => byte.charCodeAt(0));

/** Three frames of video into `output`, finalized. */
async function writeVideo({ output }: { output: Output }) {
	const track = new EncodedVideoPacketSource("vp9");
	output.addVideoTrack(track, { frameRate: 10 });
	await output.start();
	for (let i = 0; i < 3; i++) {
		await track.add(new EncodedPacket(FRAME, "key", i / 10, 0.1), i === 0
			? { decoderConfig: { codec: "vp09.00.10.08", codedWidth: 16, codedHeight: 16 } }
			: undefined);
	}
	track.close();
	await output.finalize();
}

async function packetCount({ file }: { file: Blob }) {
	const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
	try {
		const video = await input.getPrimaryVideoTrack();
		if (!video) throw new Error("Expected a video track");
		return (await Array.fromAsync(new EncodedPacketSink(video).packets())).length;
	} finally {
		input.dispose();
	}
}

describe("export output file", () => {
	test("without browser storage the video is held in memory", async () => {
		const sink = await createExportOutput({ extension: "webm" });
		expect(sink.onDisk).toBe(false);
		expect(await sink.file()).toBeNull();
		await writeVideo({ output: new Output({ format: new WebMOutputFormat(), target: sink.target }) });
		const file = await sink.file();
		if (!file) throw new Error("Expected a video");
		expect(await packetCount({ file })).toBe(3);
	});

	test("on disk it is written as it encodes, held while used and removed once released", async () => {
		const { storage, files } = fakeDisk();
		const { locks, held } = fakeLocks();
		const sink = await createExportOutput({ extension: "webm", storage, locks });
		expect(sink.onDisk).toBe(true);
		const [name] = files.keys();
		expect(name).toMatch(/^\d+-[0-9a-f-]+\.webm$/);
		expect(held.size).toBe(1);
		await writeVideo({ output: new Output({ format: new WebMOutputFormat(), target: sink.target }) });
		const file = await sink.file();
		if (!file) throw new Error("Expected a video");
		expect(file.size).toBe(files.get(name)?.byteLength ?? -1);
		expect(await packetCount({ file })).toBe(3);
		releaseExportFile({ file });
		await Bun.sleep(0);
		expect([...files.keys()]).toEqual([]);
		expect(held.size).toBe(0);
		// Released twice, or a video in memory: nothing happens.
		releaseExportFile({ file });
		releaseExportFile({ file: new Blob(["x"]) });
	});

	test("a downloaded file stays until the download had time to read it", async () => {
		const { storage, files } = fakeDisk();
		const sink = await createExportOutput({ extension: "webm", storage, locks: fakeLocks().locks });
		await writeVideo({ output: new Output({ format: new WebMOutputFormat(), target: sink.target }) });
		const file = await sink.file();
		releaseExportFile({ file, afterMs: 20 });
		await Bun.sleep(0);
		expect(files.size).toBe(1);
		await Bun.sleep(60);
		expect(files.size).toBe(0);
	});

	test("each export removes the files no tab holds any more", async () => {
		const { storage, files } = fakeDisk();
		const { locks } = fakeLocks();
		// Left by a tab that closed, and one another tab is still writing.
		files.set("1-left.mp4", new Uint8Array(4));
		const other = await createExportOutput({ extension: "mp4", storage, locks });
		const [writing] = [...files.keys()].filter((name) => name !== "1-left.mp4");
		await createExportOutput({ extension: "mp4", storage, locks });
		expect(files.has("1-left.mp4")).toBe(false);
		expect(files.has(writing)).toBe(true);
		expect(files.size).toBe(2);
		await other.discard();
		expect(files.has(writing)).toBe(false);
	});

	test("without Web Locks only files a day old are removed", async () => {
		const { storage, files } = fakeDisk();
		const now = 3 * 24 * 60 * 60_000;
		files.set("0-old.mp4", new Uint8Array(1));
		files.set(`${now - 60_000}-recent.mp4`, new Uint8Array(1));
		await createExportOutput({ extension: "mp4", storage, now });
		expect(files.has("0-old.mp4")).toBe(false);
		expect(files.has(`${now - 60_000}-recent.mp4`)).toBe(true);
	});

	test("a cancelled export leaves no file", async () => {
		const { storage, files } = fakeDisk();
		const { locks, held } = fakeLocks();
		const sink = await createExportOutput({ extension: "webm", storage, locks });
		const output = new Output({ format: new WebMOutputFormat(), target: sink.target });
		const track = new EncodedVideoPacketSource("vp9");
		output.addVideoTrack(track, { frameRate: 10 });
		await output.start();
		await track.add(new EncodedPacket(FRAME, "key", 0, 0.1), { decoderConfig: { codec: "vp09.00.10.08", codedWidth: 16, codedHeight: 16 } });
		await sink.discard(output.cancel());
		expect(files.size).toBe(0);
		expect(held.size).toBe(0);
		// Never started: the stream is closed here.
		const unused = await createExportOutput({ extension: "webm", storage, locks });
		await unused.discard();
		expect(files.size).toBe(0);
	});

	test("a storage that cannot be used falls back to memory", async () => {
		const failing: ExportStorage = { getDirectory: async () => { throw new DOMException("blocked", "SecurityError"); } };
		expect((await createExportOutput({ extension: "mp4", storage: failing })).onDisk).toBe(false);
		const { storage, files } = fakeDisk();
		const { locks, held } = fakeLocks();
		const plain: ExportStorage = {
			getDirectory: async () => ({
				getDirectoryHandle: async () => {
					const folder = await (await storage.getDirectory()).getDirectoryHandle("exports");
					return {
						...folder,
						// eslint-disable-next-line opencut/prefer-object-params -- the browser's API takes (name, options).
						getFileHandle: async (name: string, options?: { create?: boolean }) => ({ getFile: (await folder.getFileHandle(name, options)).getFile }),
					};
				},
			}),
		};
		// A browser without writable files: the empty file and its lock go again.
		expect((await createExportOutput({ extension: "mp4", storage: plain, locks })).onDisk).toBe(false);
		expect(files.size).toBe(0);
		expect(held.size).toBe(0);
	});
});
