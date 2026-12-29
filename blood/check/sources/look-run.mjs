// Finished files looked through: with faults that were made on purpose, and films whose black, still and silent
// stretches were meant so. A fault is made by writing one film and looking at the file beside another one.
//
//   SCRATCH=<a folder outside the repository, with media/ from make-media.sh and core.wasm> node look-run.mjs

import { open, serve, tally } from "./lib.mjs";
import { files, place, project, sound, T, text, video } from "./projects.mjs";

const t = tally();
const { server } = await serve();
const { chrome, tab, said } = await open("formats.html", { gpu: true });
const ask = (call, x) => tab.evaluate(([call, x]) => window.check[call](x), [call, x]);
const audio = (id, name, start, seconds, long, params = {}) => ({ type: "audio", sourceType: "upload", id, name: id, mediaId: name, startTime: start * T, duration: seconds * T, trimStart: 0, trimEnd: (long - seconds) * T, sourceDuration: long * T, params: { ...sound, ...params } });
const tracks = (...elements) => [{ id: "t3", name: "Sound", type: "audio", muted: false, elements }];
const tone = (start, seconds, params) => audio(`tone-${start}`, "long.wav", start, seconds, 70, params);
/** Eight seconds: a video that plays forth and back in pieces, a text, a tone. Each piece shows other pictures than the last. */
const pieces = (count = 4) => Array.from({ length: count }, (_, i) => video(`v${i}`, i * 2, 2, i % 2, { sourceDuration: 3 * T }));
const film = ({ main = pieces(), overlay = [], sounds = [tone(0, 8)], seconds = 8 } = {}) => project({ seconds, main, overlay: [{ id: "t2", name: "Text", type: "text", hidden: false, elements: overlay }], audio: tracks(...sounds) });
const near = (a, b, far) => Math.abs(a - b) <= far;
const told = (seen) => seen.failure ?? `${seen.lines.join(" | ") || "nothing odd"} (${seen.decoded} pictures read, ${seen.again} drawn again, ${Math.round(seen.ms)} ms)`;

let count = 0;
/** Writes one film and looks at the file beside another one. */
async function look(made, meant, how = {}, more = {}) {
	const { as = "mp4" } = how;
	const name = `look-${count++}.${as}`;
	await ask("change", made);
	const { failure } = await ask("write", { name, width: 320, height: 180, ...how });
	if (failure) throw Error(`the export fails: ${failure}`);
	await ask("change", meant);
	const { as: _, ...rest } = how;
	return { ...(await ask("look", { file: name, as, ...rest, ...more })), name };
}
const part = async (what, work) => {
	try {
		await work();
	} catch (e) {
		t.fail(`${what}: ${String(e?.stack ?? e).slice(0, 800)}`);
	}
};
const only = (seen, kind, from, to, far = 0.15) => !seen.failure && seen.found.length === 1 && seen.found[0].kind === kind && near(seen.found[0].from, from, far) && near(seen.found[0].to, to, far);

try {
	await ask("open", { text: film(), files: [...files, { id: "clicks.wav" }, { id: "still.png", width: 64, height: 32 }] });
	const whole = film();

	for (const as of ["mp4", "webm", "gif", "wav"])
		await part(`whole, ${as}`, async () => {
			const seen = await look(whole, whole, { as });
			t.check(seen.ok && seen.isRising && seen.last === 1, `a whole ${as} has nothing odd`, told(seen));
		});
	await part("loud", async () => {
		const seen = await look(whole, whole, { loudness: -30, ceiling: -20 });
		t.check(seen.ok, "nor has one that was made quieter on purpose", told(seen));
	});
	await part("a part", async () => {
		const seen = await look(whole, whole, { from: 1.5, to: 5.25 }, { far: true });
		t.check(seen.ok, "nor has a part of the film, read over its address", told(seen));
	});

	await part("black", async () => {
		const [a, b, c, d] = pieces();
		const seen = await look(film({ main: [a, b, { ...c, hidden: true }, d] }), whole);
		t.check(only(seen, "black", 4, 6), "a clip that is not in the video: black from 4 to 6 seconds", told(seen));
		const short = { ...c, duration: 1.7 * T };
		const gap = await look(film({ main: [a, b, short, d] }), whole);
		t.check(only(gap, "black", 5.7, 6), "0.3 seconds of black before a cut", told(gap));
		const later = await look(film({ main: [a, b, { ...c, hidden: true }, d] }), whole, { from: 3, to: 7 });
		t.check(only(later, "black", 4, 6), "of a part, the seconds are those of the timeline", told(later));
	});
	await part("black under a text", async () => {
		const words = [text("words", 0, 8, "THE NEWS")];
		const [a, b, c, d] = pieces();
		const seen = await look(film({ main: [a, b, { ...c, hidden: true }, d], overlay: words }), film({ overlay: words }));
		t.check(!seen.ok && seen.found.every((one) => one.from >= 3.9 && one.to <= 6.1) && seen.found.some((one) => one.kind === "frozen" || one.kind === "other"), "a clip that is missing under a text that stays", told(seen));
	});
	await part("frozen", async () => {
		const [a, b, c, d] = pieces();
		// A few hundredths of a second of the file, stretched over two seconds: two pictures.
		const slow = { ...c, trimStart: 0.6 * T, retime: { rate: 0.02, maintainPitch: false } };
		const seen = await look(film({ main: [a, b, slow, d] }), whole);
		t.check(!seen.ok && seen.found.every((one) => one.kind === "frozen" || one.kind === "other") && seen.found.some((one) => one.kind === "frozen") && near(seen.found[0].from, 4, 0.1) && near(seen.found.at(-1).to, 6, 0.4), "a picture that stands still from 4 to 6 seconds", told(seen));
	});
	await part("silence", async () => {
		const seen = await look(film({ sounds: [tone(0, 3), tone(5, 3)] }), whole);
		t.check(only(seen, "silent", 3, 5), "no sound from 3 to 5 seconds", told(seen));
		const wav = await look(film({ sounds: [tone(0, 3), tone(5, 3)] }), whole, { as: "wav" });
		t.check(only(wav, "silent", 3, 5), "the same in a WAV", told(wav));
		const none = await look(whole, whole, { sound: false }, { sound: true });
		t.check(only(none, "no-sound", 0, 8), "a file without any sound", told(none));
	});
	await part("length", async () => {
		const short = await look(whole, whole, { to: 7 }, { to: 8 });
		t.check(!short.ok && short.found.some((one) => one.kind === "short" && near(one.from, 7, 0.05)) && short.found.every((one) => ["short", "silent"].includes(one.kind)), "a second is missing at the end, of the picture and of the sound", told(short));
		const long = await look(whole, whole, { to: 8, sound: false }, { to: 7.5 });
		t.check(only(long, "long", 7.5, 8), "half a second too much", told(long));
		const gif = await look(whole, whole, { as: "gif", to: 7 }, { to: 8 });
		t.check(only(gif, "short", 7, 8), "a GIF that ends early", told(gif));
	});
	await part("ends", async () => {
		const still = (id, start, seconds, scale) => ({ type: "image", id, name: id, mediaId: "still.png", startTime: start * T, duration: seconds * T, trimStart: 0, trimEnd: 0, hidden: false, params: { ...place, "transform.scaleX": scale, "transform.scaleY": scale } });
		const [a, b, c, d] = pieces();
		const over = (elements) => project({ seconds: 8, main: [a, b, c, d], overlay: [{ id: "t4", name: "Pictures", type: "video", muted: false, hidden: false, elements }], audio: tracks(tone(0, 8)) });
		const first = await look(over([still("p", 0, 1 / 30, 8)]), whole);
		t.check(!first.ok && first.found.every((one) => one.kind === "first"), "another first picture", told(first));
		const last = await look(over([still("p", 8 - 1 / 30, 1 / 30, 8)]), whole);
		t.check(!last.ok && last.found.every((one) => one.kind === "last"), "another last picture", told(last));
	});

	await part("meant so", async () => {
		const [a, b, , d] = pieces();
		const still = { type: "image", id: "p", name: "p", mediaId: "still.png", startTime: 4 * T, duration: 2 * T, trimStart: 0, trimEnd: 0, hidden: false, params: place };
		const films = {
			"an empty stretch, and silence in it": film({ main: [a, b, d], sounds: [tone(0, 4), tone(6, 2)] }),
			"a clip that is almost not there": film({ main: [a, b, { ...d, id: "x", startTime: 4 * T, params: { ...d.params, opacity: 0.01 } }, d] }),
			"a picture that stands for two seconds": film({ main: [a, b, still, d] }),
			"a video that stands still": film({ main: [a, b, { ...d, id: "x", startTime: 4 * T, retime: { rate: 0.02, maintainPitch: false } }, d] }),
			"a fade to black and back in steps, and two pictures of black in a cut": film({ main: [a, ...[0.7, 0.4, 0.1, 0, 0.1, 0.4, 0.7].map((opacity, i) => video(`f${i}`, 2 + i * 0.2, 0.2, 0.5 + i * 0.2, { params: { ...a.params, opacity } })), video("g", 3.5, 0.5, 1), { ...d, startTime: (4 + 2 / 30) * T, duration: 2 * T }, video("h", 6 + 2 / 30, 1.9, 0)] }),
			"the same second four times": film({ main: Array.from({ length: 8 }, (_, i) => video(`r${i}`, i, 1, 0.5)) }),
			"a muted clip, and one too quiet to hear": film({ sounds: [tone(0, 2), tone(2, 2, { muted: true }), tone(4, 2, { volume: -55 }), tone(6, 2)] }),
			"no picture at all": film({ main: [], sounds: [tone(0, 8)] }),
		};
		for (const [name, one] of Object.entries(films)) {
			const seen = await look(one, one);
			t.check(seen.ok, `no alarm for ${name}`, told(seen));
		}
	});

	await part("asked for", async () => {
		const [a, b, , d] = pieces();
		const empty = film({ main: [a, b, d], sounds: [tone(0, 4), tone(6, 2)] });
		const seen = await look(empty, empty, {}, { whole: true });
		const kinds = seen.found.map((one) => one.kind).sort().join();
		t.check(kinds === "dark,quiet" && seen.found.every((one) => near(one.from, 4, 0.15) && near(one.to, 6, 0.15)), "who asks for it hears of black and silence that were meant, too", told(seen));
		t.check(seen.decoded >= 32, "and it goes through all of the film", `${seen.decoded} pictures read of 8 seconds`);
		const fine = await look(whole, whole, {}, { whole: true });
		t.check(fine.ok, "a whole film has nothing odd then either", told(fine));
		const [x, y, z, w] = pieces();
		const black = await look(film({ main: [x, y, { ...z, hidden: true }, w] }), whole, {}, { whole: true });
		t.check(only(black, "black", 4, 6), "and black that was not meant is still that", told(black));
	});

	await part("damaged", async () => {
		const name = `look-${count++}.webm`;
		await ask("change", whole);
		await ask("write", { name, as: "webm", width: 320, height: 180 });
		const half = await ask("look", { file: name, as: "webm", cut: 0.5 });
		t.check(!half.failure && !half.ok && half.found.some((one) => ["short", "damaged"].includes(one.kind)), "half a file is said to be short or damaged", told(half));
		const nothing = await ask("look", { file: name, as: "webm", cut: 0.001 });
		t.check(!nothing.failure && nothing.found.some((one) => one.kind === "damaged"), "the first bytes of a file cannot be read, and that is said", told(nothing));
		const stopped = await ask("look", { file: name, as: "webm", stopAt: 0.2 });
		t.check(stopped.failure?.startsWith("AbortError"), "it can be stopped", stopped.failure ?? told(stopped));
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
