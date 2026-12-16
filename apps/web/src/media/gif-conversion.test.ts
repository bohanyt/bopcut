import { expect, spyOn, test } from "bun:test";
import { existsSync, promises as fsPromises, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path, { dirname } from "node:path";
import { ownedJobName } from "@/agent/job-scratch";
import { POST } from "@/app/api/agent/[...slug]/route";
import * as retrieval from "@/retrieval/server";
import { diskFilled, notEnoughSpace, CONVERT_RESERVE_BYTES } from "./convert-disk";
import { handleGif, MAX_GIF_BYTES, MAX_GIF_OUTPUT_BYTES, UPLOAD_STALLED } from "./gif-server";

// A GIF header (a 4x2 canvas) and some bytes: the tools are stand-ins, so only the header is read.
const gif = ({ width = 4, height = 2 }: { width?: number; height?: number } = {}) => {
	const head = Buffer.from("GIF89a\0\0\0\0 bytes", "latin1");
	head.writeUInt16LE(width, 6);
	head.writeUInt16LE(height, 8);
	return head;
};
const post = ({ body, init = {} }: { body: BodyInit; init?: RequestInit }) => POST(new Request("http://localhost/api/agent/gif", { method: "POST", body, ...init }), {
	params: Promise.resolve({ slug: ["gif"] }),
});

test.each([
	["video/webm", "#software: Lavf\n0, 0, 0, 1, 1, 0x00000000\n", "libvpx-vp9", "yuva420p"],
	["video/mp4", "#software: Lavf\n", "libx264", "yuv420p"],
])("GIF conversion returns %s with the configured ffmpeg", async (mime, probe, codec, pixelFormat) => {
	const originalFfmpeg = process.env.BOPENCUT_FFMPEG;
	process.env.BOPENCUT_FFMPEG = '"custom ffmpeg" --configured';
	let directory: string | undefined;
	const runner = spyOn(retrieval, "defaultRunner").mockImplementation(async (command, args) => {
		expect(command).toBe("custom ffmpeg");
		expect(args[0]).toBe("--configured");
		const input = args[args.indexOf("-i") + 1];
		directory = dirname(input);
		expect(readFileSync(input).equals(gif())).toBe(true);
		if (args.includes("framecrc")) {
			if (args.includes("copy")) {
				return { stdout: "0, 0, 0, 6, 42, 0x00000000\n0, 6, 6, 6, 42, 0x00000000\n", stderr: "" };
			}
			expect(args[args.indexOf("-vf") + 1]).toContain("lavfi.signalstats.YMIN:value=128:function=less");
			return { stdout: probe, stderr: "" };
		}
		expect(args).toContain(codec);
		expect(args).toContain(pixelFormat);
		if (mime === "video/webm") expect(args.join(" ")).toContain("-row-mt 1 -tile-columns 2");
		if (mime === "video/mp4") expect(args[args.indexOf("-bf") + 1]).toBe("0");
		expect(args[args.indexOf("-stream_loop") + 1]).toBe("2");
		expect(args[args.indexOf("-fps_mode") + 1]).toBe("passthrough");
		expect(args[args.indexOf("-enc_time_base") + 1]).toBe("1:100");
		expect(args[args.indexOf("-fs") + 1]).toBe(String(MAX_GIF_OUTPUT_BYTES));
		writeFileSync(args.at(-1)!, "converted");
		return { stdout: "", stderr: "" };
	});
	try {
		const response = await post({ body: gif() });
		// The answer is sent as it is read (#1610): until then its folder holds it, and the GIF is already gone.
		expect(await fsPromises.readdir(directory!)).toEqual([mime === "video/webm" ? "out.webm" : "out.mp4"]);
		expect(response.headers.get("Content-Type")).toBe(mime);
		expect(await response.text()).toBe("converted");
		expect(response.headers.get("X-Bopencut-GIF-Variable-Delay")).toBeNull();
		expect(runner).toHaveBeenCalledTimes(3);
		expect(directory).toBeDefined();
		expect(existsSync(directory!)).toBe(false);
	} finally {
		runner.mockRestore();
		if (originalFfmpeg === undefined) delete process.env.BOPENCUT_FFMPEG;
		else process.env.BOPENCUT_FFMPEG = originalFfmpeg;
	}
});

test.each([
	["58.29.100", true, "video/webm"],
	["58.29.100", false, "video/mp4"],
	["60.16.100", true, "video/webm"],
	["61.7.100", true, "video/webm"],
] as const)("FFmpeg Lavf%s preserves three GIF loops (alpha: %p)", async (version, alpha, mime) => {
	let commands = 0;
	const runner = spyOn(retrieval, "defaultRunner").mockImplementation(async (_command, args) => {
		commands++;
		if (args.includes("rawvideo")) {
			return { stdout: `#software: Lavf${version}\n${alpha ? "0, 8, 8, 24, 42, 0x00000000\n" : ""}`, stderr: "" };
		}
		if (args.includes("framecrc")) {
			expect(args).toContain("copy");
			return { stdout: "#tb 0: 1/100\n0, 0, 0, 6, 42, 0x00000000\n0, 6, 6, 4, 42, 0x00000000\n0, 10, 10, 5, 42, 0x00000000\n", stderr: "" };
		}
		if (version.startsWith("61.")) {
			expect(args[args.indexOf("-stream_loop") + 1]).toBe("2");
		} else {
			expect(args).not.toContain("-stream_loop");
			const input = args[args.indexOf("-i") + 1];
			const concat = Buffer.from(input.split(",")[1], "base64").toString("utf8");
			expect(concat.match(/duration 0\.15/g)).toHaveLength(3);
			expect(concat.match(/in\.gif/g)).toHaveLength(3);
		}
		if (version.startsWith("58.")) {
			expect(args).not.toContain("-fps_mode");
			expect(args[args.indexOf("-vf") + 1]).toContain("fps=100/1");
		} else {
			expect(args).toContain("-fps_mode");
		}
		expect(args).toContain(alpha ? "yuva420p" : "yuv420p");
		writeFileSync(args.at(-1)!, "converted");
		return { stdout: "", stderr: "" };
	});
	try {
		const response = await post({ body: gif() });
		expect(response.headers.get("Content-Type")).toBe(mime);
		expect(await response.text()).toBe("converted");
		expect(commands).toBe(3);
		expect(response.headers.get("X-Bopencut-GIF-FPS")).toBe(version.startsWith("58.") ? "20" : null);
		expect(response.headers.get("X-Bopencut-GIF-Variable-Delay")).toBe("1");
	} finally {
		runner.mockRestore();
	}
});

test("a GIF too large, too big decoded or not a GIF is refused before anything is decoded", async () => {
	const calls: string[][] = [];
	const runner = spyOn(retrieval, "defaultRunner").mockImplementation(async (_command, args) => {
		calls.push(args);
		// Two frames, read from packets alone.
		return { stdout: "0, 0, 0, 6, 42, 0x00000000\n0, 6, 6, 6, 42, 0x00000000\n", stderr: "" };
	});
	try {
		const declared = await post({ body: gif(), init: { headers: { "Content-Length": String(MAX_GIF_BYTES + 1) } } });
		expect(declared.status).toBe(413);
		expect(calls).toHaveLength(0);
		expect((await post({ body: "not a gif at all" })).status).toBe(400);
		expect(calls).toHaveLength(0);
		// 60000 x 60000 pixels in each of two frames: refused after the packet count, before the decoding passes.
		const huge = await post({ body: gif({ width: 60000, height: 60000 }) });
		expect(huge.status).toBe(413);
		expect((await huge.json()).error).toContain("60000x60000, 2 frames");
		expect(calls).toHaveLength(1);
		expect(calls[0]).toContain("copy");
	} finally {
		runner.mockRestore();
	}
});

test("a converted video that reaches the output limit is refused, not read and sent", async () => {
	let directory: string | undefined;
	const runner = spyOn(retrieval, "defaultRunner").mockImplementation(async (_command, args) => {
		directory = dirname(args[args.indexOf("-i") + 1]);
		if (args.includes("copy")) return { stdout: "0, 0, 0, 6, 42, 0x00000000\n", stderr: "" };
		if (args.includes("framecrc")) return { stdout: "#software: Lavf\n", stderr: "" };
		// ffmpeg stops once the file passes the limit given to -fs (here 16 bytes).
		expect(args[args.indexOf("-fs") + 1]).toBe("16");
		writeFileSync(args.at(-1)!, "x".repeat(20));
		return { stdout: "", stderr: "" };
	});
	try {
		const request = new Request("http://localhost/api/agent/gif", { method: "POST", body: gif() });
		const response = await handleGif(request, { maxOutputBytes: 16 });
		expect(response.status).toBe(413);
		expect((await response.json()).error).toContain("larger than");
		expect(existsSync(directory!)).toBe(false);
	} finally {
		runner.mockRestore();
	}
});

test("a GIF ffmpeg cannot read is refused with ffmpeg's reason, not a server error", async () => {
	const calls: string[][] = [];
	let packets = "0, 0, 0, 10, 20, 0x409c04af\n";
	const runner = spyOn(retrieval, "defaultRunner").mockImplementation(async (_command, args) => {
		calls.push(args);
		if (args.includes("copy")) return { stdout: packets, stderr: "" };
		// A header claiming a 60000 x 16000 canvas: FFmpeg counts its packet but refuses to decode it.
		throw Object.assign(new Error("exit 69"), { stderr: "[IMGUTILS @ 0] Picture size 60000x16000 is invalid\nError submitting packet to decoder: Invalid data found when processing input\n" });
	});
	try {
		const damaged = await post({ body: gif({ width: 60000, height: 16000 }) });
		expect(damaged.status).toBe(422);
		expect((await damaged.json()).error).toBe("The GIF could not be converted: ffmpeg failed: [IMGUTILS @ 0] Picture size 60000x16000 is invalid Error submitting packet to decoder: Invalid data found when processing input");
		expect(calls).toHaveLength(2);

		// No packets at all: refused before anything is decoded.
		calls.length = 0;
		packets = "#software: Lavf61.1.100\n";
		const empty = await post({ body: gif() });
		expect(empty.status).toBe(422);
		expect((await empty.json()).error).toBe("The GIF has no frames to convert");
		expect(calls).toHaveLength(1);
	} finally {
		runner.mockRestore();
	}
});

/** A body that sends `chunks` one by one, `everyMs` apart, then ends, or sends nothing more when it `stalls`. */
function trickle({ chunks, everyMs, stalls = false }: { chunks: Uint8Array[]; everyMs: number; stalls?: boolean }) {
	let sent = 0;
	const body = new ReadableStream<Uint8Array>({
		async pull(controller) {
			if (sent < chunks.length) {
				if (sent) await new Promise((resolve) => setTimeout(resolve, everyMs));
				controller.enqueue(chunks[sent++]);
			} else if (!stalls) controller.close();
			else await new Promise(() => {});
		},
	});
	return new Request("http://localhost/api/agent/gif", { method: "POST", body, duplex: "half" } as RequestInit);
}
const pieces = (bytes: Uint8Array, count: number) => Array.from({ length: count }, (_, index) =>
	bytes.subarray(Math.floor((index * bytes.length) / count), Math.floor(((index + 1) * bytes.length) / count)));
/** Stand-in tools for an opaque GIF that converts at once. */
const converting = () => spyOn(retrieval, "defaultRunner").mockImplementation(async (_command, args) => {
	if (args.includes("copy")) return { stdout: "0, 0, 0, 10, 20, 0x00000000\n", stderr: "" };
	if (args.includes("rawvideo")) return { stdout: "#software: Lavf61.1.100\n", stderr: "" };
	writeFileSync(args.at(-1)!, "converted");
	return { stdout: "", stderr: "" };
});

test("a GIF upload that stalls is answered 408 and leaves no temp folder; a slow but steady one keeps its conversion time (#1608)", async () => {
	const scratchRoot = await fsPromises.mkdtemp(path.join(os.tmpdir(), "gif-scratch-test-"));
	const runner = converting();
	try {
		const stalled = await handleGif(trickle({ chunks: [gif()], everyMs: 0, stalls: true }), { uploadIdleMs: 40, scratchRoot });
		expect(stalled.status).toBe(408);
		expect((await stalled.json()).error).toBe(UPLOAD_STALLED);
		expect(UPLOAD_STALLED).toBe("The upload stopped before it finished. Check the connection, then import the file again.");
		expect(runner).not.toHaveBeenCalled();
		// Four pieces 80 ms apart (240 ms in all), against a 200 ms limit counted from the end of the upload.
		const slow = await handleGif(trickle({ chunks: pieces(gif(), 4), everyMs: 80 }), { deadlineMs: 200, uploadIdleMs: 1_000, scratchRoot });
		expect(slow.status).toBe(200);
		expect(await slow.text()).toBe("converted");
		// Both conversions had a folder there, and neither is left.
		expect(await fsPromises.readdir(scratchRoot)).toEqual([]);
	} finally {
		runner.mockRestore();
		await fsPromises.rm(scratchRoot, { recursive: true, force: true });
	}
});

test("a disk without room is said before the GIF is taken in, and a disk that fills while it converts is said as such (#1609)", async () => {
	const MIB = 1024 * 1024;
	const scratchRoot = path.join(os.tmpdir(), `gif-scratch-test-${process.pid}-${Date.now()}`);
	// A crash left a conversion's folder: it goes even when the answer is that there is no room.
	const ended = spawnSync(process.execPath, ["-e", ""]).pid!;
	const crashed = path.join(scratchRoot, ownedJobName(`gif-${randomUUID()}`).replace(/\.\d+$/, `.${ended}`));
	await fsPromises.mkdir(crashed, { recursive: true });
	const body = gif();
	const full = async () => ({ drive: "C", free: 300 * MIB });
	const runner = converting();
	try {
		const refused = await handleGif(new Request("http://localhost/api/agent/gif", {
			method: "POST", body, headers: { "content-length": String(body.length) },
		}), { scratchRoot, measure: full });
		expect(refused.status).toBe(507);
		expect((await refused.json()).error).toBe(notEnoughSpace(300 * MIB, body.length + CONVERT_RESERVE_BYTES));
		expect(runner).not.toHaveBeenCalled();
		// Nothing was written, and the crash's folder is gone.
		expect(await fsPromises.readdir(scratchRoot)).toEqual([]);
	} finally {
		runner.mockRestore();
	}

	const filling = spyOn(retrieval, "defaultRunner").mockImplementation(async (_command, args) => {
		if (args.includes("copy")) return { stdout: "0, 0, 0, 10, 20, 0x00000000\n", stderr: "" };
		if (args.includes("rawvideo")) return { stdout: "#software: Lavf61.1.100\n", stderr: "" };
		throw Object.assign(new Error("exit 1"), { stderr: "[out#0/mp4] Error writing trailer: No space left on device", exitCode: 1 });
	});
	let calls = 0;
	const roomThenNone = async () => ({ drive: "C", free: calls++ === 0 ? 50_000 * MIB : 12 * MIB });
	try {
		const filled = await handleGif(new Request("http://localhost/api/agent/gif", { method: "POST", body }), { scratchRoot, measure: roomThenNone });
		expect(filled.status).toBe(507);
		expect((await filled.json()).error).toBe(diskFilled(12 * MIB));
		expect(await fsPromises.readdir(scratchRoot)).toEqual([]);
	} finally {
		filling.mockRestore();
		await fsPromises.rm(scratchRoot, { recursive: true, force: true });
	}
});

test("FFmpeg still running at the GIF's deadline is stopped and answered 504 (#1608)", async () => {
	const runner = spyOn(retrieval, "defaultRunner").mockImplementation(async (_command, args, signal) => {
		if (args.includes("copy")) return { stdout: "0, 0, 0, 10, 20, 0x00000000\n", stderr: "" };
		if (args.includes("rawvideo")) return { stdout: "#software: Lavf61.1.100\n", stderr: "" };
		await new Promise((resolve) => signal?.addEventListener("abort", resolve, { once: true }));
		throw new Error("stopped");
	});
	try {
		const response = await handleGif(new Request("http://localhost/api/agent/gif", { method: "POST", body: gif() }), { deadlineMs: 30 });
		expect(response.status).toBe(504);
		expect((await response.json()).error).toMatch(/^The GIF was not converted within \d+(\.\d+)? minutes$/);
	} finally {
		runner.mockRestore();
	}
});

test("a GIF sent while FFmpeg is not installed is answered as the setup's fault", async () => {
	const runner = spyOn(retrieval, "defaultRunner").mockImplementation(async () => {
		throw Object.assign(new Error("spawn ffmpeg ENOENT"), { code: "ENOENT" });
	});
	try {
		const response = await post({ body: gif() });
		expect(response.status).toBe(503);
		expect((await response.json()).error).toBe("ffmpeg was not found. Install it or set BOPENCUT_FFMPEG.");
	} finally {
		runner.mockRestore();
	}
});

test("a GIF with transparency, sent to an FFmpeg without VP9, is answered as the setup's fault (#1607)", async () => {
	const runner = spyOn(retrieval, "defaultRunner").mockImplementation(async (_command, args) => {
		if (args.includes("copy")) return { stdout: "0, 0, 0, 10, 20, 0x00000000\n", stderr: "" };
		if (args.includes("rawvideo")) return { stdout: "#software: Lavf61.1.100\n0, 0, 0, 1, 1, 0x00000000\n", stderr: "" };
		throw Object.assign(new Error("tool exited with code 8"), { stderr: "Unknown encoder 'libvpx-vp9'\n", exitCode: 8 });
	});
	try {
		const response = await post({ body: gif() });
		expect(response.status).toBe(503);
		expect((await response.json()).error).toBe("FFmpeg on this computer has no VP9 (libvpx-vp9) encoder. Install an FFmpeg build that includes it, then import again.");
	} finally {
		runner.mockRestore();
	}
});

test("ffmpeg is stopped when the tab cancels the conversion", async () => {
	const cancel = new AbortController();
	let toolSignal: AbortSignal | undefined;
	const runner = spyOn(retrieval, "defaultRunner").mockImplementation(async (_command, _args, signal) => {
		toolSignal = signal;
		cancel.abort();
		return { stdout: "", stderr: "" };
	});
	try {
		await expect(post({ body: gif(), init: { signal: cancel.signal } })).rejects.toThrow("cancelled");
		expect(toolSignal?.aborted).toBe(true);
	} finally {
		runner.mockRestore();
	}
});
