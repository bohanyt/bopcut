import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { takeFullVersion } from "./full-version";

let root: string;
let previous: string | undefined;
beforeAll(async () => {
	previous = process.env.BOPENCUT_DATA;
	root = await fs.mkdtemp(path.join(os.tmpdir(), "full-version-"));
	process.env.BOPENCUT_DATA = path.join(root, "data");
});
afterAll(async () => {
	if (previous === undefined) delete process.env.BOPENCUT_DATA;
	else process.env.BOPENCUT_DATA = previous;
	await fs.rm(root, { recursive: true, force: true });
});

const url = "https://youtu.be/abc";
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypisom"), Buffer.alloc(80, 1)]);
const stored = {
	id: "m", name: "A trip.mp4", type: "video", fileType: "video/mp4", diskFile: "m.mp4", width: 640, height: 360, duration: 90, fps: 30, size: 5,
	hasAudio: true, words: [{ text: "hi", start: 0, end: 1 }], credit: { credit: "by Someone" }, thumbnailUrl: "data:image/jpeg;base64,/9j/4AAQ",
	light: { url, larger: { width: 1920, height: 1080, fps: 30 } },
};
const video = { url, path: "retrieved/full.mp4", width: 1920, height: 1080, duration: 90.02, fps: 30, hasAudio: true };
const files = () => path.join(root, "files");
const media = () => path.join(root, "data", "projects", "p", "media");
const take = (more: object = {}) => takeFullVersion({ id: "p", mediaId: "m", body: { ...video, ...more }, filesRoot: files() });
const metadata = async () => JSON.parse(await fs.readFile(path.join(media(), "_metadata", "m.json"), "utf8"));
const write = (value: object) => fs.writeFile(path.join(media(), "_metadata", "m.json"), JSON.stringify(value));

beforeEach(async () => {
	await fs.rm(media(), { recursive: true, force: true });
	await fs.mkdir(path.join(media(), "_metadata"), { recursive: true });
	await fs.mkdir(path.join(media(), "_waveforms"), { recursive: true });
	await fs.writeFile(path.join(media(), "..", "project.json"), JSON.stringify({ metadata: { id: "p", name: "p" } }));
	await write(stored);
	await fs.writeFile(path.join(media(), "m.mp4"), "light");
	await fs.writeFile(path.join(media(), "_waveforms", "m.0.bin"), "peaks");
	await fs.mkdir(path.join(files(), "retrieved"), { recursive: true });
	await fs.writeFile(path.join(files(), "retrieved", "full.mp4"), MP4);
});

describe("the full version of an online video takes the light one's place (#2053)", () => {
	test("the same media with its words, name and credit, the new picture, and no light mark or old file left", async () => {
		const response = await take();
		expect(response.status).toBe(200);
		expect(response.headers.get("X-Media-Revision")).toBeTruthy();
		const now = await metadata();
		const { light: _light, thumbnailUrl: _thumbnail, ...kept } = stored;
		expect(now).toMatchObject({ ...kept, diskFile: "m.m4v", size: MP4.length, width: 1920, height: 1080, duration: 90.02 });
		expect(now).not.toHaveProperty("light");
		expect((await response.json()).media).toMatchObject({ id: "m", width: 1920, diskFile: "m.m4v" });
		expect((await fs.readdir(media())).sort()).toEqual(["_metadata", "_waveforms", "m.m4v"]);
		expect(await fs.readFile(path.join(media(), "m.m4v"))).toEqual(MP4);
		// The waveform is of the light file's bytes: it is drawn again.
		expect(await fs.readdir(path.join(media(), "_waveforms"))).toEqual([]);
		// The fetched file stays in the agent's folder, and no half-made file is left behind.
		expect(await fs.readdir(path.join(files(), "retrieved"))).toEqual(["full.mp4"]);
		expect(await fs.readdir(path.join(root, "data", "uploads"))).toEqual([]);
	});

	test("media removed or full already, or light for another link, is left alone", async () => {
		await write({ ...stored, light: { ...stored.light, url: "https://youtu.be/other" } });
		expect((await take()).status).toBe(409);
		const { light: _light, ...full } = stored;
		await write(full);
		expect((await take()).status).toBe(409);
		expect(await metadata()).toEqual(full);
		await fs.rm(path.join(media(), "_metadata", "m.json"));
		expect((await take()).status).toBe(409);
		expect(await fs.readFile(path.join(media(), "m.mp4"), "utf8")).toBe("light");
		expect(await fs.readdir(path.join(root, "data", "uploads"))).toEqual([]);
	});

	test("only a video fetched into the agent's folder is taken", async () => {
		await fs.writeFile(path.join(files(), "secret.mp4"), MP4);
		await fs.writeFile(path.join(files(), "retrieved", "notes.mp4"), "not a video at all, only named like one");
		for (const [more, status] of [
			[{ path: "secret.mp4" }, 400], [{ path: "retrieved/../secret.mp4" }, 404], [{ path: "C:/secret.mp4" }, 400], [{ path: undefined }, 400],
			[{ path: "retrieved/gone.mp4" }, 404], [{ path: "retrieved/notes.mp4" }, 400], [{ width: 0 }, 400], [{ duration: "90" }, 400], [{ hasAudio: undefined }, 400],
		] as const) {
			expect((await take(more)).status).toBe(status);
		}
		expect(await metadata()).toEqual(stored);
	});
});
