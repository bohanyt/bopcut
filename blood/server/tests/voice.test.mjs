// The sound of a file as FFmpeg reads it out for the speech engine (voice-http.js).
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createServer, get } from "node:http";
import { test } from "node:test";
import { fromBytes } from "../../web/speech/sound.js";
import { voiceHandler } from "../voice-http.js";
import { tempRoot } from "./setup.mjs";

const RATE = 16_000;
const there = spawnSync("ffmpeg", ["-version"], { windowsHide: true }).status === 0;
const FFMPEG = { timeout: 90000, skip: there || process.env.FFMPEG_NEEDED ? false : "needs FFmpeg" };

test("the sound of a file from any second on, silence where it has none, and refusals", FFMPEG, async (t) => {
	const root = await tempRoot(t);
	// A video whose sound begins after half a second: a tone from 0.5 to 3 s.
	execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=black:s=64x64:r=30:d=3", "-itsoffset", "0.5", "-f", "lavfi", "-i", "sine=440:d=2.5:r=48000", "-c:v", "mpeg4", "-c:a", "pcm_s16le", `${root}/late.mkv`]);
	execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=black:s=64x64:r=30:d=1", "-c:v", "mpeg4", `${root}/mute.mkv`]);
	const outside = { kept: (project) => (project === "p" ? { files: [{ id: "late", name: "late.mkv", path: "late.mkv" }, { id: "mute", name: "mute.mkv", path: "mute.mkv" }, { id: "gone", name: "gone.mkv", path: "gone.mkv" }] } : null) };
	const files = { outside, gone: ({ files: [one] }) => (one.id === "gone" ? ["gone"] : []), find: async (_project, path) => `${root}/${path}` };
	const handles = { good: voiceHandler({ files, outside }), without: voiceHandler({ files, outside }, { ffmpeg: "no-such-program" }) };
	let which = "good";
	const server = createServer((request, response) => void handles[which](request, response));
	await new Promise((done) => server.listen(0, "127.0.0.1", done));
	t.after(() => server.close());
	const ask = (path, headers = {}) =>
		new Promise((done, fail) => {
			get({ port: server.address().port, host: "127.0.0.1", path, headers, agent: false }, (response) => {
				const parts = [];
				response.on("data", (part) => parts.push(part));
				response.on("end", () => done({ status: response.statusCode, body: Buffer.concat(parts) }));
			}).on("error", fail);
		});
	const heard = async (from, until) => {
		const { status, body } = await ask(`/voice/p/late?from=${from}&until=${until}`);
		assert.equal(status, 200, body.toString());
		return fromBytes(new Uint8Array(body).buffer);
	};
	const all = await heard(0, 3);
	assert.ok(Math.abs(all.length - 3 * RATE) < 0.05 * RATE, `${all.length} samples`);
	const begins = all.findIndex((x) => Math.abs(x) > 0.05) / RATE;
	assert.ok(Math.abs(begins - 0.5) < 0.03, `the tone begins at ${begins} s`);
	const part = await heard(0.25, 1.25);
	assert.ok(Math.abs(part.findIndex((x) => Math.abs(x) > 0.05) / RATE - 0.25) < 0.03 && Math.abs(part.length - RATE) < 0.05 * RATE, "a part of it begins at its second");
	const said = async (path, headers) => {
		const { status, body } = await ask(path, headers);
		return `${status} ${JSON.parse(body).why}`;
	};
	assert.match(await said("/voice/p/mute?until=1"), /^422 "mute\.mkv" has no sound\./);
	assert.match(await said("/voice/p/gone?until=1"), /^404 "gone\.mkv" is not where it was/);
	assert.match(await said("/voice/p/late?from=0&until=9999"), /^400 /);
	assert.match(await said("/voice/other/late?until=1"), /^404 /);
	assert.match(await said("/voice/p/late?until=1", { origin: "https://elsewhere.example" }), /^403 /);
	which = "without";
	assert.match(await said("/voice/p/late?until=1"), /^501 FFmpeg is not installed/);
});
