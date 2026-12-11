import { afterAll, beforeAll, describe, expect, test } from "bun:test";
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
			// A "big" photo decodes to 5200 × 5200 pixels (about 103 MiB).
			this.naturalWidth = url.includes("big") ? 5200 : 40;
			this.naturalHeight = url.includes("big") ? 5200 : 30;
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

	test("large decoded images are let go least recently used first, to fit the device's budget", async () => {
		const memory = Object.getOwnPropertyDescriptor(navigator, "deviceMemory");
		// 2 GB of memory: the 96 MiB floor, under one big photo.
		Object.defineProperty(navigator, "deviceMemory", { configurable: true, value: 2 });
		try {
			loads = 0;
			const small = await loadImageSource({ url: "blob:test/small" });
			await loadImageSource({ url: "blob:test/big-1" });
			await Promise.resolve();
			// The newest stays even past the budget; the small one went first.
			expect(cachedImageSourceBytes()).toBe(5200 * 5200 * 4);
			expect(await loadImageSource({ url: "blob:test/big-1" })).toBeDefined();
			expect(loads).toBe(2);
			expect(await loadImageSource({ url: "blob:test/small" })).not.toBe(small);
			expect(loads).toBe(3);
			// A second big photo pushes out the first, which is decoded again when drawn again.
			await loadImageSource({ url: "blob:test/big-2" });
			await Promise.resolve();
			await loadImageSource({ url: "blob:test/big-1" });
			expect(loads).toBe(5);
		} finally {
			if (memory) Object.defineProperty(navigator, "deviceMemory", memory);
			else Reflect.deleteProperty(navigator, "deviceMemory");
			revokeMediaUrl("blob:test/small");
			revokeMediaUrl("blob:test/big-1");
			revokeMediaUrl("blob:test/big-2");
		}
		expect(cachedImageSourceBytes()).toBeLessThan(5200 * 5200 * 4);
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
