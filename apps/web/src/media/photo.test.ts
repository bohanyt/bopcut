import { afterAll, describe, expect, spyOn, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { toast } from "sonner";
import type { Runner } from "@/retrieval/server";
import { storageService } from "@/services/storage/service";
import { finishJpeg, readHeif, seenSize } from "./heif";
import { handlePhoto, NOT_A_HEIC_PHOTO, OLD_FFMPEG_FOR_HEIC, photoFilter } from "./photo-server";
import { FFMPEG_NEEDED_FOR_PHOTO, processMediaFile } from "./processing";
import { releaseMediaAssetUrls } from "./url-release";

const bytes = (...parts: (number[] | string | Uint8Array)[]) => new Uint8Array(parts.flatMap((part) => (typeof part === "string" ? Array.from(part, (letter) => letter.charCodeAt(0)) : [...part])));
const long = (value: number) => [value >>> 24, (value >> 16) & 255, (value >> 8) & 255, value & 255];
const box = (type: string, ...parts: Parameters<typeof bytes>) => {
	const inside = bytes(...parts);
	return bytes(long(inside.length + 8), type, inside);
};
const ispe = (width: number, height: number) => box("ispe", [0, 0, 0, 0], long(width), long(height));
/** A phone's photo: item 49 is the picture, 1 a tile, 50 its thumbnail. `own` are the picture's properties after its size, `tiles` its tile's. */
function heic({ own = [], tiles = [], wide = false, photo = 49 }: { own?: Uint8Array[]; tiles?: Uint8Array[]; wide?: boolean; photo?: number } = {}): Uint8Array {
	const properties = [ispe(512, 512), ispe(4032, 3024), ispe(320, 240), ...own, ...tiles];
	const numbers = [2, ...own.map((_, index) => index + 4)];
	const list = (item: number, of: number[]) => [item >> 8, item & 255, of.length, ...of.flatMap((number) => (wide ? [0x80, number] : [0x80 | number]))];
	return bytes(
		box("ftyp", "heic", long(0), "mif1heic"),
		box("meta", [0, 0, 0, 0], box("hdlr", [0, 0, 0, 0], "....pict"), box("pitm", [0, 0, 0, 0, photo >> 8, photo & 255]), box("iprp",
			box("ipco", ...properties),
			box("ipma", [0, 0, 0, wide ? 1 : 0], long(3), list(1, [1, ...tiles.map((_, index) => own.length + index + 4)]), list(49, numbers), list(50, [3])),
		), box("iref", [wide ? 1 : 0, 0, 0, 0], ...(wide ? [box("thmb", long(50), [0, 1], long(49)), box("dimg", long(49), [0, 1], long(1))] : [box("thmb", [0, 50, 0, 1, 0, 49]), box("dimg", [0, 49, 0, 1, 0, 1])]))),
		box("mdat", "picture"),
	);
}
const turned = (angle: number) => box("irot", [angle]);

describe("what a HEIC photo says about itself", () => {
	test("its size, not that of its tiles or thumbnail, and its color profile", () => {
		const profile = bytes("Display P3");
		expect(readHeif(heic({ own: [box("colr", "prof", profile)] }))).toEqual({ id: 49, width: 4032, height: 3024, changes: [], profile });
		// Many phones say the profile of the tiles only; the picture's own comes first.
		for (const wide of [false, true]) expect(readHeif(heic({ wide, tiles: [box("colr", "prof", profile)] }))?.profile).toEqual(profile);
		expect(readHeif(heic({ own: [box("colr", "prof", profile)], tiles: [box("colr", "prof", "sRGB")] }))?.profile).toEqual(profile);
		// Newer files number their properties in two bytes; a profile of another kind is no ICC profile.
		expect(readHeif(heic({ wide: true, own: [box("colr", "nclx", [0, 12, 0, 13, 0, 6, 128])] }))).toEqual({ id: 49, width: 4032, height: 3024, changes: [], profile: null });
	});

	test("how it is turned and mirrored, in the order the file says", () => {
		const changes = (...own: Uint8Array[]) => readHeif(heic({ own }))?.changes;
		expect([0, 1, 2, 3].map((angle) => changes(turned(angle)))).toEqual([[], ["left"], ["half"], ["right"]]);
		expect(changes(turned(3), box("imir", [1]))).toEqual(["right", "mirror"]);
		expect(changes(box("imir", [0]), turned(1))).toEqual(["flip", "left"]);
		const size = (...own: Uint8Array[]) => seenSize(readHeif(heic({ own }))!);
		expect(size(turned(3))).toEqual({ width: 3024, height: 4032 });
		expect(size(turned(2))).toEqual({ width: 4032, height: 3024 });
	});

	test("a file that is no photo, or is cut short, says nothing", () => {
		const whole = heic();
		for (const file of [new Uint8Array(), bytes("ftyp"), whole.subarray(0, 60), heic({ photo: 7 }), box("mdat", "x"), bytes(long(4), "meta")]) expect(readHeif(file)).toBeNull();
	});
});

describe("the photo put together", () => {
	const photo = { id: 49, width: 1000, height: 600, changes: [] as never[], profile: null };
	const tile = (stream_index: number, tile_horizontal_offset: number, tile_vertical_offset: number) => ({ stream_index, tile_horizontal_offset, tile_vertical_offset });
	const grid = { width: 1000, height: 600, horizontal_offset: 0, vertical_offset: 0, subcomponents: [tile(0, 0, 0), tile(1, 512, 0), tile(2, 0, 512), tile(3, 512, 512)] };
	const END = "scale=out_color_matrix=bt601:out_range=pc,format=yuvj420p";

	test("from its tiles, cut to its size, then turned", () => {
		const probed = { streams: [{ index: 0, id: "0x1" }], stream_groups: [{ id: "0x32", type: "Tile Grid", components: [] }, { id: "0x31", type: "Tile Grid", components: [grid] }] };
		expect(photoFilter(photo, probed)).toBe(`[0:0][0:1][0:2][0:3]xstack=inputs=4:layout=0_0|512_0|0_512|512_512,crop=1000:600:0:0,${END}`);
		expect(photoFilter({ ...photo, changes: ["right", "mirror"] }, probed)).toEndWith(`crop=1000:600:0:0,transpose=clock,hflip,${END}`);
	});

	test("from its one picture when it has no tiles", () => {
		expect(photoFilter(photo, { streams: [{ index: 0, id: "0x32" }, { index: 1, id: "0x31" }] })).toBe(`[0:1]${END}`);
	});

	test("not at all when FFmpeg found only its pieces, or says something odd", () => {
		expect(photoFilter(photo, { streams: [{ index: 0, id: "0x1" }, { index: 1, id: "0x2" }] })).toBeNull();
		expect(photoFilter(photo, {})).toBeNull();
		const odd = { ...grid, subcomponents: [{ ...tile(0, 0, 0), stream_index: "0];movie=x" }] };
		expect(photoFilter(photo, { stream_groups: [{ id: "0x31", type: "Tile Grid", components: [odd] }] })).toBeNull();
	});
});

const segment = (marker: number, ...parts: Parameters<typeof bytes>) => {
	const inside = bytes(...parts);
	return bytes([0xff, marker, (inside.length + 2) >> 8, (inside.length + 2) & 255], inside);
};

describe("the finished JPEG", () => {
	const header = segment(0xe0, "JFIF\0"), table = segment(0xc4, [1, 2]), frame = segment(0xc0, [8, 0, 60, 0, 100, 3]), scan = bytes(segment(0xda, [3]), [1, 2, 0xff, 0xd9]);
	const jpeg = bytes([0xff, 0xd8], header, segment(0xe1, "Exif\0\0turned"), table, frame, scan);

	test("has the photo's profile and no note that would turn it again", () => {
		const profile = bytes("a profile");
		const { bytes: finished, ...size } = finishJpeg(jpeg, profile)!;
		expect(size).toEqual({ width: 100, height: 60 });
		expect(finished).toEqual(bytes([0xff, 0xd8], header, segment(0xe2, "ICC_PROFILE\0", [1, 1], profile), table, frame, scan));
		expect(finishJpeg(jpeg, null)!.bytes).toEqual(bytes([0xff, 0xd8], header, table, frame, scan));
	});

	test("takes a large profile in pieces", () => {
		const profile = new Uint8Array(70_000).fill(0xaa);
		const { bytes: finished } = finishJpeg(jpeg, profile)!;
		const text = Buffer.from(finished).toString("latin1");
		expect(text.split("ICC_PROFILE\0").slice(1).map((piece) => [piece.charCodeAt(0), piece.charCodeAt(1)])).toEqual([[1, 2], [2, 2]]);
		expect(finished.filter((byte) => byte === 0xaa).length).toBe(70_000);
	});

	test("is nothing when the file is no JPEG or ends early", () => {
		expect(finishJpeg(bytes("PNG"), null)).toBeNull();
		expect(finishJpeg(jpeg.subarray(0, 30), null)).toBeNull();
	});
});

describe("POST /api/agent/photo", () => {
	const scratchRoot = path.join(os.tmpdir(), `photo-test-${process.pid}`);
	afterAll(() => fs.rm(scratchRoot, { recursive: true, force: true }));
	const measure = async () => ({ free: 1e12, drive: "test" });
	const found = JSON.stringify({ streams: [{ index: 0, id: "0x31" }] });
	const jpegOf = (width: number, height: number) => bytes([0xff, 0xd8], segment(0xc0, [8, height >> 8, height & 255, width >> 8, width & 255, 3]), segment(0xda, [3]), [1]);
	const tools = ({ probed = found, size = [4032, 3024] }: { probed?: string | Error; size?: [number, number] } = {}): Runner => async (_command, args) => {
		if (args.includes("-show_stream_groups")) {
			if (typeof probed !== "string") throw probed;
			return { stdout: probed, stderr: "" };
		}
		await fs.writeFile(args.at(-1)!, jpegOf(...size));
		return { stdout: "", stderr: "" };
	};
	const post = (body: Uint8Array, runner = tools()) =>
		handlePhoto(new Request("http://localhost/api/agent/photo", { method: "POST", body: body as BodyInit }), { runner, scratchRoot, measure });
	const error = async (response: Response) => [response.status, ((await response.json()) as { error: string }).error];

	test("answers the photo as a JPEG with its color profile, and keeps nothing", async () => {
		const response = await post(heic({ own: [box("colr", "prof", "Display P3")] }));
		expect([response.status, response.headers.get("Content-Type")]).toEqual([200, "image/jpeg"]);
		expect(Buffer.from(await response.arrayBuffer()).toString("latin1")).toContain("ICC_PROFILE\0\x01\x01Display P3");
		expect(await fs.readdir(scratchRoot)).toEqual([]);
	});

	test("finds what a photo says about itself behind its picture too, however large that is", async () => {
		const photo = heic(), meta = photo.indexOf("m".charCodeAt(0), 24) - 4, described = photo.subarray(meta, photo.length - 15);
		const picture = new Uint8Array(3_000_000), far = bytes([0, 0, 0, 1], "mdat", long(0), long(picture.length + 16), picture);
		expect(new TextDecoder().decode(described.subarray(4, 8))).toBe("meta");
		for (const before of [box("mdat", picture), far]) expect((await post(bytes(photo.subarray(0, meta), before, described))).status).toBe(200);
		// Cut off behind the picture, or without end.
		for (const file of [bytes(photo.subarray(0, meta), far), bytes(photo.subarray(0, meta), long(0), "mdat", described), bytes(photo.subarray(0, meta), long(0x7fffffff), "meta")]) {
			expect((await post(file)).status).toBe(422);
		}
	});

	test("says what is wrong: no photo, an old or missing FFmpeg, or only a piece of the photo", async () => {
		expect(await error(await post(bytes("not a photo")))).toEqual([422, NOT_A_HEIC_PHOTO]);
		const unknown = Object.assign(new Error("failed"), { exitCode: 1, stderr: "Unrecognized option 'show_stream_groups'.\nError splitting the argument list: Option not found" });
		expect(await error(await post(heic(), tools({ probed: unknown })))).toEqual([422, OLD_FFMPEG_FOR_HEIC]);
		expect(await error(await post(heic(), tools({ probed: JSON.stringify({ streams: [{ index: 0, id: "0x1" }] }) })))).toEqual([422, OLD_FFMPEG_FOR_HEIC]);
		expect(await error(await post(heic(), tools({ size: [512, 512] })))).toEqual([422, NOT_A_HEIC_PHOTO]);
		// Turned a quarter, the JPEG is as wide as the photo is high.
		expect((await post(heic({ own: [turned(1)] }), tools({ size: [3024, 4032] }))).status).toBe(200);
		const missing = await post(heic(), tools({ probed: Object.assign(new Error("spawn ffprobe ENOENT"), { code: "ENOENT" }) }));
		expect(missing.status).toBe(503);
		expect(await fs.readdir(scratchRoot)).toEqual([]);
	});
});

describe("importing a HEIC photo", () => {
	/** Imports `file` while the server answers `answer`, in a browser that cannot show HEIC. */
	const importing = async (file: File, answer: () => Response) => {
		const pictures: string[] = [];
		class Picture {
			onload: (() => void) | null = null;
			onerror: (() => void) | null = null;
			naturalWidth = 4032;
			naturalHeight = 3024;
			removeAttribute() {}
			set src(url: string) {
				pictures.push(url);
				queueMicrotask(() => (converted ? this.onload?.() : this.onerror?.()));
			}
		}
		let converted = false;
		const globals = {
			window: { Image: Picture },
			document: { createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage: () => {} }), toDataURL: () => "data:image/jpeg;base64,thumb" }) },
		};
		const saved = Object.getOwnPropertyDescriptors(globalThis);
		for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
		const errors = spyOn(toast, "error").mockImplementation(() => "");
		const asked: string[] = [];
		const stubs = [
			errors,
			spyOn(storageService, "canStoreFile").mockResolvedValue({ canStore: true, availableBytes: 1e12 } as never),
			spyOn(globalThis, "fetch").mockImplementation((async (url: string) => {
				asked.push(url);
				const response = answer();
				converted = response.ok;
				return response;
			}) as typeof fetch),
		];
		const failures: string[] = [];
		try {
			const asset = await processMediaFile({ file, signal: new AbortController().signal, onFailure: (reason) => failures.push(reason) });
			if (asset) releaseMediaAssetUrls(asset);
			const [title, options] = (errors.mock.calls[0] ?? []) as [string?, { description?: string; action?: { label: string } }?];
			return { asset, asked, failures, said: title && [title, options?.description, options?.action?.label] };
		} finally {
			for (const stub of stubs) stub.mockRestore();
			for (const key of Object.keys(globals)) {
				if (saved[key]) Object.defineProperty(globalThis, key, saved[key]);
				else Reflect.deleteProperty(globalThis, key);
			}
		}
	};
	const jpeg = () => new Response("jpeg", { headers: { "Content-Type": "image/jpeg" } });

	test("makes it a JPEG that remembers its photo, whatever the system calls the file", async () => {
		for (const [name, type] of [["IMG_0001.HEIC", "image/heic"], ["IMG_0001.heic", ""], ["IMG_0001.jpg", "image/jpeg"]]) {
			const photo = new File([heic() as BlobPart], name, { type, lastModified: 5 });
			const { asset, asked, failures } = await importing(photo, jpeg);
			expect(asset).toMatchObject({ name: "IMG_0001.jpg", type: "image", width: 4032, importedFrom: { name, size: photo.size, lastModified: 5 } });
			expect([asset?.file.type, asked, failures]).toEqual(["image/jpeg", ["/api/agent/photo"], []]);
		}
	});

	test("a real JPEG is not sent anywhere", async () => {
		const { asked } = await importing(new File([new Uint8Array([0xff, 0xd8, 0xff])], "photo.jpg", { type: "image/jpeg" }), jpeg);
		expect(asked).toEqual([]);
	});

	test("says why it could not be opened, with a way to Setup when FFmpeg is missing", async () => {
		const photo = new File([heic() as BlobPart], "IMG_0002.HEIC", { type: "" });
		const refused = (status: number, error: string) => () => Response.json({ error }, { status });
		const missing = await importing(photo, refused(503, "ffmpeg was not found. Install it or set BOPENCUT_FFMPEG."));
		expect(missing).toMatchObject({ asset: null, failures: [FFMPEG_NEEDED_FOR_PHOTO], said: ["Failed to process IMG_0002.HEIC", FFMPEG_NEEDED_FOR_PHOTO, "Open Setup"] });
		const old = await importing(photo, refused(422, OLD_FFMPEG_FOR_HEIC));
		expect(old).toMatchObject({ asset: null, failures: [OLD_FFMPEG_FOR_HEIC], said: ["Failed to process IMG_0002.HEIC", OLD_FFMPEG_FOR_HEIC, undefined] });
		// A server from before this says nothing about photos.
		const unknown = await importing(photo, refused(404, "Not found"));
		expect(unknown.failures).toEqual(["HEIC/HEIF photos are not supported; use a JPEG or PNG of it"]);
	});
});
