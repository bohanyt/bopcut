import { expect, test } from "bun:test";
import { WaveformCache } from "./service";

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
