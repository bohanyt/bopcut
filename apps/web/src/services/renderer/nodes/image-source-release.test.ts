import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { cachedImageSourceBytes, cachedImageSourceCount, loadImageSource } from "./image-node";
import { cachedStickerCount, loadStickerSource, STICKER_CACHE_LIMIT } from "./sticker-node";
import { holdMediaUrls, revokeMediaUrl } from "@/media/url-release";

/** An Image that loads (or fails, for URLs containing "fail") on the next microtask, counting loads. */
let loads = 0;
let failNext = false;
class FakeImage {
	onload: (() => void) | null = null;
	onerror: (() => void) | null = null;
	naturalWidth = 0;
	naturalHeight = 0;
	set src(url: string) {
		loads++;
		const fail = failNext || url.includes("fail");
		failNext = false;
		queueMicrotask(() => {
			if (fail) return this.onerror?.();
			// A "mid" photo decodes to 3000 × 3000 pixels (about 34 MiB).
			this.naturalWidth = url.includes("mid") ? 3000 : 40;
			this.naturalHeight = url.includes("mid") ? 3000 : 30;
			this.onload?.();
		});
	}
}

const saved = { Image: globalThis.Image, revoke: URL.revokeObjectURL };
const revoked: string[] = [];
beforeAll(() => {
	(globalThis as { Image: unknown }).Image = FakeImage;
	URL.revokeObjectURL = (url: string) => { revoked.push(url); };
});
afterAll(() => {
	(globalThis as { Image: unknown }).Image = saved.Image;
	URL.revokeObjectURL = saved.revoke;
});

describe("decoded image sources and their media URLs", () => {
	test("an image is decoded once while its URL lives, and dropped when the URL is revoked", async () => {
		loads = 0;
		const first = await loadImageSource({ url: "blob:test/a" });
		await loadImageSource({ url: "blob:test/a", maxSourceSize: 2048 });
		await loadImageSource({ url: "blob:test/b" });
		expect(await loadImageSource({ url: "blob:test/a" })).toBe(first);
		expect(loads).toBe(3);
		const before = cachedImageSourceCount();

		// A project switch or removing the image revokes its URL: both sizes of it go, the other image stays.
		revokeMediaUrl("blob:test/a");
		expect(revoked).toContain("blob:test/a");
		expect(cachedImageSourceCount()).toBe(before - 2);
		expect(await loadImageSource({ url: "blob:test/b" })).toBeDefined();
		expect(loads).toBe(3);
	});

	test("while an export holds media URLs, the image stays decoded until the export ends", async () => {
		const source = await loadImageSource({ url: "blob:test/held" });
		const release = holdMediaUrls();
		revokeMediaUrl("blob:test/held");
		expect(await loadImageSource({ url: "blob:test/held" })).toBe(source);
		const before = cachedImageSourceCount();
		release();
		expect(cachedImageSourceCount()).toBe(before - 1);
		expect(revoked).toContain("blob:test/held");
	});

	test("decoded images over the device's budget: the least recently used go, the ones in use stay", async () => {
		const memory = Object.getOwnPropertyDescriptor(navigator, "deviceMemory");
		// 2 GB of memory: the 96 MiB floor, which holds two "mid" photos (about 34 MiB each) but not three.
		Object.defineProperty(navigator, "deviceMemory", { configurable: true, value: 2 });
		// The clock runs on from the real one, so images from earlier tests count as long unused.
		const start = performance.now();
		let now = start;
		const at = (ms: number) => { now = start + ms; };
		const clock = spyOn(performance, "now").mockImplementation(() => now);
		// The look again 2 s later is kept here and run by hand; other timers run as usual.
		const realSetTimeout = globalThis.setTimeout;
		const rechecks: Array<() => void> = [];
		let fired = 0;
		const fire = () => rechecks[fired++]();
		const timeout = spyOn(globalThis, "setTimeout").mockImplementation(((callback: () => void, ms?: number, ...rest: unknown[]) => {
			if (ms !== 2000) return realSetTimeout(callback, ms, ...rest);
			rechecks.push(callback);
			return 0;
		}) as unknown as typeof setTimeout);
		const urls = ["a", "b", "c", "d", "e", "f", "pending"].map((name) => `blob:test/mid-${name}`);
		const load = (name: string) => loadImageSource({ url: `blob:test/mid-${name}` });
		const MID = 3000 * 3000 * 4;
		try {
			loads = 0;
			await load("a");
			at(10_000);
			await load("b");
			at(20_000);
			await load("a");
			at(30_000);
			await load("c");
			// b was used least recently: it went; a, used again since, stayed.
			at(30_100);
			await load("a");
			await load("c");
			expect(loads).toBe(3);
			await load("b");
			expect(loads).toBe(4);
			// All three are in use and over the budget: it looks again later.
			expect(rechecks).toHaveLength(1);

			// Three drawn together (one frame) are over the budget, but none is decoded again on the next frame.
			at(100_000);
			await Promise.all(["d", "e", "f"].map(load));
			expect(loads).toBe(7);
			at(100_040);
			await Promise.all(["d", "e", "f"].map(load));
			expect(loads).toBe(7);
			// a, b, c went to make room; these three all stayed, and the small image from the first test went too.
			expect(cachedImageSourceBytes()).toBe(3 * MID);
			// One look again is waiting already: no second one.
			expect(rechecks).toHaveLength(1);

			// Looked at again while the three are still in use: nothing goes, and it looks again later.
			at(100_500);
			fire();
			expect(cachedImageSourceBytes()).toBe(3 * MID);
			expect(rechecks).toHaveLength(2);
			// Once out of use, the least recently used goes until the cache fits, and it stops looking.
			at(102_100);
			fire();
			expect(cachedImageSourceBytes()).toBe(2 * MID);
			expect(rechecks).toHaveLength(2);
			await load("e");
			await load("f");
			expect(loads).toBe(7);

			// An image revoked while it loads, and one that fails, add nothing.
			const before = cachedImageSourceBytes();
			const pending = load("pending");
			revokeMediaUrl("blob:test/mid-pending");
			await pending;
			await expect(loadImageSource({ url: "blob:test/mid-fail" })).rejects.toThrow();
			expect(cachedImageSourceBytes()).toBe(before);
		} finally {
			for (const url of urls) revokeMediaUrl(url);
			while (fired < rechecks.length) fire();
			timeout.mockRestore();
			clock.mockRestore();
			if (memory) Object.defineProperty(navigator, "deviceMemory", memory);
			else Reflect.deleteProperty(navigator, "deviceMemory");
		}
		// Nothing else in this file adds image bytes.
		expect(cachedImageSourceBytes()).toBe(0);
	});

	test("a load that fails after its URL was revoked and asked for again leaves the new load alone", async () => {
		loads = 0;
		failNext = true;
		const failing = loadImageSource({ url: "blob:test/again" });
		revokeMediaUrl("blob:test/again");
		const fresh = loadImageSource({ url: "blob:test/again" });
		await expect(failing).rejects.toThrow();
		const source = await fresh;
		expect(await loadImageSource({ url: "blob:test/again" })).toBe(source);
		expect(loads).toBe(2);
		expect(cachedImageSourceBytes()).toBe(40 * 30 * 4);
		revokeMediaUrl("blob:test/again");
		expect(cachedImageSourceBytes()).toBe(0);
	});

	test("a sticker that failed to load is tried again instead of staying failed", async () => {
		loads = 0;
		failNext = true;
		await expect(loadStickerSource({ stickerId: "icons:mdi:star" })).rejects.toThrow();
		await Promise.resolve();
		const sticker = await loadStickerSource({ stickerId: "icons:mdi:star" });
		expect(sticker.width).toBe(40);
		expect(loads).toBe(2);
	});

	describe("stickers past the limit", () => {
		// The clock runs on from the real one, so stickers from earlier tests count as long unused.
		const start = performance.now();
		let now = start;
		const at = (ms: number) => { now = start + ms; };
		let clock: ReturnType<typeof spyOn>;
		beforeEach(() => { clock = spyOn(performance, "now").mockImplementation(() => now); });
		afterEach(() => clock.mockRestore());

		test("the sticker asked for longest ago is dropped; one asked for again stays", async () => {
			at(10_000);
			const kept = await loadStickerSource({ stickerId: "icons:mdi:keep" });
			for (let i = 0; i < STICKER_CACHE_LIMIT + 10; i++) {
				// A new sticker every 3 s, and the kept one asked for each time, as a sticker on screen is.
				at(13_000 + i * 3000);
				await loadStickerSource({ stickerId: `icons:mdi:n${i}` });
				expect(await loadStickerSource({ stickerId: "icons:mdi:keep" })).toBe(kept);
			}
			expect(cachedStickerCount()).toBe(STICKER_CACHE_LIMIT);
			loads = 0;
			await loadStickerSource({ stickerId: `icons:mdi:n${STICKER_CACHE_LIMIT + 9}` });
			expect(loads).toBe(0);
			await loadStickerSource({ stickerId: "icons:mdi:n0" });
			expect(loads).toBe(1);
		});

		test("more stickers at once than the limit are all kept while in use, not loaded again every frame", async () => {
			const frame = () => Promise.all(Array.from({ length: STICKER_CACHE_LIMIT + 1 }, (_, i) => loadStickerSource({ stickerId: `icons:mdi:busy${i}` })));
			at(1_000_000);
			loads = 0;
			await frame();
			expect(loads).toBe(STICKER_CACHE_LIMIT + 1);
			// Two more frames, 33 ms apart: nothing loads again.
			at(1_000_033);
			await frame();
			at(1_000_066);
			await frame();
			expect(loads).toBe(STICKER_CACHE_LIMIT + 1);
			// A new sticker while they are still in use (the last frame asked for them under 2 s ago): none goes.
			at(1_002_050);
			await loadStickerSource({ stickerId: "icons:mdi:another" });
			expect(cachedStickerCount()).toBe(STICKER_CACHE_LIMIT + 2);
			// Out of use for a while, then a new sticker: the cache trims back to the limit.
			at(1_010_000);
			await loadStickerSource({ stickerId: "icons:mdi:later" });
			expect(cachedStickerCount()).toBe(STICKER_CACHE_LIMIT);
		});
	});
});
