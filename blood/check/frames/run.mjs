// What one sees while editing is what comes out: draws made-up films as the preview does, exports them, and compares the
// pictures and the sounds of both. ffmpeg reads the files again.
//
//   SCRATCH=<a folder outside the repository, with core.wasm of reel> sh check/frames/make-media.sh     once: the media
//   SCRATCH=<the same> PACKAGES=<node_modules> node check/frames/run.mjs [name …]
//
// Without names, the films of `DAILY`: one for each way in which the two were or could be different, in two or three minutes.
// A name is that of a film or of a group in films.mjs (`one`, `sounds`, `sizes`, `rates`, `files`, `lens`, `small`, `pairs`),
// the beginning of one (`effect-`), or `all`.
//
//   PLAIN=1      as on a computer without a graphics card, which draws plain pictures of an export on a 2D canvas
//   SIZES=1,3    only draws each film as large as it is and three times as large, and compares those
//   KEEP=1       the pictures stay in SCRATCH/out, as RGBA
//   PART=1/2     the first of two parts, for two at once
import fs from "node:fs";
import path from "node:path";
import { open, scratch, serve } from "../sources/lib.mjs";
import { asVideo, compared, decoded, smaller } from "./compare.mjs";
import films, { FILES } from "./films.mjs";
import { apart, behind, heardIn, RATE, rawSound } from "./sounds.mjs";

const DAILY = `plain media-turned.mp4 media-clear.webm effect-cutout captions compound-half speed-ramp speed-backwards model-turns space lens-blur lens-glow
	size-361x641 rate-29.97-f60.mp4 file-part-29.97 file-fps-24 file-gif file-mixed file-no-card play-letters play-moves play-space sound-film-fast sound-reverb sound-robot sound-sat sound-compound`.split(/\s+/);

/** What a person may be asked not to see: levels of 255, as the mean of 8 by 8 points. */
const LIMITS = {
	// The preview and the picture an export is made of come from the same code: rounding alone.
	drawn: { most: 2, shift: 0.1 },
	// Without a card the export is drawn on a 2D canvas, which makes pictures smaller in a way of its own: single points may be
	// quite another, a square of them not.
	plainly: { most: 255, worst: 30, shift: 0.5 },
	// A small preview: the browser sets small letters up to half a point elsewhere.
	small: { worst: 24, shift: 1 },
	// An encoder loses fine noise. Another colour, contrast or moment is far more than that.
	written: { worst: 14, shift: 1.5 },
	// Of the points of a picture, while it plays.
	played: 0.0005,
	// Decibels under the sound itself: what plays is the mix, a part of a film is that part, and a video packs it.
	heard: { played: -60, part: -90, packed: -25 },
};

const out = path.join(scratch, "out");
fs.mkdirSync(out, { recursive: true });
const asked = process.argv.slice(2);
const names = asked.length ? asked : DAILY;
const unknown = names.filter((name) => name !== "all" && !films.some((film) => isAskedBy(film, name)));
if (unknown.length) {
	console.log(`no film ${unknown.join(", ")}`);
	process.exit(1);
}
function isAskedBy({ name, group = "one" }, wish) {
	return wish === "all" || name === wish || group === wish || (wish.endsWith("-") && name.startsWith(wish));
}
const [part, parts] = (process.env.PART ?? "1/1").split("/").map(Number);
const wanted = films.filter((film) => names.some((name) => isAskedBy(film, name))).filter((_, i) => i % parts === part - 1);
/** So much larger and smaller than the film, and nothing else of it. */
const sizes = process.env.SIZES?.split(",").map(Number);

const raw = (name) => fs.readFileSync(path.join(out, name));
const f = (x, digits = 1) => x.toFixed(digits);
const show = (c) => `${f(c.db)} dB, all of it by ${c.shift.map((x) => f(x)).join(" ")}, most ${f(c.worst, 0)} at ${c.where ?? "none"}, ${f(c.part * 100)} % by more than 10`;
const shift = (c) => Math.max(...c.shift.map(Math.abs));
const worstOf = (list) => list.reduce((a, b) => (b.worst > a.worst ? b : a));

const { server } = await serve();
const pages = new Map();
/**
 * The page of the check: with a card, or as if there were none. Then the browser draws its 2D canvases with the processor,
 * as it does on such a computer: else they lie where a card has them, and an encoder takes them as it does those of a card.
 * Letters stand where they belong, not on whole points: how far a browser moves them in a small picture depends on the computer and
 * on the file of the font, and would hide what the editor itself does there.
 */
async function pageOf(isPlain) {
	if (!pages.has(isPlain)) pages.set(isPlain, await open(`../frames/page.html${isPlain ? "?plain" : ""}`, { gpu: true, more: ["--font-render-hinting=none", ...(isPlain ? ["--disable-accelerated-2d-canvas"] : [])] }));
	return pages.get(isPlain).tab;
}

let failed = 0;
/** One line for a film, and one for each thing that is not right. */
function told(name, began, lines, wrong) {
	if (wrong.length) failed++;
	console.log(`${wrong.length ? "FAILS " : "ok    "} ${name} (${((Date.now() - began) / 1000).toFixed(1)} s)`);
	for (const one of lines) console.log(`         ${one}`);
	for (const one of wrong) console.log(`       ! ${one}`);
}

/** What is heard while it plays and what a video has, beside the sound alone without loss. */
async function sounds({ name, text, isOver = false, limits = {} }) {
	const allowed = { ...LIMITS.heard, ...limits };
	const [lines, wrong] = [[], []];
	const tab = await pageOf(false);
	const made = await tab.evaluate((x) => window.check.sounds(x), { id: name, text, files: FILES, asked: [{ as: "wav" }, { as: "mp4" }, { as: "webm" }, { as: "wav", from: 0.7, to: 1.3 }] });
	const [whole, mp4, webm, part] = made.exports.map((one) => heardIn(path.join(out, one.name)));
	const say = (what, { db, worst, at, missing }, most, more = "") => {
		lines.push(`${what} ${f(db)} dB apart, most ${worst.toFixed(4)} at ${at.toFixed(3)} s${more}`);
		if (!(db <= most) || missing) wrong.push(`${what} is another sound: ${f(db)} dB, ${most} allowed${missing ? `, ${missing} samples missing` : ""}`);
	};
	const live = rawSound(path.join(out, `${name}-h.f32`));
	// Over full level a file is held below it, which begins anew with a part; the loudspeaker just cuts off.
	if (!isOver) say("what plays", apart(whole, live, behind(whole, live, live.length / 2, -2400)), allowed.played);
	for (const [what, sound] of [["the mp4", mp4], ["the webm", webm]]) {
		const late = behind(whole, sound, 3000);
		say(what, apart(whole, sound, late, 960), allowed.packed, `, ${late} samples late`);
		if (Math.abs(late) > 48) wrong.push(`the sound of ${what} is ${late} samples late`);
	}
	say("a part", apart(part, whole.subarray(Math.round(0.7 * RATE) * 2), 0), allowed.part);
	for (const { name: of, problem } of made.notes) wrong.push(`${of}: ${problem}`);
	return [lines, wrong];
}

async function pictures(film) {
	const { name, text, width, height, fps, limits = {} } = film;
	const [lines, wrong] = [[], []];
	const isPlain = film.isPlain ?? !!process.env.PLAIN;
	const tab = await pageOf(isPlain);
	const shares = film.plays ? [] : (sizes ?? film.shares ?? [1, 0.5]);
	const count = Math.round((JSON.parse(text).metadata.duration / 120000) * fps);
	const middle = Math.floor(count / 2);
	const numbers = (film.pictures ?? [...new Set([0, Math.floor(count / 3), middle, middle + 1, count - 1])]).filter((n) => n < count);
	// As many bits as the export window gives a file of that size.
	const bitsOf = ({ width: w = width, height: h = height, fps: rate = fps }) => Math.round(Math.max(100000, 12e6 * ((w * h) / (1920 * 1080)) ** 0.95 * Math.max(rate / 30, 1)));
	// Four pictures of the middle are written, unless the film asks for other files.
	const files = sizes || film.plays ? [] : (film.asked ?? [{ from: middle / fps, to: Math.min(count, middle + 4) / fps, looks: [0, 1] }]).map((one) => ({ ...(one.as !== "gif" && { bitrate: bitsOf(one) }), ...one }));
	const made = await tab.evaluate((x) => window.check.film(x), { id: name, text, files: FILES, pictures: numbers, shares, asked: files, isStill: !!sizes, plays: film.plays });
	for (const fault of made.faults) wrong.push(`the card says: ${fault}`);
	for (const { name: of, problem } of made.notes) wrong.push(`${of}: ${problem}`);

	// The preview beside the picture that an export is made of, and a small one beside the large one made smaller.
	const [drawn, small, written] = [[], [], []];
	const most = Math.max(...shares);
	for (const shown of made.shown) {
		const still = raw(`${name}-s${shown.share}-${shown.index}.raw`);
		if (shown.name) drawn.push(compared(raw(shown.name), still, shown.width, shown.height));
		if (shown.left && shown.left.sources + shown.left.spaces > 0) wrong.push(`picture ${shown.index} lacks something: ${JSON.stringify(shown.left)}`);
		if (shown.share === most) continue;
		const large = [width, height].map((side) => Math.round(side * most));
		small.push(compared(still, smaller(raw(`${name}-s${most}-${shown.index}.raw`), ...large, shown.width, shown.height), shown.width, shown.height));
	}
	if (drawn.length) {
		const limit = LIMITS[isPlain ? "plainly" : "drawn"];
		lines.push(`the preview  ${show(worstOf(drawn))}`);
		if (drawn.some((one) => one.most > limit.most || one.worst > (limit.worst ?? 255) || shift(one) > limit.shift)) wrong.push("the preview shows another picture than the export is made of");
	}
	if (small.length) {
		const worst = limits.small ?? LIMITS.small.worst;
		lines.push(`a small one  ${show(worstOf(small))}`);
		if (small.some((one) => one.worst > worst || shift(one) > LIMITS.small.shift)) wrong.push(`a small preview shows another picture than a large one, ${worst} allowed`);
	}

	// The files beside what the film shows at the moments of their pictures.
	for (const [i, one] of made.exports.entries()) {
		const { from = 0, to = made.seconds, fps: rate = fps, width: w = width, height: h = height, as = "mp4" } = one.given;
		const { looks } = files[i];
		const { list, told: says, count: packets } = decoded(path.join(out, one.name), looks, [w, h]);
		const due = Math.round((to - from) * rate);
		if (packets !== due) wrong.push(`the ${as} has ${packets} pictures, not ${due}`);
		if (as !== "gif" && (says.color_range !== "tv" || says.color_space !== "bt709")) wrong.push(`the ${as} is not written as an HD video: ${says.color_range}, ${says.color_space}`);
		looks.forEach((nth, k) => {
			if (!list[k]) return wrong.push(`the ${as} lacks picture ${nth}`);
			const there = raw(`${name}-x${i}-${nth}.raw`);
			const best = as === "gif" ? there : asVideo(there, [w, h]);
			// How near both are looked at: nobody sees a single point of a video that moves.
			const half = [w, h].map((side) => Math.max(1, Math.floor(side / 2)));
			const far = compared(smaller(best, w, h, ...half), smaller(list[k], w, h, ...half), ...half);
			written.push(far);
			if (far.worst > (limits.written ?? LIMITS.written.worst) || shift(far) > LIMITS.written.shift) wrong.push(`picture ${nth} of the ${as} is another one: ${show(far)}`);
		});
	}
	if (written.length) lines.push(`the file     ${show(worstOf(written))}`);

	if (film.plays) {
		const off = made.played.filter((one) => one.off > LIMITS.played);
		lines.push(`played, ${made.played.length} pictures looked at, so many pictures off: ${made.played.map(({ near }) => near).join(" ")}`);
		if (made.played.length < 2) wrong.push("nothing was seen while it played");
		for (const one of off) wrong.push(`while it plays, picture ${one.index} is another one: ${f(one.off * 100, 2)} % of its points`);
	}
	return [lines, wrong];
}

for (const film of wanted) {
	const began = Date.now();
	try {
		const [lines, wrong] = await (film.isSound ? sounds : pictures)(film);
		told(film.name, began, lines, wrong);
	} catch (e) {
		told(film.name, began, [], [`it broke: ${String(e?.message ?? e).slice(0, 500)}`]);
	}
	if (!process.env.KEEP) for (const file of fs.readdirSync(out)) if (file.startsWith(`${film.name}-`) && /^-([psxr][\d.]*-\d+\.raw|h\.f32)$/.test(file.slice(film.name.length))) fs.rmSync(path.join(out, file));
}
for (const { chrome } of pages.values()) await chrome.close();
server.close();
console.log(failed ? `${failed} of ${wanted.length} failed` : `all ${wanted.length} films are what one sees`);
process.exit(failed ? 1 : 0);
