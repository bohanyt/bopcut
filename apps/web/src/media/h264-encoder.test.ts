import { beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { Runner } from "@/retrieval/server";
import { h264Args, h264EncoderFailed, h264Encoders, hardwareH264Encoders, resetH264Encoders } from "./h264-encoder";

/** FFmpeg listing `listed`, where the encoders in `working` encode the test frame and the others fail. */
function ffmpeg({ listed, working }: { listed: string[]; working: string[] }) {
	const calls: string[] = [];
	const runner: Runner = async (_command, args) => {
		if (args.includes("-encoders")) {
			calls.push("list");
			return { stdout: [" V....D libx264              libx264 H.264", ...listed.map((name) => ` V....D ${name}           ${name}`)].join("\n"), stderr: "" };
		}
		const encoder = args[args.indexOf("-c:v") + 1];
		calls.push(`test ${encoder}`);
		if (!working.includes(encoder)) throw Object.assign(new Error("exit 1"), { stderr: "Cannot load nvcuda.dll", exitCode: 1 });
		return { stdout: "", stderr: "" };
	};
	return { runner, calls };
}

const signal = new AbortController().signal;
const ask = (runner: Runner, extra: Partial<Parameters<typeof h264Encoders>[0]> = {}) =>
	h264Encoders({ ffmpeg: ["ffmpeg"], runner, signal, platform: "win32", ...extra });

beforeEach(() => resetH264Encoders());

describe("the H.264 encoder of a conversion (#1612)", () => {
	test("unset: the GPU encoders that encode a test frame, in order, then libx264; kept while the server runs when all did", async () => {
		// A laptop with an NVIDIA GPU and Quick Sync: both work.
		const both = ffmpeg({ listed: ["h264_nvenc", "h264_qsv"], working: ["h264_nvenc", "h264_qsv"] });
		expect(await ask(both.runner)).toEqual(["h264_nvenc", "h264_qsv", "libx264"]);
		expect(await ask(both.runner, { now: Date.now() + 24 * 60 * 60_000 })).toEqual(["h264_nvenc", "h264_qsv", "libx264"]);
		expect(both.calls).toEqual(["list", "test h264_nvenc", "test h264_qsv"]);
	});

	test("a listed encoder that fails its test frame is left out, and asked again after five minutes", async () => {
		// A build that lists NVENC on a computer whose NVIDIA GPU is busy, and Quick Sync that works.
		const working = ["h264_qsv"];
		const tools = ffmpeg({ listed: ["h264_nvenc", "h264_qsv"], working });
		const now = Date.now();
		expect(await ask(tools.runner, { now })).toEqual(["h264_qsv", "libx264"]);
		expect(await ask(tools.runner, { now: now + 60_000 })).toEqual(["h264_qsv", "libx264"]);
		expect(tools.calls).toEqual(["list", "test h264_nvenc", "test h264_qsv"]);
		working.push("h264_nvenc");
		expect(await ask(tools.runner, { now: now + 5 * 60_000 + 1 })).toEqual(["h264_nvenc", "h264_qsv", "libx264"]);
		// The list itself is not asked again.
		expect(tools.calls.filter((call) => call === "list")).toHaveLength(1);
	});

	test("an encoder that failed on a file is skipped for five minutes", async () => {
		const tools = ffmpeg({ listed: ["h264_nvenc"], working: ["h264_nvenc"] });
		const now = 1_000_000;
		h264EncoderFailed("h264_nvenc", now);
		expect(await ask(tools.runner, { now: now + 60_000 })).toEqual(["libx264"]);
		expect(await ask(tools.runner, { now: now + 5 * 60_000 + 1 })).toEqual(["h264_nvenc", "libx264"]);
	});

	test("a setting is used when FFmpeg lists it; libx264 there means the processor only", async () => {
		const tools = ffmpeg({ listed: ["h264_nvenc", "h264_amf"], working: ["h264_nvenc"] });
		expect(await ask(tools.runner, { configured: "h264_amf" })).toEqual(["h264_amf", "libx264"]);
		const warn = spyOn(console, "warn").mockImplementation(() => {});
		try {
			expect(await ask(tools.runner, { configured: " h264_videotoolbox " })).toEqual(["libx264"]);
			expect(await ask(tools.runner, { configured: "h264_videotoolbox" })).toEqual(["libx264"]);
			// Said once; a name is matched as written, never as a pattern.
			expect(warn).toHaveBeenCalledTimes(1);
			expect(await ask(tools.runner, { configured: "h264_nvenc." })).toEqual(["libx264"]);
			expect(await ask(tools.runner, { configured: "h264_nvenc[" })).toEqual(["libx264"]);
			expect(await ask(tools.runner, { configured: "nvenc" })).toEqual(["libx264"]);
		} finally {
			warn.mockRestore();
		}
		// A setting is not test-encoded: the person chose it.
		expect(tools.calls).toEqual(["list"]);
		const none = ffmpeg({ listed: ["h264_nvenc"], working: ["h264_nvenc"] });
		expect(await ask(none.runner, { configured: "libx264" })).toEqual(["libx264"]);
		expect(none.calls).toEqual([]);
	});

	test("no GPU encoder, or FFmpeg not answering, leaves libx264", async () => {
		expect(await ask(ffmpeg({ listed: [], working: [] }).runner)).toEqual(["libx264"]);
		resetH264Encoders();
		const missing: Runner = async () => { throw Object.assign(new Error("spawn ffmpeg ENOENT"), { code: "ENOENT" }); };
		expect(await ask(missing)).toEqual(["libx264"]);
	});

	test("the GPU encoders per platform, and the arguments each gets", () => {
		expect(hardwareH264Encoders("win32")).toEqual(["h264_nvenc", "h264_qsv", "h264_amf"]);
		expect(hardwareH264Encoders("darwin")).toEqual(["h264_videotoolbox"]);
		expect(h264Args("h264_nvenc")).toEqual([
			"-c:v", "h264_nvenc", "-preset", "p5", "-cq", "21", "-pix_fmt", "yuv420p",
			"-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2", "-movflags", "+faststart",
		]);
		expect(h264Args("h264_qsv")).toContain("nv12");
		expect(h264Args("libx264").slice(0, 6)).toEqual(["-c:v", "libx264", "-preset", "veryfast", "-crf", "18"]);
	});
});
