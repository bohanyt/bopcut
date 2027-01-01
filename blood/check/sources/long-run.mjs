// Writes a film of three minutes: 30 cuts, a second film above, captions word by word, two tracks of sound. Every
// frame is read again, the memory is watched meanwhile, and it says how long each part of the work took.
//
//   SCRATCH=<a folder outside the repository, with media/ from make-media.sh and core.wasm> node long-run.mjs
//   SECONDS=<a shorter length, for a try>

import { execFileSync } from "node:child_process";
import path from "node:path";
import { memoryOf, open, scratch, serve, tally } from "./lib.mjs";
import { place, project, sound, T, text, video } from "./projects.mjs";

const FPS = 30;
const CUT = 6;
const FILE = 120;
const SECONDS = Number(process.env.SECONDS ?? 180);
// Two minutes whose frames carry their numbers, as the short files of make-media.sh do.
execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", `color=black:s=320x180:r=${FPS}:d=${FILE},format=gray,geq=lum='255*mod(floor(N/pow(2,floor(X*12/W))),2)'`, "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-g", "60", "-bf", "2", path.join(scratch, "media", "count.mp4")]);

const count = Math.ceil(SECONDS / CUT);
const of = { mediaId: "count.mp4", sourceDuration: FILE * T };
/** Where in the file each clip begins, in seconds: never where the one before it ended. */
const trimOf = (i) => ((i * 7) % (FILE / CUT)) * CUT;
const smallOf = (i) => ((i * 11 + 3) % (FILE / CUT)) * CUT;
const main = Array.from({ length: count }, (_, i) => video(`a${i}`, i * CUT, CUT, trimOf(i), of));
const above = Array.from({ length: count }, (_, i) => {
	const clip = video(`b${i}`, i * CUT, CUT, smallOf(i), of);
	return { ...clip, params: { ...clip.params, "transform.positionX": -220, "transform.positionY": -120, "transform.scaleX": 0.25, "transform.scaleY": 0.25 } };
});
// A caption of four words each three seconds, half a second of nothing after it.
const captions = Array.from({ length: Math.floor(SECONDS / 3) }, (_, i) => {
	const said = ["these", "are", "words", `number ${i}`];
	const clip = text(`c${i}`, i * 3, 2.5, said.join(" "));
	return { ...clip, caption: { approximate: false, words: said.map((word, k) => ({ text: word, start: k * 0.6, end: k * 0.6 + 0.5 })) }, params: { ...clip.params, "caption.activeEnabled": true, "caption.activeColor": "#00ff80", "caption.activeScale": 1.1 } };
});
const heard = (id, mediaId, start, duration, of) => ({ type: "audio", sourceType: "upload", id, name: id, mediaId, startTime: start * T, duration: duration * T, trimStart: 0, trimEnd: (of - duration) * T, sourceDuration: of * T, params: sound });
const film = project({
	seconds: SECONDS,
	main,
	overlay: [
		{ id: "t2", name: "Text", type: "text", hidden: false, elements: captions },
		{ id: "t4", name: "Above", type: "video", hidden: false, muted: true, elements: above },
	],
	audio: [
		{ id: "t3", name: "Tone", type: "audio", muted: false, elements: Array.from({ length: Math.ceil(SECONDS / 60) }, (_, i) => heard(`t${i}`, "long.wav", i * 60, Math.min(60, SECONDS - i * 60), 70)) },
		{ id: "t5", name: "Clicks", type: "audio", muted: false, elements: Array.from({ length: Math.floor(SECONDS / 30) }, (_, i) => heard(`k${i}`, "clicks.m4a", i * 30 + 10, 3, 4)) },
	],
});
const files = [{ id: "count.mp4", width: 320, height: 180, silent: true }, { id: "long.wav" }, { id: "clicks.m4a" }];

const t = tally();
const { server } = await serve();
const { chrome, tab, said } = await open("long.html", { gpu: true });
const told = (one) => Object.entries(one).map(([name, n]) => `${name} ${Math.round(n * 100) / 100}`).join(", ");
try {
	const samples = [];
	let isOver = false;
	const watching = (async () => {
		while (!isOver) {
			const one = { ...(await tab.evaluate(() => window.check.now())), ...(await memoryOf(tab)) };
			if (one.share > 0 && one.share < 1) samples.push(one);
			if (samples.length % 8 === 7) console.log(`       open for long at ${one.share.toFixed(2)}: ${JSON.stringify(await tab.evaluate(() => window.check.old()))}`);
			await new Promise((done) => setTimeout(done, 1000));
		}
	})();
	const { made, ms, left } = await tab.evaluate((x) => window.check.write(x), { text: film, files, name: "long.mp4" }).finally(() => (isOver = true));
	await watching;
	const total = SECONDS * FPS;
	t.check(made.frames === total && made.bytes === null && made.size > 1e5, `a film of ${SECONDS} s with ${count - 1} cuts is written to a file`, `${total} frames in ${(ms / 1000).toFixed(1)} s, ${(total / (ms / 1000)).toFixed(0)} a second, ${(made.size / 1e6).toFixed(1)} MB; ${made.notes.map((one) => one.problem).join(" ")}`);
	console.log(`       milliseconds for a frame: ${["asking", "waiting", "drawing", "reading", "pictures", "encoding"].map((name) => `${name} ${(made.times[name] / total).toFixed(2)}`).join(", ")}; the sound was done after ${(made.times.sound / 1000).toFixed(1)} s`);
	for (const one of samples.filter((_, i) => i % Math.ceil(samples.length / 12) === 0)) console.log(`       ${told(one)}`);

	// Flat: what the last third holds on average is what the third before it held.
	const third = Math.floor(samples.length / 3);
	const mean = (list, name) => list.reduce((sum, one) => sum + one[name], 0) / Math.max(1, list.length);
	const grown = (name) => mean(samples.slice(-third), name) - mean(samples.slice(third, 2 * third), name);
	const growth = Object.fromEntries(["textures", "textureMB", "buffers", "frames", "sounds", "bitmaps", "decoders", "moduleMB", "heap", "page", "card"].map((name) => [name, grown(name)]));
	const bounds = { textures: 6, textureMB: 10, buffers: 6, sounds: 10, bitmaps: 2, moduleMB: 0.1, heap: 3, page: 60, card: 60 };
	t.check(samples.length >= 9 && Object.entries(bounds).every(([name, bound]) => growth[name] <= bound), "the memory stays flat while it is written", `${samples.length} looks, grown by: ${told(growth)}`);
	// Decoded frames are a queue: some 16 for each decoder, 40 for a moment when it starts, and the decoders of a cut stay
	// for 4 seconds after it. So how many there are goes up and down with the cuts, and a look falls anywhere in that.
	// What counts is that the queue has an end. A frame nobody closes is still there after the export: the next check.
	const mostOf = (name) => Math.max(...samples.map((one) => one[name]));
	// A fast export comes past more cuts in those seconds.
	const passed = Math.ceil((4 * count) / (ms / 1000));
	t.check(mostOf("decoders") <= 6 + passed && samples.every((one) => one.frames <= 16 * one.decoders + 2 * 40 + 8), "the frames that wait to be drawn are never more than the queues of the open decoders", `at most ${mostOf("frames")} frames and ${mostOf("decoders")} decoders; at the least ${Math.min(...samples.map((one) => one.frames))}`);
	t.check(Object.values({ ...left, textureMB: 0 }).every((n) => n === 0), "and nothing is left of it after", told(left));

	// Every frame, in stretches side by side.
	const parts = 4;
	const reads = await Promise.all(Array.from({ length: parts }, (_, i) => tab.evaluate((x) => window.check.read(x), { name: "long.mp4", from: Math.round((i * total) / parts), to: Math.round(((i + 1) * total) / parts), fps: FPS, small: { x: 20 / 640, y: 60 / 360, width: 160 / 640 } })));
	const all = reads.flatMap((one) => one.out);
	const wrong = { missing: [], behind: [], above: [], words: [] };
	all.forEach((one, index) => {
		const i = Math.floor(index / (CUT * FPS));
		const k = index - i * CUT * FPS;
		if (!one) return wrong.missing.push(index);
		if (one[0] !== trimOf(i) * FPS + k) wrong.behind.push(`${index}: ${one[0]} for ${trimOf(i) * FPS + k}`);
		if (one[1] !== smallOf(i) * FPS + k) wrong.above.push(`${index}: ${one[1]} for ${smallOf(i) * FPS + k}`);
		if (one[2] > 300 !== index % (3 * FPS) < 2.5 * FPS) wrong.words.push(`${index}: ${one[2]} green`);
	});
	const short = (list) => `${list.length} wrong ${list.slice(0, 4).join(", ")}`;
	t.check(all.length === total && !wrong.missing.length && !wrong.behind.length, "no frame is missing, twice or out of its place", `${short(wrong.missing)} / ${short(wrong.behind)}`);
	t.check(!wrong.above.length, "the film above it is the right frame each time", short(wrong.above));
	t.check(!wrong.words.length, "the captions come and go on their frame", short(wrong.words));
	const { info, rms, clicks } = await tab.evaluate((x) => window.check.sound(x), { name: "long.mp4", seconds: SECONDS });
	t.check(info && Math.abs(info.seconds - SECONDS) < 0.05 && Math.abs(20 * Math.log10(rms / (0.125 / Math.SQRT2))) < 0.6, "its sound is as long and as loud as the project says", `${info?.seconds.toFixed(3)} s, level ${rms.toFixed(4)}, ${clicks.length} clicks`);
	const bad = said.filter((line) => /Uncaught|Unhandled|invalid/i.test(line));
	t.check(bad.length === 0, "nothing failed unseen", bad.slice(0, 4).join(" | "));
} catch (e) {
	t.fail(String(e?.stack ?? e).slice(0, 2000));
	console.log(said.slice(-20).join("\n"));
} finally {
	await chrome.close();
	server.close();
}
console.log(t.failed ? `${t.failed} failed` : "all passed");
process.exit(t.failed ? 1 : 0);
