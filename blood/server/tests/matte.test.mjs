// A program of the person's own that finds people (matte-http.js), played by check/cutout/white.mjs.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ffprobe } from "../files.js";
import { commandOf, inputFor, matteHandler } from "../matte-http.js";
import { tempRoot } from "./setup.mjs";

const there = spawnSync("ffmpeg", ["-version"], { windowsHide: true }).status === 0;
const FFMPEG = { timeout: 90000, skip: there || process.env.FFMPEG_NEEDED ? false : "needs FFmpeg" };

async function site(t, options) {
	const root = await tempRoot(t);
	const outside = { kept: (project) => (project === "p" ? { files: ["take.mp4", "gone.mp4"].map((name) => ({ id: name.slice(0, 4), name, path: name })) } : null) };
	const files = { outside, gone: ({ files: [one] }) => (one.id === "gone" ? ["gone"] : []), find: async (_project, path) => `${root}/${path}` };
	const handle = matteHandler({ files, outside }, options);
	const server = createServer((request, response) => void handle(request, response));
	await new Promise((done) => server.listen(0, "127.0.0.1", done));
	t.after(async () => {
		server.closeAllConnections();
		server.close();
		await handle.close();
	});
	const ask = (path, body, more = {}) => fetch(`http://127.0.0.1:${server.address().port}/matte/${path}`, { method: "POST", body: JSON.stringify(body), ...more });
	const why = async (...asked) => {
		const answer = await ask(...asked);
		return `${answer.status} ${(await answer.json()).why}`;
	};
	return { root, ask, why };
}

test("the setting is a path or a command line with quoted parts", () => {
	assert.deepEqual(commandOf('python "C:/my tools/cutout.py" --fast'), ["python", "C:/my tools/cutout.py", "--fast"]);
	assert.deepEqual(commandOf("  "), []);
	assert.deepEqual(commandOf(process.execPath), [process.execPath]);
});

test("the program gets the seconds that are asked for, by the clock of the file", () => {
	const words = inputFor("a.mp4", "in.mp4", { kind: "video", from: 5.1995, until: 7, rate: 25 }).join(" ");
	assert.match(words, /-seek_timestamp 1 -ss 5\.199500 -t 1\.800500 .*-i a\.mp4 .*fps=25:start_time=0/);
	assert.match(inputFor("a.png", "in.mp4", { kind: "image" }).join(" "), /-loop 1 -framerate 25 -t 1 .*-i a\.png/);
});

test("what makes no sense is refused before anything runs", async (t) => {
	const { why, ask } = await site(t, { command: ["no-such-program"] });
	assert.match(await why("p/take", { from: 3, until: 2 }), /^400 "from" and "until" are seconds of the file, at most 1800 apart/);
	assert.match(await why("p/other", { from: 0, until: 2 }), /^404 There is no such file/);
	assert.match(await why("p/gone", { from: 0, until: 2 }), /^404 "gone\.mp4" is not where it was/);
	assert.equal((await ask("p/take", {}, { headers: { origin: "https://example.com" } })).status, 403);
	const none = await site(t, { command: [] });
	assert.match(await none.why("p/take", { from: 0, until: 2 }), /^422 No program that finds people is installed here/);
});

test("the matte comes when the program is done, and what goes wrong is told", FFMPEG, async (t) => {
	const white = [process.execPath, fileURLToPath(new URL("../../check/cutout/white.mjs", import.meta.url))];
	const good = await site(t, { command: white, hold: 50 });
	const film = (root) => execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=white:s=161x90:r=30:d=3", "-c:v", "mpeg4", "-output_ts_offset", "5", `${root}/take.mp4`]);
	film(good.root);
	let answer;
	let waits = 0;
	while ((answer = await good.ask("p/take", { from: 6, until: 7, rate: 30 })).status === 202) waits += 1;
	assert.equal(answer.status, 200);
	assert.ok(waits > 0);
	writeFileSync(`${good.root}/matte.mp4`, Buffer.from(await answer.arrayBuffer()));
	const { duration, width, height } = await ffprobe(`${good.root}/matte.mp4`);
	assert.ok(Math.abs(duration - 1) < 0.05 && width === 160 && height === 90, `${duration} s, ${width} by ${height}`);

	const script = `${good.root}/short.mjs`;
	writeFileSync(script, `import { execFileSync } from "node:child_process"; execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=white:s=64x64:r=30:d=0.4", process.argv.at(-1)]);`);
	const short = await site(t, { command: [process.execPath, script] });
	film(short.root);
	assert.match(await short.why("p/take", { from: 6, until: 7, rate: 30 }), /^422 The matte is 0\.4 s long and the video 1 s, so it would not line up/);
	const lost = await site(t, { command: ["no-such-program"] });
	film(lost.root);
	assert.match(await lost.why("p/take", { from: 6, until: 7, rate: 30 }), /^422 The program for cutouts failed: The program for cutouts is not there: no-such-program/);
});

test("a page that leaves ends the program", FFMPEG, async (t) => {
	const root = await tempRoot(t);
	const script = `${root}/slow.mjs`;
	writeFileSync(script, `import { writeFileSync } from "node:fs"; setTimeout(() => writeFileSync(${JSON.stringify(`${root}/done`)}, ""), 3000);`);
	const { root: own, ask } = await site(t, { command: [process.execPath, script], hold: 50, left: 200 });
	execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=white:s=160x90:r=30:d=1", "-c:v", "mpeg4", `${own}/take.mp4`]);
	assert.equal((await ask("p/take", { from: 0, until: 1, rate: 30 })).status, 202);
	await new Promise((done) => setTimeout(done, 4500));
	assert.ok(!existsSync(`${root}/done`));
});
