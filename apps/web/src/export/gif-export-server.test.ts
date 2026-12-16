import { expect, spyOn, test } from "bun:test";
import { existsSync, promises as fs, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path, { dirname } from "node:path";
import { POST } from "@/app/api/agent/[...slug]/route";
import * as retrieval from "@/retrieval/server";
import { GIF_NO_SPACE, GIF_UPLOAD_STALLED, gifPasses, handleGifExport, MAX_GIF_EXPORT_BYTES } from "./gif-export-server";

const video = Buffer.from("a rendered video");
const request = (query: string, init: RequestInit = {}) =>
	new Request(`http://localhost/api/agent/gif-export?${query}`, { method: "POST", body: video, ...init });

/** Stand-in FFmpeg: each pass writes its last argument (the palette, then the GIF). */
function ffmpeg(gif = "GIF89a frames") {
	const calls: string[][] = [];
	let folder: string | undefined;
	const runner = spyOn(retrieval, "defaultRunner").mockImplementation(async (_command, args) => {
		calls.push(args);
		const input = args[args.indexOf("-i") + 1];
		folder = dirname(input);
		expect(readFileSync(input).equals(video)).toBe(true);
		writeFileSync(args.at(-1)!, args.includes("gif") ? gif : "palette");
		return { stdout: "", stderr: "" };
	});
	return { runner, calls, folder: () => folder };
}

test("the passes: one palette then the frames for a smaller GIF, a palette per frame for better colors", () => {
	const files = { input: "in.video", palette: "palette.png", output: "out.gif", maxBytes: 1000 };
	expect(gifPasses({ fps: 15, loop: true, colors: "smaller" }, files)).toEqual([
		["-i", "in.video", "-an", "-vf", "fps=15,palettegen=stats_mode=diff:reserve_transparent=0", "-frames:v", "1", "-update", "1", "palette.png"],
		["-i", "in.video", "-i", "palette.png", "-an", "-filter_complex",
			"[0:v]fps=15[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle", "-loop", "0", "-fs", "1000", "-f", "gif", "out.gif"],
	]);
	expect(gifPasses({ fps: 10, loop: false, colors: "better" }, files)).toEqual([
		["-i", "in.video", "-an", "-filter_complex",
			"[0:v]fps=10,split[a][b];[a]palettegen=stats_mode=single:reserve_transparent=0[p];[b][p]paletteuse=new=1:dither=sierra2_4a",
			"-loop", "-1", "-fs", "1000", "-f", "gif", "out.gif"],
	]);
});

test("the editor's export route makes the GIF and sends it as it is read; nothing is left behind", async () => {
	const tool = ffmpeg();
	try {
		const response = await POST(request("fps=15&loop=1&colors=smaller"), { params: Promise.resolve({ slug: ["gif-export"] }) });
		expect(response.status).toBe(200);
		expect(response.headers.get("Content-Type")).toBe("image/gif");
		// Until it is read, its folder holds only the GIF: the video went once FFmpeg was done.
		expect(await fs.readdir(tool.folder()!)).toEqual(expect.arrayContaining(["out.gif"]));
		expect(await fs.readdir(tool.folder()!)).not.toContain("in.video");
		expect(await response.text()).toBe("GIF89a frames");
		expect(tool.calls).toHaveLength(2);
		expect(tool.calls[1]).toContain("-fs");
		expect(tool.calls[1][tool.calls[1].indexOf("-fs") + 1]).toBe(String(MAX_GIF_EXPORT_BYTES));
		expect(existsSync(tool.folder()!)).toBe(false);
	} finally {
		tool.runner.mockRestore();
	}
});

test("better colors take one pass, and a GIF that plays once says so", async () => {
	const tool = ffmpeg();
	try {
		const response = await handleGifExport(request("fps=10&loop=0&colors=better"));
		expect(await response.text()).toBe("GIF89a frames");
		expect(tool.calls).toHaveLength(1);
		expect(tool.calls[0][tool.calls[0].indexOf("-loop") + 1]).toBe("-1");
	} finally {
		tool.runner.mockRestore();
	}
});

test("options that are not a GIF's, and a video too large, are refused before FFmpeg runs", async () => {
	const tool = ffmpeg();
	try {
		const bad = await handleGifExport(request("fps=99&loop=1&colors=smaller"));
		expect(bad.status).toBe(400);
		expect((await bad.json()).error).toContain("fps");
		const large = await handleGifExport(request("fps=15&loop=1&colors=smaller", { headers: { "content-length": String(video.length) } }), { maxSourceBytes: 4 });
		expect(large.status).toBe(413);
		expect((await large.json()).error).toBe("Videos larger than 0 MB are not made into a GIF");
		expect(tool.calls).toHaveLength(0);
	} finally {
		tool.runner.mockRestore();
	}
});

test("a video that stops arriving is answered 408 as an export, and leaves no folder", async () => {
	const scratchRoot = await fs.mkdtemp(path.join(os.tmpdir(), "gif-export-stall-"));
	const tool = ffmpeg();
	try {
		const body = new ReadableStream<Uint8Array>({
			start(controller) { controller.enqueue(video); },
			pull: () => new Promise(() => {}),
		});
		const stalled = await handleGifExport(
			new Request("http://localhost/api/agent/gif-export?fps=15&loop=1&colors=smaller", { method: "POST", body, duplex: "half" } as RequestInit),
			{ scratchRoot, uploadIdleMs: 40 },
		);
		expect(stalled.status).toBe(408);
		expect((await stalled.json()).error).toBe(GIF_UPLOAD_STALLED);
		expect(tool.calls).toHaveLength(0);
		expect(await fs.readdir(scratchRoot)).toEqual([]);
	} finally {
		tool.runner.mockRestore();
		await fs.rm(scratchRoot, { recursive: true, force: true });
	}
});

test("a GIF that reaches its limit is refused with what to change, not sent", async () => {
	const tool = ffmpeg("x".repeat(20));
	try {
		const response = await handleGifExport(request("fps=15&loop=1&colors=smaller"), { maxOutputBytes: 16 });
		expect(response.status).toBe(413);
		expect((await response.json()).error).toBe("The GIF would be larger than 0 MB. Choose a smaller width, a lower frame rate or a shorter timeline.");
		expect(existsSync(tool.folder()!)).toBe(false);
	} finally {
		tool.runner.mockRestore();
	}
});

test("FFmpeg's failures: its reason, the setup's fault, the deadline, and a disk without room", async () => {
	const scratchRoot = await fs.mkdtemp(path.join(os.tmpdir(), "gif-export-test-"));
	let failure: (signal?: AbortSignal) => Promise<never> = async () => {
		throw Object.assign(new Error("exit 1"), { stderr: "Invalid data found when processing input\n", exitCode: 1 });
	};
	const runner = spyOn(retrieval, "defaultRunner").mockImplementation(async (_command, _args, signal) => failure(signal));
	try {
		const damaged = await handleGifExport(request("fps=15&loop=1&colors=smaller"), { scratchRoot });
		expect(damaged.status).toBe(422);
		expect((await damaged.json()).error).toBe("The GIF could not be made: ffmpeg failed: Invalid data found when processing input");

		failure = async () => { throw Object.assign(new Error("spawn ffmpeg ENOENT"), { code: "ENOENT" }); };
		const missing = await handleGifExport(request("fps=15&loop=1&colors=smaller"), { scratchRoot });
		expect(missing.status).toBe(503);
		expect((await missing.json()).error).toBe("ffmpeg was not found. Install it or set BOPENCUT_FFMPEG.");

		failure = async (signal) => {
			await new Promise((resolve) => signal?.addEventListener("abort", resolve, { once: true }));
			throw new Error("stopped");
		};
		const slow = await handleGifExport(request("fps=15&loop=1&colors=smaller"), { scratchRoot, deadlineMs: 30 });
		expect(slow.status).toBe(504);
		expect((await slow.json()).error).toMatch(/^The GIF was not made within \d+(\.\d+)? minutes$/);

		const full = await handleGifExport(request("fps=15&loop=1&colors=smaller"), { scratchRoot, measure: async () => ({ drive: "C", free: 1024 }) });
		expect(full.status).toBe(507);
		expect((await full.json()).error).toBe(GIF_NO_SPACE);
		// Every GIF had its folder, and none is left.
		expect(await fs.readdir(scratchRoot)).toEqual([]);
	} finally {
		runner.mockRestore();
		await fs.rm(scratchRoot, { recursive: true, force: true });
	}
});
