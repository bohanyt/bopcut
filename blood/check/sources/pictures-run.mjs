// Asks for the made-up pictures and paints every shape in Chrome; the pictures of the shapes are for a person.
//
//   SCRATCH=<a folder outside the repository, with media/ from make-media.sh> node pictures-run.mjs
//
// The pictures go to SCRATCH/sources/graphics/<case>.png.

import fs from "node:fs";
import path from "node:path";
import { keep, open, scratch, serve, tally } from "./lib.mjs";
import { SHAPES } from "./picture-cases.mjs";

const media = path.join(scratch, "media");
// A photo taken with the camera on its side: the file says "turn me", in the way cameras write it.
const jpeg = fs.readFileSync(path.join(media, "still.jpg"));
const turn = Buffer.from([0xff, 0xe1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x12, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00, 0x06, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
fs.writeFileSync(path.join(media, "turned.jpg"), Buffer.concat([jpeg.subarray(0, 2), turn, jpeg.subarray(2)]));
fs.writeFileSync(path.join(media, "sticker.svg"), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="5" fill="#00ff00"/><rect y="5" width="10" height="5" fill="#ff00ff"/></svg>');

const t = tally();
const near = (a, b, by = 40) => a.every((v, i) => Math.abs(v - b[i]) <= by);
const colorOf = (c) => (c === null ? [0, 0, 0, 0] : typeof c === "string" ? [1, 3, 5, 7].map((i) => Number.parseInt(c.slice(i, i + 2), 16)) : c);
const [RED, BLUE] = [[255, 0, 0, 255], [0, 0, 255, 255]];

const { server } = await serve();
const { chrome, tab, said } = await open("pictures.html");
try {
	// The numbers of a path: a circle of two arcs is as long as a circle, and a closed line comes back.
	const circle = (await tab.evaluate(() => window.check.path("M 10 50 A 40 40 0 1 1 90 50 A 40 40 0 1 1 10 50 Z")))[0];
	let length = 0;
	for (let i = 1; i < circle.length; i++) length += Math.hypot(circle[i][0] - circle[i - 1][0], circle[i][1] - circle[i - 1][1]);
	t.check(Math.abs(length - 2 * Math.PI * 40) < 0.5, "a circle of two arcs is as long as a circle", `${length.toFixed(2)} of ${(2 * Math.PI * 40).toFixed(2)}`);
	const two = await tab.evaluate(() => window.check.path("M0 0h10v10zm20,0l5-5 5 5"));
	t.check(two.length === 2 && two[0].length === 4 && two[1].length === 3 && two[1][2][0] === 30, "relative commands and numbers without spaces between", JSON.stringify(two));

	const ask = (what) => tab.evaluate((x) => window.check.picture(x), what);
	const sides = [[0.25, 0.5], [0.75, 0.5]];
	for (const name of ["still.png", "still.jpg"]) {
		const out = await ask({ name, points: sides });
		t.check(!out.none && out.width === 64 && out.height === 32 && near(out.colors[0], RED) && near(out.colors[1], BLUE), `${name}: red on the left, blue on the right`, JSON.stringify(out));
	}
	const turned = await ask({ name: "turned.jpg", points: [[0.5, 0.25], [0.5, 0.75]] });
	t.check(!turned.none && turned.width === 32 && turned.height === 64 && near(turned.colors[0], RED) && near(turned.colors[1], BLUE), "a photo that says it lies on its side stands upright: red above, blue below", JSON.stringify(turned));
	const big = await ask({ name: "big.png", points: [[0.5, 0.5]] });
	t.check(!big.none && big.width === 4096 && Math.abs(big.height - 68) <= 1, "a picture of 6,000 pixels is kept at 4,096", `${big.width}x${big.height}`);
	const sticker = await ask({ kind: "sticker", name: "sticker.svg", points: [[0.5, 0.25], [0.5, 0.75]] });
	t.check(!sticker.none && sticker.width >= 256 && near(sticker.colors[0], [0, 255, 0, 255]) && near(sticker.colors[1], [255, 0, 255, 255]), "a sticker that is a drawing gets pixels", JSON.stringify(sticker));
	for (const name of ["broken.png", "missing.png"]) {
		const out = await ask({ name });
		t.check(out.none && out.notes.length === 1 && out.notes[0].startsWith("This picture cannot be shown"), `${name} is left out and says why`, JSON.stringify(out));
	}
	// A moving picture: 8 frames of a tenth of a second, each with its number as bars; it goes round.
	const bars = [0, 1, 2, 3].map((i) => [(i + 0.5) / 4, 0.5]);
	for (const name of ["moving.gif", "moving.webp"]) {
		if (!fs.existsSync(path.join(media, name))) {
			console.log(`       ${name} was not made here`);
			continue;
		}
		const got = [];
		const times = [null, 0, 0.05, 0.1, 0.35, 0.79, 0.8, 1.25, -0.05];
		for (const seconds of times) {
			const out = await ask({ name, seconds, exact: true, points: bars });
			got.push(out.none ? "none" : out.colors.reduce((n, c, i) => n + (c[0] > 128 ? 1 << i : 0), 0));
		}
		t.check(got.join(" ") === "0 0 0 1 3 7 0 4 7", `${name}: the frame of each moment`, `at ${times.join(", ")} s: ${got.join(" ")}`);
	}

	for (const c of SHAPES) {
		const out = await tab.evaluate((x) => window.check.graphic(x), c);
		if (out.none) {
			t.fail(`${c.name}: nothing was painted ${out.notes.join(" ")}`);
			continue;
		}
		keep("graphics", `${c.name}.png`, out.png);
		const notes = [`${out.width}x${out.height}`, `${Math.round(out.size[0])}x${Math.round(out.size[1])} in the frame`, `area ${Math.round(out.area)}`];
		let isRight = true;
		const wrong = (text) => {
			isRight = false;
			notes.push(text);
		};
		if (out.again !== 0) wrong(`painted ${out.again} times more for 60 frames that show the same`);
		if (out.longest > 4096) wrong(`a canvas of ${out.longest} was made for it`);
		// One of an older project is cut at its box, as it was there.
		if (out.edge > 0 && !c.settings.ofBox) wrong(`${out.edge} pixels at the picture's edge: something is cut off`);
		if (c.area && Math.abs(out.area - c.area) > c.area * 0.015) wrong(`its area should be ${Math.round(c.area)}`);
		if (c.between && !(out.area > c.between[0] && out.area < c.between[1])) wrong(`its area should lie between ${c.between.map(Math.round).join(" and ")}`);
		if (c.pixels && Math.abs(out.pixels - c.pixels) > 0.02) wrong(`painted with ${out.pixels.toFixed(2)} pixels for each of the frame, not ${c.pixels}`);
		(c.at ?? []).forEach(([x, y, color], i) => {
			if (!near(out.colors[i], colorOf(color), 48)) wrong(`at ${Math.round(x)}, ${Math.round(y)} it is ${out.colors[i]}, not ${colorOf(color)}`);
		});
		t.check(isRight, c.name, notes.join(", "));
	}
	const moving = (what) => tab.evaluate((x) => window.check.moving(x), what);
	const base = { width: 400, height: 300, duration: 1, settings: {} };
	/** Most and least of the box each hit effect covers in its middle, and whether it is all gone at the end. */
	const HITS = { "hit-burst": [0.08, 0.6], "speed-lines": [0.05, 0.5], sparkles: [0.004, 0.2], slash: [0.02, 0.2], "smoke-puff": [0.1, 0.6], "smoke-ring": [0.04, 0.5], splash: [0.01, 0.3] };
	const kinds = Object.entries(HITS).map(async ([kind, [least, most]]) => {
		const times = [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1];
		const [one, other, fast] = await Promise.all([moving({ ...base, kind, times, keep: times.slice(1, 6) }), moving({ ...base, kind, times: [0.25], settings: { seed: 7, angle: 50 } }), moving({ ...base, kind, duration: 0.5, times: [0.125] })]);
		const out = one.out;
		for (const o of out) if (o.png) keep("graphics", `${kind}-${o.seconds}.png`, o.png);
		const middle = out[2];
		const stays = kind === "speed-lines";
		const isRight = out.every((o) => o.isSame && (stays || o.edge === 0)) && middle.share > least && middle.share < most && (stays || out.at(-1).area < 1) && (kind === "slash" || Math.abs(other.out[0].area - middle.area) > 1) && (kind === "slash" || kind === "sparkles" || kind === "splash" ? Math.abs(fast.out[0].area - middle.area) < 1 : true);
		t.check(isRight, `${kind} plays once over its clip, the same each time, inside its box`, `covers ${out.map((o) => (o.share * 100).toFixed(1)).join(" ")} % at ${times.join(" ")} s; another seed or angle ${(other.out[0].share * 100).toFixed(1)}; in a clip half as long ${(fast.out[0].share * 100).toFixed(1)}; ${out.reduce((n, o) => n + o.edge, 0)} pixels at the edge`);
	});
	await Promise.all(kinds);
	const lines = (await moving({ ...base, kind: "speed-lines", times: [0.5, 0.52, 0.57, 0.6], settings: { opening: 60 }, parts: [{ round: 0.59 }] })).out;
	t.check(lines.every((o) => o.parts[0] === 0) && lines[0].version === lines[2].version && lines[3].version > lines[0].version, "speed lines leave their opening clear and change 12 times a second", lines.map((o) => `${o.seconds}: ${o.version}`).join(", "));
	const flat = (await moving({ ...base, kind: "speed-lines", times: [0.5], settings: { kind: "straight", angle: 20 }, keep: [0.5] })).out[0];
	keep("graphics", "speed-lines-straight.png", flat.png);
	t.check(flat.share > 0.04 && flat.share < 0.5, "straight speed lines", `${(flat.share * 100).toFixed(1)} %`);

	const HANDS = ["hand-circle", "hand-underline", "hand-box", "hand-arrow", "hand-brackets"];
	for (const kind of HANDS) {
		const times = [0, 0.2, 0.4, 0.8, 1.5];
		const out = (await moving({ ...base, height: kind === "hand-underline" ? 60 : 300, kind, duration: 3, times, keep: [0.4, 1.5] })).out;
		for (const o of out) if (o.png) keep("graphics", `${kind}-${o.seconds}.png`, o.png);
		const areas = out.map((o) => o.area);
		t.check(out.every((o) => o.isSame && o.edge === 0) && areas[0] === 0 && areas[1] > 0 && areas[2] >= areas[1] && areas[3] >= areas[2] && areas[4] === areas[3] && out[4].version === out[3].version, `${kind} draws itself on and then stays`, `area ${areas.map(Math.round).join(" ")} at ${times.join(" ")} s, ${out.reduce((n, o) => n + o.edge, 0)} pixels at the edge`);
	}
	const clean = { roughness: 0, passes: 1, strokeWidth: 10 };
	const area = (length) => length * 10 + Math.PI * 25;
	const line = (await moving({ ...base, height: 60, kind: "hand-underline", duration: 3, times: [0.4, 1], settings: clean })).out;
	t.check(Math.abs(line[0].area - area(200)) < 20 && Math.abs(line[1].area - area(400)) < 20, "without roughness a line is clean, and half of it is there at half its time", `${line.map((o) => Math.round(o.area)).join(" ")} of ${Math.round(area(200))} ${Math.round(area(400))}`);
	const quick = (await moving({ ...base, height: 60, kind: "hand-underline", duration: 0.4, times: [0.2], settings: clean })).out[0];
	const held = (await moving({ ...base, height: 60, kind: "hand-underline", duration: 3, times: [2], settings: { ...clean, drawProgress: 0.5 } })).out[0];
	const atOnce = (await moving({ ...base, height: 60, kind: "hand-underline", duration: 3, times: [0], settings: { ...clean, drawTime: 0 } })).out[0];
	t.check([quick, held].every((o) => Math.abs(o.area - area(200)) < 20) && Math.abs(atOnce.area - area(400)) < 20, "in a short clip it is drawn over the clip; drawProgress holds it; without a drawing time it is there at once", [quick, held, atOnce].map((o) => Math.round(o.area)).join(" "));
	const thrice = (await moving({ ...base, kind: "hand-circle", duration: 3, times: [2], settings: { ...clean, passes: 3 }, parts: [{ round: 0.93 }] })).out[0];
	t.check(thrice.parts[0] === 0, "a clean loop is one ellipse however often it is traced", `area ${Math.round(thrice.area)}`);
	const upper = [0, -1, 1, 0.45];
	const lower = [0, 0.55, 1, 2];
	const [bowed, sunk] = await Promise.all([0.8, -0.8].map(async (bend) => (await moving({ ...base, kind: "hand-arrow", duration: 3, times: [2], settings: { ...clean, bend, headSize: 4 }, parts: [upper, lower] })).out[0]));
	t.check(bowed.parts[0] > 20 * bowed.parts[1] && sunk.parts[1] > 20 * sunk.parts[0], "an arrow bows toward the top, and the other way below 0", JSON.stringify([bowed.parts, sunk.parts].map((p) => p.map(Math.round))));
	const half = (await moving({ ...base, kind: "hand-brackets", duration: 3, times: [2], settings: { sides: "left" }, parts: [[-1, -1, 0.5, 2], [0.5, -1, 2, 2]] })).out[0];
	t.check(half.parts[0] > 1000 && half.parts[1] === 0, "a bracket on one side only");
	const emoji = (what) => tab.evaluate((x) => window.check.emoji(x), what);
	const signs = { cat: "emoji:\u{1F431}", number: "emoji:1f525", heart: "emoji:\u2764", worker: "emoji:1f468-200d-1f4bb", flag: "flags:id" };
	const inks = {};
	for (const [name, id] of Object.entries(signs)) {
		const out = await emoji({ name: id });
		if (out.png) keep("graphics", `emoji-${name}.png`, out.png);
		const [left, top, right, bottom] = out.ink ?? [1, 1, 0, 0];
		inks[name] = out;
		// Whole, in the middle, and as large as its box lets it be.
		const fits = Math.max(right - left, bottom - top) > 0.95 && Math.abs(left + right - 1) < 0.04 && Math.abs(top + bottom - 1) < 0.04;
		t.check(!out.none && fits && out.colors > 1 && out.painted === 1 && out.notes.length === 0, `the emoji "${id}" fills its box, in colour, and is painted once`, JSON.stringify({ ...out, png: undefined }));
	}
	const large = await emoji({ name: signs.cat, look: 4 });
	t.check(large.width >= 800 && large.size[0] === 200, "an emoji four times as large is painted with as many pixels", `${large.width} pixels`);
	const wide = await emoji({ name: signs.cat, width: 300, height: 100 });
	t.check(wide.ink[3] - wide.ink[1] > 0.95 && Math.abs(wide.ink[2] - wide.ink[0] - 1 / 3) < 0.05, "in a wide box an emoji keeps its shape", JSON.stringify(wide.ink));
	const round = await emoji({ name: "shapes:circle" });
	t.check(!round.none && round.colors === 1 && round.ink.join() === "0,0,1,1", "a plain shape needs no file", JSON.stringify({ ...round, png: undefined }));
	const odd = await emoji({ name: "emoji:\u{1FAFF}" });
	t.check(odd.none && odd.notes.length === 1 && odd.notes[0].includes("no picture of"), "a sign the font does not have is left out and told", JSON.stringify(odd));
	const other = await emoji({ name: "noto:cat-face" });
	const lacking = await ask({ kind: "sticker", name: "noto:cat-face" });
	t.check(!other.draws && lacking.none && lacking.notes.length === 1, "a sticker whose picture nobody has is no emoji, and is told", JSON.stringify([other, lacking]));

	const unknown = await tab.evaluate(() => window.check.unknown());
	t.check(unknown.none && unknown.notes.length === 1, "a kind that is not painted yet is left out and named once", unknown.notes.join(" "));
} catch (e) {
	t.fail(String(e?.stack ?? e).slice(0, 2000));
	console.log(said.slice(-20).join("\n"));
} finally {
	await chrome.close();
	server.close();
}
console.log(t.failed ? `${t.failed} failed` : "all passed");
process.exit(t.failed ? 1 : 0);
