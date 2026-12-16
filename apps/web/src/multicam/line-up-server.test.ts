import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { CURRENT_PROJECT_VERSION } from "@/services/storage/migrations";
import { fixture } from "@/timeline/__tests__/compound-fixtures";
import { heard, print, talk } from "./__tests__/recordings";
import { placesNextTo } from "./line-up-answer";
import { handleLineUp, lineUpMedia } from "./line-up-server";
import { PRINT_SAMPLE_RATE, type SoundPrint } from "./sound-print";
import { ffmpegPrint } from "./sound-print-server";

const sound = talk(60, 3);
const camera = heard(sound, { from: 4, seconds: 50, noise: 0.01, level: 0.4, seed: 5 });
const voice = heard(sound, { seconds: 55, seed: 6 });

let workspace: string;
let media: string;
const before = { data: process.env.BOPENCUT_DATA, ffmpeg: process.env.BOPENCUT_FFMPEG };

beforeAll(async () => {
	workspace = await fs.mkdtemp(path.join(os.tmpdir(), "line-up-"));
	media = path.join(workspace, "projects", "demo", "media");
	await fs.mkdir(path.join(media, "_metadata"), { recursive: true });
	const [root] = fixture();
	await fs.writeFile(path.join(workspace, "projects", "demo", "project.json"), JSON.stringify({ version: CURRENT_PROJECT_VERSION,
		metadata: { id: "demo", name: "Talk" }, scenes: [root], currentSceneId: root.id }));
	for (const [id, record] of [
		["cam-1", { name: "Camera", type: "video", hasAudio: true, diskFile: "cam-1.mp4" }],
		["mic-1", { name: "Mic", type: "audio", hasAudio: true, diskFile: "mic-1.wav" }],
		["other-1", { name: "Other", type: "audio", diskFile: "other-1.wav" }],
		["slow-1", { name: "Slow", type: "audio", diskFile: "slow-1.wav" }],
		["bad-1", { name: "Bad", type: "audio", diskFile: "bad-1.wav" }],
		["silent-1", { name: "Silent", type: "video", diskFile: "silent-1.mp4" }],
		["gone-1", { name: "Gone", type: "audio", diskFile: "gone-1.wav" }],
	] as const) {
		await fs.writeFile(path.join(media, "_metadata", `${id}.json`), JSON.stringify(record));
		if (id !== "gone-1") await fs.writeFile(path.join(media, record.diskFile), id);
	}
	process.env.BOPENCUT_DATA = workspace;
});
afterAll(async () => {
	if (before.data === undefined) delete process.env.BOPENCUT_DATA;
	else process.env.BOPENCUT_DATA = before.data;
	if (before.ffmpeg === undefined) delete process.env.BOPENCUT_FFMPEG;
	else process.env.BOPENCUT_FFMPEG = before.ffmpeg;
	await fs.rm(workspace, { recursive: true, force: true });
});

describe("a project's recordings", () => {
	const read: string[] = [];
	const prints: Record<string, SoundPrint> = { "cam-1.mp4": print(camera), "mic-1.wav": print(voice), "other-1.wav": print(heard(talk(40, 50))) };
	const reader = { read: async (file: string) => {
		read.push(path.basename(file));
		return prints[path.basename(file)];
	} };
	const signal = AbortSignal.timeout(30_000);

	test("start where their sound says, next to the one that stays; each file is read once", async () => {
		const recordings = await lineUpMedia("demo", ["mic-1", "cam-1", "other-1"], signal, reader);
		expect(recordings.map(({ id, group }) => [id, group])).toEqual([["mic-1", 0], ["cam-1", 0], ["other-1", 1]]);
		expect(recordings[1].at).toBeCloseTo(4, 2);
		expect(recordings[1].agreement).toBeGreaterThan(0.9);
		const places = placesNextTo(recordings, "cam-1");
		expect(places.get("mic-1")?.at).toBeCloseTo(-4, 2);
		expect(places.get("other-1")).toBeNull();
		await lineUpMedia("demo", ["cam-1", "mic-1"], signal, reader);
		expect(read.toSorted()).toEqual(["cam-1.mp4", "mic-1.wav", "other-1.wav"]);
	});

	test("the editor asks for them by id, and hears what is missing", async () => {
		const ask = async (body: unknown) => {
			const response = await handleLineUp(new Request("http://localhost:3000/api/agent/line-up", { method: "POST", body: JSON.stringify(body) }), reader);
			return [response.status, await response.json()];
		};
		expect(await ask({ projectId: "demo", media: ["mic-1", "cam-1"] })).toMatchObject([200, { recordings: [{ id: "mic-1", group: 0, at: 0 }, { id: "cam-1", group: 0 }] }]);
		expect(await ask({ projectId: "demo", media: ["mic-1", "mic-1"] })).toEqual([400, { error: "Line up 2 to 12 recordings." }]);
		expect(await ask({ projectId: "demo", media: ["mic-1", "gone-1"] })).toEqual([400, { error: "The file of Gone is not stored with the project." }]);
		for (const body of [null, { projectId: "../demo", media: ["mic-1", "cam-1"] }, { projectId: "demo", media: ["../mic", "cam-1"] }]) expect((await ask(body))[0]).toBe(400);
	});
});

test("one recording that cannot be read ends the reading of the others", async () => {
	const ended: string[] = [];
	// The bad one fails once the slow one is being read: they are opened one after the other.
	let started = () => {};
	const slow = new Promise<void>((resolve) => { started = resolve; });
	const read = (file: string, signal: AbortSignal) => path.basename(file) === "bad-1.wav" ? slow.then(() => { throw new Error("broken"); })
		: new Promise<SoundPrint>((_, reject) => { signal.addEventListener("abort", () => { ended.push(path.basename(file)); reject(signal.reason); }); started(); });
	await expect(lineUpMedia("demo", ["slow-1", "bad-1"], AbortSignal.timeout(30_000), { read })).rejects.toThrow("broken");
	expect(ended).toEqual(["slow-1.wav"]);
	// A file that is gone is named before any is read.
	await expect(lineUpMedia("demo", ["slow-1", "gone-1"], AbortSignal.timeout(30_000), { read })).rejects.toThrow("The file of Gone is not stored");
	expect(ended).toHaveLength(1);
});

const ffmpeg = Bun.which("ffmpeg");
test.skipIf(!ffmpeg)("a camera's AAC, whose sound starts after its picture, against a WAV, read by ffmpeg", async () => {
	process.env.BOPENCUT_FFMPEG = ffmpeg!;
	const raw = path.join(workspace, "camera.raw");
	await fs.writeFile(raw, new Uint8Array(camera.buffer));
	await fs.writeFile(path.join(workspace, "voice.raw"), new Uint8Array(voice.buffer));
	const pcm = ["-f", "s16le", "-ar", String(PRINT_SAMPLE_RATE), "-ac", "1"];
	const run = (...args: string[]) => {
		const made = Bun.spawnSync([ffmpeg!, "-hide_banner", "-loglevel", "error", "-y", ...args]);
		expect([made.exitCode, made.stderr.toString()]).toEqual([0, ""]);
	};
	// The camera's picture runs for 1.5 s before its sound does: it started 2.5 s after the microphone.
	run("-f", "lavfi", "-i", "color=s=64x64:r=10:d=52", ...pcm, "-i", raw, "-map", "0:v", "-map", "1:a", "-af", "asetpts=PTS+1.5/TB", "-ar", "48000", "-c:a", "aac", "-b:a", "48k", path.join(media, "cam-1.mp4"));
	run(...pcm, "-i", path.join(workspace, "voice.raw"), "-ar", "44100", path.join(media, "mic-1.wav"));
	const recordings = await lineUpMedia("demo", ["mic-1", "cam-1"], AbortSignal.timeout(60_000));
	expect(Math.abs(recordings[1].at - 2.5)).toBeLessThan(1 / 60);
	expect(recordings[1].agreement).toBeGreaterThan(0.9);
	// A video without sound, when the project does not know that, matches nothing and fails nobody.
	run("-f", "lavfi", "-i", "color=s=64x64:r=10:d=3", path.join(media, "silent-1.mp4"));
	const withSilent = await lineUpMedia("demo", ["mic-1", "silent-1", "cam-1"], AbortSignal.timeout(60_000));
	expect(withSilent.map(({ id, group }) => [id, group])).toEqual([["mic-1", 0], ["silent-1", 1], ["cam-1", 0]]);
	await expect(ffmpegPrint()(path.join(workspace, "missing.wav"), AbortSignal.timeout(30_000))).rejects.toThrow("ffmpeg could not read the sound");
	const stopped = new AbortController();
	const reading = ffmpegPrint()(path.join(media, "cam-1.mp4"), stopped.signal);
	stopped.abort(new Error("stopped"));
	await expect(reading).rejects.toThrow("stopped");
}, 60_000);
