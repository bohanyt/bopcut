import { expect, mock, spyOn, test } from "bun:test";
import {
	AudioSample, AudioSampleSink, BlobSource, BufferTarget, EncodedAudioPacketSource, EncodedPacket, EncodedPacketSink, EncodedVideoPacketSource,
	Input, InputAudioTrack, InputVideoTrack, MP4, Mp4OutputFormat, Output, StreamSource, VideoSample, VideoSampleSink,
} from "mediabunny";
import { toast } from "sonner";
import { getRaisedProjectFpsForImportedMedia } from "@/fps/utils";
import { storageService } from "@/services/storage/service";
import { STORAGE_FULL, UNSUPPORTED_TYPE, conversionMessage, processMediaFile } from "./processing";
import { releaseMediaAssetUrls } from "./url-release";
import { HEIF_UNSUPPORTED, VIDEO_CONTAINER_UNSUPPORTED, sniffUnreadableFormat } from "./file-format";
import { withFirstVideoFrame } from "./video-probe";

const allowStorage = () => spyOn(storageService, "canStoreFile")
	.mockResolvedValue({ canStore: true, availableBytes: null, reason: "estimate-unavailable" });

/** Bun has no audio decoder: the tracks decode as in a browser that has one, each giving one sample. */
const decodableAudio = () => [
	spyOn(InputAudioTrack.prototype, "canDecode").mockResolvedValue(true),
	spyOn(AudioSampleSink.prototype, "samples").mockImplementation(async function* () {
		yield Object.create(AudioSample.prototype, { close: { value: () => {} } });
	}),
];

/** The audio element that reads a sound file's length: `duration`, or a load error when it is null. */
function stubAudioElement(duration: number | null) {
	const original = Object.getOwnPropertyDescriptor(globalThis, "document");
	const element = {
		duration: duration ?? Number.NaN,
		onloadedmetadata: null as (() => void) | null,
		onerror: null as (() => void) | null,
		removeAttribute: () => {},
		load() {
			queueMicrotask(() => (duration === null ? this.onerror?.() : this.onloadedmetadata?.()));
		},
		set src(_value: string) {},
	};
	const createElement = mock(() => element);
	Object.defineProperty(globalThis, "document", { value: { createElement }, configurable: true, writable: true });
	return {
		createElement,
		restore() {
			if (original) Object.defineProperty(globalThis, "document", original);
			else Reflect.deleteProperty(globalThis, "document");
		},
	};
}

test.each([
	["video/webm", undefined, "webm", "application/octet-stream", true],
	["video/mp4", undefined, "mp4", "image/gif", false],
	["video/mp4", "20", "mp4", "image/gif", true],
] as const)("imports GIF conversion as %s with source cadence %p", async (mime, cadence, extension, originalMime, variableDelay) => {
	const file = new File(["GIF"], "overlay.GIF", { type: originalMime, lastModified: 1234 });
	const track: InputVideoTrack = Object.create(InputVideoTrack.prototype, {
		displayWidth: { value: 16 },
		displayHeight: { value: 16 },
		canDecode: { value: async () => true },
		getFirstTimestamp: { value: async () => 0 },
		computeDuration: { value: async () => 1 },
	});
	const headers = new Headers({ "Content-Type": mime });
	if (cadence) headers.set("X-Bopencut-GIF-FPS", cadence);
	if (variableDelay) headers.set("X-Bopencut-GIF-Variable-Delay", "1");
	const stubs = [
		allowStorage(),
		spyOn(globalThis, "fetch").mockResolvedValue(new Response("converted", { headers })),
		spyOn(Input.prototype, "getPrimaryVideoTrack").mockResolvedValue(track),
		spyOn(Input.prototype, "getPrimaryAudioTrack").mockResolvedValue(null),
		spyOn(EncodedPacketSink.prototype, "getPacket").mockResolvedValue(new EncodedPacket(Uint8Array.of(1), "key", 0, 1)),
		spyOn(EncodedPacketSink.prototype, "getNextPacket").mockResolvedValue(null),
		spyOn(VideoSampleSink.prototype, "samples").mockImplementation(async function* () {
			yield Object.create(VideoSample.prototype, { close: { value: () => {} } });
		}),
		...packetsAt(cadence ? 100 : 12),
	];
	try {
		const imported = await processMediaFile({ file, signal: new AbortController().signal });
		try {
			expect(imported).toMatchObject({ name: `overlay.${extension}`, type: "video", duration: 1, hasAudio: false, fps: cadence ? Number(cadence) : expect.closeTo(12, 9) });
			expect(imported?.file.type).toBe(mime);
			expect(imported?.hasVariableGifDelay).toBe(variableDelay ? true : undefined);
			// The GIF as chosen, so choosing it again reuses this asset without converting it again.
			expect(imported?.importedFrom).toEqual({ name: "overlay.GIF", size: 3, lastModified: 1234 });
			expect(await (imported?.file as File | undefined)?.text()).toBe("converted");
			if (imported) {
				expect(getRaisedProjectFpsForImportedMedia({
					currentFps: { numerator: 30, denominator: 1 },
					importedAssets: [imported],
				})).toBeNull();
			}
		} finally {
			if (imported) releaseMediaAssetUrls(imported);
		}
	} finally {
		for (const stub of stubs) stub.mockRestore();
	}
});

test.each(["usable", "unsupported", "corrupt", "absent", "hdr"] as const)("video import with %s audio retains the original and measured FPS without a thumbnail", async (kind) => {
	// "hdr": usable audio in an HLG video, which gets a notice that it is shown as SDR.
	const audio = kind === "hdr" ? "usable" : kind;
	const file = new File(["video"], "footage.mkv", { type: "application/octet-stream" });
	const fps = 30_000 / 1_001;
	const videoTrack: InputVideoTrack = Object.create(InputVideoTrack.prototype, {
		displayWidth: { value: 16 },
		displayHeight: { value: 9 },
		canDecode: { value: async () => true },
		codec: { value: "avc" },
		getFirstTimestamp: { value: async () => 2 },
		computeDuration: { value: async () => 3 },
		getColorSpace: { value: async () => ({ transfer: kind === "hdr" ? "hlg" : "bt709" }) },
	});
	const audioTrack: InputAudioTrack = Object.create(InputAudioTrack.prototype, {
		canDecode: { value: async () => audio !== "unsupported" },
		getFirstTimestamp: { value: async () => 0 },
		computeDuration: { value: async () => 4 },
	});
	const closeFrame = mock(() => {});
	const frame: VideoSample = Object.create(VideoSample.prototype, { close: { value: closeFrame } });
	const closeAudio = mock(() => {});
	const sample: AudioSample = Object.create(AudioSample.prototype, { close: { value: closeAudio } });
	const warn = spyOn(toast, "warning");
	const videoRead = spyOn(VideoSampleSink.prototype, "samples").mockImplementation(async function* () { yield frame; });
	const returnAudio = mock(() => {});
	const audioRead = spyOn(AudioSampleSink.prototype, "samples").mockImplementation(async function* () {
		try {
			if (audio === "corrupt") throw new Error("Invalid audio packet");
			yield sample;
		} finally {
			returnAudio();
		}
	});
	const stubs = [
		// A timestamp lookup can return no audio for a valid codec's priming packet.
		spyOn(AudioSampleSink.prototype, "getSample").mockResolvedValue(null),
		spyOn(Input.prototype, "getPrimaryVideoTrack").mockResolvedValue(videoTrack),
		spyOn(Input.prototype, "getPrimaryAudioTrack").mockResolvedValue(audio === "absent" ? null : audioTrack),
		spyOn(Input.prototype, "computeDuration").mockResolvedValue(4),
		spyOn(EncodedPacketSink.prototype, "getPacket").mockResolvedValue(new EncodedPacket(Uint8Array.of(1), "key", 2, 1)),
		spyOn(EncodedPacketSink.prototype, "getNextPacket").mockResolvedValue(null),
		allowStorage(), warn, videoRead, audioRead, ...packetsAt(fps),
	];
	try {
		const imported = await processMediaFile({ file, signal: new AbortController().signal });
		try {
			expect(imported).toMatchObject({ type: "video", duration: audio === "usable" ? 4 : 3, fps: expect.closeTo(fps, 9), hasAudio: audio === "usable", thumbnailUrl: undefined });
			expect(imported?.file).toBe(file);
			expect(videoRead).toHaveBeenCalledWith(2);
			expect(closeFrame).toHaveBeenCalledTimes(1);
			expect(closeAudio).toHaveBeenCalledTimes(audio === "usable" ? 1 : 0);
			expect(returnAudio).toHaveBeenCalledTimes(audio === "usable" || audio === "corrupt" ? 1 : 0);
			expect(warn).toHaveBeenCalledTimes(audio === "unsupported" || audio === "corrupt" || kind === "hdr" ? 1 : 0);
			if (kind === "hdr") expect(warn.mock.calls[0][0]).toContain("HDR");
		} finally {
			if (imported) releaseMediaAssetUrls(imported);
		}
	} finally {
		for (const stub of stubs) stub.mockRestore();
	}
});

test.each(["application/octet-stream", "video/mp4"])("corrupt video with type %s is never given an asset URL", async (type) => {
	const allow = allowStorage();
	const create = spyOn(URL, "createObjectURL");
	const dispose = spyOn(Input.prototype, "dispose");
	try {
		const signal = new AbortController().signal;
		const file = new File(["not video"], "footage.mp4", { type });
		const asset = await processMediaFile({ file, signal });
		try {
			expect(asset).toBeNull();
			expect(create).not.toHaveBeenCalled();
			// Only the video probe's input: a file that does not open is not opened again to look for sound (#1636).
			expect(dispose).toHaveBeenCalledTimes(1);
		} finally {
			if (asset) releaseMediaAssetUrls(asset);
		}
	} finally {
		dispose.mockRestore();
		create.mockRestore();
		allow.mockRestore();
	}
});

/** Stubs the packets the frame rate estimate reads: a steady stream at `rate`. */
function packetsAt(rate: number) {
	const packet = (index: number) => new EncodedPacket(Uint8Array.of(1), index ? "delta" : "key", index / rate, 1 / rate);
	return [
		spyOn(EncodedPacketSink.prototype, "getFirstPacket").mockResolvedValue(packet(0)),
		spyOn(EncodedPacketSink.prototype, "packets").mockImplementation(async function* () {
			for (let index = 0; index < 100; index++) yield packet(index);
		}),
	];
}

async function videoFile(timestamps = [0, 1], padLastPacket = false) {
	const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target: new BufferTarget() });
	const track = new EncodedVideoPacketSource("avc");
	output.addVideoTrack(track);
	const data = Uint8Array.from(atob("AAAAAWdkAAqs2V7ARAAAAwAEAAADAMg8SJZYAAAAAWjr48siwAAAAWWIhAAr//72c3wKa22xgQ=="), (byte) => byte.charCodeAt(0));
	await output.start();
	for (const [index, timestamp] of timestamps.entries()) {
		let packet = data;
		if (padLastPacket && index === timestamps.length - 1) {
			// A filler NAL unit puts the final packet outside the demuxer's metadata reads.
			packet = new Uint8Array(512 * 1024).fill(0xff);
			packet.set(data);
			packet.set([0, 0, 1, 0x0c], data.length);
			packet[packet.length - 1] = 0x80;
		}
		await track.add(new EncodedPacket(packet, index === 0 ? "key" : "delta", timestamp, 1), {
			decoderConfig: { codec: "avc1.64000a", codedWidth: 16, codedHeight: 16 },
		});
	}
	await output.finalize();
	if (!output.target.buffer) throw new Error("Missing video test data");
	return output.target.buffer;
}

test.each([false, true])("a truncated MP4 with an intact sample table is rejected (reordered: %p)", async (reordered) => {
	const video = await videoFile(reordered ? [0, 2, 1] : [0, 1]);
	const file = new File([video.slice(0, -8)], "truncated.mp4", { type: "video/mp4" });
	const allow = allowStorage();
	const canDecode = spyOn(InputVideoTrack.prototype, "canDecode").mockResolvedValue(true);
	const decode = spyOn(VideoSampleSink.prototype, "samples").mockImplementation(async function* () {
		yield Object.create(VideoSample.prototype, { close: { value: () => {} } });
	});
	const input = new Input({ source: new BlobSource(file), formats: [MP4] });
	try {
		expect(await input.computeDuration()).toBe(reordered ? 3 : 2);
		if (reordered) {
			const track = await input.getPrimaryVideoTrack();
			if (!track) throw new Error("Missing video test track");
			const sink = new EncodedPacketSink(track);
			const lastPresented = await sink.getPacket(Infinity);
			if (!lastPresented) throw new Error("Missing last presentation packet");
			expect(lastPresented.timestamp).toBe(2);
			await expect(sink.getNextPacket(lastPresented)).rejects.toThrow();
		}
		const reasons: string[] = [];
		const asset = await processMediaFile({ file, signal: new AbortController().signal, onFailure: (reason) => reasons.push(reason) });
		if (asset) releaseMediaAssetUrls(asset);
		expect(asset).toBeNull();
		// The same reason whether the last packet comes back short or its read fails.
		expect(reasons).toEqual(["The track has missing packet data"]);
		expect(decode).not.toHaveBeenCalled();
	} finally {
		input.dispose();
		decode.mockRestore();
		canDecode.mockRestore();
		allow.mockRestore();
	}
});

test.each(["unsupported", "empty decode"] as const)("valid container with %s picture is rejected", async (failure) => {
	const buffer = await videoFile();
	if (failure === "unsupported") {
		const bytes = new Uint8Array(buffer);
		// Change the sample entry to a ProRes codec ID that has no public VideoCodec.
		const entry = bytes.findIndex((byte, i) => byte === 0x61 && bytes[i + 1] === 0x76 &&
			bytes[i + 2] === 0x63 && bytes[i + 3] === 0x31 && bytes[i + 4] === 0);
		if (entry < 0) throw new Error("Missing AVC sample entry");
		bytes.set(new TextEncoder().encode("apch"), entry);
	}
	const file = new File([buffer], "footage.mp4", { type: "video/mp4" });
	const stubs = [
		allowStorage(),
		spyOn(InputVideoTrack.prototype, "canDecode").mockResolvedValue(failure !== "unsupported"),
		spyOn(VideoSampleSink.prototype, "samples").mockImplementation(async function* () {}),
	];
	const error = spyOn(toast, "error");
	try {
		const asset = await processMediaFile({ file, signal: new AbortController().signal });
		if (asset) releaseMediaAssetUrls(asset);
		expect(asset).toBeNull();
		expect(error).toHaveBeenCalledWith(`Couldn't process ${file.name}`, {
			description: expect.stringContaining(failure === "unsupported" ? "APCH" : "No video frames"),
		});
	} finally {
		error.mockRestore();
		for (const stub of stubs) stub.mockRestore();
	}
});

test("an audio-only MP4 or WebM, which the system calls video, is imported as audio", async () => {
	const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });
	const audio = new EncodedAudioPacketSource("aac");
	output.addAudioTrack(audio);
	await output.start();
	await audio.add(new EncodedPacket(Uint8Array.of(1, 2), "key", 0, 1), {
		decoderConfig: { codec: "mp4a.40.2", sampleRate: 44_100, numberOfChannels: 2, description: Uint8Array.of(0x12, 0x10) },
	});
	await output.finalize();
	if (!output.target.buffer) throw new Error("Missing audio test data");
	const file = new File([output.target.buffer], "audio-only.mp4", { type: "video/mp4" });
	const element = stubAudioElement(2.5);
	const stubs = [allowStorage(), ...decodableAudio()];
	const error = spyOn(toast, "error").mockImplementation(() => "");
	const reasons: string[] = [];
	try {
		const asset = await processMediaFile({ file, signal: new AbortController().signal, onFailure: (reason) => reasons.push(reason) });
		if (asset) releaseMediaAssetUrls(asset);
		// Not a video without a picture: the sound, as audio.
		expect(asset).toMatchObject({ name: "audio-only.mp4", type: "audio", duration: 2.5 });
		expect(asset?.width).toBeUndefined();
		expect(reasons).toEqual([]);
		expect(error).not.toHaveBeenCalled();
	} finally {
		for (const stub of stubs) stub.mockRestore();
		error.mockRestore();
		element.restore();
	}
});

test("an M4A cut short is refused with its reason, though the browser reports its full length", async () => {
	// The index at the start, as a phone or a download writes it: it still lists the packets a cut removed.
	const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target: new BufferTarget() });
	const audio = new EncodedAudioPacketSource("aac");
	output.addAudioTrack(audio);
	await output.start();
	for (let index = 0; index < 50; index++) {
		await audio.add(new EncodedPacket(new Uint8Array(200).fill(index + 1), "key", index * 0.05, 0.05), {
			decoderConfig: { codec: "mp4a.40.2", sampleRate: 44_100, numberOfChannels: 2, description: Uint8Array.of(0x12, 0x10) },
		});
	}
	await output.finalize();
	const whole = output.target.buffer;
	if (!whole) throw new Error("Missing audio test data");
	const element = stubAudioElement(2.5);
	const stubs = [allowStorage(), ...decodableAudio()];
	const error = spyOn(toast, "error").mockImplementation(() => "");
	const reasons: string[] = [];
	const imported = (bytes: ArrayBuffer) => processMediaFile({
		file: new File([bytes], "take.m4a", { type: "audio/mp4" }), signal: new AbortController().signal, onFailure: (reason) => reasons.push(reason),
	});
	try {
		const cut = await imported(whole.slice(0, whole.byteLength - 4000));
		expect(cut).toBeNull();
		expect(reasons).toEqual(["The track has missing packet data"]);
		expect(error).toHaveBeenCalledTimes(1);

		const asset = await imported(whole);
		if (asset) releaseMediaAssetUrls(asset);
		expect(asset).toMatchObject({ name: "take.m4a", type: "audio", duration: 2.5 });
		expect(reasons).toHaveLength(1);
	} finally {
		for (const stub of stubs) stub.mockRestore();
		error.mockRestore();
		element.restore();
	}
});

test.each([
	["a format the reader does not know (AIFF)", "aiff"],
	["a codec the browser cannot decode", "codec"],
	["a first packet that does not decode", "packet"],
	["no sound track", "no track"],
] as const)("a sound file with %s is refused with its reason, before the browser is asked its length", async (_, kind) => {
	const file = new File(["FORM....AIFF"], "take.aiff", { type: "audio/aiff" });
	const track: InputAudioTrack = Object.create(InputAudioTrack.prototype, {
		canDecode: { value: async () => kind !== "codec" },
		getFirstTimestamp: { value: async () => 0 },
	});
	const element = stubAudioElement(3);
	const createUrl = spyOn(URL, "createObjectURL");
	const error = spyOn(toast, "error").mockImplementation(() => "");
	const stubs = [
		allowStorage(),
		spyOn(AudioSampleSink.prototype, "samples").mockImplementation(async function* () {}),
		...(kind === "aiff" ? [] : [
			spyOn(Input.prototype, "getPrimaryAudioTrack").mockResolvedValue(kind === "no track" ? null : track),
			spyOn(Input.prototype, "getFormat").mockResolvedValue(Object.create(null)),
		]),
	];
	const reasons: string[] = [];
	try {
		const asset = await processMediaFile({ file, signal: new AbortController().signal, onFailure: (reason) => reasons.push(reason) });
		if (asset) releaseMediaAssetUrls(asset);
		expect(asset).toBeNull();
		const reason = kind === "no track" ? "No audio track found" : "This sound cannot be decoded here. Convert it to WAV, MP3, M4A or FLAC.";
		expect(reasons).toEqual([reason]);
		expect(error).toHaveBeenCalledWith("Couldn't process take.aiff", { description: reason });
		// Refused before a URL or an audio element is made for it.
		expect(createUrl).not.toHaveBeenCalled();
		expect(element.createElement).not.toHaveBeenCalled();
	} finally {
		for (const stub of stubs) stub.mockRestore();
		createUrl.mockRestore();
		error.mockRestore();
		element.restore();
	}
});

test("an H.264 file in a browser without an H.264 decoder says to open another browser, not to convert to H.264", async () => {
	const track: InputVideoTrack = Object.create(InputVideoTrack.prototype, {
		codec: { value: "avc" }, canDecode: { value: async () => false },
	});
	const stubs = [allowStorage(), spyOn(Input.prototype, "getPrimaryVideoTrack").mockResolvedValue(track), spyOn(toast, "error")];
	const reasons: string[] = [];
	try {
		const file = new File(["mp4"], "clip.mp4", { type: "video/mp4" });
		expect(await processMediaFile({ file, signal: new AbortController().signal, onFailure: (reason) => reasons.push(reason) })).toBeNull();
		expect(reasons).toEqual(["H.264 cannot be decoded in this browser. Open the editor in Chrome, Edge or Safari, or convert the file to VP9 WebM."]);
		expect(stubs[2]).toHaveBeenCalledWith("Couldn't process clip.mp4", { description: reasons[0] });
	} finally {
		for (const stub of stubs) stub.mockRestore();
	}
});

/** WebCodecs as in a browser that has it; `h264` is what it says about plain H.264. Bun has none. */
function stubVideoDecoder({ h264 }: { h264: boolean }) {
	const saved = Object.getOwnPropertyDescriptor(globalThis, "VideoDecoder");
	Object.defineProperty(globalThis, "VideoDecoder", {
		value: { isConfigSupported: async () => ({ supported: h264 }) }, configurable: true, writable: true,
	});
	return {
		mockRestore() {
			if (saved) Object.defineProperty(globalThis, "VideoDecoder", saved);
			else Reflect.deleteProperty(globalThis, "VideoDecoder");
		},
	};
}

/** A file whose video track the browser cannot decode, then (once converted, unless `stillUndecodable`) one it can. */
function conversionStubs(
	response: Response | ((url: string, init: RequestInit) => Promise<Response>),
	{ h264 = false, stillUndecodable = false, unopened = false, decodableWhen, ffmpeg = () => Promise.resolve(Response.json({ ok: true })) }: {
		h264?: boolean;
		stillUndecodable?: boolean;
		/** The file as chosen does not even open. */
		unopened?: boolean;
		decodableWhen?: () => boolean;
		/** The answer to the check for FFmpeg that comes before a file is sent. */
		ffmpeg?: () => Promise<Response>;
	} = {},
) {
	const undecodable: InputVideoTrack = Object.create(InputVideoTrack.prototype, {
		codec: { value: null }, internalCodecId: { value: "SHQ7" }, canDecode: { value: async () => false },
	});
	const decodable: InputVideoTrack = Object.create(InputVideoTrack.prototype, {
		displayWidth: { value: 16 },
		displayHeight: { value: 16 },
		canDecode: { value: async () => true },
		getFirstTimestamp: { value: async () => 0 },
		computeDuration: { value: async () => 2 },
	});
	const videoDecoder = stubVideoDecoder({ h264 });
	const fetchStub = spyOn(globalThis, "fetch").mockImplementation((async (url: string, init: RequestInit) => {
		if (init?.method !== "POST") return ffmpeg();
		return typeof response === "function" ? response(url, init) : response;
	}) as unknown as typeof fetch);
	/** The files sent for conversion, after the check for FFmpeg. */
	const posts = () => fetchStub.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "POST") as [string, RequestInit][];
	const videoTrack = spyOn(Input.prototype, "getPrimaryVideoTrack");
	if (decodableWhen) videoTrack.mockImplementation(async () => (decodableWhen() ? decodable : undecodable));
	else (unopened ? videoTrack.mockRejectedValueOnce(new Error("Input has an unsupported or unrecognizable format.")) : videoTrack.mockResolvedValueOnce(undecodable)).mockResolvedValue(stillUndecodable ? undecodable : decodable);
	return {
		fetch: fetchStub,
		posts,
		videoDecoder,
		stubs: [
			allowStorage(),
			fetchStub,
			videoTrack,
			videoDecoder,
			spyOn(Input.prototype, "getPrimaryAudioTrack").mockResolvedValue(null),
			spyOn(EncodedPacketSink.prototype, "getPacket").mockResolvedValue(new EncodedPacket(Uint8Array.of(1), "key", 0, 1)),
			spyOn(EncodedPacketSink.prototype, "getNextPacket").mockResolvedValue(null),
			spyOn(VideoSampleSink.prototype, "samples").mockImplementation(async function* () {
				yield Object.create(VideoSample.prototype, { close: { value: () => {} } });
			}),
			...packetsAt(60),
		],
	};
}

test("a video the browser cannot decode is converted on the editor's server and imported as the converted file (#1605)", async () => {
	const { fetch, posts, stubs } = conversionStubs(new Response("converted", { headers: { "Content-Type": "video/webm" } }));
	const file = new File(["shq"], "camera (2).mov", { type: "video/quicktime", lastModified: 1234 });
	try {
		const imported = await processMediaFile({ file, signal: new AbortController().signal });
		try {
			// FFmpeg is asked for first, then the file is sent.
			expect(fetch.mock.calls[0]?.[0]).toBe("/api/agent/video-convert");
			expect((fetch.mock.calls[0]?.[1] as RequestInit).method).toBeUndefined();
			expect(posts()).toHaveLength(1);
			const [url, init] = posts()[0];
			expect(url).toBe("/api/agent/video-convert");
			expect(init.method).toBe("POST");
			expect(init.body).toBe(file);
			// This browser has no H.264 decoder either: the server is asked for VP9.
			expect(new Headers(init.headers).get("X-Bopencut-Video-Target")).toBe("vp9");
			expect(imported).toMatchObject({ name: "camera (2).webm", type: "video", duration: 2, fps: expect.closeTo(60, 9) });
			expect(imported?.file.type).toBe("video/webm");
			expect(await (imported?.file as File | undefined)?.text()).toBe("converted");
			// The file as chosen, so choosing it again reuses this asset without converting it again.
			expect(imported?.importedFrom).toEqual({ name: "camera (2).mov", size: 3, lastModified: 1234 });
		} finally {
			if (imported) releaseMediaAssetUrls(imported);
		}
	} finally {
		for (const stub of stubs) stub.mockRestore();
	}
});

test.each([
	[422, { error: "The video could not be converted: ffmpeg failed: Invalid data found" }, "The video could not be converted: ffmpeg failed: Invalid data found"],
] as const)("a conversion answered with HTTP %d refuses the file with the right reason (#1605)", async (status, body, reason) => {
	const { stubs } = conversionStubs(Response.json(body, { status }));
	const error = spyOn(toast, "error");
	const reasons: string[] = [];
	try {
		const file = new File(["shq"], "camera.mov", { type: "video/quicktime" });
		expect(await processMediaFile({ file, signal: new AbortController().signal, onFailure: (why) => reasons.push(why) })).toBeNull();
		// Without FFmpeg the codec's own reason stands; a failed conversion says why it failed.
		expect(reasons).toEqual([reason]);
		expect(error).toHaveBeenCalledWith("Couldn't process camera.mov", { description: reason });
	} finally {
		error.mockRestore();
		for (const stub of stubs) stub.mockRestore();
	}
});

test.each([
	["the check before the upload", { ffmpeg: () => Promise.resolve(Response.json({ error: "ffmpeg was not found. Install it or set BOPENCUT_FFMPEG." }, { status: 503 })) }, 0],
	["the conversion itself", {}, 1],
] as const)("a server without FFmpeg, as %s says, refuses the file with a way to Setup (#1633)", async (_, options, sent) => {
	const { posts, stubs } = conversionStubs(Response.json({ error: "ffmpeg was not found. Install it or set BOPENCUT_FFMPEG." }, { status: 503 }), options);
	const error = spyOn(toast, "error");
	const loading = spyOn(toast, "loading");
	// Bun has no window: the one the Setup action opens a tab with.
	const open = mock((..._args: unknown[]) => null);
	const savedWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
	Object.defineProperty(globalThis, "window", { value: { open }, configurable: true, writable: true });
	const reasons: string[] = [];
	try {
		const file = new File(["shq"], "camera.mov", { type: "video/quicktime" });
		expect(await processMediaFile({ file, signal: new AbortController().signal, onFailure: (why) => reasons.push(why) })).toBeNull();
		// Told by the check, the file is not uploaded and no conversion toast appears.
		expect(posts()).toHaveLength(sent);
		if (!sent) expect(loading).not.toHaveBeenCalled();
		const needed = "Converting this video needs FFmpeg, which was not found. Install it, restart the editor, then import the file again.";
		expect(reasons).toEqual([needed]);
		const [title, details] = error.mock.calls[0] as [string, { description: string; action: { label: string; onClick: () => void } }];
		expect([title, details.description, details.action.label]).toEqual(["Couldn't process camera.mov", needed, "Open Setup"]);
		details.action.onClick();
		expect(open).toHaveBeenCalledWith("/?tab=setup", "_blank", "noopener");
	} finally {
		if (savedWindow) Object.defineProperty(globalThis, "window", savedWindow);
		else Reflect.deleteProperty(globalThis, "window");
		loading.mockRestore();
		error.mockRestore();
		for (const stub of stubs) stub.mockRestore();
	}
});

test.each([
	["the check before the upload", "FFmpeg could not start on this computer (exit code 3221225781). Reinstall FFmpeg, or set BOPENCUT_FFMPEG to a working copy.", 0],
	["the conversion itself", "FFmpeg on this computer has no VP9 (libvpx-vp9) encoder. Install an FFmpeg build that includes it, then import again.", 1],
] as const)("an FFmpeg that cannot convert, as %s says, refuses the file with the server's reason and a way to Setup (#1607)", async (_, reason, sent) => {
	const refused = () => Promise.resolve(Response.json({ error: reason }, { status: 503 }));
	const { posts, stubs } = conversionStubs(Response.json({ error: reason }, { status: 503 }), sent ? {} : { ffmpeg: refused });
	const error = spyOn(toast, "error");
	const reasons: string[] = [];
	try {
		const file = new File(["shq"], "camera.mov", { type: "video/quicktime" });
		expect(await processMediaFile({ file, signal: new AbortController().signal, onFailure: (why) => reasons.push(why) })).toBeNull();
		expect(posts()).toHaveLength(sent);
		expect(reasons).toEqual([reason]);
		const [, details] = error.mock.calls[0] as [string, { description: string; action?: { label: string } }];
		expect([details.description, details.action?.label]).toEqual([reason, "Open Setup"]);
	} finally {
		error.mockRestore();
		for (const stub of stubs) stub.mockRestore();
	}
});

test("a check for FFmpeg that cannot reach the server still sends the file (#1633)", async () => {
	const { posts, stubs } = conversionStubs(new Response("converted", { headers: { "Content-Type": "video/webm" } }), {
		ffmpeg: () => Promise.reject(new TypeError("Failed to fetch")),
	});
	const warn = spyOn(console, "warn").mockImplementation(() => {});
	try {
		const imported = await processMediaFile({ file: new File(["shq"], "camera.mov", { type: "video/quicktime" }), signal: new AbortController().signal });
		expect(imported?.name).toBe("camera.webm");
		expect(posts()).toHaveLength(1);
		if (imported) releaseMediaAssetUrls(imported);
	} finally {
		warn.mockRestore();
		for (const stub of stubs) stub.mockRestore();
	}
});

test("a browser that decodes H.264 asks for no target; one without WebCodecs sends nothing to convert (#1605)", async () => {
	const withH264 = conversionStubs(new Response("converted", { headers: { "Content-Type": "video/mp4" } }), { h264: true });
	try {
		const imported = await processMediaFile({ file: new File(["prores"], "grade.mov", { type: "video/quicktime" }), signal: new AbortController().signal });
		expect(imported).toMatchObject({ name: "grade.mp4" });
		expect(new Headers(withH264.posts()[0][1].headers).get("X-Bopencut-Video-Target")).toBeNull();
		if (imported) releaseMediaAssetUrls(imported);
	} finally {
		for (const stub of withH264.stubs) stub.mockRestore();
	}
	const noWebCodecs = conversionStubs(new Response("converted", { headers: { "Content-Type": "video/webm" } }));
	noWebCodecs.videoDecoder.mockRestore();
	const error = spyOn(toast, "error");
	try {
		expect(await processMediaFile({ file: new File(["shq"], "camera.mov", { type: "video/quicktime" }), signal: new AbortController().signal })).toBeNull();
		expect(noWebCodecs.fetch).not.toHaveBeenCalled();
		expect(error).toHaveBeenCalledWith("Couldn't process camera.mov", { description: "SHQ7 cannot be decoded in this browser. Convert it to VP9 WebM with alpha to keep its transparency, or to H.264 MP4 if it has none." });
	} finally {
		error.mockRestore();
		for (const stub of noWebCodecs.stubs) stub.mockRestore();
	}
});

test("a converted file this browser still cannot decode is refused with the original's name and reason (#1605)", async () => {
	const { posts, stubs } = conversionStubs(new Response("converted", { headers: { "Content-Type": "video/webm" } }), { stillUndecodable: true });
	const error = spyOn(toast, "error");
	const reasons: string[] = [];
	try {
		const file = new File(["shq"], "camera.mov", { type: "video/quicktime" });
		expect(await processMediaFile({ file, signal: new AbortController().signal, onFailure: (why) => reasons.push(why) })).toBeNull();
		expect(posts()).toHaveLength(1);
		expect(reasons).toEqual(["SHQ7 cannot be decoded in this browser. Convert it to VP9 WebM with alpha to keep its transparency, or to H.264 MP4 if it has none."]);
		expect(error).toHaveBeenCalledWith("Couldn't process camera.mov", { description: reasons[0] });
	} finally {
		error.mockRestore();
		for (const stub of stubs) stub.mockRestore();
	}
});

test("cancelling while a video is converted gives no reason and no toast (#1605)", async () => {
	const controller = new AbortController();
	const { stubs } = conversionStubs(() => {
		controller.abort();
		return Promise.reject(new DOMException("aborted", "AbortError"));
	});
	const error = spyOn(toast, "error");
	const reasons: string[] = [];
	try {
		const file = new File(["shq"], "camera.mov", { type: "video/quicktime" });
		expect(await processMediaFile({ file, signal: controller.signal, onFailure: (why) => reasons.push(why) })).toBeNull();
		expect(reasons).toEqual([]);
		expect(error).not.toHaveBeenCalled();
	} finally {
		error.mockRestore();
		for (const stub of stubs) stub.mockRestore();
	}
});

test("the conversion toast says when a video waits, how far it is, and about how long is left (#1627)", () => {
	expect(conversionMessage("clip.mov", null)).toEqual({ title: "Converting clip.mov so this browser can play it…" });
	expect(conversionMessage("clip.mov", { stage: "waiting" })).toEqual({ title: "clip.mov waits for another video to finish converting…" });
	expect(conversionMessage("clip.mov", { stage: "waiting" }, 2)).toEqual({ title: "clip.mov waits its turn to convert (2 ahead)…" });
	expect(conversionMessage("clip.mov", { stage: "converting", fraction: null, secondsLeft: null })).toEqual({ title: "Converting clip.mov so this browser can play it…" });
	expect(conversionMessage("clip.mov", { stage: "converting", fraction: 0.428, secondsLeft: null })).toEqual({ title: "Converting clip.mov: 42%" });
	expect(conversionMessage("clip.mov", { stage: "converting", fraction: 0.5, secondsLeft: 40 })).toEqual({ title: "Converting clip.mov: 50%", description: "About 40 s left" });
	expect(conversionMessage("clip.mov", { stage: "converting", fraction: 0.1, secondsLeft: 600 })).toEqual({ title: "Converting clip.mov: 10%", description: "About 10 min left" });
});

test("videos are converted one at a time, and one cancelled from its toast while it waits keeps the order (#1627)", async () => {
	let converted = false;
	const sent: { name: string; id: string | null; answer: (response: Response) => void }[] = [];
	const { posts, stubs } = conversionStubs((_url, init) => new Promise<Response>((resolve, reject) => {
		sent.push({ name: (init.body as File).name, id: new Headers(init.headers).get("X-Bopencut-Convert-Id"), answer: resolve });
		init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
	}), { decodableWhen: () => converted });
	const loading = spyOn(toast, "loading");
	const error = spyOn(toast, "error");
	const until = async (check: () => boolean) => {
		for (let i = 0; i < 500 && !check(); i++) await Bun.sleep(1);
		expect(check()).toBe(true);
	};
	const toastOf = (name: string) => loading.mock.calls.findLast(([title]) => String(title).includes(name));
	const webm = () => new Response("converted", { headers: { "Content-Type": "video/webm" } });
	const reasons: string[] = [];
	try {
		const imports = ["a.mov", "b.mov", "c.mov"].map((name) => processMediaFile({
			file: new File(["shq"], name, { type: "video/quicktime" }), signal: new AbortController().signal, onFailure: (why) => reasons.push(why),
		}));
		await until(() => sent.length === 1 && !!toastOf("b.mov") && !!toastOf("c.mov"));
		expect(sent[0].name).toBe("a.mov");
		expect(sent[0].id).toMatch(/^convert-[\w-]+$/);
		expect(toastOf("b.mov")?.[0]).toBe("b.mov waits its turn to convert (1 ahead)…");
		expect(toastOf("c.mov")?.[0]).toBe("c.mov waits its turn to convert (2 ahead)…");
		const cancelB = (toastOf("b.mov")?.[1] as { action: { label: string; onClick: () => void } }).action;
		expect(cancelB.label).toBe("Cancel");
		cancelB.onClick();
		await until(() => reasons.length === 1);
		// The caller learns why; no error toast follows a cancel the user chose.
		expect(reasons).toEqual(["The conversion was cancelled"]);
		expect(error).not.toHaveBeenCalled();
		// c still waits for a: b leaving the queue does not let it start early, and c's toast counts one fewer ahead.
		await Bun.sleep(5);
		expect(sent).toHaveLength(1);
		expect(toastOf("c.mov")?.[0]).toBe("c.mov waits its turn to convert (1 ahead)…");
		converted = true;
		sent[0].answer(webm());
		await until(() => sent.length === 2);
		expect(sent[1].name).toBe("c.mov");
		sent[1].answer(webm());
		const [a, b, c] = await Promise.all(imports);
		expect(a?.name).toBe("a.webm");
		expect(b).toBeNull();
		expect(c?.name).toBe("c.webm");
		expect(posts()).toHaveLength(2);
		for (const asset of [a, c]) if (asset) releaseMediaAssetUrls(asset);
	} finally {
		loading.mockRestore();
		error.mockRestore();
		for (const stub of stubs) stub.mockRestore();
	}
});

/** The EventSource a browser has, recording its listeners; Bun has none. */
function stubEventSource() {
	const opened: { url: string; closed: boolean; emit: (type: string, data: unknown) => void }[] = [];
	class FakeEventSource {
		private listeners = new Map<string, (event: { data: string }) => void>();
		private record: (typeof opened)[number];
		constructor(url: string) {
			this.record = { url, closed: false, emit: (type, data) => this.listeners.get(type)?.({ data: JSON.stringify(data) }) };
			opened.push(this.record);
		}
		addEventListener(type: string, listener: (event: { data: string }) => void) {
			this.listeners.set(type, listener);
		}
		close() {
			this.record.closed = true;
		}
	}
	const saved = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
	Object.defineProperty(globalThis, "EventSource", { value: FakeEventSource, configurable: true, writable: true });
	return {
		opened,
		mockRestore() {
			if (saved) Object.defineProperty(globalThis, "EventSource", saved);
			else Reflect.deleteProperty(globalThis, "EventSource");
		},
	};
}

test("the conversion toast follows the server's progress, and one swiped away stays away (#1627)", async () => {
	let converted = false;
	const sent: { id: string | null; answer: (response: Response) => void }[] = [];
	const { stubs } = conversionStubs((_url, init) => new Promise<Response>((resolve) => {
		sent.push({ id: new Headers(init.headers).get("X-Bopencut-Convert-Id"), answer: resolve });
	}), { decodableWhen: () => converted });
	const events = stubEventSource();
	const loading = spyOn(toast, "loading");
	const dismiss = spyOn(toast, "dismiss");
	try {
		const importing = processMediaFile({ file: new File(["shq"], "clip.mov", { type: "video/quicktime" }), signal: new AbortController().signal });
		for (let i = 0; i < 500 && sent.length === 0; i++) await Bun.sleep(1);
		expect(events.opened.map((source) => source.url)).toEqual([`/api/agent/video-convert?progress=${sent[0].id}`]);
		events.opened[0].emit("progress", { stage: "converting", fraction: 0.5, secondsLeft: 40 });
		const [title, options] = loading.mock.calls.at(-1) as [string, { id: string; description?: string; onDismiss: () => void }];
		expect([title, options.description]).toEqual(["Converting clip.mov: 50%", "About 40 s left"]);
		expect(options.id).toBe(sent[0].id as string);
		options.onDismiss();
		const shown = loading.mock.calls.length;
		events.opened[0].emit("progress", { stage: "converting", fraction: 0.8, secondsLeft: 10 });
		expect(loading).toHaveBeenCalledTimes(shown);
		converted = true;
		sent[0].answer(new Response("converted", { headers: { "Content-Type": "video/webm" } }));
		const imported = await importing;
		expect(imported?.name).toBe("clip.webm");
		expect(events.opened[0].closed).toBe(true);
		expect(dismiss).toHaveBeenCalledWith(options.id);
		if (imported) releaseMediaAssetUrls(imported);
	} finally {
		loading.mockRestore();
		dismiss.mockRestore();
		events.mockRestore();
		for (const stub of stubs) stub.mockRestore();
	}
});

test("Cancel while an error answer is still read cancels instead of showing that error (#1627)", async () => {
	const { stubs } = conversionStubs((_url, init) => Promise.resolve(new Response(new ReadableStream({
		start(controller) {
			init.signal?.addEventListener("abort", () => controller.error(new DOMException("aborted", "AbortError")));
		},
	}), { status: 422, headers: { "Content-Type": "application/json" } })));
	const loading = spyOn(toast, "loading");
	const error = spyOn(toast, "error");
	const reasons: string[] = [];
	try {
		const importing = processMediaFile({
			file: new File(["shq"], "clip.mov", { type: "video/quicktime" }), signal: new AbortController().signal, onFailure: (why) => reasons.push(why),
		});
		for (let i = 0; i < 500 && loading.mock.calls.length === 0; i++) await Bun.sleep(1);
		await Bun.sleep(5);
		(loading.mock.calls.at(-1)?.[1] as unknown as { action: { onClick: () => void } }).action.onClick();
		expect(await importing).toBeNull();
		expect(reasons).toEqual(["The conversion was cancelled"]);
		expect(error).not.toHaveBeenCalled();
	} finally {
		loading.mockRestore();
		error.mockRestore();
		for (const stub of stubs) stub.mockRestore();
	}
});

test("a video refused for its codec is not opened again to look for sound (#1636)", async () => {
	// No editor server to convert on: the file is refused with its codec's reason.
	const { stubs } = conversionStubs(new Response("Not Found", { status: 404 }));
	const calls = (method: "getPrimaryVideoTrack" | "getPrimaryAudioTrack") =>
		(Input.prototype[method] as unknown as { mock: { calls: unknown[] } }).mock.calls.length;
	const error = spyOn(toast, "error");
	try {
		const file = new File(["shq"], "camera.mov", { type: "video/quicktime" });
		expect(await processMediaFile({ file, signal: new AbortController().signal })).toBeNull();
		// The picture track was found, so the file is no sound-only file: one open, no audio lookup.
		expect(calls("getPrimaryVideoTrack")).toBe(1);
		expect(calls("getPrimaryAudioTrack")).toBe(0);
		expect(error).toHaveBeenCalledWith("Couldn't process camera.mov", { description: "SHQ7 cannot be decoded in this browser. Convert it to VP9 WebM with alpha to keep its transparency, or to H.264 MP4 if it has none." });
	} finally {
		error.mockRestore();
		for (const stub of stubs) stub.mockRestore();
	}
});

test("a quiet import shows no error toast of its own but still says why (#1630)", async () => {
	const allow = allowStorage();
	const error = spyOn(toast, "error");
	const reasons: string[] = [];
	try {
		const file = new File(["text"], "notes.txt", { type: "text/plain" });
		expect(await processMediaFile({ file, signal: new AbortController().signal, quiet: true, onFailure: (why) => reasons.push(why) })).toBeNull();
		expect(reasons).toEqual(["The file type is not supported"]);
		expect(error).not.toHaveBeenCalled();
	} finally {
		error.mockRestore();
		allow.mockRestore();
	}
});

test("a truncated GLB is refused at import with its reason, not added to fail in the preview", async () => {
	const header = new Uint8Array(40);
	const view = new DataView(header.buffer);
	view.setUint32(0, 0x46546c67, true);
	view.setUint32(4, 2, true);
	view.setUint32(8, 7588, true);
	const stubs = [allowStorage(), spyOn(toast, "error")];
	try {
		const reasons: string[] = [];
		const imported = await processMediaFile({ file: new File([header], "truncated.glb"), signal: new AbortController().signal, onFailure: (reason) => reasons.push(reason) });
		expect(imported).toBeNull();
		expect(reasons).toEqual(["The 3D model file is incomplete or damaged"]);
		expect(stubs[1]).toHaveBeenCalledWith("Couldn't process truncated.glb", { description: "The 3D model file is incomplete or damaged. Export or download it again." });
	} finally {
		for (const stub of stubs) stub.mockRestore();
	}
});

test("a LUT is read whole at import: a good one comes in as a LUT, a damaged one is refused with its reason (#1809)", async () => {
	const stubs = [allowStorage(), spyOn(toast, "error")];
	try {
		const reasons: string[] = [];
		const take = (text: string) => processMediaFile({ file: new File([text], "film.cube"), signal: new AbortController().signal, onFailure: (reason) => reasons.push(reason) });
		expect(await take(`LUT_3D_SIZE 2\n${"0 0 0\n".repeat(8)}`)).toMatchObject({ name: "film.cube", type: "lut" });
		expect(await take(`LUT_3D_SIZE 2\n${"0 0 0\n".repeat(7)}`)).toBeNull();
		expect(reasons).toEqual(["The LUT is damaged: it has 7 colors instead of 8"]);
		expect(stubs[1]).toHaveBeenCalledTimes(1);
		expect(stubs[1]).toHaveBeenCalledWith("Failed to process film.cube", { description: "The LUT is damaged: it has 7 colors instead of 8." });
	} finally {
		for (const stub of stubs) stub.mockRestore();
	}
});

test("a GLB whose texture does not decode imports with a warning that names it", async () => {
	let jsonBytes = new TextEncoder().encode(JSON.stringify({ asset: { version: "2.0" }, images: [{ uri: "data:image/png;base64,CQkJCQ==" }] }));
	const padded = new Uint8Array(Math.ceil(jsonBytes.length / 4) * 4).fill(0x20);
	padded.set(jsonBytes);
	jsonBytes = padded;
	const glb = new Uint8Array(20 + jsonBytes.length);
	const view = new DataView(glb.buffer);
	view.setUint32(0, 0x46546c67, true);
	view.setUint32(4, 2, true);
	view.setUint32(8, glb.length, true);
	view.setUint32(12, jsonBytes.length, true);
	view.setUint32(16, 0x4e4f534a, true);
	glb.set(jsonBytes, 20);
	const original = globalThis.createImageBitmap;
	globalThis.createImageBitmap = (async () => { throw new Error("The source image could not be decoded."); }) as never;
	const stubs = [allowStorage(), spyOn(toast, "warning")];
	try {
		const imported = await processMediaFile({ file: new File([glb], "badskin.glb"), signal: new AbortController().signal });
		expect(imported?.name).toBe("badskin.glb");
		// Its picture is drawn when it comes into view.
		expect(imported?.thumbnailUrl).toBeUndefined();
		expect(stubs[1]).toHaveBeenCalledWith("badskin.glb: 1 texture(s) could not be read, so the model shows without them. Export it again with working pictures.");
		if (imported) releaseMediaAssetUrls(imported);
	} finally {
		globalThis.createImageBitmap = original;
		for (const stub of stubs) stub.mockRestore();
	}
});

test("a file of an unknown type or too big for storage is refused with its reason; a cancelled one gives none", async () => {
	const reasons: string[] = [];
	const onFailure = (reason: string) => reasons.push(reason);
	const error = spyOn(toast, "error");
	const full = spyOn(storageService, "canStoreFile").mockResolvedValue({ canStore: false, availableBytes: 1, reason: "quota" } as never);
	try {
		expect(await processMediaFile({ file: new File(["x"], "notes.txt", { type: "text/plain" }), signal: new AbortController().signal, onFailure })).toBeNull();
		expect(await processMediaFile({ file: new File(["x"], "still.png", { type: "image/png" }), signal: new AbortController().signal, onFailure })).toBeNull();
		const cancelled = new AbortController();
		cancelled.abort();
		expect(await processMediaFile({ file: new File(["x"], "late.png", { type: "image/png" }), signal: cancelled.signal, onFailure })).toBeNull();
		expect(reasons).toEqual([UNSUPPORTED_TYPE, STORAGE_FULL]);
	} finally {
		full.mockRestore();
		error.mockRestore();
	}
});

test.each([
	[503, Response.json({ error: "ffmpeg was not found. Install it or set BOPENCUT_FFMPEG." }, { status: 503 }), "ffmpeg was not found. Install it or set BOPENCUT_FFMPEG."],
	[413, Response.json({ error: "GIFs larger than 256 MB are not converted" }, { status: 413 }), "GIFs larger than 256 MB are not converted."],
	[422, Response.json({ error: "The GIF has no frames to convert" }, { status: 422 }), "The GIF has no frames to convert."],
	[403, new Response("This server only answers to requests addressed to this machine (localhost).", { status: 403, headers: { "Content-Type": "text/plain; charset=utf-8" } }),
		"This server only answers to requests addressed to this machine (localhost). Open the editor on the computer that runs bopcut."],
	[500, new Response("<!DOCTYPE html><html>Internal Server Error</html>", { status: 500, headers: { "Content-Type": "text/html" } }), "HTTP 500"],
] as const)("a GIF the server answers with HTTP %d stays a still picture and says why (#1606)", async (_status, answer, reason) => {
	class FakeImage {
		onload: (() => void) | null = null;
		onerror: (() => void) | null = null;
		naturalWidth = 0;
		naturalHeight = 0;
		removeAttribute() {}
		set src(_url: string) {
			queueMicrotask(() => {
				this.naturalWidth = 320;
				this.naturalHeight = 240;
				this.onload?.();
			});
		}
	}
	const saved = Object.getOwnPropertyDescriptors(globalThis);
	const globals = {
		window: { Image: FakeImage },
		document: { createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage: () => {} }), toDataURL: () => "data:image/jpeg;base64,thumb" }) },
	};
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
	const errors = spyOn(toast, "error");
	const stubs = [allowStorage(), spyOn(globalThis, "fetch").mockResolvedValue(answer)];
	try {
		const imported = await processMediaFile({ file: new File(["GIF89a"], "loop.gif", { type: "image/gif" }), signal: new AbortController().signal });
		expect(imported).toMatchObject({ name: "loop.gif", type: "image" });
		expect(errors).toHaveBeenCalledTimes(1);
		expect(errors).toHaveBeenCalledWith("GIF loop.gif could not be converted to video. Using a still image.", { description: reason });
		// The server's JSON is read, not shown.
		expect(reason).not.toMatch(/[{"]/);
		if (imported) releaseMediaAssetUrls(imported);
	} finally {
		for (const stub of stubs) stub.mockRestore();
		errors.mockRestore();
		for (const key of Object.keys(globals)) {
			if (saved[key]) Object.defineProperty(globalThis, key, saved[key]);
			else Reflect.deleteProperty(globalThis, key);
		}
	}
});

test("at most two GIFs are converted at once, and one cancelled while it waits never starts (#1637)", async () => {
	const started: string[] = [];
	const fetches = spyOn(globalThis, "fetch").mockImplementation(((_url: string, init: RequestInit) => {
		started.push((init.body as File).name);
		return new Promise<Response>((_resolve, reject) => {
			init.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
		});
	}) as unknown as typeof fetch);
	const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
	const controllers = Array.from({ length: 5 }, () => new AbortController());
	const importGif = (index: number) => processMediaFile({
		file: new File(["GIF89a"], `loop${index}.gif`, { type: "image/gif" }),
		signal: controllers[index].signal,
	});
	try {
		const first = [0, 1, 2].map(importGif);
		await settle();
		expect(started).toEqual(["loop0.gif", "loop1.gif"]);
		// Cancelled while it waits: it ends without being sent.
		controllers[2].abort();
		expect(await first[2]).toBeNull();
		controllers[0].abort();
		expect(await first[0]).toBeNull();
		await settle();
		expect(started).toEqual(["loop0.gif", "loop1.gif"]);
		// The turn the cancelled one gave back is free for the next GIF.
		const later = [3, 4].map(importGif);
		await settle();
		expect(started).toEqual(["loop0.gif", "loop1.gif", "loop3.gif"]);
		controllers[1].abort();
		await first[1];
		await settle();
		expect(started).toEqual(["loop0.gif", "loop1.gif", "loop3.gif", "loop4.gif"]);
		controllers[3].abort();
		controllers[4].abort();
		expect(await Promise.all(later)).toEqual([null, null]);
	} finally {
		for (const controller of controllers) controller.abort();
		fetches.mockRestore();
	}
});

test.each([true, false])("a GIF that is not converted is kept as a still picture, or refused once when that cannot be read either (readable: %p)", async (readable) => {
	class FakeImage {
		onload: (() => void) | null = null;
		onerror: (() => void) | null = null;
		naturalWidth = 0;
		naturalHeight = 0;
		removeAttribute() {}
		set src(_url: string) {
			queueMicrotask(() => {
				if (!readable) return this.onerror?.();
				this.naturalWidth = 320;
				this.naturalHeight = 240;
				this.onload?.();
			});
		}
	}
	const saved = Object.getOwnPropertyDescriptors(globalThis);
	const globals = {
		window: { Image: FakeImage },
		document: { createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage: () => {} }), toDataURL: () => "data:image/jpeg;base64,thumb" }) },
	};
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
	const errors = spyOn(toast, "error");
	const stubs = [
		allowStorage(),
		spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ error: "The GIF could not be converted: ffmpeg failed: Picture size 60000x16000 is invalid" }, { status: 422 })),
	];
	try {
		const imported = await processMediaFile({ file: new File(["GIF89a"], "huge.gif", { type: "image/gif" }), signal: new AbortController().signal });
		const shown = errors.mock.calls.map(([message]) => String(message));
		if (readable) {
			expect(imported).toMatchObject({ name: "huge.gif", type: "image", width: 320, height: 240 });
			expect(shown).toEqual(["GIF huge.gif could not be converted to video. Using a still image."]);
			if (imported) releaseMediaAssetUrls(imported);
		} else {
			expect(imported).toBeNull();
			expect(shown).toEqual(["Failed to process huge.gif"]);
		}
	} finally {
		for (const stub of stubs) stub.mockRestore();
		errors.mockRestore();
		for (const key of Object.keys(globals)) {
			if (saved[key]) Object.defineProperty(globalThis, key, saved[key]);
			else Reflect.deleteProperty(globalThis, key);
		}
	}
});

test("cancelling the video probe disposes the input and closes a late frame", async () => {
	const file = new File([await videoFile()], "footage.mp4", { type: "video/mp4" });
	const pending = Promise.withResolvers<IteratorResult<VideoSample, void>>();
	const reading = Promise.withResolvers<void>();
	const close = mock(() => {});
	const closeIterator = mock(async (): Promise<IteratorResult<VideoSample, void>> => ({ done: true, value: undefined }));
	const dispose = spyOn(Input.prototype, "dispose");
	const stubs = [
		allowStorage(), dispose,
		spyOn(InputVideoTrack.prototype, "canDecode").mockResolvedValue(true),
		spyOn(VideoSampleSink.prototype, "samples").mockImplementation(() => Object.assign((async function* () {})(), {
			next: () => {
				reading.resolve();
				return pending.promise;
			},
			return: closeIterator,
		})),
	];
	const controller = new AbortController();
	const importing = processMediaFile({ file, signal: controller.signal });
	try {
		await Promise.race([reading.promise, importing.then(() => { throw new Error("No frame was requested"); })]);
		controller.abort();
		expect(await Promise.race([importing, Bun.sleep(0).then(() => "still decoding")])).toBeNull();
		expect(dispose).toHaveBeenCalledTimes(1);
		expect(closeIterator).toHaveBeenCalledTimes(1);
		const frame: VideoSample = Object.create(VideoSample.prototype, { close: { value: close } });
		pending.resolve({ done: false, value: frame });
		await pending.promise;
		expect(close).toHaveBeenCalledTimes(1);
	} finally {
		controller.abort();
		pending.resolve({ done: true, value: undefined });
		await importing;
		for (const stub of stubs) stub.mockRestore();
	}
});

test("disposing a completed probe closes the decoder while its packet read is pending", async () => {
	const bytes = new Uint8Array(await videoFile([0, 1], true));
	const reading = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const closed = Promise.withResolvers<void>();
	let prefetching = false;
	const input = new Input({
		source: new StreamSource({
			getSize: () => bytes.length,
			read: async (start, end) => {
				if (prefetching) {
					reading.resolve();
					await release.promise;
				}
				return bytes.subarray(start, end);
			},
		}),
		formats: [MP4],
	});
	const nextPacket = EncodedPacketSink.prototype.getNextPacket;
	const prefetch = spyOn(EncodedPacketSink.prototype, "getNextPacket").mockImplementation(
		function (this: EncodedPacketSink, packet, options) {
			prefetching ||= !options?.metadataOnly;
			return nextPacket.call(this, packet, options);
		},
	);
	// Keep the real sink and packet reader. Replace only the browser's decoder for this test.
	const sink = VideoSampleSink.prototype as VideoSampleSink & {
		_createDecoder(emit: (sample: VideoSample) => void): Promise<{
			decode(packet: EncodedPacket): void;
			getDecodeQueueSize(): number;
			flush(): Promise<void>;
			close(): void;
		}>;
	};
	const decoder = spyOn(sink, "_createDecoder").mockImplementation(async (emit) => ({
		decode: (packet) => emit(new VideoSample(new Uint8Array(4), {
			format: "RGBA", codedWidth: 1, codedHeight: 1, timestamp: packet.timestamp,
		})),
		getDecodeQueueSize: () => 0,
		flush: async () => {},
		close: () => closed.resolve(),
	}));
	try {
		const track = await input.getPrimaryVideoTrack();
		if (!track) throw new Error("Missing video test track");
		const read = withFirstVideoFrame(track, undefined, ({ timestamp }) => timestamp);
		await Promise.race([reading.promise, read.then(() => { throw new Error("Probe did not prefetch a packet"); })]);
		expect(await read).toBe(0);
		input.dispose();
		const closure = await Promise.race([closed.promise.then(() => "closed"), Bun.sleep(0).then(() => "still open")]);
		expect(closure).toBe("closed");
	} finally {
		input.dispose();
		release.resolve();
		decoder.mockRestore();
		prefetch.mockRestore();
	}
});

test.each([
	["reports an infinite duration and", "reads the length from the file", Number.POSITIVE_INFINITY, 2.5, 2.5],
	["reports an infinite duration and", "is refused without a readable length", Number.POSITIVE_INFINITY, Number.NaN, null],
	["cannot load the file and", "reads the length from the file", null, 2.5, 2.5],
] as const)("audio whose element %s %s", async (_, __, elementDuration, fileDuration, expected) => {
	const element = stubAudioElement(elementDuration);
	const track: InputAudioTrack = Object.create(InputAudioTrack.prototype, {
		computeDuration: { value: async () => fileDuration },
		// Priming before 0, as an AAC or Opus file has: decoded from 0, where the preview and the export start.
		getFirstTimestamp: { value: async () => -0.0213 },
	});
	const [canDecode, samples] = decodableAudio();
	const stubs = [
		allowStorage(),
		canDecode, samples,
		spyOn(Input.prototype, "getPrimaryAudioTrack").mockResolvedValue(track),
		spyOn(Input.prototype, "getFormat").mockResolvedValue(Object.create(null)),
		spyOn(toast, "error").mockImplementation(() => ""),
		spyOn(console, "error").mockImplementation(() => {}),
	];
	try {
		const file = new File(["opus"], "voice.webm", { type: "audio/webm" });
		const imported = await processMediaFile({ file, signal: new AbortController().signal });
		if (imported) releaseMediaAssetUrls(imported);
		expect(imported?.duration ?? null).toBe(expected);
		expect(samples).toHaveBeenCalledWith(0);
	} finally {
		for (const stub of stubs) stub.mockRestore();
		element.restore();
	}
});

/** The first bytes of a file: `head` as text from offset 0, `at` pieces of text at their offsets. */
function bytesOf(...pieces: [number, string | number[]][]): Uint8Array {
	const bytes = new Uint8Array(64);
	for (const [offset, piece] of pieces) bytes.set(typeof piece === "string" ? Array.from(piece, (c) => c.charCodeAt(0)) : piece, offset);
	return bytes;
}

test("formats the editor cannot read are told apart by their first bytes (#1434)", () => {
	expect(sniffUnreadableFormat(bytesOf([4, "ftypheic"]))).toBe("heif");
	expect(sniffUnreadableFormat(bytesOf([4, "ftypmif1"], [16, "heic"]))).toBe("heif");
	expect(sniffUnreadableFormat(bytesOf([0, "RIFF"], [8, "AVI LIST"]))).toBe("video container");
	expect(sniffUnreadableFormat(bytesOf([0, "FLV"]))).toBe("video container");
	expect(sniffUnreadableFormat(bytesOf([0, [0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11]]))).toBe("video container");
	expect(sniffUnreadableFormat(bytesOf([0, [0, 0, 1, 0xba]]))).toBe("video container");
	// What the editor reads: an MP4 or MOV, a WAV, an MPEG transport stream, a JPEG.
	expect(sniffUnreadableFormat(bytesOf([4, "ftypisom"], [16, "iso2avc1"]))).toBeNull();
	expect(sniffUnreadableFormat(bytesOf([4, "ftypqt  "]))).toBeNull();
	// An AVIF lists the general image brand too; browsers decode it.
	expect(sniffUnreadableFormat(bytesOf([4, "ftypavif"], [16, "mif1miaf"]))).toBeNull();
	expect(sniffUnreadableFormat(bytesOf([4, "ftypmif1"], [16, "avifmiaf"]))).toBeNull();
	expect(sniffUnreadableFormat(bytesOf([0, "RIFF"], [8, "WAVE"]))).toBeNull();
	expect(sniffUnreadableFormat(bytesOf([0, [0x47]]))).toBeNull();
	expect(sniffUnreadableFormat(bytesOf([0, [0xff, 0xd8, 0xff]]))).toBeNull();
});

test.each([
	["a HEIC photo this browser cannot decode", new File([bytesOf([4, "ftypheic"]) as BlobPart], "IMG_0001.HEIC", { type: "image/heic" }), HEIF_UNSUPPORTED, "HEIC/HEIF photos are not supported; use a JPEG or PNG of it"],
	["a damaged JPEG", new File([bytesOf([0, [0xff, 0xd8, 0xff]]) as BlobPart], "photo.jpg", { type: "image/jpeg" }), "Could not load image", "The picture could not be read: the file is damaged, or this browser cannot show its format"],
	// Only a picture the browser could not load is blamed on its format.
	["a HEIC photo that failed for another reason", new File([bytesOf([4, "ftypheic"]) as BlobPart], "IMG_0003.HEIC", { type: "image/heic" }), "blocked by the browser", "blocked by the browser"],
] as const)("%s is refused with the reason under its name (#1434)", async (_case, file, reason, description) => {
	class BrokenImage {
		onload: (() => void) | null = null;
		onerror: (() => void) | null = null;
		removeAttribute() {}
		set src(_url: string) {
			if (file.name === "IMG_0003.HEIC") throw new Error("blocked by the browser");
			queueMicrotask(() => this.onerror?.());
		}
	}
	const saved = Object.getOwnPropertyDescriptor(globalThis, "window");
	Object.defineProperty(globalThis, "window", { value: { Image: BrokenImage }, configurable: true, writable: true });
	const errors = spyOn(toast, "error");
	const allow = allowStorage();
	const failures: string[] = [];
	try {
		const imported = await processMediaFile({ file, signal: new AbortController().signal, onFailure: (why) => failures.push(why) });
		expect(imported).toBeNull();
		expect(errors.mock.calls.map(([title, options]) => [String(title), (options as { description?: string } | undefined)?.description])).toEqual([[`Failed to process ${file.name}`, description]]);
		expect(failures).toEqual([reason]);
	} finally {
		allow.mockRestore();
		errors.mockRestore();
		if (saved) Object.defineProperty(globalThis, "window", saved);
		else Reflect.deleteProperty(globalThis, "window");
	}
});

test.each([
	["holiday.avi", "video/x-msvideo", "RIFF\0\0\0\0AVI LIST"],
	// The system knows no type for many of these.
	["holiday.wmv", "", "\x30\x26\xb2\x75\x8e\x66\xcf\x11\xa6\xd9\0\xaa\0\x62\xce\x6c"],
	["holiday.flv", "", "FLV\x01\x05\0\0\0\x09"],
	["VTS_01_1.VOB", "application/octet-stream", "\0\0\x01\xba\x44\0\x04\0"],
	["A001C001.mxf", "application/octet-stream", "\x06\x0e\x2b\x34\x02\x05\x01\x01\x0d\x01\x02\x01\x01\x02\x04\0"],
])("%s is converted on the editor's server like a codec the browser lacks", async (name, type, head) => {
	const { posts, stubs } = conversionStubs(new Response("converted", { headers: { "Content-Type": "video/mp4" } }), { unopened: true });
	const error = spyOn(toast, "error");
	const file = new File([Uint8Array.from(head, (letter) => letter.charCodeAt(0))], name, { type, lastModified: 1234 });
	try {
		const imported = await processMediaFile({ file, signal: new AbortController().signal });
		try {
			expect(posts().map(([url, { body }]) => [url, body])).toEqual([["/api/agent/video-convert", file]]);
			expect(imported).toMatchObject({ name: name.replace(/\.\w+$/, ".mp4"), type: "video", duration: 2, importedFrom: { name, size: file.size, lastModified: 1234 } });
			expect(error).not.toHaveBeenCalled();
		} finally {
			if (imported) releaseMediaAssetUrls(imported);
		}
	} finally {
		error.mockRestore();
		for (const stub of stubs) stub.mockRestore();
	}
});

test("an AVI that could not be converted says why, and the agent gets what it would have become", async () => {
	const damaged = "The video could not be converted: ffmpeg failed: Invalid data found";
	const { stubs } = conversionStubs(Response.json({ error: damaged }, { status: 422 }), { unopened: true });
	const error = spyOn(toast, "error");
	const failures: unknown[] = [];
	try {
		const file = new File([bytesOf([0, "RIFF"], [8, "AVI LIST"]) as BlobPart], "old.avi", { type: "video/x-msvideo" });
		expect(await processMediaFile({ file, signal: new AbortController().signal, onFailure: (...why) => failures.push(why) })).toBeNull();
		expect(failures).toEqual([[damaged, { codec: null, hasAlpha: false, target: "h264-mp4", ffmpegAvailable: true }]]);
		expect(error).toHaveBeenCalledWith("Couldn't process old.avi", { description: damaged });
	} finally {
		error.mockRestore();
		for (const stub of stubs) stub.mockRestore();
	}
});

test("a HEIC photo or an AVI the system gave no type says what it is; another unknown file only that it is not supported (#1434)", async () => {
	const errors = spyOn(toast, "error");
	const failures: string[] = [];
	try {
		for (const file of [
			new File([bytesOf([4, "ftypheic"]) as BlobPart], "IMG_0002.HEIC", { type: "" }),
			new File([bytesOf([0, "RIFF"], [8, "AVI LIST"]) as BlobPart], "old.avi", { type: "application/octet-stream" }),
			new File([bytesOf([0, "PK"]) as BlobPart], "notes.zip", { type: "" }),
		]) {
			expect(await processMediaFile({ file, signal: new AbortController().signal, onFailure: (why) => failures.push(why) })).toBeNull();
		}
		expect(errors.mock.calls.map(([title, options]) => [String(title), (options as { description?: string } | undefined)?.description])).toEqual([
			["Unsupported file type: IMG_0002.HEIC", "HEIC/HEIF photos are not supported; use a JPEG or PNG of it"],
			["Couldn't process old.avi", "This video's file format (AVI, FLV, WMV, MPG or MXF) is not supported; convert it to MP4"],
			["Unsupported file type: notes.zip", undefined],
		]);
		expect(failures).toEqual([HEIF_UNSUPPORTED, VIDEO_CONTAINER_UNSUPPORTED, UNSUPPORTED_TYPE]);
	} finally {
		errors.mockRestore();
	}
});

test("an AVI says its file format is not supported and to convert it to MP4, not that it has no video (#1434)", async () => {
	const errors = spyOn(toast, "error");
	const allow = allowStorage();
	const failures: string[] = [];
	try {
		const file = new File([bytesOf([0, "RIFF"], [8, "AVI LIST"]) as BlobPart], "clip.avi", { type: "video/x-msvideo" });
		const imported = await processMediaFile({ file, signal: new AbortController().signal, onFailure: (why) => failures.push(why) });
		expect(imported).toBeNull();
		expect(errors.mock.calls.map(([title, options]) => [String(title), (options as { description?: string } | undefined)?.description]))
			.toEqual([["Couldn't process clip.avi", "This video's file format (AVI, FLV, WMV, MPG or MXF) is not supported; convert it to MP4"]]);
		expect(failures).toEqual([VIDEO_CONTAINER_UNSUPPORTED]);
	} finally {
		allow.mockRestore();
		errors.mockRestore();
	}
});
