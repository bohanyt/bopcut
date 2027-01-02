// Opens projects through the module of `reel` in Chrome and does what a page does: a moment, playing, a change
// while it plays, an export. Which frame of the video is seen is read from the bars it carries.
//
//   SCRATCH=<a folder outside the repository, with media/ from make-media.sh and core.wasm> node show-run.mjs

import { LONG, numbered, open, serve, tally } from "./lib.mjs";
import { Quality } from "../../web/sources/quality.js";
import { momentName } from "../../web/sources/frame.js";
import { files, place, project, T, text, video } from "./projects.mjs";

/** The number the picture of a second carries. */
const wanted = (time) => {
	const k = Math.floor(time * 30 + 1e-4);
	return k < 30 ? 30 + k : k < 60 ? k - 30 : Math.min(89, 30 + (k - 60) * 2);
};

/**
 * Which of the pictures `[second, , { n }]` show a moment more than two pictures of the film away. A computer that needs long
 * for one shows what was right when it began, and its decoder is asked with one picture and answers with the next: the time
 * of the last two counts too, but for what is usual.
 */
const offOf = (pictures, of = wanted) =>
	pictures.filter(([at, , { n }], i) => {
		const held = Math.max(0, at - (pictures[Math.max(0, i - 2)]?.[0] ?? at) - 2 / 30);
		for (let was = at; was >= at - held - 1e-6; was -= 1 / 60) if (Math.abs(n - of(Math.max(0, was))) <= 2) return false;
		return true;
	});

const t = tally();
numbered("fast.mp4", 60, { width: 320, height: 180 });
const { server } = await serve();
const { chrome, tab, said } = await open("show.html", { gpu: true });
/** Each thing that is asked for has two minutes, not all of a part together: a busy computer may need long for many. */
const ask = async (what, x) => {
	let clock;
	const late = new Promise((_, no) => (clock = setTimeout(no, 120000, new Error(`${what}: no answer after two minutes`))));
	return Promise.race([tab.evaluate(([w, y]) => window.check[w](y), [what, x]), late]).finally(() => clearTimeout(clock));
};
const part = async (what, work) => {
	try {
		await work();
	} catch (e) {
		t.fail(`${what}: ${String(e?.stack ?? e).slice(0, 700)}`);
	}
};
try {
	const info = await ask("open", { text: project(), files: [...files, { id: "fast.mp4", width: 320, height: 180, silent: true }] });
	t.check(info.width === 640 && info.height === 360 && info.fps === 30 && info.seconds === 3, "a project opens through the module", JSON.stringify(info));

	await part("stills", async () => {
		const times = Array.from({ length: 30 }, (_, i) => i / 10 + 1 / 60);
		const out = await ask("stills", times);
		const wrong = times.flatMap((time, i) => (out.pictures[i].n === wanted(time) ? [] : [`${time.toFixed(3)}: ${out.pictures[i].n} for ${wanted(time)}`]));
		t.check(wrong.length === 0 && out.notes.length === 0, "a still picture of 30 moments, across two cuts and a clip at twice the speed, is the exact frame", `${wrong.length} wrong ${wrong.slice(0, 6).join(", ")} ${JSON.stringify(out.notes)}`);
		const lit = times.map((time, i) => [time, out.pictures[i].green]);
		t.check(lit.every(([time, green]) => (time > 0.5 && time < 1.5 ? green > 500 : green === 0)), "the text stands in them from 0.5 to 1.5 s and at no other time", `at most ${Math.max(...lit.map(([, g]) => g))} green pixels`);
	});

	await part("moments", async () => {
		const times = [0.25, 1.75, 0.95, 1.05, 2.5, 0];
		const out = await ask("at", times);
		t.check(times.every((time, i) => out[i]?.n === wanted(time)), "the canvas shows the moment it is asked for, and the video when it has come", out.map((one, i) => `${times[i]}: ${one?.n} for ${wanted(times[i])}`).join(", "));
	});

	const told = (out) => {
		const lates = out.pictures.map(([at, , { n }]) => Math.abs(n - wanted(at)));
		const wrong = offOf(out.pictures);
		const close = 1 - wrong.length / Math.max(1, lates.length);
		// The ones that are off: when, which was seen, which was wanted.
		const off = wrong.slice(0, 5).map(([at, , { n }]) => `${at.toFixed(3)}: ${n} for ${wanted(at)}`);
		const gaps = out.pictures.slice(1).map(([at], i) => at - out.pictures[i][0]);
		return { close, off, worst: Math.max(...lates), count: lates.length, gap: Math.max(...gaps), first: out.pictures[0]?.[0] };
	};
	await part("playing", async () => {
		const out = await ask("play", { from: 0 });
		const { close, off, worst, count, gap } = told(out);
		// How many pictures a second there are is up to the computer. Each of the three clips has some, though.
		const isEach = [0, 1, 2].every((clip) => out.pictures.some(([at]) => Math.floor(at) === clip));
		t.check(close > 0.95 && isEach && out.left === 0 && out.late === 0 && !out.playing && Math.abs(out.stoppedAt - 3) < 0.01, "played to its end, the picture follows the sound across the cuts, and no clip is missing when it begins", `${(close * 100).toFixed(0)} % of ${count} pictures within 2 frames, the worst ${worst} off (${off.join(", ")}), ${out.left} without their video, longest wait ${(gap * 1000).toFixed(0)} ms, ${out.late} pieces of sound late, started in ${out.started} ms, ended at ${out.stoppedAt}`);
		const green = out.pictures.filter(([at, , { green: g }]) => (at > 0.55 && at < 1.45 ? g < 500 : (at < 0.45 || at > 1.55) && g > 0)).length;
		t.check(green === 0, "the text comes and goes at its time while it plays", `${green} pictures wrong`);
	});

	await part("begun shortly before a cut", async () => {
		const out = await ask("play", { from: 0.75, to: 1.6, enough: { after: 1, count: 6, most: 1.95 } });
		const after = out.pictures.filter(([at]) => at > 1 && at < 1.95);
		const odd = offOf(out.pictures).filter(([at]) => at > 1 && at < 1.95).map(([at, , { n }]) => `${at.toFixed(3)}: ${n} for ${wanted(at)}`);
		t.check(after.length > 0 && !odd.length, "begun shortly before a cut, the next clip shows its first frames and none of later", `${after.length} pictures after the cut, ${odd.length} wrong (${odd.slice(0, 4).join(", ")})`);
	});

	await part("a video that is late while it plays", async () => {
		const all = [...files, ...["front.mp4", "fast.mp4"].map((id) => ({ id, width: 320, height: 180, silent: true }))];
		const like = (color, wanted) => color.every((v, i) => Math.abs(v - wanted[i]) < 30);
		const [ORANGE, BLUE, BLACK] = [[255, 140, 0], [0, 90, 255], [0, 0, 0]];
		// A cut at 1 second to another file, half as high as the picture. Nothing of it is decoded before 2.4.
		// It is long, as a busy computer may draw only one picture in a second.
		const flat = { ...video("b", 1, 12, 0), mediaId: "fast.mp4", sourceDuration: (LONG / 30) * T, trimEnd: (LONG / 30 - 12) * T, params: { ...place, "transform.scaleY": 0.5 } };
		const film = { text: project({ words: null, main: [video("a", 0, 1, 1), flat], seconds: 13 }), files: all, release: 2.4, to: 2.9, points: [[0.25, 0.3], [0.75, 0.7], [0.25, 0.1]] };
		const between = (list, from, to) => list.filter(({ seconds }) => seconds >= from && seconds < to);
		const bare = await ask("late", film);
		const none = between(bare.played, 1.8, bare.released);
		t.check(none.length > 0 && none.every((one) => one.colors.every((color) => like(color, BLACK)) && one.standIns === 0), "with nothing of its file at hand it is missing", `${none.length} pictures, ${JSON.stringify(none[0])}`);
		const out = await ask("late", { ...film, small: ["rgb(255 140 0)", "rgb(0 90 255)"], written: { from: 1, to: 1.3, times: [0.02, 0.12, 0.28] } });
		const stood = between(out.played, 1.8, out.released);
		t.check(stood.length > 0 && stood.every((one) => like(one.colors[0], ORANGE) && like(one.colors[1], BLUE) && like(one.colors[2], BLACK) && one.standIns === 1), "the small picture that is nearest stands in for it, as large as the clip and in its place", `${stood.length} pictures, ${JSON.stringify(stood[0])}`);
		// By the clock of the computer, as it stays: on a busy one the sound, and the film with it, runs behind that.
		const first = out.played.findIndex(({ seconds }) => seconds >= 1.05);
		const stays = out.played[first]?.clock - out.played[first - 1]?.clock;
		t.check(stays > 600, "after the picture before the cut has stayed for a moment", `${stays?.toFixed(0)} ms, until ${out.played[first]?.seconds.toFixed(2)} s`);
		const last = Math.floor((out.at - 1) * 30 + 1e-4);
		t.check(out.end.n === last && out.end.standIns === 0 && out.notes.length === 0, "then the frame itself shows", `frame ${out.end.n} for ${last} ${JSON.stringify(out.notes)}`);
		t.check(out.written.join(" ") === "0 3 8" && out.still === 6 && out.asks > 0 && out.asksAfter === out.asks, "an export and a still wait for the video, however late it is, and ask for no other picture", `${out.written.join(" ")}, ${out.still}; asked ${out.asks} times, then ${out.asksAfter}`);

		// From one place of a file to another: the decoder of the clip before still has its last picture.
		const jump = await ask("late", { text: project({ words: null, main: [video("a", 0, 1, 1), video("b", 1, 2, 0)] }), files: all, stopAt: 2.1, after: 2.5 });
		const before = between(jump.played, 1.8, 2.1);
		t.check(before.length > 0 && before.every((one) => one.n >= 57 && one.n <= 59 && one.standIns === 1), "without one the last picture of a clip of the same file stands in", before.map((one) => one.n).join(" "));
		t.check(jump.stopped.length > 0 && jump.stopped.every((one) => one.n >= 57 && one.n <= 59), "it stays where the film is stopped", JSON.stringify(jump.stopped));
		t.check(jump.moved.length > 0 && jump.moved.every((one) => one.n === 0 && one.standIns === 0) && jump.end.n === 45, "and not where somebody goes from there", `${JSON.stringify(jump.moved)}, then frame ${jump.end.n}`);

		// The clip before is long gone, and so is its decoder.
		const long = await ask("late", { text: project({ words: null, main: [video("a", 0, 1, 1), video("b", 6, 2, 0)], seconds: 8 }), files: all, release: 7.3, to: 7.8 });
		const kept = between(long.played, 6.8, 7.25);
		t.check(kept.length > 2 && kept.every((one) => one.n >= 57 && one.n <= 59 && one.standIns === 1), "also seconds later, from the small copy that is kept of it", kept.map((one) => one.n).join(" "));
		t.check(long.end.n === Math.floor((long.at - 6) * 30 + 1e-4) && long.end.standIns === 0, "until its own frame is there", `frame ${long.end.n} at ${long.at.toFixed(3)}`);
	});

	await part("a change while it plays", async () => {
		// The first two clips change places.
		const other = project({ words: null, main: [video("b", 0, 1, 0), video("a", 1, 1, 1), video("c", 2, 1, 1)] });
		const out = await ask("play", { from: 0.2, to: 1.8, edit: other, editAt: 0.6, enough: { after: 0.85, count: 6, most: 1.95 } });
		const after = out.pictures.filter(([at]) => at > 0.85 && at < 1.95);
		// The new film counts up from 0 to its end. A slow machine shows a picture late; one of what comes later, or of the
		// old cut, which is further on there too, is wrong on any machine, be it only one.
		const now = (at) => Math.floor(at * 30 + 1e-4);
		const far = offOf(out.pictures, now);
		const isWrong = (one) => one[2].n > now(one[0]) + 2 || (one[2].n < now(one[0]) - 15 && far.includes(one));
		const off = after.filter(isWrong).map(([at, , { n }]) => `${at.toFixed(3)}: ${n} for ${now(at)}`);
		const late = after.filter(([at, , { n }]) => n < now(at) - 2).length;
		const green = after.filter(([, , { green: g }]) => g > 0).length;
		t.check(after.length > 0 && !off.length && green === 0 && out.late === 0, "changed while it plays, it goes on with the new cut", `${off.length} of ${after.length} pictures after it wrong (${off.join(", ")}), ${late} late, ${green} with the text that is gone, ${out.late} pieces of sound late, stopped at ${out.stoppedAt.toFixed(2)}`);
		await tab.evaluate(([one]) => window.check.edit(one), [project()]);
	});

	await part("a page that is held up at the end", async () => {
		const out = await ask("overrun", { from: 2.6 });
		t.check(out.at <= out.seconds && out.stopped === out.at, "stopped before the next picture comes, the film stands at its end and not after it", JSON.stringify(out));
	});

	await part("export", async () => {
		const times = Array.from({ length: 90 }, (_, i) => i / 30 + 1 / 60);
		const out = await ask("export", { name: "show.mp4", times, seconds: 3 });
		const wrong = times.filter((time, i) => out.frames.numbers[i] !== wanted(time)).length;
		t.check(wrong === 0 && out.made.frames === 90 && out.last === 1 && out.frames.size?.join("x") === "640x360", "exported while the preview is moved about: all 90 frames are the right ones", `${wrong} wrong, ${out.ms} ms, ${out.moves} moves of the preview, ${JSON.stringify(out.made)}`);
		const level = 20 * Math.log10(out.rms / (0.125 / Math.SQRT2));
		t.check(Math.abs(level) < 0.3, "its sound is as loud as the project says", `${level.toFixed(2)} dB off, ${JSON.stringify(out.heard)}`);
		const part = await ask("export", { name: "part.mp4", times: [1 / 60, 0.5, 0.98], from: 1.5, to: 2.5, width: 320, height: 180, sound: false });
		t.check([1 / 60, 0.5, 0.98].every((time, i) => part.frames.numbers[i] === wanted(1.5 + time)) && part.made.frames === 30 && part.made.sound === null && part.frames.size?.join("x") === "320x180", "a part of it, smaller and without sound", `${part.frames.numbers.join(" ")} of ${[1 / 60, 0.5, 0.98].map((time) => wanted(1.5 + time)).join(" ")}, ${JSON.stringify(part.made)}`);
		const no = await ask("stopped");
		t.check(no.failure === "AbortError" && no.small !== null, "stopped, it fails as asked and the preview goes on", JSON.stringify(no));
	});

	await part("a hundred times as fast", async () => {
		const count = 40;
		const fast = video("fast", 0, count / 30, 0, { mediaId: "fast.mp4", sourceDuration: (LONG / 30) * T, trimEnd: ((LONG - count * 100) / 30) * T, retime: { rate: 100, maintainPitch: true } });
		await tab.evaluate(([one]) => window.check.edit(one), [project({ words: null, main: [fast], audio: [], seconds: count / 30 })]);
		const times = Array.from({ length: count }, (_, i) => i / 30 + 1 / 60);
		const still = await ask("stills", [0, 7, 20, 39].map((i) => i / 30));
		t.check(still.pictures.map(({ n }) => n).join(" ") === "0 700 2000 3900", "a clip a hundred times as fast: a still picture is every hundredth frame", still.pictures.map(({ n }) => n).join(" "));
		const out = await ask("export", { name: "fast.mp4", times });
		const wrong = times.flatMap((_, i) => (out.frames.numbers[i] === i * 100 ? [] : [`${i}: ${out.frames.numbers[i]}`]));
		t.check(wrong.length === 0 && out.made.frames === count, "exported it is every hundredth frame as well", `${wrong.length} of ${count} wrong ${wrong.slice(0, 5).join(", ")}, ${out.ms} ms, ${JSON.stringify(out.made)}`);
		await tab.evaluate(([one]) => window.check.edit(one), [project()]);
	});

	await part("a lost card", async () => {
		await tab.evaluate(([one, list]) => Object.assign(window.check, { text: one, files: list }), [project(), files]);
		const out = await ask("lose");
		t.check(out.before?.n === 45 && out.after?.n === 45, "when the card goes away, the same picture comes back from another one", JSON.stringify(out));
	});

	await part("boxes", async () => {
		const photo = (params) => project({ words: null, main: [{ type: "image", id: "p", name: "p", mediaId: "still.png", startTime: 0, duration: 3 * T, trimStart: 0, trimEnd: 0, hidden: false, params: { ...place, ...params } }] });
		const list = [...files, { id: "still.png", width: 64, height: 32 }];
		// Red left, blue right, twice as wide as high. In a square box of a film of 640 by 360: 360 by 360 in the middle.
		const points = [[0.2, 0.5], [0.24, 0.05], [0.24, 0.5], [0.45, 0.5], [0.55, 0.5], [0.76, 0.95], [0.8, 0.5]];
		const named = ([r, g, b]) => (r > 200 && b < 60 ? "red" : b > 200 && r < 60 ? "blue" : r + g + b < 60 ? "black" : `${r},${g},${b}`);
		const look = async (params) => (await ask("colours", { text: photo(params), files: list, seconds: 1, points })).out.map(named).join(" ");
		const [free, cover, contain] = [await look({}), await look({ "box.shape": 1, "box.fit": "cover" }), await look({ "box.shape": 1, "box.fit": "contain" })];
		t.check(free === "red black red red blue black blue" && cover === "black red red red blue blue black" && contain === "black black red red blue black black", "a photo stands whole in the film, is cut to its box, or stands whole in it", `free: ${free}; cover: ${cover}; contain: ${contain}`);
	});

	await part("photos at their limit", async () => {
		// Six photos of 24 MB, shown one after the other and then all once more, with room for two of them.
		const names = ["#ff0000", "#00ff00", "#0000ff", "#ffff00", "#00ffff", "#ff00ff"];
		const photos = names.map((left, i) => [left, names[(i + 2) % 6]]);
		const list = photos.map((_, i) => ({ id: `photo-${i}`, width: 3000, height: 2000 }));
		const main = Array.from({ length: 12 }, (_, i) => ({ type: "image", id: `p${i}`, name: `p${i}`, mediaId: `photo-${i % 6}`, startTime: i * T, duration: T, trimStart: 0, trimEnd: 0, hidden: false, params: place }));
		// The first and last frame of each photo, and one in the middle.
		const times = main.flatMap((_, i) => [i + 1 / 60, i + 0.5, i + 1 - 1 / 60]);
		const out = await ask("photos", { text: project({ seconds: 12, main, overlay: [], audio: [] }), files: list, photos, size: [3000, 2000], photoBytes: 50e6, times });
		const isRight = ([seconds, , both]) => both.every((colour, side) => names.indexOf(photos[Math.floor(seconds + 1e-4) % 6][side]) >= 0 && colour.every((n, k) => Math.abs(n - parseInt(photos[Math.floor(seconds + 1e-4) % 6][side].slice(1 + 2 * k, 3 + 2 * k), 16)) < 40));
		const { seen, reads, most } = out.played;
		const [missing, wrong] = [seen.filter((one) => one[1] > 0), seen.filter((one) => one[1] === 0 && !isRight(one))];
		const twice = (all) => list.every(({ id }) => all[id] === 2);
		t.check(most > 24e6 && most <= 75e6 && twice(reads), "with room for two photos of six, the others are thrown out and read again when they come back", `at most ${(most / 1e6).toFixed(0)} MB kept, read ${JSON.stringify(reads)}`);
		const isEach = photos.every((_, i) => seen.some(([seconds, left]) => Math.floor(seconds + 1e-4) % 6 === i && left === 0));
		t.check(isEach && wrong.length === 0 && missing.length <= seen.length * 0.05, "and each picture that is played has the right one", `${seen.length} pictures, ${wrong.length} wrong ${JSON.stringify(wrong.slice(0, 3))}, ${missing.length} before the photo was there`);
		const bad = out.written.filter((one) => !isRight(one));
		t.check(bad.length === 0 && twice(out.reads) && out.notes.length === 0, "so does each of an export", `${bad.length} of ${out.written.length} wrong ${JSON.stringify(bad.slice(0, 3))}, read ${JSON.stringify(out.reads)}`);
	});

	await part("sizes of texts", async () => {
		// Bold letters of 10 steps are 40 pixels high in a film of 360; they stand twice as large, which does not count.
		// The room in a box is given for 15 steps: here it is two thirds of that.
		const sizes = async (params) => {
			const words = text("words", 0.5, 1, "GREEN");
			Object.assign(words.params, { "transform.scaleX": 2, "transform.scaleY": 2, lineHeight: 1.5, ...params });
			return ask("sizes", { text: project({ overlay: [{ id: "t2", name: "Text", type: "text", hidden: false, elements: [words] }] }), files, clip: "words", times: [0.2, 1], font: 'bold 40px "Liberation Sans"', content: "GREEN" });
		};
		const box = { "background.enabled": true, "background.color": "#ff0000", "background.paddingX": 30, "background.paddingY": 20 };
		const [bare, boxed, lined] = [await sizes({ "stroke.outer.width": 0.2 }), await sizes({ ...box, "background.shape": "block" }), await sizes({ ...box, "background.shape": "line" })];
		const is = ({ out, width }, w, h) => Object.keys(out[0]).length === 0 && Object.keys(out[1]).join() === "words" && Math.abs(out[1].words[0] - width - w) < 0.1 && Math.abs(out[1].words[1] - h) < 0.1;
		t.check(is(bare, 0, 60) && is(boxed, 40, 60 + 80 / 3) && is(lined, 40, 60 + 80 / 3), "it says how large a text of the picture stands, with its box, and leaves out one that is not in it", `${JSON.stringify(bare.out)} for ${bare.width.toFixed(2)} by 60, with a box ${JSON.stringify(boxed.out[1])}, a box for each line ${JSON.stringify(lined.out[1])}`);
		// The place of the clip is the left edge of a text aligned to the left, the right edge of one to the right.
		const [left, right] = [await sizes({ textAlign: "left" }), await sizes({ ...box, "background.shape": "block", textAlign: "right" })];
		const stands = ({ middle, width }, share) => Object.keys(middle).join() === "words" && Math.abs(middle.words[0] - width * share) < 0.1 && Math.abs(middle.words[1]) < 0.1;
		t.check(stands(bare, 0) && stands(left, 0.5) && stands(right, -0.5), "and where its middle is from the place of its clip", JSON.stringify([bare.middle, left.middle, right.middle, bare.width]));
	});

	await part("the quality of the preview", async () => {
		const words = text("words", 0, 3, "GREEN");
		Object.assign(words.params, { "transform.rotate": 8, "background.enabled": true, "background.color": "#ff0000", "background.paddingX": 30, "background.paddingY": 20 });
		const names = ["full", "half", "quarter", "automatic"];
		const { out, ...rest } = await ask("quality", { text: project({ overlay: [{ id: "t2", name: "Text", type: "text", hidden: false, elements: [words] }] }), files, seconds: 0.95, clip: "words", names });
		const [full] = out;
		// A place may be off by the edge of a point of the smaller picture.
		const off = (one) => Math.max(...["red", "green"].flatMap((what) => one[what].map((share, i) => Math.abs(share - full[what][i]) * one.size[i % 2])));
		t.check(out.map((one) => one.size.join("x")).join(" ") === "640x360 320x180 160x90 640x360" && out.every((one) => off(one) <= 1.5 + 1e-6 && one.off < 6), "a text and its box stand in the same places at each quality", out.map((one) => `${one.name}: ${one.size.join(" by ")}, at most ${off(one).toFixed(2)} of its points off, ${one.off.toFixed(1)} of 255 from the full picture made as small`).join("; "));
		t.check(out.every((one) => JSON.stringify(one.sizes) === JSON.stringify(full.sizes)) && full.sizes.words[0] > 100, "and the text is as large as before for who asks", JSON.stringify(full.sizes));
		t.check(rest.canvas.join() === "160,90" && rest.still.join() === "640,360" && rest.export.join() === "640,360" && /best/.test(rest.bad), "a still and an export stay full, and a quality that does not exist is refused", JSON.stringify(rest));
		const slow = await ask("automatic", { text: project({}), files, slow: 130 });
		t.check(slow.before === 640 && slow.shares[0] === 1 && slow.during < 640 && slow.after === 640, "automatic: with pictures that come late it draws fewer points, and all of them when it stands still", JSON.stringify(slow));

		// The same by the clock alone: pictures late for a second, then in time for 20 s, then late whenever it is full.
		let quality = new Quality();
		quality.name = "automatic";
		let now = 0;
		const play = (seconds, wait) => {
			const shares = [quality.share(true)];
			for (const end = now + seconds * 1000; now < end; now += wait(quality.share(true))) if (quality.tick(now, 30)) shares.push(quality.share(true));
			return shares.join(" ");
		};
		const said = [play(5, () => 16.7), play(2, (share) => (share === 1 ? 70 : 16.7)), play(1.5, () => 33.4), play(20, () => 16.7), play(40, (share) => (share === 1 ? 70 : 16.7)), quality.share(false)];
		t.check(said[0] === "1" && said[1] === "1 0.5" && said[2] === "0.5" && said[3] === "0.5 1" && said[4].split(" ").length >= 4 && said[4].split(" ").length <= 9 && said[5] === 1, "it goes up again when pictures come in time, and tries that less and less often", said.join(" | "));
		quality = new Quality();
		quality.name = "automatic";
		const vain = [play(12, () => 70), play(30, () => 70)];
		t.check(vain[0] === "1 0.5 1 0.5 1" && vain[1] === "1 0.5 1 0.5", "a step that makes nothing faster is taken back, and is tried again only after a while", vain.join(" | "));
		quality = new Quality();
		quality.name = "automatic";
		quality.pixels = 186 * 331;
		const small = play(10, () => 70);
		quality.pixels = 1920 * 1080;
		quality.begin();
		t.check(small === "1" && play(4, (share) => 160 * share) === "1 0.5 0.25", "a small preview keeps all its points, a large one gives them up", small);
	});

	await part("a frame as a file", async () => {
		const { out, refused } = await ask("save", { seconds: 0.95, wishes: [{ name: "My film: part 1/2" }, { type: "jpeg" }, { type: "jpg", width: 1280, name: "large" }, { times: 2 }] });
		const [png, jpeg, wide, twice] = out;
		t.check(out.every((one) => one.n === wanted(0.95) && one.green > 0.004 && one.notes.length === 0 && one.found.join() === [one.width, one.height].join()), "a saved frame is the exact picture, also larger than the film", out.map((one) => `${one.name}: ${one.type}, ${one.found.join(" by ")}, frame ${one.n} for ${wanted(0.95)}, ${(one.green * 100).toFixed(2)} % green`).join("; "));
		t.check(png.head.join() === "137,80,78" && jpeg.head.join() === "255,216,255" && png.width === 640 && wide.width === 1280 && twice.height === 720 && png.name === "My film part 1 2 00-00-28.png" && jpeg.name === "frame 00-00-28.jpg" && refused.length === 2, "PNG or JPEG, with a name that every system takes", `${out.map((one) => one.name).join(", ")}; ${refused.join(" ")}`);
		t.check([momentName(3725.5, 30), momentName(59.999, 30), momentName(1, 29.97), momentName(0, 25)].join(" ") === "01-02-05-15 00-59-29 00-00-29 00-00-00", "the name says the minutes, seconds and the picture", [momentName(3725.5, 30), momentName(59.999, 30), momentName(1, 29.97), momentName(0, 25)].join(" "));
	});

	await part("a 3D scene", async () => {
		const times = [0.25, 1.75, 2.5];
		const out = await ask("space", { text: project({ words: null, scene: { space: "3d" } }), files, times });
		t.check(out.stills.join(" ") === times.map(wanted).join(" ") && out.live === wanted(times[0]) && out.calls.made === 4 && out.calls.closed === 4 && out.calls.used === 4, "a 3D scene is drawn by who was given for it, with the pictures of its flat clips", JSON.stringify(out));
	});

	const bytes = await ask("close");
	t.ok(`closed; the module holds ${(bytes / 1e6).toFixed(1)} MB`);
	const bad = said.filter((line) => /error|invalid/i.test(line) && !/404/.test(line));
	t.check(bad.length === 0, "the browser complained of nothing", bad.slice(0, 4).join(" | "));
} catch (e) {
	t.fail(String(e?.stack ?? e).slice(0, 2000));
	console.log(said.slice(-20).join("\n"));
} finally {
	await chrome.close();
	server.close();
}
console.log(t.failed ? `${t.failed} failed` : "all passed");
process.exit(t.failed ? 1 : 0);
