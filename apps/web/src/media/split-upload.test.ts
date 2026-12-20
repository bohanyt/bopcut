import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, promises as fs, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { POST } from "@/app/api/agent/[...slug]/route";
import { runProcess } from "@/retrieval/process";
import type { Runner } from "@/retrieval/server";
import { resetH264Encoders } from "./h264-encoder";
import { type JoinManifest, joinBody, readManifest } from "./split-upload";
import { handleVideoJoin, saveParts } from "./split-upload-server";

let root: string;
beforeAll(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), "oc-split-upload-"));
});
afterAll(() => fs.rm(root, { recursive: true, force: true }));
beforeEach(() => resetH264Encoders());

const manifestOf = (files: Blob[], { starts, duration = 2, ...more }: Partial<JoinManifest> & { starts?: number[]; duration?: number } = {}): JoinManifest => ({
	parts: files.map((file, index) => ({ size: file.size, start: starts?.[index] ?? index * duration, duration })), fps: 30, realTime: false, playable: false, ...more,
});
const post = (body: BodyInit, headers: Record<string, string> = {}) => new Request("http://localhost/api/agent/video-join", { method: "POST", body, headers });
const folder = () => fs.mkdtemp(path.join(root, "dir-"));
/** The bytes in pieces of `size`, as a connection may cut them. */
const inPieces = (bytes: Uint8Array, size: number) => new ReadableStream<Uint8Array>({
	start(controller) {
		for (let at = 0; at < bytes.length; at += size) controller.enqueue(bytes.slice(at, at + size));
		controller.close();
	},
});

test("a manifest reads back as it was sent; one that describes no two parts is none", () => {
	const manifest = manifestOf([new Blob(["ab"]), new Blob(["c"])], { realTime: true, playable: true });
	expect(readManifest(JSON.stringify(manifest))).toEqual(manifest);
	const [first, second] = manifest.parts;
	for (const bad of ["", "{", "null", "[]", JSON.stringify({ ...manifest, parts: [first] }), JSON.stringify({ ...manifest, parts: [first, null] }),
		JSON.stringify({ ...manifest, parts: [first, { ...second, size: 0 }] }), JSON.stringify({ ...manifest, parts: [first, { ...second, start: -1 }] }),
		JSON.stringify({ ...manifest, parts: [first, { ...second, duration: 0 }] }), JSON.stringify({ ...manifest, fps: 0 })]) expect(readManifest(bad)).toBeNull();
});

describe("the files sent one after another", () => {
	const contents = ["first part", "2\n2", "the third one"];
	const files = contents.map((text) => new Blob([text]));
	const sent = async () => new Uint8Array(await joinBody(manifestOf(files), files).arrayBuffer());
	const save = async (bytes: Uint8Array, { size = 7, max = 1e6, begin = async () => null as Response | null } = {}) => {
		const dir = await folder();
		return { dir, saved: await saveParts({ body: inPieces(bytes, size), dir, max, idleMs: 1000, begin }) };
	};

	test("are written whole, wherever the connection cuts them", async () => {
		const bytes = await sent();
		for (const size of [1, 7, 64, bytes.length]) {
			const { saved } = await save(bytes, { size });
			if (saved === "too large" || saved instanceof Response) throw new Error("refused");
			expect(await Promise.all(saved.files.map((file) => fs.readFile(file, "utf8")))).toEqual(contents);
		}
	});

	test("are refused when one is cut short, more comes than was said, or nothing describes them", async () => {
		const bytes = await sent();
		for (const wrong of [bytes.slice(0, -1), new Uint8Array([...bytes, 65]), new TextEncoder().encode("no manifest\nfirst part"), new TextEncoder().encode("no line at all")]) {
			const { saved } = await save(wrong);
			expect(saved instanceof Response && saved.status).toBe(400);
		}
	});

	test("too large, or refused by what the manifest says: no file is written", async () => {
		const bytes = await sent();
		const large = await save(bytes, { max: 10 });
		expect(large.saved).toBe("too large");
		const full = await save(bytes, { begin: async () => Response.json({ error: "full" }, { status: 507 }) });
		expect(full.saved instanceof Response && full.saved.status).toBe(507);
		expect([...await fs.readdir(large.dir), ...await fs.readdir(full.dir)]).toEqual([]);
	});
});

/** Stand-in tools: ffprobe says each part's streams (`extradata` and `rates`, the sound's, per part) and that a join is `joined` seconds long; FFmpeg writes "joined". */
function tools({ codec = "h264", pixelFormat = "yuv420p", extradata = [], rates = [], alpha = 255, joined = "4", failCopy = false }: {
	codec?: string; pixelFormat?: string; extradata?: readonly string[]; rates?: readonly (string | null)[]; alpha?: number; joined?: string; failCopy?: boolean;
} = {}) {
	const runs: { args: string[]; list: string }[] = [];
	let dir = "";
	const runner: Runner = async (command, args) => {
		if (args.includes("-encoders")) return { stdout: " V....D libx264              libx264 H.264 (codec h264)", stderr: "" };
		if (args.at(-1) === "-") return { stdout: "", stderr: "" };
		const file = args.at(-1)!;
		if (/ffprobe/.test(command)) {
			dir = path.dirname(file);
			if (args.includes("-show_data_hash")) {
				const part = Number(file.split("part-")[1]);
				const sound = rates[part] === null ? [] : [{ codec_type: "audio", codec_name: "aac", sample_rate: rates[part] ?? "48000", channels: 2 }];
				// A timecode track is another in every part, and is not joined.
				const streams = [{ codec_type: "video", codec_name: codec, extradata_hash: extradata[part] ?? "same" }, ...sound, { codec_type: "data", extradata_hash: String(part) }];
				return { stdout: JSON.stringify({ streams }), stderr: "" };
			}
			return { stdout: JSON.stringify({ streams: [{ codec_name: codec, pix_fmt: pixelFormat, duration: file.includes("part-") ? "2" : joined }] }), stderr: "" };
		}
		if (args.includes("format=rgba,alphaextract")) {
			writeFileSync(file, Uint8Array.from([255, alpha]));
			return { stdout: "", stderr: "" };
		}
		runs.push({ args, list: await fs.readFile(args[args.indexOf("-i") + 1], "utf8") });
		if (failCopy && args[args.indexOf("-c:v") + 1] === "copy") throw Object.assign(new Error("exit"), { stderr: "Could not write header", exitCode: 1 });
		writeFileSync(file, "joined");
		return { stdout: "", stderr: "" };
	};
	return { runs, options: { runner, encodeRunner: () => runner }, folderGone: () => dir !== "" && !existsSync(dir) };
}
/** The answer, read to its end: that closes the file it is sent from. */
const join = async (manifest: JoinManifest, files: Blob[], options?: Parameters<typeof handleVideoJoin>[1]) => {
	const response = await handleVideoJoin(post(joinBody(manifest, files)), options);
	const body = new Uint8Array(await response.arrayBuffer());
	const { headers, status } = response;
	return { status, type: headers.get("Content-Type"), alpha: headers.get("X-Bopencut-Video-Alpha"), body, text: new TextDecoder().decode(body) };
};
const videoCodec = (args: string[]) => args[args.indexOf("-c:v") + 1];
const parts = [new Blob(["one"]), new Blob(["two"])];

describe("POST /api/agent/video-join", () => {
	test("parts the browser plays, with nothing missing between them, are put together without encoding", async () => {
		const { runs, options, folderGone } = tools();
		const { status, type, text } = await join(manifestOf(parts, { playable: true }), parts, options);
		expect([status, type, text]).toEqual([200, "video/mp4", "joined"]);
		expect(runs).toHaveLength(1);
		expect(videoCodec(runs[0].args)).toBe("copy");
		expect(runs[0].args.at(-1)).toEndWith("out.mp4");
		expect(runs[0].list.match(/part-\d/g)).toEqual(["part-0", "part-1"]);
		expect(runs[0].list).toContain("duration 2\n");
		expect(folderGone()).toBe(true);
	});

	test("in real time without gaps each part stays where it started, so fractions of a frame do not add up", async () => {
		const { runs, options } = tools({ joined: "3.99" });
		await join(manifestOf(parts, { starts: [0, 1.99], realTime: true, playable: true }), parts, options);
		expect(runs.map(({ args }) => videoCodec(args))).toEqual(["copy"]);
		expect(runs[0].list).toContain("duration 1.99\n");
	});

	test("VP9 parts go in a WebM, also without encoding", async () => {
		const { runs, options } = tools({ codec: "vp9" });
		const { type } = await join(manifestOf(parts, { playable: true }), parts, options);
		expect(type).toBe("video/webm");
		expect([videoCodec(runs[0].args), runs[0].args[runs[0].args.indexOf("-c:a") + 1]]).toEqual(["copy", "libopus"]);
	});

	test("are encoded when the browser cannot play them, the files or their sound are set up differently, or the codec is another", async () => {
		for (const [manifest, setup] of [
			[{ playable: false }, {}], [{ playable: true }, { extradata: ["one", "another"] }], [{ playable: true }, { codec: "prores" }],
			[{ playable: true }, { rates: ["48000", "44100"] }], [{ playable: true }, { rates: ["48000", null] }],
		] as const) {
			const { runs, options } = tools(setup);
			expect((await join(manifestOf(parts, manifest), parts, options)).status).toBe(200);
			expect(runs.map(({ args }) => videoCodec(args))).toEqual(["libx264"]);
		}
	});

	test("a join without encoding that fails, or comes out with another length, is encoded instead", async () => {
		for (const setup of [{ failCopy: true }, { joined: "2" }]) {
			const { runs, options } = tools(setup);
			const { status } = await join(manifestOf(parts, { playable: true }), parts, options);
			expect([status, runs.map(({ args }) => videoCodec(args))]).toEqual([200, ["copy", "libx264"]]);
		}
	});

	test("gaps kept in real time are filled, so the recording is encoded; transparent when the parts are", async () => {
		const manifest = manifestOf(parts, { starts: [0, 5], realTime: true, playable: true });
		const opaque = tools();
		await join(manifest, parts, opaque.options);
		expect(videoCodec(opaque.runs[0].args)).toBe("libx264");
		expect(opaque.runs[0].args[opaque.runs[0].args.indexOf("-vf") + 1]).toContain("drawbox");
		expect(opaque.runs[0].list).toContain("duration 5\n");
		const clear = tools({ pixelFormat: "yuva422p", alpha: 0 });
		const { type, alpha } = await join(manifest, parts, clear.options);
		expect([type, alpha, videoCodec(clear.runs[0].args)]).toEqual(["video/webm", "1", "libvpx-vp9"]);
	});

	test("parts that overlap are refused with the reason, and a disk too full for the copy before they are sent", async () => {
		const { runs, options } = tools();
		const overlap = await join(manifestOf(parts, { starts: [0, 1], realTime: true }), parts, options);
		expect([overlap.status, JSON.parse(overlap.text).error]).toEqual([422, "Part 2 starts 1 s before Part 1 ends: more than a frame, so they are not one recording"]);
		const big = [new Blob([new Uint8Array(1000)]), new Blob([new Uint8Array(1000)])];
		const measure = async () => ({ free: 2 * 1024 ** 3 + 3000, drive: "d" });
		expect((await join(manifestOf(big, { playable: true }), big, { ...options, measure })).status).toBe(507);
		expect((await join(manifestOf(big), big, { ...options, measure })).status).toBe(200);
		expect(runs).toHaveLength(1);
	});

	test("the route sends a recording's parts to the join", async () => {
		const response = await POST(post("nothing"), { params: Promise.resolve({ slug: ["video-join"] }) });
		expect([response.status, (await response.json()).error]).toEqual([400, "The recording's parts were not described, so they were not joined"]);
	});

	test.skipIf(!Bun.which("ffmpeg") || !Bun.which("ffprobe"))("FFmpeg itself: H.264 parts whose sound runs on past the picture come out with every frame, untouched and in time", async () => {
		const files = await Promise.all([0, 1, 2].map(async (index) => {
			const file = path.join(root, `h264-${index}.mp4`);
			await runProcess("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=64x64:r=30:d=1", "-f", "lavfi", "-i", `sine=f=${300 + index * 200}:d=1.2:r=48000`,
				"-c:v", "libx264", "-bf", "2", "-pix_fmt", "yuv420p", "-c:a", "aac", file]);
			return new Blob([await fs.readFile(file)]);
		}));
		const { status, body } = await join(manifestOf(files, { duration: 1, playable: true }), files);
		expect(status).toBe(200);
		const joined = path.join(root, "joined.mp4");
		await fs.writeFile(joined, body);
		const packets = async (file: string) => (await runProcess("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "packet=pts_time,size", "-of", "csv=p=0", file]))
			.stdout.trim().split(/\r?\n/).map((line) => line.split(",").map(Number));
		const made = await packets(joined);
		const sources = (await Promise.all([0, 1, 2].map((index) => packets(path.join(root, `h264-${index}.mp4`))))).flat();
		expect(made).toHaveLength(90);
		// The picture's own bytes: nothing was encoded again. A part's first frame may carry its decoder setup too.
		expect(made.filter(([, size], index) => size === sources[index][1]).length).toBeGreaterThanOrEqual(87);
		const times = made.map(([time]) => time).sort((a, b) => a - b);
		expect(times.every((time, index) => Math.abs(time - times[0] - index / 30) < 0.002)).toBe(true);
		// A part that starts a third of a frame before the one before it ends: every frame is still there, in its place.
		const early = await join(manifestOf(files, { duration: 1, starts: [0, 0.99, 1.98], realTime: true, playable: true }), files);
		await fs.writeFile(joined, early.body);
		const placed = (await packets(joined)).map(([time]) => time).sort((a, b) => a - b);
		expect(placed).toHaveLength(90);
		expect([placed[30] - placed[0], placed[60] - placed[0]].map((time) => time.toFixed(2))).toEqual(["0.99", "1.98"]);
	});
});
