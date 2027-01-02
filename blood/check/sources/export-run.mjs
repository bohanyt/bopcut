// Writes films of made-up pictures and sounds in Chrome and looks at what came out: with the readers of
// `web/sources` in the page, and with ffprobe and ffmpeg where they are installed.
//
//   SCRATCH=<a folder outside the repository, with media/ from make-media.sh> PACKAGES=<node_modules> node export-run.mjs

import { spawnSync } from "node:child_process";
import path from "node:path";
import { open, port, scratch, serve, tally } from "./lib.mjs";

const t = tally();
const { server } = await serve();
const { chrome, tab, said } = await open("export.html");
const film = (c) => tab.evaluate((x) => window.check.film(x), c);
const read = (c) => tab.evaluate((x) => window.check.read(x), c);
const part = async (what, work) => {
	try {
		await work();
	} catch (e) {
		t.fail(`${what}: ${String(e?.stack ?? e).slice(0, 600)}`);
	}
};
const small = { width: 320, height: 180, fps: 30, seconds: 3 };
const db = (ratio) => 20 * Math.log10(ratio);

/** What another program says of a file, or null where it is not installed. */
function probe(name) {
	const out = spawnSync("ffprobe", ["-v", "error", "-count_frames", "-show_entries", "stream=codec_type,codec_name,nb_read_frames,color_range,color_space,duration,sample_rate,channels,width,height:format=duration", "-of", "json", path.join(scratch, "out", name)], { encoding: "utf8" });
	if (out.error || out.status !== 0) return null;
	return JSON.parse(out.stdout);
}
function level(name) {
	const out = spawnSync("ffmpeg", ["-hide_banner", "-i", path.join(scratch, "out", name), "-vn", "-af", "volumedetect", "-f", "null", "-"], { encoding: "utf8" });
	const found = /mean_volume:\s*(-?[\d.]+) dB/.exec(out.stderr ?? "");
	return found ? Number(found[1]) : null;
}

try {
	const kinds = await tab.evaluate(() => window.check.kinds({ width: 320, height: 180 }));
	t.check(!!kinds.picture, "this browser can write a film", `${kinds.picture} and ${kinds.sound}. ${kinds.notes.join(" ")}`);

	await part("a film with clicks", async () => {
		const out = await film({ ...small, sound: "clicks", to: "memory", name: "film.mp4" });
		t.check(!out.failure && out.made?.frames === 90 && out.made.isInMemory && out.isRising && out.lastShare === 1, "a film of 3 seconds is written into memory, and says how far it is", `${out.failure ?? ""} ${JSON.stringify(out.made)} ${out.ms} ms ${out.mixNotes.join(" ")}`);
		const times = Array.from({ length: 90 }, (_, i) => i / 30);
		const back = await read({ name: "film.mp4", times, sound: true, seconds: 3 });
		const wrong = back.frames.numbers.filter((n, i) => n !== i).length;
		t.check(wrong === 0 && back.frames.size?.join("x") === "320x180" && Math.abs(back.frames.info.seconds - 3) < 0.02, "read again, each of its 90 frames is the one that was drawn for its time", `${wrong} wrong, ${back.frames.size?.join("x")}, ${back.frames.info.seconds} s ${back.frames.notes.join(" ")}`);
		// The click at the very start is lost in a compressed sound; the others say where the sound lies in time.
		const later = back.sound.clicks.filter((at) => at > 4800);
		const off = later.map((at, i) => at - 24000 * (i + 1));
		t.check(later.length === 5 && off.every((n) => Math.abs(n) <= 96) && Math.abs(back.sound.info.seconds - 3) < 0.07, "its sound lies where the mix had it, within 2 milliseconds, and is as long as the picture", `clicks ${off.join(" ")} samples off, ${back.sound.info.seconds.toFixed(4)} s of sound, ${JSON.stringify(back.sound.info)} ${back.sound.notes.join(" ")}`);
		const told = probe("film.mp4");
		if (!told) t.ok("no ffprobe here: the file is not looked at by another program");
		else {
			const picture = told.streams.find((s) => s.codec_type === "video");
			const sound = told.streams.find((s) => s.codec_type === "audio");
			t.check(Number(picture?.nb_read_frames) === 90 && Math.abs(Number(told.format.duration) - 3) < 0.05 && !!sound && Math.abs(Number(sound.duration) - 3) < 0.07, "another program reads 90 frames and 3 seconds of picture and sound", JSON.stringify(told));
			t.check(picture?.color_range === "tv" && picture.color_space === "bt709", "its light goes from 16 to 235 and its colours are those of an HD video, as every player expects", `${picture?.color_range}, ${picture?.color_space}`);
		}
	});

	await part("a film with a tone, into a stream", async () => {
		const out = await film({ ...small, sound: "tone", to: "stream", name: "tone.mp4" });
		t.check(!out.failure && out.stream.isClosed && !out.stream.isGivenUp && out.made.size === out.stream.size && !out.made.isInMemory, "written into a stream, the stream is closed at the end", `${out.failure ?? ""} ${JSON.stringify(out.stream)} ${JSON.stringify(out.made)} ${out.ms} ms`);
		const back = await read({ name: "tone.mp4", times: [0, 1, 2.9], sound: true, seconds: 3 });
		const want = db(0.125 / Math.SQRT2);
		t.check(back.frames.numbers.join(" ") === "0 30 87" && Math.abs(db(back.sound.rms) - want) < 0.5, "the tone in it is as loud as the mix made it", `${db(back.sound.rms).toFixed(2)} dB of full level, the mix has ${want.toFixed(2)}; frames ${back.frames.numbers.join(" ")}`);
		const heard = level("tone.mp4");
		if (heard === null) t.ok("no ffmpeg here: the loudness is not measured by another program");
		else t.check(Math.abs(heard - want) < 0.6, "another program measures the same loudness", `${heard} dB, the mix has ${want.toFixed(2)}`);
	});

	await part("stopped", async () => {
		const stream = await film({ ...small, sound: "tone", to: "stream", name: "stopped.mp4", stopAt: 30 });
		t.check(stream.failure?.startsWith("AbortError") && !stream.made && stream.stream.isGivenUp && !stream.stream.isClosed, "stopped in the middle, the stream is given up and never closed", `${stream.failure} ${JSON.stringify(stream.stream)}`);
		const memory = await film({ ...small, sound: "tone", to: "memory", name: "stopped2.mp4", stopAt: 30 });
		t.check(memory.failure?.startsWith("AbortError") && !memory.made, "stopped in the middle, nothing comes back from memory", String(memory.failure));
		const broke = await film({ ...small, sound: "tone", to: "stream", name: "broke.mp4", breakAt: 40 });
		t.check(broke.failure === "Error: the drawing broke" && !broke.made && broke.stream.isGivenUp && !broke.stream.isClosed, "a frame that cannot be drawn ends the export with its reason, and the stream is given up", `${broke.failure} ${JSON.stringify(broke.stream)}`);
	});

	await part("files", async () => {
		const first = await film({ ...small, sound: "tone", to: "disk", name: "disk.mp4" });
		t.check(!first.failure && first.disk?.size === first.made?.size && first.made.size > 10000, "written into a file, the file is there when it is done", `${first.failure ?? ""} ${JSON.stringify(first.disk)} ${JSON.stringify(first.made)}`);
		const again = await film({ ...small, sound: "tone", to: "disk", name: "disk.mp4", stopAt: 30 });
		t.check(again.failure?.startsWith("AbortError") && again.disk?.size === first.disk?.size, "an export over a file that is stopped leaves the file as it was", `${again.failure} ${JSON.stringify(again.disk)}`);
		const gone = await film({ ...small, sound: "tone", to: "disk", name: "gone.mp4", stopAt: 30 });
		t.check(gone.failure?.startsWith("AbortError") && gone.disk === null, "an export into a new file that is stopped leaves no file", `${gone.failure} ${JSON.stringify(gone.disk)}`);
	});

	await part("odd sizes and no sound", async () => {
		const out = await film({ width: 321, height: 181, fps: 25, seconds: 1, sound: null, to: "memory", name: "odd.mp4" });
		const back = out.made ? await read({ name: "odd.mp4", times: [0, 0.96], sound: false }) : null;
		t.check(!out.failure && out.made.sound === null && out.made.frames === 25 && back.frames.size?.join("x") === "322x182" && back.frames.numbers.join(" ") === "0 24" && out.made.notes.some((n) => n.includes("even number")), "an odd size is made even and that is said; a film without sound has none", `${out.failure ?? ""} ${JSON.stringify(out.made)} ${JSON.stringify(back?.frames)}`);
		const told = out.made ? probe("odd.mp4") : null;
		if (told) t.check(told.streams.length === 1 && Number(told.streams[0].nb_read_frames) === 25, "another program finds 25 frames and no sound in it", JSON.stringify(told));
	});

	await part("a page that goes away", async () => {
		// The page is closed while it writes: what is in the file afterwards is asked from a new page.
		tab.evaluate((x) => void window.check.film(x), { ...small, seconds: 6, sound: "tone", to: "disk", name: "crash.mp4", slow: 25, limit: 60 }).catch(() => {});
		await new Promise((done) => setTimeout(done, 1500));
		await tab.close();
		const next = await chrome.newPage();
		await next.goto(`http://127.0.0.1:${port}/check/sources/export.html`);
		await next.waitForFunction(() => window.check?.ready, null, { timeout: 60000 });
		const left = await next.evaluate(() => window.check.disk("crash.mp4"));
		t.check(left === null || left.size === 0, "a page that is closed in the middle of an export leaves no half film", JSON.stringify(left));
	});
} catch (e) {
	t.fail(String(e?.stack ?? e).slice(0, 2000));
	console.log(said.slice(-20).join("\n"));
} finally {
	await chrome.close();
	server.close();
}
console.log(t.failed ? `${t.failed} failed` : "all passed");
process.exit(t.failed ? 1 : 0);
