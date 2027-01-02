// A file that is called a video and is a list of other files: nothing of those files is ever read.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import test from "node:test";
import { ffmpegStill, ffprobe } from "../files.js";
import { takePieces } from "../live.js";
import { lookAt } from "../look.js";
import { decoded } from "../mix.js";
import { ONLY_MEDIA, OWN_LIST } from "../only-media.js";
import { playableOf } from "../playable.js";
import { shownOf } from "../shown.js";
import { FFMPEG } from "./numbered.mjs";
import { tempRoot } from "./setup.mjs";

const make = (...args) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args]);
const both = ["-f", "lavfi", "-i", "color=red:s=64x64:r=10:d=1", "-f", "lavfi", "-i", "sine=440:d=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac"];

/** Lists in the forms that FFmpeg knows, each of the film at `path`, which lies in another folder. */
const listsOf = (path, name) => ({
	dash: `<?xml version="1.0"?>\n<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT1S" minBufferTime="PT1S" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011"><Period><AdaptationSet mimeType="video/mp4"><Representation id="1" bandwidth="1000" width="64" height="64"><BaseURL>file://${path}</BaseURL></Representation></AdaptationSet></Period></MPD>\n`,
	hls: `#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\nfile://${path}\n#EXT-X-ENDLIST\n`,
	// By its rules this one names only what lies beside it.
	concat: `ffconcat version 1.0\nfile ${name}\n`,
});

test("a list that is called a video leads to no other file", FFMPEG, async (t) => {
	const root = await tempRoot(t);
	await mkdir(`${root}/own`);
	await mkdir(`${root}/sent`);
	make(...both, `${root}/own/film.mp4`);
	make(...both, `${root}/sent/beside.mp4`);
	assert.equal((await ffprobe(`${root}/own/film.mp4`)).kind, "video");
	for (const [kind, text] of Object.entries(listsOf(`${root}/own/film.mp4`, "beside.mp4"))) {
		const path = `${root}/sent/${kind}.mp4`;
		await writeFile(path, text);
		await assert.rejects(ffprobe(path), /can't be read as a video/, kind);
		await assert.rejects(playableOf(path, `${root}/${kind}-out.mp4`, "film.mp4", { probe: async () => ({ kind: "video" }) }), /can't be read as a video/, kind);
		await assert.rejects(ffmpegStill(path, 0, `${root}/${kind}.png`), /No picture could be taken/, kind);
		await assert.rejects(shownOf(path, "ffprobe"), /can't be read as a video/, kind);
		assert.equal(await decoded("ffmpeg", path, 0, 1), null, kind);
		assert.equal((await lookAt([{ name: "one", path, at: 0 }])).shown.length, 0, kind);
	}
});

test("a piece of a stream that is a list itself leads to no other file", FFMPEG, async (t) => {
	const root = await tempRoot(t);
	await mkdir(`${root}/own`);
	make(...both, `${root}/own/film.mp4`);
	make(...both, "-f", "mpegts", `${root}/own/piece.ts`);
	const piece = { url: "https://example.com/0.ts", start: 0, long: 1 };
	const read = (list) => execFileSync("ffprobe", ["-v", "error", ...OWN_LIST, "-show_entries", "stream=codec_name", "-of", "csv=p=0", list], { stdio: ["ignore", "pipe", "ignore"] }).toString();
	const { list } = await takePieces({ pieces: [piece] }, { from: 0, long: 1 }, `${root}/good`, () => readFile(`${root}/own/piece.ts`));
	assert.match(read(list), /h264/);
	for (const [kind, text] of Object.entries(listsOf(`${root}/own/film.mp4`, "film.mp4"))) {
		const bad = async () => read((await takePieces({ pieces: [piece] }, { from: 0, long: 1 }, `${root}/${kind}`, async () => Buffer.from(text))).list);
		const got = await bad().catch(() => "");
		assert.equal(got.trim(), "", kind);
	}
});

test("every place that starts FFmpeg on a file says what it may take it for", async () => {
	const folder = new URL("../", import.meta.url);
	for (const name of (await readdir(folder)).filter((one) => one.endsWith(".js"))) {
		for (const [i, line] of (await readFile(new URL(name, folder), "utf8")).split("\n").entries()) {
			// What the editor makes itself, or hands over in a form that it names, is no list. What is pushed goes on a line that is looked at.
			if (!/"-i",|"-show_(entries|streams|format)"/.test(line) || /"-f", "(lavfi|hevc|rawvideo)"|args\.push\(/.test(line)) continue;
			if (name === "small.js" && /told\(ffprobe/.test(line)) continue;
			assert.match(line, /\.\.\.(ONLY_MEDIA|OWN_LIST|opened)\b/, `${name}:${i + 1}`);
		}
	}
	assert.ok(!ONLY_MEDIA.join().match(/\b(hls|dash|concat|sdp|imf|lavfi|tty)\b/));
});
