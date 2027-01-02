// The footage of a long film, made up: node media.mjs FOLDER [MINUTES]
//   host.mp4    a camera: 320x180, a key frame every 10 seconds, frames that come a little early or late and some
//               that are missing, as a phone writes them. Its sound is 0.4 s longer than its picture
//   guest.mp4   another camera on the same talk, started 3.7 s later. Its sound is 0.3 s shorter than its picture
//   host.m4a, guest.m4a   the two microphones, 1.3 s longer than the talk; the second one started 1.25 s late
//   words.json  the words of the talk, `[{ text, start, end }]` in seconds of host.mp4
// Every picture of a camera says in black and white squares which frame of 30 a second it is, and every 10 seconds
// of the talk there is a beep of 50 ms: picture and sound can be compared to one picture anywhere.
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const [W, H, FPS, BITS, BOX] = [320, 180, 30, 20, 16];
export const RATE = 48000;
/** When the camera wrote frame `n`, in seconds: some milliseconds from where it belongs. */
export const wroteAt = (n) => Math.round((n / FPS) * 1000 + (n % 7)) / 1000;
/** A picture the camera lost. */
export const isLost = (n) => n % 97 === 50 || n % 1000 === 700 || n % 1000 === 701;

const random = (seed) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;

/** The words of a talk this long. Every eighth or so is followed by a pause. */
export function wordsOf(seconds) {
	const next = random(11);
	const names = "so we went there and it was good but then they said the film is long because nobody cut it right".split(" ");
	const words = [];
	for (let at = 0.6; at < seconds - 1; ) {
		const long = 0.14 + next() * 0.3;
		words.push({ text: words.length % 500 === 250 ? `marker${Math.floor(words.length / 500)}` : names[Math.floor(next() * names.length)], start: +at.toFixed(3), end: +(at + long).toFixed(3) });
		at += long + 0.05 + (next() < 0.125 ? 0.7 + next() * 1.2 : 0);
	}
	return words;
}

/** One second of the talk as loudness -1 to 1: each word is a burst with its own pitch. */
function voice(words) {
	let first = 0;
	return (second) => {
		const out = new Float32Array(RATE);
		while (first < words.length && words[first].end < second) first++;
		for (let i = first; i < words.length && words[i].start < second + 1; i++) {
			const { start, end } = words[i];
			const pitch = 140 + ((i * 7919) % 400);
			const [from, to] = [Math.max(0, Math.ceil((start - second) * RATE)), Math.min(RATE, Math.floor((end - second) * RATE))];
			for (let n = from; n < to; n++) {
				const t = second + n / RATE - start;
				out[n] += 0.35 * Math.sin((Math.PI * t) / (end - start)) * (Math.sin(t * pitch * 2 * Math.PI) + 0.4 * Math.sin(t * pitch * 5.3 * Math.PI));
			}
		}
		if (second % 10 === 0) for (let n = 0; n < 0.05 * RATE; n++) out[n] = 0.8 * Math.sin((n / RATE) * 3000 * 2 * Math.PI);
		return out;
	};
}

const ffmpeg = (args, pipes) => spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { stdio: pipes });
const ends = async (run) => {
	const [code] = await once(run, "close");
	if (code) throw Error(`ffmpeg ended with ${code}`);
};

/** The talk as one or more files at once: each `{ file, late, long }`, heard from second `late` of it on for `long` seconds. */
async function sounds(words, seconds, files) {
	const runs = files.map(({ file }) => ffmpeg(["-f", "f32le", "-ar", RATE, "-ac", "1", "-i", "pipe:0", "-c:a", "aac", "-b:a", "48k", file], ["pipe", "inherit", "inherit"]));
	const say = voice(words);
	for (let second = 0; second < seconds + 10; second++) {
		const heard = say(second);
		for (const [i, { late, long }] of files.entries()) {
			const [from, to] = [late - second, late + long - second].map((at) => Math.round(Math.min(1, Math.max(0, at)) * RATE));
			if (to > from && !runs[i].stdin.write(Buffer.from(heard.buffer.slice(from * 4, to * 4)))) await once(runs[i].stdin, "drain");
		}
	}
	for (const run of runs) run.stdin.end();
	await Promise.all(runs.map(ends));
}

/** The pictures of a camera: frames `from` on for `count`, without those it lost. */
async function pictures(file, from, count, grey) {
	const lost = `not(eq(mod(n,97),50)+eq(mod(n,1000),700)+eq(mod(n,1000),701))`;
	const run = ffmpeg(["-f", "rawvideo", "-pix_fmt", "yuv420p", "-s", `${W}x${H}`, "-r", FPS, "-i", "pipe:0", "-vf", `settb=1/1000,setpts='round(N*1000/${FPS})+mod(N,7)',select='${lost}'`, "-fps_mode", "passthrough", "-enc_time_base", "1/1000", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "30", "-g", "300", "-keyint_min", "300", "-sc_threshold", "0", "-threads", "2", "-video_track_timescale", "90000", file], ["pipe", "inherit", "inherit"]);
	for (let n = 0; n < count; n++) {
		const frame = Buffer.alloc((W * H * 3) / 2, 128);
		frame.fill(grey, 0, W * H);
		for (let bit = 0; bit < BITS; bit++) for (let y = 0; y < BOX; y++) frame.fill(((n + from) >> bit) & 1 ? 235 : 16, y * W + bit * BOX, y * W + (bit + 1) * BOX);
		// A thing that goes across, so that pictures differ where a person looks.
		const x = (n * 2) % (W - 30);
		for (let y = 90; y < 130; y++) frame.fill(200, y * W + x, y * W + x + 30);
		if (!run.stdin.write(frame)) await once(run.stdin, "drain");
	}
	run.stdin.end();
	await ends(run);
}

export async function footage(folder, seconds) {
	fs.mkdirSync(folder, { recursive: true });
	const at = (name) => path.join(folder, name);
	const words = wordsOf(seconds);
	fs.writeFileSync(at("words.json"), JSON.stringify(words));
	const late = 3.7;
	await Promise.all([
		sounds(words, seconds, [
			{ file: at("host-sound.m4a"), late: 0, long: seconds + 0.4 },
			{ file: at("guest-sound.m4a"), late, long: seconds - late - 0.3 },
			{ file: at("host.m4a"), late: 0, long: seconds + 1.3 },
			{ file: at("guest.m4a"), late: 1.25, long: seconds + 1.3 },
		]),
		pictures(at("host-picture.mp4"), 0, seconds * FPS, 70),
		pictures(at("guest-picture.mp4"), late * FPS, Math.round((seconds - late) * FPS), 150),
	]);
	for (const name of ["host", "guest"]) {
		await ends(ffmpeg(["-i", at(`${name}-picture.mp4`), "-i", at(`${name}-sound.m4a`), "-map", "0:v", "-map", "1:a", "-c", "copy", at(`${name}.mp4`)], ["ignore", "inherit", "inherit"]));
		fs.rmSync(at(`${name}-picture.mp4`));
		fs.rmSync(at(`${name}-sound.m4a`));
	}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const [folder, minutes = "120"] = process.argv.slice(2);
	if (!folder) throw Error("node media.mjs FOLDER [MINUTES]");
	await footage(folder, Number(minutes) * 60);
}
