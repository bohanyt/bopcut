import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { MAX_FRAME_UPLOAD_BYTES, closeFramesAttempt, handleFrameUpload, handleFramesResult, stageFramePictures } from "./frames-server";

let workspace: string;
beforeEach(async () => {
	workspace = await fs.mkdtemp(path.join(os.tmpdir(), "frames-server-"));
});
afterEach(async () => {
	await fs.rm(workspace, { recursive: true, force: true });
});

const upload = (rev: string, time: number, fields: Record<string, string> = {}, crop = false, kinds = ["jpeg", "jpeg"]) => {
	const form = new FormData();
	form.set("rev", rev);
	form.set("time", String(time));
	form.set("image", new File([`picture ${time}`], `frame.${kinds[0]}`, { type: `image/${kinds[0]}` }));
	if (crop) form.set("crop", new File([`crop ${time}`], `crop.${kinds[1]}`, { type: `image/${kinds[1]}` }));
	for (const [key, value] of Object.entries(fields)) form.set(key, value);
	return handleFrameUpload(new Request("http://localhost/api/agent/frame", { method: "POST", body: form }), workspace);
};
const result = (body: Record<string, unknown>) =>
	handleFramesResult(new Request("http://localhost/api/agent/frames-result", { method: "POST", body: JSON.stringify(body) }), workspace);
const list = async (...parts: string[]) => (await fs.readdir(path.join(workspace, ...parts)).catch(() => [])).sort();
const written = async () => JSON.parse(await fs.readFile(path.join(workspace, "frames-result.json"), "utf8"));

describe("frames from an editor tab", () => {
	test("wait in their attempt's folder and move to the rev's folder with the result that lists them", async () => {
		expect(await (await upload("r1", 0, { attempt: "a1" }, true)).json()).toEqual({ file: "frames/r1/0.jpg", crop: "frames/r1/0-crop.jpg" });
		expect(await (await upload("r1", 1.5, { attempt: "a1" })).json()).toEqual({ file: "frames/r1/1.5.jpg" });
		expect(await list("frames", "r1")).toEqual([]);
		await result({ rev: "r1", projectId: "p", files: ["frames/r1/0.jpg", "frames/r1/1.5.jpg"], crop: "frames/r1/0-crop.jpg", attempt: "a1" });
		expect(await list("frames", "r1")).toEqual(["0-crop.jpg", "0.jpg", "1.5.jpg"]);
		expect(await fs.readFile(path.join(workspace, "frames", "r1", "1.5.jpg"), "utf8")).toBe("picture 1.5");
		// The attempt's folder is gone, and the result does not carry the attempt.
		expect(await list("frames")).toEqual(["r1"]);
		expect(await written()).toEqual({ rev: "r1", projectId: "p", files: ["frames/r1/0.jpg", "frames/r1/1.5.jpg"], crop: "frames/r1/0-crop.jpg" });
	});

	test("are saved as the kind of picture they are", async () => {
		expect(await (await upload("png", 2, { attempt: "a4" }, true, ["png", "png"])).json()).toEqual({ file: "frames/png/2.png", crop: "frames/png/2-crop.png" });
		expect(await (await upload("png", 2, { variant: "compare" }, false, ["png"])).json()).toEqual({ file: "frames/png/2-compare.png" });
		expect((await upload("png", 3, {}, false, ["gif"])).status).toBe(400);
		expect((await upload("png", 3, {}, true, ["png", "jpeg"])).status).toBe(400);
	});

	test("of a cancelled attempt are removed, and a retry's or another tab's pictures of the same rev stay", async () => {
		await upload("r2", 0, { attempt: "first" });
		await result({ rev: "r2", projectId: "p", files: ["frames/r2/0.jpg"], attempt: "first" });
		await upload("r2", 0, { attempt: "second" });
		await upload("r2", 1, { attempt: "second" });
		await result({ rev: "r2", projectId: "p", files: [], error: "cancelled: the project session changed during the frame request", attempt: "second" });
		expect(await list("frames", "r2")).toEqual(["0.jpg"]);
		expect(await fs.readFile(path.join(workspace, "frames", "r2", "0.jpg"), "utf8")).toBe("picture 0");
		expect(await list("frames")).toEqual(["r2"]);
		expect((await written()).error).toStartWith("cancelled:");
	});

	test("that arrive after their attempt was answered are refused and not kept", async () => {
		await result({ rev: "r3", projectId: "p", files: [], error: "cancelled: the project session changed during the frame request", attempt: "late" });
		const response = await upload("r3", 0, { attempt: "late" });
		expect(response.status).toBe(409);
		expect(await list("frames")).toEqual([]);
	});

	test("written while the cancellation is handled are removed too", async () => {
		const writing = stageFramePictures(workspace, "racing", [["0.jpg", new Uint8Array([1])]]);
		await closeFramesAttempt(workspace, "r4", "racing", false);
		expect(await writing).toBe(false);
		expect(await list("frames", ".staging")).toEqual([]);
		expect(await list("frames", "r4")).toEqual([]);
	});

	test("an attempt still running writes again when another attempt's cleanup removed the staging folder", async () => {
		const realWrite = fs.writeFile;
		const writeFile = spyOn(fs, "writeFile").mockImplementationOnce(async (...args: Parameters<typeof fs.writeFile>) => {
			// Another attempt closes now: its cleanup removes the staging folder, this attempt's folder with it.
			await fs.rm(path.join(workspace, "frames", ".staging"), { recursive: true, force: true });
			return realWrite(...args);
		});
		try {
			expect(await stageFramePictures(workspace, "steady", [["0.jpg", new Uint8Array([1])]])).toBe(true);
			expect(await list("frames", ".staging", "steady")).toEqual(["0.jpg"]);
		} finally {
			writeFile.mockRestore();
		}
	});

	test("a day-old folder of an attempt that never answered is removed with the next answer", async () => {
		await upload("r5", 0, { attempt: "abandoned" });
		await upload("r5", 0, { attempt: "recent" });
		const old = (Date.now() - 25 * 60 * 60 * 1000) / 1000;
		await fs.utimes(path.join(workspace, "frames", ".staging", "abandoned"), old, old);
		await result({ rev: "r6", projectId: "p", files: [], error: "times must be a nonempty list", attempt: "other" });
		expect(await list("frames", ".staging")).toEqual(["recent"]);
	});

	test("without an attempt (an older editor) go straight to the rev's folder", async () => {
		expect(await (await upload("r7", 2, { variant: "compare" })).json()).toEqual({ file: "frames/r7/2-compare.jpg" });
		expect(await list("frames", "r7")).toEqual(["2-compare.jpg"]);
		await result({ rev: "r7", projectId: "p", files: [], compare: ["frames/r7/2-compare.jpg"] });
		expect(await list("frames", "r7")).toEqual(["2-compare.jpg"]);
	});

	test("a malformed attempt is refused", async () => {
		expect((await upload("r8", 0, { attempt: "../escape" })).status).toBe(400);
		expect(await list("frames")).toEqual([]);
	});

	test("a body over the limit is refused before it is read in full, declared or not", async () => {
		const declared = new Request("http://localhost/api/agent/frame", {
			method: "POST", body: "x", headers: { "Content-Length": String(MAX_FRAME_UPLOAD_BYTES + 1), "Content-Type": "multipart/form-data; boundary=b" },
		});
		expect((await handleFrameUpload(declared, workspace)).status).toBe(413);
		// Streamed without a length: reading stops once the limit is passed.
		let sent = 0;
		const chunk = new Uint8Array(1024 * 1024);
		const endless = new ReadableStream<Uint8Array>({
			pull(controller) {
				sent += chunk.byteLength;
				controller.enqueue(chunk);
			},
		});
		const streamed = new Request("http://localhost/api/agent/frame", {
			method: "POST", body: endless, headers: { "Content-Type": "multipart/form-data; boundary=b" },
		});
		expect((await handleFrameUpload(streamed, workspace)).status).toBe(413);
		expect(sent).toBeLessThan(MAX_FRAME_UPLOAD_BYTES + 8 * 1024 * 1024);
		expect(await list("frames")).toEqual([]);
	});

	test("a body that is not a form is refused", async () => {
		const response = await handleFrameUpload(new Request("http://localhost/api/agent/frame", {
			method: "POST", body: "not a form", headers: { "Content-Type": "multipart/form-data; boundary=b" },
		}), workspace);
		expect(response.status).toBe(400);
	});
});
