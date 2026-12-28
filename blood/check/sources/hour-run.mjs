// A film of an hour: 600 clips of three recordings an hour long each, 2,000 captions word by word, music under it. How
// long it takes to open, to jump anywhere, to play, to change, and the first and a middle minute of its export, beside a
// film of a minute that is as full. What depends on the length of the film shows as the difference. And a small film of
// large pictures, 3840 by 2160: what jumping about in it leaves in the memory.
//
//   SCRATCH=<a folder outside the repository, with media/ from make-media.sh and core.wasm> node hour-run.mjs

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { memoryOf, open, scratch, serve, tally } from "./lib.mjs";
import { project, sound, T, text, video } from "./projects.mjs";

const FPS = 30;
const CUT = 6;
const PART = 120;
const FILE = 3600;
const make = (args) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args]);
const media = (name) => path.join(scratch, "media", name);
// Two minutes whose frames carry their numbers, thirty times one after the other without writing them anew.
make(["-f", "lavfi", "-i", `color=black:s=320x180:r=${FPS}:d=${PART},format=gray,geq=lum='255*mod(floor(N/pow(2,floor(X*12/W))),2)'`, "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-g", "60", "-bf", "2", media("part.mp4")]);
make(["-stream_loop", String(FILE / PART - 1), "-i", media("part.mp4"), "-f", "lavfi", "-i", `sine=330:r=48000:d=${FILE}`, "-c:v", "copy", "-c:a", "aac", "-movflags", "+faststart", media("rec-0.mp4")]);
const LARGE = 30;
make(["-i", media("part.mp4"), "-t", String(LARGE), "-vf", "scale=3840:2160:flags=neighbor", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-g", "60", "-bf", "2", "-movflags", "+faststart", media("large-0.mp4")]);
for (const i of [1, 2]) fs.linkSync(media("large-0.mp4"), media(`large-${i}.mp4`));
for (const i of [1, 2]) fs.linkSync(media("rec-0.mp4"), media(`rec-${i}.mp4`));

/** Whole numbers that look random and are the same each time. */
const any = (i, below) => (Math.imul(i + 11, 2654435761) >>> 8) % below;
/** The film of so many clips of three files that are `length` seconds long: `at(frame)` says what it shows there. */
function filmOf(count, name = "rec", length = FILE) {
	const seconds = count * CUT;
	const trims = Array.from({ length: count }, (_, i) => any(i, (length - 2 * CUT) / 2) * 2);
	const main = trims.map((trim, i) => video(`a${i}`, i * CUT, CUT, trim, { mediaId: `${name}-${i % 3}.mp4`, sourceDuration: length * T, isSourceAudioEnabled: name === "rec" }));
	// One each 1.8 seconds, the last 0.3 of them without words.
	const captions = Array.from({ length: Math.floor(seconds / 1.8) }, (_, i) => {
		const said = ["what", "they", "said", `${i}`];
		const clip = text(`c${i}`, i * 1.8, 1.5, said.join(" "));
		return { ...clip, caption: { approximate: false, words: said.map((word, k) => ({ text: word, start: k * 0.35, end: k * 0.35 + 0.3 })) }, params: { ...clip.params, "caption.activeEnabled": true, "caption.activeColor": "#00ff80", "caption.activeScale": 1.1 } };
	});
	const under = Array.from({ length: seconds / 60 }, (_, i) => ({ type: "audio", sourceType: "upload", id: `m${i}`, name: "music", mediaId: "long.wav", startTime: i * 60 * T, duration: 60 * T, trimStart: 0, trimEnd: 10 * T, sourceDuration: 70 * T, params: { ...sound, volume: -12 } }));
	const textOf = (more = {}) => project({ seconds, main, overlay: [{ id: "t2", name: "Text", type: "text", hidden: false, elements: captions }], audio: [{ id: "t3", name: "Music", type: "audio", muted: false, elements: under }], ...more });
	const at = (frame) => {
		const i = Math.floor(frame / (CUT * FPS));
		return { seconds: (frame + 0.5) / FPS, n: (trims[i] * FPS + (frame % (CUT * FPS))) % (PART * FPS), words: ((frame + 0.5) / FPS) % 1.8 < 1.5 };
	};
	return { seconds, text: textOf(), at, captions: captions.length };
}
const files = [...[0, 1, 2].flatMap((i) => [{ id: `rec-${i}.mp4`, width: 320, height: 180 }, { id: `large-${i}.mp4`, width: 3840, height: 2160 }]), { id: "long.wav" }];

const round = (x, digits = 1) => Number(x.toFixed(digits));
const middle = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const t = tally();
const { server, asked } = await serve();
const results = {};
const run = async (name, count, jumps) => {
	const film = filmOf(count);
	const { chrome, tab, said } = await open("hour.html", { gpu: true });
	try {
		const ask = (call, x) => tab.evaluate(([call, x]) => window.check[call](x), [call, x]);
		const memory = async () => ({ ...(await tab.evaluate(() => window.check.now())), ...(await memoryOf(tab)) });
		const total = film.seconds * FPS;
		const out = (results[name] = {});
		out.empty = await memory();
		out.open = await ask("open", { text: film.text, files, first: film.at(40) });
		out.fresh = await memory();
		console.log(`       ${name}: ${film.seconds} s, ${count} clips, ${film.captions} captions, a text of ${round(out.open.textMB, 2)} MB: read in ${round(out.open.read)} ms, ready after ${round(out.open.opened)}, its first picture after ${round(out.open.opened + out.open.picture.ms)}`);
		const places = Array.from({ length: jumps }, (_, i) => film.at(any(i + 100, total)));
		out.jumps = await ask("jumps", places);
		const wrong = out.jumps.filter((one) => !one.right);
		const ms = out.jumps.map((one) => one.ms);
		t.check(out.open.picture.right && !wrong.length, `${name}: ${jumps} jumps anywhere each show their frame and their caption`, `${round(middle(ms))} ms in the middle, ${round(Math.max(...ms))} at most; the page is held for ${round(middle(out.jumps.map((one) => one.held)))}, ${round(Math.max(...out.jumps.map((one) => one.held)))} at most${wrong.length ? `; wrong: ${JSON.stringify(wrong.slice(0, 3))}` : ""}`);
		out.jumped = await memory();
		out.module = await ask("module", places.map((one) => one.seconds));
		out.edit = await ask("edit", { text: film.text.replace('"made up"', '"made up again"'), there: film.at(any(7, total)) });
		console.log(`       ${name}: the module takes ${round(out.module.frame, 3)} ms for a frame and ${round(out.module.sound, 3)} for a second of sound; another text is read in ${round(out.edit.read)} ms`);
		out.play = await ask("play", { from: film.seconds / 2, seconds: 12 });
		console.log(`       ${name}: played from the middle: ${round(out.play.pictures)} pictures a second, held for ${round(out.play.worst)} ms at most, ${out.play.late} pieces of sound late, ${round(out.play.reached, 2)} s on in 12`);
		out.played = await memory();
		out.first = await ask("write", { from: 0, to: Math.min(60, film.seconds) });
		if (film.seconds > 120) out.middle = await ask("write", { from: film.seconds / 2, to: film.seconds / 2 + 60 });
		for (const [part, made] of [["first", out.first], ["middle", out.middle]]) {
			if (!made) continue;
			const { frames, times } = made;
			console.log(`       ${name}: its ${part} minute is written in ${round(made.ms / 1000)} s, the first of it after ${round(made.first)} ms; for a frame: ${["asking", "waiting", "drawing", "reading", "pictures", "encoding"].map((one) => `${one} ${round(times[one] / frames, 2)}`).join(", ")} ms; the sound was done after ${round(times.sound / 1000)} s`);
		}
		out.written = await memory();
		for (const when of ["empty", "fresh", "jumped", "played", "written"]) console.log(`       ${name}, ${when}: ${Object.entries(out[when]).map(([key, n]) => `${key} ${round(n, 2)}`).join(", ")}`);
		out.left = await ask("end");
		t.check(Object.values({ ...out.left, moduleMB: 0 }).every((n) => n === 0), `${name}: nothing is left when it is closed`, JSON.stringify(out.left));
		const bad = said.filter((line) => /Uncaught|Unhandled|invalid/i.test(line));
		t.check(!bad.length, `${name}: nothing failed unseen`, bad.slice(0, 4).join(" | "));
	} catch (e) {
		t.fail(`${name}: ${String(e?.stack ?? e).slice(0, 1500)}`);
		console.log(said.slice(-10).join("\n"));
	} finally {
		await chrome.close();
	}
};
await run("a minute", 10, 30);
await run("an hour", 600, 60);
{
	const film = filmOf(10, "large", LARGE);
	const { chrome, tab } = await open("hour.html", { gpu: true });
	try {
		const ask = (call, x) => tab.evaluate(([call, x]) => window.check[call](x), [call, x]);
		const memory = async () => ({ ...(await tab.evaluate(() => window.check.now())), ...(await memoryOf(tab)) });
		const all = [{ when: "empty", ...(await memory()) }];
		await ask("open", { text: film.text, files, first: film.at(40) });
		const jumps = [];
		for (let i = 0; i < 12; i++) {
			jumps.push(...(await ask("jumps", [film.at(any(i + 100, film.seconds * FPS))])));
			all.push({ when: `jump ${i + 1}`, ...(await memory()) });
		}
		await new Promise((done) => setTimeout(done, 1500));
		all.push({ when: "at rest", ...(await memory()) });
		const most = (key) => Math.max(...all.map((one) => one[key]));
		const ms = jumps.map((one) => one.ms);
		t.check(jumps.every((one) => one.right), "large pictures: each jump shows its frame", `${round(middle(ms))} ms in the middle, ${round(Math.max(...ms))} at most`);
		// The one that shows and one that was just left, each with 40 frames of 12.4 MB and those it is decoding.
		t.check(most("decoders") <= 2 && most("frameMB") < 1300 && all.at(-1).decoders === 1, "large pictures: jumping about leaves few decoders with their frames", `at most ${most("decoders")} decoders and ${most("frames")} frames of ${round(most("frameMB"))} MB; page and card ${round(most("page") + most("card"))} MB, empty ${round(all[0].page + all[0].card)}; ${all.map((one) => `${one.when}: ${one.decoders}/${one.frames}`).join(", ")}`);
		const left = await ask("end");
		t.check(left.frames === 0 && left.decoders === 0, "large pictures: nothing is left when it is closed", JSON.stringify(left));
	} catch (e) {
		t.fail(`large pictures: ${String(e?.stack ?? e).slice(0, 1500)}`);
	} finally {
		await chrome.close();
	}
}
server.close();
for (const [name, one] of asked) if (/rec-/.test(name)) console.log(`       ${name}: ${one.requests} requests, ${round(one.bytes / 1e6)} MB read of ${round(one.size / 1e6)}`);

const { "a minute": short, "an hour": long } = results;
if (short?.left && long?.left) {
	const ms = (one) => middle(one.jumps.map((jump) => jump.ms));
	t.check(long.open.opened + long.open.picture.ms < 3000, "an hour is open and shows its picture within 3 seconds", `${round(long.open.opened + long.open.picture.ms)} ms, a minute ${round(short.open.opened + short.open.picture.ms)}`);
	t.check(ms(long) < 1.5 * ms(short) + 60, "a jump in an hour is about as quick as in a minute", `${round(ms(long))} against ${round(ms(short))} ms`);
	t.check(long.module.frame < 3, "the module says what a frame of an hour shows in under 3 ms", `${round(long.module.frame, 3)} ms`);
	const each = (made) => made.ms / made.frames;
	t.check(each(long.first) < 1.3 * each(short.first) + 2 && each(long.middle) < 1.3 * each(short.first) + 2, "a minute of an hour is written about as quickly as a minute", `${round(each(long.first))} and ${round(each(long.middle))} against ${round(each(short.first))} ms a frame`);
	const grown = (one) => one.written.page + one.written.card - one.empty.page - one.empty.card;
	t.check(grown(long) < grown(short) + 300, "an hour needs little more memory than a minute", `${round(grown(long))} against ${round(grown(short))} MB more than an empty page`);
}
console.log(t.failed ? `${t.failed} failed` : "all passed");
process.exit(t.failed ? 1 : 0);
