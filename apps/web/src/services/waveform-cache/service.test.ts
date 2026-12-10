import { expect, test } from "bun:test";
import { WaveformCache } from "./service";
import { UnreadableSource } from "./stream-peaks";

test("a pending library download leaves the decode queue available", async () => {
	const original = globalThis.fetch;
	const started = Promise.withResolvers<void>();
	const download = Promise.withResolvers<Response>();
	const buffer = { length: 0, numberOfChannels: 1, sampleRate: 48_000 } as AudioBuffer;
	globalThis.fetch = Object.assign(() => {
		started.resolve();
		return download.promise;
	}, { preconnect: original.preconnect });
	const cache = new WaveformCache();
	const remote = cache.getSourceSummary({ sourceKey: "remote", audioUrl: "https://example.test/sound" })
		.catch((error: unknown) => error);
	try {
		await started.promise;
		const ready = await cache.getSourceSummary({ sourceKey: "ready", audioBuffer: buffer });
		expect(ready.sourceKey).toBe("ready");
	} finally {
		cache.clearAll();
		download.resolve(new Response(null, { status: 404 }));
		globalThis.fetch = original;
		await remote;
	}
}, 1000);

test("a new project can build a waveform while a previous project's decode is still pending", async () => {
	const original = Object.getOwnPropertyDescriptor(globalThis, "window");
	const started = Promise.withResolvers<void>();
	const decode = Promise.withResolvers<AudioBuffer>();
	const buffer = { length: 0, numberOfChannels: 1, sampleRate: 48_000 } as AudioBuffer;
	class SlowAudioContext {
		decodeAudioData() {
			started.resolve();
			return decode.promise;
		}
		async close() {}
	}
	Object.defineProperty(globalThis, "window", {
		configurable: true,
		value: { AudioContext: SlowAudioContext },
	});
	const cache = new WaveformCache();
	const old = cache.getSourceSummary({ sourceKey: "old", sourceFile: new File(["old"], "old.wav") })
		.catch((error: unknown) => error);
	try {
		await started.promise;
		cache.clearAll();
		const summary = await cache.getSourceSummary({ sourceKey: "new", audioBuffer: buffer });
		expect(summary.sourceKey).toBe("new");
		decode.resolve(buffer);
		expect(await old).toBeInstanceOf(DOMException);
		expect(await cache.getSourceSummary({ sourceKey: "new", audioBuffer: buffer })).toBe(summary);
	} finally {
		decode.resolve(buffer);
		if (original) Object.defineProperty(globalThis, "window", original);
		else Reflect.deleteProperty(globalThis, "window");
	}
}, 1000);

/** Audio stubs: the first decode waits for `gate`; fetches answer at once and are counted. */
function slowFirstDecode() {
	const original = { window: Object.getOwnPropertyDescriptor(globalThis, "window"), fetch: globalThis.fetch };
	const gate = Promise.withResolvers<void>();
	const decoding = Promise.withResolvers<void>();
	const buffer = { length: 0, numberOfChannels: 1, sampleRate: 48_000 } as AudioBuffer;
	let decodes = 0;
	class AudioContextStub {
		async decodeAudioData() {
			if (decodes++ === 0) {
				decoding.resolve();
				await gate.promise;
			}
			return buffer;
		}
		async close() {}
	}
	Object.defineProperty(globalThis, "window", { configurable: true, value: { AudioContext: AudioContextStub } });
	const fetched: string[] = [];
	globalThis.fetch = Object.assign(async (url: string | URL | Request) => {
		fetched.push(String(url));
		return new Response(new Uint8Array(1024));
	}, { preconnect: original.fetch.preconnect });
	const restore = () => {
		gate.resolve();
		globalThis.fetch = original.fetch;
		if (original.window) Object.defineProperty(globalThis, "window", original.window);
		else Reflect.deleteProperty(globalThis, "window");
	};
	return { gate, decoding: decoding.promise, fetched, restore };
}

test("downloaded sounds waiting behind a slow decode stay within the download limit", async () => {
	const audio = slowFirstDecode();
	const cache = new WaveformCache();
	try {
		const first = cache.getSourceSummary({ sourceKey: "local", sourceFile: new File(["local"], "local.wav") });
		await audio.decoding;
		const remote = Array.from({ length: 11 }, (_, index) =>
			cache.getSourceSummary({ sourceKey: `remote-${index}`, audioUrl: `https://example.test/${index}` }));
		await Bun.sleep(30);
		expect(audio.fetched).toHaveLength(3);
		audio.gate.resolve();
		const summaries = await Promise.all([first, ...remote]);
		expect(summaries.map((summary) => summary.sourceKey)).toEqual(["local", ...remote.map((_, index) => `remote-${index}`)]);
		expect(audio.fetched).toHaveLength(11);
	} finally {
		audio.restore();
	}
}, 2000);

test("sounds dropped by a project switch free their download slots while an old decode is stuck", async () => {
	const audio = slowFirstDecode();
	const cache = new WaveformCache();
	try {
		const old = [
			cache.getSourceSummary({ sourceKey: "local", sourceFile: new File(["local"], "local.wav") }),
			...Array.from({ length: 3 }, (_, index) => cache.getSourceSummary({ sourceKey: `old-${index}`, audioUrl: `https://example.test/old-${index}` })),
		].map((summary) => summary.catch((error: unknown) => error));
		await audio.decoding;
		await Bun.sleep(20);
		expect(audio.fetched).toHaveLength(3);
		cache.clearAll();
		// The old decode is still running; the new project's sound downloads and builds anyway.
		const summary = await cache.getSourceSummary({ sourceKey: "new", audioUrl: "https://example.test/new" });
		expect(summary.sourceKey).toBe("new");
		expect(audio.fetched).toHaveLength(4);
		audio.gate.resolve();
		for (const result of await Promise.all(old)) expect(result).toBeInstanceOf(DOMException);
	} finally {
		audio.restore();
	}
}, 2000);

test("peeking at a summary never starts one, and finds one that is cached or being built", async () => {
	const buffer = { length: 0, numberOfChannels: 1, sampleRate: 48_000 } as AudioBuffer;
	const cache = new WaveformCache();
	expect(cache.peekSourceSummary("media:a")).toBeUndefined();
	expect(cache.peekSourceSummary("media:a")).toBeUndefined();
	const building = cache.getSourceSummary({ sourceKey: "media:a", audioBuffer: buffer });
	expect(cache.peekSourceSummary("media:a")).toBe(building);
	expect(await cache.peekSourceSummary("media:a")).toBe(await building);
	cache.clearSource({ sourceKey: "media:a" });
	expect(cache.peekSourceSummary("media:a")).toBeUndefined();
}, 1000);

test("a local file's summary is streamed when it can be, and decoded whole when it cannot", async () => {
	const original = Object.getOwnPropertyDescriptor(globalThis, "window");
	let decodes = 0;
	class AudioContextStub {
		sampleRate = 48_000;
		async decodeAudioData() {
			decodes++;
			return { length: 256, numberOfChannels: 1, sampleRate: 48_000, copyFromChannel: (target: Float32Array) => target.fill(0.5) } as unknown as AudioBuffer;
		}
		async close() {}
	}
	Object.defineProperty(globalThis, "window", { configurable: true, value: { AudioContext: AudioContextStub } });
	const streamed: string[] = [];
	const cache = new WaveformCache({
		streamPeaks: async (file) => {
			const name = (file as File).name;
			streamed.push(name);
			if (name === "none.wav") return null;
			if (name === "broken.wav") throw new Error("cannot demux");
			return { sampleRate: 44_100, totalSamples: 300, amplitudes: new Float32Array([0.1, 0.2, 0.3]) };
		},
	});
	try {
		const summary = await cache.getSourceSummary({ sourceKey: "s", sourceFile: new File(["x"], "take.m4a") });
		expect(summary).toMatchObject({ sourceKey: "s", sampleRate: 44_100, totalSamples: 300, bucketSize: 128 });
		expect([...summary.amplitudes].map((value) => Math.round(value * 10) / 10)).toEqual([0.1, 0.2, 0.3]);
		expect(decodes).toBe(0);
		for (const name of ["none.wav", "broken.wav"]) {
			const whole = await cache.getSourceSummary({ sourceKey: name, sourceFile: new File(["x"], name) });
			expect(whole).toMatchObject({ sampleRate: 48_000, totalSamples: 256 });
		}
		expect(decodes).toBe(2);
		expect(streamed).toEqual(["take.m4a", "none.wav", "broken.wav"]);
	} finally {
		if (original) Object.defineProperty(globalThis, "window", original);
		else Reflect.deleteProperty(globalThis, "window");
	}
}, 2000);

test("another audio track's waveform is streamed from that track, never decoded whole from the first", async () => {
	const asked: (number | undefined)[] = [];
	let streamable = true;
	const cache = new WaveformCache({
		streamPeaks: async (_file, _signal, track) => {
			asked.push(track);
			return streamable ? { sampleRate: 48_000, totalSamples: 128, amplitudes: new Float32Array([0.4]) } : null;
		},
	});
	const sourceFile = new File(["x"], "take.mkv");
	const summary = await cache.getSourceSummary({ sourceKey: "media:m#audio1", sourceFile, audioTrack: 1 });
	expect(summary).toMatchObject({ sourceKey: "media:m#audio1", totalSamples: 128 });
	streamable = false;
	await expect(cache.getSourceSummary({ sourceKey: "media:m#audio2", sourceFile, audioTrack: 2 })).rejects.toThrow("Audio track 3");
	expect(asked).toEqual([1, 2]);
}, 2000);

test("a file the stream cannot read is not read whole to be decoded", async () => {
	const original = Object.getOwnPropertyDescriptor(globalThis, "window");
	let decodes = 0;
	Object.defineProperty(globalThis, "window", { configurable: true, value: { AudioContext: class { async decodeAudioData() { decodes++; return { length: 0, numberOfChannels: 1, sampleRate: 48_000 }; } async close() {} } } });
	const cache = new WaveformCache({
		streamPeaks: async () => {
			throw new UnreadableSource("Media take.mp4 stopped arriving from the server");
		},
		shared: null,
	});
	try {
		await expect(cache.getSourceSummary({ sourceKey: "s", sourceFile: new File(["x"], "take.mp4") })).rejects.toThrow("stopped arriving");
		expect(decodes).toBe(0);
	} finally {
		if (original) Object.defineProperty(globalThis, "window", original);
		else Reflect.deleteProperty(globalThis, "window");
	}
}, 2000);

test("a stream cancelled by a project switch is not decoded whole afterwards", async () => {
	const original = Object.getOwnPropertyDescriptor(globalThis, "window");
	let decodes = 0;
	Object.defineProperty(globalThis, "window", { configurable: true, value: { AudioContext: class { async decodeAudioData() { decodes++; return { length: 0, numberOfChannels: 1, sampleRate: 48_000 }; } async close() {} } } });
	const started = Promise.withResolvers<void>();
	const cache = new WaveformCache({
		streamPeaks: (_file, signal) => new Promise((_, reject) => {
			started.resolve();
			signal.addEventListener("abort", () => reject(signal.reason), { once: true });
		}),
	});
	try {
		const pending = cache.getSourceSummary({ sourceKey: "s", sourceFile: new File(["x"], "take.m4a") }).catch((error: unknown) => error);
		await started.promise;
		cache.clearAll();
		expect(await pending).toBeInstanceOf(DOMException);
		expect(decodes).toBe(0);
	} finally {
		if (original) Object.defineProperty(globalThis, "window", original);
		else Reflect.deleteProperty(globalThis, "window");
	}
}, 2000);

test("a summary saved on the server is drawn without reading the file, and one read from the file is saved there", async () => {
	const saved = { sampleRate: 44_100, totalSamples: 256, bucketSize: 128, amplitudes: new Float32Array([0.7, 0.8]) };
	const asked: number[] = [];
	const shared: [string, number, number][] = [];
	let streams = 0;
	const cache = new WaveformCache({
		streamPeaks: async () => {
			streams++;
			return { sampleRate: 48_000, totalSamples: 128, amplitudes: new Float32Array([0.4]) };
		},
		shared: {
			read: async (file, track) => {
				asked.push(track);
				return (file as File).name === "saved.mp4" ? saved : null;
			},
			share: async (file, track, peaks) => {
				shared.push([(file as File).name, track, peaks.totalSamples]);
				return true;
			},
		},
	});
	const fromServer = await cache.getSourceSummary({ sourceKey: "media:a", sourceFile: new File(["x"], "saved.mp4") });
	expect(fromServer).toMatchObject({ sourceKey: "media:a", sampleRate: 44_100, totalSamples: 256, bucketSize: 128 });
	expect(streams).toBe(0);
	const built = await cache.getSourceSummary({ sourceKey: "media:b#audio1", sourceFile: new File(["x"], "new.mp4"), audioTrack: 1 });
	expect(built).toMatchObject({ sourceKey: "media:b#audio1", sampleRate: 48_000, totalSamples: 128 });
	expect(streams).toBe(1);
	expect(asked).toEqual([0, 1]);
	expect(shared).toEqual([["new.mp4", 1, 128]]);
}, 2000);
