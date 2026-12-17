import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import type { MediaAsset } from "@/media/types";
import type { TScene } from "@/timeline";
import { pictureBytes, readPicture } from "./picture-data";
import { type LoadPicture, PictureUnreadable, readPictures } from "./picture-reading";

const previous = Object.getOwnPropertyDescriptor(globalThis, "OffscreenCanvas");
beforeAll(() => {
	function Surface(width: number, height: number) {
		const canvas = createCanvas(width, height);
		return Object.assign(canvas, { convertToBlob: async ({ type, quality }: { type: string; quality: number }) => new Blob([new Uint8Array(canvas.toBuffer(type as "image/webp", quality * 100))], { type }) });
	}
	Object.defineProperty(globalThis, "OffscreenCanvas", { configurable: true, writable: true, value: Surface });
});
afterAll(() => {
	if (previous) Object.defineProperty(globalThis, "OffscreenCanvas", previous);
	else Reflect.deleteProperty(globalThis, "OffscreenCanvas");
});

const load: LoadPicture = async (file) => {
	const image = await loadImage(Buffer.from(await file.arrayBuffer()));
	return { image: image as never, width: image.width, height: image.height };
};
type Drawing = { type?: "image/png" | "image/jpeg"; clear?: boolean; noise?: boolean; after?: string };
function picture(id: string, width: number, height: number, { type = "image/png", clear = false, noise = false, after = "" }: Drawing = {}): MediaAsset {
	const canvas = createCanvas(width, height), context = canvas.getContext("2d");
	if (noise) {
		const pixels = context.createImageData(width, height);
		for (let at = 0, seed = 1; at < pixels.data.length; at++) pixels.data[at] = at % 4 === 3 ? 255 : (seed = (seed * 48271) % 2147483647) % 256;
		context.putImageData(pixels, 0, 0);
	} else {
		context.fillStyle = "#C81D34";
		context.fillRect(0, 0, clear ? width / 2 : width, height);
	}
	const bytes = new Uint8Array([...canvas.toBuffer(type as "image/png"), ...new TextEncoder().encode(after)]);
	return { id, name: `${id}.${type.slice(6)}`, type: "image", file: new File([bytes], id), width, height, credit: { license: "CC0" } as never };
}
const read = async (...assets: MediaAsset[]) => {
	const elements = [...assets, ...assets].map(({ id }, index) => ({ id: `clip${index}`, type: "image", mediaId: id, params: {} }));
	const tracks = { overlay: [], main: { id: "main", type: "video", elements }, audio: [] } as unknown as TScene["tracks"];
	return [...(await readPictures({ tracks, assets, load })).entries()].map(([id, { picture: kept, shape, whole }]) => {
		const bytes = pictureBytes(kept);
		return { id, kept, bytes, shape, whole, ...readPicture(bytes)! };
	});
};

test("a small picture is kept as it is, with its name and credit; a logo is shown whole in its box, a photo is not", async () => {
	const [logo, photo] = [picture("logo", 60, 20, { clear: true }), picture("photo", 40, 30, { type: "image/jpeg" })];
	const kept = await read(logo, photo);
	expect(kept.map(({ id, shape, whole, type, width, height }) => [id, shape, whole, type, width, height])).toEqual([["logo", 3, true, "image/png", 60, 20], ["photo", 1.3333, false, "image/jpeg", 40, 30]]);
	expect(Buffer.from(kept[0].bytes).equals(Buffer.from(await (logo.file as File).arrayBuffer()))).toBe(true);
	expect(kept.map(({ kept: { name, credit } }) => [name, credit?.license])).toEqual([["logo.png", "CC0"], ["photo.jpeg", "CC0"]]);
});

test("one that says where it was taken is drawn again without that, as large as it was", async () => {
	const [again] = await read(picture("photo", 40, 30, { type: "image/jpeg", after: "Exif\0\0at home" }));
	expect([again.type, again.width, again.height, Buffer.from(again.bytes).includes("at home")]).toEqual(["image/webp", 40, 30, false]);
});

test("one too large is drawn smaller, in its shape; all of them together leave room in the file", async () => {
	const [wide] = await read(picture("wide", 4400, 1100));
	expect([wide.type, wide.width, wide.height, wide.shape]).toEqual(["image/webp", 2048, 512, 4]);
	// Noise is the hardest to make small: each of eight gets an eighth of the room.
	const many = await read(...Array.from({ length: 8 }, (_, index) => picture(`noise${index}`, 500, 500, { noise: true })));
	expect(many.every(({ bytes, width }) => bytes.length <= (4.5 * 1024 * 1024) / 8 && width >= 300)).toBe(true);
	expect(many[0].shape).toBe(1);
	// A strip longer than a box can be is not cropped in it.
	const [strip] = await read(picture("strip", 2500, 100, { type: "image/jpeg" }));
	expect([strip.shape, strip.whole]).toEqual([20, true]);
});

test("one that cannot be read is named", async () => {
	const warned = spyOn(console, "warn").mockImplementation(() => {});
	const broken = { ...picture("broken", 4, 4), file: new File(["<html>"], "broken") };
	const failed = await read(picture("fine", 4, 4), broken).catch((error: unknown) => error);
	expect([failed instanceof PictureUnreadable, (failed as Error).message]).toEqual([true, "broken.png"]);
	warned.mockRestore();
});
