import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { cachedImageSourceBytes, cachedImageSourceCount, loadImageSource } from "./image-node";
import { loadStickerSource } from "./sticker-node";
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
		let now = 0;
		const clock = spyOn(performance, "now").mockImplementation(() => now);
		const base = cachedImageSourceBytes();
		const urls = ["a", "b", "c", "d", "e", "f", "pending"].map((name) => `blob:test/mid-${name}`);
		const load = (name: string) => loadImageSource({ url: `blob:test/mid-${name}` });
		try {
			loads = 0;
			await load("a");
			now = 10_000;
			await load("b");
			now = 20_000;
			await load("a");
			now = 30_000;
			await load("c");
			// b was used least recently: it went; a, used again since, stayed.
			now = 30_100;
			await load("a");
			await load("c");
			expect(loads).toBe(3);
			await load("b");
			expect(loads).toBe(4);

			// Three drawn together (one frame) are over the budget, but none is decoded again on the next frame.
			now = 100_000;
			await Promise.all(["d", "e", "f"].map(load));
			expect(loads).toBe(7);
			now = 100_040;
			await Promise.all(["d", "e", "f"].map(load));
			expect(loads).toBe(7);
			// Older small images from other tests may have gone to make room; these three all stayed.
			expect(cachedImageSourceBytes()).toBeGreaterThanOrEqual(3 * 3000 * 3000 * 4);

			// An image revoked while it loads, and one that fails, add nothing.
			const before = cachedImageSourceBytes();
			const pending = load("pending");
			revokeMediaUrl("blob:test/mid-pending");
			await pending;
			await expect(loadImageSource({ url: "blob:test/mid-fail" })).rejects.toThrow();
			expect(cachedImageSourceBytes()).toBe(before);
		} finally {
			clock.mockRestore();
			if (memory) Object.defineProperty(navigator, "deviceMemory", memory);
			else Reflect.deleteProperty(navigator, "deviceMemory");
			for (const url of urls) revokeMediaUrl(url);
		}
		expect(cachedImageSourceBytes()).toBeLessThanOrEqual(base);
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
});
