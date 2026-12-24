import { afterAll, beforeAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fakePicture, fakeVideo, writeFakeVideoTools } from "./__tests__/fake-video-tools";
import { characterModel, cutOutCharacter, handleCharacterGet, handleCharacterPost, matteFileResponse, matteReportResponse, readArea } from "./character-cutout";
import type { BrowserExit } from "./hidden-browser";

let root: string, data: string;
let tools: Awaited<ReturnType<typeof writeFakeVideoTools>>;
const savedData = process.env.BOPENCUT_DATA;
beforeAll(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), "character-files-"));
	data = await fs.mkdtemp(path.join(os.tmpdir(), "character-data-"));
	process.env.BOPENCUT_DATA = data;
	tools = await writeFakeVideoTools(data);
	await fs.writeFile(path.join(root, "stream.mp4"), fakeVideo(3, { width: 64, height: 36 }));
	await fs.writeFile(path.join(root, "art.png"), fakePicture({ width: 800, height: 600 }));
	await fs.writeFile(path.join(root, "model.onnx"), "the model");
});
afterAll(async () => {
	if (savedData === undefined) delete process.env.BOPENCUT_DATA;
	else process.env.BOPENCUT_DATA = savedData;
	await fs.rm(root, { recursive: true, force: true });
	await fs.rm(data, { recursive: true, force: true });
});

const at = "http://127.0.0.1:3000";
const model = async () => path.join(root, "model.onnx");
/** A hidden browser whose page does `page` with its key. */
function browser(page: (key: string) => Promise<unknown>) {
	const seen = { urls: [] as string[], stopped: 0 };
	const launch = (url: string) => {
		seen.urls.push(url);
		let gone: (exit: BrowserExit) => void = () => {};
		const exited = new Promise<BrowserExit>((resolve) => { gone = resolve; });
		void page(url.split("/").at(-1)!);
		return { exited, async stop() { seen.stopped++; gone({ code: 0, afterMs: 1 }); } };
	};
	return { seen, launch };
}
const post = (key: string, body: object) => matteReportResponse(new Request(`${at}/api/agent/matte/${key}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), key);
const file = (key: string, which: string) => matteFileResponse(new Request(`${at}/api/agent/matte/${key}?file=${which}`), key);
/** The page as it works: it reads both files and sends a matte as long as the video. */
const works = async (key: string) => {
	const video = await file(key, "video");
	const read = await video.arrayBuffer();
	expect(await (await file(key, "model")).text()).toBe("the model");
	await post(key, { done: 5, total: 10 });
	await matteReportResponse(new Request(`${at}/api/agent/matte/${key}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: read }), key);
};
const cut = (input: object, launch: ReturnType<typeof browser>["launch"], stage?: (text: string) => void, signal = AbortSignal.timeout(60_000)) =>
	cutOutCharacter({ name: "vt", replace: true, ...input }, root, signal, { origin: at, launch, model, stage, ffmpeg: tools.ffmpeg, ffprobe: tools.ffprobe });

test("the hidden browser reads the range and the model, and its matte becomes a transparent video lined up with the range", async () => {
	const { seen, launch } = browser(works), stages: string[] = [];
	expect(await cut({ file: "stream.mp4", start: 0.5, end: 2 }, launch, (text) => stages.push(text))).toEqual({
		cutout: "cutouts/vt.webm", source: "stream.mp4", start: 0.5, end: 2, duration: 1.5, width: 64, height: 36,
		asset: { path: "cutouts/vt.webm", type: "video", name: "vt cutout" },
	});
	expect(seen.urls).toEqual([expect.stringMatching(/^http:\/\/127\.0\.0\.1:3000\/agent\/matte\/[\w-]+$/)]);
	expect(seen.stopped).toBe(1);
	expect(stages).toEqual(["getting the clip ready", "opening the hidden browser", "cutting out (50%)", "putting the cutout together"]);
	// Its files are gone with it.
	expect((await file(seen.urls[0].split("/").at(-1)!, "video")).status).toBe(404);
});

test("a picture becomes a transparent picture, and the page is told that it holds still", async () => {
	const still: (string | null)[] = [];
	const { launch } = browser(async (key) => { still.push((await file(key, "video")).headers.get("x-bopcut-still")); await works(key); });
	expect(await cut({ file: "art.png" }, launch)).toMatchObject({ cutout: "cutouts/vt.png", width: 800, height: 600 });
	expect(still).toEqual(["1"]);
});

test("the page is told which part of the picture to cut out of, and a part outside it is refused", async () => {
	const told: (string | null)[] = [];
	const page = () => browser(async (key) => { told.push((await file(key, "video")).headers.get("x-bopcut-area")); await works(key); }).launch;
	const area = { x: 0.7, y: 0.6, width: 0.3, height: 0.4 };
	await cut({ file: "stream.mp4", area }, page());
	await cut({ file: "stream.mp4" }, page());
	expect(told.map((text) => text && JSON.parse(text))).toEqual([area, null]);
	expect(readArea(undefined)).toBeUndefined();
	for (const wrong of [null, "left", { x: 0.7, y: 0 }, { ...area, x: 0.8 }, { ...area, width: 0 }, { ...area, y: Number.NaN }]) expect(() => readArea(wrong)).toThrow("Pass area as");
});

test("the page's reason, a browser that closes, a cancel and a range too long end the run and stop the browser", async () => {
	const none = browser((key) => post(key, { error: "No drawn character was found in this part." }));
	await expect(cut({ file: "stream.mp4" }, none.launch)).rejects.toThrow("No drawn character was found in this part.");
	expect(none.seen.stopped).toBe(1);
	const closes = () => ({ exited: Promise.resolve({ code: 1, afterMs: 5 } as BrowserExit), stop: async () => {} });
	await expect(cut({ file: "stream.mp4" }, closes)).rejects.toThrow("The hidden browser closed before the character was cut out");
	const cancel = new AbortController(), waits = browser(async () => { cancel.abort(); });
	await expect(cut({ file: "stream.mp4" }, waits.launch, undefined, cancel.signal)).rejects.toThrow();
	expect(waits.seen.stopped).toBe(1);
	expect(() => cut({ file: "stream.mp4", start: 0, end: 301 }, waits.launch)).toThrow("at most 5 minutes at a time");
});

test("the model is downloaded once, checked, and a wrong or broken download is not kept", async () => {
	const bytes = new TextEncoder().encode("weights"), folder = path.join(data, ".models-test");
	const wanted = { url: "https://example.test/model", file: "m.onnx", bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
	let asked = 0;
	const answers = (body: BodyInit, status = 200) => (async () => { asked++; return new Response(body, { status }); }) as unknown as typeof fetch;
	await expect(characterModel({ folder, model: wanted, fetchImpl: answers("weightz") })).rejects.toThrow("not the file it should be");
	await expect(characterModel({ folder, model: wanted, fetchImpl: answers("", 503) })).rejects.toThrow("HTTP 503");
	expect(await fs.readdir(folder)).toEqual([]);
	const file = await characterModel({ folder, model: wanted, fetchImpl: answers("weights") });
	expect(await fs.readFile(file, "utf8")).toBe("weights");
	expect(await characterModel({ folder, model: wanted, fetchImpl: answers("weights") })).toBe(file);
	expect(asked).toBe(3);
});

test("the editor's route refuses a bad request and says what a run is doing", async () => {
	const send = (body: object) => handleCharacterPost(new Request(`${at}/api/agent/character`, { method: "POST", body: JSON.stringify(body) }), { filesRoot: root });
	expect((await send({ projectId: "p", mediaId: "m", start: 2, end: 1 })).status).toBe(400);
	expect((await send({ projectId: "p", mediaId: "../m" })).status).toBe(400);
	expect(await handleCharacterGet(new Request(`${at}/api/agent/character?run=none`)).json()).toEqual({ stage: null });
});
