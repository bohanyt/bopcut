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
		if (out.edge > 0) wrong(`${out.edge} pixels at the picture's edge: something is cut off`);
		if (c.area && Math.abs(out.area - c.area) > c.area * 0.015) wrong(`its area should be ${Math.round(c.area)}`);
		if (c.between && !(out.area > c.between[0] && out.area < c.between[1])) wrong(`its area should lie between ${c.between.map(Math.round).join(" and ")}`);
		if (c.pixels && Math.abs(out.pixels - c.pixels) > 0.02) wrong(`painted with ${out.pixels.toFixed(2)} pixels for each of the frame, not ${c.pixels}`);
		(c.at ?? []).forEach(([x, y, color], i) => {
			if (!near(out.colors[i], colorOf(color), 48)) wrong(`at ${Math.round(x)}, ${Math.round(y)} it is ${out.colors[i]}, not ${colorOf(color)}`);
		});
		t.check(isRight, c.name, notes.join(", "));
	}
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
