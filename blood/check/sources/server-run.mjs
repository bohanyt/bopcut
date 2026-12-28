// Reads the files of a project from the editor's own server (blood/server/media-http.js): whole films, and files
// that change, go away or are closed while a page has them open.
//
//   SCRATCH=<a folder outside the repository, with media/ from make-media.sh and core.wasm> node server-run.mjs

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Files } from "../../server/files.js";
import { mediaHandler } from "../../server/media-http.js";
import { Outside } from "../../server/outside.js";
import { open, scratch, serve, tally } from "./lib.mjs";
import { place, project, sound, T, video } from "./projects.mjs";

const at = path.join(scratch, "server").replaceAll("\\", "/");
fs.rmSync(at, { recursive: true, force: true });
for (const folder of ["projects/p", "opened", "closed"]) fs.mkdirSync(`${at}/${folder}`, { recursive: true });
const ffmpeg = (...args) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args]);
for (const name of ["steady.mp4", "long.wav", "long.mp4", "still.png"]) fs.copyFileSync(path.join(scratch, "media", name), `${at}/opened/${name}`);
fs.copyFileSync(path.join(scratch, "media", "steady.mp4"), `${at}/closed/secret.mp4`);
// What the two long files are changed to: a red film, and the same tone four times as loud.
ffmpeg("-f", "lavfi", "-i", "color=red:s=640x360:r=30:d=40", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-g", "60", `${at}/red.mp4`);
ffmpeg("-f", "lavfi", "-i", "aevalsrc='0.5*sin(2*PI*440*t)':s=48000:d=70", "-c:a", "pcm_s16le", `${at}/loud.wav`);

const outside = new Outside({ root: `${at}/projects` });
const files = new Files({ root: `${at}/projects`, outside, folders: [`${at}/opened`] });
const kept = [];
for (const [id, file, folder = "opened"] of [["film", "steady.mp4"], ["tone", "long.wav"], ["long", "long.mp4"], ["photo", "still.png"], ["gone", "gone.mp4"], ["secret", "secret.mp4", "closed"]]) {
	const where = `${at}/${folder}/${file}`;
	// The server itself says what each file is, as when a person brings it in.
	const facts = fs.existsSync(where) ? await files.probe(where) : { kind: "video", duration: 3, width: 320, height: 180, audio: 0 };
	kept.push({ id, name: file, path: where, ...facts });
}
outside.setKept("p", "media", { files: kept });

/** What the server answered for each file: how often with which number, and how many bytes. */
const answers = {};
const media = mediaHandler({ files, outside });
const { server } = await serve({
	before: (request, response) => {
		if (request.url.startsWith("/media/")) {
			const one = (answers[request.url.split("/").pop()] ??= { bytes: 0 });
			const { write } = response;
			response.write = (chunk, ...more) => {
				one.bytes += chunk.length;
				return write.call(response, chunk, ...more);
			};
			response.on("close", () => (one[response.statusCode] = (one[response.statusCode] ?? 0) + 1));
		}
		return media(request, response);
	},
});

const t = tally();
const { chrome, tab, said } = await open("server.html", { gpu: true });
const ask = (what, x) => tab.evaluate(([w, y]) => window.check[w](y), [what, x]);
const part = async (what, work) => {
	try {
		await work();
	} catch (e) {
		t.fail(`${what}: ${String(e?.stack ?? e).slice(0, 700)}`);
	}
};
const clip = (id, start, duration, trim, mediaId) => video(id, start, duration, trim, { mediaId });
const tone = { type: "audio", sourceType: "upload", id: "tone", name: "tone", mediaId: "tone", startTime: 0, duration: 3 * T, trimStart: 0, trimEnd: 67 * T, sourceDuration: 70 * T, params: sound };
const text = project({
	words: null,
	main: [clip("a", 0, 1, 1, "film"), clip("b", 1, 1, 0, "film"), { type: "image", id: "p", name: "p", mediaId: "photo", startTime: 2 * T, duration: T, trimStart: 0, trimEnd: 0, hidden: false, params: place }],
	audio: [{ id: "t3", name: "Sound", type: "audio", muted: false, elements: [tone] }],
});

await part("a film", async () => {
	const out = await ask("film", { text, times: [0.25, 0.9, 1.5], name: "server.mp4" });
	t.check(out.list.length === 6 && out.list.find((one) => one.id === "gone").missing === true, "the server lists the files of the project, and says which is not there", out.list.map((one) => `${one.id} ${one.kind}`).join(", "));
	t.check(out.stills.join(" ") === "37 57 15" && out.photo === "red blue", "a project is drawn from the server's files", `${out.stills.join(" ")}, ${out.photo}`);
	t.check(out.wrong === 0 && out.made.frames === 90 && Math.abs(out.rms - 0.125 / Math.SQRT2) < 0.004 && out.notes.length === 0, "and written to a file: every frame and the sound are right", `${out.wrong} wrong, level ${out.rms.toFixed(4)}, ${JSON.stringify(out.notes)}`);
	t.check(answers.tone[206] > 0 && answers.tone.bytes > 3 * 96000 && answers.tone.bytes < kept.find((one) => one.id === "tone").duration * 96000 * 0.8, "of the long sound only parts were read", JSON.stringify(answers.tone));
});

await part("changed files", async () => {
	const swap = (from, to) => {
		// As an editor saves: another file under the same name.
		fs.copyFileSync(`${at}/${from}`, `${at}/opened/${to}.new`);
		fs.renameSync(`${at}/opened/${to}.new`, `${at}/opened/${to}`);
	};
	await ask("begin");
	const before = await ask("read");
	swap("red.mp4", "long.mp4");
	swap("loud.wav", "long.wav");
	const after = await ask("read");
	const isRed = ([r, g, b]) => r > 200 && g < 60 && b < 60;
	t.check(!isRed(before.colour) && isRed(after.colour) && answers.long[412] > 0 && after.told > before.told && after.videoNotes.some((one) => /changed while it was open/.test(one.problem)), "a video that changes while it is open is refused by the server (412), read again, and a note says so", `${before.colour} then ${after.colour}, ${JSON.stringify(answers.long)}, ${JSON.stringify(after.videoNotes)}`);
	t.check(Math.abs(before.level - 0.125 / Math.SQRT2) < 0.004 && Math.abs(after.level - 0.5 / Math.SQRT2) < 0.02 && answers.tone[412] > 0 && after.soundNotes.some((one) => /changed while it was open/.test(one.problem)), "so is a sound", `${before.level.toFixed(4)} then ${after.level.toFixed(4)}, ${JSON.stringify(answers.tone)}, ${JSON.stringify(after.soundNotes)}`);
});

await part("files that cannot be had", async () => {
	const out = await ask("absent", { text: project({ words: "GREEN", main: [clip("a", 0, 1, 1, "gone"), clip("b", 1, 1, 0, "secret"), clip("c", 2, 1, 0, "film")], audio: [] }), times: [0.75, 1.25, 2.5] });
	t.check(answers.gone[404] > 0 && answers.secret[403] > 0 && out.notes.some((one) => one.name === "gone") && out.notes.some((one) => one.name === "secret") && out.stills[2] === 15 && out.green > 500, "a file that is gone or lies in a closed folder is left out with a note, and the film goes on", JSON.stringify({ out, gone: answers.gone, secret: answers.secret }));
});

const bad = said.filter((line) => /Uncaught|Unhandled|invalid/i.test(line));
t.check(bad.length === 0, "nothing failed unseen", bad.slice(0, 4).join(" | "));
await chrome.close();
server.close();
console.log(t.failed ? `${t.failed} failed` : "all passed");
process.exit(t.failed ? 1 : 0);
