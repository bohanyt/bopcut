// Whether the sound of a written film lies where its picture is for other programs too. A browser that packs AAC puts some
// silence before it and says nothing of that in the file; Chrome on Linux has no AAC, so the film is written on a Windows
// and a Mac, and ffmpeg reads it on another computer.
//
//   SCRATCH=<a folder outside the repository> node sync-run.mjs make     writes SCRATCH/out/sync.mp4
//   SCRATCH=<the same> node sync-run.mjs hear FILE...                   needs ffmpeg and ffprobe

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { open, scratch, serve, tally } from "./lib.mjs";

const [does, ...files] = process.argv.slice(2);
const SECONDS = 3;
const RATE = 48000;
/** A picture is this many milliseconds. */
const PICTURE = 1000 / 30;
const t = tally();

/** The clicks of make-media.sh, without ffmpeg: two thousandths of a second at each half second. */
function clicks() {
	const count = 4 * RATE;
	const out = Buffer.alloc(44 + count * 2);
	out.write("RIFF", 0);
	out.writeUInt32LE(36 + count * 2, 4);
	out.write("WAVEfmt ", 8);
	[[16, 4, 16], [1, 2, 20], [1, 2, 22], [RATE, 4, 24], [RATE * 2, 4, 28], [2, 2, 32], [16, 2, 34]].forEach(([value, bytes, at]) => out.writeUIntLE(value, at, bytes));
	out.write("data", 36);
	out.writeUInt32LE(count * 2, 40);
	for (let i = 0; i < count; i++) out.writeInt16LE(i % (RATE / 2) < 96 ? 26000 : 0, 44 + i * 2);
	return out;
}
/** Milliseconds each click but the first lies off, in samples of a film. */
const offs = (samples) =>
	Array.from({ length: SECONDS * 2 - 1 }, (_, i) => {
		const at = ((i + 1) * RATE) / 2;
		const from = Math.max(0, at - RATE / 10);
		let top = from;
		for (let k = from; k < at + RATE / 10; k++) if (Math.abs(samples[k] ?? 0) > Math.abs(samples[top] ?? 0)) top = k;
		const loud = Math.abs(samples[top] ?? 0) / 2;
		let first = from;
		while (Math.abs(samples[first] ?? 0) < loud) first++;
		return ((first - at) * 1000) / RATE;
	});
/** How loud the click at the very start is beside the others, and where: its first packet has none before it to lean on. */
const firstOf = (samples) => {
	const loudest = (from, to) => {
		let top = from;
		for (let k = from; k < to; k++) if (Math.abs(samples[k] ?? 0) > Math.abs(samples[top] ?? 0)) top = k;
		return top;
	};
	const top = loudest(0, RATE / 20);
	const usual = Math.abs(samples[loudest(RATE / 2 - RATE / 20, RATE / 2 + RATE / 20)]);
	return { share: Math.abs(samples[top] ?? 0) / usual, ms: (top * 1000) / RATE };
};
const told = (list) => list.map((one) => one.toFixed(1)).join(" ");

if (does === "make") {
	fs.mkdirSync(path.join(scratch, "media"), { recursive: true });
	fs.writeFileSync(path.join(scratch, "media", "clicks.wav"), clicks());
	const { server } = await serve();
	const { chrome, tab, said } = await open("export.html");
	try {
		const out = await tab.evaluate((x) => window.check.film(x), { width: 320, height: 180, fps: 30, seconds: SECONDS, sound: "clicks", to: "memory", name: "sync.mp4" });
		t.check(!out.failure && out.made.frames === SECONDS * 30 && !!out.made.sound, "a film with clicks is written", `${out.failure ?? ""} ${JSON.stringify(out.made)}`);
		const back = await tab.evaluate((x) => window.check.read(x), { name: "sync.mp4", times: [0, 1, 2.9], sound: true, seconds: SECONDS });
		const off = back.sound.clicks.filter((at) => at > 4800).map((at, i) => ((at - 24000 * (i + 1)) * 1000) / RATE);
		t.check(off.length === 5 && off.every((one) => Math.abs(one) < PICTURE) && back.frames.numbers.join(" ") === "0 30 87", "this browser finds its sound where its picture is", `off by ${told(off)} ms`);
	} catch (e) {
		t.fail(String(e?.stack ?? e).slice(0, 1500));
		console.log(said.slice(-10).join("\n"));
	} finally {
		await chrome.close();
		server.close();
	}
} else {
	const firsts = [];
	for (const file of files) {
		const { streams } = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name,start_time,duration,initial_padding", "-of", "json", file]));
		const raw = execFileSync("ffmpeg", ["-v", "error", "-i", file, "-vn", "-af", "aresample=async=1:first_pts=0", "-ac", "1", "-ar", String(RATE), "-f", "f32le", "-"], { maxBuffer: 1 << 26 });
		const samples = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
		const off = offs(samples);
		const first = firstOf(samples);
		firsts.push(first.share);
		console.log(`       ${path.basename(path.dirname(file))}: the click at the very start is ${(100 * first.share).toFixed(0)} % as loud as the others, ${first.ms.toFixed(1)} ms in`);
		t.check(off.every((one) => Math.abs(one) < 10), `${path.basename(path.dirname(file))}: ffmpeg finds the sound where the picture is, to a hundredth of a second`, `off by ${told(off)} ms; ${JSON.stringify(streams)}`);
	}
	// A packed sound comes in over its first packet, 21 ms, as that has none before it to lean on: of a click on the very first
	// picture nothing is left, on Windows either. What is asked is that a Mac loses no more.
	t.check(Math.max(...firsts) - Math.min(...firsts) < 0.1, "the very start is the same whichever computer wrote it");
}
console.log(t.failed ? `${t.failed} failed` : "all passed");
process.exit(t.failed ? 1 : 0);
