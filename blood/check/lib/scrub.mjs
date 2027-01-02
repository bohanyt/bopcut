// A playhead that is moved as a person moves it, faster than pictures come, and what was seen of it: for the subject
// `scrub`. The keys and the pointer go to the browser without waiting for it, as those of a keyboard do.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { png } from "../space/made-up.mjs";
import { camera, image, keys, scene, words } from "../space/scenes.mjs";

const T = 120_000;
/** A picture of the film, in ticks. */
export const FRAME = T / 30;
/** Where each part of the film begins, in seconds: each is four seconds long. */
export const PARTS = { plain: 0, texts: 4, space: 8 };

const shot = (id, start, seconds, from, some = {}) => ({ ...image(id, "v1", { scaleX: 3.2, scaleY: 3.2, ...some }, { start, seconds }), type: "video", trimStart: from * T, trimEnd: 0, sourceDuration: 8 * T });
const line = (id, start, content, some) => words(id, content, { "stroke.inner.color": "#17110f", "stroke.inner.width": 0.15, ...some }, { start, seconds: 1 });
const inside = { seconds: 4 };
const moves = (one, animations) => ({ ...one, animations });

/** An upright short: three cuts, then texts over a video, then a 3D scene whose camera and things move, with motion blur. */
const SHORT = scene(
	[
		[shot("a", 0, 1.5, 0), shot("b", 1.5, 1, 5), shot("c", 2.5, 1.5, 2), shot("d", 4, 4, 1)],
		[{ ...image("space", null, {}, { start: 8, seconds: 4 }), type: "compound", mediaId: undefined, sceneId: "s2" }],
		["nobody saw it coming", "he opened the door", "the market was empty", "so we went home"].map((content, i) => line(`line${i}`, 4 + i, content, { y: 460, fontSize: 4 })),
		[words("title", "*we never knew", { y: -785, fontSize: 3, "stroke.inner.color": "#17110f", "stroke.inner.width": 0.15 }, { start: 4, seconds: 4 })],
	],
	{
		isFlat: true,
		seconds: 12,
		size: [1080, 1920],
		scenes: [
			[
				"s2",
				[
					image("wall", "p1", { z: -300, scaleX: 2.7, scaleY: 2.7 }, inside),
					moves({ ...shot("film", 0, 4, 0, { y: 200, z: 60, scaleX: 1, scaleY: 1 }) }, { "transform.rotate": keys([0, -3], [2, 3], [4, -3]) }),
					image("card", "p1", { x: -120, y: -430, z: 110, turn: -4, scaleX: 0.4, scaleY: 0.4 }, inside),
					words("word", "WAIT", { y: -120, z: 150, turn: 5, fontSize: 9, color: "#ffe14d" }, inside),
					words("late", "NOW", { y: 300, z: 150, fontSize: 9 }, { start: 2.5, seconds: 1.5 }),
					moves(camera({ motionBlur: true }, inside), { "transform.positionX": keys([0, 0], [4, 160]), "params.cameraDistance": keys([0, 3.5], [4, 2.6]) }),
				],
				false,
			],
		],
	},
);

/** Makes the project `id` of the server, with its files. */
export async function makeShort(steps, id) {
	const film = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "scrub-")), "film.mp4");
	// Its only whole picture is the first one, as in many a recording.
	execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=1280x720:r=30:d=8", "-c:v", "libx264", "-preset", "veryfast", "-g", "250", "-pix_fmt", "yuv420p", film]);
	await steps.make(id, SHORT);
	const picture = png(Array.from({ length: 300 }, (_, y) => Array.from({ length: 400 }, (_, x) => [(x * 5) % 256, (y * 3) % 256, 140])));
	steps.fill(id, [
		{ id: "v1", name: "film.mp4", kind: "video", duration: 8, width: 1280, height: 720, audio: 0, bytes: fs.readFileSync(film) },
		{ id: "p1", name: "ticket.png", kind: "image", width: 400, height: 300, bytes: picture },
	]);
}

/** Runs in the page before anything else: writes down each picture of the preview, each key, and where the playhead stood in each frame of the screen. */
export function recorder() {
	const own = (window.scrub = { drawn: [], keys: [], seen: [], slowBy: 0, reads: false, fails: 0 });
	const cards = new WeakMap();
	const { configure, getCurrentTexture } = GPUCanvasContext.prototype;
	const isPreview = ({ canvas }) => canvas instanceof HTMLCanvasElement && canvas.getRootNode() instanceof ShadowRoot;
	GPUCanvasContext.prototype.configure = function (how) {
		cards.set(this, how.device);
		return configure.call(this, { ...how, usage: (how.usage ?? GPUTextureUsage.RENDER_ATTACHMENT) | GPUTextureUsage.COPY_SRC });
	};
	GPUCanvasContext.prototype.getCurrentTexture = function () {
		const texture = getCurrentTexture.call(this);
		if (!isPreview(this)) return texture;
		if (own.fails > 0) {
			own.fails--;
			throw Error("a picture that fails on purpose");
		}
		const one = { at: performance.now(), done: Infinity, second: 0, sum: null };
		own.drawn.push(one);
		while (performance.now() - one.at < own.slowBy);
		const { queue } = cards.get(this);
		// The picture is on its way to the card then, and not yet on the screen.
		queueMicrotask(() => {
			one.second = window.editor?.picture()?.seconds;
			if (own.reads) one.sum = sumOf(cards.get(this), texture);
			queue.onSubmittedWorkDone().then(() => (one.done = performance.now()));
		});
		return texture;
	};
	/** A number for all points of a picture. */
	async function sumOf(device, texture) {
		const row = Math.ceil((texture.width * 4) / 256) * 256;
		const buffer = device.createBuffer({ size: row * texture.height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
		const encoder = device.createCommandEncoder();
		encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow: row }, [texture.width, texture.height]);
		device.queue.submit([encoder.finish()]);
		await buffer.mapAsync(GPUMapMode.READ);
		let sum = 0x811c9dc5;
		for (const point of new Uint32Array(buffer.getMappedRange())) sum = Math.imul(sum ^ point, 0x01000193) >>> 0;
		buffer.destroy();
		return sum;
	}
	addEventListener("keydown", ({ timeStamp }) => own.keys.push(timeStamp), true);
	// Where the pointer is let go of is where it was pulled to last.
	addEventListener("pointerup", ({ timeStamp }) => (own.letGo = timeStamp), true);
	const look = (at) => {
		own.seen.push([at, window.editor?.report?.()?.playhead ?? 0]);
		if (own.seen.length > 2000) own.seen.splice(0, 1000);
		requestAnimationFrame(look);
	};
	requestAnimationFrame(look);
}

/** Moves the playhead of an open page. */
export class Scrubber {
	constructor(page) {
		this.page = page;
		this.tab = page.tab;
	}

	async start() {
		this.wire = await this.tab.context().newCDPSession(this.tab);
	}

	/** Waits until nothing new is drawn any more, and everything of the picture is there. */
	async rests(quiet = 700) {
		await this.page.until(
			(quiet) => {
				const { left, seconds } = editor.picture() ?? {};
				const last = scrub.drawn.at(-1);
				// A busy computer shows the frame before for longer than the quiet lasts.
				if (editor.waits().behind) return false;
				return left && left.sources + left.spaces === 0 && Math.abs(seconds - editor.report().playhead / 120000) < 1e-3 && last?.done < performance.now() - quiet;
			},
			"the picture to come to rest",
			40000,
			quiet,
		).catch(async (error) => {
			const state = await this.tab.evaluate(() => ({ now: performance.now(), playhead: editor.report().playhead / 120000, drawn: scrub.drawn.length, last: scrub.drawn.slice(-4).map(({ at, done, second }) => [at, done, second].map((x) => Math.round(x * 100) / 100)), ...editor.waits() }));
			throw Error(`${error.message}: ${JSON.stringify(state)}`);
		});
	}

	async go(seconds) {
		await this.page.go(seconds);
		await this.page.wait(50);
		await this.rests();
	}

	#clear() {
		return this.tab.evaluate(() => {
			scrub.drawn.length = scrub.keys.length = scrub.seen.length = 0;
			return editor.report().playhead;
		});
	}

	#key(type, autoRepeat = false) {
		return this.wire.send("Input.dispatchKeyEvent", { type, autoRepeat, key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
	}

	/** Holds the arrow to the right for `count` pictures of the film. */
	async hold(count, each = 33) {
		const from = await this.#clear();
		const sent = [];
		const began = Date.now();
		for (let i = 0; i < count; i++) {
			sent.push(this.#key("rawKeyDown", i > 0));
			await new Promise((next) => setTimeout(next, Math.max(0, began + (i + 1) * each - Date.now())));
		}
		sent.push(this.#key("keyUp"));
		await Promise.all(sent);
		return this.#told(from);
	}

	/** Presses it `count` times as a person who counts does, each as soon as the page took the one before. */
	async taps(count) {
		const from = await this.#clear();
		for (let i = 0; i < count; i++) await this.tab.keyboard.press("ArrowRight");
		return this.#told(from);
	}

	/** Pulls the playhead along the ruler, from a second of the film to another one. */
	async pull(from, to, moves = 30) {
		const [y, x] = await this.tab.evaluate(
			(seconds) => {
				const clips = [...document.querySelectorAll("#access button")].flatMap((button) => {
					const span = /, (\d+):([\d.]+) to (\d+):([\d.]+)/.exec(button.ariaLabel);
					if (!span) return [];
					const [, a, b, c, d] = span.map(Number);
					const { left, top, width } = button.getBoundingClientRect();
					return [{ start: a * 60 + b, long: (c - a) * 60 + d - b, left, top, width }];
				});
				const { start, long, left, width } = clips.toSorted((a, b) => b.width - a.width)[0];
				return [Math.min(...clips.map(({ top }) => top)) - 16, seconds.map((each) => left + ((each - start) * width) / long)];
			},
			[from, to],
		);
		const mouse = (type, at, buttons = 1) => this.wire.send("Input.dispatchMouseEvent", { type, x: at, y, button: type === "mouseMoved" && !buttons ? "none" : "left", buttons, clickCount: type === "mouseMoved" ? 0 : 1 });
		await mouse("mouseMoved", x[0], 0);
		const before = await this.#clear();
		const sent = [mouse("mousePressed", x[0])];
		for (let i = 1; i <= moves; i++) {
			await new Promise((next) => setTimeout(next, 16));
			sent.push(mouse("mouseMoved", x[0] + ((x[1] - x[0]) * i) / moves));
		}
		sent.push(mouse("mouseReleased", x[1], 0));
		await Promise.all(sent);
		return this.#told(before, await this.tab.evaluate(() => scrub.letGo));
	}

	/** One press of a place far away. */
	async far(seconds) {
		const from = await this.#clear();
		const at = await this.tab.evaluate((ticks) => {
			const now = performance.now();
			return editor.send({ kind: "go", scene: editor.where().scene, at: ticks }) ? now : null;
		}, Math.round(seconds * T));
		if (at === null) throw Error(`the editor does not go to ${seconds} s`);
		return this.#told(from, at);
	}

	/**
	 * What was seen, in milliseconds: `lags`, from each key to the frame of the screen that has its place; `during`, the pictures that were begun
	 * before the last key; `last`, from the last key until its picture was drawn; `rest`, until the one that stays was.
	 */
	async #told(from, at = null) {
		await this.page.wait(50);
		await this.rests();
		const { drawn, keys, seen, playhead } = await this.tab.evaluate(() => ({ keys: scrub.keys, seen: scrub.seen, drawn: scrub.drawn.map(({ at, done, second }) => ({ at, done, second })), playhead: editor.report().playhead }));
		const end = at ?? keys.at(-1);
		const second = playhead / T;
		const lags = keys.map((key, i) => (seen.find(([time, place]) => time >= key && place >= from + (i + 1) * FRAME)?.[0] ?? Infinity) - key);
		const first = drawn.find((one) => Math.abs(one.second - second) < 1e-3 && one.at >= end - 1000);
		const during = drawn.filter((one) => one.at <= end);
		return { playhead, moved: (playhead - from) / FRAME, count: keys.length, lags, during: during.length, all: drawn.length, last: (first?.done ?? Infinity) - end, rest: drawn.length ? drawn.at(-1).done - end : 0, took: end - (keys[0] ?? end), each: drawn.map((one) => one.done - one.at), second: drawn.at(-1)?.second };
	}

	/** The number of the picture at a second, drawn while nothing moves. */
	async sumAt(seconds) {
		await this.tab.evaluate(() => (scrub.reads = true));
		await this.go(seconds);
		return this.sum();
	}

	/** The number of the picture that the preview has now. */
	async sum() {
		return this.tab.evaluate(async () => {
			const sum = await scrub.drawn.at(-1)?.sum;
			scrub.reads = false;
			return sum;
		});
	}
}
