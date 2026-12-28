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
			const worst = Math.max(...shown.map((one) => Math.abs(one.mask - one.picture) / fps));
			const lag = Math.max(...shown.slice(10).map((one) => one.at - one.picture / fps));
			t.check(right.length > 0.95 * out.length && worst < 0.2 && lag < 0.25 && isEmpty(left), `playing, ${name}: the cutout goes with its picture`, `${right.length} of ${out.length} pictures, ${new Set(shown.map((one) => one.picture)).size} different ones, at most ${worst.toFixed(3)} s apart and ${lag.toFixed(3)} s late, ${most} frames open`);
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
	const bad = said.filter((line) => /Uncaught|Unhandled|invalid/i.test(line));
	t.check(!bad.length, "nothing failed unseen", bad.slice(0, 4).join(" | "));
} finally {
	await chrome.close();
}
// A whole project through the module: a white video with two cutouts one after the other, whose bars say the frame of
// the file. What is cut away shows the green behind, so the bars in the picture are those of the cutout that was used.
if (fs.existsSync(new URL("../../picture/cutout.blood", import.meta.url))) {
	const FPS = 30;
	const cutAt = 4.5;
	const BEHIND = 1234;
	make(["-f", "lavfi", "-i", "color=white:s=640x360:r=30:d=10", ...h264, "-g", "60", media("white.mp4")]);
	make(["-f", "lavfi", "-i", `color=black:s=640x360:r=30:d=${cutAt},${bars("N")}`, ...vp9, "-g", "30", media("mask-1.webm")]);
	make(["-f", "lavfi", "-i", `color=black:s=640x360:r=30:d=${cutAt},${bars(`(N+${cutAt * FPS})`)}`, ...vp9, "-g", "30", media("mask-2.webm")]);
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
	const text = project({ seconds: 12, main, words: null, audio: [] }).replace('"#000000"', '"#00ff00"');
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
		const seen = await ask("numbers", { from: 2.5, seconds: 3 });
		const off = seen.map(([second, n]) => n - wanted(Math.floor(second * FPS + 1e-3)));
		// The first ones may still be those from before the jump.
		t.check(seen.length > 20 && seen.every(([, n]) => n > 0 && n < 4095) && off.slice(10).every((frames) => Math.abs(frames) <= 5), "a project: playing over the end of one cutout, the picture never goes away nor shows whole", `${seen.length} pictures, ${off.filter((frames) => !frames).length} of them to the frame; ${seen.map(([, n]) => n).join(" ")}`);
		const notes = await ask("notes");
		const bad = said.filter((line) => /Uncaught|Unhandled|invalid/i.test(line));
		t.check(!notes.length && !bad.length, "a project: no notes, nothing failed unseen", JSON.stringify([notes, bad.slice(0, 3)]));
	} catch (e) {
		t.fail(`a project: ${String(e?.stack ?? e).slice(0, 900)}`);
	} finally {
		await chrome.close();
	}
} else console.log("       the module does not hand out cutouts yet: no project is drawn with one");
server.close();
console.log(t.failed ? `${t.failed} failed` : "all passed");
process.exit(t.failed ? 1 : 0);
