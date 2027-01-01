// The sound drawn on the clips: it follows what is done to a clip, it is sharp, and a file is heard once. And the line
// over it that is pulled for the volume.
import { equal } from "../lib/checks.mjs";
import { Hand } from "../lib/hand.mjs";
import { project, scene, track, video } from "../lib/project.mjs";
import { knocks, talk, wav } from "../lib/sounds.mjs";

export const seconds = 175;

const S = 120_000;
/** How loud the file is, for 2 seconds each. */
const STEPS = [0.05, 0.9, 0.2, 0.5];
const LONG = STEPS.length * 2;
const inFile = (second) => STEPS[Math.floor(second / 2)] ?? 0;
const steps8 = (t) => inFile(t) * Math.sin(t * 440 * 2 * Math.PI);

const sound = (mediaId) => ({ type: "audio", sourceType: "upload", mediaId });
/** A part of a file of `long` seconds, in seconds. */
const clip = (id, name, what, start, duration, { trim = 0, rate = 1, params = {}, long = LONG } = {}) => ({
	id, name, ...what, startTime: start * S, duration: duration * S, sourceDuration: long * S, trimStart: trim * S, trimEnd: Math.max(0, long - trim - duration * rate) * S,
	...(rate !== 1 && { retime: { rate } }), params,
});
const DRAWN = project("Drawn", [
	scene("s", "Main scene", [], track("t0", "Video", "video", []), [
		track("t1", "One", "audio", [clip("plain", "All", sound("a1"), 0, 8), clip("cut", "Cut", sound("a1"), 9, 4, { trim: 3 })]),
		track("t2", "Two", "audio", [clip("fast", "Fast", sound("a1"), 0, 4, { rate: 2 }), clip("back", "Back", sound("a1"), 5, 8, { params: { "place.back": LONG * S } })]),
		track("t3", "Three", "audio", [clip("soft", "Soft", sound("a1"), 0, 8, { params: { volume: -12 } }), clip("fades", "Fades", sound("a1"), 9, 8, { params: { fadeIn: 4, fadeOut: 2 } })]),
		track("t4", "Four", "audio", [clip("off", "Off", sound("a1"), 0, 8, { params: { muted: true } })]),
	], { isMain: true }),
]);

/** Points of the window of 1100 wide in the style of the editor, see `wave_high` and `wave_ink` in editor/waves.blood. */
const HIGH = 13;
const FOOT = 2;
const INK = [170, 206, 192];
const PALE = [90, 159, 133];
const VIDEO_INK = [178, 197, 225];
const heightOf = (loud) => Math.max(1, Math.min(1, loud) ** 0.65 * HIGH);

/** How loud a clip of the project is `t` seconds after its start. */
function loudAt({ duration, trimStart, retime, params }, t) {
	const shown = trimStart / S + t * (retime?.rate ?? 1);
	const back = params["place.back"];
	let gain = 10 ** ((params.volume ?? 0) / 20);
	if (params.fadeIn) gain *= Math.min(1, t / params.fadeIn);
	if (params.fadeOut) gain *= Math.min(1, (duration / S - t) / params.fadeOut);
	return inFile(back ? back / S - shown : shown) * gain;
}

export default async function (first, check, { steps }) {
	if (!steps) {
		await check("the server of the steps runs", () => {
			throw Error("CORE_WASM is not set: see check/run.mjs");
		});
		return;
	}
	const id = `drawn-${Date.now().toString(36)}`;
	await steps.make(id, JSON.stringify(DRAWN));
	steps.fill(id, [{ id: "a1", name: "steps.wav", kind: "audio", duration: LONG, audio: 1, bytes: wav(LONG, steps8) }]);
	const page = await first.another({ project: null });
	const { tab } = page;
	const counted = () => tab.evaluate(() => ({ ...editor.waves }));
	const text = async () => JSON.parse(await tab.evaluate(() => editor.projectText())).scenes[0].tracks;
	const one = async (name) => {
		const { overlay, main, audio } = await text();
		return [...overlay, main, ...audio].flatMap((row) => row.elements).find((clip) => clip.name === name);
	};
	/** How high the ink stands in every column of a clip, in points, out of a picture that was taken with `look`. */
	const heights = async (shot, name, ink = INK, scale = 1, on = page) => {
		const { x, y, width, height } = await on.clip(name);
		return on.eye.evaluate(
			([shot, x, foot, wide, tall, ink, thick]) => {
				const { data, width } = seen[shot];
				// The line of the volume lies over the drawing.
				const isLine = (x, y) => [0, 1, 2].every((k) => data[(y * width + x) * 4 + k] > 240);
				const isInk = (x, y) => ink.every((c, k) => Math.abs(data[(y * width + x) * 4 + k] - c) < 26);
				return Array.from({ length: wide }, (_, i) => {
					let high = 0;
					for (;;) {
						while (high < tall && isInk(x + i, foot - 1 - high)) high++;
						let over = 0;
						while (over < thick && isLine(x + i, foot - 1 - high - over)) over++;
						if (!over || !isInk(x + i, foot - 1 - high - over)) return high;
						high += over;
					}
				});
			},
			[shot, ...[x, y + height - FOOT, width, height].map((v) => Math.round(v * scale)), ink, scale],
		).then((all) => all.map((high) => high / scale));
	};
	/** Compares the drawing of a clip with its file at every half second, a little beside the steps. */
	const follows = async (shot, name, ink, scale, on) => {
		const host = await one(name);
		const all = await heights(shot, name, ink, scale, on);
		const long = host.duration / S;
		const got = [];
		for (let t = 0.25; t < long; t += 0.5) {
			const i = Math.round((t / long) * all.length);
			// The letters of the name can cover a column.
			const high = Math.max(...all.slice(Math.max(0, i - 2), i + 3));
			const wanted = heightOf(loudAt(host, t));
			got.push(high.toFixed(1));
			if (Math.abs(high - wanted) > 1.6) throw Error(`${name} is ${high} high ${t} s after its start, expected ${wanted.toFixed(1)}; ${got.join(" ")}`);
		}
		return got.filter((_, i) => i % 2).join(" ");
	};

	await page.openShared(id);
	// A clip under the pointer has other colours.
	await tab.mouse.move(600, 200);
	await page.wait(200);

	await check("a clip shows how loud its part of the file is", async () => {
		await page.look("clips");
		await follows("clips", "All");
		return follows("clips", "Cut");
	});
	await check("at double speed, and backwards", async () => {
		const fast = await follows("clips", "Fast");
		return `${fast}, ${await follows("clips", "Back")}`;
	});
	await check("with the volume of the clip and its fades", async () => {
		const soft = await follows("clips", "Soft");
		return `${soft}, ${await follows("clips", "Fades")}`;
	});
	await check("what is muted is pale", async () => {
		await follows("clips", "Off", PALE);
		await page.press("Mute One");
		await tab.mouse.move(600, 200);
		await page.settle();
		await page.look("muted");
		await follows("muted", "Cut", PALE);
		await page.key("Control+z");
		await page.settle();
		await page.look("clips");
		await follows("clips", "Cut");
	});
	await check("an edge that is dragged takes it along, and the file is not heard again", async () => {
		const before = await counted();
		equal(before.heard, 1, "files heard for all of these clips");
		const { x, y, width, height } = await page.clip("Cut");
		const middle = y + height / 2;
		const apart = width / 4;
		await page.drag([x + 2, middle], [x + 2 + apart, middle], { drop: false });
		await page.look("dragged");
		await tab.mouse.up();
		await tab.mouse.move(600, 200);
		await page.key("Escape");
		// The ring around what the keyboard is at lies over the drawing.
		await tab.evaluate(() => document.activeElement?.blur());
		await page.settle();
		const { trimStart, duration } = await one("Cut");
		if (trimStart <= 3.5 * S || duration >= 3.5 * S) throw Error(`it begins ${trimStart / S} s into its file, ${duration / S} s long`);
		await page.look("trimmed");
		const shown = await follows("trimmed", "Cut");
		await page.key("Control+z");
		equal(JSON.stringify(await counted()), JSON.stringify(before), "files heard");
		return shown;
	});
	await check("the steps stay sharp from close by and on a screen with two pixels per point", async () => {
		const edges = async (shot, scale, on) => {
			const all = await heights(shot, "All", INK, scale, on);
			// The second after the first step up, where nothing covers it.
			const up = all.findIndex((high, i) => i > 4 * scale && high > heightOf(0.7));
			const between = all.slice(up - 3, up + 3).filter((high) => high > heightOf(0.05) + 1.5 && high < heightOf(0.9) - 1.5).length;
			if (up < 0 || between > 1) throw Error(`${between} columns between the steps, at ${up}: ${all.slice(Math.max(0, up - 6), up + 6).join(" ")}`);
		};
		await edges("clips", 1);
		await page.press("Zoom in");
		await tab.mouse.move(600, 200);
		await page.settle();
		await page.look("closer");
		await edges("closer", 1);
		await page.press("Zoom out");
		const fine = await first.another({ project: null, sharpness: 2 });
		try {
			await fine.openShared(id);
			await fine.tab.mouse.move(600, 200);
			await fine.settle();
			await fine.look("sharp");
			await follows("sharp", "All", INK, 2, fine);
			await edges("sharp", 2, fine);
		} finally {
			await fine.close();
		}
	});
	await check("scrolling, zooming and playing hear nothing again", async () => {
		await page.press("Zoom in");
		await tab.mouse.move(600, 480);
		await tab.mouse.wheel(300, 0);
		await page.settle();
		await tab.mouse.wheel(-900, 0);
		await page.press("Zoom out");
		await page.key("Space");
		await page.wait(600);
		await page.key("Space");
		await page.settle();
		const { heard } = await counted();
		equal(heard, 1, "files heard");
	});
	await check("the page knows the sound when it comes back", async () => {
		await page.open(tab.url().split("?")[0], null);
		await page.openShared(id);
		await tab.mouse.move(600, 200);
		await page.wait(200);
		const { heard, kept } = await counted();
		equal(`${heard}, ${kept}`, "1, 1", "files asked for, and known");
		await page.look("again");
		return follows("again", "All");
	});
	/** The line of a clip in a picture of the window: how far its one light row is from the top of the clip. The border of a selected one is light too. */
	const lineOf = async (shot, name, scale = 1, on = page) => {
		const { x, y, width, height } = await on.clip(name);
		return on.eye.evaluate(
			([shot, x, y, wide, tall, edge]) => {
				const { data, width } = seen[shot];
				wide = Math.min(wide, width - x);
				const rows = [];
				for (let down = edge; down < tall - edge; down++) {
					let light = 0;
					for (let i = 4; i < wide - 4; i++) if ([0, 1, 2].every((k) => data[((y + down) * width + x + i) * 4 + k] > 240)) light++;
					if (light > (wide - 8) * 0.8) rows.push(down);
				}
				return rows;
			},
			[shot, ...[x, y, width, height, 3].map((v) => Math.round(v * scale))],
		).then((rows) => rows.map((row) => row / scale));
	};
	const volume = async (name) => (await one(name)).params.volume ?? 0;
	await check("the line over a sound is pulled for its volume, and says it beside the pointer", async () => {
		const start = await lineOf("again", "All");
		equal(start.length, 1, "light rows over the clip");
		const { x, y, width } = await page.clip("All");
		const from = [x + width * 0.3, y + start[0] + 0.5];
		await page.drag(from, [from[0], from[1] + 35], { drop: false });
		await page.look("pulled");
		equal(await volume("All"), -12, "dB while it is pulled by 35 points");
		await tab.mouse.up();
		await tab.mouse.move(600, 200);
		await page.settle();
		await page.look("lower");
		const now = await lineOf("lower", "All");
		if (!(now[0] > start[0])) throw Error(`the line was at ${start[0]} and is at ${now}`);
		const shown = await follows("lower", "All");
		await page.key("Control+z");
		equal(await volume("All"), 0, "dB after undo");
		await page.key("Control+y");
		equal(await volume("All"), -12, "dB after redo");
		await tab.mouse.dblclick(from[0], y + now[0] + 0.5);
		await page.settle();
		equal(await volume("All"), 0, "dB after a double press");
		await page.key("Control+z");
		await page.key("Control+z");
		return shown;
	});
	await check("sideways the same press moves the clip, and a clip with volume keys has no line", async () => {
		const { x, y, width } = await page.clip("Soft");
		const [at] = await lineOf("again", "Soft");
		await page.drag([x + width * 0.3, y + at + 0.5], [x + width * 0.3 + 12, y + at + 2]);
		const moved = await one("Soft");
		if (!(moved.startTime > 0)) throw Error("the clip did not move");
		equal(moved.params.volume, -12, "its volume");
		await page.key("Control+z");
		await tab.evaluate(async () => (await import("./projects.js")).post("animation.keys", { clip: "soft", set: "volume", keys: [[0.5, -12], [4, 0]] }));
		await tab.mouse.move(600, 200);
		await page.settle();
		await page.look("keyed");
		equal((await lineOf("keyed", "Soft")).length, 0, "lines over it");
		await page.key("Control+z");
	});
	await check("a finger pulls the knob on the selected clip, and the film stays where it is", async () => {
		const phone = await first.another({ project: null, hand: [390, 844], sharpness: 2 });
		const hand = new Hand(phone);
		try {
			await phone.openShared(id);
			await phone.settle();
			const loud = async () => JSON.parse(await phone.tab.evaluate(() => editor.projectText())).scenes[0].tracks.audio[0].elements[0].params.volume ?? 0;
			const before = await phone.clip("All");
			await hand.tap(before.x + 60, before.y + before.height / 2);
			await phone.settle();
			await phone.look("knob");
			const [at] = await lineOf("knob", "All", 2, phone);
			// A quarter into the part of it that is in view.
			const seen = [Math.max(before.x, 0), Math.min(before.x + before.width, 390)];
			const knob = [seen[0] + (seen[1] - seen[0]) / 4, before.y + at];
			const { playhead } = await phone.report();
			await hand.drag(knob, [knob[0], knob[1] + 48], { during: () => phone.look("knob-pulled") });
			const now = await loud();
			if (!(now < -6 && now > -20)) throw Error(`${now} dB after a pull by 48 points`);
			equal((await phone.report()).playhead, playhead, "the time");
			// Sideways it is the film that goes along.
			await hand.drag(knob, [knob[0] - 60, knob[1] + 4], { during: () => phone.wait(120) });
			if (!((await phone.report()).playhead > playhead)) throw Error("the film did not go along");
			equal(await loud(), now, "dB after that");
			await phone.noErrors();
			return `${now} dB`;
		} finally {
			await phone.close();
		}
	});
	await check("no errors in the tab", () => page.noErrors());
	await page.close();

	// Videos that are painted, with a sound of their own.
	const open = (made, files) =>
		first.tab.evaluate(
			async ([made, files]) => {
				const list = madeUpFiles(files.map(({ bytes, ...file }) => file));
				for (const [i, { bytes }] of files.entries()) if (bytes) list[i].url = URL.createObjectURL(await (await fetch(`data:audio/wav;base64,${bytes}`)).blob());
				await editor.openProject(made, list);
			},
			[JSON.stringify(made), files.map(({ hears, ...file }) => ({ ...file, bytes: hears && wav(file.seconds, hears).toString("base64") }))],
		);
	const film = (id, hue, seconds, hears) => ({ id, name: `${id}.webm`, what: "video", seconds, hue, hears });
	const heard = (id, seconds, hears) => ({ id, name: `${id}.wav`, what: "sound", seconds, hears });

	await check("under the pictures of a video stands its sound", async () => {
		const made = project("Under", [scene("s", "Main scene", [], track("t0", "Video", "video", [clip("v", "Talk", video("v1"), 0, 8), clip("w", "Quiet", video("v2"), 9, 6)]), [], { isMain: true })]);
		await open(made, [film("v1", 210, 8, steps8), film("v2", 20, 8)]);
		await first.settle();
		await first.tab.mouse.move(600, 200);
		await first.wait(200);
		const at = await first.look("video");
		const { x, y, width, height } = await first.clip("Talk");
		// One point is left under the pictures and the sound.
		const highs = [];
		for (const [i, loud] of STEPS.entries()) {
			const column = x + ((i * 2 + 1.2) / LONG) * width;
			let high = 0;
			// The line of the volume lies over the drawing.
			const isInk = async (up) => {
				const seen = await at(column, y + height - FOOT - 2 - up);
				return seen.every((c, k) => Math.abs(c - VIDEO_INK[k]) < 26) || (up > 0 && seen.every((c) => c > 240));
			};
			while (high < height && (await isInk(high))) high++;
			highs.push(high);
			const wanted = Math.max(1, loud ** 0.65 * 12);
			if (Math.abs(high - wanted) > 1.6) throw Error(`${high} high in second ${i * 2 + 1}, expected ${wanted.toFixed(1)}`);
		}
		// A video without sound keeps its pictures as high as before.
		const quiet = await first.clip("Quiet");
		const [low, high] = [await at(quiet.x + 90, quiet.y + quiet.height - 6), await at(quiet.x + 90, quiet.y + 28)];
		if (low.some((c, k) => Math.abs(c - high[k]) > 40)) throw Error(`the pictures of the silent one end early: ${low}, ${high}`);
		return highs.join(" ");
	});

	await check("they look right in every style", async () => {
		const made = project("Trip", [
			scene("s", "Main scene", [], track("t0", "", "video", [clip("v1", "Opening", video("v1"), 0, 4), clip("v2", "Stream start", video("v2"), 4, 5), clip("v3", "Boss fight", video("v3"), 9, 3)]), [
				track("t1", "", "audio", [clip("a", "Music", sound("a1"), 0, 12, { long: 12, params: { fadeIn: 2, fadeOut: 3 } })]),
				track("t2", "", "audio", [clip("b", "Voice", sound("a2"), 1, 5, { trim: 1, long: 12 }), clip("c", "Voice again", sound("a2"), 7, 4, { trim: 6, long: 12, params: { muted: true } })]),
			], { isMain: true }),
		]);
		await open(made, [film("v1", 210, 8, talk(0, 5)), film("v2", 20, 8, talk(1, 11)), film("v3", 280, 8, talk(2, 23)), heard("a1", 12, (t) => knocks(t) + 0.12 * Math.sin(t * 220 * 2 * Math.PI)), heard("a2", 12, talk())]);
		await first.settle();
		try {
			for (const [width, height] of [[1100, 720], [1920, 1080]]) {
				await first.tab.setViewportSize({ width, height });
				for (const [style, lang] of [["capcut", "en"], ["capcut", "id"], ["premiere-pro", "en"], ["after-effects", "en"], ["davinci-resolve", "en"], ["filmora", "en"], ["bopcut", "en"]]) {
					await first.setStyle(style, lang);
					await first.settle();
					const at = await first.look(`${style}-${lang}-${width}`);
					// The music has a low tone all along: light at the foot of the clip, and its own colour over that.
					const box = await first.clip("Music");
					const column = box.x + box.width * 0.52;
					// The line of the volume can lie at one of the two places above.
					const [foot, one, other] = [await at(column, box.y + box.height - 4), await at(column, box.y + box.height * 0.55), await at(column, box.y + box.height * 0.65)];
					const above = one[0] < other[0] ? one : other;
					if (foot[0] - above[0] < 40) throw Error(`no sound to see in ${style}, ${width} wide: ${foot} under ${above}`);
				}
			}
			await first.noTextTooWide();
		} finally {
			await first.tab.setViewportSize({ width: 1100, height: 720 });
			await first.setStyle("plain", "en");
		}
	});
}
