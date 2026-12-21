import { describe, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { CURRENT_PROJECT_VERSION } from "@/services/storage/migrations";
import { analyzeMusic, BEAT_SAMPLE_RATE, type MusicAnalysis } from "@/sounds/beats";
import { audio, fixture, t } from "@/timeline/__tests__/compound-fixtures";
import type { TimelineElement } from "@/timeline";
import { handleCli } from "./cli-api";
import { beatsOnTimeline, ffmpegMusic, handleBeats, readMusicBeats } from "./music-beats-server";

const analysis: MusicAnalysis = {
	duration: 12, bpm: 60, beatStrength: 0.9,
	beats: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], downbeats: [1, 5, 9],
	sections: [{ start: 0, end: 6, energy: 0.2, label: "intro" }, { start: 6, end: 12, energy: 0.9, label: "drop" }],
};

describe("beats on the timeline", () => {
	test("a clip's beats, bars and sections land where it plays them, closer together when sped up", () => {
		const clip = { ...audio("song", 10, 4), trimStart: t(2), retime: { rate: 2 } } as TimelineElement;
		const [placed] = beatsOnTimeline(analysis, [{ element: clip, track: "Music" }]);
		// It plays source 2–10 s from timeline 10 s at twice the speed.
		expect(placed).toEqual({
			id: "song", agentId: undefined, track: "Music", start: 10, end: 14, rate: 2,
			beats: [10, 10.5, 11, 11.5, 12, 12.5, 13, 13.5], downbeats: [11.5, 13.5],
			sections: [{ start: 10, end: 12, energy: 0.2, label: "intro" }, { start: 12, end: 14, energy: 0.9, label: "drop" }],
		});
		const plain = { ...audio("bed", 0, 3), trimStart: t(4.5), agentId: "bed-1" } as TimelineElement;
		expect(beatsOnTimeline(analysis, [{ element: plain, track: "Music" }])[0]).toMatchObject({
			id: "bed", agentId: "bed-1", start: 0, end: 3, beats: [0.5, 1.5, 2.5], downbeats: [0.5], sections: [{ start: 0, end: 1.5 }, { start: 1.5, end: 3 }],
		});
	});
});

describe("reading the project's music", () => {
	async function project() {
		const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "agent-beats-"));
		const dir = path.join(workspace, "projects", "demo");
		const media = path.join(dir, "media");
		await fs.mkdir(path.join(media, "_metadata"), { recursive: true });
		const [root] = fixture();
		root.tracks.main.elements = [];
		root.tracks.overlay = [];
		const song = { ...audio("song", 2, 6), mediaId: "song-1" };
		const voice = { ...audio("voice", 0, 8), mediaId: "voice-1" };
		const tracks = { ...root.tracks, audio: [{ ...root.tracks.audio[0], name: "Music", elements: [song] }, { ...root.tracks.audio[0], id: "t-vo", name: "Voice", elements: [voice] }] };
		await fs.writeFile(path.join(dir, "project.json"), JSON.stringify({ version: CURRENT_PROJECT_VERSION,
			metadata: { id: "demo", name: "Beats" }, scenes: [{ ...root, tracks }], currentSceneId: root.id }));
		for (const [id, record] of [
			["song-1", { name: "Song", type: "audio", duration: 12, diskFile: "song-1.mp3" }],
			["voice-1", { name: "Take", type: "audio", duration: 8, diskFile: "voice-1.wav", words: [{ text: "hi", start: 1, end: 2 }] }],
			["other-1", { name: "Other song", type: "audio", duration: 12, diskFile: "other-1.mp3" }],
		] as const) {
			await fs.writeFile(path.join(media, "_metadata", `${id}.json`), JSON.stringify(record));
			await fs.writeFile(path.join(media, record.diskFile), id);
		}
		return { workspace, dir };
	}

	test("music on the timeline by default, named files on request, each file decoded once", async () => {
		const { workspace } = await project();
		const data = process.env.BOPENCUT_DATA;
		process.env.BOPENCUT_DATA = workspace;
		const decoded: string[] = [];
		const decode = async (file: string) => {
			decoded.push(path.basename(file));
			return new Float32Array(0);
		};
		try {
			const signal = AbortSignal.timeout(10_000);
			const first = await readMusicBeats("demo", [], signal, { decode });
			// The voice take has words, so only the song counts as music; the other song is not on the timeline.
			expect(first.music.map(({ media, clips, cached }) => [media.name, clips.map(({ id, track }) => [id, track]), cached])).toEqual([["Song", [["song", "Music"]], false]]);
			expect(first.music[0]).toMatchObject({ bpm: null, beats: [], duration: 0 });
			const again = await readMusicBeats("demo", ["other song", "song-1"], signal, { decode });
			expect(again.music.map(({ media, clips, cached }) => [media.name, clips.length, cached])).toEqual([["Other song", 0, false], ["Song", 1, true]]);
			expect(decoded).toEqual(["song-1.mp3", "other-1.mp3"]);
			await expect(readMusicBeats("demo", ["Missing"], signal, { decode })).rejects.toThrow("No media with sound is called Missing. Audio files: Other song, Song, Take.");
			// A Mix by its id: the music on its timeline; one the project does not have is refused.
			expect((await readMusicBeats("demo", [], signal, { decode, sceneId: "main" })).music.map(({ media }) => media.name)).toEqual(["Song"]);
			await expect(readMusicBeats("demo", [], signal, { decode, sceneId: "nope" })).rejects.toThrow("list_mixes");
		} finally {
			if (data === undefined) delete process.env.BOPENCUT_DATA;
			else process.env.BOPENCUT_DATA = data;
			await fs.rm(workspace, { recursive: true, force: true });
		}
	});

	test("the beats of one file for the editor's marks, with the first that starts a bar; refused without a project and a file of it", async () => {
		const { workspace } = await project();
		const data = process.env.BOPENCUT_DATA;
		process.env.BOPENCUT_DATA = workspace;
		const post = (body: unknown, decode = async () => new Float32Array(0)) => handleBeats(new Request("http://127.0.0.1:3100/api/agent/beats", { method: "POST", body: JSON.stringify(body) }), { decode });
		try {
			// A click every half second, each fourth one louder from the third.
			const clicks = new Float32Array(BEAT_SAMPLE_RATE * 20);
			for (let beat = 0; beat < 40; beat++) for (let i = 0; i < 300; i++) clicks[Math.round(beat * 0.5 * BEAT_SAMPLE_RATE) + i] = (beat % 4 === 2 ? 0.9 : 0.4) * Math.sin(i * 0.6) * Math.exp(-i / 60);
			const found = await (await post({ projectId: "demo", mediaId: "other-1" }, async () => clicks)).json() as { beats: { at: number[]; bar: number } };
			expect(found.beats.at.length).toBeGreaterThan(35);
			expect(Math.round(found.beats.at[found.beats.bar] / 0.5) % 4).toBe(2);
			expect(found.beats.bar).toBeLessThan(4);
			expect(await (await post({ projectId: "demo", mediaId: "song-1" })).json()).toEqual({ beats: { at: [], bar: 0 } });
			expect((await post({ projectId: "demo", mediaId: "gone" })).status).toBe(400);
			expect((await post({ projectId: "../demo", mediaId: "song-1" })).status).toBe(400);
			expect((await post({ projectId: "demo" })).status).toBe(400);
		} finally {
			if (data === undefined) delete process.env.BOPENCUT_DATA;
			else process.env.BOPENCUT_DATA = data;
			await fs.rm(workspace, { recursive: true, force: true });
		}
	});

	test("the CLI route asks for a project and refuses more than six files", async () => {
		const call = (query: string) => handleCli(new Request(`http://127.0.0.1:3100/api/agent/cli/beats${query}`), "beats", os.tmpdir());
		expect((await call("")).status).toBe(400);
		const many = await call("?projectId=demo&media=a,b,c,d,e,f,g");
		expect([many.status, (await many.json()).error]).toEqual([400, "Use beats --project-id ID [--media NAME,...] [--scene-id ID] (at most 6 files)."]);
	});

	const ffmpeg = Bun.which("ffmpeg");
	test.skipIf(!ffmpeg)("an MP3 of a 124 BPM beat, decoded by ffmpeg", async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), "beats-mp3-"));
		const previous = process.env.BOPENCUT_FFMPEG;
		process.env.BOPENCUT_FFMPEG = ffmpeg!;
		try {
			const file = path.join(dir, "beat.mp3");
			// A kick on every beat (a falling 60 Hz thump) and a hi-hat between, 20 s, stereo.
			const kick = "sin(2*PI*55*mod(t,60/124)*(1+3*exp(-40*mod(t,60/124))))*exp(-12*mod(t,60/124))";
			const hat = "0.2*(random(0)*2-1)*exp(-80*mod(t+30/124,60/124))";
			const made = Bun.spawnSync([ffmpeg!, "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i",
				`aevalsrc='0.7*${kick}+${hat}|0.7*${kick}+${hat}':s=44100:d=20`, "-b:a", "128k", file]);
			expect([made.exitCode, made.stderr.toString()]).toEqual([0, ""]);
			const samples = await ffmpegMusic()(file, AbortSignal.timeout(30_000));
			expect(Math.abs(samples.length / BEAT_SAMPLE_RATE - 20)).toBeLessThan(0.1);
			const result = analyzeMusic(samples);
			expect(Math.abs(result.bpm! - 124)).toBeLessThan(1);
			// Each beat on a kick, which starts every 60/124 s from 0 (MP3 adds no delay after ffmpeg decodes it).
			for (const beat of result.beats) {
				const nearest = Math.round(beat / (60 / 124)) * (60 / 124);
				expect(Math.abs(beat - nearest)).toBeLessThan(0.03);
			}
			await expect(ffmpegMusic()(path.join(dir, "missing.mp3"), AbortSignal.timeout(30_000))).rejects.toThrow("ffmpeg could not read the sound");
		} finally {
			if (previous === undefined) delete process.env.BOPENCUT_FFMPEG;
			else process.env.BOPENCUT_FFMPEG = previous;
			await fs.rm(dir, { recursive: true, force: true });
		}
	});
});
