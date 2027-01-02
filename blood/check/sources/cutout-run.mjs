// A clip with a cutout: the picture and what is kept of it are always of one moment, at rest, on the way there and in
// an export. Both files carry the numbers of their frames, so a pair that does not belong together is seen.
//
//   SCRATCH=<a folder outside the repository, with media/ from make-media.sh> node cutout-run.mjs

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { open, scratch, serve, tally } from "./lib.mjs";
import { project, T, video } from "./projects.mjs";

const make = (args) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args]);
const media = (name) => path.join(scratch, "media", name);
const bars = (count) => `format=gray,geq=lum='255*mod(floor(${count}/pow(2,floor(X*12/W))),2)'`;
const h264 = ["-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-bf", "2"];
const vp9 = ["-c:v", "libvpx-vp9", "-deadline", "realtime", "-cpu-used", "8", "-b:v", "0", "-crf", "20", "-pix_fmt", "yuv420p", "-an"];
// 30 a second with a cutout of 30, and 60 with every second one, which keeps the number of its own frame.
make(["-f", "lavfi", "-i", `color=black:s=640x360:r=30:d=10,${bars("N")}`, ...h264, "-g", "90", media("cut-30.mp4")]);
make(["-i", media("cut-30.mp4"), ...vp9, "-g", "30", media("kept-30.webm")]);
make(["-f", "lavfi", "-i", `color=black:s=640x360:r=60:d=6,${bars("N")}`, ...h264, "-g", "120", media("cut-60.mp4")]);
make(["-f", "lavfi", "-i", `color=black:s=640x360:r=30:d=6,${bars("2*N")}`, ...vp9, "-g", "30", media("kept-60.webm")]);
// Another cutout of the same video, and two that are one picture, with the numbers 77 and 211.
fs.copyFileSync(media("kept-30.webm"), media("anew-30.webm"));
for (const n of [77, 211]) make(["-f", "lavfi", "-i", `color=black:s=640x360:r=30:d=1,${bars(String(n))}`, "-frames:v", "1", media(`one-${n}.png`)]);
// A recording that begins at 5 seconds, and its cutout on the same clock.
make(["-i", media("cut-30.mp4"), "-c", "copy", "-output_ts_offset", "5", "-avoid_negative_ts", "disabled", media("cut-late.mp4")]);
make(["-i", media("kept-30.webm"), "-c", "copy", "-output_ts_offset", "5", "-avoid_negative_ts", "disabled", media("kept-late.webm")]);

const t = tally();
const { server } = await serve();
const { chrome, tab, said } = await open("cutout.html");
const ask = (call, x) => tab.evaluate(([call, x]) => window.check[call](x), [call, x]);
const [half, full, late] = [{ name: "cut-30.mp4", mask: "kept-30.webm" }, { name: "cut-60.mp4", mask: "kept-60.webm" }, { name: "cut-late.mp4", mask: "kept-late.webm" }];
const show = (list) => list.map((one) => (one ? `${one.picture}/${one.mask}` : "-")).join(" ");
const isEmpty = (left) => left.frames === 0 && left.decoders === 0;
const middles = (frames, fps, more = 0) => frames.map((n) => (n + 0.5) / fps + more);
const part = async (what, work) => {
	try {
		await work();
	} catch (e) {
		t.fail(`${what}: ${String(e?.stack ?? e).slice(0, 700)}`);
	}
};
try {
	const frames = [0, 1, 2, 45, 46, 200, 199, 299, 3];
	await part("exact", async () => {
		for (const [name, clip, fps, more, apart] of [["30 a second", half, 30, 0, 0], ["60 a second, the cutout 30", full, 60, 0, 0], ["both begin at 5 seconds", late, 30, 5, 0]]) {
			const { out, notes, left } = await ask("exact", { clip, times: middles(frames, fps, more), apart });
			const step = fps / 30;
			t.check(out.every((one, i) => one?.picture === frames[i] && one.mask === Math.floor(frames[i] / step) * step) && !notes.length && isEmpty(left), `an export, ${name}: each picture has the cutout of its moment`, `${show(out)} ${JSON.stringify([notes, left.who])}`);
		}
	});
	await part("another clock", async () => {
		// The picture 1 second behind the cutout: as when the cutout was made of a part of the file.
		const { out } = await ask("exact", { clip: half, times: middles([30, 31, 100], 30), apart: -1 });
		t.check(out.every((one, i) => one?.picture === [30, 31, 100][i] && one.mask === [0, 1, 70][i]), "a cutout on a clock of its own", show(out));
		const { out: jumped } = await ask("jumps", { clip: half, times: middles([30, 100], 30), apart: -1 });
		t.check(jumped.every(({ seen, last }, i) => last?.picture === [30, 100][i] && seen.every((one) => !one || one.picture - one.mask === 30)), "and in the preview", jumped.map((one) => show(one.seen)).join(" | "));
	});
	await part("jumps", async () => {
		for (const [name, clip, fps, more] of [["30 a second", half, 30, 0], ["60 a second", full, 60, 0], ["both begin at 5 seconds", late, 30, 5]]) {
			const { out, notes, left } = await ask("jumps", { clip, times: middles(frames, fps, more) });
			const step = fps / 30;
			const isPair = (one) => !one || one.mask === Math.floor(one.picture / step) * step;
			t.check(out.every(({ seen, last }, i) => last?.picture === frames[i] && seen.every(isPair)) && !notes.length && isEmpty(left), `jumps, ${name}: never a cutout of another moment, and the right one in the end`, `${out.map((one) => show(one.seen)).join(" | ")} ${JSON.stringify(left)}`);
			t.check(out.slice(1).every(({ seen }) => seen.every(Boolean)), `jumps, ${name}: the last pair stays until the next one is there`);
		}
	});
	await part("playing", async () => {
		for (const [name, clip, fps, rate] of [["30 a second", half, 30, 1], ["60 a second", full, 60, 1], ["twice as fast", half, 30, 2]]) {
			const { out, most, left } = await ask("play", { clip, from: 0.5, seconds: 4, rate });
			const step = fps / 30;
			const shown = out.filter((one) => one.mask !== undefined);
			const right = shown.filter((one) => one.mask === Math.floor(one.picture / step) * step);
			const lag = Math.max(...shown.slice(10).map((one) => one.at - one.picture / fps));
			t.check(right.length === shown.length && shown.length > 0.95 * out.length && lag < 0.25 && isEmpty(left), `playing, ${name}: the cutout goes with its picture`, `${right.length} of ${out.length} pictures, ${new Set(shown.map((one) => one.picture)).size} different ones, ${shown.length - right.length} with the cutout of another moment, at most ${lag.toFixed(3)} s late, ${most} frames open`);
		}
	});
	await part("still", async () => {
		const { out, notes } = await ask("exact", { clip: { name: "cut-30.mp4", mask: "still.png" }, times: middles([4, 100], 30), apart: null });
		t.check(out.every((one, i) => one?.picture === [4, 100][i] && one.mask !== null) && !notes.length, "a cutout that is one picture goes with every frame", show(out));
		const photo = await ask("jumps", { clip: { source: "image", name: "still.png", mask: "still.png" }, times: [0], apart: null });
		t.check(photo.out[0].last && photo.out[0].last.mask !== null, "and with a photo", show(photo.out[0].seen));
	});
	await part("missing", async () => {
		for (const mask of ["nowhere.webm", "long.wav", "nowhere.png"]) {
			const apart = mask.endsWith("png") ? null : 0;
			const exact = await ask("exact", { clip: { name: "cut-30.mp4", mask }, times: middles([4, 100], 30), apart });
			const jumps = await ask("jumps", { clip: { name: "cut-30.mp4", mask }, times: middles([4, 100], 30), apart });
			const isWhole = (list) => list.every((one, i) => one?.picture === [4, 100][i] && one.mask === null);
			t.check(isWhole(exact.out) && isWhole(jumps.out.map((one) => one.last)) && [exact, jumps].every(({ notes }) => notes.some((note) => note.name === mask && /cutout/.test(note.problem))), `without its cutout (${mask}) the whole picture shows, and a note says so`, `${show(exact.out)}, ${JSON.stringify(jumps.notes)}`);
		}
	});
	await part("held", async () => {
		// Before its cutout begins, the first picture of it is held; the clip's picture began a little before that moment.
		const { out } = await ask("jumps", { clip: half, times: [29.5 / 30, 30.5 / 30], apart: -1 });
		t.check(out[0].last?.picture === 29 && out[0].last.mask === 0 && out[1].last?.mask === 0, "a clip that begins before its cutout has the first picture of it", out.map((one) => show(one.seen)).join(" | "));
	});
	await part("changed", async () => {
		// What a person sees after a press: the clip as it was, then as it is now, and nothing else.
		const at = 45.5 / 30;
		const film = (mask, more = {}) => ({ clip: { name: "cut-30.mp4", mask }, seconds: at, ...more });
		const photo = (mask, more = {}) => ({ clip: { source: "image", name: "still.png", mask }, seconds: 0, apart: null, ...more });
		const one = { apart: null };
		const cases = [
			["a whole video gets a cutout", [film(null), film("kept-30.webm")], [null, 45]],
			["a cutout of a video is made anew", [film("kept-30.webm"), film("anew-30.webm")], [45, 45]],
			["a cutout of a video has other bytes", [film("kept-30.webm"), film("kept-30.webm", { forget: "kept-30.webm" })], [45, 45]],
			["a whole video gets one picture as its cutout, then a moving one", [film(null), film("one-77.png", one), film("kept-30.webm")], [null, 77, 45]],
			["and the other way", [film("kept-30.webm"), film("one-77.png", one)], [45, 77]],
			["a whole photo gets a cutout, and it is made anew", [photo(null), photo("one-77.png"), photo("one-211.png")], [null, 77, 211]],
			["a cutout of a photo has other bytes", [photo("one-77.png"), photo("one-77.png", { forget: "one-77.png" })], [77, 77]],
			["one that cannot be read, then one that can", [photo(null), photo("nowhere.png"), photo("one-211.png")], [null, null, 211]],
		];
		for (const [what, steps, masks] of cases) {
			const { out, left } = await ask("changes", { steps: steps.map((step, i) => ({ ...step, mask: masks[i] })) });
			// The first step waits for the files; from then on something is there each time, first as it was.
			const isKept = out.slice(1).every((seen, i) => seen.every(Boolean) && seen[0].mask === masks[i] && seen.every(({ mask }) => mask === masks[i] || mask === masks[i + 1]));
			t.check(isKept && out.every((seen, i) => seen.at(-1)?.mask === masks[i]) && isEmpty(left), `${what}: the clip never goes away`, `${out.map(show).join(" | ")} ${JSON.stringify(left.who)}`);
		}
		const { out: fresh } = await ask("changes", { steps: [{ ...photo("one-77.png"), mask: 77 }] });
		const { out: begun } = await ask("changes", { steps: [{ ...film("kept-30.webm"), mask: 45 }] });
		t.check([...fresh, ...begun].every((seen) => seen.every((one) => !one || one.mask !== null) && seen.at(-1)), "a clip that comes into the picture is not seen before its cutout", [...fresh, ...begun].map(show).join(" | "));
		const { out: exact } = await ask("changes", { steps: [photo(null), { ...photo("one-77.png"), mask: 77 }, film(null), { ...film("kept-30.webm"), mask: 45 }], exact: true });
		t.check([1, 3].every((i) => exact[i].every((one) => !one || one.mask !== null) && exact[i][0] === null && exact[i].at(-1)), "an export waits for it", exact.map(show).join(" | "));
	});
	const bad = said.filter((line) => /Uncaught|Unhandled|invalid/i.test(line));
	t.check(!bad.length, "nothing failed unseen", bad.slice(0, 4).join(" | "));
} finally {
	await chrome.close();
}
// A whole project through the module: a white video with two cutouts one after the other, whose bars say the frame of
// the file. What is cut away shows the green behind, so the bars in the picture are those of the cutout that was used.
// In a band below the middle both cutouts keep everything, and the video has its own number there.
if (fs.existsSync(new URL("../../picture/cutout.blood", import.meta.url))) {
	const FPS = 30;
	const cutAt = 4.5;
	const BEHIND = 1234;
	const band = (inside, outside) => `format=gray,geq=lum='if(between(Y/H,0.55,0.71),${inside},${outside})'`;
	const barOf = (count) => `255*mod(floor(${count}/pow(2,floor(X*12/W))),2)`;
	make(["-f", "lavfi", "-i", `color=white:s=640x360:r=30:d=10,${band(barOf("N"), "255")}`, ...h264, "-g", "60", media("white.mp4")]);
	make(["-f", "lavfi", "-i", `color=black:s=640x360:r=30:d=${cutAt},${band("255", barOf("N"))}`, ...vp9, "-g", "30", media("mask-1.webm")]);
	make(["-f", "lavfi", "-i", `color=black:s=640x360:r=30:d=${cutAt},${band("255", barOf(`(N+${cutAt * FPS})`))}`, ...vp9, "-g", "30", media("mask-2.webm")]);
	const clip = (id, start, seconds, trim, more = {}, params = {}) => {
		const made = video(id, start, seconds, trim, { mediaId: "white.mp4", sourceDuration: 10 * T, ...more });
		return { ...made, params: { ...made.params, "cutout.media": "white.mp4", "cutout.masks": `mask-1.webm 0 ${cutAt};mask-2.webm ${cutAt} 9`, ...params } };
	};
	// As it is, twice as fast, and with the background shown again.
	const main = [clip("a", 0, 8, 1), clip("b", 8, 2, 2, { retime: { rate: 2, maintainPitch: false } }), clip("c", 10, 1, 0, {}, { "cutout.off": true })];
	// A box over the whole picture that shows what is behind it: another picture, with a number of its own.
	make(["-f", "lavfi", "-i", `color=black:s=640x360:r=30:d=1,${bars(BEHIND)}`, "-frames:v", "1", "-pix_fmt", "gray", media("plate.png")]);
	const box = { x: 0.5, y: 0.5, width: 1, height: 1, fill: "behind", amount: 1, plate: "plate.png", plateOf: "white.mp4", plateFrom: 0, plateTo: 1 };
	main.push(video("d", 11, 1, 0, { mediaId: "white.mp4", sourceDuration: 10 * T, effects: [{ id: "box", type: "erase", enabled: true, params: box }] }));
	const textOf = (main) => project({ seconds: 12, main, words: null, audio: [] }).replace('"#000000"', '"#00ff00"');
	const text = textOf(main);
	const wanted = (frame) => (frame < 240 ? 30 + frame : frame < 300 ? 60 + 2 * (frame - 240) : frame < 330 ? 4095 : BEHIND);
	const at = (frame) => ({ seconds: (frame + 0.5) / FPS, n: wanted(frame), words: frame < 300 });
	const { chrome, tab, said } = await open("hour.html", { gpu: true });
	const ask = (call, x) => tab.evaluate(([call, x]) => window.check[call](x), [call, x]);
	try {
		await ask("open", { text, files: [{ id: "white.mp4", width: 640, height: 360, silent: true }, ...[1, 2].map((i) => ({ id: `mask-${i}.webm`, width: 640, height: 360, silent: true })), { id: "plate.png", width: 640, height: 360 }], first: at(20) });
		const frames = [0, 1, 50, 103, 104, 105, 106, 239, 240, 241, 276, 277, 278, 299, 300, 320, 330, 345];
		const stills = await ask("stills", frames.map((frame) => at(frame).seconds));
		t.check(stills.every((n, i) => n === wanted(frames[i])), "a project: a still has the cutout of its frame, over a cut between two of them and at twice the speed; a box shows what is behind it", stills.map((n, i) => `${frames[i]}: ${n}${n === wanted(frames[i]) ? "" : ` for ${wanted(frames[i])}`}`).join(", "));
		const jumps = await ask("jumps", [104, 105, 10, 200, 276, 310, 340, 50].map(at));
		t.check(jumps.every((one) => one.right), "a project: so has the preview", jumps.map((one) => `${one.last?.n} after ${Math.round(one.ms)} ms`).join(", "));
		const seconds = 3;
		const seen = await ask("numbers", { from: 2.5, seconds });
		const list = seen.map(([, n, of]) => (n === of ? n : `${n} on ${of}`)).join(" ");
		t.check(seen.length > 20 && seen.every(([, n]) => n > 0 && n < 4095) && seen.some(([, n]) => n > cutAt * FPS + 10), "a project: playing over the end of one cutout, the picture never goes away nor shows whole", `${seen.length} pictures; ${list}`);
		t.check(seen.every(([, n, of]) => n === of), "a project: and each picture has the cutout of its moment, also where it is late", `${seen.filter(([, n, of]) => n !== of).length} of ${seen.length} have another; ${list}`);
		// How late a picture may be is a matter of the machine: one that brings nearly all pictures has each at its time. The
		// first ones may still be those from before the jump.
		const off = seen.slice(10).map(([second, n]) => Math.abs(n - wanted(Math.floor(second * FPS + 1e-3))));
		const keepsUp = seen.length > 0.9 * seconds * FPS;
		t.check(!keepsUp || off.every((frames) => frames <= 5), "a project: and it is on time where the machine keeps up", `${keepsUp ? "it does" : "it does not"}: ${seen.length} pictures of ${seconds * FPS}, up to ${Math.max(...off)} frames late`);
		// The whole clip gets its cutout while it stands there, as after a press; then it is made anew.
		await ask("edit", { text: textOf([clip("a", 0, 11, 0, { mediaId: "white.mp4" }, { "cutout.masks": "" })]), there: { ...at(0), n: 4095, words: false } });
		await ask("jumps", [{ seconds: 40.5 / FPS, n: 4095, words: false }]);
		const files = [1, 2].map((i) => `other-${i}.webm`);
		for (const file of files) fs.copyFileSync(media("mask-1.webm"), media(file));
		for (const [what, file, before] of [["a project: a whole clip gets its cutout", files[0], 4095], ["a project: a cutout is made anew", files[1], 40]]) {
			const numbers = await ask("change", { text: textOf([clip("a", 0, 11, 0, {}, { "cutout.masks": `${file} 0 ${cutAt}` })]), n: 40 });
			t.check(numbers.length > 0 && numbers.at(-1) === 40 && numbers.every((n) => n === before || n === 40), `${what}: every picture shows the clip`, numbers.join(" "));
		}
		const notes = await ask("notes");
		const bad = said.filter((line) => /Uncaught|Unhandled|invalid/i.test(line));
		t.check(!notes.length && !bad.length, "a project: no notes, nothing failed unseen", JSON.stringify([notes, bad.slice(0, 3)]));
	} catch (e) {
		t.fail(`a project: ${String(e?.stack ?? e).slice(0, 900)}`);
	} finally {
		await chrome.close();
	}
	await edges();
} else console.log("       the module does not hand out cutouts yet: no project is drawn with one");

/**
 * Where the edge of a cutout lies: a white shape on black that jumps about, its cutout, and green behind. A clip that is
 * cropped, mirrored, kept steady, turned, all of that; and the preview at half size against the picture of an export.
 */
async function edges() {
	const [WIDE, HIGH] = [200, 150];
	const jump = (n) => [12 * (n % 5), 9 * (n % 4)];
	const shape = "format=gray,geq=lum='255*between(X,180+12*mod(N,5),379+12*mod(N,5))*between(Y,90+9*mod(N,4),239+9*mod(N,4))'";
	make(["-f", "lavfi", "-i", `color=black:s=640x360:r=30:d=5,${shape}`, ...h264, "-crf", "12", "-g", "60", media("shape.mp4")]);
	make(["-i", media("shape.mp4"), ...vp9, "-g", "30", media("shape-kept.webm")]);
	make(["-i", media("shape.mp4"), "-vf", "scale=320:180:flags=area", ...vp9, "-g", "30", media("shape-half.webm")]);
	// What keeps it steady: against its jumps, and all of it turned by 3 degrees and a tenth larger.
	const [c, s] = [Math.cos(Math.PI / 60), Math.sin(Math.PI / 60)];
	const back = ([x, y]) => [y * s - x * c, -x * s - y * c].map((by) => Math.round((by / 640) * 60000));
	const moves = Int16Array.from(Array.from({ length: 150 }, (_, n) => [...back(jump(n)), 3 * 500, 0]).flat());
	const steady = { "steady.like": "light", "steady.media": "shape.mp4", "steady.size": 1.1, "steady.moves": `s1:30:0:${16 / 9}:${Buffer.from(moves.buffer).toString("base64")}` };
	const mirrored = { "transform.scaleX": -1, "transform.scaleY": -1 };
	const turned = { "transform.rotate": 20, "transform.scaleX": 0.7, "transform.scaleY": 0.7, "transform.positionX": 40, "transform.positionY": -20 };
	const crop = [{ id: "crop", type: "rectangle", params: { placeCrop: true, centerX: -0.15, centerY: 0.02, width: 0.4, height: 0.6, feather: 0, rotation: 0, inverted: false } }];
	const cases = [["as it is", {}], ["cropped", {}, { masks: crop }], ["mirrored both ways", mirrored], ["kept steady", steady], ["turned and smaller", turned], ["all of that", { ...steady, ...turned, "transform.scaleX": -0.7 }, { masks: crop }], ["a cutout half as large", { "cutout.masks": "shape-half.webm 0 5" }]];
	const FRAMES = [3, 10, 17];
	const filmOf = (more) => {
		const main = cases.map(([, params, rest = {}], i) => {
			const made = video(`e${i}`, i, 1, 0, { mediaId: "shape.mp4", sourceDuration: 5 * T, ...rest });
			return { ...made, params: { ...made.params, "cutout.media": "shape.mp4", "cutout.masks": "shape-kept.webm 0 5", ...params, ...more } };
		});
		return project({ seconds: cases.length, main, words: null, audio: [] }).replace('"#000000"', '"#00ff00"');
	};
	const { chrome, tab, said } = await open("edge.html", { gpu: true });
	try {
		const files = ["shape.mp4", "shape-kept.webm", "shape-half.webm"].map((id) => ({ id, width: id.includes("half") ? 320 : 640, height: id.includes("half") ? 180 : 360, silent: true }));
		const times = cases.flatMap((_, i) => FRAMES.map((n) => i + (n + 0.5) / 30));
		const { out, notes } = await tab.evaluate((x) => window.check.edges(x), { cut: filmOf({}), whole: filmOf({ "cutout.off": true }), files, times });
		const of = (i) => out.slice(i * FRAMES.length, (i + 1) * FRAMES.length);
		const most = (list, key) => Math.max(...list.map((one) => one[key].most));
		const tell = (list, key) => `${most(list, key).toFixed(2)} (${(list.reduce((sum, one) => sum + one[key].mean, 0) / list.length).toFixed(2)} in the mean)`;
		for (const [i, [name]] of cases.entries()) {
			const list = of(i);
			t.check(list.every((one) => one.exact.points > 300) && ["exact", "half", "preview"].every((key) => most(list, key) < 1), `the edge of a cutout, ${name}: within a pixel of the edge in the picture`, `at most ${tell(list, "exact")}; the preview at half size ${tell(list, "half")}, and ${tell(list, "preview")} from the export; ${list[0].exact.points} points, shape at ${list.map((one) => one.box?.map((x) => x.toFixed(1)).join(" ")).join(" | ")}`);
		}
		// That the clips are what their names say.
		const near = (a, b) => a && b && a.every((x, k) => Math.abs(x - b[k]) < 1);
		const [plain, cropped, flipped, held] = [0, 1, 2, 3].map((i) => of(i).map((one) => one.box));
		const isRight = plain.every(([l, top, r, b], k) => near([l, top, r, b], [180 + jump(FRAMES[k])[0], 90 + jump(FRAMES[k])[1], 180 + WIDE + jump(FRAMES[k])[0], 90 + HIGH + jump(FRAMES[k])[1]]) && near(flipped[k], [640 - r, 360 - b, 640 - l, 360 - top]) && cropped[k][2] < r - 5 && near(held[k], held[0]));
		t.check(isRight && !near(plain[0], plain[1]) && out.every((one) => one.size === 320) && !notes.length, "and each clip lies as it should", JSON.stringify(notes));
		const bad = said.filter((line) => /Uncaught|Unhandled|invalid/i.test(line));
		t.check(!bad.length, "the edges: nothing failed unseen", bad.slice(0, 3).join(" | "));
	} catch (e) {
		t.fail(`the edges: ${String(e?.stack ?? e).slice(0, 900)}`);
	} finally {
		await chrome.close();
	}
}
server.close();
console.log(t.failed ? `${t.failed} failed` : "all passed");
process.exit(t.failed ? 1 : 0);
