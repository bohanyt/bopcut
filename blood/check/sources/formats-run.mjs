// A film as each kind of file `Show.export` can write: read again by the browser and by ffmpeg, which also measures how
// loud it is.
//
//   SCRATCH=<a folder outside the repository, with media/ from make-media.sh and core.wasm> node formats-run.mjs

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Gif } from "../../web/sources/gif-write.js";
import { Ceiling } from "../../web/sources/level.js";
import { Loudness } from "../../web/sound/loudness.js";
import { open, scratch, serve, tally } from "./lib.mjs";
import { files, project, sound, T } from "./projects.mjs";

const t = tally();
const RATE = 48000;
const out = (name) => path.join(scratch, "out", name);
fs.mkdirSync(path.join(scratch, "out"), { recursive: true });
const n = (x, digits = 2) => Number(x.toFixed(digits));
const run = (tool, args) => {
	const done = spawnSync(tool, args, { maxBuffer: 1 << 28 });
	if (done.error) throw done.error;
	return { text: String(done.stderr), bytes: done.stdout, code: done.status };
};
const probe = (name) => JSON.parse(run("ffprobe", ["-v", "error", "-count_frames", "-show_streams", "-show_format", "-of", "json", out(name)]).bytes);
/** What ffmpeg's own meter says: `[LUFS, the true peak in dB]`. */
function heard(name) {
	const { text } = run("ffmpeg", ["-hide_banner", "-nostats", "-i", out(name), "-vn", "-af", "ebur128=peak=true:framelog=quiet", "-f", "null", "-"]);
	const summary = text.slice(text.lastIndexOf("Summary:"));
	return [Number(/I:\s*(-?[\d.]+) LUFS/.exec(summary)?.[1]), Number(/Peak:\s*(-?[\d.]+|-inf) dBFS/.exec(summary)?.[1])];
}
let seed = 7;
const any = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32;

// The limiter alone, on what is hard for it.
{
	const signals = {
		"a loud tone": (i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / RATE),
		"a tone whose tops lie between the samples": (i) => 0.9 * Math.sin((Math.PI / 2) * i + Math.PI / 4),
		"bursts of noise": (i) => (i % 24000 < 4000 ? 0.95 : 0.05) * (2 * any() - 1),
		"a click right at the start and others": (i) => (i % 12000 === 50 ? 1 : 0.05 * Math.sin(i / 20)),
	};
	const count = 5 * RATE;
	for (const [name, signal] of Object.entries(signals)) {
		const given = Float32Array.from({ length: count }, (_, i) => signal(i));
		const made = [RATE, 7001].map((step) => {
			const limiter = new Ceiling(RATE, 2.5, 10 ** (-1 / 20));
			const parts = [];
			for (let at = 0; at < count; at += step) parts.push(limiter.push(given.subarray(at, at + step), given.subarray(at, at + step))[0]);
			parts.push(limiter.end()[0]);
			return Float32Array.from(parts.flatMap((part) => [...part]));
		});
		const meter = new Loudness(RATE);
		meter.add(made[0]);
		const { peak } = meter.result();
		let apart = 0;
		for (let i = 0; i < count; i++) apart = Math.max(apart, Math.abs(made[0][i] - made[1][i]));
		t.check(made[0].length === count && peak <= -1 && peak > -1.4 && apart < 1e-5, `the limiter keeps ${name} under its ceiling, however it is cut into pieces`, `${n(peak)} dB for -1, ${made[0].length - count} samples more, ${apart.toExponential(0)} apart`);
	}
}

// The packing alone: noise fills its list of words again and again, and ffmpeg has to read the same pictures.
{
	const [width, height] = [317, 211];
	const pictures = Array.from({ length: 4 }, (_, k) => {
		const data = new Uint8ClampedArray(width * height * 4).fill(255);
		for (let y = 0, i = 0; y < height; y++)
			for (let x = 0; x < width; x++, i += 4) {
				const isNoise = y > 100 && x > 40 * k;
				data[i] = isNoise ? 255 * any() : (255 * x) / width;
				data[i + 1] = isNoise ? 255 * any() : (255 * y) / height;
				data[i + 2] = isNoise ? 255 * any() : 60 * k;
			}
		return data;
	});
	for (const [colors, least] of [["smaller", 23], ["better", 24]]) {
		const gif = new Gif({ width, height, colors, loop: true });
		if (colors === "smaller") for (const one of pictures) gif.look(one);
		const began = performance.now();
		fs.writeFileSync(out(`noise-${colors}.gif`), Buffer.concat([...pictures.map((one) => gif.add(one, 10)), gif.end()]));
		const ms = (performance.now() - began) / pictures.length;
		const { bytes, text } = run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-i", out(`noise-${colors}.gif`), "-f", "rawvideo", "-pix_fmt", "rgb24", "-fps_mode", "passthrough", "-"]);
		const alike = pictures.map((one, k) => {
			let sum = 0;
			for (let i = 0; i < width * height; i++) for (let c = 0; c < 3; c++) sum += (one[i * 4 + c] - (bytes[(k * width * height + i) * 3 + c] ?? 999)) ** 2;
			return 10 * Math.log10((255 * 255 * 3 * width * height) / sum);
		});
		t.check(bytes.length === width * height * 3 * pictures.length && !text && Math.min(...alike) > least, `another program reads the pictures of noise and slopes, "${colors}"`, `${alike.map((x) => n(x, 1)).join(", ")} dB, ${n(ms, 1)} ms a picture ${text}`);
	}
}

const { server } = await serve();
const { chrome, tab, said } = await open("formats.html", { gpu: true });
const ask = (call, x) => tab.evaluate(([call, x]) => window.check[call](x), [call, x]);
const part = async (what, work) => {
	try {
		await work();
	} catch (e) {
		t.fail(`${what}: ${String(e?.stack ?? e).slice(0, 800)}`);
	}
};
const clip = (id, name, seconds, long, params = {}) => ({ type: "audio", sourceType: "upload", id, name: id, mediaId: name, startTime: 0, duration: seconds * T, trimStart: 0, trimEnd: (long - seconds) * T, sourceDuration: long * T, params: { ...sound, ...params } });
const track = (id, element) => ({ id, name: id, type: "audio", muted: false, elements: [element] });
try {
	const formats = await tab.evaluate(() => window.check.formats);
	t.check(formats.join() === "mp4,webm,wav,gif", "it says what it can write", formats.join(", "));
	await ask("open", { text: project(), files: [...files, { id: "clicks.wav" }] });

	await part("wav", async () => {
		const { made, failure, isRising, last } = await ask("write", { as: "wav", name: "part.wav", from: 0.25, to: 2.1 });
		const bytes = fs.readFileSync(out("part.wav"));
		const samples = Math.round(1.85 * RATE);
		let most = 0;
		for (let i = 0; i < samples; i++) for (const side of [0, 2]) most = Math.max(most, Math.abs(bytes.readInt16LE(44 + i * 4 + side) - 32767 * 0.125 * Math.sin((2 * Math.PI * 440 * (i + 12000)) / RATE)));
		t.check(!failure && bytes.length === 44 + samples * 4 && isRising && last === 1 && most < 3, "a part of the sound alone is a WAV as long as the part to the sample, and each of its samples is the mix's", `${failure ?? ""} ${bytes.length - 44} bytes for ${samples} samples, ${n(most)} steps of 32768 off, ${JSON.stringify(made)}`);
		const [stream] = probe("part.wav").streams;
		t.check(stream.codec_name === "pcm_s16le" && stream.channels === 2 && Number(stream.sample_rate) === RATE && Number(stream.duration_ts) === samples, "another program reads the same length", `${stream.codec_name}, ${stream.duration_ts} samples`);
	});

	await part("gif", async () => {
		const size = { width: 320, height: 180 };
		const sizes = {};
		for (const [colors, loop, least] of [["smaller", true, 30], ["better", false, 30]]) {
			const name = `film-${colors}.gif`;
			const { made, failure, isRising, ms } = await ask("write", { as: "gif", name, ...size, colors, loop, into: colors === "better" ? "stream" : "memory" });
			t.check(!failure && isRising && made.frames === 90 && made.sound === null, `a GIF is written, "${colors}"`, `${failure ?? ""} ${n(made?.size / 1e3, 0)} KB in ${n(ms / 1000, 1)} s ${JSON.stringify(made?.notes)}`);
			sizes[colors] = made?.size;
			const back = await ask("gif", { name, ...size });
			// Half of a second of 30 pictures a second stands for 3 hundredths, a third of them for 4.
			t.check(Math.abs(back.seconds - 3) < 0.001 && back.times.every((time) => time >= 3) && back.least > least, "each of its pictures is the film's, for its time", `${back.pictures} pictures in ${n(back.seconds)} s, at least ${n(back.least, 1)} dB alike from afar, ${n(back.mean, 1)} in the mean`);
			t.check(loop ? back.again === Infinity || back.again === null : back.again === 0, loop ? "it begins again at its end" : "it stops at its end", String(back.again));
			const told = run("ffmpeg", ["-hide_banner", "-v", "warning", "-i", out(name), "-f", "null", "-"]);
			t.check(told.code === 0 && !told.text.trim(), "another program reads it without a word", told.text.slice(0, 300));
		}
		const fast = await ask("write", { as: "gif", name: "fast.gif", ...size, fps: 60, to: 0.5 });
		t.check(fast.made?.frames === 15 && fast.made.notes.length === 1 && /30 pictures a second, not 60/.test(fast.made.notes[0].problem), "a film of 60 pictures a second is a GIF of 30, and that is said", JSON.stringify(fast.made?.notes ?? fast.failure));
	});

	await part("webm", async () => {
		const { made, failure } = await ask("write", { as: "webm", name: "film.webm", into: "stream" });
		const { streams } = failure ? { streams: [] } : probe("film.webm");
		const [picture, voice] = ["video", "audio"].map((kind) => streams.find((one) => one.codec_type === kind));
		t.check(!failure && /webm/.test(made.type) && Number(picture?.nb_read_frames) === 90 && picture.width === 640 && voice?.codec_name === "opus", "a WebM has all pictures and the sound", `${failure ?? ""} ${made?.type}, ${picture?.nb_read_frames} pictures of ${picture?.codec_name}, ${voice?.codec_name}, ${JSON.stringify(made?.notes)}`);
	});

	await part("gently", async () => {
		for (const as of ["webm", "wav"]) {
			const plain = await ask("write", { as, name: `plain-${as}.${as}` });
			const { made, failure, isRising, ms } = await ask("write", { as, name: `gently.${as}`, gently: true });
			const share = made?.times.breaks / ms;
			// A short sound is written faster than a stretch of work ends, and needs no break.
			const least = plain.ms > 500 ? 0.2 : -1;
			t.check(!failure && isRising && made.frames === plain.made.frames && made.bytes > 0 && share > least && share < 0.56 && plain.made.times.breaks === undefined, `a ${as} that leaves the computer usable has breaks, up to as long as the work`, `${failure ?? ""} ${n(share * 100, 0)} % of ${n(ms / 1000, 1)} s, ${n(plain.ms / 1000, 1)} s without`);
		}
		t.check(Number(probe("gently.webm").streams.find((one) => one.codec_type === "video")?.nb_read_frames) === 90, "and every picture is in it");
		t.check(fs.readFileSync(out("gently.wav")).equals(fs.readFileSync(out("plain-wav.wav"))), "and every sample");
	});

	await part("loudness", async () => {
		await ask("change", project({ audio: [track("t3", clip("tone", "long.wav", 3, 70))] }));
		const tone = await ask("write", { as: "wav", name: "tone.wav", loudness: -14, ceiling: -1 });
		let [lufs, peak] = heard("tone.wav");
		t.check(Math.abs(lufs + 14) < 0.15 && Math.abs(tone.made?.level?.lufs + 14) < 0.05 && !tone.made.notes.length, "a WAV is as loud as it was asked for", `${tone.failure ?? ""} ${lufs} LUFS by another program, ${JSON.stringify(tone.made?.level)}`);
		const film = await ask("write", { as: "mp4", name: "loud.mp4", loudness: -16, ceiling: -1 });
		[lufs, peak] = heard("loud.mp4");
		t.check(!film.failure && film.isRising && Math.abs(lufs + 16) < 0.3, "so is the sound of a film", `${film.failure ?? ""} ${lufs} LUFS, ${peak} dB; ${JSON.stringify(film.made?.level)}`);
		// Clicks of 0.8 over a quiet tone: as loud as asked, they would go far over the ceiling.
		await ask("change", project({ audio: [track("t3", clip("tone", "long.wav", 3, 70, { volume: -8 })), track("t4", clip("clicks", "clicks.wav", 3, 4))] }));
		const plain = await ask("write", { as: "wav", name: "plain.wav" });
		const hard = await ask("write", { as: "wav", name: "hard.wav", loudness: -14, ceiling: -1.5 });
		[lufs, peak] = heard("hard.wav");
		const before = heard("plain.wav");
		t.check(!hard.failure && peak <= -1.4 && lufs > before[0] + 4 && hard.made.notes.some((one) => /^The sound is -1\d\.\d LUFS loud, not -14/.test(one.problem)) && plain.made.level === null, "where clicks stand far above the rest, a limiter keeps them under the ceiling, and it says how loud it came out", `${before.join(" LUFS, ")} dB become ${lufs} LUFS, ${peak} dB; ${JSON.stringify(hard.made?.level)}`);
		const only = await ask("write", { as: "wav", name: "only.wav", ceiling: -6 });
		[lufs, peak] = heard("only.wav");
		t.check(!only.failure && peak <= -5.9 && Math.abs(lufs - before[0]) < 3, "a ceiling alone changes only what goes over it", `${lufs} LUFS, ${peak} dB; ${JSON.stringify(only.made?.level)}`);
		// Two of them at +12 dB add up to six times what a file holds.
		await ask("change", project({ audio: ["t3", "t4"].map((name) => track(name, clip(`clicks-${name}`, "clicks.wav", 3, 4, { volume: 12 }))) }));
		const over = await ask("write", { as: "wav", name: "over.wav" });
		const samples = fs.readFileSync(out("over.wav")).subarray(44);
		const cutOff = Array.from({ length: samples.length / 2 }, (_, i) => Math.abs(samples.readInt16LE(i * 2))).filter((x) => x >= 32760).length;
		t.check(!over.failure && cutOff === 0 && heard("over.wav")[1] > -0.6, "sounds that add up to too much are held under the top, not cut off there", `${over.failure ?? ""} ${cutOff} samples at the top, ${heard("over.wav")[1]} dB`);
		await ask("change", project({ audio: [] }));
		const silent = await ask("write", { as: "wav", name: "silent.wav", loudness: -14 });
		t.check(!silent.failure && silent.made.level === null && fs.readFileSync(out("silent.wav")).subarray(44).every((x) => x === 0), "silence stays silent", `${silent.failure ?? ""} ${JSON.stringify(silent.made?.level)}`);
	});

	await part("stopped and refused", async () => {
		await ask("change", project());
		for (const as of formats) {
			const { made, failure, isClosed, isGivenUp } = await ask("write", { as, name: `stopped.${as}`, into: "stream", stopAt: 0.3, width: 320, height: 180, loudness: -14 });
			t.check(!made && failure?.startsWith("AbortError") && !isClosed && isGivenUp, `stopped, the stream of a ${as} is given up and never closed`, `${failure}, ${isGivenUp}`);
		}
		const bad = [];
		for (const how of [{ as: "avi" }, { as: "gif", colors: "best" }, { as: "wav", loudness: "loud" }, { as: "wav", loudness: 5 }, { as: "wav", loudness: -14, ceiling: 3 }]) bad.push((await ask("write", { name: "bad", ...how })).failure);
		t.check(bad.every((failure) => failure && !failure.startsWith("TypeError")), "what makes no sense is refused in a sentence", bad.join(" | "));
	});
	const bad = said.filter((line) => /Uncaught|Unhandled|invalid/i.test(line));
	t.check(!bad.length, "nothing failed unseen", bad.slice(0, 4).join(" | "));
} catch (e) {
	t.fail(String(e?.stack ?? e).slice(0, 1500));
	console.log(said.slice(-10).join("\n"));
} finally {
	await chrome.close();
	server.close();
}
console.log(t.failed ? `${t.failed} failed` : "all passed");
process.exit(t.failed ? 1 : 0);
