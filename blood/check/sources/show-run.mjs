// Opens projects through the module of `reel` in Chrome and does what a page does: a moment, playing, a change
// while it plays, an export. Which frame of the video is seen is read from the bars it carries.
//
//   SCRATCH=<a folder outside the repository, with media/ from make-media.sh and core.wasm> node show-run.mjs

import { open, serve, tally } from "./lib.mjs";

const T = 120000;
const place = { "transform.positionX": 0, "transform.positionY": 0, "transform.scaleX": 1, "transform.scaleY": 1, "transform.rotate": 0, opacity: 1, blendMode: "normal" };
const sound = { volume: 0, fadeIn: 0, fadeOut: 0, muted: false };
const video = (id, start, duration, trim, more = {}) => ({ type: "video", id, name: id, mediaId: "steady.mp4", startTime: start * T, duration: duration * T, trimStart: trim * T, trimEnd: 0, sourceDuration: 3 * T, isSourceAudioEnabled: false, hidden: false, params: { ...place, ...sound }, ...more });
const text = (id, start, duration, content) => ({ type: "text", id, name: id, startTime: start * T, duration: duration * T, trimStart: 0, trimEnd: 0, hidden: false, params: { ...place, "transform.positionY": 135, content, fontFamily: "Liberation Sans", fontSize: 10, color: "#00ff00", textAlign: "center", fontWeight: "bold" } });

/** Three cuts: frames 30 to 59, then 0 to 29, then 30 to 89 at twice the speed. A text from 0.5 to 1.5, a tone below. */
const project = ({ words = "GREEN", main = null } = {}) =>
	JSON.stringify({
		version: 31,
		currentSceneId: "s1",
		metadata: { id: "p1", name: "made up", duration: 3 * T, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" },
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 640, height: 360 }, background: { type: "color", color: "#000000" } },
		scenes: [
			{
				id: "s1",
				name: "Main scene",
				isMain: true,
				bookmarks: [],
				createdAt: "2026-01-01T00:00:00.000Z",
				updatedAt: "2026-01-01T00:00:00.000Z",
				tracks: {
					overlay: [{ id: "t2", name: "Text", type: "text", hidden: false, elements: words ? [text("words", 0.5, 1, words)] : [] }],
					main: { id: "t1", name: "Main Track", type: "video", muted: false, hidden: false, elements: main ?? [video("a", 0, 1, 1), video("b", 1, 1, 0), video("c", 2, 1, 1, { retime: { rate: 2, maintainPitch: false } })] },
					audio: [{ id: "t3", name: "Sound", type: "audio", muted: false, elements: [{ type: "audio", sourceType: "upload", id: "tone", name: "tone", mediaId: "long.wav", startTime: 0, duration: 3 * T, trimStart: 0, trimEnd: 67 * T, sourceDuration: 70 * T, params: sound }] }],
				},
			},
		],
	});
const files = [
	{ id: "steady.mp4", width: 320, height: 180, silent: true },
	{ id: "long.wav" },
];
/** The number the picture of a second carries. */
const wanted = (time) => {
	const k = Math.floor(time * 30 + 1e-4);
	return k < 30 ? 30 + k : k < 60 ? k - 30 : Math.min(89, 30 + (k - 60) * 2);
};

const t = tally();
const { server } = await serve();
const { chrome, tab, said } = await open("show.html", { gpu: true });
const ask = (what, x) => tab.evaluate(([w, y]) => window.check[w](y), [what, x]);
const part = async (what, work) => {
	try {
		await work();
	} catch (e) {
		t.fail(`${what}: ${String(e?.stack ?? e).slice(0, 700)}`);
	}
};
try {
	const info = await ask("open", { text: project(), files });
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
		const close = lates.filter((late) => late <= 2).length / Math.max(1, lates.length);
		// The ones that are off: when, which was seen, which was wanted.
		const off = out.pictures.filter((_, i) => lates[i] > 2).slice(0, 5).map(([at, , { n }]) => `${at.toFixed(3)}: ${n} for ${wanted(at)}`);
		const gaps = out.pictures.slice(1).map(([at], i) => at - out.pictures[i][0]);
		return { close, off, worst: Math.max(...lates), count: lates.length, gap: Math.max(...gaps), first: out.pictures[0]?.[0] };
	};
	await part("playing", async () => {
		const out = await ask("play", { from: 0 });
		const { close, off, worst, count, gap } = told(out);
		t.check(close > 0.95 && count > 60 && out.left === 0 && out.late === 0 && !out.playing && Math.abs(out.stoppedAt - 3) < 0.01, "played to its end, the picture follows the sound across the cuts, and no clip is missing when it begins", `${(close * 100).toFixed(0)} % of ${count} pictures within 2 frames, the worst ${worst} off (${off.join(", ")}), ${out.left} without their video, longest wait ${(gap * 1000).toFixed(0)} ms, ${out.late} pieces of sound late, started in ${out.started} ms, ended at ${out.stoppedAt}`);
		const green = out.pictures.filter(([at, , { green: g }]) => (at > 0.55 && at < 1.45 ? g < 500 : (at < 0.45 || at > 1.55) && g > 0)).length;
		t.check(green === 0, "the text comes and goes at its time while it plays", `${green} pictures wrong`);
	});

	await part("a change while it plays", async () => {
		// The first two clips change places.
		const other = project({ words: null, main: [video("b", 0, 1, 0), video("a", 1, 1, 1), video("c", 2, 1, 1)] });
		const out = await ask("play", { from: 0.2, to: 1.8, edit: other, editAt: 0.6 });
		const after = out.pictures.filter(([at]) => at > 0.85 && at < 1.8);
		const now = (at) => (at < 1 ? Math.floor(at * 30 + 1e-4) : 30 + Math.floor((at - 1) * 30 + 1e-4));
		const isRight = ([at, , { n }]) => Math.abs(n - now(at)) <= 2;
		const right = after.filter(isRight).length;
		const off = after.filter((one) => !isRight(one)).map(([at, , { n }]) => `${at.toFixed(3)}: ${n} for ${now(at)}`);
		const green = after.filter(([, , { green: g }]) => g > 0).length;
		t.check(after.length > 15 && right / after.length > 0.95 && green === 0 && out.late === 0, "changed while it plays, it goes on with the new cut", `${right} of ${after.length} pictures right after it (${off.join(", ")}), ${green} with the text that is gone, ${out.late} pieces of sound late, stopped at ${out.stoppedAt.toFixed(2)}`);
		await tab.evaluate(([one]) => window.check.edit(one), [project()]);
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

	await part("a lost card", async () => {
		await tab.evaluate(([one, list]) => Object.assign(window.check, { text: one, files: list }), [project(), files]);
		const out = await ask("lose");
		t.check(out.before?.n === 45 && out.after?.n === 45, "when the card goes away, the same picture comes back from another one", JSON.stringify(out));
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
