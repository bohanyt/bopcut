// A small film of large pictures, 3840 by 2160, without light copies and with them: that the light copy shows while the
// picture moves, the file itself at rest and in what is kept, always the same frame, and what both hold in memory.
//
//   SCRATCH=<a folder outside the repository, with media/ from make-media.sh and core.wasm> node light-run.mjs

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { any, CUT, FPS, filmOf } from "./hour-film.mjs";
import { memoryOf, open, scratch, serve, tally } from "./lib.mjs";

const LARGE = 30;
const make = (args) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args]);
const media = (name) => path.join(scratch, "media", name);
const h264 = ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart"];
make(["-f", "lavfi", "-i", `color=black:s=320x180:r=${FPS}:d=${LARGE},format=gray,geq=lum='255*mod(floor(N/pow(2,floor(X*12/W))),2)'`, "-vf", "scale=3840:2160:flags=neighbor", "-preset", "ultrafast", "-g", "60", "-bf", "2", ...h264, media("large-0.mp4")]);
// As the server makes them, but for the red mark in a corner that says which one is seen.
make(["-i", media("large-0.mp4"), "-vf", "scale=1280:720,drawbox=x=0:y=648:w=64:h=72:color=red:t=fill", "-fps_mode", "passthrough", "-preset", "veryfast", "-g", "15", "-bf", "0", ...h264, media("small-0.mp4")]);
// A recording that begins at 5 seconds, with a copy that does. Clips of it are counted from its own clock.
for (const name of ["large", "small"]) make(["-i", media(`${name}-0.mp4`), "-c", "copy", "-t", "12", "-output_ts_offset", "5", "-avoid_negative_ts", "disabled", "-movflags", "+faststart", media(`${name}-late.mp4`)]);
const maker = new URL("../../server/small.js", import.meta.url);
const made = [];
if (fs.existsSync(maker)) {
	const { copyOf } = await import(maker);
	for (const kind of ["mp4", "mkv", "ts"]) {
		make(["-i", media("large-0.mp4"), "-c", "copy", "-t", "3", "-output_ts_offset", "5", "-avoid_negative_ts", "disabled", "-muxdelay", "0", "-muxpreload", "0", media(`late.${kind}`)]);
		const why = await copyOf(media(`late.${kind}`), media(`late-small-${kind}.mp4`));
		if (why) throw Error(`The server makes no copy of late.${kind}: ${why}`);
		made.push([kind, `late-small-${kind}.mp4`]);
	}
} else console.log("       the server that makes light copies is not here yet: its own are not read");
for (const i of [1, 2]) for (const name of ["large", "small"]) fs.linkSync(media(`${name}-0.mp4`), media(`${name}-${i}.mp4`));

const files = [...[0, 1, 2].map((i) => ({ id: `large-${i}.mp4`, width: 3840, height: 2160 })), { id: "long.wav" }];
const copies = [0, 1, 2].map((i) => [`large-${i}.mp4`, `small-${i}.mp4`]);
const film = filmOf(10, "large", LARGE);
const round = (x, digits = 1) => Number(x.toFixed(digits));
const middle = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const t = tally();
const { server } = await serve();

async function run(name, hasCopies) {
	const { chrome, tab, said } = await open("hour.html", { gpu: true });
	const out = {};
	try {
		const ask = (call, x) => tab.evaluate(([call, x]) => window.check[call](x), [call, x]);
		const memory = async () => ({ ...(await tab.evaluate(() => window.check.now())), ...(await memoryOf(tab)) });
		const all = [{ when: "empty", ...(await memory()) }];
		if (hasCopies) await ask("light", copies);
		await ask("open", { text: film.text, files, first: film.at(40) });
		out.jumps = [];
		for (let i = 0; i < 12; i++) {
			out.jumps.push(...(await ask("jumps", [film.at(any(i + 100, film.seconds * FPS))])));
			all.push({ when: `jump ${i + 1}`, ...(await memory()) });
		}
		await new Promise((done) => setTimeout(done, 5500));
		all.push({ when: "at rest", ...(await memory()) });
		const most = (key) => Math.max(...all.map((one) => one[key]));
		const ms = out.jumps.map((one) => one.ms);
		out.most = most("page") + most("card");
		out.ms = middle(ms);
		t.check(out.jumps.every((one) => one.right), `${name}: each jump shows its frame`, `${round(middle(ms))} ms in the middle, ${round(Math.max(...ms))} at most`);
		// Of the file: the one that shows and one that was just left, each with the frames it has and those on their way.
		t.check(most("frameMB") < 420 && all.at(-1).decoders === 1, `${name}: jumping about leaves few frames`, `at most ${most("decoders")} decoders and ${most("frames")} frames of ${round(most("frameMB"))} MB; page and card ${round(out.most)} MB, empty ${round(all[0].page + all[0].card)}, at rest ${round(all.at(-1).page + all.at(-1).card)}; ${all.map((one) => `${one.when}: ${one.decoders}/${one.frames}`).join(", ")}`);

		const top = all.reduce((a, b) => (a.page + a.card > b.page + b.card ? a : b));
		console.log(`       ${name}, at most: ${Object.entries(top).map(([key, n]) => `${key} ${typeof n === "number" ? round(n) : n}`).join(", ")}`);
		out.drag = await ask("drag", { places: Array.from({ length: 60 }, (_, i) => 5 + i * 0.35) });
		// How many pictures come is up to the computer. That the file is left alone meanwhile is not.
		const isLeft = ({ light, file, large }) => light > 0 && !file.length && large === 0;
		const told = ({ pictures, seconds, light, all, file, large, frameMB, decoders }) => `${pictures} pictures in ${round(seconds)} s, ${light} of ${all} from a light copy, ${file.length} from the file${hasCopies && file.length ? ` (${file.join(", ")})` : ""}, ${large} frames of it decoded; ${round(frameMB)} MB of frames in ${decoders} decoders`;
		t.check(hasCopies ? isLeft(out.drag) : out.drag.light === 0, `${name}: dragged along the timeline`, told(out.drag));
		const calm = [];
		for (let i = 0; i < 5; i++) calm.push(await ask("calm", film.at(any(i + 300, film.seconds * FPS))));
		// The same place once more, and the frame after it: the file has them already.
		const here = any(304, film.seconds * FPS);
		calm.push(await ask("calm", film.at(here % (CUT * FPS) === CUT * FPS - 1 ? here : here + 1)));
		t.check(calm.every((one) => one.last?.right && !one.last.isLight && one.own !== null && one.own < 5000), `${name}: at rest the file itself shows, and the right frame of it`, calm.map((one) => `${one.small === null ? "" : `light after ${round(one.small)} ms, `}itself after ${one.own === null ? "never" : round(one.own)}`).join("; "));
		if (hasCopies) {
			t.check(calm.at(-1).small === null, "a step to the next frame shows the file at once");
			const slow = await ask("drag", { places: Array.from({ length: 20 }, (_, i) => 10 + i * 0.35), slow: 250 });
			t.check(isLeft(slow), "dragged where one picture takes 0.25 seconds to draw: it is not taken for being at rest", told(slow));
		}

		out.play = await ask("playLight", { from: 2, seconds: 10 });
		const { looks } = out.play;
		const late = looks.slice(Math.ceil(looks.length / 5));
		t.check(hasCopies ? late.length > 0 && late.every(Boolean) : !looks.some(Boolean), `${name}: played`, `${round(out.play.pictures)} pictures a second, ${looks.filter(Boolean).length} of ${looks.length} from a light copy, ${round(out.play.frameMB)} MB of frames in ${out.play.decoders} decoders at most`);
		if (hasCopies) t.check(out.play.frameMB < 420, "the file lets go of its frames when its light copy plays");
		await new Promise((done) => setTimeout(done, 1500));
		const exact = await ask("exact", { seconds: 8 });
		t.check(!exact.isLight && exact.asked === 0, `${name}: a still and an export take the file`, JSON.stringify(exact));

		if (hasCopies) {
			// Copies that are gone, come later, or cannot be read.
			await ask("light", [["large-0.mp4", "gone.mp4"], ["large-1.mp4", "long.wav"], ["large-2.mp4", "large-2.mp4"]]);
			const gone = await ask("jumps", [1, 7, 13, 19].map((second) => film.at(second * FPS)));
			const notes = await ask("notes");
			t.check(gone.every((one) => one.right && !one.last.isLight) && !notes.length, "a light copy that is missing, not a video or no smaller changes nothing and is no note", `${gone.map((one) => round(one.ms)).join(", ")} ms ${JSON.stringify(notes)}`);
			const asked = await ask("asked");
			t.check(asked < 40, "and is not asked for over and over", `${asked} times so far`);
			await ask("light", copies);
			const back = await ask("drag", { places: Array.from({ length: 50 }, (_, i) => 5 + i * 0.35) });
			t.check(back.light > 0, "one that is there later is used from then on", `${back.light} of ${back.all}`);
		}
		if (hasCopies) {
			const late = await ask("late", { file: "large-late.mp4", copy: "small-late.mp4", times: [5, 5.5, 7.2, 11, 16.9] });
			t.check(late.every((one) => one.own.n !== null && one.own.n === one.light.n && one.light.width === 1280 && one.own.width === 3840) && late[1].own.n === 15, "a file that begins at 5 seconds and its copy show the same frames", JSON.stringify(late.map((one) => [one.own.n, one.light.n])));
			// Copies as the server makes them, of files that keep a late beginning in different ways.
			for (const [kind, copy] of made) {
				const seen = await ask("late", { file: `late.${kind}`, copy, times: [5.2, 5.7, 6.2, 7.7] });
				// Where B-frames come first, a .ts begins some frames after 5 seconds.
				t.check(seen.every((one, i) => one.own.n !== null && Math.abs(one.own.n - [6, 21, 36, 81][i]) <= 6 && one.light.n === one.own.n && one.light.width === 1280), `a copy that the server made of a .${kind} that begins at 5 seconds shows the same frames`, JSON.stringify(seen.map((one) => [one.own.n, one.light.n])));
			}
			// The copies are thrown away while they play.
			await ask("light", copies);
			const playing = ask("playLight", { from: 2, seconds: 8 });
			await new Promise((done) => setTimeout(done, 1500));
			for (const i of [0, 1, 2]) fs.rmSync(media(`small-${i}.mp4`));
			const thrown = await playing;
			const after = await ask("jumps", [1, 7, 13, 19].map((second) => film.at(second * FPS + 7)));
			// What is read of a copy already may show until the picture is at rest.
			const rest = await ask("calm", film.at(25 * FPS));
			t.check(after.every((one) => one.right) && rest.last?.right && !rest.last.isLight && !(await ask("notes")).length, "copies that go away while they play: the files go on", `${thrown.looks.map((one) => (one ? "l" : "f")).join("")}, then ${after.map((one) => round(one.ms)).join(", ")} ms; at rest the file after ${round(rest.own ?? -1)}`);
		}
		const left = await ask("end");
		t.check(left.frames === 0 && left.decoders === 0, `${name}: nothing is left when it is closed`, JSON.stringify(left));
		const bad = said.filter((line) => /Uncaught|Unhandled|invalid/i.test(line));
		t.check(!bad.length, `${name}: nothing failed unseen`, bad.slice(0, 4).join(" | "));
	} catch (e) {
		t.fail(`${name}: ${String(e?.stack ?? e).slice(0, 1500)}`);
		console.log(said.slice(-10).join("\n"));
	} finally {
		await chrome.close();
	}
	return out;
}
const without = await run("without light copies", false);
const withThem = await run("with light copies", true);
if (without.play && withThem.play) t.check(withThem.play.pictures >= without.play.pictures * 0.95 && withThem.ms < without.ms + 30, "with light copies it plays and jumps no slower", `${round(withThem.play.pictures)} against ${round(without.play.pictures)} pictures a second, a jump ${round(withThem.ms)} against ${round(without.ms)} ms, page and card at most ${round(withThem.most)} against ${round(without.most)} MB`);
server.close();
console.log(t.failed ? `${t.failed} failed` : "all passed");
process.exit(t.failed ? 1 : 0);
