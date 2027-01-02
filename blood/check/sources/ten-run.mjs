// Writes a film of ten minutes as people make them: 300 cuts between three recordings of 30, 29.97 and 60 pictures a
// second, captions word by word and a title, a picture in the corner, an effect on a track, music, and a voice recorded in
// one go at another rate. It says how long each minute took and what was held meanwhile. Then ffmpeg, which knows nothing of
// us, reads the file: each picture by the number it carries, each click of the recordings and of the voice by its place.
//
//   SCRATCH=<a folder outside the repository, with media/ from make-media.sh and core.wasm> node ten-run.mjs
//   LARGE=1    1920 by 1080, with the effect for four seconds of each minute; else 640 by 360 with the effect from end to end
//   MINUTES=4  another length than ten: in 1920 by 1080 without a graphics card ten take longer than an hour

import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { any } from "./hour-film.mjs";
import { memoryOf, open, scratch, serve, tally } from "./lib.mjs";
import { place, project, sound, T, text, video } from "./projects.mjs";

const run = promisify(execFile);
const isLarge = !!process.env.LARGE;
const MINUTES = Number(process.env.MINUTES ?? 10);
const SECONDS = MINUTES * 60;
const FPS = 30;
const CUT = 2;
const BARS = 12;
/** Seconds of a recording. */
const FILE = 120;
const RATES = [[30, 1], [30000, 1001], [60, 1]];
const [width, height] = isLarge ? [1920, 1080] : [640, 360];
/** What clicks, how high, and when: seconds of its file. */
const CLICK = { high: 2000, every: 1, at: 0.5 };
const VOICE = { high: 5000, every: 5, at: 2.4 };
const clicks = ({ high, every, at }) => `aevalsrc='0.6*sin(2*PI*${high}*t)*between(mod(t,${every}),${at},${at + 0.02})'`;

const media = (name) => path.join(scratch, "media", name);
const size = isLarge ? "1920:1080" : "320:180";
const grain = isLarge ? ",noise=alls=12:allf=t" : "";
await Promise.all([
	...RATES.map(([top, under], i) =>
		run("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `color=black:s=192x32:r=${top}/${under}:d=${FILE},format=gray,geq=lum='255*mod(floor(N/pow(2,floor(X*${BARS}/W))),2)',scale=${size}:flags=neighbor${grain}`, "-f", "lavfi", "-i", `${clicks(CLICK)}:s=48000:d=${FILE}`, "-c:v", "libx264", "-preset", "ultrafast", "-tune", "fastdecode", "-pix_fmt", "yuv420p", "-g", String(Math.round((2 * top) / under)), "-bf", "2", ...(isLarge ? ["-b:v", "12M"] : ["-crf", "16"]), "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", media(`take-${i}.mp4`)]),
	),
	run("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `${clicks(VOICE)}:s=44100:d=${SECONDS}`, "-ac", "1", "-c:a", "aac", "-b:a", "96k", media("voice.m4a")]),
]);

const count = SECONDS / CUT;
const trims = Array.from({ length: count }, (_, i) => any(i, FILE / 2 - 2) * 2);
const main = trims.map((trim, i) => video(`a${i}`, i * CUT, CUT, trim, { mediaId: `take-${i % 3}.mp4`, sourceDuration: FILE * T, isSourceAudioEnabled: true }));
const captions = Array.from({ length: Math.floor(SECONDS / 1.8) }, (_, i) => {
	const said = ["what", "they", "said", `${i}`];
	const clip = text(`c${i}`, i * 1.8, 1.5, said.join(" "));
	return { ...clip, caption: { approximate: false, words: said.map((word, k) => ({ text: word, start: k * 0.35, end: k * 0.35 + 0.3 })) }, params: { ...clip.params, "caption.activeEnabled": true, "caption.activeColor": "#00ff80", "caption.activeScale": 1.1 } };
});
const title = text("title", 0, SECONDS, "TEN MINUTES");
Object.assign(title.params, { "transform.positionY": -140, color: "#ffcc00" });
const corner = { type: "image", id: "corner", name: "corner", mediaId: "still.png", startTime: 0, duration: SECONDS * T, trimStart: 0, trimEnd: 0, hidden: false, params: { ...place, "transform.positionX": -250, "transform.positionY": -135, "transform.scaleX": 0.15, "transform.scaleY": 0.15, opacity: 0.8 } };
const look = (id, start, seconds) => ({ type: "effect", id, name: id, effectType: "vignette", params: { intensity: 40, size: 50 }, startTime: start * T, duration: seconds * T, trimStart: 0, trimEnd: 0 });
const heard = (id, mediaId, start, duration, of, volume) => ({ type: "audio", sourceType: "upload", id, name: id, mediaId, startTime: start * T, duration: duration * T, trimStart: 0, trimEnd: (of - duration) * T, sourceDuration: of * T, params: { ...sound, volume } });
const film = project({
	seconds: SECONDS,
	main,
	overlay: [
		{ id: "fx", name: "Effect", type: "effect", hidden: false, elements: isLarge ? Array.from({ length: MINUTES }, (_, i) => look(`fx${i}`, i * 60 + 30, 4)) : [look("fx0", 0, SECONDS)] },
		{ id: "t2", name: "Text", type: "text", hidden: false, elements: captions },
		{ id: "t4", name: "Title", type: "text", hidden: false, elements: [title] },
		{ id: "t5", name: "Corner", type: "video", hidden: false, muted: true, elements: [corner] },
	],
	audio: [
		{ id: "t3", name: "Music", type: "audio", muted: false, elements: Array.from({ length: MINUTES }, (_, i) => heard(`m${i}`, "long.wav", i * 60, 60, 70, -12)) },
		{ id: "t6", name: "Voice", type: "audio", muted: false, elements: [heard("voice", "voice.m4a", 0, SECONDS, SECONDS, 0)] },
	],
});
const files = [...RATES.map((_, i) => ({ id: `take-${i}.mp4`, width: isLarge ? 1920 : 320, height: isLarge ? 1080 : 180 })), { id: "still.png", width: 64, height: 32 }, { id: "long.wav" }, { id: "voice.m4a" }];

const t = tally();
const { server } = await serve();
const { chrome, tab, said } = await open("long.html", { gpu: true });
const round = (x, digits = 1) => Number(x.toFixed(digits));
const mean = (list) => list.reduce((sum, x) => sum + x, 0) / Math.max(1, list.length);
const total = SECONDS * FPS;
try {
	const samples = [];
	const began = performance.now();
	let isOver = false;
	const watching = (async () => {
		while (!isOver) {
			const one = { ...(await tab.evaluate(() => window.check.now())), ...(await memoryOf(tab)) };
			if (one.share > 0 && one.share < 1) samples.push(one);
			// How far it was, should it not come to its end.
			if (one.minute > (samples.at(-2)?.minute ?? 0)) console.log(`       minute ${one.minute} begun after ${round((performance.now() - began) / 1000)} s: page ${one.page} MB, card ${one.card} MB, ${one.decoders} decoders`);
			await new Promise((done) => setTimeout(done, isLarge ? 4000 : 6000));
		}
	})();
	// As loud as the page asks for by itself when a place to post it is chosen: that listens to the whole film first.
	const { made, ms, minutes, left } = await tab.evaluate((x) => window.check.write(x), { text: film, files, name: "ten.mp4", width, height, loudness: -14, ceiling: -1, most: 2400 }).finally(() => (isOver = true));
	await watching;
	t.check(made.frames === total && made.size > 1e6, `a film of ${MINUTES} minutes with ${count - 1} cuts is written, ${width} by ${height}`, `${total} pictures in ${round(ms / 60000)} minutes, ${round(made.size / 1e6)} MB, ${made.plainly} of them without a shader; ${made.notes.map((one) => one.problem).join(" ")}`);
	console.log(`       milliseconds for a picture: ${["asking", "waiting", "drawing", "reading", "pictures", "encoding"].map((name) => `${name} ${round(made.times[name] / total, 2)}`).join(", ")}; the sound was done after ${round(made.times.sound / 1000)} s`);

	const took = minutes.map((at, i) => ((minutes[i + 1] ?? ms) - at) / 1000);
	console.log(`       seconds for each minute of the film: ${took.map((one) => round(one)).join(", ")}; the first picture after ${round(minutes[0] / 1000)}`);
	// The first one has the shaders to make and the files to open.
	const some = Math.max(1, Math.floor((MINUTES - 1) / 3));
	const [early, late] = [took.slice(1, 1 + some), took.slice(-some)].map(mean);
	if (MINUTES >= 3) t.check(late < 1.25 * early, "the last minutes take as long as the first ones", `${round(late)} s against ${round(early)}`);

	const part = (from, to) => samples.filter(({ share }) => share >= from && share < to);
	const parts = { start: part(0, 0.25), middle: part(0.4, 0.6), end: part(0.8, 1) };
	const names = ["heap", "bytes", "page", "card", "moduleMB", "textures", "textureMB", "buffers", "frames", "sounds", "bitmaps", "decoders"];
	for (const [name, list] of Object.entries(parts)) console.log(`       held at the ${name}: ${names.map((one) => `${one} ${round(mean(list.map((sample) => sample[one])))}`).join(", ")}`);
	const grown = (name, from = "middle") => mean(parts.end.map((one) => one[name])) - mean(parts[from].map((one) => one[name]));
	// Pictures that were sent to the card stay there for when they come again, up to 512 MB (web/sources/README.md).
	const bounds = { heap: 4, bytes: 30, page: 60, moduleMB: 0.1, textures: isLarge ? 60 : 6, textureMB: isLarge ? 500 : 20, buffers: 6, sounds: 10, bitmaps: 2, frames: 24, decoders: 2 };
	// The program in place of the card keeps some kilobytes of each pass and each group by itself, also where nothing of ours
	// runs (card-run.mjs): that is not ours to give back. So this finds what grows by more than that, 16 KB for each picture
	// (50 in 1920 by 1080) and 40 MB beside; less than that, and what a real card keeps, it does not see.
	const ours = grown("card") - grown("textureMB") - 0.4 * total * (isLarge ? 0.05 : 0.016);
	t.check(Object.values(parts).every((list) => list.length > 1) && ours < 40 && Object.entries(bounds).every(([name, bound]) => grown(name) <= bound), "what is held does not grow from the middle to the end", `${samples.length} looks; ${names.map((name) => `${name} ${round(grown(name))}`).join(", ")}; from the start to the end: page ${round(grown("page", "start"))}, card ${round(grown("card", "start"))} MB`);
	const most = (name) => Math.max(...samples.map((one) => one[name]));
	t.check(most("decoders") <= 16, "few decoders are open at once, those of sounds among them", `${most("decoders")} at most, with ${most("frames")} pictures of ${round(most("frameMB"))} MB; the page had ${most("page")} MB at most, the program in place of the card ${most("card")}`);
	t.check(Object.values({ ...left, textureMB: 0 }).every((n) => n === 0), "nothing is left of it after", JSON.stringify(left));

	// From here on without the browser.
	await chrome.close();
	const file = path.join(scratch, "out", "ten.mp4");
	const out = (name) => path.join(scratch, name);
	const big = { maxBuffer: 1 << 28 };
	const [probed, , , times] = await Promise.all([
		run("ffprobe", ["-v", "error", "-show_entries", "format=duration,size:stream=codec_type,codec_name,width,height,start_time,duration,nb_frames", "-of", "json", file], big),
		run("ffmpeg", ["-v", "error", "-xerror", "-y", "-i", file, "-filter_complex", `[0:v]split[a][b];[a]crop=iw:2:0:ih/2,scale=${BARS}:1:flags=area,format=gray[n];[b]crop=iw:ih/5:0:ih*0.78,scale=64:8:flags=area,format=rgb24[w]`, "-map", "[n]", "-fps_mode", "passthrough", "-f", "rawvideo", out("numbers.raw"), "-map", "[w]", "-fps_mode", "passthrough", "-f", "rawvideo", out("words.raw")], big).then(({ stderr }) => t.check(!stderr, "ffmpeg reads every picture of it without a word", stderr.slice(0, 300))),
		run("ffmpeg", ["-v", "error", "-xerror", "-y", "-i", file, "-vn", "-af", "aresample=async=1:first_pts=0", "-ac", "1", "-ar", "48000", "-f", "s16le", out("sound.raw")], big).then(({ stderr }) => t.check(!stderr, "and every piece of its sound", stderr.slice(0, 300))),
		run("ffprobe", ["-v", "error", "-select_streams", "v", "-show_entries", "packet=pts_time", "-of", "csv=p=0", file], big),
	]);
	const { format, streams } = JSON.parse(probed.stdout);
	const [seen, voice] = ["video", "audio"].map((kind) => streams.find((one) => one.codec_type === kind));
	t.check(seen?.width === width && seen.height === height && Number(seen.nb_frames) === total && [format, seen, voice].every((one) => Math.abs(Number(one?.duration) - SECONDS) < 0.05), "ffprobe finds both, as long as the film", JSON.stringify({ format, streams }));
	const clock = times.stdout.trim().split(/\s+/).map((one) => parseFloat(one)).sort((a, b) => a - b);
	const off = clock.map((at, k) => Math.abs(at - k / FPS));
	t.check(clock.length === total && Math.max(...off.slice(0, 50), ...off.slice(-50)) < 0.001 && off.every((one) => one < 0.001), "each picture stands at its time", `${clock.length} pictures, the last at ${clock.at(-1)} s`);

	const numbers = fs.readFileSync(out("numbers.raw"));
	const numberAt = (k) => Array.from({ length: BARS }, (_, i) => (numbers[k * BARS + i] > 50 ? 1 << i : 0)).reduce((sum, bit) => sum + bit, 0);
	/** What may be seen: where a picture of the recording begins at that very moment, a thousandth of a second decides. */
	const wanted = (k) => {
		const i = Math.floor(k / (CUT * FPS));
		const [top, under] = RATES[i % 3];
		const at = trims[i] + (k - i * CUT * FPS) / FPS;
		return [0, 0.001, 0.002].map((more) => Math.floor(((at + more) * top) / under + 1e-6) % (1 << BARS));
	};
	const wrong = Array.from({ length: total }, (_, k) => k).filter((k) => !wanted(k).includes(numberAt(k)));
	t.check(numbers.length === total * BARS && !wrong.length, "each picture is the one the timeline has there, across all cuts", `${wrong.length} wrong of ${numbers.length / BARS}: ${wrong.slice(0, 5).map((k) => `${k} has ${numberAt(k)}, not ${wanted(k)[1]}`).join("; ")}`);
	t.check(wanted(total - 1).includes(numberAt(total - 1)), "the last picture is there", `${numberAt(total - 1)}`);
	const words = fs.readFileSync(out("words.raw"));
	const green = (k) => {
		let n = 0;
		for (let i = k * 1536; i < (k + 1) * 1536; i += 3) if (words[i + 1] > words[i] + 40) n++;
		return n;
	};
	const odd = Array.from({ length: total }, (_, k) => k).filter((k) => green(k) > 2 !== k % 54 < 45 && k < captions.length * 54);
	t.check(!odd.length, "the captions come and go with their picture, from the first to the last", `${captions.length} of them, ${odd.length} pictures wrong: ${odd.slice(0, 5).map((k) => `${k} has ${green(k)}`).join("; ")}`);

	// Where each click begins: there it is half as strong as it gets. Milliseconds from where the timeline has it.
	const raw = fs.readFileSync(out("sound.raw"));
	const samplesOf = new Int16Array(raw.buffer, raw.byteOffset, raw.length >> 1);
	const LONG = 96;
	const strength = (from, high) => {
		let [a, b] = [0, 0];
		for (let i = 0; i < LONG; i++) {
			const angle = (2 * Math.PI * high * i) / 48000;
			a += (samplesOf[from + i] ?? 0) * Math.cos(angle);
			b += (samplesOf[from + i] ?? 0) * Math.sin(angle);
		}
		return Math.hypot(a, b) / LONG;
	};
	const offOf = (at, high) => {
		const begin = Math.max(0, Math.round((at - 0.1) * 48000));
		const list = Array.from({ length: 480 }, (_, i) => strength(begin + i * 24, high));
		const top = Math.max(...list);
		return top < 300 ? null : ((begin + list.findIndex((one) => one > top / 2) * 24 + LONG / 2) / 48000 - at) * 1000;
	};
	const kinds = { "the sound of the recordings": [count * CUT, CLICK], "the voice": [SECONDS / VOICE.every, VOICE] };
	for (const [name, [many, { high, every, at }]] of Object.entries(kinds)) {
		const list = Array.from({ length: many }, (_, i) => offOf(i * every + at, high));
		const there = list.filter((one) => one !== null);
		const third = Math.max(1, Math.floor(list.length / 10));
		const middle = Math.floor((list.length - third) / 2);
		const [start, half, end] = [0, middle, list.length - third].map((from) => mean(list.slice(from, from + third).filter((one) => one !== null)));
		t.check(there.length === list.length && there.every((one) => Math.abs(one) < 1000 / FPS) && Math.abs(end - start) < 3, `${name} is where its picture is, at the start, in the middle and at the end`, `${there.length} of ${list.length} clicks; off by ${round(start, 2)}, ${round(half, 2)} and ${round(end, 2)} ms, ${round(Math.max(...there.map(Math.abs)), 2)} at most`);
	}
	const bad = said.filter((line) => /Uncaught|Unhandled|invalid/i.test(line));
	t.check(!bad.length, "nothing failed unseen", bad.slice(0, 4).join(" | "));
	if (wrong.length || odd.length) execFileSync("ffmpeg", ["-v", "error", "-y", "-ss", String((wrong[0] ?? odd[0]) / FPS), "-i", file, "-frames:v", "1", (fs.mkdirSync(out("sources"), { recursive: true }), out("sources/wrong.png"))]);
	else execFileSync("ffmpeg", ["-v", "error", "-y", "-ss", String(SECONDS / 2 + 0.3), "-i", file, "-frames:v", "1", "-vf", "scale=640:-2", (fs.mkdirSync(out("sources"), { recursive: true }), out("sources/middle.png"))]);
} catch (e) {
	t.fail(String(e?.stack ?? e).slice(0, 2000));
	console.log(said.slice(-20).join("\n"));
} finally {
	await chrome.close().catch(() => {});
	server.close();
}
console.log(t.failed ? `${t.failed} failed` : "all passed");
process.exit(t.failed ? 1 : 0);
