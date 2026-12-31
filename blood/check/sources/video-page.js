// The page of the video checks: asks for frames as the player would and names the frame that came by its bars.

import { Videos } from "../../web/sources/video.js";

const report = { ready: false };
window.check = report;
window.addEventListener("error", (e) => (report.error ??= String(e.message)));

const TICKS = 120000;
const BARS = 12;
const address = (kind, name) => `/scratch/media/${name}`;
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const limited = (work, seconds = 90) => Promise.race([work, new Promise((_, fail) => setTimeout(() => fail(Error(`no answer after ${seconds} s`)), seconds * 1000))]);

let ink = null;
/** The size of a source's picture and one row of it. */
function row(source, v = 0.5) {
	const image = source.image;
	const width = image.displayWidth ?? image.videoWidth ?? image.width;
	const height = image.displayHeight ?? image.videoHeight ?? image.height;
	if (!ink || ink.canvas.width !== width || ink.canvas.height !== height) ink = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true });
	// Of a player that has nothing to draw, the picture before it would stay.
	ink.clearRect(0, 0, width, height);
	ink.drawImage(image, 0, 0, width, height);
	return { width, height, data: ink.getImageData(0, Math.floor(height * v), width, 1).data };
}
/** The number a frame carries as light and dark bars. */
function number(source) {
	const { width, data } = row(source);
	let n = 0;
	for (let i = 0; i < BARS; i++) if (data[Math.floor(((i + 0.5) / BARS) * width) * 4] > 128) n += 1 << i;
	return n;
}
const colour = (source, v) => {
	const { width, height, data } = row(source, v);
	return { width, height, colour: [...data.subarray(Math.floor(width / 2) * 4, Math.floor(width / 2) * 4 + 3)] };
};

/** How many frames the decoders of the page gave back, also those that nobody is shown on the way to another one. */
let decoded = 0;
/** So many of the next decoders give up at once, and each frame takes this many milliseconds more. */
let failing = 0;
let delay = 0;
if (typeof VideoDecoder === "function")
	window.VideoDecoder = class extends VideoDecoder {
		#last = Promise.resolve();
		#fail;
		constructor({ output, error }) {
			super({
				output: (frame) => {
					decoded++;
					if (!delay) return output(frame);
					this.#last = this.#last.then(() => pause(delay)).then(() => output(frame));
				},
				error,
			});
			this.#fail = error;
		}
		configure(settings) {
			super.configure(settings);
			if (failing <= 0) return;
			failing--;
			setTimeout(() => {
				if (this.state !== "closed") super.close();
				this.#fail(new DOMException("Codec reclaimed due to inactivity.", "QuotaExceededError"));
			});
		}
		async flush() {
			await super.flush();
			await this.#last;
		}
	};

/** Asks the preview's way for a moment again and again until `isIt(number or null, notes)`, at most `seconds`: what showed last. */
async function until(videos, name, time, isIt, seconds) {
	const began = performance.now();
	for (;;) {
		videos.begin();
		const source = videos.frame("a", name, Math.round(time * TICKS));
		const shown = source ? number(source) : null;
		const notes = videos.notes.map((n) => n.problem);
		const ms = Math.round(performance.now() - began);
		if (isIt(shown, notes) || ms > seconds * 1000) return { shown, notes, ms };
		await pause(30);
	}
}

/** The preview goes from `from` to `to` while `count` decoders give up; then none does any more. */
report.givesUp = ({ name, from, to, count, wanted }) =>
	limited(
		(async () => {
			const videos = new Videos({ address });
			const before = await until(videos, name, from, (shown) => shown !== null, 10);
			failing = count;
			const during = count < 9 ? null : await until(videos, name, to, (shown, notes) => notes.length > 0 && shown === null, 5);
			if (during) failing = 0;
			const after = await until(videos, name, to, (shown, notes) => shown === wanted && !notes.length, 8);
			failing = 0;
			videos.close();
			return { before, during, after };
		})(),
	);

/** A decoder gives up at `at`; before the preview looks again it goes back to `back` and plays on past that place, where all is well. */
report.passes = ({ name, at, back, seconds }) =>
	limited(
		(async () => {
			const videos = new Videos({ address });
			await until(videos, name, at, (shown) => shown !== null, 10);
			failing = 3;
			videos.forget(name);
			await until(videos, name, at, (_shown, notes) => notes.length > 0, 5);
			failing = 0;
			await until(videos, name, back, (shown) => shown !== null, 0.3);
			videos.pace = "play";
			const began = performance.now();
			let shown = null;
			let passed = 0;
			while ((passed = (performance.now() - began) / 1000) < seconds) {
				videos.begin();
				const source = videos.frame("a", name, Math.round((back + passed) * TICKS));
				shown = source ? number(source) : null;
				await pause(12);
			}
			const out = { time: back + passed, shown, notes: videos.notes.map((n) => n.problem) };
			videos.close();
			return out;
		})(),
	);

/** A computer that decodes slowly plays on from `to`, far from the picture it has: what showed when. */
report.plods = ({ name, to, seconds, each }) =>
	limited(
		(async () => {
			const videos = new Videos({ address });
			await until(videos, name, 0.2, (shown) => shown !== null, 10);
			videos.pace = "play";
			delay = each;
			const series = [];
			const began = performance.now();
			for (;;) {
				const passed = (performance.now() - began) / 1000;
				if (passed > seconds) break;
				videos.begin();
				const source = videos.frame("a", name, Math.round((to + passed) * TICKS));
				series.push([to + passed, source ? number(source) : null]);
				await pause(12);
			}
			delay = 0;
			const result = { series, stats: { ...videos.stats } };
			videos.close();
			return result;
		})(),
	);

/** One frame, exactly: asked for until it is there. */
async function exactly(videos, asks) {
	for (let round = 0; round < 6; round++) {
		videos.begin();
		const sources = asks.map(([clip, name, seconds]) => videos.frame(clip, name, Math.round(seconds * TICKS)));
		if (sources.every(Boolean)) return sources;
		await videos.settled();
	}
	videos.begin();
	return asks.map(([clip, name, seconds]) => videos.frame(clip, name, Math.round(seconds * TICKS)));
}

/** The frames at `times`, each exactly, one after the other with one decoder. */
report.exact = ({ name, times, without = false }) =>
	limited(
		(async () => {
			const videos = new Videos({ address, exact: true, without });
			const numbers = [];
			const slow = [];
			let stuck = null;
			const before = decoded;
			const began = performance.now();
			for (const t of times) {
				// A frame that does not come within a few seconds is named with what its decoder held, and the rest is left.
				const asked = performance.now();
				const got = await Promise.race([exactly(videos, [["a", name, t]]), pause(12000).then(() => null)]);
				const took = Math.round(performance.now() - asked);
				if (took > 1500) slow.push(`${t}: ${took} ms`);
				if (!got) {
					stuck = { time: t, state: videos.state(), stats: { ...videos.stats } };
					break;
				}
				numbers.push(got[0] ? number(got[0]) : null);
			}
			const info = stuck ? null : await videos.describe(name);
			const out = { numbers, slow, stuck, notes: videos.notes.map((n) => n.problem), stats: { ...videos.stats }, decoded: decoded - before, info, ms: Math.round(performance.now() - began) };
			videos.close();
			return out;
		})(),
	);

/** A file that becomes another one while it is open: a frame of it before, and one after. */
let changing = null;
report.before = ({ name, time }) =>
	limited(
		(async () => {
			changing = new Videos({ address, exact: true });
			const [source] = await exactly(changing, [["a", name, time]]);
			return !!source;
		})(),
	);
report.after = ({ name, time }) =>
	limited(
		(async () => {
			const [source] = await exactly(changing, [["a", name, time]]);
			const out = { number: source ? number(source) : null, info: await changing.describe(name), notes: changing.notes.map((n) => n.problem) };
			changing.close();
			return out;
		})(),
	);

/** Two clips of one file in every frame: one goes forward, the other backward. */
report.two = ({ name, steps }) =>
	limited(
		(async () => {
			const videos = new Videos({ address, exact: true });
			const out = [];
			for (let i = 0; i < steps; i++) {
				const [ta, tb] = [0.1 + i / 30, 2 - i / 30];
				const [a, b] = await exactly(videos, [["a", name, ta], ["b", name, tb]]);
				out.push([ta, a ? number(a) : null, tb, b ? number(b) : null]);
			}
			const result = { frames: out, stats: { ...videos.stats }, notes: videos.notes.map((n) => n.problem) };
			videos.close();
			return result;
		})(),
	);

/** Two clips that show the same moment of a file in every frame, the second one alone after `steps`, and then apart. */
report.shared = ({ name, steps }) =>
	limited(
		(async () => {
			const videos = new Videos({ address, exact: true });
			const out = [];
			const open = [];
			for (let i = 0; i < 3 * steps; i++) {
				const time = i / 30;
				const asks = i < steps ? [["a", name, time], ["b", name, time]] : i < 2 * steps ? [["b", name, time]] : [["b", name, time], ["c", name, time - 0.5]];
				const got = await exactly(videos, asks);
				got.forEach((source, n) => out.push([asks[n][2], source ? number(source) : null]));
				open.push(videos.stats.open);
			}
			const result = { frames: out, open, stats: { ...videos.stats }, notes: videos.notes.map((n) => n.problem) };
			videos.close();
			return result;
		})(),
	);

/** Plays for `seconds` by the clock, `rate` seconds of the file for each: what showed when. */
report.play = ({ name, from, seconds, rate, pace = "still" }) =>
	limited(
		(async () => {
			let changes = 0;
			const videos = new Videos({ address, changed: () => changes++ });
			videos.pace = pace;
			// The first picture is waited for, as a player does before it starts.
			for (let i = 0; i < 300; i++) {
				videos.begin();
				if (videos.frame("a", name, Math.round(from * TICKS))) break;
				await pause(10);
			}
			const series = [];
			const before = decoded;
			const began = performance.now();
			for (;;) {
				const passed = (performance.now() - began) / 1000;
				if (passed > seconds) break;
				const t = from + rate * passed;
				videos.begin();
				const source = videos.frame("a", name, Math.round(t * TICKS));
				series.push([t, source ? number(source) : null]);
				await pause(12);
			}
			const result = { series, stats: { ...videos.stats }, decoded: decoded - before, changes, notes: videos.notes.map((n) => n.problem) };
			videos.close();
			return result;
		})(),
	);

/** A video that lies on its side: what the reader shows, and what the browser's own player shows. */
report.side = ({ name }) =>
	limited(
		(async () => {
			const videos = new Videos({ address, exact: true });
			const [source] = await exactly(videos, [["a", name, 0.5]]);
			const mine = source ? [colour(source, 0.25), colour(source, 0.75)] : null;
			const info = await videos.describe(name);
			const player = document.createElement("video");
			player.muted = true;
			player.src = address("media", name);
			await new Promise((done, fail) => {
				player.addEventListener("loadeddata", done, { once: true });
				player.addEventListener("error", () => fail(Error("the browser's player cannot play it")), { once: true });
			});
			await goTo(player, 0.5);
			const own = [colour({ image: player }, 0.25), colour({ image: player }, 0.75)];
			videos.close();
			return { mine, own, info, notes: videos.notes.map((n) => n.problem) };
		})(),
	);

/**
 * The browser's own player goes to `t`. It can say so before its frame is there to be drawn, and one that is nowhere in
 * the page may never have it: then nothing at all is drawn. So it stands in the page, and is waited for.
 */
async function goTo(player, t) {
	document.body.append(player);
	const there = new Promise((done) => player.addEventListener("seeked", done, { once: true }));
	player.currentTime = t;
	await there;
	for (let i = 0; i < 60 && !row({ image: player }).data[3]; i++) await pause(50);
}

/** Whether the browser's own player shows a file at all. */
report.plays = ({ name }) =>
	new Promise((done) => {
		const player = Object.assign(document.createElement("video"), { muted: true, preload: "auto", src: address("media", name) });
		player.onloadeddata = () => done(player.videoWidth > 0);
		player.onerror = () => done(false);
		setTimeout(() => done(false), 8000);
	});

/** Six colours of a file from left to right, as `Videos` gives them and as the browser's own player shows them. */
report.colours = ({ name }) =>
	limited(
		(async () => {
			const six = (image) => {
				const { width, data } = row({ image }, 0.5);
				return Array.from({ length: 6 }, (_, i) => [...data.subarray(Math.floor(((i + 0.5) / 6) * width) * 4, Math.floor(((i + 0.5) / 6) * width) * 4 + 3)]);
			};
			const videos = new Videos({ address, exact: true });
			const [source] = await exactly(videos, [["a", name, 0.5]]);
			const ours = six(source.image);
			const space = { kind: source.image.constructor.name, ...source.image.colorSpace?.toJSON?.() };
			const notes = videos.notes.map((n) => n.problem);
			videos.close();
			const player = Object.assign(document.createElement("video"), { src: address("media", name), muted: true, preload: "auto" });
			await new Promise((done, fail) => {
				player.onloadeddata = done;
				player.onerror = () => fail(Error("the player cannot show it"));
			});
			await goTo(player, 0.5);
			const theirs = six(player);
			player.removeAttribute("src");
			return { ours, theirs, space, notes };
		})(),
	);

report.ready = true;
