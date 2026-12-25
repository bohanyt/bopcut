import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { RunningBrowser } from "./hidden-browser";
import { handleMcp, type McpOptions } from "./mcp";
import { waitingForRender } from "./render-timeout";
import { fakePicture, fakeVideo, writeFakeVideoTools } from "./__tests__/fake-video-tools";

let workspace: string;
let server: ReturnType<typeof Bun.serve>;
/** What the stand-in for the editor's render route answers. */
let respond: (req: Request) => Response = () => new Response(null, { status: 500 });
const posted: { projectId: string | null; body: Record<string, unknown> }[] = [];

beforeAll(async () => {
	workspace = await fs.mkdtemp(path.join(os.tmpdir(), "agent-mcp-jobs-"));
	server = Bun.serve({
		hostname: "127.0.0.1", port: 0,
		async fetch(req) {
			const url = new URL(req.url);
			if (url.pathname !== "/api/agent/cli/render" || req.method !== "POST") return new Response(null, { status: 404 });
			posted.push({ projectId: url.searchParams.get("projectId"), body: await req.json() });
			return respond(req);
		},
	});
});
afterAll(async () => {
	server.stop(true);
	await fs.rm(workspace, { recursive: true, force: true });
});

/** A render answer that the test writes line by line. Like the render route, it starts with its first stage. */
function feed() {
	let output!: ReadableStreamDefaultController<Uint8Array>;
	let cancelled = false;
	const line = (event: object) => new TextEncoder().encode(JSON.stringify(event) + "\n");
	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			output = controller;
			controller.enqueue(line({ stage: waitingForRender }));
		},
		cancel() { cancelled = true; },
	});
	return {
		response: () => new Response(body, { headers: { "Content-Type": "application/x-ndjson" } }),
		send: (event: object) => output.enqueue(line(event)),
		get cancelled() { return cancelled; },
	};
}

const call = async (name: string, args: Record<string, unknown>, options: McpOptions = {}) => {
	const request = new Request(`http://127.0.0.1:${server.port}/api/mcp`, {
		method: "POST", headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
	});
	return (await (await handleMcp(request, workspace, { jobWaitMs: 0, ...options })).json()).result;
};
const tick = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));

test("export_video renders as a job, and get_job follows it to the video's path", async () => {
	const render = feed();
	respond = () => render.response();
	const started = await call("export_video", { projectId: "demo", name: "Final" });
	expect(started.isError).toBeUndefined();
	const { jobId } = started.structuredContent;
	expect(started.structuredContent).toMatchObject({ kind: "export", projectId: "demo", status: "running" });
	expect(started.structuredContent.message).toContain("Call get_job with this jobId");
	expect(posted.at(-1)).toEqual({ projectId: "demo", body: { command: "export", timeoutMs: 600_000,
		request: { name: "Final", format: "mp4", quality: "very_high", includeAudio: true, allowMissing: false } } });

	render.send({ stage: "encoding 50% (frame 15)" });
	await tick();
	expect((await call("get_job", { jobId, waitSeconds: 0 })).structuredContent).toMatchObject({ status: "running", stage: "encoding 50% (frame 15)" });
	const waited = call("get_job", { jobId, waitSeconds: 5 });
	render.send({ result: { rev: "cli-1", projectId: "demo", status: "done", file: "exports/Final.mp4" } });
	const video = path.join(workspace, "exports", "Final.mp4");
	expect((await waited).structuredContent).toMatchObject({ status: "done", path: video, message: `Exported ${video}.`,
		result: { file: "exports/Final.mp4" } });
});

test("get_frames starts the hidden browser when the route asks, and returns the frames as pictures", async () => {
	const jpeg = (n: number) => Buffer.from([0xff, 0xd8, 0xff, n, 0xff, 0xd9]);
	const folder = path.join(workspace, "frames", "cli-2");
	await fs.mkdir(folder, { recursive: true });
	await fs.writeFile(path.join(folder, "1.jpg"), jpeg(1));
	await fs.writeFile(path.join(folder, "2.jpg"), jpeg(2));
	const render = feed();
	respond = () => render.response();
	const stop = mock(async () => {});
	const launch = mock((_url: string, _profile: string): RunningBrowser => ({ exited: new Promise(() => {}), stop }));
	render.send({ launch: "http://127.0.0.1/agent/render/key", profile: "profile-folder" });
	setTimeout(() => render.send({ result: { rev: "cli-2", projectId: "demo", files: ["frames/cli-2/1.jpg", "frames/cli-2/2.jpg"],
		errors: [{ time: 99, error: "Time outside timeline" }] } }), 100);

	const frames = await call("get_frames", { projectId: "demo", times: [1, 2, 99] }, { launch, jobWaitMs: 5000 });
	expect(launch).toHaveBeenCalledWith("http://127.0.0.1/agent/render/key", "profile-folder");
	expect(stop).toHaveBeenCalled();
	expect(posted.at(-1)!.body).toMatchObject({ command: "frames", request: { times: [1, 2, 99], width: 960, allowMissing: false } });
	expect(frames.isError).toBeUndefined();
	expect(frames.structuredContent).toMatchObject({ status: "done", paths: [path.join(folder, "1.jpg"), path.join(folder, "2.jpg")] });
	expect(frames.structuredContent.message).toBe("Rendered 2 frames; 1 could not be rendered (see result.errors). They are attached as pictures.");
	expect(JSON.parse(frames.content[0].text)).toEqual(frames.structuredContent);
	expect(frames.content.slice(1)).toEqual([1, 2].map((n) => ({ type: "image", data: jpeg(n).toString("base64"), mimeType: "image/jpeg" })));
});

test("get_frames saves a PNG at full size and gives its path, not the picture", async () => {
	const render = feed();
	respond = () => render.response();
	const file = path.join(workspace, "frames", "cli-3", "0.png");
	await fs.mkdir(path.dirname(file), { recursive: true });
	await fs.writeFile(file, "png");
	setTimeout(() => render.send({ result: { rev: "cli-3", projectId: "demo", files: ["frames/cli-3/0.png"] } }), 50);
	const cover = await call("get_frames", { projectId: "demo", times: [0], format: "png", transparent: true }, { jobWaitMs: 5000 });
	expect(posted.at(-1)!.body).toMatchObject({ command: "frames", request: { times: [0], format: "png", transparent: true, allowMissing: false } });
	expect(posted.at(-1)!.body).not.toHaveProperty("request.width");
	expect(cover.structuredContent).toMatchObject({ status: "done", paths: [file] });
	expect(cover.structuredContent.message).toBe("Rendered 1 frame. Saved as PNG at paths, not attached: ask for the same frame without format to look at it.");
	expect(cover.content).toHaveLength(1);
	expect((await call("get_frames", { projectId: "demo", times: [0], transparent: true })).isError).toBe(true);
});

test("export_video names the online videos it shows in their light copy", async () => {
	const video = feed();
	respond = () => video.response();
	video.send({ result: { rev: "cli-5", projectId: "demo", status: "done", file: "exports/Cut.mp4", lightMedia: ["A trip.mp4", "Zoo.mp4"] } });
	const exported = await call("export_video", { projectId: "demo", name: "Cut" }, { jobWaitMs: 5000 });
	expect(exported.structuredContent.message).toContain("Shown in their light copy, as their full quality was not in yet: A trip.mp4, Zoo.mp4.");
});

test("export_video says when the video opens on nothing, with the start that leaves it out", async () => {
	const video = feed();
	respond = () => video.response();
	video.send({ result: { rev: "cli-6", projectId: "demo", status: "done", file: "exports/Cut.mp4", emptyStart: 2.5 } });
	const exported = await call("export_video", { projectId: "demo", name: "Cut" }, { jobWaitMs: 5000 });
	expect(exported.structuredContent.message).toContain("Its first 2.5 s show nothing: unless that is meant, export again with start: 2.5.");
});

test("get_frames and export_video say so when they leave out an edit the editor had not finished", async () => {
	const render = feed();
	respond = () => render.response();
	const warning = "The editor had an unfinished edit. Ask again once the edit is finished.";
	render.send({ result: { rev: "cli-3", projectId: "demo", files: [], editInProgress: true, warning } });
	const frames = await call("get_frames", { projectId: "demo", times: [1] }, { jobWaitMs: 5000 });
	expect(frames.structuredContent).toMatchObject({ status: "done", result: { editInProgress: true } });
	expect(frames.structuredContent.message).toBe(`Rendered 0 frames. They are attached as pictures. ${warning}`);

	const video = feed();
	respond = () => video.response();
	video.send({ result: { rev: "cli-4", projectId: "demo", status: "done", file: "exports/Cut.mp4", editInProgress: true, warning } });
	const exported = await call("export_video", { projectId: "demo", name: "Cut" }, { jobWaitMs: 5000 });
	expect(exported.structuredContent.message).toBe(`Exported ${path.join(workspace, "exports", "Cut.mp4")}. ${warning}`);
});

test("a busy render route, a failed render and invalid input come back as tool errors", async () => {
	respond = () => Response.json({ error: "A CLI render is already running." }, { status: 409 });
	expect(await call("export_video", { projectId: "demo" })).toMatchObject({ isError: true, content: [{ text: "A CLI render is already running." }] });
	const count = posted.length;
	expect(await call("export_video", { projectId: "demo", format: "avi" })).toMatchObject({ isError: true, content: [{ text: "format must be one of mp4, webm, gif, wav" }] });
	expect(await call("get_frames", { projectId: "demo" })).toMatchObject({ isError: true, content: [{ text: expect.stringContaining("Use one of") }] });
	expect(await call("get_frames", { projectId: "demo", times: [-1] })).toMatchObject({ isError: true });
	expect(await call("export_video", { projectId: "../demo" })).toMatchObject({ isError: true });
	expect(posted.length).toBe(count);
	expect(await call("get_job", { jobId: "job-missing" })).toMatchObject({ isError: true, content: [{ text: expect.stringContaining("No job") }] });

	const render = feed();
	respond = () => render.response();
	render.send({ result: { rev: "cli-3", projectId: "demo", status: "error", error: "Encoding failed" } });
	expect(await call("export_video", { projectId: "demo" }, { jobWaitMs: 5000 }))
		.toMatchObject({ isError: true, structuredContent: { status: "failed", message: "The job failed: Encoding failed" } });
});

test("cancel_job stops a running job and its render connection", async () => {
	const render = feed();
	respond = () => render.response();
	const { jobId } = (await call("export_video", { projectId: "demo" })).structuredContent;
	const cancelled = await call("cancel_job", { jobId });
	expect(cancelled.isError).toBeUndefined();
	expect(cancelled.structuredContent).toMatchObject({ jobId, status: "cancelled", message: "The job was cancelled." });
	await tick(200);
	expect(render.cancelled).toBe(true);
	expect((await call("get_job", { jobId, waitSeconds: 0 })).structuredContent.status).toBe("cancelled");
});

test("make_voice speaks with the configured command and saves the take with its words, ready for a draft", async () => {
	const filesRoot = path.join(workspace, "files");
	await fs.mkdir(filesRoot, { recursive: true });
	// A stand-in for a real voice: a quarter second per word, with word times.
	const tts = path.join(workspace, "tts.js");
	await fs.writeFile(tts, `
		const fs = require("node:fs");
		const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
		const text = fs.readFileSync(arg("--text-file"), "utf8");
		if (text === "fail") { console.error("voice model missing"); process.exit(3); }
		const words = text.split(/\\s+/);
		const bytes = words.length * 4000;
		const out = Buffer.alloc(44 + bytes);
		out.write("RIFF", 0); out.writeUInt32LE(36 + bytes, 4); out.write("WAVE", 8); out.write("fmt ", 12);
		out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22); out.writeUInt32LE(8000, 24);
		out.writeUInt32LE(16000, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34); out.write("data", 36); out.writeUInt32LE(bytes, 40);
		fs.writeFileSync(arg("--out"), out);
		fs.writeFileSync(arg("--words"), JSON.stringify(words.map((word, i) => ({ text: word, start: i / 4, end: (i + 1) / 4 }))));
	`);
	const voice = { filesRoot, tts: `"${process.execPath}" "${tts}"`, jobWaitMs: 20_000 };
	const made = await call("make_voice", { name: "hook", text: "Siapa yang menang?" }, voice);
	const take = path.join(filesRoot, "voice", "hook.wav");
	expect(made.isError).toBeUndefined();
	expect(made.structuredContent).toMatchObject({ kind: "voice", projectId: null, status: "done", path: take,
		message: `Saved ${take} (0.75 s). Its asset goes into a submit_draft add op as it is.`,
		result: { path: "voice/hook.wav", duration: 0.75, asset: { path: "voice/hook.wav", type: "audio", name: "hook",
			words: [{ text: "Siapa", start: 0, end: 0.25 }, { text: "yang", start: 0.25, end: 0.5 }, { text: "menang?", start: 0.5, end: 0.75 }] } } });
	expect((await fs.stat(take)).size).toBe(44 + 12_000);

	expect(await call("make_voice", { name: "hook", text: "Lagi" }, voice))
		.toMatchObject({ isError: true, content: [{ text: "voice/hook.wav already exists. Pass replace: true to make it again, or choose another name." }] });
	expect((await call("make_voice", { name: "hook", text: "Lagi", replace: true }, voice)).structuredContent.result.duration).toBe(0.25);
	expect(await call("make_voice", { name: "hook", text: "fail", replace: true }, voice))
		.toMatchObject({ isError: true, structuredContent: { status: "failed", message: "The job failed: The text-to-speech command failed: voice model missing" } });
	expect((await fs.stat(take)).size).toBe(44 + 4000);
	expect(await call("make_voice", { name: "../hook", text: "Halo" }, voice)).toMatchObject({ isError: true, content: [{ text: expect.stringContaining("Pass a name") }] });
	expect(await call("make_voice", { name: "intro", text: " " }, voice)).toMatchObject({ isError: true });
	expect(await call("make_voice", { name: "intro", text: "Halo" }, { ...voice, tts: undefined }))
		.toMatchObject({ isError: true, content: [{ text: expect.stringContaining("or set BOPENCUT_TTS") }] });
});

test("separate_voice splits a range of a recording into a voice and a background as a job", async () => {
	const filesRoot = path.join(workspace, "separate-files");
	await fs.mkdir(filesRoot, { recursive: true });
	// Two seconds of 8 kHz mono, and a stand-in for a separation tool that copies it to both parts.
	const bytes = 32_000;
	const clip = Buffer.alloc(44 + bytes);
	clip.write("RIFF", 0); clip.writeUInt32LE(36 + bytes, 4); clip.write("WAVE", 8); clip.write("fmt ", 12);
	clip.writeUInt32LE(16, 16); clip.writeUInt16LE(1, 20); clip.writeUInt16LE(1, 22); clip.writeUInt32LE(8000, 24);
	clip.writeUInt32LE(16000, 28); clip.writeUInt16LE(2, 32); clip.writeUInt16LE(16, 34); clip.write("data", 36); clip.writeUInt32LE(bytes, 40);
	await fs.writeFile(path.join(filesRoot, "clip.wav"), clip);
	const tool = path.join(workspace, "separate.js");
	await fs.writeFile(tool, `
		const fs = require("node:fs");
		const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
		for (const part of ["--voice", "--background"]) fs.copyFileSync(arg("--in"), arg(part));
	`);
	// A stand-in for ffmpeg (CI has none): cuts -ss/-t of the test WAV given to -i.
	const ffmpeg = path.join(workspace, "ffmpeg.js");
	await fs.writeFile(ffmpeg, `
		const fs = require("node:fs");
		const argv = process.argv.slice(2);
		const value = (flag) => argv[argv.indexOf(flag) + 1];
		const source = fs.readFileSync(value("-i"));
		const data = source.subarray(44);
		const from = Math.min(data.length, Math.round(Number(value("-ss")) * 8000) * 2);
		const bytes = Math.min(data.length - from, Math.round(Number(value("-t")) * 8000) * 2);
		const out = Buffer.concat([source.subarray(0, 44), data.subarray(from, from + bytes)]);
		out.writeUInt32LE(36 + bytes, 4); out.writeUInt32LE(bytes, 40);
		fs.writeFileSync(argv.at(-1), out);
	`);
	const configured = process.env.BOPENCUT_FFMPEG;
	process.env.BOPENCUT_FFMPEG = `"${process.execPath}" "${ffmpeg}"`;
	try {
		const options = { filesRoot, separate: `"${process.execPath}" "${tool}"`, jobWaitMs: 20_000 };
		const made = await call("separate_voice", { name: "talk", path: "clip.wav", start: 0.5, end: 1.5 }, options);
		expect(made.isError).toBeUndefined();
		const voice = path.join(filesRoot, "separated", "talk.voice.wav"), background = path.join(filesRoot, "separated", "talk.background.wav");
		expect(made.structuredContent).toMatchObject({ kind: "separate", projectId: null, status: "done", paths: { voice, background },
			message: "Saved the voice and the background of 0.5-1.5 s of clip.wav (second 0 of each is 0.5 s of the source). Their assets go into submit_draft add ops as they are.",
			result: { duration: 1, assets: { voice: { path: "separated/talk.voice.wav", type: "audio" } } } });
		expect(await call("separate_voice", { name: "talk", path: "clip.wav" }, options))
			.toMatchObject({ isError: true, structuredContent: { status: "failed", message: expect.stringContaining("separated/talk already exists") } });
		expect(await call("separate_voice", { name: "talk" }, options)).toMatchObject({ isError: true, content: [{ text: expect.stringContaining("Pass a path") }] });
		expect(await call("separate_voice", { name: "talk", path: "clip.wav", start: "1" }, options)).toMatchObject({ isError: true, content: [{ text: "Pass start in seconds of the source." }] });
		expect(await call("separate_voice", { name: "talk", path: "clip.wav" }, { ...options, separate: undefined }))
			.toMatchObject({ isError: true, content: [{ text: expect.stringContaining("get_words") }] });
	} finally {
		if (configured === undefined) delete process.env.BOPENCUT_FFMPEG;
		else process.env.BOPENCUT_FFMPEG = configured;
	}
});

test("reduce_noise cleans a range of a recording as a job, with no setting to make", async () => {
	const filesRoot = path.join(workspace, "denoise-files");
	await fs.mkdir(filesRoot, { recursive: true });
	// Two seconds of 8 kHz mono: a tone with a quiet pause, and a stand-in for ffmpeg (CI has none) that makes
	// the filter delay measurement's tone, cuts -ss/-t of it and copies the input through the noise filter.
	const count = 16_000;
	const clip = Buffer.alloc(44 + count * 2);
	clip.write("RIFF", 0); clip.writeUInt32LE(36 + count * 2, 4); clip.write("WAVE", 8); clip.write("fmt ", 12);
	clip.writeUInt32LE(16, 16); clip.writeUInt16LE(1, 20); clip.writeUInt16LE(1, 22); clip.writeUInt32LE(8000, 24);
	clip.writeUInt32LE(16000, 28); clip.writeUInt16LE(2, 32); clip.writeUInt16LE(16, 34); clip.write("data", 36); clip.writeUInt32LE(count * 2, 40);
	for (let i = 0; i < count; i++) {
		const pause = i >= 8000 && i < 10_400;
		clip.writeInt16LE(Math.round((pause ? 0 : Math.sin(i / 3) * 8000) + ((i * 7919) % 401) - 200), 44 + i * 2);
	}
	await fs.writeFile(path.join(filesRoot, "clip.wav"), clip);
	const ffmpeg = path.join(workspace, "denoise-ffmpeg.js");
	await fs.writeFile(ffmpeg, `
		const fs = require("node:fs");
		const argv = process.argv.slice(2);
		const value = (flag) => argv[argv.indexOf(flag) + 1];
		if (argv.includes("lavfi")) {
			const rate = Number(/:s=(\\d+)/.exec(value("-i"))[1]);
			const out = Buffer.alloc(44 + rate * 2);
			out.write("RIFF", 0); out.writeUInt32LE(36 + rate * 2, 4); out.write("WAVE", 8); out.write("fmt ", 12); out.writeUInt32LE(16, 16);
			out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22); out.writeUInt32LE(rate, 24); out.writeUInt32LE(rate * 2, 28); out.writeUInt16LE(2, 32);
			out.writeUInt16LE(16, 34); out.write("data", 36); out.writeUInt32LE(rate * 2, 40);
			for (let n = Math.ceil(rate / 2); n < rate; n++) out.writeInt16LE(Math.round(16384 * Math.sin((2 * Math.PI * 1000 * n) / rate)), 44 + n * 2);
			fs.writeFileSync(argv.at(-1), out);
			process.exit(0);
		}
		const source = fs.readFileSync(value("-i"));
		if (argv.includes("-filter_complex")) { fs.writeFileSync(argv.at(-1), source); process.exit(0); }
		const data = source.subarray(44);
		const from = Math.min(data.length, Math.round(Number(value("-ss")) * 8000) * 2);
		const bytes = Math.min(data.length - from, Math.round(Number(value("-t")) * 8000) * 2);
		const out = Buffer.concat([source.subarray(0, 44), data.subarray(from, from + bytes)]);
		out.writeUInt32LE(36 + bytes, 4); out.writeUInt32LE(bytes, 40);
		fs.writeFileSync(argv.at(-1), out);
	`);
	const configured = process.env.BOPENCUT_FFMPEG;
	const configuredAi = process.env.BOPENCUT_DENOISE_AI;
	process.env.BOPENCUT_FFMPEG = `"${process.execPath}" "${ffmpeg}"`;
	try {
		const options = { filesRoot, jobWaitMs: 20_000 };
		const made = await call("reduce_noise", { name: "talk", path: "clip.wav", start: 0.5, end: 1.5, strength: "light" }, options);
		// The pause starts 0.5 s into the range; a 1 s range learns from a quarter of itself.
		expect(made.isError).toBeUndefined();
		expect(made.structuredContent).toMatchObject({ kind: "denoise", projectId: null, status: "done", path: path.join(filesRoot, "denoised", "talk.wav"),
			message: expect.stringMatching(/^Saved 0\.5-1\.5 s of clip\.wav with less noise \(light; second 0 is 0\.5 s of the source\), learning the noise from 0\.5-0\.75 s of the range\. /),
			result: { duration: 1, strength: "light", noise: { start: 0.5, end: 0.75 }, assets: { denoised: { path: "denoised/talk.wav", type: "audio" } } } });
		expect(await call("reduce_noise", { name: "talk", path: "clip.wav" }, options))
			.toMatchObject({ isError: true, structuredContent: { status: "failed", message: expect.stringContaining("denoised/talk.wav already exists") } });
		expect(await call("reduce_noise", { name: "talk", path: "clip.wav", strength: "max" }, options)).toMatchObject({ isError: true, content: [{ text: "Pass strength as light, medium, strong or ai." }] });
		expect(await call("reduce_noise", { name: "talk", path: "clip.wav", noiseStart: "1" }, options)).toMatchObject({ isError: true, content: [{ text: "Pass noiseStart in seconds from the range's start." }] });
		expect(await call("reduce_noise", { name: "talk" }, options)).toMatchObject({ isError: true, content: [{ text: expect.stringContaining("Pass a path") }] });
		// "ai" runs the voice model in BOPENCUT_DENOISE_AI (here one that copies its input), and says what to set without it.
		delete process.env.BOPENCUT_DENOISE_AI;
		expect(JSON.stringify(await call("reduce_noise", { name: "ai", path: "clip.wav", strength: "ai" }, options))).toContain("Set BOPENCUT_DENOISE_AI");
		const model = path.join(workspace, "denoise-model.js");
		await fs.writeFile(model, `const fs = require("node:fs"); const a = process.argv; fs.copyFileSync(a[a.indexOf("--in") + 1], a[a.indexOf("--out") + 1]);`);
		process.env.BOPENCUT_DENOISE_AI = `"${process.execPath}" "${model}"`;
		const ai = await call("reduce_noise", { name: "ai", path: "clip.wav", strength: "ai" }, options);
		expect(ai.structuredContent).toMatchObject({ status: "done", message: expect.stringContaining("with the voice model; its sound came 0 s late and was lined up."),
			result: { duration: 2, strength: "ai", noise: null, delay: 0 } });
	} finally {
		if (configured === undefined) delete process.env.BOPENCUT_FFMPEG;
		else process.env.BOPENCUT_FFMPEG = configured;
		if (configuredAi === undefined) delete process.env.BOPENCUT_DENOISE_AI;
		else process.env.BOPENCUT_DENOISE_AI = configuredAi;
	}
});

test("convert_video converts a video next to it as a job, and answers a newer conversion as it is (#1644)", async () => {
	const filesRoot = path.join(workspace, "convert-files");
	await fs.mkdir(filesRoot, { recursive: true });
	await fs.writeFile(path.join(filesRoot, "rec.mov"), JSON.stringify({ seconds: 3, width: 64, height: 36, codec: "prores", pixelFormat: "yuv422p10le" }));
	const tools = await writeFakeVideoTools(workspace);
	const configured = { ffmpeg: process.env.BOPENCUT_FFMPEG, ffprobe: process.env.BOPENCUT_FFPROBE };
	process.env.BOPENCUT_FFMPEG = tools.ffmpeg.map((part) => `"${part}"`).join(" ");
	process.env.BOPENCUT_FFPROBE = tools.ffprobe.map((part) => `"${part}"`).join(" ");
	try {
		const options = { filesRoot, jobWaitMs: 20_000 };
		const made = await call("convert_video", { path: "rec.mov" }, options);
		expect(made.isError).toBeUndefined();
		expect(made.structuredContent).toMatchObject({ kind: "convert", projectId: null, status: "done", path: path.join(filesRoot, "rec.mov.mp4"),
			message: "Converted rec.mov (prores) to rec.mov.mp4. Its asset goes into a submit_draft add op as it is, in place of the source.",
			result: { converted: true, hadAlpha: false, target: "h264-mp4", encoder: "libx264", asset: { path: "rec.mov.mp4", type: "video", name: "rec" } } });
		expect(JSON.parse(await fs.readFile(path.join(filesRoot, "rec.mov.mp4"), "utf8"))).toMatchObject({ codec: "h264" });
		const again = await call("convert_video", { path: "rec.mov" }, options);
		expect(again.structuredContent).toMatchObject({ status: "done", result: { converted: false, encoder: null },
			message: "rec.mov.mp4 is a conversion of rec.mov newer than it, so nothing was converted (pass replace: true to convert again). " +
				"Its asset goes into a submit_draft add op as it is, in place of the source." });
		expect(await call("convert_video", {}, options)).toMatchObject({ isError: true, content: [{ text: "Pass the path of a video under the agent files folder." }] });
		expect(await call("convert_video", { path: "rec.mov", replace: "yes" }, options)).toMatchObject({ isError: true, content: [{ text: "Pass replace as true or false." }] });
		expect(await call("convert_video", { path: "gone.mov" }, options))
			.toMatchObject({ isError: true, structuredContent: { status: "failed", message: "The job failed: No file at gone.mov under AGENT_FILES_ROOT." } });
	} finally {
		for (const [key, value] of [["BOPENCUT_FFMPEG", configured.ffmpeg], ["BOPENCUT_FFPROBE", configured.ffprobe]] as const) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	}
});

test("cut_out_subject cuts the subject out of a range of a video as a job", async () => {
	const filesRoot = path.join(workspace, "cutout-files");
	await fs.mkdir(filesRoot, { recursive: true });
	await fs.writeFile(path.join(filesRoot, "talk.mp4"), fakeVideo(3, { width: 64, height: 36 }));
	const tools = await writeFakeVideoTools(workspace);
	const configured = { ffmpeg: process.env.BOPENCUT_FFMPEG, ffprobe: process.env.BOPENCUT_FFPROBE };
	process.env.BOPENCUT_FFMPEG = tools.ffmpeg.map((part) => `"${part}"`).join(" ");
	process.env.BOPENCUT_FFPROBE = tools.ffprobe.map((part) => `"${part}"`).join(" ");
	try {
		const options = { filesRoot, cutout: tools.matting(), jobWaitMs: 20_000 };
		const made = await call("cut_out_subject", { name: "host", path: "talk.mp4", start: 0.5, end: 1.5 }, options);
		expect(made.isError).toBeUndefined();
		expect(made.structuredContent).toMatchObject({ kind: "cutout", projectId: null, status: "done", path: path.join(filesRoot, "cutouts", "host.webm"),
			message: "Saved the cutout of 0.5-1.5 s of talk.mp4 (second 0 is 0.5 s of the source). Its asset goes into a submit_draft add op as it is, on a track above the clip it was cut from.",
			result: { duration: 1, asset: { path: "cutouts/host.webm", type: "video" } } });
		await fs.writeFile(path.join(filesRoot, "photo.png"), fakePicture({ width: 800, height: 600 }));
		expect((await call("cut_out_subject", { name: "host", path: "photo.png" }, options)).structuredContent).toMatchObject({ status: "done", path: path.join(filesRoot, "cutouts", "host.png"),
			message: "Saved the cutout of photo.png, a picture of 800x600 with a transparent background. Its asset goes into a submit_draft add op as it is, on a track above the clip it was cut from." });
		expect(await call("cut_out_subject", { name: "host", path: "talk.mp4" }, options))
			.toMatchObject({ isError: true, structuredContent: { status: "failed", message: expect.stringContaining("cutouts/host.webm already exists") } });
		expect(await call("cut_out_subject", { name: "host", path: "talk.mp4" }, { ...options, cutout: undefined }))
			.toMatchObject({ isError: true, content: [{ text: expect.stringContaining("Set BOPENCUT_CUTOUT") }] });
	} finally {
		for (const [key, value] of [["BOPENCUT_FFMPEG", configured.ffmpeg], ["BOPENCUT_FFPROBE", configured.ffprobe]] as const) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	}
});

/** Points BOPENCUT_FFMPEG and BOPENCUT_FFPROBE at the stand-ins while `run` runs. */
async function withFakeTools(run: (tools: Awaited<ReturnType<typeof writeFakeVideoTools>>) => Promise<void>) {
	const tools = await writeFakeVideoTools(workspace);
	const configured = { ffmpeg: process.env.BOPENCUT_FFMPEG, ffprobe: process.env.BOPENCUT_FFPROBE };
	process.env.BOPENCUT_FFMPEG = tools.ffmpeg.map((part) => `"${part}"`).join(" ");
	process.env.BOPENCUT_FFPROBE = tools.ffprobe.map((part) => `"${part}"`).join(" ");
	try {
		await run(tools);
	} finally {
		for (const [key, value] of [["BOPENCUT_FFMPEG", configured.ffmpeg], ["BOPENCUT_FFPROBE", configured.ffprobe]] as const) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	}
}

test.skipIf(!Bun.which("ffmpeg") || !Bun.which("ffprobe"))("remove_area shows the background first, and says when the camera moves", async () => {
	const filesRoot = path.join(workspace, "background-files");
	await fs.mkdir(filesRoot, { recursive: true });
	const made = Bun.spawnSync(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=gray:size=480x270:rate=25:duration=3,drawgrid=width=24:height=24:color=white:thickness=12", "-vf", "split[a][b];[a]crop=320:180:20:20[still];[b]crop=320:180:'40+30*sin(t*5)':40[moves];[still][moves]vstack",
		"-c:v", "libx264", "-pix_fmt", "yuv420p", path.join(filesRoot, "two.mp4")], { stdin: "ignore" });
	expect(made.exitCode).toBe(0);
	const options = { filesRoot, jobWaitMs: 20_000 };
	const area = { x: 100, width: 80, height: 60, fill: "background" };
	const still = await call("remove_area", { name: "look", path: "two.mp4", y: 60, ...area, preview: true }, options);
	expect(still.structuredContent).toMatchObject({ status: "done", path: path.join(filesRoot, "cleaned", "look.png"),
		message: "Saved the background that would go in the area 80x60 at 100,60 (background) of two.mp4. Look at it, then run it again without preview." });
	const moves = await call("remove_area", { name: "moves", path: "two.mp4", y: 240, ...area }, options);
	expect(moves.structuredContent).toMatchObject({ status: "done", result: { steady: false }, message: expect.stringContaining("T minus 0. The picture around the area moves, so the camera does not stand still") });
});

test.skipIf(!Bun.which("ffmpeg") || !Bun.which("ffprobe"))("reverse_clip writes a range backwards as a job, with or without its sound (#1985)", async () => {
	const filesRoot = path.join(workspace, "reverse-files");
	await fs.mkdir(filesRoot, { recursive: true });
	const made = Bun.spawnSync(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc=size=160x90:rate=10:duration=2", "-f", "lavfi", "-i", "sine=duration=2",
		"-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", path.join(filesRoot, "ride.mp4")], { stdin: "ignore" });
	expect(made.exitCode).toBe(0);
	const options = { filesRoot, jobWaitMs: 20_000 };
	const back = await call("reverse_clip", { name: "ride", path: "ride.mp4", start: 0.5, end: 1.5 }, options);
	expect(back.structuredContent).toMatchObject({ kind: "reverse", status: "done", path: path.join(filesRoot, "reversed", "ride.mp4"),
		message: "Saved 0.5-1.5 s of ride.mp4 backwards, its sound too (second 0 is 1.5 s of the source). " +
			"Its asset goes into a submit_draft add op as it is: a clip that played the source from trimStart T for D seconds plays the reversed file from trimStart 1.5 minus T minus D.",
		result: { start: 0.5, end: 1.5, duration: 1, sound: true, asset: { path: "reversed/ride.mp4", type: "video" } } });
	const quiet = await call("reverse_clip", { name: "quiet", path: "ride.mp4", sound: false }, options);
	expect(quiet.structuredContent).toMatchObject({ status: "done", message: expect.stringContaining("backwards, without sound"), result: { sound: false } });
	expect(await call("reverse_clip", { name: "ride", path: "ride.mp4", sound: "no" }, options)).toMatchObject({ isError: true, content: [{ text: "Pass sound as true or false." }] });
});

test.skipIf(!Bun.which("ffmpeg") || !Bun.which("ffprobe"))("stabilize_clip steadies a range as a job, and says how (#1986)", async () => {
	const filesRoot = path.join(workspace, "stabilize-files");
	await fs.mkdir(filesRoot, { recursive: true });
	const made = Bun.spawnSync(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc=size=160x90:rate=10:duration=2", "-c:v", "libx264", "-pix_fmt", "yuv420p", path.join(filesRoot, "walk.mp4")], { stdin: "ignore" });
	expect(made.exitCode).toBe(0);
	const options = { filesRoot, jobWaitMs: 20_000 };
	const steady = await call("stabilize_clip", { name: "walk", path: "walk.mp4", start: 0.5, end: 1.5, strength: "light", crop: false }, options);
	expect(steady.structuredContent).toMatchObject({ kind: "stabilize", status: "done", path: path.join(filesRoot, "stabilized", "walk.mp4"),
		message: expect.stringMatching(/^Saved 0\.5-1\.5 s of walk\.mp4 steadier \(light, the whole picture(, with deshake: this FFmpeg has no vid\.stab)?; second 0 is 0\.5 s of the source\)\. /),
		result: { start: 0.5, end: 1.5, duration: 1, strength: "light", crop: false, asset: { path: "stabilized/walk.mp4", type: "video" } } });
	expect(await call("stabilize_clip", { name: "walk", path: "walk.mp4", strength: "max" }, options)).toMatchObject({ isError: true, content: [{ text: "Pass strength as light, medium or strong." }] });
	expect(await call("stabilize_clip", { name: "walk", path: "walk.mp4", crop: "no" }, options)).toMatchObject({ isError: true, content: [{ text: "Pass crop as true or false." }] });
});

test("upscale_clip makes a video's range or a picture larger as a job", async () => {
	const filesRoot = path.join(workspace, "upscale-files");
	await fs.mkdir(filesRoot, { recursive: true });
	await fs.writeFile(path.join(filesRoot, "old.mp4"), fakeVideo(3, { width: 640, height: 360 }));
	await fs.writeFile(path.join(filesRoot, "meme.png"), JSON.stringify({ still: true, width: 300, height: 200 }));
	await withFakeTools(async (tools) => {
		const options = { filesRoot, upscale: tools.upscaler(), jobWaitMs: 20_000 };
		const video = await call("upscale_clip", { name: "old", path: "old.mp4", start: 0.5, end: 1.5, scale: 4 }, options);
		expect(video.isError).toBeUndefined();
		expect(video.structuredContent).toMatchObject({ kind: "upscale", projectId: null, status: "done", path: path.join(filesRoot, "upscaled", "old.mp4"),
			message: "Saved 0.5-1.5 s of old.mp4 4x as large, at 2560x1440 (second 0 is 0.5 s of the source). " +
				"Its asset goes into a submit_draft add op as it is: a clip that played the source from trimStart T plays it from T minus 0.5.",
			result: { scale: 4, width: 2560, height: 1440, start: 0.5, end: 1.5, duration: 1, asset: { path: "upscaled/old.mp4", type: "video" } } });
		const picture = await call("upscale_clip", { name: "meme", path: "meme.png" }, options);
		expect(picture.structuredContent).toMatchObject({ status: "done", path: path.join(filesRoot, "upscaled", "meme.png"),
			message: "Saved meme.png 2x as large, at 600x400. Its asset goes into a submit_draft add op as it is.",
			result: { scale: 2, width: 600, height: 400, asset: { path: "upscaled/meme.png", type: "image" } } });
		expect(picture.structuredContent.result.start).toBeUndefined();
		expect(await call("upscale_clip", { name: "meme", path: "meme.png" }, options))
			.toMatchObject({ isError: true, structuredContent: { status: "failed", message: expect.stringContaining("upscaled/meme.png already exists") } });
		expect(await call("upscale_clip", { name: "meme", path: "meme.png", scale: 3 }, options)).toMatchObject({ isError: true, content: [{ text: "Pass scale as 2 or 4." }] });
		expect(await call("upscale_clip", { name: "meme", path: "meme.png" }, { ...options, upscale: undefined }))
			.toMatchObject({ isError: true, content: [{ text: expect.stringContaining("Set BOPENCUT_UPSCALE") }] });
	});
});

test("image_to_3d makes a checked 3D model of a picture, or of a video's frame, as a job", async () => {
	const filesRoot = path.join(workspace, "model-files");
	await fs.mkdir(filesRoot, { recursive: true });
	await fs.writeFile(path.join(filesRoot, "hero.png"), JSON.stringify({ still: true, width: 300, height: 200 }));
	await fs.writeFile(path.join(filesRoot, "walk.mp4"), fakeVideo(3, { width: 64, height: 36 }));
	// Writes the smallest glTF 2.0 GLB: a header and a JSON chunk.
	const maker = path.join(workspace, "fake-maker.js");
	await fs.writeFile(maker, `
		const fs = require("node:fs");
		let json = Buffer.from(JSON.stringify({ asset: { version: "2.0" } }));
		json = Buffer.concat([json, Buffer.alloc((4 - json.length % 4) % 4, 0x20)]);
		const glb = Buffer.alloc(20 + json.length);
		glb.writeUInt32LE(0x46546c67, 0); glb.writeUInt32LE(2, 4); glb.writeUInt32LE(glb.length, 8);
		glb.writeUInt32LE(json.length, 12); glb.writeUInt32LE(0x4e4f534a, 16); json.copy(glb, 20);
		fs.writeFileSync(process.argv[process.argv.indexOf("--out") + 1], glb);
	`);
	await withFakeTools(async () => {
		const options = { filesRoot, imageTo3d: `"${process.execPath}" "${maker}"`, jobWaitMs: 20_000 };
		const made = await call("image_to_3d", { name: "hero", path: "hero.png" }, options);
		expect(made.isError).toBeUndefined();
		expect(made.structuredContent).toMatchObject({ kind: "model", projectId: null, status: "done", path: path.join(filesRoot, "models", "hero.glb"),
			message: "Saved a 3D model of hero.png. Its asset (type model) goes into a submit_draft add op as it is, with model3d params to turn, light and place it.",
			result: { model: "models/hero.glb", source: "hero.png", asset: { path: "models/hero.glb", type: "model", name: "hero" } } });
		const frame = await call("image_to_3d", { name: "walk", path: "walk.mp4", at: 1 }, options);
		expect(frame.structuredContent).toMatchObject({ status: "done", message: expect.stringContaining("Saved a 3D model of walk.mp4 (its frame at 1 s)."), result: { at: 1 } });
		expect(await call("image_to_3d", { name: "hero", path: "hero.png" }, options))
			.toMatchObject({ isError: true, structuredContent: { status: "failed", message: expect.stringContaining("models/hero.glb already exists") } });
		expect(await call("image_to_3d", { name: "hero", path: "hero.png", at: -1 }, options)).toMatchObject({ isError: true, content: [{ text: "Pass at in seconds of the video, from 0." }] });
		expect(await call("image_to_3d", { name: "hero", path: "hero.png" }, { ...options, imageTo3d: undefined }))
			.toMatchObject({ isError: true, content: [{ text: expect.stringContaining("Set BOPENCUT_IMAGE_TO_3D") }] });
	});
});

test("rig_model gives a 3D model without bones a skeleton as a job, and names the bones", async () => {
	const filesRoot = path.join(workspace, "rig-files");
	await fs.mkdir(filesRoot, { recursive: true });
	await fs.writeFile(path.join(filesRoot, "hero.obj"), "v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n");
	// Writes a GLB whose mesh hangs on two bones, one of them named as another program would.
	const rigger = path.join(workspace, "fake-rigger.js");
	await fs.writeFile(rigger, `
		const fs = require("node:fs");
		let json = Buffer.from(JSON.stringify({ asset: { version: "2.0" }, skins: [{ joints: [1, 2] }],
			nodes: [{ mesh: 0, skin: 0 }, { name: "hips" }, { name: "arm.L 1" }], meshes: [{ primitives: [] }] }));
		json = Buffer.concat([json, Buffer.alloc((4 - json.length % 4) % 4, 0x20)]);
		const glb = Buffer.alloc(20 + json.length);
		glb.writeUInt32LE(0x46546c67, 0); glb.writeUInt32LE(2, 4); glb.writeUInt32LE(glb.length, 8);
		glb.writeUInt32LE(json.length, 12); glb.writeUInt32LE(0x4e4f534a, 16); json.copy(glb, 20);
		fs.writeFileSync(process.argv[process.argv.indexOf("--out") + 1], glb);
	`);
	const options = { filesRoot, autoRig: `"${process.execPath}" "${rigger}"`, jobWaitMs: 20_000 };
	const rigged = await call("rig_model", { name: "hero", path: "hero.obj" }, options);
	expect(rigged.isError).toBeUndefined();
	expect(rigged.structuredContent).toMatchObject({ kind: "rig", projectId: null, status: "done", path: path.join(filesRoot, "models", "hero.glb"),
		message: "Saved hero.obj with a skeleton of 2 bones. Its asset (type model) goes into a submit_draft add op as it is, and each name in boneNames is a part of the clip to pose and keyframe.",
		result: { model: "models/hero.glb", source: "hero.obj", bones: 2, boneNames: ["hips", "armL_1"], asset: { path: "models/hero.glb", type: "model", name: "hero" } } });
	expect(await call("rig_model", { name: "hero", path: "hero.obj" }, options))
		.toMatchObject({ isError: true, structuredContent: { status: "failed", message: expect.stringContaining("models/hero.glb already exists") } });
	// What it wrote has a skeleton already.
	expect(await call("rig_model", { name: "again", path: "models/hero.glb" }, options))
		.toMatchObject({ isError: true, structuredContent: { status: "failed", message: expect.stringContaining("already has a skeleton") } });
	expect(await call("rig_model", { name: "hero", path: "hero.obj" }, { ...options, autoRig: undefined }))
		.toMatchObject({ isError: true, content: [{ text: expect.stringContaining("Set BOPENCUT_AUTO_RIG") }] });
});

test("remove_area takes a still area out of a video's range or a picture as a job, with no setting", async () => {
	const filesRoot = path.join(workspace, "remove-files");
	await fs.mkdir(filesRoot, { recursive: true });
	await fs.writeFile(path.join(filesRoot, "stream.mp4"), fakeVideo(3, { width: 640, height: 360 }));
	await fs.writeFile(path.join(filesRoot, "meme.png"), JSON.stringify({ still: true, width: 300, height: 200 }));
	await withFakeTools(async () => {
		const options = { filesRoot, jobWaitMs: 20_000 };
		const video = await call("remove_area", { name: "stream", path: "stream.mp4", x: 11, y: 10, width: 60, height: 30, start: 0.5, end: 1.5 }, options);
		expect(video.isError).toBeUndefined();
		expect(video.structuredContent).toMatchObject({ kind: "remove", projectId: null, status: "done", path: path.join(filesRoot, "cleaned", "stream.mp4"),
			message: "Saved 0.5-1.5 s of stream.mp4 with the area 62x30 at 10,10 (delogo) removed (second 0 is 0.5 s of the source). " +
				"Its asset goes into a submit_draft add op as it is: a clip that played the source from trimStart T plays it from T minus 0.5.",
			result: { fill: "delogo", start: 0.5, end: 1.5, duration: 1, asset: { path: "cleaned/stream.mp4", type: "video" } } });
		const picture = await call("remove_area", { name: "meme", path: "meme.png", x: 0, y: 0, width: 40, height: 20, fill: "pixelate" }, options);
		expect(picture.structuredContent).toMatchObject({ status: "done", path: path.join(filesRoot, "cleaned", "meme.png"),
			message: "Saved meme.png with the area 40x20 at 0,0 (pixelate) removed. Its asset goes into a submit_draft add op as it is.",
			result: { asset: { path: "cleaned/meme.png", type: "image" } } });
		expect(await call("remove_area", { name: "meme", path: "meme.png", x: 0, y: 0, width: 40 }, options))
			.toMatchObject({ isError: true, content: [{ text: "Pass height in pixels of the picture as it shows." }] });
		expect(await call("remove_area", { name: "meme", path: "meme.png", x: 0, y: 0, width: 40, height: 20, fill: "smudge" }, options))
			.toMatchObject({ isError: true, content: [{ text: "Pass fill as delogo, background, blur or pixelate." }] });
		expect(await call("remove_area", { name: "stream", path: "stream.mp4", x: 0, y: 0, width: 40, height: 20, fill: "background", preview: "yes" }, options))
			.toMatchObject({ isError: true, content: [{ text: "Pass preview as true or false." }] });
		expect(await call("remove_area", { name: "meme", path: "meme.png", x: 900, y: 0, width: 40, height: 20 }, options))
			.toMatchObject({ isError: true, structuredContent: { status: "failed", message: expect.stringContaining("is not inside the 300x200 picture") } });
	});
});
