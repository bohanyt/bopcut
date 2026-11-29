import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { generateImageThumbnail } from "./processing";

/** What the thumbnail canvas was drawn from, and the bitmaps the browser made. */
let drawn: unknown[] = [];
let bitmaps: { width: number; height: number; closed: boolean; options: ImageBitmapOptions }[] = [];
let bitmapMode: "ok" | "unsupported" | "slow" = "ok";
let finishSlow: (() => void) | undefined;

class FakeImage {
	onload: (() => void) | null = null;
	onerror: (() => void) | null = null;
	naturalWidth = 0;
	naturalHeight = 0;
	removeAttribute() {}
	set src(_url: string) {
		queueMicrotask(() => {
			// A portrait photo: its natural size already follows the EXIF orientation.
			this.naturalWidth = 6000;
			this.naturalHeight = 8000;
			this.onload?.();
		});
	}
}

const saved = { window: globalThis.window, document: globalThis.document, createImageBitmap: globalThis.createImageBitmap };
beforeEach(() => {
	drawn = [];
	bitmaps = [];
	bitmapMode = "ok";
	Object.assign(globalThis, {
		window: { Image: FakeImage },
		document: {
			createElement: () => ({
				width: 0, height: 0,
				getContext: () => ({ drawImage: (source: unknown) => drawn.push(source) }),
				toDataURL: () => "data:image/jpeg;base64,thumb",
			}),
		},
		createImageBitmap: (_file: Blob, options: ImageBitmapOptions) => {
			if (bitmapMode === "unsupported") return Promise.reject(new DOMException("unsupported", "InvalidStateError"));
			const bitmap = { width: options.resizeWidth!, height: options.resizeHeight!, closed: false, options, close() { this.closed = true; } };
			bitmaps.push(bitmap);
			if (bitmapMode === "slow") return new Promise((resolve) => { finishSlow = () => resolve(bitmap); });
			return Promise.resolve(bitmap);
		},
	});
});
afterEach(() => Object.assign(globalThis, saved));

const file = new Blob(["jpeg"], { type: "image/jpeg" });

describe("photo thumbnails", () => {
	test("a photo is decoded by the browser at thumbnail size, keeping its full size and orientation", async () => {
		const result = await generateImageThumbnail({ url: "blob:photo", file, signal: new AbortController().signal });
		expect(result).toEqual({ thumbnailUrl: "data:image/jpeg;base64,thumb", width: 6000, height: 8000 });
		expect(bitmaps).toHaveLength(1);
		expect(bitmaps[0]).toMatchObject({ width: 540, height: 720, closed: true });
		expect(bitmaps[0].options).toMatchObject({ resizeQuality: "high", imageOrientation: "from-image" });
		expect(drawn).toEqual([bitmaps[0]]);
	});

	test("an image the browser cannot decode that way (an SVG) is drawn from the image element", async () => {
		bitmapMode = "unsupported";
		const result = await generateImageThumbnail({ url: "blob:vector", file, signal: new AbortController().signal });
		expect(result.width).toBe(6000);
		expect(drawn).toHaveLength(1);
		expect(drawn[0]).toBeInstanceOf(FakeImage);
	});

	test("without the file, the image element is drawn as before", async () => {
		await generateImageThumbnail({ url: "blob:photo", signal: new AbortController().signal });
		expect(bitmaps).toHaveLength(0);
		expect(drawn[0]).toBeInstanceOf(FakeImage);
	});

	test("cancelling while the browser decodes stops the import and releases the late bitmap", async () => {
		bitmapMode = "slow";
		const controller = new AbortController();
		const thumbnail = generateImageThumbnail({ url: "blob:photo", file, signal: controller.signal });
		while (!bitmaps.length) await Promise.resolve();
		controller.abort(new Error("switched project"));
		await expect(thumbnail).rejects.toThrow("switched project");
		finishSlow!();
		await Promise.resolve();
		await Promise.resolve();
		expect(bitmaps[0].closed).toBe(true);
		expect(drawn).toHaveLength(0);
	});
});
